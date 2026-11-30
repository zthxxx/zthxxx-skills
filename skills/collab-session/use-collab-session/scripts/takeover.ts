#!/usr/bin/env bun
/**
 * 接手登记: 把当前 Agent 会话记录追加进 `sessions/<name>/CONTEXT.md` frontmatter 的 `takeover-list`
 *
 * 需求：
 * - CONTEXT.md 的 frontmatter 记录处理过该 session 的所有 Agent 会话(语义见 ../SKILL.md#context-主记录)；
 *   Agent 接手一个已有 session 时调用本脚本登记自己，不手写 frontmatter
 *
 * 定义 / 行为：
 * - 会话记录结构由 ContextFrontmatter / TakeoverEntry 定义：
 *   无记录时写单行 `takeover-list: []`；有记录时写多行 YAML 块列表，每项含 `agent` 与 `session-id`
 * - 当前 Agent 会话从运行本脚本的 shell 的环境变量读取(readTakeoverEntries / agentSessionEnvVars)
 * - 对当前取到的每条记录：(agent, session-id) 已在 takeover-list 中 → 不动；否则追加到末尾
 * - 兼容历史 CONTEXT.md 的 `claude-code-session-id` / `codex-session-id` 字段：
 *   接手时自动把其中的非空 id 迁移进 `takeover-list` 并移除这两个旧字段
 * - CONTEXT.md 没有 frontmatter 时在开头补上 `takeover-list`；其余 frontmatter 字段与正文原样保留
 * - 当前 shell 里一个会话 id 都取不到 → 报错(只有在 Claude Code / Codex / Antigravity 会话的 shell 里运行才有值)
 * - 可重复运行(幂等)；不碰 git
 *
 * 用法(--help / 无参数时显示)：
 *   bun .agents/skills/use-collab-session/scripts/takeover.ts <session-name>
 *
 * 单测隔离: takeoverSession() 的 sessions 目录与环境变量都可经 options 注入(见 zthxxx-skills 仓库的 tests/collab-session/use-collab-session/session.test.ts)
 */

import type { SessionPaths } from './lib'
import fs from 'node:fs'
import path from 'node:path'
import { defaultPaths, normalizeName, runCli } from './lib'

/** 脚本可从环境变量自动识别的内置 Agent 名称 */
export type KnownAgentName = 'ClaudeCode' | 'Codex' | 'Antigravity'

/** Agent 名称：内置 Agent 有字面量提示，同时允许保留手动或新版本写入的其他 Agent 名 */
export type AgentName = KnownAgentName | (string & {})

/** `takeover-list` 中的单条 Agent 会话记录 */
export interface TakeoverEntry {
  'agent': AgentName
  'session-id': string
}

/** `CONTEXT.md` frontmatter 的结构化 schema */
export interface ContextFrontmatter {
  'takeover-list': TakeoverEntry[]
}

export interface ApplyTakeoverResult {
  text: string
  /** 本次新增进 takeover-list 的条目 */
  added: TakeoverEntry[]
  /** 是否把历史旧字段(claude-code-session-id / codex-session-id)迁移为了 takeover-list */
  migrated: boolean
}

export interface TakeoverOptions extends Partial<Pick<SessionPaths, 'sessionsDir'>> {
  /** 读会话 id 用的环境变量表，默认 process.env */
  env?: Record<string, string | undefined>
}

export interface TakeoverResult {
  file: string
  added: TakeoverEntry[]
  migrated: boolean
}

/** frontmatter 中记录接手列表的标准字段名 */
export const TAKEOVER_LIST_KEY = 'takeover-list' as const

/**
 * 各 Agent CLI 注入到 shell 子进程的会话 id 环境变量，按顺序取第一个非空值：
 * - Claude Code 2.1.266: `CLAUDE_CODE_SESSION_ID`，即 `claude --resume <id>` 用的 id
 * - codex-cli 0.153.4: `CODEX_THREAD_ID` 与旧名 `CODEX_SESSION_ID` 同值，即 `codex resume <id>` 用的 id
 * - Antigravity CLI (agy) 1.5.20: `ANTIGRAVITY_CONVERSATION_ID`，即 `agy --resume <id>` 用的 id；
 *   注意不要用 `ANTIGRAVITY_TRAJECTORY_ID`，它不是 conversation id
 * 注意 Claude Code 的 codex 插件会另外注入 `CODEX_COMPANION_SESSION_ID`，它是 Claude 会话 id 的镜像、不是 Codex 的，不能用
 */
