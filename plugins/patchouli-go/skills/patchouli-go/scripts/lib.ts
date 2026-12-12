/**
 * patchouli-go 核心库：配置加载、设备 tag 解析、Markdown 校验与 commit trailer 处理
 *
 * 职责聚焦于知识经验仓库的固定结构约定 (rules/、lessons/、board/、hosts/)：
 * 相对链接与锚点、rules/ 与 lessons/ 的 INDEX.md 渐进式披露可达性、
 * 跨设备路径规范 (无绝对路径、~/ 作用域存在性) 以及可选 patchouli-go.yaml 的非空有效性。
 * 通用密钥扫描与禁词检查交由专门工具 (如 gitleaks、cspell) 负责，不耦合进本库。
 *
 * 设计为纯函数 + 显式依赖注入 (DeviceContext / RepoSnapshot / pathExists)，
 * 便于单测在隔离临时目录或内存快照上做 property-based 验证，无需任何 mock
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { $ } from 'bun'

// ---- 类型定义 (declare-before-implement) ----

export interface HostTagRule {
  description?: string
  hostnames?: string[]
  hostname_patterns?: string[]
  os?: Array<'darwin' | 'linux' | 'win32'>
}

export interface PatchouliConfig {
  host_tags: Record<string, HostTagRule>
}

export interface DeviceContext {
  hostname: string
  platform: NodeJS.Platform
  homeDir: string
  pathExists?: (absPath: string) => boolean
}

export type LintRuleId
  = | 'invalid-config'
    | 'broken-link'
    | 'broken-anchor'
    | 'missing-index-entry'
    | 'absolute-path'
    | 'missing-home-path'

export interface ConfigValidationError {
  rule: 'invalid-config'
  message: string
  fix: string
}

export interface LintIssue {
  file: string
  line: number
  rule: LintRuleId
  message: string
  fix: string
}

export type LintMode = 'staged' | 'all' | 'post-rewrite'

export interface RepoSnapshot {
  /** 所有存在于当前视图 (暂存区合成视图或工作区) 中的文件：repo-relative POSIX 路径 → 文本内容 */
  files: Map<string, string>
  /** 本次需要重点检查的文件路径集合 (staged 模式下为暂存改动文件；all 模式下为全部文件) */
  targets: Set<string>
  /** staged 模式下被删除的文件路径 (用于检查存量文件中指向它们的断链) */
  deleted: Set<string>
}

export interface LintOptions {
  repoRoot: string
  mode: LintMode
  device?: DeviceContext
  config?: PatchouliConfig
  snapshot?: RepoSnapshot
}

export interface LintResult {
  issues: LintIssue[]
  checkedFiles: number
  activeTags: string[]
}

export interface MarkdownLink {
  text: string
  target: string
  line: number
}

export interface HomePathRef {
  raw: string
  relToHome: string
  line: number
}

export interface MarkdownParseResult {
  anchors: Set<string>
  proseLinks: MarkdownLink[]
  proseHomePaths: HomePathRef[]
}

export interface TrailerContext {
  hostname: string
  env: Record<string, string | undefined>
}

export type IndexZone = 'rules' | 'lessons'
export type IndexScope = 'top' | 'tag' | 'host'

export interface IndexEntry {
  scope: IndexScope
  scopeName?: string
  zone: IndexZone
  relPath: string
  absPath: string
}

export interface ResolveIndexesResult {
  repoRoot: string
  hostname: string
  platform: NodeJS.Platform
  activeTags: string[]
  indexes: IndexEntry[]
}

// ---- 模块级静态正则与常量 ----

