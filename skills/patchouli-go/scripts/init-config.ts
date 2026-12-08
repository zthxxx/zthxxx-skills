#!/usr/bin/env bun
/**
 * patchouli-go 配置文件初始化脚本
 *
 * 需求：从 references/patchouli-go.template.yaml 在知识经验仓库根目录生成 patchouli-go.yaml，
 *   自动写入顶部 $schema 路径、仓库名称 (默认取仓库目录名) 与启用分区，避免手工拼错字段或提交空配置
 *
 * 用法：
 *   bun <skill-dir>/scripts/init-config.ts [--repo <dir>] [--name <repo-name>] [--zones rules,lessons,board,hosts] [--force]
 */

import type { ZoneName } from './lib'
import fs from 'node:fs'
import path from 'node:path'
import { $ } from 'bun'
import { CONFIG_FILENAME, toPosixPath, VALID_ZONES } from './lib'

const SCHEMA_LINE_RE = /^# yaml-language-server: \$schema=.+$/m
const NAME_LINE_RE = /^name:.*$/m
const ZONES_BLOCK_RE = /^zones:\n(?:[ \t]+- .+\n)+/m

export interface InitConfigOptions {
  repoRoot: string
  name?: string
  zones?: ZoneName[]
  templatePath?: string
  schemaPath?: string
  force?: boolean
}

export function initConfigFile(options: InitConfigOptions): { targetPath: string, schemaRef: string, name: string } {
  const skillRoot = path.resolve(import.meta.dir, '..')
  const templatePath = options.templatePath ?? path.join(skillRoot, 'references', 'patchouli-go.template.yaml')
  const schemaPath = options.schemaPath ?? path.join(skillRoot, 'references', 'patchouli-go.schema.json')
  const targetPath = path.join(options.repoRoot, CONFIG_FILENAME)

  if (fs.existsSync(targetPath) && !options.force) {
    throw new Error(`${CONFIG_FILENAME} 已存在 (${targetPath})；如需覆盖请传 --force`)
  }

  const repoName = (options.name?.trim() || path.basename(options.repoRoot)).trim()
  const relSchema = toPosixPath(path.relative(options.repoRoot, schemaPath))
  const schemaRef = relSchema.startsWith('..')
    ? 'https://raw.githubusercontent.com/zthxxx/zthxxx-skills/main/skills/patchouli-go/references/patchouli-go.schema.json'
    : `./${relSchema}`

  const template = fs.readFileSync(templatePath, 'utf8')
  let content = template
    .replace(SCHEMA_LINE_RE, `# yaml-language-server: $schema=${schemaRef}`)
    .replace(NAME_LINE_RE, `name: ${repoName}`)

  if (options.zones && options.zones.length > 0) {
    const zonesYaml = `zones:\n${options.zones.map(z => `  - ${z}`).join('\n')}\n`
    content = content.replace(ZONES_BLOCK_RE, zonesYaml)
  }

  fs.writeFileSync(targetPath, content, 'utf8')
  return { targetPath, schemaRef, name: repoName }
}

if (import.meta.main) {
  const argv = process.argv.slice(2)
  let repoRootArg: string | undefined
  let nameArg: string | undefined
  let zonesArg: ZoneName[] | undefined
  let force = false

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!
    if (arg === '--force') {
      force = true
    }
    else if (arg === '--repo' && argv[i + 1]) {
      repoRootArg = path.resolve(argv[++i]!)
    }
    else if (arg === '--name' && argv[i + 1]) {
      nameArg = argv[++i]!
    }
    else if (arg === '--zones' && argv[i + 1]) {
      zonesArg = argv[++i]!
        .split(',')
        .map(s => s.trim())
        .filter((z): z is ZoneName => (VALID_ZONES as readonly string[]).includes(z))
    }
    else if (arg === '-h' || arg === '--help') {
      console.log('用法: bun init-config.ts [--repo <dir>] [--name <repo-name>] [--zones rules,lessons,board,hosts] [--force]')
      process.exit(0)
    }
  }

  const repoRoot = repoRootArg ?? (await $`git rev-parse --show-toplevel`.quiet().text()).trim()
  const { targetPath, schemaRef, name } = initConfigFile({ repoRoot, name: nameArg, zones: zonesArg, force })
  console.log(`Created ${targetPath} (name=${name}, $schema=${schemaRef})`)
}
