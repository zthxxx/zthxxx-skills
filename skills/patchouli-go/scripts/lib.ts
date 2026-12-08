/**
 * patchouli-go 核心库：配置加载、设备 tag 解析、Markdown 校验与 commit trailer 处理
 *
 * 设计为纯函数 + 显式依赖注入 (DeviceContext / RepoSnapshot / pathExists)，
 * 便于单测在隔离临时目录或内存快照上做 property-based 验证，无需任何 mock
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { $ } from 'bun'

// ---- 类型定义 (declare-before-implement) ----

export interface SecretPattern {
  name: string
  pattern: string
}

export interface HostTagRule {
  description?: string
  hostnames?: string[]
  hostname_patterns?: string[]
  os?: Array<'darwin' | 'linux' | 'win32'>
}

export interface PatchouliConfig {
  forbidden_names: string[]
  extra_secret_patterns: SecretPattern[]
  host_tags: Record<string, HostTagRule>
  ignore_paths: string[]
}

export interface DeviceContext {
  hostname: string
  platform: NodeJS.Platform
  homeDir: string
  pathExists?: (absPath: string) => boolean
}

export type LintRuleId
  = | 'missing-config'
    | 'invalid-config'
    | 'broken-link'
    | 'broken-anchor'
    | 'missing-index-entry'
    | 'absolute-path'
    | 'missing-home-path'
    | 'forbidden-name'
    | 'secret-detected'

export interface ConfigValidationError {
  rule: 'missing-config' | 'invalid-config'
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

export const CONFIG_FILENAME = 'patchouli-go.yaml'
export const CONFIG_FILENAMES = ['patchouli-go.yaml', 'patchouli-go.yml'] as const

export const DEFAULT_IGNORE_PREFIXES = [
  '.git/',
  '.agents/',
  '.claude/',
  'node_modules/',
] as const

export const BUILTIN_SECRET_PATTERNS: readonly SecretPattern[] = [
  {
    name: 'private-key-header',
    pattern: '-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----',
  },
  {
    name: 'github-token',
    pattern: '\\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\\b',
  },
  {
    name: 'github-fine-grained-pat',
    pattern: '\\bgithub_pat_[A-Za-z0-9_]{22,}\\b',
  },
  {
    name: 'aws-access-key',
    pattern: '\\bAKIA[0-9A-Z]{16}\\b',
  },
  {
    name: 'slack-token',
    // cspell:ignore xoxb xoxa xoxp xoxr xoxs
    pattern: '\\b(?:xoxb|xoxa|xoxp|xoxr|xoxs)-[0-9A-Za-z-]{10,}\\b',
  },
  {
    name: 'openai-api-key',
    pattern: '\\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}\\b',
  },
] as const

export const DEFAULT_CONFIG: PatchouliConfig = {
  forbidden_names: [],
  extra_secret_patterns: [],
  host_tags: {},
  ignore_paths: [],
}

// ---- 路径与配置工具 ----

export function toPosixPath(p: string): string {
  return p.split(path.sep).join('/')
}

export function isIgnoredPath(relPath: string, extraIgnores: readonly string[] = []): boolean {
  const normalized = toPosixPath(relPath).replace(LEADING_DOT_SLASH_RE, '')
  for (const prefix of [...DEFAULT_IGNORE_PREFIXES, ...extraIgnores]) {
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
  const templateFix = '运行 bun <skill-dir>/scripts/init-config.ts 或参照 references/patchouli-go.template.yaml 补全必填字段与顶部 $schema 声明'

  if (raw.trim().length === 0) {
    errors.push({
      rule: 'invalid-config',
      message: `${CONFIG_FILENAME} 不能为空文件`,
      fix: templateFix,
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

  try {
    const parsed = Bun.YAML.parse(raw)
    if (parsed === null || parsed === undefined) {
      errors.push({
        rule: 'invalid-config',
        message: `${CONFIG_FILENAME} 未包含有效配置字段 (不能仅保留空内容或注释)`,
        fix: templateFix,
      })
      return { config: DEFAULT_CONFIG, errors }
    }
    if (typeof parsed !== 'object' || Array.isArray(parsed)) {
      errors.push({
        rule: 'invalid-config',
        message: `${CONFIG_FILENAME} 顶层必须是 YAML 映射对象`,
        fix: templateFix,
      })
      return { config: DEFAULT_CONFIG, errors }
    }
    const obj = parsed as Record<string, unknown>

    if (!('forbidden_names' in obj) || !Array.isArray(obj.forbidden_names)) {
      errors.push({
        rule: 'invalid-config',
        message: `${CONFIG_FILENAME} 缺少必填数组字段 "forbidden_names" (无禁止项时写 [])`,
        fix: '添加 forbidden_names: [] 或填写禁止词列表',
      })
    }
    if (!('extra_secret_patterns' in obj) || !Array.isArray(obj.extra_secret_patterns)) {
      errors.push({
        rule: 'invalid-config',
        message: `${CONFIG_FILENAME} 缺少必填数组字段 "extra_secret_patterns" (无追加时写 [])`,
        fix: '添加 extra_secret_patterns: [] 或填写密钥正则列表',
      })
    }
    if (
      !('host_tags' in obj)
      || typeof obj.host_tags !== 'object'
      || obj.host_tags === null
      || Array.isArray(obj.host_tags)
    ) {
      errors.push({
        rule: 'invalid-config',
        message: `${CONFIG_FILENAME} 缺少必填映射字段 "host_tags" (无设备分组时写 {})`,
        fix: '添加 host_tags: {} 或填写设备分组规则',
      })
    }

    const forbidden_names = Array.isArray(obj.forbidden_names)
      ? obj.forbidden_names.filter((v): v is string => typeof v === 'string' && v.length > 0)
      : []
    const extra_secret_patterns: SecretPattern[] = Array.isArray(obj.extra_secret_patterns)
      ? obj.extra_secret_patterns.filter(
          (v): v is SecretPattern =>
            typeof v === 'object'
            && v !== null
            && typeof (v as Record<string, unknown>).name === 'string'
            && typeof (v as Record<string, unknown>).pattern === 'string',
        )
      : []
    const ignore_paths = Array.isArray(obj.ignore_paths)
      ? obj.ignore_paths.filter((v): v is string => typeof v === 'string' && v.length > 0)
      : []
    const host_tags: Record<string, HostTagRule> = {}
    if (typeof obj.host_tags === 'object' && obj.host_tags !== null && !Array.isArray(obj.host_tags)) {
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
    return {
      config: {
        forbidden_names,
        extra_secret_patterns,
        host_tags,
        ignore_paths,
      },
      errors,
    }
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
    return {
      config: DEFAULT_CONFIG,
      errors: [{
        rule: 'missing-config',
        message: `仓库根目录缺少必填配置文件 "${CONFIG_FILENAME}"`,
        fix: '运行 bun <skill-dir>/scripts/init-config.ts 从模板生成 patchouli-go.yaml 并暂存',
      }],
    }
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

function walkDirectory(rootDir: string, currentDir: string, out: Map<string, string>, extraIgnores: readonly string[]): void {
  if (!fs.existsSync(currentDir)) {
    return
  }
  for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
    const fullPath = path.join(currentDir, entry.name)
    const relPath = toPosixPath(path.relative(rootDir, fullPath))
    if (isIgnoredPath(relPath, extraIgnores)) {
      continue
    }
    if (entry.isDirectory()) {
      walkDirectory(rootDir, fullPath, out, extraIgnores)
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
    walkDirectory(repoRoot, repoRoot, files, [])
    for (const file of files.keys()) {
      targets.add(file)
    }
    return { files, targets, deleted }
  }

  // staged 模式：仅以暂存区快照 (index) 为准，完全隔离同机其他 Agent 的未暂存工作区修改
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

/** 判断一个知识文件归属哪一份 INDEX.md (仅限 rules/ 与 lessons/，含 hosts/<scope>/ 下) */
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

