/**
 * 知识经验仓库 Lint 校验引擎：配置有效性、相对链接与锚点、INDEX.md 可达性、无绝对路径与 ~/ 作用域存在性
 */

import type {
  ConfigValidationError,
  DeviceContext,
  LintIssue,
  LintOptions,
  LintResult,
  MarkdownParseResult,
  PatchouliConfig,
  RepoSnapshot,
} from '../types'
import fs from 'node:fs'
import path from 'node:path'
import { CONFIG_FILENAME, loadConfigFromSnapshot, resolveDeviceTags } from '../config/repo-config'
import { loadRepoSnapshot } from '../git/snapshot'
import {
  EXTERNAL_OR_NON_REL_RE,
  EXTERNAL_URL_RE,
  hasPlaceholder,
  parseMarkdown,
  resolveRelativeLinkTarget,
} from '../markdown'
import { defaultDeviceContext, isIgnoredPath, toPosixPath } from '../paths'

const LINE_SPLIT_RE = /\r?\n/
const TRAILING_SLASHES_RE = /\/+$/
const TOP_KNOWLEDGE_RE = /^(rules|lessons)\/(.+)$/
const HOST_KNOWLEDGE_RE = /^(hosts\/[^/]+\/(?:rules|lessons))\/(.+)$/
const HOST_SCOPE_RE = /^hosts\/([^/]+)\//
const INDEX_FILE_RE = /^(?:hosts\/[^/]+\/)?(?:rules|lessons)\/INDEX\.md$/
// 匹配真实用户名路径 (/Users/demo/、/home/demo/、/root/)，跳过含 <...> 的占位示例
const ABS_USER_PATH_RE = /(?:^|[\s`("'@=:,])(\/(?:Users|home)\/[\w.-]+\/|\/root\/)/

/** 判断一个知识文件归属哪一份 INDEX.md (遵循固定目录约定 rules/ 与 lessons/，含 hosts/<scope>/ 下) */
export function resolveOwningIndex(relPath: string): string | null {
  const posix = toPosixPath(relPath)
  if (!posix.endsWith('.md')) {
    return null
  }
  const topMatch = posix.match(TOP_KNOWLEDGE_RE)
  if (topMatch) {
    if (topMatch[2] === 'INDEX.md') {
      return null
    }
    return `${topMatch[1]}/INDEX.md`
  }
  const hostMatch = posix.match(HOST_KNOWLEDGE_RE)
  if (hostMatch) {
    if (hostMatch[2] === 'INDEX.md') {
      return null
    }
    return `${hostMatch[1]}/INDEX.md`
  }
  return null
}

/** 判定当前设备是否应对该文件中的 ~/ 路径做本机存在性校验 */
export function shouldCheckHomePathsForFile(
  relPath: string,
  device: Pick<DeviceContext, 'hostname'>,
  activeTags: readonly string[],
): boolean {
  const hostMatch = toPosixPath(relPath).match(HOST_SCOPE_RE)
  if (!hostMatch) {
    return true
  }
  const scope = hostMatch[1]!
  return scope === device.hostname || activeTags.includes(scope)
}

function directoryExistsInSnapshot(snapshot: RepoSnapshot, dirPath: string): boolean {
  const clean = dirPath.replace(TRAILING_SLASHES_RE, '')
  if (clean.length === 0 || clean === '.') {
    return true
  }
  const prefix = `${clean}/`
  for (const key of snapshot.files.keys()) {
    if (key.startsWith(prefix)) {
      return true
    }
  }
  return false
}

export function runLint(options: {
  snapshot: RepoSnapshot
  config: PatchouliConfig
  device: DeviceContext
  repoRoot?: string
  configErrors?: ConfigValidationError[]
}): LintResult {
  const { snapshot, config, device, repoRoot, configErrors } = options
  const issues: LintIssue[] = []
  const pathExists = device.pathExists ?? (absPath => fs.existsSync(absPath))
  const activeTags = resolveDeviceTags(config, device)

  if (configErrors && configErrors.length > 0) {
    for (const err of configErrors) {
      issues.push({
        file: CONFIG_FILENAME,
        line: 1,
        rule: err.rule,
        message: err.message,
        fix: err.fix,
      })
    }
  }

  const parsedMap = new Map<string, MarkdownParseResult>()
  for (const [relPath, content] of snapshot.files.entries()) {
    if (isIgnoredPath(relPath)) {
      continue
    }
    if (relPath.endsWith('.md')) {
      parsedMap.set(relPath, parseMarkdown(content))
    }
  }

  const checkedTargets = [...snapshot.targets].filter(f => !isIgnoredPath(f))
  for (const relPath of checkedTargets) {
    const content = snapshot.files.get(relPath)
    if (content === undefined) {
      continue
    }

    const lines = content.split(LINE_SPLIT_RE)

    for (let idx = 0; idx < lines.length; idx++) {
      const line = lines[idx]!
      const lineNo = idx + 1

      const absMatch = line.match(ABS_USER_PATH_RE)
      if (absMatch) {
        issues.push({
          file: relPath,
          line: lineNo,
          rule: 'absolute-path',
          message: `出现绝对用户路径 "${absMatch[1]}"`,
          fix: '仓库内改用相对路径，仓库外改用 ~/ 开头，避免泄露用户名或换机失效',
        })
      }
    }

    const parsed = parsedMap.get(relPath)
    if (parsed) {
      for (const link of parsed.proseLinks) {
        const target = link.target
        if (EXTERNAL_URL_RE.test(target) || hasPlaceholder(target)) {
          continue
        }
        if (target.startsWith('/')) {
          issues.push({
            file: relPath,
            line: link.line,
            rule: 'absolute-path',
            message: `仓库内链接以 "/" 开头: "${target}"`,
            fix: '改用相对路径链接 (例如 ../rules/INDEX.md)',
          })
          continue
        }
        if (target.startsWith('~/')) {
          continue
        }

        const { targetPath, anchor } = resolveRelativeLinkTarget(relPath, target)
        const targetIsIgnored = isIgnoredPath(targetPath)
        const targetExists = snapshot.files.has(targetPath)
          || directoryExistsInSnapshot(snapshot, targetPath)
          || (targetIsIgnored && repoRoot !== undefined && pathExists(path.join(repoRoot, targetPath)))
        if (!targetExists) {
          issues.push({
            file: relPath,
            line: link.line,
            rule: 'broken-link',
            message: `相对链接目标不存在: "${target}" (解析为 "${targetPath}")`,
            fix: '修正路径、补齐目标文件，或在同一个 commit 中更新指向它的链接',
          })
          continue
        }

        if (anchor && targetPath.endsWith('.md')) {
          const targetParsed = parsedMap.get(targetPath)
          if (targetParsed && !targetParsed.anchors.has(anchor)) {
            issues.push({
              file: relPath,
              line: link.line,
              rule: 'broken-anchor',
              message: `链接锚点 "#${anchor}" 在 "${targetPath}" 中不存在`,
              fix: `核对 "${targetPath}" 中的标题并更新锚点名称`,
            })
          }
        }
      }

      if (shouldCheckHomePathsForFile(relPath, device, activeTags)) {
        for (const homeRef of parsed.proseHomePaths) {
          const absTarget = path.join(device.homeDir, homeRef.relToHome)
          if (!pathExists(absTarget)) {
            issues.push({
              file: relPath,
              line: homeRef.line,
              rule: 'missing-home-path',
              message: `引用的本机路径 "${homeRef.raw}" 在当前设备 (${device.hostname}) 上不存在`,
              fix: '若应全设备一致，请在本机建齐该路径；若仅限部分设备，请移至 hosts/<tag>/ 或 hosts/<hostname>/',
            })
          }
        }
      }
    }
  }

  if (snapshot.deleted.size > 0) {
    for (const [relPath, parsed] of parsedMap.entries()) {
      if (snapshot.targets.has(relPath)) {
        continue
      }
      for (const link of parsed.proseLinks) {
        if (EXTERNAL_OR_NON_REL_RE.test(link.target) || hasPlaceholder(link.target)) {
          continue
        }
        const { targetPath } = resolveRelativeLinkTarget(relPath, link.target)
        if (snapshot.deleted.has(targetPath)) {
          issues.push({
            file: relPath,
            line: link.line,
            rule: 'broken-link',
            message: `指向了本次被删除或重命名的文件: "${link.target}"`,
            fix: '在同一个 commit 中同步更新或移除该链接',
          })
        }
      }
    }
  }

  const indexesToVerify = new Set<string>()
  for (const relPath of checkedTargets) {
    const owner = resolveOwningIndex(relPath)
    if (owner) {
      indexesToVerify.add(owner)
    }
    if (INDEX_FILE_RE.test(relPath)) {
      indexesToVerify.add(relPath)
    }
  }

  for (const indexFile of indexesToVerify) {
    const indexDir = path.posix.dirname(indexFile)
    const indexParsed = parsedMap.get(indexFile)
    const linkedTargets = new Set<string>()
    if (indexParsed) {
      for (const link of indexParsed.proseLinks) {
        if (EXTERNAL_OR_NON_REL_RE.test(link.target) || hasPlaceholder(link.target)) {
          continue
        }
        const { targetPath } = resolveRelativeLinkTarget(indexFile, link.target)
        linkedTargets.add(targetPath)
      }
    }

    for (const relPath of snapshot.files.keys()) {
      if (isIgnoredPath(relPath)) {
        continue
      }
      const owner = resolveOwningIndex(relPath)
      if (owner !== indexFile) {
        continue
      }
      if (!snapshot.targets.has(relPath) && !snapshot.targets.has(indexFile)) {
        continue
      }
      if (!linkedTargets.has(relPath)) {
        const expectedRel = path.posix.relative(indexDir, relPath)
        issues.push({
          file: relPath,
          line: 1,
          rule: 'missing-index-entry',
          message: `未被所属索引 "${indexFile}" 链接，Agent 无法经渐进式披露发现该文件`,
          fix: `在 "${indexFile}" 中添加读取条件并链接到 [${path.posix.basename(relPath)}](${expectedRel})`,
        })
      }
    }
  }

  issues.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.rule.localeCompare(b.rule))

  return {
    issues,
    checkedFiles: checkedTargets.length,
    activeTags,
  }
}

export async function lintRepository(options: LintOptions): Promise<LintResult> {
  const snapshot = options.snapshot ?? await loadRepoSnapshot(options.repoRoot, options.mode)
  const loaded = options.config
    ? { config: options.config, errors: [] as ConfigValidationError[] }
    : loadConfigFromSnapshot(snapshot)
  const device = options.device ?? defaultDeviceContext()
  return runLint({
    snapshot,
    config: loaded.config,
    configErrors: loaded.errors,
    device,
    repoRoot: options.repoRoot,
  })
}
