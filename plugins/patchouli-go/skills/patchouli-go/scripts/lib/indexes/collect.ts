/**
 * 阶段 2 (收集与解析)：遍历多座知识经验仓库，校验仓库 patchouli-go.yaml (scope / entry / host_tags)，
 * 读取本机适用的 INDEX.md，将相对链接改写为仓内相对路径并抽取指针条目，
 * 按「仓库 → 分区」层级产出与展示模板完全解耦的 CollectedIndexes
 */

import type {
  CollectedIndexes,
  CollectedRepoIndexes,
  DeviceContext,
  IndexZone,
  RepoConfigLoadIssue,
  ZoneIndexSection,
} from '../types'
import fs from 'node:fs'
import path from 'node:path'
import { defaultUserConfigPath } from '../config/global-config'
import { loadConfigFromDisk } from '../config/repo-config'
import { extractIndexPointerLines, rewriteIndexLinksToRepoRelative } from '../markdown'
import { defaultDeviceContext, expandTildePath, toDisplayPath } from '../paths'
import { resolveApplicableIndexes } from './resolve'

export interface CollectIndexesOptions {
  repoRoots: readonly string[]
  configDisplayPath?: string
  device?: DeviceContext
  zones?: readonly IndexZone[]
  readFile?: (absPath: string) => string
}

const DEFAULT_ZONES: readonly IndexZone[] = ['rules', 'lessons']

export function collectRepoIndexSections(options: CollectIndexesOptions): CollectedIndexes {
  const device = options.device ?? defaultDeviceContext()
  const pathExists = device.pathExists ?? (absPath => fs.existsSync(absPath))
  const readFile = options.readFile ?? (absPath => fs.readFileSync(absPath, 'utf8'))
  const zones = options.zones && options.zones.length > 0 ? options.zones : DEFAULT_ZONES
  const configDisplayPath = options.configDisplayPath ?? toDisplayPath(defaultUserConfigPath(device.homeDir), device.homeDir)

  const repos: CollectedRepoIndexes[] = []
  const configErrors: RepoConfigLoadIssue[] = []
  let reposLoaded = 0
  let indexCount = 0

  for (const rawRepo of options.repoRoots) {
    const repoRoot = path.resolve(expandTildePath(rawRepo, device.homeDir))
    if (!pathExists(repoRoot)) {
      continue
    }

    const loaded = loadConfigFromDisk(repoRoot, { pathExists, readFile })
    if (loaded.errors.length > 0) {
      configErrors.push({
        repoRoot,
        message: loaded.errors.map(e => `${e.message} (${e.fix})`).join('; '),
      })
      continue
    }

    const resolved = resolveApplicableIndexes({
      repoRoot,
      config: loaded.config,
      device,
      zones,
    })
    if (resolved.indexes.length === 0) {
      continue
    }

    const repoZones: ZoneIndexSection[] = []

    for (const zone of zones) {
      const zoneEntries = resolved.indexes.filter(item => item.zone === zone)
      const items: string[] = []
      let sourceIndexCount = 0

      for (const entry of zoneEntries) {
        const rawContent = readFile(entry.absPath).trimEnd()
        const rewritten = rewriteIndexLinksToRepoRelative(rawContent, entry.absPath, resolved.repoRoot, device.homeDir)
        const pointers = extractIndexPointerLines(rewritten)
        if (pointers.length > 0) {
          items.push(...pointers)
          sourceIndexCount += 1
          indexCount += 1
        }
      }

      if (items.length > 0) {
        repoZones.push({
          zone,
          sourceIndexCount,
          items,
        })
      }
    }

    if (repoZones.length > 0) {
      reposLoaded += 1
      repos.push({
        repoName: path.basename(resolved.repoRoot),
        repoRoot: resolved.repoRoot,
        repoDisplayPath: toDisplayPath(resolved.repoRoot, device.homeDir),
        scope: loaded.config.scope,
        entry: loaded.config.entry,
        zones: repoZones,
      })
    }
  }

  return {
    hostname: device.hostname,
    configDisplayPath,
    reposLoaded,
    indexCount,
    repos,
    configErrors,
  }
}
