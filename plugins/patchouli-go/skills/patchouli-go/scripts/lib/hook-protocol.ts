/**
 * Coding Agent SessionStart Hook 通信协议适配 (Claude Code / Codex CLI / Antigravity CLI / plain)
 */

import type { HookOutputFormat } from '../types'

export function detectHookFormatFromStdin(stdinText: string): Exclude<HookOutputFormat, 'plain'> | null {
  const trimmed = stdinText.trim()
  if (!trimmed) {
    return null
  }
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>
    if (typeof parsed !== 'object' || parsed === null) {
      return null
    }
    if ('hookEventName' in parsed || 'conversationId' in parsed) {
      return 'agy'
    }
    if ('hook_event_name' in parsed || 'session_id' in parsed) {
      return 'claude'
    }
  }
  catch {
    return null
  }
  return null
}

/** 将索引正文封装为对应 Coding Agent 客户端的 SessionStart Hook 输出协议 */
export function formatSessionStartHookOutput(format: HookOutputFormat, contextText: string): string {
  if (!contextText.trim()) {
    return format === 'plain' ? '' : '{}'
  }
  if (format === 'plain') {
    return contextText
  }
  if (format === 'agy') {
    return JSON.stringify({
      injectSteps: [
        {
          systemMessage: {
            systemMessage: contextText,
          },
        },
      ],
    })
  }
  return JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'SessionStart',
      additionalContext: contextText,
    },
  })
}
