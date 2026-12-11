/**
 * patchouli-go 核心库、配置初始化与 git hooks 单元测试
 *
 * 与生产环境完全隔离：内存 RepoSnapshot + os.tmpdir() 临时仓库，经 DeviceContext / options 注入
 * 替换 hostname、platform、homeDir 与 pathExists，绝不使用 mock/spy。
 * 采用固定种子 PRNG (mulberry32) 做 property-based 不变量测试，并辅以真实 git hook 端到端验证。
 *
 * 用法: bun test tests/patchouli-go/
 */

import type { DeviceContext, PatchouliConfig, RepoSnapshot } from '../../plugins/patchouli-go/skills/patchouli-go/scripts/lib'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { $ } from 'bun'
import { afterEach, describe, expect, test } from 'bun:test'
import { inferInstalledRepoRoot } from '../../plugins/patchouli-go/skills/patchouli-go/scripts/indexes'
import { initConfigFile } from '../../plugins/patchouli-go/skills/patchouli-go/scripts/init-config'
import {
  applyClientHookInstall,
  buildHookCommand,
} from '../../plugins/patchouli-go/skills/patchouli-go/scripts/install-client-hooks'
import {
  appendCommitTrailers,
  DEFAULT_CONFIG,
  defaultUserConfigPath,
  detectHookFormatFromStdin,
  formatSessionStartHookOutput,
  lintRepository,
  loadConfigFromSnapshot,
  loadUserReposConfig,
  loadUserReposConfigStrict,
  parsePatchouliYaml,
  renderMultiRepoIndexContext,
  resolveApplicableIndexes,
  resolveDeviceTags,
  rewriteIndexRelativeLinks,
  runLint,
  saveUserReposConfig,
  slugifyGitHubHeading,
} from '../../plugins/patchouli-go/skills/patchouli-go/scripts/lib'

const tempDirs: string[] = []

