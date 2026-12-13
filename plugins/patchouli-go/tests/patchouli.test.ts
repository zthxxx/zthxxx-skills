/**
 * patchouli-go 核心库、配置初始化与 git hooks 单元测试
 *
 * 与生产环境完全隔离：内存 RepoSnapshot + os.tmpdir() 临时仓库，经 DeviceContext / options 注入
 * 替换 hostname、platform、homeDir 与 pathExists，绝不使用 mock/spy。
 * 采用固定种子 PRNG (mulberry32) 做 property-based 不变量测试，并辅以真实 git hook 端到端验证。
 *
 * 用法: bun test patchouli.test.ts
 */

import type { DeviceContext, PatchouliConfig, RepoSnapshot } from '../skills/patchouli-go/scripts/lib/types'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { $ } from 'bun'
import { afterEach, describe, expect, test } from 'bun:test'
import { initConfigFile } from '../skills/patchouli-go/scripts/init-config'
import {
  defaultGlobalSkillLinkPath,
  defaultUserConfigPath,
  isRunningFromPluginSourceRepo,
  loadUserReposConfig,
  loadUserReposConfigStrict,
  saveUserReposConfig,
  syncGlobalSkillLink,
} from '../skills/patchouli-go/scripts/lib/config/global-config'
import {
  DEFAULT_CONFIG,
  loadConfigFromSnapshot,
  parsePatchouliYaml,
  resolveDeviceTags,
} from '../skills/patchouli-go/scripts/lib/config/repo-config'
import { appendCommitTrailers } from '../skills/patchouli-go/scripts/lib/git/trailers'
import {
  detectHookFormatFromStdin,
  formatSessionStartHookOutput,
} from '../skills/patchouli-go/scripts/lib/hook-protocol'
import { collectRepoIndexSections } from '../skills/patchouli-go/scripts/lib/indexes/collect'
import {
  loadSessionStartTemplate,
  loadSkillBodyForInjection,
  renderSessionStartContext,
  stripMarkdownFrontmatter,
} from '../skills/patchouli-go/scripts/lib/indexes/render'
import { resolveApplicableIndexes } from '../skills/patchouli-go/scripts/lib/indexes/resolve'
import { lintRepository, runLint } from '../skills/patchouli-go/scripts/lib/lint/engine'
import {
  rewriteIndexLinksToRepoRelative,
  rewriteIndexRelativeLinks,
  slugifyGitHubHeading,
} from '../skills/patchouli-go/scripts/lib/markdown'
import { inferInstalledRepoRoot } from '../skills/patchouli-go/scripts/lib/paths'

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