export const agentSessionEnvVars: Record<KnownAgentName, readonly string[]> = {
  ClaudeCode: ['CLAUDE_CODE_SESSION_ID'],
  Codex: ['CODEX_THREAD_ID', 'CODEX_SESSION_ID'],
  Antigravity: ['ANTIGRAVITY_CONVERSATION_ID'],
}

/** 历史 CONTEXT.md 中按 Agent 分散记录的旧 frontmatter 字段，接手时自动迁移进 takeover-list 并移除 */
export const legacySessionIdFields: Readonly<Record<string, KnownAgentName>> = {
  'claude-code-session-id': 'ClaudeCode',
  'codex-session-id': 'Codex',
}

/** 从环境变量读出当前 shell 所在 Agent 的会话记录列表；未设置或空白的跳过 */
export function readTakeoverEntries(env: Record<string, string | undefined> = process.env): TakeoverEntry[] {
  const entries: TakeoverEntry[] = []
  for (const [agent, varNames] of Object.entries(agentSessionEnvVars) as Array<[KnownAgentName, readonly string[]]>) {
    const sessionId = varNames.map(name => env[name]?.trim()).find(value => value)
    if (sessionId) {
      entries.push({ agent, 'session-id': sessionId })
    }
  }
  return entries
}

/** `---` 包裹的 frontmatter 块；分组 1 为块内各行(含行尾换行) */
const frontmatterRe = /^---\n((?:.*\n)*?)---(?:\n|$)/

/** 顶层 YAML 字段行 `<key>:`；分组 1 为字段名 */
const topLevelKeyRe = /^([\w-]+):/

/** 属于前一个顶层 YAML 字段的延续行(缩进行或 0 缩进列表项) */
const fieldContinuationRe = /^(?:[ \t]|-(?:\s|$))/

const yamlSpecialLiteralRe = /^(?:null|~|true|false|yes|no|on|off|[+-]?(?:\.inf|\.nan))$/i
const yamlNumericRe = /^[+-]?(?:0x[\da-f_]+|0o[0-7_]+|\d[\d_]*(?:\.[\d_]*)?(?:e[+-]?\d+)?|\.\d[\d_]*(?:e[+-]?\d+)?)$/i
const yamlLeadingSpecialRe = /^[-?:,[\]{}#&*!|>'"%@`]/
const yamlUnsafePlainRe = /:\s|:$|\s#/
// eslint-disable-next-line no-control-regex -- 需识别 ASCII 控制字符以决定是否使用双引号转义
const yamlControlCharRe = /[\x00-\x1F\x7F]/

/** 把字符串渲染成安全且尽量简洁的 YAML 标量：常规标识符/UUID 直接裸写，易歧义的值自动加引号 */
function formatYamlScalar(value: string): string {
  if (
    value.length > 0
    && value === value.trim()
    && !yamlControlCharRe.test(value)
    && !yamlSpecialLiteralRe.test(value)
    && !yamlNumericRe.test(value)
    && !yamlLeadingSpecialRe.test(value)
    && !yamlUnsafePlainRe.test(value)
  ) {
    return value
  }
  if (yamlControlCharRe.test(value)) {
    return JSON.stringify(value)
  }
  return `'${value.replaceAll('\'', '\'\'')}'`
}

/** 渲染 `takeover-list` 字段的多行列表行：空列表写成单行 `takeover-list: []`，非空写成多行 YAML 块列表 */
export function renderTakeoverListLines(entries: readonly TakeoverEntry[]): string[] {
  if (entries.length === 0)
    return [`${TAKEOVER_LIST_KEY}: []`]
  return [
    `${TAKEOVER_LIST_KEY}:`,
    ...entries.flatMap(entry => [
      `  - agent: ${formatYamlScalar(entry.agent)}`,
      `    session-id: ${formatYamlScalar(entry['session-id'])}`,
    ]),
  ]
}

/** 渲染模板占位符 `{{TakeoverList}}` 的值：空为 `[]`，非空为换行开头的多行 YAML 块列表 */
export function renderTakeoverListValue(entries: readonly TakeoverEntry[]): string {
  if (entries.length === 0)
    return '[]'
  return `\n${renderTakeoverListLines(entries).slice(1).join('\n')}`
}

const entryKey = (entry: TakeoverEntry): string => `${entry.agent}\0${entry['session-id']}`

/** 把旧字段(单值 / 数组 / null)归一成非空字符串 id 列表 */
function normalizeLegacyIds(value: unknown): string[] {
  if (value == null)
    return []
  const items = Array.isArray(value) ? value : [value]
  return items
    .filter(item => item != null)
    .map(item => String(item).trim())
    .filter(item => item !== '')
}

/** 把已有 `takeover-list` 解析结果校验并归一成 TakeoverEntry[] */
function parseExistingTakeoverList(value: unknown): TakeoverEntry[] {
  if (value == null)
    return []
  if (!Array.isArray(value)) {
    throw new TypeError(`frontmatter 中 ${TAKEOVER_LIST_KEY} 应为列表`)
  }
  const entries: TakeoverEntry[] = []
  for (const item of value) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      throw new Error(`frontmatter 中 ${TAKEOVER_LIST_KEY} 的每一项都应包含 agent 与 session-id`)
    }
    const record = item as Record<string, unknown>
    const agent = record.agent == null ? '' : String(record.agent).trim()
    const sessionId = record['session-id'] == null ? '' : String(record['session-id']).trim()
    if (!agent || !sessionId) {
      throw new Error(`frontmatter 中 ${TAKEOVER_LIST_KEY} 的每一项都应包含非空的 agent 与 session-id`)
    }
    entries.push({ agent, 'session-id': sessionId })
  }
  return entries
}