function isConfigFile(relPath: string): boolean {
  const posix = toPosixPath(relPath)
  return posix === 'patchouli-go.yaml' || posix === 'patchouli-go.yml'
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
    if (isIgnoredPath(relPath, config.ignore_paths)) {
      continue
    }
    if (relPath.endsWith('.md')) {
      parsedMap.set(relPath, parseMarkdown(content))
    }
  }

  const compiledSecrets: Array<{ name: string, regex: RegExp }> = []
  for (const item of [...BUILTIN_SECRET_PATTERNS, ...config.extra_secret_patterns]) {
    try {
      compiledSecrets.push({ name: item.name, regex: new RegExp(item.pattern) })
    }
    catch (err) {
      issues.push({
        file: CONFIG_FILENAME,
        line: 1,
        rule: 'invalid-config',
        message: `extra_secret_patterns.${item.name} 正则无效: ${err instanceof Error ? err.message : String(err)}`,
        fix: '修正该条 pattern 为合法的 JavaScript 正则表达式',
      })
    }
  }

  const forbiddenLower = config.forbidden_names.map(name => ({
    raw: name,
    lower: name.toLowerCase(),
  }))

  const checkedTargets = [...snapshot.targets].filter(f => !isIgnoredPath(f, config.ignore_paths))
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

      if (!isConfigFile(relPath)) {
        const lowerLine = line.toLowerCase()
        for (const item of forbiddenLower) {
          if (lowerLine.includes(item.lower)) {
            issues.push({
              file: relPath,
              line: lineNo,
              rule: 'forbidden-name',
              message: `出现本仓库禁止的名称 "${item.raw}"`,
              fix: `移除对 "${item.raw}" 的引用，确保受限设备能独立读懂本仓库`,
            })
          }
        }

        for (const secret of compiledSecrets) {
          if (secret.regex.test(line)) {
            issues.push({
              file: relPath,
              line: lineNo,
              rule: 'secret-detected',
              message: `疑似包含敏感密钥 (${secret.name})`,
              fix: '立即删除真实密钥或令牌，仅保留环境变量名或脱敏占位符',
            })
          }
        }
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
        const targetIsIgnored = isIgnoredPath(targetPath, config.ignore_paths)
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
      if (isIgnoredPath(relPath, config.ignore_paths)) {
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