const LEADING_DOT_SLASH_RE = /^\.\//
const TRAILING_SLASH_RE = /\/$/
const TRAILING_SLASHES_RE = /\/+$/
const LINE_SPLIT_RE = /\r?\n/
const MD_LINK_INLINE_RE = /\[([^\]]+)\]\([^)]*\)/g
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
const TOP_KNOWLEDGE_RE = /^(rules|lessons)\/(.+)$/
const HOST_KNOWLEDGE_RE = /^(hosts\/[^/]+\/(?:rules|lessons))\/(.+)$/
const HOST_SCOPE_RE = /^hosts\/([^/]+)\//
const EXTERNAL_URL_RE = /^(?:https?:|mailto:|tel:|data:)/i
const EXTERNAL_OR_NON_REL_RE = /^(?:https?:|mailto:|tel:|data:|\/|~\/)/i
const INDEX_FILE_RE = /^(?:hosts\/[^/]+\/)?(?:rules|lessons)\/INDEX\.md$/
// 匹配真实用户名路径 (/Users/demo/、/home/demo/、/root/)，跳过含 <...> 的占位示例
const ABS_USER_PATH_RE = /(?:^|[\s`("'@=:,])(\/(?:Users|home)\/[\w.-]+\/|\/root\/)/
const HOST_TRAILER_RE = /^Host:\s+\S+/m
const AGENT_TRAILER_RE = /^Agent-Session:\s+\S+/m
const TRAILER_LINE_RE = /^[a-z][a-z0-9-]+:\s+\S+/i
const YAML_SCHEMA_COMMENT_RE = /^#\s*yaml-language-server:\s*\$schema=\S+/m
const YAML_VERSION_12_RE = /^%YAML\s+1\.2\s*$/m
const GLOBAL_CONFIG_SCHEMA_URL = 'https://raw.githubusercontent.com/zthxxx/zthxxx-skills/main/plugins/patchouli-go/skills/patchouli-go/references/global-config.schema.json'
const PATCHOULI_GITHUB_URL = 'https://github.com/zthxxx/zthxxx-skills/tree/main/plugins/patchouli-go'

export const CONFIG_FILENAME = 'patchouli-go.yaml'
export const CONFIG_FILENAMES = ['patchouli-go.yaml', 'patchouli-go.yml'] as const

export const DEFAULT_IGNORE_PREFIXES = [
  '.git/',
  '.agents/',
  '.claude/',
  'node_modules/',
] as const

export const DEFAULT_CONFIG: PatchouliConfig = {
  host_tags: {},
}

// ---- 路径与配置工具 ----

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

export function parsePatchouliYaml(raw: string): { config: PatchouliConfig, errors: ConfigValidationError[] } {
  const errors: ConfigValidationError[] = []
  const emptyFix = `若本仓库需要设备分组，请填写非空的 host_tags；若不需要则直接删除 ${CONFIG_FILENAME}`

  if (raw.trim().length === 0) {
    errors.push({
      rule: 'invalid-config',
      message: `${CONFIG_FILENAME} 不能为空文件`,
      fix: emptyFix,
    })
    return { config: DEFAULT_CONFIG, errors }
  }

  if (!YAML_SCHEMA_COMMENT_RE.test(raw)) {
    errors.push({
      rule: 'invalid-config',
      message: `${CONFIG_FILENAME} 顶部缺少 "# yaml-language-server: $schema=..." 声明`,
      fix: '在文件首行添加指向 patchouli-go.schema.json 的 $schema 注释',
    })
  }

  if (!YAML_VERSION_12_RE.test(raw)) {
    errors.push({
      rule: 'invalid-config',
      message: `${CONFIG_FILENAME} 缺少 "%YAML 1.2" 版本声明`,
      fix: '在文档起始 "---" 之前添加 "%YAML 1.2" 声明 (可参考 patchouli-go.template.yaml)',
    })
  }

  try {
    const parsed = Bun.YAML.parse(raw)
    if (parsed === null || parsed === undefined) {
      errors.push({
        rule: 'invalid-config',
        message: `${CONFIG_FILENAME} 未包含有效配置项 (不能仅保留空内容或注释)`,
        fix: emptyFix,
      })
      return { config: DEFAULT_CONFIG, errors }
    }
    if (typeof parsed !== 'object' || Array.isArray(parsed)) {
      errors.push({
        rule: 'invalid-config',
        message: `${CONFIG_FILENAME} 顶层必须是 YAML 映射对象`,
        fix: emptyFix,
      })
      return { config: DEFAULT_CONFIG, errors }
    }

    const obj = parsed as Record<string, unknown>
    for (const key of Object.keys(obj)) {
      if (key !== 'host_tags') {
        errors.push({
          rule: 'invalid-config',
          message: `${CONFIG_FILENAME} 包含未定义的配置项 "${key}"`,
          fix: '目前仅支持配置 host_tags，参照 patchouli-go.schema.json 移除多余字段',
        })
      }
    }

    const host_tags: Record<string, HostTagRule> = {}
    if (
      typeof obj.host_tags !== 'object'
      || obj.host_tags === null
      || Array.isArray(obj.host_tags)
      || Object.keys(obj.host_tags).length === 0
    ) {
      errors.push({
        rule: 'invalid-config',
        message: `${CONFIG_FILENAME} 缺少非空映射字段 "host_tags"`,
        fix: emptyFix,
      })
    }
    else {
      for (const [tag, rule] of Object.entries(obj.host_tags as Record<string, unknown>)) {
        if (typeof rule === 'object' && rule !== null && !Array.isArray(rule)) {
          const r = rule as Record<string, unknown>
          host_tags[tag] = {
            description: typeof r.description === 'string' ? r.description : undefined,
            hostnames: Array.isArray(r.hostnames) ? r.hostnames.filter((x): x is string => typeof x === 'string') : undefined,
            hostname_patterns: Array.isArray(r.hostname_patterns)
              ? r.hostname_patterns.filter((x): x is string => typeof x === 'string')
              : undefined,
            os: Array.isArray(r.os)
              ? r.os.filter((x): x is 'darwin' | 'linux' | 'win32' => x === 'darwin' || x === 'linux' || x === 'win32')
              : undefined,
          }
        }
      }
    }

    return { config: { host_tags }, errors }
  }
  catch (err) {
    errors.push({
      rule: 'invalid-config',
      message: `${CONFIG_FILENAME} 解析失败: ${err instanceof Error ? err.message : String(err)}`,
      fix: '修正 YAML 语法并参照 patchouli-go.schema.json 检查字段类型',
    })
    return { config: DEFAULT_CONFIG, errors }
  }
}

export function loadConfigFromSnapshot(snapshot: RepoSnapshot): { config: PatchouliConfig, errors: ConfigValidationError[] } {
  const raw = snapshot.files.get('patchouli-go.yaml') ?? snapshot.files.get('patchouli-go.yml')
  if (raw === undefined) {
    // 无 host_tags 需求时，允许省略 patchouli-go.yaml
    return { config: DEFAULT_CONFIG, errors: [] }
  }
  return parsePatchouliYaml(raw)
}

export function resolveDeviceTags(config: PatchouliConfig, device: Pick<DeviceContext, 'hostname' | 'platform'>): string[] {
  const matched: string[] = []
  for (const [tag, rule] of Object.entries(config.host_tags)) {
    const checks: boolean[] = []
    if (rule.hostnames && rule.hostnames.length > 0) {
      checks.push(rule.hostnames.includes(device.hostname))
    }
    if (rule.hostname_patterns && rule.hostname_patterns.length > 0) {
      checks.push(rule.hostname_patterns.some((pat) => {
        try {
          return new RegExp(pat).test(device.hostname)
        }
        catch {
          return false
        }
      }))
    }
    if (rule.os && rule.os.length > 0) {
      checks.push(rule.os.includes(device.platform as 'darwin' | 'linux' | 'win32'))
    }
    if (checks.length > 0 && checks.every(Boolean)) {
      matched.push(tag)
    }
  }
  return matched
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

// ---- Markdown 解析 ----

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

// ---- 仓库快照加载 ----

function walkDirectory(rootDir: string, currentDir: string, out: Map<string, string>): void {
  if (!fs.existsSync(currentDir)) {
    return
  }
  for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
    const fullPath = path.join(currentDir, entry.name)
    const relPath = toPosixPath(path.relative(rootDir, fullPath))
    if (isIgnoredPath(relPath)) {
      continue
    }
    if (entry.isDirectory()) {
      walkDirectory(rootDir, fullPath, out)
    }
    else if (entry.isFile()) {
      try {
        out.set(relPath, fs.readFileSync(fullPath, 'utf8'))
      }
      catch {
        // 跳过不可按 utf8 读取的二进制文件
      }
    }
  }
}

export async function loadRepoSnapshot(repoRoot: string, mode: LintMode): Promise<RepoSnapshot> {
  const files = new Map<string, string>()
  const targets = new Set<string>()
  const deleted = new Set<string>()

  if (mode === 'all' || mode === 'post-rewrite') {
    walkDirectory(repoRoot, repoRoot, files)
    for (const file of files.keys()) {
      targets.add(file)
    }
    return { files, targets, deleted }
  }

  // staged 模式：仅以暂存区快照 (index) 为准，隔离同机其他 Agent 的未暂存局部修改
  const trackedRaw = (await $`git ls-files -z`.cwd(repoRoot).quiet().text()).split('\0').filter(Boolean)
  const diffRaw = (await $`git diff --cached --name-status -z`.cwd(repoRoot).quiet().text()).split('\0')

  const stagedModified = new Set<string>()
  for (let i = 0; i < diffRaw.length; i++) {
    const status = diffRaw[i]
    if (!status) {
      continue
    }
    if (status.startsWith('R') || status.startsWith('C')) {
      const oldPath = diffRaw[++i]
      const newPath = diffRaw[++i]
      if (status.startsWith('R') && oldPath) {
        deleted.add(toPosixPath(oldPath))
      }
      if (newPath) {
        stagedModified.add(toPosixPath(newPath))
      }
    }
    else {
      const filePath = diffRaw[++i]
      if (!filePath) {
        continue
      }
      const posix = toPosixPath(filePath)
      if (status === 'D') {
        deleted.add(posix)
      }
      else {
        stagedModified.add(posix)
      }
    }
  }

  const indexFiles = new Set<string>([...trackedRaw.map(toPosixPath), ...stagedModified])
  for (const del of deleted) {
    indexFiles.delete(del)
  }

  for (const relPath of indexFiles) {
    if (isIgnoredPath(relPath)) {
      continue
    }
    try {
      const content = await $`git show :${relPath}`.cwd(repoRoot).quiet().text()
      files.set(relPath, content)
    }
    catch {
      // 文件不在 index 或为二进制/子模块时跳过
    }
  }

  for (const relPath of stagedModified) {
    if (!isIgnoredPath(relPath) && files.has(relPath)) {
      targets.add(relPath)
    }
  }

  return { files, targets, deleted }
}

// ---- 核心校验逻辑 ----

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

// ---- 本机适用索引解析 (顶层 → hosts/<tag> → hosts/<hostname>) ----

export function loadConfigFromDisk(repoRoot: string): { config: PatchouliConfig, errors: ConfigValidationError[] } {
  for (const name of CONFIG_FILENAMES) {
    const abs = path.join(repoRoot, name)
    if (fs.existsSync(abs)) {
      return parsePatchouliYaml(fs.readFileSync(abs, 'utf8'))
    }
  }
  return { config: DEFAULT_CONFIG, errors: [] }
}

/** 按 顶层 → 命中的 hosts/<tag> → hosts/<hostname> 顺序，返回当前设备实际存在的 INDEX.md 列表 */
export function resolveApplicableIndexes(options: {
  repoRoot: string
  config?: PatchouliConfig
  device?: DeviceContext
  zones?: readonly IndexZone[]
}): ResolveIndexesResult {
  const repoRoot = path.resolve(options.repoRoot)
  const config = options.config ?? loadConfigFromDisk(repoRoot).config
  const device = options.device ?? defaultDeviceContext()
  const pathExists = device.pathExists ?? (absPath => fs.existsSync(absPath))
  const zones: readonly IndexZone[] = options.zones && options.zones.length > 0 ? options.zones : ['rules', 'lessons']
  const activeTags = resolveDeviceTags(config, device).sort()

  const candidates: Array<{ scope: IndexScope, scopeName?: string, zone: IndexZone, relPath: string }> = []
  for (const zone of zones) {
    candidates.push({ scope: 'top', zone, relPath: `${zone}/INDEX.md` })
    for (const tag of activeTags) {
      candidates.push({ scope: 'tag', scopeName: tag, zone, relPath: `hosts/${tag}/${zone}/INDEX.md` })
    }
    candidates.push({ scope: 'host', scopeName: device.hostname, zone, relPath: `hosts/${device.hostname}/${zone}/INDEX.md` })
  }

  const seen = new Set<string>()
  const indexes: IndexEntry[] = []
  for (const item of candidates) {
    if (seen.has(item.relPath)) {
      continue
    }
    seen.add(item.relPath)
    const absPath = path.join(repoRoot, item.relPath)
    if (pathExists(absPath)) {
      indexes.push({ ...item, absPath })
    }
  }

  return {
    repoRoot,
    hostname: device.hostname,
    platform: device.platform,
    activeTags,
    indexes,
  }
}

// ---- SessionStart Hook 索引渲染与多端输出格式化 ----

export type HookOutputFormat = 'claude' | 'codex' | 'agy' | 'plain'

const MD_INLINE_LINK_RE = /\[([^\]]+)\]\(([^)\s]+)\)/g

function expandTildePath(rawPath: string, homeDir: string): string {
  if (rawPath === '~') {
    return homeDir
  }
  if (rawPath.startsWith('~/')) {
    return path.join(homeDir, rawPath.slice(2))
  }
  return rawPath
}

function toDisplayPath(absPath: string, homeDir: string): string {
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

export function defaultUserConfigPath(
  homeDir = os.homedir(),
  env: Record<string, string | undefined> = process.env,
): string {
  const xdg = env.XDG_CONFIG_HOME?.trim()
  const baseDir = xdg ? expandTildePath(xdg, homeDir) : path.join(homeDir, '.config')
  return path.join(baseDir, 'patchouli-go', 'patchouli-go.yaml')
}

export interface UserReposLoadResult {
  configPath: string
  repos: string[]
  error?: string
}

/** 严格读取全局用户配置 (~/.config/patchouli-go/patchouli-go.yaml)，缺失、格式无效或仓库目录不存在时返回明确错误 */
export function loadUserReposConfigStrict(options?: {
  configPath?: string
  homeDir?: string
  pathExists?: (absPath: string) => boolean
}): UserReposLoadResult {
  const homeDir = options?.homeDir ?? os.homedir()
  const configPath = options?.configPath ?? defaultUserConfigPath(homeDir)
  const pathExists = options?.pathExists ?? (absPath => fs.existsSync(absPath))

  if (!pathExists(configPath)) {
    return {
      configPath,
      repos: [],
      error: [
        `[patchouli-go] 缺少全局配置文件: ${configPath}`,
        '请创建该文件并配置 repos 列表，或运行 register.ts 注册本机知识经验仓库：',
        '  repos:',
        '    - ~/path/to/<your-knowledge-repo>',
        '如果当前设备不需要知识经验仓库，请卸载 patchouli-go 插件或停用该 Hook。',
      ].join('\n'),
    }
  }

  let raw: string
  let parsed: unknown
  try {
    raw = fs.readFileSync(configPath, 'utf8')
    parsed = Bun.YAML.parse(raw)
  }
  catch (err) {
    return {
      configPath,
      repos: [],
      error: `[patchouli-go] 全局配置文件 YAML 解析失败 (${configPath}): ${err instanceof Error ? err.message : String(err)}`,
    }
  }

  if (!YAML_SCHEMA_COMMENT_RE.test(raw) || !YAML_VERSION_12_RE.test(raw)) {
    return {
      configPath,
      repos: [],
      error: `[patchouli-go] 全局配置文件缺少 "$schema" 或 "%YAML 1.2" 声明 (${configPath})，请运行 register.ts 重新生成或对照 global-config.template.yaml 补全。`,
    }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      configPath,
      repos: [],
      error: `[patchouli-go] 全局配置文件内容无效 (${configPath})：必须包含非空的 repos 列表。`,
    }
  }

  const rawRepos = (parsed as Record<string, unknown>).repos
  if (!Array.isArray(rawRepos)) {
    return {
      configPath,
      repos: [],
      error: `[patchouli-go] 全局配置文件缺少 repos 数组字段 (${configPath})。`,
    }
  }

  const repos = rawRepos
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map(item => item.trim())

  if (repos.length === 0) {
    return {
      configPath,
      repos: [],
      error: `[patchouli-go] 全局配置文件中的 repos 列表为空 (${configPath})，请至少配置一个知识经验仓库路径，或卸载 patchouli-go 插件。`,
    }
  }

  const missing = repos.filter(r => !pathExists(path.resolve(expandTildePath(r, homeDir))))
  if (missing.length > 0) {
    return {
      configPath,
      repos,
      error: [
        `[patchouli-go] 全局配置文件 (${configPath}) 中存在本地找不到的知识经验仓库目录：`,
        ...missing.map(m => `  - ${m}`),
        '请检查路径、克隆对应仓库，或使用 register.ts remove 移除无效条目。',
      ].join('\n'),
    }
  }

  return { configPath, repos }
}

/** 读取用户级仓库注册表 (~/.config/patchouli-go/patchouli-go.yaml)，缺失或解析失败时返回空列表 (供 register.ts 增量编辑使用) */
export function loadUserReposConfig(configPath = defaultUserConfigPath()): string[] {
  if (!fs.existsSync(configPath)) {
    return []
  }
  try {
    const raw = fs.readFileSync(configPath, 'utf8')
    const parsed = Bun.YAML.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return []
    }
    const repos = (parsed as Record<string, unknown>).repos
    if (!Array.isArray(repos)) {
      return []
    }
    return repos
      .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      .map(item => item.trim())
  }
  catch {
    return []
  }
}

/** 写入用户级仓库注册表 (~/.config/patchouli-go/patchouli-go.yaml)，路径自动归约为 ~/ 写法并去重 */
export function saveUserReposConfig(
  repos: readonly string[],
  configPath = defaultUserConfigPath(),
  homeDir = os.homedir(),
): string[] {
  const normalized: string[] = []
  const seen = new Set<string>()
  for (const raw of repos) {
    const trimmed = raw.trim()
    if (!trimmed) {
      continue
    }
    const display = toDisplayPath(path.resolve(expandTildePath(trimmed, homeDir)), homeDir)
    if (!seen.has(display)) {
      seen.add(display)
      normalized.push(display)
    }
  }

  fs.mkdirSync(path.dirname(configPath), { recursive: true })
  const lines = [
    `# yaml-language-server: $schema=${GLOBAL_CONFIG_SCHEMA_URL}`,
    '# patchouli-go: 跨项目、跨设备知识经验仓库协作规范与自动索引注入插件',
    `# GitHub: ${PATCHOULI_GITHUB_URL}`,
    '#',
    '# 本文件为当前设备的全局配置 (~/.config/patchouli-go/patchouli-go.yaml)，',
    '# 由插件 SessionStart Hook 读取并自动注入各知识经验仓库在本机适用的索引。',
    '# 维护命令：register.ts init | add <repo...> | remove <repo...> | list',
    '%YAML 1.2',
    '---',
    normalized.length > 0 ? 'repos:' : 'repos: []',
    ...normalized.map(r => `  - ${r}`),
    '',
  ]
  fs.writeFileSync(configPath, lines.join('\n'), 'utf8')
  return normalized
}

