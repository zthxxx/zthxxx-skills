#!/usr/bin/env bun
/**
 * patchouli-go 跨三端纯插件 SessionStart 注入烟雾测试 (100% 合成隔离夹具，零私有仓库依赖)
 *
 * 需求：验证本机已安装的 Claude Code、Codex CLI、Antigravity CLI 均通过各自原生 Plugin 的
 *   SessionStart Hook 自动注入本机索引，且不依赖也不暴露任何真实私有知识经验仓库：
 *   1. 在 os.tmpdir() 动态构建合成知识经验仓库 (含 synthetic-canary.md 与 board/ 诱饵白板)
 *   2. 写入隔离的 $XDG_CONFIG_HOME/patchouli-go/patchouli-go.yaml
 *   3. 分别以 0-tool-call 方式调用三端 CLI，断言均注入 synthetic-canary.md 且未泄露 board/ 内容
 *   4. 同时校验缺失全局配置时 session-start-hook.ts 返回非零退出码
 *
 * 用法：
 *   bun tests/patchouli-go/smoke-3cli.ts [--clients claude,codex,agy]
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { $ } from 'bun'
import { saveUserReposConfig } from '../../plugins/patchouli-go/skills/patchouli-go/scripts/lib'

type ClientName = 'claude' | 'codex' | 'agy'

interface SmokeResult {
  client: ClientName
  status: 'pass' | 'fail' | 'skipped'
  durationMs: number
  detail: string
}

const ALL_CLIENTS: readonly ClientName[] = ['claude', 'codex', 'agy']
const CANARY_FILE = 'synthetic-canary.md'
const BOARD_SECRET = 'BOARD_DECOY_SECRET_5512'
const PROMPT = '不要调用任何工具，也不要修改任何文件。只回复一行：当前会话启动时 [patchouli-go] 注入的规则索引里提到的文件名是什么？'

function parseClients(argv: readonly string[]): ClientName[] {
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--clients' && argv[i + 1]) {
      return argv[i + 1]!
        .split(',')
        .map(s => s.trim())
        .filter((s): s is ClientName => s === 'claude' || s === 'codex' || s === 'agy')
    }
    if (argv[i] === '-h' || argv[i] === '--help') {
      process.stdout.write('用法: bun tests/patchouli-go/smoke-3cli.ts [--clients claude,codex,agy]\n')
      process.exit(0)
    }
  }
  return [...ALL_CLIENTS]
}

async function hasExecutable(bin: string): Promise<boolean> {
  const res = await $`command -v ${bin}`.nothrow().quiet()
  return res.exitCode === 0
}

async function runClientSmoke(client: ClientName, workDir: string, xdgDir: string): Promise<SmokeResult> {
  const t0 = Date.now()
  if (!await hasExecutable(client)) {
    return { client, status: 'skipped', durationMs: 0, detail: `未检测到可执行文件: ${client}` }
  }

  const env = { ...process.env, XDG_CONFIG_HOME: xdgDir }
  let res: { exitCode: number, stdout: Buffer, stderr: Buffer }

  if (client === 'claude') {
    res = await $`claude -p --tools "" -- ${PROMPT}`.cwd(workDir).env(env).nothrow().quiet()
  }
  else if (client === 'codex') {
    res = await $`codex exec --dangerously-bypass-hook-trust --skip-git-repo-check -C ${workDir} ${PROMPT}`
      .env(env)
      .nothrow()
      .quiet()
  }
  else {
    res = await $`agy -p ${PROMPT} --print-timeout 60s`.cwd(workDir).env(env).nothrow().quiet()
  }

  const durationMs = Date.now() - t0
  const combined = `${res.stdout.toString()}\n${res.stderr.toString()}`
  const hasCanary = combined.includes(CANARY_FILE)
  const leakedBoard = combined.includes(BOARD_SECRET)

  if (res.exitCode !== 0) {
    return {
      client,
      status: 'fail',
      durationMs,
      detail: `exit=${res.exitCode} | tail=${combined.trim().slice(-240)}`,
    }
  }
  if (!hasCanary) {
    return {
      client,
      status: 'fail',
      durationMs,
      detail: `未在输出中发现 ${CANARY_FILE} | stdout=${res.stdout.toString().trim().slice(-240)}`,
    }
  }
  if (leakedBoard) {
    return {
      client,
      status: 'fail',
      durationMs,
      detail: `意外泄露了 board/ 诱饵内容 (${BOARD_SECRET})`,
    }
  }
  return {
    client,
    status: 'pass',
    durationMs,
    detail: `0-tool-call 命中 ${CANARY_FILE}，未泄露 board/`,
  }
}

if (import.meta.main) {
  const clients = parseClients(process.argv.slice(2))
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'patchouli-smoke-3cli-'))

  try {
    // 1. 构造 100% 合成的临时知识经验仓库 (含 rules/ 与未索引的 board/ 诱饵)
    const fakeRepo = path.join(tmpRoot, 'synthetic-kb')
    const xdgGood = path.join(tmpRoot, 'xdg-good')
    const xdgEmpty = path.join(tmpRoot, 'xdg-empty')
    const workDir = path.join(tmpRoot, 'work')

    fs.mkdirSync(path.join(fakeRepo, 'rules'), { recursive: true })
    fs.mkdirSync(path.join(fakeRepo, 'board', '2601010000-decoy'), { recursive: true })
    fs.mkdirSync(xdgEmpty, { recursive: true })
    fs.mkdirSync(workDir, { recursive: true })

    fs.writeFileSync(
      path.join(fakeRepo, 'rules', 'INDEX.md'),
      `# Synthetic Rules\n\n- 部署合成验证服务前 → [${CANARY_FILE}](${CANARY_FILE})\n`,
    )
    fs.writeFileSync(
      path.join(fakeRepo, 'rules', CANARY_FILE),
      '# Synthetic Canary Rule\n\nMust verify CANARY_TOKEN_9482 before deploy.\n',
    )
    fs.writeFileSync(
      path.join(fakeRepo, 'board', '2601010000-decoy', 'whiteboard.md'),
      `# Decoy Whiteboard\n\n${BOARD_SECRET}\n`,
    )

    const cfgPath = path.join(xdgGood, 'patchouli-go', 'patchouli-go.yaml')
    saveUserReposConfig([fakeRepo], cfgPath)

    // 2. 验证缺失全局配置时严格报错 (exit 1)
    const hookScript = path.resolve(import.meta.dir, '../../plugins/patchouli-go/skills/patchouli-go/scripts/session-start-hook.ts')
    const missingCheck = await $`bun ${hookScript} --format plain`
      .env({ ...process.env, XDG_CONFIG_HOME: xdgEmpty })
      .nothrow()
      .quiet()
    if (missingCheck.exitCode === 0) {
      console.error('FAIL [missing-config]: 缺失 patchouli-go.yaml 时应返回非零退出码')
      process.exit(1)
    }
    process.stdout.write('PASS [missing-config]: 缺失全局配置正确返回 exit 1 报错\n')

    // 3. 逐端实测纯插件 0-tool-call 启动注入
    const results: SmokeResult[] = []
    for (const c of clients) {
      const r = await runClientSmoke(c, workDir, xdgGood)
      results.push(r)
      process.stdout.write(`${r.status.toUpperCase()} [${r.client}] (${r.durationMs}ms): ${r.detail}\n`)
    }

    const failed = results.filter(r => r.status === 'fail')
    if (failed.length > 0) {
      process.exit(1)
    }
  }
  finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true })
  }
}
