/**
 * 路径归约、忽略判定与默认设备上下文
 */

import type { DeviceContext } from './types'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const LEADING_DOT_SLASH_RE = /^\.\//
const TRAILING_SLASH_RE = /\/$/

export const DEFAULT_IGNORE_PREFIXES = [
  '.git/',
  '.agents/',
  '.claude/',
  'node_modules/',
] as const

export function toPosixPath(p: string): string {
  return p.split(path.sep).join('/')
}

export function isIgnoredPath(relPath: string): boolean {
  const normalized = toPosixPath(relPath).replace(LEADING_DOT_SLASH_RE, '')
  for (const prefix of DEFAULT_IGNORE_PREFIXES) {
    const cleanPrefix = toPosixPath(prefix).replace(LEADING_DOT_SLASH_RE, '')
    const withSlash = cleanPrefix.endsWith('/') ? cleanPrefix : `${cleanPrefix}/`
    if (normalized === cleanPrefix.replace(TRAILING_SLASH_RE, '') || normalized.startsWith(withSlash)) {
      return true
    }
  }
  return false
}

export function expandTildePath(rawPath: string, homeDir: string): string {
  if (rawPath === '~') {
    return homeDir
  }
  if (rawPath.startsWith('~/')) {
    return path.join(homeDir, rawPath.slice(2))
  }
  return rawPath
}

export function toDisplayPath(absPath: string, homeDir: string): string {
  const normalizedHome = path.resolve(homeDir)
  const normalizedAbs = path.resolve(absPath)
  if (normalizedAbs === normalizedHome) {
    return '~'
  }
  if (normalizedAbs.startsWith(`${normalizedHome}${path.sep}`)) {
    return `~/${normalizedAbs.slice(normalizedHome.length + 1).split(path.sep).join('/')}`
  }
  return normalizedAbs
}

export function getShortHostname(): string {
  const raw = os.hostname()
  const dot = raw.indexOf('.')
  return dot === -1 ? raw : raw.slice(0, dot)
}

export function defaultDeviceContext(): DeviceContext {
  return {
    hostname: getShortHostname(),
    platform: process.platform,
    homeDir: os.homedir(),
    pathExists: absPath => fs.existsSync(absPath),
  }
}

/** 优先从脚本安装路径 (<repo>/.agents/skills/patchouli-go/scripts) 推导所属知识经验仓库根目录 */
export function inferInstalledRepoRoot(scriptDir: string): string | null {
  const normalized = path.resolve(scriptDir)
  const parts = normalized.split(path.sep)
  const skillsIdx = parts.lastIndexOf('skills')
  if (skillsIdx >= 2 && (parts[skillsIdx - 1] === '.agents' || parts[skillsIdx - 1] === '.claude')) {
    return parts.slice(0, skillsIdx - 1).join(path.sep) || path.sep
  }
  return null
}