/** 将索引正文里的相对链接改写为带 ~/ 或绝对路径的可直接读取路径，减少模型路径拼接成本 */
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
    const [filePart, anchorPart] = target.split('#')
    if (!filePart) {
      return full
    }
    const resolvedAbs = path.resolve(indexDir, filePart)
    const displayTarget = toDisplayPath(resolvedAbs, homeDir)
    return `[${label}](${anchorPart ? `${displayTarget}#${anchorPart}` : displayTarget})`
  })
}

export interface MultiRepoIndexContext {
  text: string
  reposLoaded: number
  indexCount: number
}

const MD_LIST_ITEM_RE = /^\s*[-*]\s+/
const MD_CONTINUATION_RE = /^\s{2,}\S/

const CJK_TRAILING_PUNCTUATION_RE = /[，、。；：]$/
const TEMPLATE_SECTION_MARKER = '<!-- === SECTION === -->'

export interface SessionStartTemplate {
  outer: string
  section: string
}

export function defaultSessionStartTemplatePath(): string {
  return path.resolve(import.meta.dir, '..', 'references', 'session-start-context.template.md')
}

function stripLeadingHtmlComments(raw: string): string {
  let rest = raw.trimStart()
  while (rest.startsWith('<!--')) {
    const closeIdx = rest.indexOf('-->')
    if (closeIdx === -1) {
      break
    }
    rest = rest.slice(closeIdx + 3).trimStart()
  }
  return rest.trim()
}

