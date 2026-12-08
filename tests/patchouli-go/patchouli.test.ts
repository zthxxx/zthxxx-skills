/**
 * patchouli-go 核心库、配置初始化与 git hooks 单元测试
 *
 * 与生产环境完全隔离：内存 RepoSnapshot + os.tmpdir() 临时仓库，经 DeviceContext / options 注入
 * 替换 hostname、platform、homeDir 与 pathExists，绝不使用 mock/spy。
 * 采用固定种子 PRNG (mulberry32) 做 property-based 不变量测试，并辅以真实 git hook 端到端验证。
 *
 * 用法: bun test tests/patchouli-go/
 */

import type { DeviceContext, PatchouliConfig, RepoSnapshot } from '../../skills/patchouli-go/scripts/lib'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { $ } from 'bun'
import { afterEach, describe, expect, test } from 'bun:test'
import { initConfigFile } from '../../skills/patchouli-go/scripts/init-config'
import {
  appendCommitTrailers,
  DEFAULT_CONFIG,
  lintRepository,
  loadConfigFromSnapshot,
  parsePatchouliYaml,
  resolveDeviceTags,
  runLint,
  slugifyGitHubHeading,
} from '../../skills/patchouli-go/scripts/lib'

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

describe('patchouli-go.yaml 解析、必填校验、模板与设备 tag 匹配', () => {
  test('合法 YAML 配置完整解析，含 $schema、host_tags 与 forbidden_names', () => {
    const yaml = [
      '# yaml-language-server: $schema=./references/patchouli-go.schema.json',
      'forbidden_names:',
      '  - secret-personal-repo',
      'extra_secret_patterns:',
      '  - name: corp-key',
      '    pattern: "CORP_[0-9]{8}"',
      'host_tags:',
      '  devbox-common:',
      '    os: [linux]',
      '    hostname_patterns: ["^dev-node-"]',
      '  mac-work:',
      '    hostnames: [workstation-a, workstation-b]',
    ].join('\n')

    const { config, errors } = parsePatchouliYaml(yaml)
    expect(errors).toEqual([])
    expect(config.forbidden_names).toEqual(['secret-personal-repo'])
    expect(config.extra_secret_patterns).toEqual([{ name: 'corp-key', pattern: 'CORP_[0-9]{8}' }])
    expect(resolveDeviceTags(config, { hostname: 'dev-node-01', platform: 'linux' })).toEqual(['devbox-common'])
    expect(resolveDeviceTags(config, { hostname: 'workstation-a', platform: 'darwin' })).toEqual(['mac-work'])
    expect(resolveDeviceTags(config, { hostname: 'other-linux', platform: 'linux' })).toEqual([])
  })

  test('空文件、仅注释文件、缺 $schema 或缺必填字段均返回 invalid-config', () => {
    expect(parsePatchouliYaml('').errors.length).toBeGreaterThan(0)
    expect(parsePatchouliYaml('# yaml-language-server: $schema=./s.json\n# only comments\n').errors.length).toBeGreaterThan(0)
    expect(parsePatchouliYaml('forbidden_names: []\nextra_secret_patterns: []\nhost_tags: {}\n').errors.some(e => e.message.includes('$schema'))).toBe(true)
    expect(parsePatchouliYaml('# yaml-language-server: $schema=./s.json\nforbidden_names: []\n').errors.length).toBe(2)
    expect(parsePatchouliYaml('# yaml-language-server: $schema=./s.json\nforbidden_names: [unclosed').errors.length).toBeGreaterThan(0)
  })

  test('仓库缺少 patchouli-go.yaml 触发 missing-config，内置模板与 init-config.ts 产出直接通过校验', async () => {
    const emptyRepo = makeSnapshot({ 'README.md': '# Empty\n' })
    const missing = loadConfigFromSnapshot(emptyRepo)
    expect(missing.errors.map(e => e.rule)).toEqual(['missing-config'])

    const templatePath = path.resolve(import.meta.dir, '../../skills/patchouli-go/references/patchouli-go.template.yaml')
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
      })
      const res = runLint({ snapshot, config: DEFAULT_CONFIG, device: makeDevice() })
      expect(res.issues.some(i => i.rule === 'missing-index-entry' && i.file === `rules/${orphan}.md`)).toBe(true)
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

describe('绝对路径、~/ 环境路径作用域、禁止词与密钥守卫', () => {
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

  test('forbidden_names 与密钥在全文 (含代码块) 拦截，但跳过 patchouli-go.yaml 自身', () => {
    const config: PatchouliConfig = {
      ...DEFAULT_CONFIG,
      forbidden_names: ['private-parent-repo'],
      extra_secret_patterns: [{ name: 'corp-tok', pattern: 'CORP_TOK_[0-9]{10}' }],
    }
    const fakeGhToken = `ghp_${'a1B2c3D4e5'.repeat(4)}`
    const snapshot = makeSnapshot({
      'patchouli-go.yaml': [
        '# yaml-language-server: $schema=./schema.json',
        'forbidden_names:',
        '  - private-parent-repo',
        'extra_secret_patterns:',
        '  - name: corp-tok',
        '    pattern: CORP_TOK_[0-9]{10}',
        'host_tags: {}',
      ].join('\n'),
      'README.md': [
        '```sh',
        'echo private-parent-repo',
        `TOKEN=${fakeGhToken}`,
        'CORP=CORP_TOK_1234567890',
        '```',
      ].join('\n'),
    })

    const res = runLint({ snapshot, config, device: makeDevice() })
    expect(res.issues.every(i => i.file === 'README.md')).toBe(true)
    expect(res.issues.map(i => i.rule).sort()).toEqual(['forbidden-name', 'secret-detected', 'secret-detected'])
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
    const skillScriptsDir = path.resolve(import.meta.dir, '../../skills/patchouli-go/scripts')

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

    // 2. 用 init-config.ts 生成合法模板，但暂存一个未挂入 INDEX.md 的规则 → 仍应被拦截
    await $`bun ${path.join(skillScriptsDir, 'init-config.ts')} --force`.cwd(repoDir).quiet()
    fs.mkdirSync(path.join(repoDir, 'rules'), { recursive: true })
    fs.writeFileSync(path.join(repoDir, 'rules/INDEX.md'), '# Rules\n')
    fs.writeFileSync(path.join(repoDir, 'rules/orphan.md'), '# Orphan\n')
    await $`git add patchouli-go.yaml rules/`.cwd(repoDir).quiet()

    const badCommit = await $`git commit -m "feat(rules): add orphan"`.cwd(repoDir).nothrow().quiet()
    expect(badCommit.exitCode).not.toBe(0)
    expect(badCommit.stderr.toString()).toContain('missing-index-entry')

    // 3. 在工作区留一个未暂存脏文件 (模拟同机其他 Agent 局部编辑)，同时补齐 INDEX → 合规提交成功并带 trailer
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