function makeTempDir(prefix = 'patchouli-test-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

// ---- 固定种子 PRNG (property-based) ----

function mulberry32(seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6D2B79F5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function randomSlug(rand: () => number, len = 8): string {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789'
  let out = 'a'
  for (let i = 1; i < len; i++) {
    out += chars[Math.floor(rand() * chars.length)]
  }
  return out
}

function makeSnapshot(entries: Record<string, string>, targets?: string[], deleted?: string[]): RepoSnapshot {
  const files = new Map<string, string>(Object.entries(entries))
  return {
    files,
    targets: new Set(targets ?? Object.keys(entries)),
    deleted: new Set(deleted ?? []),
  }
}

function makeDevice(overrides: Partial<DeviceContext> = {}): DeviceContext {
  return {
    hostname: 'workstation-a',
    platform: 'darwin',
    homeDir: '/virtual-home',
    pathExists: () => true,
    ...overrides,
  }
}

describe('patchouli-go.yaml 解析、非空校验、模板与设备 tag 匹配', () => {
  test('无配置文件时允许默认通过；有配置文件时完整解析 host_tags', () => {
    const noCfg = loadConfigFromSnapshot(makeSnapshot({ 'README.md': '# Simple\n' }))
    expect(noCfg.errors).toEqual([])
    expect(noCfg.config).toEqual(DEFAULT_CONFIG)

    const yaml = [
      '# yaml-language-server: $schema=./references/patchouli-go.schema.json',
      '%YAML 1.2',
      '---',
      'host_tags:',
      '  devbox-common:',
      '    os: [linux]',
      '    hostname_patterns: ["^dev-node-"]',
      '  mac-work:',
      '    hostnames: [workstation-a, workstation-b]',
    ].join('\n')

    const { config, errors } = parsePatchouliYaml(yaml)
    expect(errors).toEqual([])
    expect(resolveDeviceTags(config, { hostname: 'dev-node-01', platform: 'linux' })).toEqual(['devbox-common'])
    expect(resolveDeviceTags(config, { hostname: 'workstation-a', platform: 'darwin' })).toEqual(['mac-work'])
    expect(resolveDeviceTags(config, { hostname: 'other-linux', platform: 'linux' })).toEqual([])
  })

  test('空文件、仅注释、缺 $schema、缺 %YAML 1.2、空 host_tags 或未定义字段均返回 invalid-config', () => {
    expect(parsePatchouliYaml('').errors.length).toBeGreaterThan(0)
    expect(parsePatchouliYaml('# yaml-language-server: $schema=./s.json\n%YAML 1.2\n---\n# only comments\n').errors.length).toBeGreaterThan(0)
    expect(parsePatchouliYaml('%YAML 1.2\n---\nhost_tags:\n  a: { os: [linux] }\n').errors.some(e => e.message.includes('$schema'))).toBe(true)
    expect(parsePatchouliYaml('# yaml-language-server: $schema=./s.json\nhost_tags:\n  a: { os: [linux] }\n').errors.some(e => e.message.includes('%YAML 1.2'))).toBe(true)
    expect(parsePatchouliYaml('# yaml-language-server: $schema=./s.json\n%YAML 1.2\n---\nhost_tags: {}\n').errors.length).toBeGreaterThan(0)
    expect(parsePatchouliYaml('# yaml-language-server: $schema=./s.json\n%YAML 1.2\n---\nunknown_key: true\n').errors.some(e => e.message.includes('unknown_key'))).toBe(true)
    expect(parsePatchouliYaml('# yaml-language-server: $schema=./s.json\n%YAML 1.2\n---\nhost_tags: [unclosed').errors.length).toBeGreaterThan(0)
  })

  test('内置模板与 init-config.ts 产出直接通过校验', async () => {
    const templatePath = path.resolve(import.meta.dir, '../../plugins/patchouli-go/skills/patchouli-go/references/patchouli-go.template.yaml')
    const templateContent = fs.readFileSync(templatePath, 'utf8')
    expect(parsePatchouliYaml(templateContent).errors).toEqual([])

    const repoDir = makeTempDir('patchouli-init-cfg-')
    const { targetPath } = initConfigFile({ repoRoot: repoDir })
    expect(fs.existsSync(targetPath)).toBe(true)
    const res = await lintRepository({ repoRoot: repoDir, mode: 'all', device: makeDevice() })
    expect(res.issues).toEqual([])
  })
})

describe('Markdown 链接、锚点与索引可达性 (property-based)', () => {
  test('随机生成的合法知识经验仓库结构全部零报错', () => {
    const rand = mulberry32(20261208)
    for (let trial = 0; trial < 20; trial++) {
      const ruleSlug = randomSlug(rand)
      const topicSlug = randomSlug(rand)
      const lessonSlug = randomSlug(rand)
      const heading = `章节 ${randomSlug(rand, 5)} 标题`
      const anchor = slugifyGitHubHeading(heading)

      const snapshot = makeSnapshot({
        'AGENTS.md': `# Guide\n\nSee [rules](rules/INDEX.md) and [lessons](lessons/INDEX.md)\n`,
        'rules/INDEX.md': `# Rules\n\n- Use tool -> [${ruleSlug}](${ruleSlug}.md#${anchor})\n`,
        [`rules/${ruleSlug}.md`]: `# ${ruleSlug}\n\n## ${heading}\n\nDetails here.\n`,
        'lessons/INDEX.md': `# Lessons\n\n- Symptom -> [${lessonSlug}](${topicSlug}/${lessonSlug}.md)\n`,
        [`lessons/${topicSlug}/${lessonSlug}.md`]: `# ${lessonSlug}\n\nVerified.\n`,
      })

      const res = runLint({ snapshot, config: DEFAULT_CONFIG, device: makeDevice() })
      expect(res.issues).toEqual([])
    }
  })

  test('未挂入 INDEX.md 的规则与经验必定触发 missing-index-entry', () => {
    const rand = mulberry32(42)
    for (let trial = 0; trial < 15; trial++) {
      const orphan = randomSlug(rand)
      const snapshot = makeSnapshot({
        'rules/INDEX.md': '# Rules\n',
        [`rules/${orphan}.md`]: `# ${orphan}\n`,
        'lessons/INDEX.md': '# Lessons\n',
        [`lessons/topic/${orphan}.md`]: `# ${orphan}\n`,
      })
      const res = runLint({ snapshot, config: DEFAULT_CONFIG, device: makeDevice() })
      expect(res.issues.map(i => `${i.file}:${i.rule}`).sort()).toEqual([
        `lessons/topic/${orphan}.md:missing-index-entry`,
        `rules/${orphan}.md:missing-index-entry`,
      ])
    }
  })

  test('断开的相对链接、断开的锚点与被删文件入链均被捕获，代码块示例被跳过', () => {
    const snapshot = makeSnapshot(
      {
        'rules/INDEX.md': [
          '# Rules',
          '- [ok](ok.md#real-heading)',
          '- [bad-anchor](ok.md#no-such-heading)',
          '- [missing](missing.md)',
          '```markdown',
          '- [example-ignored](does-not-exist.md)',
          '```',
        ].join('\n'),
        'rules/ok.md': '# Ok\n\n## Real Heading\n\nPlaceholder `[x](<path>.md)` is ignored.\n',
        'README.md': 'Refers to [gone](rules/deleted.md)\n',
      },
      ['rules/INDEX.md', 'rules/ok.md'],
      ['rules/deleted.md'],
    )

    const res = runLint({ snapshot, config: DEFAULT_CONFIG, device: makeDevice() })
    const rules = res.issues.map(i => `${i.file}:${i.rule}`)
    expect(rules).toContain('rules/INDEX.md:broken-anchor')
    expect(rules).toContain('rules/INDEX.md:broken-link')
    expect(rules).toContain('README.md:broken-link')
    expect(res.issues.some(i => i.message.includes('does-not-exist.md'))).toBe(false)
  })

  test('AGENTS.md 指向 .agents/skills/ 忽略目录中的真实文件时视为有效链接', () => {
    const existing = new Set(['/repo/.agents/skills/patchouli-go/SKILL.md'])
    const snapshot = makeSnapshot({
      'AGENTS.md': 'Read [skill](.agents/skills/patchouli-go/SKILL.md) and [missing](.agents/skills/missing.md)\n',
    })
    const res = runLint({
      snapshot,
      config: DEFAULT_CONFIG,
      repoRoot: '/repo',
      device: makeDevice({ pathExists: p => existing.has(p) }),
    })
    expect(res.issues.map(i => `${i.file}:${i.rule}`)).toEqual(['AGENTS.md:broken-link'])
    expect(res.issues[0]!.message).toContain('missing.md')
  })
})

describe('绝对路径与 ~/ 环境路径作用域守卫', () => {
  test('绝对用户路径与 / 开头仓内链接在正文与代码块中均被拦截', () => {
    const snapshot = makeSnapshot({
      'README.md': [
        'Bad link [root](/rules/INDEX.md)',
        '```bash',
        'cat /Users/demo/secret.txt',
        'cat /home/bob/data.txt',
        '```',
        'Safe placeholder: `/Users/<name>/`',
      ].join('\n'),
    })
    const res = runLint({ snapshot, config: DEFAULT_CONFIG, device: makeDevice() })
    const absIssues = res.issues.filter(i => i.rule === 'absolute-path')
    expect(absIssues.length).toBe(3)
  })

  test('~/ 存在性按顶层 / hosts/<tag> / hosts/<hostname> 精确分作用域检查', () => {
    const config: PatchouliConfig = {
      ...DEFAULT_CONFIG,
      host_tags: {
        'devbox-common': { os: ['linux'] },
      },
    }

    const existing = new Set(['/virtual-home/.config/browser-profiles'])
    const macDevice = makeDevice({
      hostname: 'workstation-a',
      platform: 'darwin',
      pathExists: p => existing.has(p),
    })
    const linuxDevice = makeDevice({
      hostname: 'dev-node-01',
      platform: 'linux',
      pathExists: p => existing.has(p),
    })

    const snapshot = makeSnapshot({
      'rules/INDEX.md': '- [common](common.md)\n',
      'rules/common.md': 'Shared dir `~/.config/browser-profiles` and missing `~/.missing-top` and placeholder `~/Project/<repo>`\n',
      'hosts/devbox-common/rules/INDEX.md': '- [box](box.md)\n',
      'hosts/devbox-common/rules/box.md': 'Devbox path `~/.devbox-only`\n',
      'hosts/workstation-b/rules/INDEX.md': '- [laptop](laptop.md)\n',
      'hosts/workstation-b/rules/laptop.md': 'Other host path `~/.other-only`\n',
    })

    const macRes = runLint({ snapshot, config, device: macDevice })
    expect(macRes.issues.map(i => `${i.file}:${i.rule}`)).toEqual(['rules/common.md:missing-home-path'])

    const linuxRes = runLint({ snapshot, config, device: linuxDevice })
    expect(linuxRes.issues.map(i => `${i.file}:${i.rule}`)).toEqual([
      'hosts/devbox-common/rules/box.md:missing-home-path',
      'rules/common.md:missing-home-path',
    ])
  })
})

describe('Commit Trailer 注入幂等性 (property-based)', () => {
  test('连续多次调用 appendCommitTrailers 保持幂等且保留注释块', () => {
    const rand = mulberry32(99)
    for (let i = 0; i < 15; i++) {
      const host = `host-${randomSlug(rand, 4)}`
      const sid = randomSlug(rand, 12)
      const original = `docs(rules): update ${randomSlug(rand, 5)}\n\n# Please enter the commit message\n# On branch main\n`
      const once = appendCommitTrailers(original, {
        hostname: host,
        env: { CLAUDE_CODE_SESSION_ID: sid },
      })
      const twice = appendCommitTrailers(once, {
        hostname: host,
        env: { CLAUDE_CODE_SESSION_ID: sid },
      })
      expect(once).toBe(twice)
      expect(once).toContain(`Host: ${host}`)
      expect(once).toContain(`Agent-Session: claude/${sid}`)
      expect(once.indexOf(`Host: ${host}`)).toBeLessThan(once.indexOf('# Please enter'))
    }
  })

  test('人工提交无 Agent 环境变量时仅追加 Host', () => {
    const out = appendCommitTrailers('docs(board): update status\n', {
      hostname: 'workstation-a',
      env: {},
    })
    expect(out).toContain('Host: workstation-a')
    expect(out).not.toContain('Agent-Session:')
  })
})

describe('真实 git 仓库与 hooks 端到端验证', () => {
  test('空 patchouli-go.yaml 与孤立规则均被 pre-commit 拦截；init-config 初始化后合规提交带 trailer', async () => {
    const repoDir = makeTempDir('patchouli-e2e-')
    const skillScriptsDir = path.resolve(import.meta.dir, '../../plugins/patchouli-go/skills/patchouli-go/scripts')

    await $`git init -q`.cwd(repoDir).quiet()
    await $`git config user.name test-user`.cwd(repoDir).quiet()
    await $`git config user.email test@example.invalid`.cwd(repoDir).quiet()
    await $`bun ${path.join(skillScriptsDir, 'install-hooks.ts')}`.cwd(repoDir).quiet()

    // 1. 空 patchouli-go.yaml 不允许提交
    fs.writeFileSync(path.join(repoDir, 'patchouli-go.yaml'), '')
    await $`git add patchouli-go.yaml`.cwd(repoDir).quiet()
    const emptyCfgCommit = await $`git commit -m "chore: empty config"`.cwd(repoDir).nothrow().quiet()
    expect(emptyCfgCommit.exitCode).not.toBe(0)
    expect(emptyCfgCommit.stderr.toString()).toContain('invalid-config')

    // 2. 用 init-config.ts 生成合法配置，但暂存一个未挂入 INDEX.md 的规则 → 仍应被拦截
    await $`bun ${path.join(skillScriptsDir, 'init-config.ts')} --force`.cwd(repoDir).quiet()
    fs.mkdirSync(path.join(repoDir, 'rules'), { recursive: true })
    fs.writeFileSync(path.join(repoDir, 'rules/INDEX.md'), '# Rules\n')
    fs.writeFileSync(path.join(repoDir, 'rules/orphan.md'), '# Orphan\n')
    await $`git add patchouli-go.yaml rules/`.cwd(repoDir).quiet()

    const badCommit = await $`git commit -m "feat(rules): add orphan"`.cwd(repoDir).nothrow().quiet()
    expect(badCommit.exitCode).not.toBe(0)
    expect(badCommit.stderr.toString()).toContain('missing-index-entry')

    // 3. 工作区留未暂存脏文件，同时补齐 INDEX → 合规提交成功并带 trailer
    fs.writeFileSync(path.join(repoDir, 'rules/wip-dirty.md'), 'Bad /Users/demo/leak\n')
    fs.writeFileSync(path.join(repoDir, 'rules/INDEX.md'), '# Rules\n\n- Use orphan -> [orphan.md](orphan.md)\n')
    await $`git add rules/INDEX.md`.cwd(repoDir).quiet()

    const goodCommit = await $`git commit -m "feat(rules): add orphan with index"`
      .cwd(repoDir)
      .env({ ...process.env, CLAUDE_CODE_SESSION_ID: 'deadbeef-1234' })
      .nothrow()
      .quiet()
    expect(goodCommit.exitCode).toBe(0)

    const logMsg = await $`git log -1 --format=%B`.cwd(repoDir).quiet().text()
    expect(logMsg).toContain('Host: ')
    expect(logMsg).toContain('Agent-Session: claude/deadbeef-1234')
  })
})

describe('indexes.ts 本机适用索引范围解析', () => {
  test('按 顶层 → 命中的 hosts/<tag> → hosts/<hostname> 顺序返回实际存在的索引', () => {
    const config: PatchouliConfig = {
      host_tags: {
        'devbox-common': { os: ['linux'] },
        'mac-common': { os: ['darwin'] },
      },
    }
    const existing = new Set([
      '/repo/rules/INDEX.md',
      '/repo/lessons/INDEX.md',
      '/repo/hosts/devbox-common/rules/INDEX.md',
      '/repo/hosts/workstation-a/rules/INDEX.md',
      '/repo/hosts/workstation-a/lessons/INDEX.md',
    ])

    const macRes = resolveApplicableIndexes({
      repoRoot: '/repo',
      config,
      device: makeDevice({ hostname: 'workstation-a', platform: 'darwin', pathExists: p => existing.has(p) }),
    })
    expect(macRes.activeTags).toEqual(['mac-common'])
    expect(macRes.indexes.map(i => `${i.scope}:${i.relPath}`)).toEqual([
      'top:rules/INDEX.md',
      'host:hosts/workstation-a/rules/INDEX.md',
      'top:lessons/INDEX.md',
      'host:hosts/workstation-a/lessons/INDEX.md',
    ])

    const linuxRes = resolveApplicableIndexes({
      repoRoot: '/repo',
      config,
      device: makeDevice({ hostname: 'dev-node-01', platform: 'linux', pathExists: p => existing.has(p) }),
    })
    expect(linuxRes.activeTags).toEqual(['devbox-common'])
    expect(linuxRes.indexes.map(i => `${i.scope}:${i.relPath}`)).toEqual([
      'top:rules/INDEX.md',
      'tag:hosts/devbox-common/rules/INDEX.md',
      'top:lessons/INDEX.md',
    ])
  })

  test('inferInstalledRepoRoot 能从 .agents/skills/patchouli-go/scripts 准确反推仓库根，且 indexes.ts CLI 跨 cwd 可用', async () => {
    expect(inferInstalledRepoRoot('/tmp/demo/.agents/skills/patchouli-go/scripts')).toBe('/tmp/demo')
    expect(inferInstalledRepoRoot('/tmp/zthxxx-skills/skills/patchouli-go/scripts')).toBeNull()

    const repoDir = makeTempDir('patchouli-idx-cli-')
    const otherCwd = makeTempDir('patchouli-other-cwd-')
    const skillScriptsDir = path.resolve(import.meta.dir, '../../plugins/patchouli-go/skills/patchouli-go/scripts')

    fs.mkdirSync(path.join(repoDir, 'rules'), { recursive: true })
    fs.mkdirSync(path.join(repoDir, 'hosts/devbox-common/rules'), { recursive: true })
    fs.writeFileSync(
      path.join(repoDir, 'patchouli-go.yaml'),
      '# yaml-language-server: $schema=./s.json\n%YAML 1.2\n---\nhost_tags:\n  devbox-common:\n    os: [linux]\n',
    )
    fs.writeFileSync(path.join(repoDir, 'rules/INDEX.md'), '# Top Rules\n- top-item\n')
    fs.writeFileSync(path.join(repoDir, 'hosts/devbox-common/rules/INDEX.md'), '# Devbox Rules\n- devbox-item\n')

    const catOut = await $`bun ${path.join(skillScriptsDir, 'indexes.ts')} --repo ${repoDir} --platform linux --hostname dev-node-01 --cat`
      .cwd(otherCwd)
      .quiet()
      .text()
    expect(catOut).toContain('tags: devbox-common')
    expect(catOut).toContain('=== rules/INDEX.md [top]')
    expect(catOut).toContain('- top-item')
    expect(catOut).toContain('=== hosts/devbox-common/rules/INDEX.md [tag:devbox-common]')
    expect(catOut).toContain('- devbox-item')
  })
})

describe('session-start-hook 与客户端 Hook 安装器', () => {
  test('rewriteIndexRelativeLinks 将索引中的相对链接解析为可直接读取的 ~/ 路径', () => {
    const out = rewriteIndexRelativeLinks(
      '- 规则 A → [tool.md](tool.md)\n- 规则 B → [sub.md](topic/sub.md#sec)\n- 外链 → [web](https://example.com)',
      '/Users/demo/kb/rules/INDEX.md',
      '/Users/demo',
    )
    expect(out).toContain('[tool.md](~/kb/rules/tool.md)')
    expect(out).toContain('[sub.md](~/kb/rules/topic/sub.md#sec)')
    expect(out).toContain('[web](https://example.com)')
  })

  test('renderMultiRepoIndexContext 与 session-start-hook.ts 支持三端输出协议与缺仓 fail-open', async () => {
    const fakeHome = makeTempDir('patchouli-hook-home-')
    const repoA = path.join(fakeHome, 'repo-a')
    fs.mkdirSync(path.join(repoA, 'rules'), { recursive: true })
    fs.mkdirSync(path.join(repoA, 'hosts/devbox-common/rules'), { recursive: true })
    fs.writeFileSync(
      path.join(repoA, 'patchouli-go.yaml'),
      '# yaml-language-server: $schema=./s.json\n%YAML 1.2\n---\nhost_tags:\n  devbox-common:\n    os: [linux]\n',
    )
    fs.writeFileSync(path.join(repoA, 'rules/INDEX.md'), '# Top\n- Read [foo.md](foo.md)\n')
    fs.writeFileSync(path.join(repoA, 'hosts/devbox-common/rules/INDEX.md'), '# Devbox\n- Read [bar.md](bar.md)\n')

    const rendered = renderMultiRepoIndexContext({
      repoRoots: ['~/repo-a', '~/does-not-exist'],
      device: makeDevice({ homeDir: fakeHome, hostname: 'dev-01', platform: 'linux', pathExists: p => fs.existsSync(p) }),
    })
    expect(rendered.reposLoaded).toBe(1)
    expect(rendered.indexCount).toBe(2)
    expect(rendered.text).toContain('[foo.md](~/repo-a/rules/foo.md)')
    expect(rendered.text).toContain('[bar.md](~/repo-a/hosts/devbox-common/rules/bar.md)')

    expect(detectHookFormatFromStdin('{"hook_event_name":"SessionStart"}')).toBe('claude')
    expect(detectHookFormatFromStdin('{"hookEventName":"SessionStart","conversationId":"1"}')).toBe('agy')

    const claudeJson = JSON.parse(formatSessionStartHookOutput('claude', rendered.text))
    expect(claudeJson.hookSpecificOutput.hookEventName).toBe('SessionStart')
    expect(claudeJson.hookSpecificOutput.additionalContext).toContain('repo-a')

    const agyJson = JSON.parse(formatSessionStartHookOutput('agy', rendered.text))
    expect(agyJson.injectSteps[0].systemMessage.systemMessage).toContain('repo-a')

    const skillScriptsDir = path.resolve(import.meta.dir, '../../plugins/patchouli-go/skills/patchouli-go/scripts')
    const cfgPath = defaultUserConfigPath(fakeHome, {})
    saveUserReposConfig([repoA], cfgPath, fakeHome)
    const cliOut = await $`bun ${path.join(skillScriptsDir, 'session-start-hook.ts')} --config ${cfgPath} --format agy --platform linux --hostname dev-01`
      .env({ ...process.env, HOME: fakeHome })
      .quiet()
      .text()
    const parsedCli = JSON.parse(cliOut)
    expect(parsedCli.injectSteps[0].systemMessage.systemMessage).toContain('hosts/devbox-common/rules/INDEX.md')
  })

  test('固定全局配置 (~/.config/patchouli-go/patchouli-go.yaml) 缺失、为空或目录不存在时严格报错，合规时正常注入', async () => {
    const fakeHome = makeTempDir('patchouli-reg-home-')
    const repoDir = path.join(fakeHome, 'kb-one')
    fs.mkdirSync(path.join(repoDir, 'rules'), { recursive: true })
    fs.writeFileSync(path.join(repoDir, 'rules/INDEX.md'), '# One\n- Rule -> [a.md](a.md)\n')

    const cfgPath = defaultUserConfigPath(fakeHome, {})
    expect(cfgPath).toBe(path.join(fakeHome, '.config/patchouli-go/patchouli-go.yaml'))
    expect(loadUserReposConfig(cfgPath)).toEqual([])

    const skillScriptsDir = path.resolve(import.meta.dir, '../../plugins/patchouli-go/skills/patchouli-go/scripts')
    const envWithFakeHome = { ...process.env, HOME: fakeHome }

    // 1. 配置文件不存在 -> 报错 exit 1
    const missingRes = await $`bun ${path.join(skillScriptsDir, 'session-start-hook.ts')} --config ${cfgPath} --format claude`
      .env(envWithFakeHome)
      .nothrow()
      .quiet()
    expect(missingRes.exitCode).toBe(1)
    expect(missingRes.stderr.toString()).toContain('缺少全局配置文件')

    // 1b. register.ts init 生成带 $schema、GitHub 链接与 %YAML 1.2 的模板
    await $`bun ${path.join(skillScriptsDir, 'register.ts')} init --config ${cfgPath}`.env(envWithFakeHome).quiet()
    const initRaw = fs.readFileSync(cfgPath, 'utf8')
    expect(initRaw).toContain('# yaml-language-server: $schema=')
    expect(initRaw).toContain('https://github.com/zthxxx/zthxxx-skills/tree/main/plugins/patchouli-go')
    expect(initRaw).toContain('%YAML 1.2')

    // 1c. 缺少 %YAML 1.2 标记的全局配置 -> 严格报错
    fs.writeFileSync(cfgPath, `repos:\n  - ${repoDir}\n`, 'utf8')
    const missingHeaderCheck = loadUserReposConfigStrict({ configPath: cfgPath, homeDir: fakeHome })
    expect(missingHeaderCheck.error).toContain('%YAML 1.2')

    // 2. 指向不存在的仓库目录 -> 报错 exit 1
    saveUserReposConfig(['~/missing-repo'], cfgPath, fakeHome)
    const badPathCheck = loadUserReposConfigStrict({ configPath: cfgPath, homeDir: fakeHome })
    expect(badPathCheck.error).toContain('missing-repo')
    const badPathRes = await $`bun ${path.join(skillScriptsDir, 'session-start-hook.ts')} --config ${cfgPath} --format claude`
      .env(envWithFakeHome)
      .nothrow()
      .quiet()
    expect(badPathRes.exitCode).toBe(1)
    expect(badPathRes.stderr.toString()).toContain('missing-repo')

    // 3. 写入真实仓库后 -> exit 0 并正确注入 (命令不传 --repo)
    saveUserReposConfig([repoDir, repoDir], cfgPath, fakeHome)
    expect(loadUserReposConfig(cfgPath)).toEqual(['~/kb-one'])
    await $`bun ${path.join(skillScriptsDir, 'register.ts')} add ${repoDir} --config ${cfgPath}`.env(envWithFakeHome).quiet()
    const hookOut = await $`bun ${path.join(skillScriptsDir, 'session-start-hook.ts')} --config ${cfgPath} --format claude`
      .env(envWithFakeHome)
      .quiet()
      .text()
    const parsed = JSON.parse(hookOut)
    expect(parsed.hookSpecificOutput.additionalContext).toContain('Repository: kb-one')
    expect(parsed.hookSpecificOutput.additionalContext).toContain('[a.md](~/kb-one/rules/a.md)')

    // 4. 移除后 repos 为空 -> 报错 exit 1
    await $`bun ${path.join(skillScriptsDir, 'register.ts')} remove ${repoDir} --config ${cfgPath}`.env(envWithFakeHome).quiet()
    expect(loadUserReposConfig(cfgPath)).toEqual([])
    const emptyRes = await $`bun ${path.join(skillScriptsDir, 'session-start-hook.ts')} --config ${cfgPath} --format claude`
      .env(envWithFakeHome)
      .nothrow()
      .quiet()
    expect(emptyRes.exitCode).toBe(1)
    expect(emptyRes.stderr.toString()).toContain('repos 列表为空')
  })

  test('install-client-hooks.ts 生成不带 --repo 参数的命令并幂等合并配置，支持卸载', () => {
    const fakeHome = makeTempDir('patchouli-inst-home-')
    const scriptPath = path.join(fakeHome, 'kb/.agents/skills/patchouli-go/scripts/session-start-hook.ts')

    fs.mkdirSync(path.join(fakeHome, '.claude'), { recursive: true })
    fs.writeFileSync(
      path.join(fakeHome, '.claude/settings.json'),
      JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'echo orca' }] }] } }, null, 2),
    )
    fs.mkdirSync(path.join(fakeHome, '.gemini/config'), { recursive: true })
    fs.writeFileSync(
      path.join(fakeHome, '.gemini/config/hooks.json'),
      JSON.stringify({ 'orca-status': { Stop: [{ type: 'command', command: 'echo orca' }] } }, null, 2),
    )

    const cmd = buildHookCommand({ scriptPath, format: 'claude', homeDir: fakeHome })
    expect(cmd).toContain('--format claude')
    expect(cmd).not.toContain('--repo')

    const r1 = applyClientHookInstall({ client: 'claude', scriptPath, homeDir: fakeHome })
    expect(r1.changed).toBe(true)
    const r2 = applyClientHookInstall({ client: 'claude', scriptPath, homeDir: fakeHome })
    expect(r2.changed).toBe(false)

    const claudeCfg = JSON.parse(fs.readFileSync(path.join(fakeHome, '.claude/settings.json'), 'utf8'))
    expect(claudeCfg.hooks.SessionStart).toHaveLength(2)
    expect(claudeCfg.hooks.SessionStart[0].hooks[0].command).toBe('echo orca')
    expect(claudeCfg.hooks.SessionStart[1].matcher).toBe('startup|resume|clear|compact')

    const agyRes = applyClientHookInstall({ client: 'agy', scriptPath, homeDir: fakeHome })
    expect(agyRes.changed).toBe(true)
    const agyCfg = JSON.parse(fs.readFileSync(path.join(fakeHome, '.gemini/config/hooks.json'), 'utf8'))
    expect(agyCfg['orca-status']).toBeDefined()
    expect(agyCfg['patchouli-go'].SessionStart[0].command).toContain('--format agy')

    const removed = applyClientHookInstall({ client: 'claude', scriptPath, homeDir: fakeHome, uninstall: true })
    expect(removed.changed).toBe(true)
    const claudeAfter = JSON.parse(fs.readFileSync(path.join(fakeHome, '.claude/settings.json'), 'utf8'))
    expect(claudeAfter.hooks.SessionStart).toHaveLength(1)
  })
})