export function loadSessionStartTemplate(templatePath = defaultSessionStartTemplatePath()): SessionStartTemplate {
  const raw = fs.readFileSync(templatePath, 'utf8')
  const body = stripLeadingHtmlComments(raw)
  const markerIdx = body.indexOf(TEMPLATE_SECTION_MARKER)
  if (markerIdx === -1) {
    throw new Error(`SessionStart 注入模板缺少分段标记 "${TEMPLATE_SECTION_MARKER}": ${templatePath}`)
  }
  const outer = body.slice(0, markerIdx).trim()
  const section = body.slice(markerIdx + TEMPLATE_SECTION_MARKER.length).trim()
  return { outer, section }
}

function applyTemplateVars(template: string, vars: Record<string, string>): string {
  let out = template
  for (const [key, value] of Object.entries(vars)) {
    out = out.replaceAll(`{{${key}}}`, value)
  }
  return out
}

/** 仅提取 INDEX.md 中包含链接的真实指针条目，过滤冗余标题、引导废话与空占位说明 */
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

/** 聚合一个或多个知识经验仓库在本机适用的全部 INDEX.md，按 Markdown 模板渲染供 SessionStart 注入 */
export function renderMultiRepoIndexContext(options: {
  repoRoots: readonly string[]
  device?: DeviceContext
  zones?: readonly IndexZone[]
  templatePath?: string
}): MultiRepoIndexContext {
  const device = options.device ?? defaultDeviceContext()
  const pathExists = device.pathExists ?? (absPath => fs.existsSync(absPath))
  const template = loadSessionStartTemplate(options.templatePath)
  const sections: string[] = []
  let reposLoaded = 0
  let indexCount = 0

  for (const rawRepo of options.repoRoots) {
    const repoRoot = path.resolve(expandTildePath(rawRepo, device.homeDir))
    if (!pathExists(repoRoot)) {
      continue
    }
    const res = resolveApplicableIndexes({
      repoRoot,
      device,
      zones: options.zones,
    })
    if (res.indexes.length === 0) {
      continue
    }

    const repoName = path.basename(res.repoRoot)
    let repoHasEntries = false

    for (const zone of ['rules', 'lessons'] as const) {
      const zoneItems = res.indexes.filter(item => item.zone === zone)
      const pointers: string[] = []
      for (const item of zoneItems) {
        const rawContent = fs.readFileSync(item.absPath, 'utf8').trimEnd()
        const rewritten = rewriteIndexRelativeLinks(rawContent, item.absPath, device.homeDir)
        const extracted = extractIndexPointerLines(rewritten)
        if (extracted.length > 0) {
          pointers.push(...extracted)
          indexCount += 1
        }
      }
      if (pointers.length > 0) {
        repoHasEntries = true
        sections.push(applyTemplateVars(template.section, {
          repo: repoName,
          zone,
          items: pointers.join('\n'),
        }))
      }
    }

    if (repoHasEntries) {
      reposLoaded += 1
    }
  }

  if (sections.length === 0) {
    return { text: '', reposLoaded: 0, indexCount: 0 }
  }

  const text = applyTemplateVars(template.outer, {
    hostname: device.hostname,
    sections: sections.join('\n\n'),
  })

  return {
    text,
    reposLoaded,
    indexCount,
  }
}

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

// ---- Commit Trailer 构造 ----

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
