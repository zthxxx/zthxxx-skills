/**
 * 阶段 2 (收集与解析)：遍历多座知识经验仓库，读取本机适用的 INDEX.md，
 * 重写相对链接并抽取结构化指针列表，产出与展示模板完全解耦的 IndexSection[]
 */

import type { CollectedIndexSections, DeviceContext, IndexSection, IndexZone } from '../types'
import fs from 'node:fs'
import path from 'node:path'
import { extractIndexPointerLines, rewriteIndexRelativeLinks } from '../markdown'
import { defaultDeviceContext, expandTildePath } from '../paths'
import { resolveApplicableIndexes } from './resolve'

export interface CollectIndexSectionsOptions {
  repoRoots: readonly string[]
  device?: DeviceContext
  zones?: readonly IndexZone[]
  readFile?: (absPath: string) => string
}

const DEFAULT_ZONES: readonly IndexZone[] = ['rules', 'lessons']

export function collectRepoIndexSections(options: CollectIndexSectionsOptions): CollectedIndexSections {
  const device = options.device ?? defaultDeviceContext()
  const pathExists = device.pathExists ?? (absPath => fs.existsSync(absPath))
  const readFile = options.readFile ?? (absPath => fs.readFileSync(absPath, 'utf8'))
  const zones = options.zones && options.zones.length > 0 ? options.zones : DEFAULT_ZONES

  const sections: IndexSection[] = []
  let reposLoaded = 0
  let indexCount = 0

  for (const rawRepo of options.repoRoots) {
    const repoRoot = path.resolve(expandTildePath(rawRepo, device.homeDir))
    if (!pathExists(repoRoot)) {
      continue
    }
    const resolved = resolveApplicableIndexes({
      repoRoot,
      device,
      zones,
    })
    if (resolved.indexes.length === 0) {
      continue
    }

    const repoName = path.basename(resolved.repoRoot)
    let repoHasEntries = false

    for (const zone of zones) {
      const zoneEntries = resolved.indexes.filter(item => item.zone === zone)
      const items: string[] = []
      let sourceIndexCount = 0

      for (const entry of zoneEntries) {
        const rawContent = readFile(entry.absPath).trimEnd()
        const rewritten = rewriteIndexRelativeLinks(rawContent, entry.absPath, device.homeDir)
        const pointers = extractIndexPointerLines(rewritten)
        if (pointers.length > 0) {
          items.push(...pointers)
          sourceIndexCount += 1
          indexCount += 1
        }
      }

      if (items.length > 0) {
        repoHasEntries = true
        sections.push({
          repoName,
          repoRoot: resolved.repoRoot,
          zone,
          sourceIndexCount,
          items,
        })
      }
    }

    if (repoHasEntries) {
      reposLoaded += 1
    }
  }

  return {
    hostname: device.hostname,
    reposLoaded,
    indexCount,
    sections,
  }
}
