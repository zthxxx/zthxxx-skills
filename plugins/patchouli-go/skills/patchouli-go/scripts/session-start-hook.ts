#!/usr/bin/env bun
/**
 * patchouli-go SessionStart Hook 索引自动注入脚本
 *
 * 需求：在 Coding Agent (Claude Code / Codex CLI / Antigravity CLI) 会话启动或压缩重连时，
 *   确定性聚合一个或多个知识经验仓库在本机适用的全部 INDEX.md 并直接注入会话上下文，
 *   省去 Agent 首轮多步 tool call 冷启动，同时严格 fail-open 不阻塞任何客户端启动
 *
 * 用法：
 *   bun <skill-dir>/scripts/session-start-hook.ts --repo <dir1> [--repo <dir2> ...] [--format auto|claude|codex|agy|plain]
 */

import type { HookOutputFormat, IndexZone } from './lib'
import path from 'node:path'
import { inferInstalledRepoRoot } from './indexes'
import {
  defaultDeviceContext,
  defaultUserConfigPath,
  detectHookFormatFromStdin,
  formatSessionStartHookOutput,
  loadUserReposConfig,
  renderMultiRepoIndexContext,
} from './lib'

interface HookCliArgs {
  repos: string[]
  configPath?: string
  format: HookOutputFormat | 'auto'
  hostname?: string
  platform?: NodeJS.Platform
  zone?: IndexZone
  help: boolean
}

function parseArgs(argv: readonly string[]): HookCliArgs {
  const args: HookCliArgs = { repos: [], format: 'auto', help: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!
    if (a === '--repo' && argv[i + 1]) {
      args.repos.push(argv[++i]!)
    }
    else if (a === '--config' && argv[i + 1]) {
      args.configPath = path.resolve(argv[++i]!)
    }
    else if (a === '--format' && argv[i + 1]) {
      const f = argv[++i]!
      if (f === 'auto' || f === 'claude' || f === 'codex' || f === 'agy' || f === 'plain') {
        args.format = f
      }
    }
    else if (a === '--hostname' && argv[i + 1]) {
      args.hostname = argv[++i]!
    }
    else if (a === '--platform' && argv[i + 1]) {
      args.platform = argv[++i]! as NodeJS.Platform
    }
    else if (a === '--zone' && argv[i + 1]) {
      const z = argv[++i]!
      if (z === 'rules' || z === 'lessons') {
        args.zone = z
      }
    }
    else if (a === '-h' || a === '--help') {
      args.help = true
    }
  }
  return args
}

/** 仅在 stdin 非 TTY 时读取 Hook payload，带超时防止手动直接运行时阻塞 */
async function readStdinSafe(timeoutMs = 150): Promise<string> {
  if (process.stdin.isTTY) {
    return ''
  }
  return await new Promise<string>((resolve) => {
    const chunks: Buffer[] = []
    let settled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const done = (val: string) => {
      if (settled) {
        return
      }
      settled = true
      if (timer) {
        clearTimeout(timer)
      }
      process.stdin.pause()
      resolve(val)
    }
    timer = setTimeout(() => done(Buffer.concat(chunks).toString('utf8')), timeoutMs)
    process.stdin.on('data', chunk => chunks.push(Buffer.from(chunk)))
    process.stdin.on('end', () => done(Buffer.concat(chunks).toString('utf8')))
    process.stdin.on('error', () => done(''))
    process.stdin.resume()
  })
}

if (import.meta.main) {
  try {
    const parsed = parseArgs(process.argv.slice(2))
    if (parsed.help) {
      console.log([
        'patchouli-go session-start-hook: 在会话启动时自动注入本机适用的知识经验索引',
        '',
        '用法:',
        '  bun session-start-hook.ts --repo <dir1> [--repo <dir2> ...] [--format auto|claude|codex|agy|plain]',
        '',
        '选项:',
        '  --repo <dir>     知识经验仓库根目录，可重复传入 (也支持环境变量 PATCHOULI_REPOS 冒号分隔)',
        '  --format <fmt>   输出协议：auto (默认，按 stdin 自动判别) | claude | codex | agy | plain',
        '  --zone <z>       仅注入 rules 或 lessons (默认同时注入两者)',
        '  --hostname <h>   覆盖本机 hostname -s',
        '  --platform <os>  覆盖本机 process.platform',
      ].join('\n'))
      process.exit(0)
    }

    const repos = [...parsed.repos]
    if (repos.length === 0 && process.env.PATCHOULI_REPOS) {
      for (const item of process.env.PATCHOULI_REPOS.split(path.delimiter)) {
        if (item.trim()) {
          repos.push(item.trim())
        }
      }
    }
    if (repos.length === 0) {
      const cfgPath = parsed.configPath ?? defaultUserConfigPath()
      repos.push(...loadUserReposConfig(cfgPath))
    }
    if (repos.length === 0) {
      const inferred = inferInstalledRepoRoot(import.meta.dir)
      if (inferred) {
        repos.push(inferred)
      }
    }

    let resolvedFormat: HookOutputFormat
    if (parsed.format === 'auto') {
      const stdinText = await readStdinSafe()
      resolvedFormat = detectHookFormatFromStdin(stdinText) ?? 'claude'
    }
    else {
      // 消耗 stdin 避免上游客户端写管道报 EPIPE
      if (!process.stdin.isTTY) {
        await readStdinSafe(50)
      }
      resolvedFormat = parsed.format
    }

    const baseDevice = defaultDeviceContext()
    const device = {
      ...baseDevice,
      hostname: parsed.hostname ?? baseDevice.hostname,
      platform: parsed.platform ?? baseDevice.platform,
    }

    const rendered = renderMultiRepoIndexContext({
      repoRoots: repos,
      device,
      zones: parsed.zone ? [parsed.zone] : undefined,
    })

    const output = formatSessionStartHookOutput(resolvedFormat, rendered.text)
    if (output) {
      process.stdout.write(`${output}\n`)
    }
  }
  catch {
    // 严格 fail-open：任何异常均不得阻塞 Coding Agent 启动
    process.exit(0)
  }
}
