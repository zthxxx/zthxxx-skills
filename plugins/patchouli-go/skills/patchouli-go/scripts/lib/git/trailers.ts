/**
 * Git Commit Trailer 来源追溯构造 (Host 与 Agent-Session)
 */

import type { TrailerContext } from '../types'

const LINE_SPLIT_RE = /\r?\n/
const HOST_TRAILER_RE = /^Host:\s+\S+/m
const AGENT_TRAILER_RE = /^Agent-Session:\s+\S+/m
const TRAILER_LINE_RE = /^[a-z][a-z0-9-]+:\s+\S+/i

export function detectAgentSession(env: Record<string, string | undefined>): string | null {
  if (env.CLAUDE_CODE_SESSION_ID) {
    return `claude/${env.CLAUDE_CODE_SESSION_ID}`
  }
  if (env.CODEX_THREAD_ID) {
    return `codex/${env.CODEX_THREAD_ID}`
  }
  if (env.CODEX_SESSION_ID) {
    return `codex/${env.CODEX_SESSION_ID}`
  }
  if (env.ANTIGRAVITY_CONVERSATION_ID) {
    return `antigravity/${env.ANTIGRAVITY_CONVERSATION_ID}`
  }
  return null
}

/** 幂等追加 Host 与 Agent-Session trailer，不覆盖用户或已有 trailer，并保留 git 注释块在末尾 */
export function appendCommitTrailers(message: string, ctx: TrailerContext): string {
  const rawLines = message.split(LINE_SPLIT_RE)
  const commentStart = rawLines.findIndex(l => l.startsWith('#'))
  const bodyLines = commentStart === -1 ? rawLines : rawLines.slice(0, commentStart)
  const commentLines = commentStart === -1 ? [] : rawLines.slice(commentStart)

  while (bodyLines.length > 0 && bodyLines.at(-1)!.trim() === '') {
    bodyLines.pop()
  }

  const bodyText = bodyLines.join('\n')
  const hasHost = HOST_TRAILER_RE.test(bodyText)
  const hasAgent = AGENT_TRAILER_RE.test(bodyText)
  const agentSession = detectAgentSession(ctx.env)

  const trailersToAdd: string[] = []
  if (!hasHost && ctx.hostname.trim().length > 0) {
    trailersToAdd.push(`Host: ${ctx.hostname.trim()}`)
  }
  if (!hasAgent && agentSession) {
    trailersToAdd.push(`Agent-Session: ${agentSession}`)
  }

  if (trailersToAdd.length === 0) {
    return message
  }

  const lastLine = bodyLines.at(-1) ?? ''
  const lastIsTrailer = TRAILER_LINE_RE.test(lastLine)
  const resultLines = [...bodyLines]
  if (resultLines.length > 0 && !lastIsTrailer) {
    resultLines.push('')
  }
  resultLines.push(...trailersToAdd)
  if (commentLines.length > 0) {
    resultLines.push('', ...commentLines)
  }
  return `${resultLines.join('\n')}\n`
}
