/**
 * 纯函数 Markdown 解析器：标题锚点、正文链接、~/ 路径引用、索引指针提取与相对链接重写
 */

import type { HomePathRef, MarkdownLink, MarkdownParseResult } from './types'
import path from 'node:path'
import { toDisplayPath, toPosixPath } from './paths'

const LINE_SPLIT_RE = /\r?\n/
const MD_LINK_INLINE_RE = /\[([^\]]+)\]\([^)]*\)/g
const MD_INLINE_LINK_RE = /\[([^\]]+)\]\(([^)\s]+)\)/g
const INLINE_CODE_UNWRAP_RE = /`([^`]*)`/g
const EMPHASIS_STRIP_RE = /[*~]/g
const NON_ANCHOR_CHAR_RE = /[^\p{L}\p{N}\s_-]/gu
const SPACE_RE = / /g
const INLINE_CODE_MASK_RE = /`[^`]*`/g
const FENCE_RE = /^\s*(`{3,}|~{3,})/
const HEADING_RE = /^#{1,6}[ \t]+(\S.*)$/
const TRAILING_HEADING_HASH_RE = /[ \t]+#+$/
const MD_LINK_RE = /\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g
const HOME_PATH_RE = /(?:^|[\s`(@"'（【，；：、])(~\/[^\s`)"'）】，。；：、!?]+)/g
const TRAILING_PUNCTUATION_RE = /[.,;:!?]+$/
const TRAILING_SLASHES_RE = /\/+$/
const MD_LIST_ITEM_RE = /^\s*[-*]\s+/
const MD_CONTINUATION_RE = /^\s{2,}\S/
const CJK_TRAILING_PUNCTUATION_RE = /[，、。；：]$/

export const EXTERNAL_URL_RE = /^(?:https?:|mailto:|tel:|data:)/i
export const EXTERNAL_OR_NON_REL_RE = /^(?:https?:|mailto:|tel:|data:|\/|~\/)/i

/** 生成符合 GitHub 标题规则的 anchor (支持中英文、行内代码与连字符) */
export function slugifyGitHubHeading(rawHeading: string): string {
  const stripped = rawHeading
    .trim()
    .replace(TRAILING_HEADING_HASH_RE, '')
    .trim()
    .replace(MD_LINK_INLINE_RE, '$1')
    .replace(INLINE_CODE_UNWRAP_RE, '$1')
    .replace(EMPHASIS_STRIP_RE, '')
    .toLowerCase()
  return stripped
    .replace(NON_ANCHOR_CHAR_RE, '')
    .replace(SPACE_RE, '-')
}

export function hasPlaceholder(target: string): boolean {
  return target.includes('<') || target.includes('>') || target.includes('*') || target.includes('...') || target.includes('…')
}

function stripInlineCode(line: string): string {
  return line.replace(INLINE_CODE_MASK_RE, match => ' '.repeat(match.length))
}

export function parseMarkdown(content: string): MarkdownParseResult {
  const anchors = new Set<string>()
  const anchorCounts = new Map<string, number>()
  const proseLinks: MarkdownLink[] = []
  const proseHomePaths: HomePathRef[] = []

  const lines = content.split(LINE_SPLIT_RE)
  let inCodeFence = false
  let fenceChar = ''
  let inFrontmatter = false

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx]!
    const lineNo = idx + 1

    if (lineNo === 1 && line.trim() === '---') {
      inFrontmatter = true
      continue
    }
    if (inFrontmatter) {
      if (line.trim() === '---') {
        inFrontmatter = false
      }
      continue
    }

    const fenceMatch = line.match(FENCE_RE)
    if (fenceMatch) {
      const marker = fenceMatch[1]![0]!
      if (!inCodeFence) {
        inCodeFence = true
        fenceChar = marker
      }
      else if (marker === fenceChar) {
        inCodeFence = false
        fenceChar = ''
      }
      continue
    }
    if (inCodeFence) {
      continue
    }

    const headingMatch = line.match(HEADING_RE)
    if (headingMatch) {
      const base = slugifyGitHubHeading(headingMatch[1]!)
      if (base.length > 0) {
        const count = anchorCounts.get(base) ?? 0
        anchorCounts.set(base, count + 1)
        anchors.add(count === 0 ? base : `${base}-${count}`)
      }
    }

    const proseWithoutCode = stripInlineCode(line)
    for (const match of proseWithoutCode.matchAll(MD_LINK_RE)) {
      const text = match[1] ?? ''
      const target = match[2] ?? ''
      if (target.length > 0) {
        proseLinks.push({ text, target, line: lineNo })
      }
    }

    for (const match of line.matchAll(HOME_PATH_RE)) {
      const raw = (match[1] ?? '').replace(TRAILING_PUNCTUATION_RE, '')
      if (raw.length <= 2 || hasPlaceholder(raw)) {
        continue
      }
      const relToHome = raw.slice(2).replace(TRAILING_SLASHES_RE, '')
      if (relToHome.length === 0) {
        continue
      }
      proseHomePaths.push({ raw, relToHome, line: lineNo })
    }
  }

  return { anchors, proseLinks, proseHomePaths }
}

export function resolveRelativeLinkTarget(fromFile: string, rawTarget: string): { targetPath: string, anchor: string | null } {
  const [pathPartRaw, anchorPart] = rawTarget.split('#', 2)
  const pathPart = decodeURIComponent(pathPartRaw ?? '')
  const anchor = anchorPart !== undefined && anchorPart.length > 0 ? decodeURIComponent(anchorPart) : null
  if (pathPart.length === 0) {
    return { targetPath: toPosixPath(fromFile), anchor }
  }
  const dir = path.posix.dirname(toPosixPath(fromFile))
  const joined = dir === '.' ? path.posix.normalize(pathPart) : path.posix.normalize(path.posix.join(dir, pathPart))
  return { targetPath: joined, anchor }
}

/** 将索引正文里的相对链接改写为带 ~/ 或绝对路径的可直接读取路径 */
export function rewriteIndexRelativeLinks(markdown: string, indexAbsPath: string, homeDir: string): string {
  const indexDir = path.dirname(indexAbsPath)
  return markdown.replace(MD_INLINE_LINK_RE, (full, label: string, target: string) => {
    if (
      EXTERNAL_OR_NON_REL_RE.test(target)
      || target.startsWith('/')
      || target.startsWith('~')
      || target.startsWith('#')
      || hasPlaceholder(target)
    ) {
      return full
    }
    const hashIdx = target.indexOf('#')
    const filePart = hashIdx === -1 ? target : target.slice(0, hashIdx)
    const anchorPart = hashIdx === -1 ? '' : target.slice(hashIdx + 1)
    if (!filePart) {
      return full
    }
    const hasTrailingSlash = filePart.endsWith('/')
    const resolvedAbs = path.resolve(indexDir, filePart)
    const displayBase = toDisplayPath(resolvedAbs, homeDir)
    const displayTarget = hasTrailingSlash && !displayBase.endsWith('/') ? `${displayBase}/` : displayBase
    return `[${label}](${anchorPart ? `${displayTarget}#${anchorPart}` : displayTarget})`
  })
}

/** 将索引正文里的相对链接改写为相对于所在仓库根目录的 POSIX 路径 (越出仓库根时回退为 ~/ 路径) */
export function rewriteIndexLinksToRepoRelative(
  markdown: string,
  indexAbsPath: string,
  repoRoot: string,
  homeDir: string,
): string {
  const indexDir = path.dirname(indexAbsPath)
  const resolvedRoot = path.resolve(repoRoot)
  return markdown.replace(MD_INLINE_LINK_RE, (full, label: string, target: string) => {
    if (
      EXTERNAL_OR_NON_REL_RE.test(target)
      || target.startsWith('/')
      || target.startsWith('~')
      || target.startsWith('#')
      || hasPlaceholder(target)
    ) {
      return full
    }
    const hashIdx = target.indexOf('#')
    const filePart = hashIdx === -1 ? target : target.slice(0, hashIdx)
    const anchorPart = hashIdx === -1 ? '' : target.slice(hashIdx + 1)
    if (!filePart) {
      return full
    }
    const hasTrailingSlash = filePart.endsWith('/')
    const resolvedAbs = path.resolve(indexDir, filePart)
    const relFromRepo = toPosixPath(path.relative(resolvedRoot, resolvedAbs))
    let rewrittenBase: string
    if (relFromRepo.length > 0 && !relFromRepo.startsWith('..') && !path.isAbsolute(relFromRepo)) {
      rewrittenBase = hasTrailingSlash && !relFromRepo.endsWith('/') ? `${relFromRepo}/` : relFromRepo
    }
    else if (relFromRepo.length === 0) {
      rewrittenBase = './'
    }
    else {
      const display = toDisplayPath(resolvedAbs, homeDir)
      rewrittenBase = hasTrailingSlash && !display.endsWith('/') ? `${display}/` : display
    }
    return `[${label}](${anchorPart ? `${rewrittenBase}#${anchorPart}` : rewrittenBase})`
  })
}

/** 仅提取 INDEX.md 中包含链接的真实指针条目，过滤冗余标题、引导说明与空占位行 */
export function extractIndexPointerLines(markdown: string): string[] {
  const rawLines = markdown.split(LINE_SPLIT_RE)
  const items: string[] = []
  let current: string[] = []

  const flush = () => {
    if (current.length === 0) {
      return
    }
    let merged = ''
    for (const part of current) {
      const trimmed = part.trim()
      if (!merged) {
        merged = trimmed
      }
      else {
        merged += CJK_TRAILING_PUNCTUATION_RE.test(merged) ? trimmed : ` ${trimmed}`
      }
    }
    if (MD_INLINE_LINK_RE.test(merged)) {
      items.push(merged)
    }
    MD_INLINE_LINK_RE.lastIndex = 0
    current = []
  }

  for (const line of rawLines) {
    if (MD_LIST_ITEM_RE.test(line)) {
      flush()
      current.push(line)
    }
    else if (current.length > 0 && MD_CONTINUATION_RE.test(line)) {
      current.push(line)
    }
    else {
      flush()
    }
  }
  flush()
  return items
}
