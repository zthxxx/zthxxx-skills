#!/usr/bin/env bun
/**
 * patchouli-go SessionStart Hook 索引自动注入脚本
 *
 * 需求：在 Coding Agent (Claude Code / Codex CLI / Antigravity CLI) 会话启动或压缩重连时，
 *   从固定全局配置文件 ~/.config/patchouli-go/patchouli-go.yaml 读取本机知识经验仓库列表，
 *   确定性聚合并注入各仓库在本机适用的全部 INDEX.md；若配置缺失、为空或仓库目录不存在则明确报错提醒用户配置
 *
 * 用法：
 *   bun <skill-dir>/scripts/session-start-hook.ts [--format auto|claude|codex|agy|plain] [--config <path>]
 */

import type { HookOutputFormat, IndexZone } from './lib/types'
import path from 'node:path'
import { defaultUserConfigPath, loadUserReposConfigStrict, syncGlobalSkillLink } from './lib/config/global-config'
import { detectHookFormatFromStdin, formatSessionStartHookOutput } from './lib/hook-protocol'
import { collectRepoIndexSections } from './lib/indexes/collect'
import { defaultSkillDir, loadSessionStartTemplate, loadSkillBodyForInjection, renderSessionStartContext } from './lib/indexes/render'
import { defaultDeviceContext, toDisplayPath } from './lib/paths'

interface HookCliArgs {
  configPath?: string
  format: HookOutputFormat | 'auto'
  hostname?: string
  platform?: NodeJS.Platform
  zone?: IndexZone
  help: boolean
}

function parseArgs(argv: readonly string[]): HookCliArgs {
  const args: HookCliArgs = { format: 'auto', help: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!
    if (a === '--config' && argv[i + 1]) {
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
  const parsed = parseArgs(process.argv.slice(2))
  if (parsed.help) {
    console.log([
      'patchouli-go session-start-hook: 在会话启动时从全局配置读取仓库列表并注入本机适用索引',
      '',
      '用法:',
      '  bun session-start-hook.ts [--format auto|claude|codex|agy|plain] [--config <path>]',
      '',
      '选项:',
      `  --config <path>  覆盖全局配置文件路径 (默认: ${defaultUserConfigPath()})`,
      '  --format <fmt>   输出协议：auto (默认，按 stdin 自动判别) | claude | codex | agy | plain',
      '  --zone <z>       仅注入 rules 或 lessons (默认同时注入两者)',
      '  --hostname <h>   覆盖本机 hostname -s',
      '  --platform <os>  覆盖本机 process.platform',
    ].join('\n'))
    process.exit(0)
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

  const cfgPath = parsed.configPath ?? defaultUserConfigPath(device.homeDir)
  syncGlobalSkillLink({
    skillDir: defaultSkillDir(),
    configPath: cfgPath,
    homeDir: device.homeDir,
  })
  const loaded = loadUserReposConfigStrict({
    configPath: cfgPath,
    homeDir: device.homeDir,
  })
  if (loaded.error) {
    console.error(loaded.error)
    process.exit(1)
  }

  const collected = collectRepoIndexSections({
    repoRoots: loaded.repos,
    configDisplayPath: toDisplayPath(cfgPath, device.homeDir),
    device,
    zones: parsed.zone ? [parsed.zone] : undefined,
  })

  if (collected.configErrors.length > 0) {
    const details = collected.configErrors
      .map(err => `  - ${toDisplayPath(err.repoRoot, device.homeDir)}: ${err.message}`)
      .join('\n')
    console.error(`[patchouli-go] 以下知识经验仓库缺少有效的 patchouli-go.yaml 配置：\n${details}`)
    process.exit(1)
  }

  if (collected.indexCount === 0) {
    console.error(`[patchouli-go] 全局配置 (${cfgPath}) 中的仓库未找到任何 rules/INDEX.md 或 lessons/INDEX.md，请检查仓库结构。`)
    process.exit(1)
  }

  const template = loadSessionStartTemplate()
  const skillContext = loadSkillBodyForInjection({ homeDir: device.homeDir })
  const renderedText = renderSessionStartContext(collected, template, skillContext)
  const output = formatSessionStartHookOutput(resolvedFormat, renderedText)
  if (output) {
    process.stdout.write(`${output}\n`)
  }
}
