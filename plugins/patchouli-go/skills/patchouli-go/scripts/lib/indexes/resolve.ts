/**
 * 阶段 1 (索引发现)：按 顶层 → 命中的 hosts/<tag> → hosts/<hostname> 顺序解析本机实际存在的 INDEX.md 列表
 * 只做文件存在性发现，不读取正文内容
 */

import type { DeviceContext, IndexEntry, IndexScope, IndexZone, PatchouliConfig, ResolveIndexesResult } from '../types'
import fs from 'node:fs'
import path from 'node:path'
import { loadConfigFromDisk, resolveDeviceTags } from '../config/repo-config'
import { defaultDeviceContext } from '../paths'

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
