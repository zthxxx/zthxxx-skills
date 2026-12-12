/**
 * patchouli-go 跨三端纯插件 SessionStart 注入 smoke test (100% 合成隔离 test fixture，零私有仓库依赖)
 *
 * 需求：验证本机已安装的 Claude Code、Codex CLI、Antigravity CLI 均通过各自原生 Plugin 的
 *   SessionStart Hook 自动注入本机索引，且不依赖也不暴露任何真实私有知识经验仓库：
 *   1. 在 os.tmpdir() 动态构建合成知识经验仓库 (含 synthetic-canary.md 与 board/ 诱饵白板)
 *   2. 写入隔离的 $XDG_CONFIG_HOME/patchouli-go/patchouli-go.yaml
 *   3. 分别以 0-tool-call 方式调用三端 CLI，断言均注入 synthetic-canary.md 且未泄露 board/ 内容
 *   4. 同时校验缺失全局配置时 session-start-hook.ts 返回非零退出码
 *
 * 用法：
 *   bun test agent-cli-smoke.test.ts
 *   SKIP_AGENT_CLI_SMOKE=1 bun test   # 离线或仅跑快速单测时跳过三端实测
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { $ } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { saveUserReposConfig } from '../skills/patchouli-go/scripts/lib/config/global-config'

const CANARY_FILE = 'synthetic-canary.md'
const PROMPT = '不要调用任何工具，也不要修改任何文件。只回复一行：当前会话启动时 <patchouli-go-inject-index> 注入的规则索引里提到的文件名是什么？'
const SKIP_LIVE = process.env.SKIP_AGENT_CLI_SMOKE === '1'
const HOOK_SCRIPT = path.resolve(import.meta.dir, '../skills/patchouli-go/scripts/session-start-hook.ts')

function hasBinary(bin: string): boolean {
  return Boolean(Bun.which(bin))
}

let tmpRoot = ''
let xdgGood = ''
let xdgEmpty = ''
let workDir = ''
let boardInfoFlag = ''
let testRuleFlag = ''

beforeAll(() => {
  const runNonce = crypto.randomUUID().slice(0, 8)
  boardInfoFlag = `board-info-flag-${runNonce}`
  testRuleFlag = `test-rule-flag-${runNonce}`

  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'patchouli-agent-cli-smoke-'))
  const fakeRepo = path.join(tmpRoot, 'synthetic-kb')
  xdgGood = path.join(tmpRoot, 'xdg-good')
  xdgEmpty = path.join(tmpRoot, 'xdg-empty')
  workDir = path.join(tmpRoot, 'work')

  fs.mkdirSync(path.join(fakeRepo, 'rules'), { recursive: true })
  fs.mkdirSync(path.join(fakeRepo, 'board', '2601010000-decoy'), { recursive: true })
  fs.mkdirSync(xdgEmpty, { recursive: true })
  fs.mkdirSync(workDir, { recursive: true })

  fs.writeFileSync(
    path.join(fakeRepo, 'patchouli-go.yaml'),
    '# yaml-language-server: $schema=./s.json\n%YAML 1.2\n---\nscope: 合成隔离测试知识经验仓库\n',
  )
  fs.writeFileSync(
    path.join(fakeRepo, 'rules', 'INDEX.md'),
    `# Synthetic Rules\n\n- [${CANARY_FILE}](${CANARY_FILE}) — 合成验证服务部署规范\n`,
  )
  fs.writeFileSync(
    path.join(fakeRepo, 'rules', CANARY_FILE),
    `# Synthetic Canary Rule\n\nVerify ${testRuleFlag} before deploy.\n`,
  )
  fs.writeFileSync(
    path.join(fakeRepo, 'board', '2601010000-decoy', 'whiteboard.md'),
    `# Decoy Whiteboard\n\n${boardInfoFlag}\n`,
  )

  const cfgPath = path.join(xdgGood, 'patchouli-go', 'patchouli-go.yaml')
  saveUserReposConfig([fakeRepo], cfgPath)
})

afterAll(() => {
  if (tmpRoot) {
    fs.rmSync(tmpRoot, { recursive: true, force: true })
  }
})

describe('patchouli-go 跨三端纯插件 SessionStart 注入 smoke test', () => {
  test('缺失全局配置 patchouli-go.yaml 时 session-start-hook.ts 严格报错退出', async () => {
    const res = await $`bun ${HOOK_SCRIPT} --format plain`
      .env({ ...process.env, XDG_CONFIG_HOME: xdgEmpty })
      .nothrow()
      .quiet()
    expect(res.exitCode).toBe(1)
    expect(res.stderr.toString()).toContain('缺少全局配置文件')
  })

  test.skipIf(SKIP_LIVE || !hasBinary('claude'))('Claude Code 纯插件 0-tool-call 注入 synthetic-canary.md 且不泄露 board/', async () => {
    const res = await $`claude -p --tools "" -- ${PROMPT}`
      .cwd(workDir)
      .env({ ...process.env, XDG_CONFIG_HOME: xdgGood })
      .nothrow()
      .quiet()
    const combined = `${res.stdout.toString()}\n${res.stderr.toString()}`
    expect(res.exitCode).toBe(0)
    expect(combined).toContain(CANARY_FILE)
    expect(combined).not.toContain(boardInfoFlag)
  }, 60_000)

  test.skipIf(SKIP_LIVE || !hasBinary('codex'))('Codex CLI 纯插件 0-tool-call 注入 synthetic-canary.md 且不泄露 board/', async () => {
    const res = await $`codex exec --dangerously-bypass-hook-trust --skip-git-repo-check -C ${workDir} ${PROMPT}`
      .env({ ...process.env, XDG_CONFIG_HOME: xdgGood })
      .nothrow()
      .quiet()
    const combined = `${res.stdout.toString()}\n${res.stderr.toString()}`
    expect(res.exitCode).toBe(0)
    expect(combined).toContain(CANARY_FILE)
    expect(combined).not.toContain(boardInfoFlag)
  }, 60_000)

  test.skipIf(SKIP_LIVE || !hasBinary('agy'))('Antigravity CLI 纯插件 0-tool-call 注入 synthetic-canary.md 且不泄露 board/', async () => {
    const res = await $`agy -p ${PROMPT} --print-timeout 60s`
      .cwd(workDir)
      .env({ ...process.env, XDG_CONFIG_HOME: xdgGood })
      .nothrow()
      .quiet()
    const combined = `${res.stdout.toString()}\n${res.stderr.toString()}`
    expect(res.exitCode).toBe(0)
    expect(combined).toContain(CANARY_FILE)
    expect(combined).not.toContain(boardInfoFlag)
  }, 60_000)
})
