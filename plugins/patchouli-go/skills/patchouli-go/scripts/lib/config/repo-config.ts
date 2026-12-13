/**
 * 仓库级 patchouli-go.yaml 解析、YAML 1.2 + Schema 校验 (必填 scope、可选 entry 与 host_tags) 与设备匹配
 */

import type { ConfigValidationError, DeviceContext, HostTagRule, PatchouliConfig, RepoSnapshot } from '../types'
import fs from 'node:fs'
import path from 'node:path'

export const CONFIG_FILENAME = 'patchouli-go.yaml'
export const CONFIG_FILENAMES = ['patchouli-go.yaml', 'patchouli-go.yml'] as const
export const DEFAULT_ENTRY = 'AGENTS.md'

export const YAML_SCHEMA_COMMENT_RE = /^#\s*yaml-language-server:\s*\$schema=\S+/m
export const YAML_VERSION_12_RE = /^%YAML\s+1\.2\s*$/m

const ALLOWED_TOP_KEYS = new Set(['scope', 'entry', 'host_tags'])
const BACKSLASH_RE = /\\/g
const TRAILING_SLASHES_RE = /\/+$/

export const DEFAULT_CONFIG: PatchouliConfig = {
  scope: '',
  entry: DEFAULT_ENTRY,
  host_tags: {},
}

function missingConfigError(): ConfigValidationError {
  return {
    rule: 'invalid-config',
    message: `仓库根目录缺少必填配置文件 ${CONFIG_FILENAME}`,
    fix: `运行 bun <skill-dir>/scripts/init-config.ts 生成 ${CONFIG_FILENAME} 并填写必填字段 scope`,
  }
}

function normalizeEntryPath(raw: string): string | null {
  let normalized = raw.trim().replace(BACKSLASH_RE, '/')
  while (normalized.startsWith('./')) {
    normalized = normalized.slice(2)
  }
  normalized = normalized.replace(TRAILING_SLASHES_RE, '')
  if (
    normalized.length === 0
    || normalized.startsWith('/')
    || normalized.startsWith('~')
    || normalized.split('/').includes('..')
  ) {
    return null
  }
  return normalized
}

export function parsePatchouliYaml(raw: string): { config: PatchouliConfig, errors: ConfigValidationError[] } {
  const errors: ConfigValidationError[] = []
  const fixHint = `参照 patchouli-go.template.yaml 填写必填字段 scope (可选 entry 与 host_tags)`

  if (raw.trim().length === 0) {
    errors.push({
      rule: 'invalid-config',
      message: `${CONFIG_FILENAME} 不能为空文件`,
      fix: fixHint,
    })
    return { config: { ...DEFAULT_CONFIG, host_tags: {} }, errors }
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
        fix: fixHint,
      })
      return { config: { ...DEFAULT_CONFIG, host_tags: {} }, errors }
    }
    if (typeof parsed !== 'object' || Array.isArray(parsed)) {
      errors.push({
        rule: 'invalid-config',
        message: `${CONFIG_FILENAME} 顶层必须是 YAML 映射对象`,
        fix: fixHint,
      })
      return { config: { ...DEFAULT_CONFIG, host_tags: {} }, errors }
    }

    const obj = parsed as Record<string, unknown>
    for (const key of Object.keys(obj)) {
      if (!ALLOWED_TOP_KEYS.has(key)) {
        errors.push({
          rule: 'invalid-config',
          message: `${CONFIG_FILENAME} 包含未定义的配置项 "${key}"`,
          fix: '目前仅支持 scope、entry 与 host_tags，参照 patchouli-go.schema.json 移除多余字段',
        })
      }
    }

    let scope = ''
    if (typeof obj.scope !== 'string' || obj.scope.trim().length === 0) {
      errors.push({
        rule: 'invalid-config',
        message: `${CONFIG_FILENAME} 缺少必填非空字符串字段 "scope"`,
        fix: '添加 scope 字段，一句话说明本知识经验仓库的定位、消费范围与边界',
      })
    }
    else {
      scope = obj.scope.trim()
    }

    let entry = DEFAULT_ENTRY
    let hasExplicitEntry = false
    if (obj.entry !== undefined) {
      hasExplicitEntry = true
      if (typeof obj.entry !== 'string') {
        errors.push({
          rule: 'invalid-config',
          message: `${CONFIG_FILENAME} 中的 "entry" 必须为非空相对路径字符串`,
          fix: '将 entry 设为仓库内相对路径 (如 AGENTS.md)，或省略该字段以使用默认值 AGENTS.md',
        })
      }
      else {
        const normalized = normalizeEntryPath(obj.entry)
        if (!normalized) {
          errors.push({
            rule: 'invalid-config',
            message: `${CONFIG_FILENAME} 中的 "entry" 路径无效 ("${obj.entry}")`,
            fix: 'entry 必须为仓库内相对路径，不能以 "/" 或 "~" 开头，也不能包含 ".."',
          })
        }
        else {
          entry = normalized
        }
      }
    }

    const host_tags: Record<string, HostTagRule> = {}
    if (obj.host_tags !== undefined) {
      if (
        typeof obj.host_tags !== 'object'
        || obj.host_tags === null
        || Array.isArray(obj.host_tags)
        || Object.keys(obj.host_tags).length === 0
      ) {
        errors.push({
          rule: 'invalid-config',
          message: `${CONFIG_FILENAME} 中的 "host_tags" 若声明则必须为非空映射对象`,
          fix: '填写有效的 host_tags 分组，或不需要设备分组时移除 host_tags 字段',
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
    }

    return { config: { scope, entry, hasExplicitEntry, host_tags }, errors }
  }
  catch (err) {
    errors.push({
      rule: 'invalid-config',
      message: `${CONFIG_FILENAME} 解析失败: ${err instanceof Error ? err.message : String(err)}`,
      fix: '修正 YAML 语法并参照 patchouli-go.schema.json 检查字段类型',
    })
    return { config: { ...DEFAULT_CONFIG, host_tags: {} }, errors }
  }
}

export function loadConfigFromSnapshot(snapshot: RepoSnapshot): { config: PatchouliConfig, errors: ConfigValidationError[] } {
  const raw = snapshot.files.get('patchouli-go.yaml') ?? snapshot.files.get('patchouli-go.yml')
  if (raw === undefined) {
    return { config: { ...DEFAULT_CONFIG, host_tags: {} }, errors: [missingConfigError()] }
  }
  return parsePatchouliYaml(raw)
}

export function hasPatchouliRepoConfig(
  repoRoot: string,
  pathExists: (absPath: string) => boolean = absPath => fs.existsSync(absPath),
): boolean {
  return CONFIG_FILENAMES.some(name => pathExists(path.join(repoRoot, name)))
}

export function loadConfigFromDisk(
  repoRoot: string,
  options?: {
    pathExists?: (absPath: string) => boolean
    readFile?: (absPath: string) => string
  },
): { config: PatchouliConfig, errors: ConfigValidationError[] } {
  const pathExists = options?.pathExists ?? (absPath => fs.existsSync(absPath))
  const readFile = options?.readFile ?? (absPath => fs.readFileSync(absPath, 'utf8'))
  for (const name of CONFIG_FILENAMES) {
    const abs = path.join(repoRoot, name)
    if (pathExists(abs)) {
      return parsePatchouliYaml(readFile(abs))
    }
  }
  return { config: { ...DEFAULT_CONFIG, host_tags: {} }, errors: [missingConfigError()] }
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
