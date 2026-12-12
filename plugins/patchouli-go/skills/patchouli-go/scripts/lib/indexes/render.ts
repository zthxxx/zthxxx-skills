/**
 * 阶段 3 (分层模板加载与聚合渲染)：加载三段式 Markdown 注入模板 (outer / repo / zone)，
 * 将已收集的 CollectedIndexes 聚合渲染为带 <patchouli-go-inject-index> 包裹的最终文本
 * 纯聚合渲染职责，不触碰任何知识经验仓库文件系统
 */

import type { CollectedIndexes, CollectedRepoIndexes, SessionStartTemplate, ZoneIndexSection } from '../types'
import fs from 'node:fs'
import path from 'node:path'

const TEMPLATE_REPO_MARKER = '<!-- === REPO === -->'
const TEMPLATE_ZONE_MARKER = '<!-- === ZONE === -->'

export function defaultSessionStartTemplatePath(): string {
  return path.resolve(import.meta.dir, '..', '..', '..', 'references', 'session-start-context.template.md')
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

function applyTemplateVars(template: string, vars: Record<string, string>): string {
  let out = template
  for (const [key, value] of Object.entries(vars)) {
    out = out.replaceAll(`{{${key}}}`, value)
  }
  return out
}

export function loadSessionStartTemplate(templatePath = defaultSessionStartTemplatePath()): SessionStartTemplate {
  const raw = fs.readFileSync(templatePath, 'utf8')
  const body = stripLeadingHtmlComments(raw)
  const repoIdx = body.indexOf(TEMPLATE_REPO_MARKER)
  const zoneIdx = body.indexOf(TEMPLATE_ZONE_MARKER)
  if (repoIdx === -1 || zoneIdx === -1 || repoIdx > zoneIdx) {
    throw new Error(
      `SessionStart 注入模板必须依次包含 "${TEMPLATE_REPO_MARKER}" 与 "${TEMPLATE_ZONE_MARKER}" 分段标记: ${templatePath}`,
    )
  }
  return {
    outer: body.slice(0, repoIdx).trim(),
    repo: body.slice(repoIdx + TEMPLATE_REPO_MARKER.length, zoneIdx).trim(),
    zone: body.slice(zoneIdx + TEMPLATE_ZONE_MARKER.length).trim(),
  }
}

export function renderZoneSection(repoName: string, zone: ZoneIndexSection, zoneTemplate: string): string {
  return applyTemplateVars(zoneTemplate, {
    repo: repoName,
    zone: zone.zone,
    items: zone.items.join('\n'),
  })
}

export function renderRepoSection(
  repo: CollectedRepoIndexes,
  template: Pick<SessionStartTemplate, 'repo' | 'zone'>,
): string {
  const renderedZones = repo.zones.map(z => renderZoneSection(repo.repoName, z, template.zone))
  return applyTemplateVars(template.repo, {
    repo: repo.repoName,
    scope: repo.scope,
    repo_path: repo.repoDisplayPath,
    entry: repo.entry,
    zones: renderedZones.join('\n\n'),
  })
}

export function renderSessionStartContext(
  collected: CollectedIndexes,
  template: SessionStartTemplate = loadSessionStartTemplate(),
): string {
  if (collected.repos.length === 0) {
    return ''
  }
  const renderedRepos = collected.repos.map(repo => renderRepoSection(repo, template))
  return applyTemplateVars(template.outer, {
    hostname: collected.hostname,
    config_path: collected.configDisplayPath,
    repos: renderedRepos.join('\n\n'),
  })
}
