/**
 * 仓库级 patchouli-go.yaml 解析、YAML 1.2 + Schema 校验与设备 host_tags 匹配
 */

import type { ConfigValidationError, DeviceContext, HostTagRule, PatchouliConfig, RepoSnapshot } from '../types'
import fs from 'node:fs'
import path from 'node:path'

export const CONFIG_FILENAME = 'patchouli-go.yaml'
export const CONFIG_FILENAMES = ['patchouli-go.yaml', 'patchouli-go.yml'] as const

export const YAML_SCHEMA_COMMENT_RE = /^#\s*yaml-language-server:\s*\$schema=\S+/m
export const YAML_VERSION_12_RE = /^%YAML\s+1\.2\s*$/m

export const DEFAULT_CONFIG: PatchouliConfig = {
  host_tags: {},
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

export function loadConfigFromDisk(repoRoot: string): { config: PatchouliConfig, errors: ConfigValidationError[] } {
  for (const name of CONFIG_FILENAMES) {
    const abs = path.join(repoRoot, name)
    if (fs.existsSync(abs)) {
      return parsePatchouliYaml(fs.readFileSync(abs, 'utf8'))
    }
  }
  return { config: DEFAULT_CONFIG, errors: [] }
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