describe('patchouli-go.yaml 解析、必填 scope / 可选 entry 与 host_tags 校验', () => {
  test('缺失配置文件时报错；仅填 scope 即可通过；完整解析 entry 与 host_tags', () => {
    const noCfg = loadConfigFromSnapshot(makeSnapshot({ 'README.md': '# Simple\n' }))
    expect(noCfg.errors.length).toBeGreaterThan(0)
    expect(noCfg.errors[0]!.message).toContain('patchouli-go.yaml')

    const minimalYaml = [
      '# yaml-language-server: $schema=./references/patchouli-go.schema.json',
      '%YAML 1.2',
      '---',
      'scope: 单设备测试知识经验仓库',
    ].join('\n')
    const minimal = parsePatchouliYaml(minimalYaml)
    expect(minimal.errors).toEqual([])
    expect(minimal.config.scope).toBe('单设备测试知识经验仓库')
    expect(minimal.config.entry).toBe('AGENTS.md')
    expect(minimal.config.host_tags).toEqual({})

    const fullYaml = [
      '# yaml-language-server: $schema=./references/patchouli-go.schema.json',
      '%YAML 1.2',
      '---',
      'scope: 跨设备共享知识经验仓库',
      'entry: ./docs/ENTRY.md',
      'host_tags:',
      '  linux-servers:',
      '    os: [linux]',
      '    hostname_patterns: ["^dev-node-"]',
      '  mac-work:',
      '    hostnames: [workstation-a, workstation-b]',
    ].join('\n')

    const { config, errors } = parsePatchouliYaml(fullYaml)
    expect(errors).toEqual([])
    expect(config.scope).toBe('跨设备共享知识经验仓库')
    expect(config.entry).toBe('docs/ENTRY.md')
    expect(resolveDeviceTags(config, { hostname: 'dev-node-01', platform: 'linux' })).toEqual(['linux-servers'])
    expect(resolveDeviceTags(config, { hostname: 'workstation-a', platform: 'darwin' })).toEqual(['mac-work'])
    expect(resolveDeviceTags(config, { hostname: 'other-linux', platform: 'linux' })).toEqual([])
  })

  test('空文件、仅注释、缺 $schema、缺 %YAML 1.2、缺 scope、非法 entry、空 host_tags 或未定义字段均返回 invalid-config', () => {
    expect(parsePatchouliYaml('').errors.length).toBeGreaterThan(0)
    expect(parsePatchouliYaml('# yaml-language-server: $schema=./s.json\n%YAML 1.2\n---\n# only comments\n').errors.length).toBeGreaterThan(0)
    expect(parsePatchouliYaml('%YAML 1.2\n---\nscope: demo\n').errors.some(e => e.message.includes('$schema'))).toBe(true)
    expect(parsePatchouliYaml('# yaml-language-server: $schema=./s.json\nscope: demo\n').errors.some(e => e.message.includes('%YAML 1.2'))).toBe(true)
    expect(parsePatchouliYaml('# yaml-language-server: $schema=./s.json\n%YAML 1.2\n---\nhost_tags:\n  a: { os: [linux] }\n').errors.some(e => e.message.includes('scope'))).toBe(true)
    expect(parsePatchouliYaml('# yaml-language-server: $schema=./s.json\n%YAML 1.2\n---\nscope: demo\nentry: ../escape.md\n').errors.some(e => e.message.includes('entry'))).toBe(true)
    expect(parsePatchouliYaml('# yaml-language-server: $schema=./s.json\n%YAML 1.2\n---\nscope: demo\nhost_tags: {}\n').errors.length).toBeGreaterThan(0)
    expect(parsePatchouliYaml('# yaml-language-server: $schema=./s.json\n%YAML 1.2\n---\nscope: demo\nunknown_key: true\n').errors.some(e => e.message.includes('unknown_key'))).toBe(true)
    expect(parsePatchouliYaml('# yaml-language-server: $schema=./s.json\n%YAML 1.2\n---\nscope: demo\nhost_tags: [unclosed').errors.length).toBeGreaterThan(0)
  })

  test('显式声明的 entry 文件不存在时触发 invalid-config', () => {
    const cfg = parsePatchouliYaml('# yaml-language-server: $schema=./s.json\n%YAML 1.2\n---\nscope: demo\nentry: docs/MISSING.md\n')
    expect(cfg.errors).toEqual([])
    const res = runLint({
      snapshot: makeSnapshot({ 'README.md': '# Demo\n' }),
      config: cfg.config,
      device: makeDevice(),
    })
    expect(res.issues.map(i => `${i.file}:${i.rule}`)).toEqual(['patchouli-go.yaml:invalid-config'])
  })

  test('内置模板与 init-config.ts 产出直接通过校验', async () => {
    const templatePath = path.resolve(import.meta.dir, '../skills/patchouli-go/references/patchouli-go.template.yaml')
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

  test('lessons/INDEX.md 支持指向主题目录，且存在主题子 INDEX.md 时递归校验两层可达性', () => {
    // 1. 无子 INDEX.md：顶层直接链接主题目录即可覆盖目录内全部文档
    const dirLinked = makeSnapshot({
      'lessons/INDEX.md': '# Lessons\n\n- [topic-a/](topic-a/) — 主题 A 讨论\n',
      'lessons/topic-a/note-1.md': '# Note 1\n',
      'lessons/topic-a/note-2.md': '# Note 2\n',
    })
    expect(runLint({ snapshot: dirLinked, config: DEFAULT_CONFIG, device: makeDevice() }).issues).toEqual([])

    // 2. 有子 INDEX.md：顶层链接目录覆盖子索引，子索引负责覆盖其下文档 (漏链则拦截)
    const nestedOk = makeSnapshot({
      'lessons/INDEX.md': '# Lessons\n\n- [topic-b/](topic-b/) — 主题 B 讨论\n',
      'lessons/topic-b/INDEX.md': '# Topic B\n\n- [doc-1.md](doc-1.md)\n',
      'lessons/topic-b/doc-1.md': '# Doc 1\n',
    })
    expect(runLint({ snapshot: nestedOk, config: DEFAULT_CONFIG, device: makeDevice() }).issues).toEqual([])

    const nestedMissing = makeSnapshot({
      'lessons/INDEX.md': '# Lessons\n\n- [topic-b/](topic-b/) — 主题 B 讨论\n',
      'lessons/topic-b/INDEX.md': '# Topic B\n\n- [doc-1.md](doc-1.md)\n',
      'lessons/topic-b/doc-1.md': '# Doc 1\n',
      'lessons/topic-b/orphan.md': '# Orphan\n',
    })
    const res = runLint({ snapshot: nestedMissing, config: DEFAULT_CONFIG, device: makeDevice() })
    expect(res.issues.map(i => `${i.file}:${i.rule}`)).toEqual(['lessons/topic-b/orphan.md:missing-index-entry'])
    expect(res.issues[0]!.message).toContain('lessons/topic-b/INDEX.md')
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
        'cat /Users/demo/notes.txt',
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
        'linux-servers': { os: ['linux'] },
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
      'rules/common.md': 'Shared dir `~/.config/browser-profiles` and missing `~/.missing-top` and placeholder `~/repos/<repo>`\n',
      'hosts/linux-servers/rules/INDEX.md': '- [box](box.md)\n',
      'hosts/linux-servers/rules/box.md': 'Linux path `~/.linux-only`\n',
      'hosts/workstation-b/rules/INDEX.md': '- [laptop](laptop.md)\n',
      'hosts/workstation-b/rules/laptop.md': 'Other host path `~/.other-only`\n',
    })

    const macRes = runLint({ snapshot, config, device: macDevice })
    expect(macRes.issues.map(i => `${i.file}:${i.rule}`)).toEqual(['rules/common.md:missing-home-path'])

    const linuxRes = runLint({ snapshot, config, device: linuxDevice })
    expect(linuxRes.issues.map(i => `${i.file}:${i.rule}`)).toEqual([
      'hosts/linux-servers/rules/box.md:missing-home-path',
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
    const skillScriptsDir = path.resolve(import.meta.dir, '../skills/patchouli-go/scripts')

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
      ...DEFAULT_CONFIG,
      scope: '测试多设备仓库',
      host_tags: {
        'linux-servers': { os: ['linux'] },
        'mac-common': { os: ['darwin'] },
      },
    }
    const existing = new Set([
      '/repo/rules/INDEX.md',
      '/repo/lessons/INDEX.md',
      '/repo/hosts/linux-servers/rules/INDEX.md',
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
    expect(linuxRes.activeTags).toEqual(['linux-servers'])
    expect(linuxRes.indexes.map(i => `${i.scope}:${i.relPath}`)).toEqual([
      'top:rules/INDEX.md',
      'tag:hosts/linux-servers/rules/INDEX.md',
      'top:lessons/INDEX.md',
    ])
  })

  test('inferInstalledRepoRoot 能从 .agents/skills/patchouli-go/scripts 准确反推仓库根，且 indexes.ts CLI 跨 cwd 可用', async () => {
    expect(inferInstalledRepoRoot('/tmp/demo/.agents/skills/patchouli-go/scripts')).toBe('/tmp/demo')
    expect(inferInstalledRepoRoot('/tmp/zthxxx-skills/skills/patchouli-go/scripts')).toBeNull()

    const repoDir = makeTempDir('patchouli-idx-cli-')
    const otherCwd = makeTempDir('patchouli-other-cwd-')
    const skillScriptsDir = path.resolve(import.meta.dir, '../skills/patchouli-go/scripts')

    fs.mkdirSync(path.join(repoDir, 'rules'), { recursive: true })
    fs.mkdirSync(path.join(repoDir, 'hosts/linux-servers/rules'), { recursive: true })
    fs.writeFileSync(
      path.join(repoDir, 'patchouli-go.yaml'),
      '# yaml-language-server: $schema=./s.json\n%YAML 1.2\n---\nscope: CLI 索引测试仓库\nhost_tags:\n  linux-servers:\n    os: [linux]\n',
    )
    fs.writeFileSync(path.join(repoDir, 'rules/INDEX.md'), '# Top Rules\n- top-item\n')
    fs.writeFileSync(path.join(repoDir, 'hosts/linux-servers/rules/INDEX.md'), '# Linux Rules\n- linux-item\n')

    const catOut = await $`bun ${path.join(skillScriptsDir, 'indexes.ts')} --repo ${repoDir} --platform linux --hostname dev-node-01 --cat`
      .cwd(otherCwd)
      .quiet()
      .text()
    expect(catOut).toContain('tags: linux-servers')
    expect(catOut).toContain('=== rules/INDEX.md [top]')
    expect(catOut).toContain('- top-item')
    expect(catOut).toContain('=== hosts/linux-servers/rules/INDEX.md [tag:linux-servers]')
    expect(catOut).toContain('- linux-item')
  })

  test('在非 patchouli-go 仓库目录下不传 --repo 运行 indexes.ts 时自动回退读取全局配置中的所有仓库', async () => {
    const fakeHome = makeTempDir('patchouli-idx-fallback-home-')
    const nonKbRepo = makeTempDir('patchouli-non-kb-git-')
    const kbOne = path.join(fakeHome, 'kb-one')
    const kbTwo = path.join(fakeHome, 'kb-two')
    const skillScriptsDir = path.resolve(import.meta.dir, '../skills/patchouli-go/scripts')

    await $`git init -q`.cwd(nonKbRepo).quiet()
    fs.mkdirSync(path.join(kbOne, 'rules'), { recursive: true })
    fs.mkdirSync(path.join(kbTwo, 'lessons'), { recursive: true })
    fs.writeFileSync(path.join(kbOne, 'patchouli-go.yaml'), '# yaml-language-server: $schema=./s.json\n%YAML 1.2\n---\nscope: One\n')
    fs.writeFileSync(path.join(kbTwo, 'patchouli-go.yaml'), '# yaml-language-server: $schema=./s.json\n%YAML 1.2\n---\nscope: Two\n')
    fs.writeFileSync(path.join(kbOne, 'rules/INDEX.md'), '# KB One Rules\n- [a.md](a.md) — Rule A\n')
    fs.writeFileSync(path.join(kbTwo, 'lessons/INDEX.md'), '# KB Two Lessons\n- [topic/](topic/) — Topic B\n')

    const xdgDir = path.join(fakeHome, 'xdg')
    const cfgPath = path.join(xdgDir, 'patchouli-go', 'patchouli-go.yaml')
    saveUserReposConfig([kbOne, kbTwo], cfgPath, fakeHome)

    const catOut = await $`bun ${path.join(skillScriptsDir, 'indexes.ts')} --cat`
      .cwd(nonKbRepo)
      .env({ ...process.env, HOME: fakeHome, XDG_CONFIG_HOME: xdgDir })
      .quiet()
      .text()
    expect(catOut).toContain('kb-one')
    expect(catOut).toContain('- [a.md](a.md) — Rule A')
    expect(catOut).toContain('kb-two')
    expect(catOut).toContain('- [topic/](topic/) — Topic B')

    const jsonOut = await $`bun ${path.join(skillScriptsDir, 'indexes.ts')} --json`
      .cwd(nonKbRepo)
      .env({ ...process.env, HOME: fakeHome, XDG_CONFIG_HOME: xdgDir })
      .quiet()
      .text()
    const parsedJson = JSON.parse(jsonOut)
    expect(parsedJson.repos).toHaveLength(2)
  })
})

describe('session-start-hook 与分层模板渲染', () => {
  test('rewriteIndexRelativeLinks 与 rewriteIndexLinksToRepoRelative 正确改写文件与目录链接', () => {
    const homeOut = rewriteIndexRelativeLinks(
      '- 规则 A → [tool.md](tool.md)\n- 规则 B → [sub.md](topic/sub.md#sec)\n- 目录 → [topic/](topic/)\n- 外链 → [web](https://example.com)',
      '/Users/demo/kb/rules/INDEX.md',
      '/Users/demo',
    )
    expect(homeOut).toContain('[tool.md](~/kb/rules/tool.md)')
    expect(homeOut).toContain('[sub.md](~/kb/rules/topic/sub.md#sec)')
    expect(homeOut).toContain('[topic/](~/kb/rules/topic/)')
    expect(homeOut).toContain('[web](https://example.com)')

    const repoRelTop = rewriteIndexLinksToRepoRelative(
      '- [tool.md](tool.md)\n- [runtime-topic/](runtime-topic/)\n- [escape.md](../../other-kb/a.md)',
      '/Users/demo/kb/lessons/INDEX.md',
      '/Users/demo/kb',
      '/Users/demo',
    )
    expect(repoRelTop).toContain('[tool.md](lessons/tool.md)')
    expect(repoRelTop).toContain('[runtime-topic/](lessons/runtime-topic/)')
    expect(repoRelTop).toContain('[escape.md](~/other-kb/a.md)')

    const repoRelHost = rewriteIndexLinksToRepoRelative(
      '- [host-ops.md](host-ops.md)',
      '/Users/demo/kb/hosts/workstation-a/rules/INDEX.md',
      '/Users/demo/kb',
      '/Users/demo',
    )
    expect(repoRelHost).toContain('[host-ops.md](hosts/workstation-a/rules/host-ops.md)')
  })

  test('分层收集、三段模板渲染与三端输出协议', async () => {
    const fakeHome = makeTempDir('patchouli-hook-home-')
    const repoA = path.join(fakeHome, 'repo-a')
    fs.mkdirSync(path.join(repoA, 'rules'), { recursive: true })
    fs.mkdirSync(path.join(repoA, 'hosts/linux-servers/rules'), { recursive: true })
    fs.writeFileSync(
      path.join(repoA, 'patchouli-go.yaml'),
      [
        '# yaml-language-server: $schema=./s.json',
        '%YAML 1.2',
        '---',
        'scope: 共享测试知识经验仓库 (Linux 与 Mac)',
        'entry: GUIDE.md',
        'host_tags:',
        '  linux-servers:',
        '    os: [linux]',
      ].join('\n'),
    )
    fs.writeFileSync(path.join(repoA, 'rules/INDEX.md'), '# Top\n\nIntro line\n\n- [foo.md](foo.md) — Foo 规范\n')
    fs.writeFileSync(path.join(repoA, 'hosts/linux-servers/rules/INDEX.md'), '# Linux\n- [bar.md](bar.md) — Bar 增量\n')
    fs.mkdirSync(path.join(repoA, 'lessons'), { recursive: true })
    fs.writeFileSync(path.join(repoA, 'lessons/INDEX.md'), '# Lessons\n\n*(暂无条目)*\n')

    // 阶段 2: 收集与解析 (按仓库分层，链接为仓内相对路径，不含模板排版)
    const collected = collectRepoIndexSections({
      repoRoots: ['~/repo-a', '~/does-not-exist'],
      configDisplayPath: '~/.config/patchouli-go/patchouli-go.yaml',
      device: makeDevice({ homeDir: fakeHome, hostname: 'dev-01', platform: 'linux', pathExists: p => fs.existsSync(p) }),
    })
    expect(collected.configErrors).toEqual([])
    expect(collected.reposLoaded).toBe(1)
    expect(collected.indexCount).toBe(2)
    expect(collected.repos).toHaveLength(1)
    expect(collected.repos[0]!.repoName).toBe('repo-a')
    expect(collected.repos[0]!.repoDisplayPath).toBe('~/repo-a')
    expect(collected.repos[0]!.scope).toBe('共享测试知识经验仓库 (Linux 与 Mac)')
    expect(collected.repos[0]!.entry).toBe('GUIDE.md')
    expect(collected.repos[0]!.zones).toHaveLength(1)
    expect(collected.repos[0]!.zones[0]!.zone).toBe('rules')
    expect(collected.repos[0]!.zones[0]!.items).toEqual([
      '- [foo.md](rules/foo.md) — Foo 规范',
      '- [bar.md](hosts/linux-servers/rules/bar.md) — Bar 增量',
    ])

    // 阶段 3: 三段模板加载与 SKILL.md 单源聚合渲染 (纯函数，不访问知识经验仓库文件系统)
    expect(stripMarkdownFrontmatter('---\nname: demo\n---\n\n# Title\nBody\n')).toBe('# Title\nBody')
    const skillCtx = loadSkillBodyForInjection({ homeDir: os.homedir() })
    expect(skillCtx.skillBody).not.toContain('name: patchouli-go')
    expect(skillCtx.skillBody).toContain('# `patchouli-go`')
    expect(skillCtx.skillBody).toContain('references/maintenance.md)')
    expect(skillCtx.skillBody).toContain('references/setup.md')
    expect(skillCtx.skillBody).not.toContain('<skill-dir>')

    const renderedText = renderSessionStartContext(collected)
    expect(renderedText.startsWith('<patchouli-go-inject-index>')).toBe(true)
    expect(renderedText.endsWith('</patchouli-go-inject-index>')).toBe(true)
    expect(renderedText).toContain('# `patchouli-go`')
    expect(renderedText).toContain('references/maintenance.md)')
    expect(renderedText).not.toContain('name: patchouli-go')
    expect(renderedText).toContain('## Repo: repo-a')
    expect(renderedText).toContain('- Scope: 共享测试知识经验仓库 (Linux 与 Mac)')
    expect(renderedText).toContain('- Path: `~/repo-a` (写入或了解跨仓引用边界前先读: `repo-a/GUIDE.md`)')
    expect(renderedText).toContain('### rules')
    expect(renderedText).toContain('[foo.md](rules/foo.md)')
    expect(renderedText).toContain('[bar.md](hosts/linux-servers/rules/bar.md)')
    expect(renderedText).not.toContain('Intro line')
    expect(renderedText).not.toContain('### lessons')

    // 阶段 4: 客户端协议封装
    expect(detectHookFormatFromStdin('{"hook_event_name":"SessionStart"}')).toBe('claude')
    expect(detectHookFormatFromStdin('{"hookEventName":"SessionStart","conversationId":"1"}')).toBe('agy')

    const claudeJson = JSON.parse(formatSessionStartHookOutput('claude', renderedText))
    expect(claudeJson.hookSpecificOutput.hookEventName).toBe('SessionStart')
    expect(claudeJson.hookSpecificOutput.additionalContext).toContain('## Repo: repo-a')

    const agyJson = JSON.parse(formatSessionStartHookOutput('agy', renderedText))
    expect(agyJson.injectSteps[0].systemMessage.systemMessage).toContain('## Repo: repo-a')

    const skillScriptsDir = path.resolve(import.meta.dir, '../skills/patchouli-go/scripts')
    const cfgPath = defaultUserConfigPath(fakeHome, {})
    saveUserReposConfig([repoA], cfgPath, fakeHome)
    const cliOut = await $`bun ${path.join(skillScriptsDir, 'session-start-hook.ts')} --config ${cfgPath} --format agy --platform linux --hostname dev-01`
      .env({ ...process.env, HOME: fakeHome })
      .quiet()
      .text()
    const parsedCli = JSON.parse(cliOut)
    expect(parsedCli.injectSteps[0].systemMessage.systemMessage).toContain('hosts/linux-servers/rules/bar.md')

    // 支持自定义三段式 Markdown 模板渲染 (仅替换渲染阶段模板，无需重新收集)
    const customTpl = path.join(fakeHome, 'custom-context.template.md')
    fs.writeFileSync(
      customTpl,
      [
        '<!-- comment -->',
        'HEADER {{hostname}} ({{config_path}})',
        '',
        '{{repos}}',
        '',
        '<!-- === REPO === -->',
        'REPO {{repo}} :: {{scope}} :: {{repo_path}}/{{entry}}',
        '{{zones}}',
        '',
        '<!-- === ZONE === -->',
        'ZONE {{zone}}',
        '{{items}}',
      ].join('\n'),
    )
    const customText = renderSessionStartContext(collected, loadSessionStartTemplate(customTpl))
    expect(customText).toContain('HEADER dev-01 (~/.config/patchouli-go/patchouli-go.yaml)')
    expect(customText).toContain('REPO repo-a :: 共享测试知识经验仓库 (Linux 与 Mac) :: ~/repo-a/GUIDE.md')
    expect(customText).toContain('ZONE rules')
  })

  test('固定全局配置与仓库 patchouli-go.yaml 缺失或无效时严格报错，合规时正常注入', async () => {
    const fakeHome = makeTempDir('patchouli-reg-home-')
    const repoDir = path.join(fakeHome, 'kb-one')
    fs.mkdirSync(path.join(repoDir, 'rules'), { recursive: true })
    fs.writeFileSync(path.join(repoDir, 'rules/INDEX.md'), '# One\n- [a.md](a.md) — 规则 A\n')

    const cfgPath = defaultUserConfigPath(fakeHome, {})
    expect(cfgPath).toBe(path.join(fakeHome, '.config/patchouli-go/patchouli-go.yaml'))
    expect(loadUserReposConfig(cfgPath)).toEqual([])

    const skillScriptsDir = path.resolve(import.meta.dir, '../skills/patchouli-go/scripts')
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

    // 2b. 仓库存在但缺少 patchouli-go.yaml -> 严格报错 exit 1
    saveUserReposConfig([repoDir], cfgPath, fakeHome)
    const missingRepoCfgRes = await $`bun ${path.join(skillScriptsDir, 'session-start-hook.ts')} --config ${cfgPath} --format claude`
      .env(envWithFakeHome)
      .nothrow()
      .quiet()
    expect(missingRepoCfgRes.exitCode).toBe(1)
    expect(missingRepoCfgRes.stderr.toString()).toContain('patchouli-go.yaml')

    // 3. 补齐仓库 patchouli-go.yaml 后 -> exit 0 并正确注入 (命令不传 --repo)
    fs.writeFileSync(
      path.join(repoDir, 'patchouli-go.yaml'),
      '# yaml-language-server: $schema=./s.json\n%YAML 1.2\n---\nscope: 单仓测试知识经验库\n',
    )
    saveUserReposConfig([repoDir, repoDir], cfgPath, fakeHome)
    expect(loadUserReposConfig(cfgPath)).toEqual(['~/kb-one'])
    await $`bun ${path.join(skillScriptsDir, 'register.ts')} add ${repoDir} --config ${cfgPath}`.env(envWithFakeHome).quiet()
    const hookOut = await $`bun ${path.join(skillScriptsDir, 'session-start-hook.ts')} --config ${cfgPath} --format claude`
      .env(envWithFakeHome)
      .quiet()
      .text()
    const parsed = JSON.parse(hookOut)
    expect(parsed.hookSpecificOutput.additionalContext).toContain('<patchouli-go-inject-index>')
    expect(parsed.hookSpecificOutput.additionalContext).toContain('## Repo: kb-one')
    expect(parsed.hookSpecificOutput.additionalContext).toContain('- Scope: 单仓测试知识经验库')
    expect(parsed.hookSpecificOutput.additionalContext).toContain('`kb-one/AGENTS.md`')
    expect(parsed.hookSpecificOutput.additionalContext).toContain('[a.md](rules/a.md)')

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

  test('syncGlobalSkillLink 原子维护 <config-dir>/skill 软链接，升级插件版本后自动切换且不覆盖源码仓开发态', () => {
    const fakeHome = makeTempDir('patchouli-skill-link-')
    const cfgPath = defaultUserConfigPath(fakeHome, {})
    const v1Dir = path.join(fakeHome, 'plugins', '0.1.0', 'skills', 'patchouli-go')
    const v2Dir = path.join(fakeHome, 'plugins', '0.2.0', 'skills', 'patchouli-go')
    fs.mkdirSync(v1Dir, { recursive: true })
    fs.mkdirSync(v2Dir, { recursive: true })

    // 1. 源码仓本身被识别并跳过，避免开发预览污染已安装插件入口
    const sourceSkillDir = path.resolve(import.meta.dir, '../skills/patchouli-go')
    expect(isRunningFromPluginSourceRepo(sourceSkillDir)).toBe(true)
    const skipped = syncGlobalSkillLink({ skillDir: sourceSkillDir, configPath: cfgPath, homeDir: fakeHome })
    expect(skipped.updated).toBe(false)
    expect(fs.existsSync(defaultGlobalSkillLinkPath(fakeHome, {}))).toBe(false)

    // 2. 已安装插件 v1 创建软链接，重复调用幂等，升级到 v2 自动原子切换
    const first = syncGlobalSkillLink({ skillDir: v1Dir, configPath: cfgPath, homeDir: fakeHome })
    expect(first.updated).toBe(true)
    expect(fs.readlinkSync(first.linkPath)).toBe(v1Dir)

    const again = syncGlobalSkillLink({ skillDir: v1Dir, configPath: cfgPath, homeDir: fakeHome })
    expect(again.updated).toBe(false)

    const upgraded = syncGlobalSkillLink({ skillDir: v2Dir, configPath: cfgPath, homeDir: fakeHome })
    expect(upgraded.updated).toBe(true)
    expect(fs.readlinkSync(upgraded.linkPath)).toBe(v2Dir)
  })
})
