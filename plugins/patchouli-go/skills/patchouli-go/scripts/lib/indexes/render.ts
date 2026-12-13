/**
 * 阶段 3 (分层模板加载与 SKILL.md 单源聚合渲染)：
 * 加载三段式 Markdown 注入模板 (outer / repo / zone) 与精简 SKILL.md 正文，
 * 将已收集的 CollectedIndexes 聚合渲染为带 <patchouli-go-inject-index> 包裹的最终文本
 * 纯聚合渲染职责，不触碰任何知识经验仓库文件系统
 */

import type { CollectedIndexes, CollectedRepoIndexes, SessionStartTemplate, ZoneIndexSection } from '../types'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { rewriteIndexRelativeLinks } from '../markdown'
import { toDisplayPath } from '../paths'

const TEMPLATE_REPO_MARKER = '<!-- === REPO === -->'
const TEMPLATE_ZONE_MARKER = '<!-- === ZONE === -->'
const CRLF_RE = /\r\n/g

export interface SessionStartSkillContext {
  skillDirDisplay: string
  skillBody: string
}

export function defaultSkillDir(): string {
  return path.resolve(import.meta.dir, '..', '..', '..')
}

export function defaultSessionStartTemplatePath(): string {
  return path.join(defaultSkillDir(), 'references', 'session-start-context.template.md')
}

export function stripMarkdownFrontmatter(raw: string): string {
  const normalized = raw.replace(CRLF_RE, '\n')
  if (!normalized.startsWith('---\n')) {
    return normalized.trim()
  }
  const closeIdx = normalized.indexOf('\n---\n', 4)
  if (closeIdx === -1) {
    return normalized.trim()
  }
  return normalized.slice(closeIdx + 5).trim()
}

/** 从 SKILL.md 单源读取规范正文，剥离 frontmatter，并将 references/ 相对链接与 <skill-dir> 展开为本机直达路径 */
export function loadSkillBodyForInjection(options?: {
  skillDir?: string
  homeDir?: string
}): SessionStartSkillContext {
  const skillDir = path.resolve(options?.skillDir ?? defaultSkillDir())
  const homeDir = options?.homeDir ?? os.homedir()
  const skillMdPath = path.join(skillDir, 'SKILL.md')
  const raw = fs.readFileSync(skillMdPath, 'utf8')
  const bodyWithoutFrontmatter = stripMarkdownFrontmatter(raw)
  const skillDirDisplay = toDisplayPath(skillDir, homeDir)
  const rewrittenLinks = rewriteIndexRelativeLinks(bodyWithoutFrontmatter, skillMdPath, homeDir)
  const skillBody = rewrittenLinks.replaceAll('<skill-dir>', skillDirDisplay)
  return { skillDirDisplay, skillBody }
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
  skillContext: SessionStartSkillContext = loadSkillBodyForInjection(),
): string {
  if (collected.repos.length === 0) {
    return ''
  }
  const renderedRepos = collected.repos.map(repo => renderRepoSection(repo, template))
  return applyTemplateVars(template.outer, {
    skill_dir: skillContext.skillDirDisplay,
    skill_body: skillContext.skillBody,
    hostname: collected.hostname,
    config_path: collected.configDisplayPath,
    repos: renderedRepos.join('\n\n'),
  })
}
