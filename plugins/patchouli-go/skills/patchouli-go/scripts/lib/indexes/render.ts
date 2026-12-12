/**
 * 阶段 3 (模板加载与聚合渲染)：加载 Markdown 注入模板，将已收集的 IndexSection[] 聚合渲染为最终文本
 * 纯聚合渲染职责，不触碰任何知识经验仓库文件系统
 */

import type { CollectedIndexSections, IndexSection, SessionStartTemplate } from '../types'
import fs from 'node:fs'
import path from 'node:path'

const TEMPLATE_SECTION_MARKER = '<!-- === SECTION === -->'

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
  const markerIdx = body.indexOf(TEMPLATE_SECTION_MARKER)
  if (markerIdx === -1) {
    throw new Error(`SessionStart 注入模板缺少分段标记 "${TEMPLATE_SECTION_MARKER}": ${templatePath}`)
  }
  return {
    outer: body.slice(0, markerIdx).trim(),
    section: body.slice(markerIdx + TEMPLATE_SECTION_MARKER.length).trim(),
  }
}

export function renderIndexSection(section: IndexSection, sectionTemplate: string): string {
  return applyTemplateVars(sectionTemplate, {
    repo: section.repoName,
    zone: section.zone,
    items: section.items.join('\n'),
  })
}

export function renderSessionStartContext(
  collected: CollectedIndexSections,
  template: SessionStartTemplate = loadSessionStartTemplate(),
): string {
  if (collected.sections.length === 0) {
    return ''
  }
  const renderedSections = collected.sections.map(sec => renderIndexSection(sec, template.section))
  return applyTemplateVars(template.outer, {
    hostname: collected.hostname,
    sections: renderedSections.join('\n\n'),
  })
}
