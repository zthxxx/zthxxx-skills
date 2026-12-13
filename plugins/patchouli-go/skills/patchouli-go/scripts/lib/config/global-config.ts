/**
 * 用户级全局配置 (~/.config/patchouli-go/patchouli-go.yaml) 的严格读取、校验与写入
 */

import type { UserReposLoadResult } from '../types'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expandTildePath, toDisplayPath } from '../paths'
import { YAML_SCHEMA_COMMENT_RE, YAML_VERSION_12_RE } from './repo-config'

const GLOBAL_CONFIG_SCHEMA_URL = 'https://raw.githubusercontent.com/zthxxx/zthxxx-skills/main/plugins/patchouli-go/skills/patchouli-go/references/global-config.schema.json'
const PATCHOULI_GITHUB_URL = 'https://github.com/zthxxx/zthxxx-skills/tree/main/plugins/patchouli-go'

export function defaultUserConfigPath(
  homeDir = os.homedir(),
  env: Record<string, string | undefined> = process.env,
): string {
  const xdg = env.XDG_CONFIG_HOME?.trim()
  const baseDir = xdg ? expandTildePath(xdg, homeDir) : path.join(homeDir, '.config')
  return path.join(baseDir, 'patchouli-go', 'patchouli-go.yaml')
}

export function defaultGlobalSkillLinkPath(
  homeDir = os.homedir(),
  env: Record<string, string | undefined> = process.env,
): string {
  return path.join(path.dirname(defaultUserConfigPath(homeDir, env)), 'skill')
}

/** 判断当前脚本是否直接位于插件源码仓库内 (本地开发或测试态)，避免覆盖已安装插件的全局 skill 软链接 */
export function isRunningFromPluginSourceRepo(skillDir: string): boolean {
  const repoCandidate = path.resolve(skillDir, '..', '..', '..', '..')
  return fs.existsSync(path.join(repoCandidate, '.claude-plugin', 'marketplace.json'))
    && fs.existsSync(path.join(repoCandidate, 'plugins', 'patchouli-go', 'plugin.json'))
}

/**
 * 维护 <config-dir>/skill -> 当前已安装插件 skills/patchouli-go 的原子软链接，
 * 让各知识经验仓库的 git hooks、lint 与 indexes 命令在插件升级后自动跟随新版本 (只读沙盒下静默跳过)
 */
export function syncGlobalSkillLink(options: {
  skillDir: string
  configPath?: string
  homeDir?: string
  force?: boolean
}): { linkPath: string, target: string, updated: boolean } {
  const resolvedTarget = path.resolve(options.skillDir)
  const configPath = options.configPath ?? defaultUserConfigPath(options.homeDir)
  const linkPath = path.join(path.dirname(configPath), 'skill')
  if (!options.force && isRunningFromPluginSourceRepo(resolvedTarget)) {
    return { linkPath, target: resolvedTarget, updated: false }
  }
  try {
    let currentTarget: string | null = null
    try {
      const stat = fs.lstatSync(linkPath)
      if (stat.isSymbolicLink()) {
        currentTarget = path.resolve(path.dirname(linkPath), fs.readlinkSync(linkPath))
      }
      else {
        return { linkPath, target: resolvedTarget, updated: false }
      }
    }
    catch {
      // 软链接尚不存在
    }
    if (currentTarget === resolvedTarget) {
      return { linkPath, target: resolvedTarget, updated: false }
    }
    fs.mkdirSync(path.dirname(linkPath), { recursive: true })
    const tmpLink = `${linkPath}.tmp-${process.pid}-${Date.now()}`
    fs.symlinkSync(resolvedTarget, tmpLink, 'dir')
    fs.renameSync(tmpLink, linkPath)
    return { linkPath, target: resolvedTarget, updated: true }
  }
  catch {
    return { linkPath, target: resolvedTarget, updated: false }
  }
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