/** 解析 frontmatter 块中的 YAML 对象；空块返回空对象 */
function parseFrontmatterData(block: string): Record<string, unknown> {
  const parsed = Bun.YAML.parse(block)
  if (parsed == null)
    return {}
  if (typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new TypeError('CONTEXT.md 的 frontmatter 应为 YAML 键值映射')
  }
  return parsed as Record<string, unknown>
}

/** 在 frontmatter 行列表中移除指定顶层字段(含其多行延续)，并在首个被移除字段的位置(否则末尾)写入新行 */
function replaceManagedFields(lines: readonly string[], managedKeys: ReadonlySet<string>, replacement: readonly string[]): string[] {
  const kept: string[] = []
  let insertAt = -1
  let i = 0
  while (i < lines.length) {
    const match = lines[i]!.match(topLevelKeyRe)
    if (match && managedKeys.has(match[1]!)) {
      if (insertAt === -1)
        insertAt = kept.length
      i++
      while (i < lines.length && fieldContinuationRe.test(lines[i]!)) i++
      continue
    }
    kept.push(lines[i]!)
    i++
  }
  if (insertAt === -1)
    insertAt = kept.length
  kept.splice(insertAt, 0, ...replacement)
  return kept
}

/** 纯函数：把当前会话条目追加进 CONTEXT.md 的 `takeover-list`，同时自动迁移并移除历史旧字段 */
export function applyTakeoverEntries(context: string, incoming: readonly TakeoverEntry[]): ApplyTakeoverResult {
  const block = context.match(frontmatterRe)
  if (!block) {
    if (incoming.length === 0)
      return { text: context, added: [], migrated: false }
    const deduped: TakeoverEntry[] = []
    const seen = new Set<string>()
    for (const entry of incoming) {
      const key = entryKey(entry)
      if (!seen.has(key)) {
        seen.add(key)
        deduped.push(entry)
      }
    }
    const header = renderTakeoverListLines(deduped).join('\n')
    return {
      text: `---\n${header}\n---\n\n${context}`,
      added: deduped,
      migrated: false,
    }
  }

  const data = parseFrontmatterData(block[1]!)
  const lines = block[1]!.split('\n').slice(0, -1)

  const existing: TakeoverEntry[] = []
  const seen = new Set<string>()
  const pushUnique = (entry: TakeoverEntry): boolean => {
    const key = entryKey(entry)
    if (seen.has(key))
      return false
    seen.add(key)
    existing.push(entry)
    return true
  }

  // 先按旧字段在 frontmatter 中出现的顺序迁移历史会话 id，再合并已有的 takeover-list
  let migrated = false
  for (const key of Object.keys(data)) {
    const legacyAgent = legacySessionIdFields[key]
    if (!legacyAgent)
      continue
    migrated = true
    for (const sessionId of normalizeLegacyIds(data[key])) {
      pushUnique({ 'agent': legacyAgent, 'session-id': sessionId })
    }
  }
  for (const entry of parseExistingTakeoverList(data[TAKEOVER_LIST_KEY])) {
    pushUnique(entry)
  }

  const added: TakeoverEntry[] = []
  for (const entry of incoming) {
    if (pushUnique(entry))
      added.push(entry)
  }

  if (added.length === 0 && !migrated)
    return { text: context, added: [], migrated: false }

  const managedKeys = new Set<string>([TAKEOVER_LIST_KEY, ...Object.keys(legacySessionIdFields)])
  const nextLines = replaceManagedFields(lines, managedKeys, renderTakeoverListLines(existing))
  const rest = context.slice(block[0].length)
  return {
    text: `---\n${nextLines.join('\n')}\n---${block[0].endsWith('\n') ? '\n' : ''}${rest}`,
    added,
    migrated,
  }
}

