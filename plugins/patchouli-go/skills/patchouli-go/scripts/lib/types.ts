/**
 * patchouli-go 领域类型定义 (declare-before-implement)
 */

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

export interface UserReposLoadResult {
  configPath: string
  repos: string[]
  error?: string
}

/** 单个仓库在某一分区 (rules / lessons) 收集并解析后的结构化索引分段 */
export interface IndexSection {
  repoName: string
  repoRoot: string
  zone: IndexZone
  sourceIndexCount: number
  items: string[]
}

/** 多仓库索引收集与解析阶段的聚合数据结构 (与展示模板完全解耦) */
export interface CollectedIndexSections {
  hostname: string
  reposLoaded: number
  indexCount: number
  sections: IndexSection[]
}

export interface SessionStartTemplate {
  outer: string
  section: string
}

export type HookOutputFormat = 'claude' | 'codex' | 'agy' | 'plain'
