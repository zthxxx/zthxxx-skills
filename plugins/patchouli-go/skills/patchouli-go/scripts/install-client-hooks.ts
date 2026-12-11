#!/usr/bin/env bun
/**
 * patchouli-go 客户端 SessionStart Hook 幂等安装脚本 (过渡/无插件钩子客户端兜底)
 *
 * 需求：将 session-start-hook.ts 幂等接入本机的 Claude Code (~/.claude/settings.json)、
 *   Codex CLI (~/.codex/hooks.json) 或 Antigravity CLI (~/.gemini/config/hooks.json)；
 *   Hook 命令不携带仓库列表，统一从固定全局配置 ~/.config/patchouli-go/patchouli-go.yaml 读取
 *
 * 用法：
 *   bun <skill-dir>/scripts/install-client-hooks.ts --client claude|codex|agy|all [--dry-run] [--uninstall]
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export type SupportedClient = 'claude' | 'codex' | 'agy'

const HOOK_MARKER = 'patchouli-go/scripts/session-start-hook.ts'
const SAFE_SHELL_ARG_RE = /^[\w./:~@-]+$/
const SINGLE_QUOTE_RE = /'/g

interface InstallCliArgs {
  clients: SupportedClient[]
  scriptPath: string
  homeDir: string
  dryRun: boolean
  uninstall: boolean
  help: boolean
}

function shellQuote(arg: string): string {
  if (SAFE_SHELL_ARG_RE.test(arg)) {
    return arg
  }
  return `'${arg.replace(SINGLE_QUOTE_RE, '\'\\\'\'')}'`
}

function toTildePath(absOrRaw: string, homeDir: string): string {
  if (absOrRaw.startsWith('~/') || absOrRaw === '~') {
    return absOrRaw
  }
  const resolved = path.resolve(absOrRaw)
  const normHome = path.resolve(homeDir)
  if (resolved.startsWith(`${normHome}${path.sep}`)) {
    return `~/${resolved.slice(normHome.length + 1).split(path.sep).join('/')}`
  }
  return resolved
}

export function buildHookCommand(options: {
  scriptPath: string
  format: SupportedClient
  homeDir: string
}): string {
  const scriptDisplay = toTildePath(options.scriptPath, options.homeDir)
  return `bun ${shellQuote(scriptDisplay)} --format ${options.format}`
}

function isPatchouliEntry(entry: unknown): boolean {
  if (!entry || typeof entry !== 'object') {
    return false
  }
  const hooks = (entry as Record<string, unknown>).hooks
  if (!Array.isArray(hooks)) {
    return false
  }
  return hooks.some(h => h && typeof h === 'object' && typeof (h as Record<string, unknown>).command === 'string' && ((h as Record<string, unknown>).command as string).includes(HOOK_MARKER))
}

export function patchClaudeOrCodexConfig(
  current: Record<string, unknown>,
  command: string | null,
): Record<string, unknown> {
  const next: Record<string, unknown> = structuredClone(current)
  const hooksObj = (next.hooks && typeof next.hooks === 'object' ? next.hooks : {}) as Record<string, unknown>
  const existing = Array.isArray(hooksObj.SessionStart) ? hooksObj.SessionStart : []
  const filtered = existing.filter(entry => !isPatchouliEntry(entry))

  if (command) {
    filtered.push({
      matcher: 'startup|resume|clear|compact',
      hooks: [
        {
          type: 'command',
          command,
          timeout: 10,
        },
      ],
    })
  }

  if (filtered.length > 0) {
    hooksObj.SessionStart = filtered
  }
  else {
    delete hooksObj.SessionStart
  }
  next.hooks = hooksObj
  return next
}

export function patchAgyHooksConfig(
  current: Record<string, unknown>,
  command: string | null,
): Record<string, unknown> {
  const next: Record<string, unknown> = structuredClone(current)
  if (command) {
    next['patchouli-go'] = {
      SessionStart: [
        {
          type: 'command',
          command,
          timeout: 10,
        },
      ],
    }
  }
  else {
    delete next['patchouli-go']
  }
  return next
}

function targetConfigPath(client: SupportedClient, homeDir: string): string {
  if (client === 'claude') {
    return path.join(homeDir, '.claude', 'settings.json')
  }
  if (client === 'codex') {
    return path.join(homeDir, '.codex', 'hooks.json')
  }
  return path.join(homeDir, '.gemini', 'config', 'hooks.json')
}

function readJsonOrEmpty(filePath: string): Record<string, unknown> {
  if (!fs.existsSync(filePath)) {
    return {}
  }
  const raw = fs.readFileSync(filePath, 'utf8').trim()
  if (!raw) {
    return {}
  }
  const parsed = JSON.parse(raw) as unknown
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`配置文件不是 JSON 对象: ${filePath}`)
  }
  return parsed as Record<string, unknown>
}

export function applyClientHookInstall(options: {
  client: SupportedClient
  scriptPath: string
  homeDir: string
  dryRun?: boolean
  uninstall?: boolean
}): { configPath: string, command: string | null, changed: boolean } {
  const configPath = targetConfigPath(options.client, options.homeDir)
  const current = readJsonOrEmpty(configPath)
  const command = options.uninstall
    ? null
    : buildHookCommand({
        scriptPath: options.scriptPath,
        format: options.client,
        homeDir: options.homeDir,
      })

  const updated = options.client === 'agy'
    ? patchAgyHooksConfig(current, command)
    : patchClaudeOrCodexConfig(current, command)

  const beforeStr = `${JSON.stringify(current, null, 2)}\n`
  const afterStr = `${JSON.stringify(updated, null, 2)}\n`
  const changed = beforeStr !== afterStr

  if (!options.dryRun && changed) {
    fs.mkdirSync(path.dirname(configPath), { recursive: true })
    if (fs.existsSync(configPath)) {
      const backupPath = `${configPath}.bak-before-patchouli`
      if (!fs.existsSync(backupPath)) {
        fs.copyFileSync(configPath, backupPath)
      }
    }
    fs.writeFileSync(configPath, afterStr, 'utf8')
  }

  return { configPath, command, changed }
}

function parseArgs(argv: readonly string[]): InstallCliArgs {
  const args: InstallCliArgs = {
    clients: [],
    scriptPath: path.join(import.meta.dir, 'session-start-hook.ts'),
    homeDir: os.homedir(),
    dryRun: false,
    uninstall: false,
    help: false,
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!
    if (a === '--client' && argv[i + 1]) {
      const val = argv[++i]!
      if (val === 'all') {
        args.clients.push('claude', 'codex', 'agy')
      }
      else if (val === 'claude' || val === 'codex' || val === 'agy') {
        args.clients.push(val)
      }
    }
    else if (a === '--script' && argv[i + 1]) {
      args.scriptPath = argv[++i]!
    }
    else if (a === '--home' && argv[i + 1]) {
      args.homeDir = path.resolve(argv[++i]!)
    }
    else if (a === '--dry-run') {
      args.dryRun = true
    }
    else if (a === '--uninstall') {
      args.uninstall = true
    }
    else if (a === '-h' || a === '--help') {
      args.help = true
    }
  }
  args.clients = [...new Set(args.clients)]
  return args
}

if (import.meta.main) {
  const parsed = parseArgs(process.argv.slice(2))
  if (parsed.help || parsed.clients.length === 0) {
    console.log([
      'patchouli-go install-client-hooks: 为本地 Coding Agent 客户端幂等配置 SessionStart 索引注入 Hook',
      '',
      '用法:',
      '  bun install-client-hooks.ts --client claude|codex|agy|all [--dry-run] [--uninstall]',
      '',
      '选项:',
      '  --client <c>    目标客户端 (claude / codex / agy / all)，可重复指定',
      '  --script <path> 指定 hook 命令调用的 session-start-hook.ts 路径 (默认为本脚本同目录)',
      '  --dry-run       仅预览变更，不写入磁盘',
      '  --uninstall     从指定客户端配置中移除 patchouli-go Hook',
      '',
      '仓库列表统一读取 ~/.config/patchouli-go/patchouli-go.yaml (用 register.ts add 维护)',
    ].join('\n'))
    process.exit(parsed.help ? 0 : 1)
  }

  for (const client of parsed.clients) {
    const res = applyClientHookInstall({
      client,
      scriptPath: parsed.scriptPath,
      homeDir: parsed.homeDir,
      dryRun: parsed.dryRun,
      uninstall: parsed.uninstall,
    })
    const action = parsed.uninstall ? 'uninstall' : 'install'
    const mode = parsed.dryRun ? 'dry-run' : (res.changed ? 'updated' : 'unchanged')
    console.log(`[${client}] ${action} (${mode}): ${res.configPath}`)
    if (res.command) {
      console.log(`  command: ${res.command}`)
    }
    if (client === 'codex' && !parsed.uninstall) {
      console.log('  note: Codex CLI 对新增 hooks.json 条目有 SHA-256 信任校验，首次启动请在 Codex 中通过 /hooks 确认信任')
    }
  }
}