/** 接手登记：读环境变量里的会话 id，追加进该 session 的 CONTEXT.md frontmatter `takeover-list` */
export function takeoverSession(name: string, options: TakeoverOptions = {}): TakeoverResult {
  const sessionsDir = options.sessionsDir ?? defaultPaths.sessionsDir
  const file = path.join(sessionsDir, normalizeName(name), 'CONTEXT.md')
  if (!fs.existsSync(file)) {
    throw new Error(`找不到 session 主记录: ${file}`)
  }
  const incoming = readTakeoverEntries(options.env)
  if (incoming.length === 0) {
    throw new Error('当前 shell 里取不到任何 Agent 会话 id：需在 Claude Code / Codex / Antigravity 会话的 shell 里运行')
  }
  const { text, added, migrated } = applyTakeoverEntries(fs.readFileSync(file, 'utf8'), incoming)
  if (added.length > 0 || migrated)
    fs.writeFileSync(file, text)
  return { file, added, migrated }
}

const HELP = `接手登记: 把当前 Agent 会话记录追加进 sessions/<name>/CONTEXT.md 的 takeover-list

用法：
  bun .agents/skills/use-collab-session/scripts/takeover.ts <session-name>    接受 sessions/<name>/ 路径写法

行为：
  - 会话 id 取自环境变量 $CLAUDE_CODE_SESSION_ID、$CODEX_THREAD_ID(兜底 $CODEX_SESSION_ID)、$ANTIGRAVITY_CONVERSATION_ID，
    只有在 Claude Code / Codex / Antigravity 会话的 shell 里才有值；一个都取不到则报错
  - 每条记录以多行 YAML 列表项追加进 takeover-list(含 agent 与 session-id)，已在其中则不动
  - 自动兼容并迁移历史 claude-code-session-id / codex-session-id 字段为 takeover-list
  - 只改 frontmatter 的会话记录字段，其余内容原样保留，可重复运行；不碰 git`

if (import.meta.main) {
  await runCli(HELP, (args) => {
    const flags = args.filter(arg => arg.startsWith('-'))
    if (flags.length > 0) {
      throw new Error(`未知参数: ${flags.join(' ')}(--help 查看用法)`)
    }
    if (args.length !== 1) {
      throw new Error(`一次只能登记一个 session，收到: ${args.join(' ')}(--help 查看用法)`)
    }
    const { file, added, migrated } = takeoverSession(args[0]!)
    console.log(file)
    if (migrated)
      console.log('  已将旧会话 id 字段迁移为 takeover-list')
    if (added.length === 0)
      console.log(migrated ? '  当前会话 id 已在其中' : '  会话 id 已在其中，未改动')
    for (const entry of added) console.log(`  + ${entry.agent}: ${entry['session-id']}`)
  })
}
