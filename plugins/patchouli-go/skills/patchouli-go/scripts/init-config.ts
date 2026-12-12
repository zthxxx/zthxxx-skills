#!/usr/bin/env bun
/**
 * patchouli-go 配置文件初始化脚本
 *
 * 需求：当知识经验仓库需要声明 host_tags 时，
 *   从 references/patchouli-go.template.yaml 在仓库根目录生成 patchouli-go.yaml，
 *   自动写入顶部 $schema 路径，随后按实际设备分组调整内容
 *
 * 用法：
 *   bun <skill-dir>/scripts/init-config.ts [--repo <dir>] [--force]
 */

import fs from 'node:fs'
import path from 'node:path'
import { $ } from 'bun'
import { CONFIG_FILENAME } from './lib/config/repo-config'
import { toPosixPath } from './lib/paths'

const SCHEMA_LINE_RE = /^# yaml-language-server: \$schema=.+$/m

export interface InitConfigOptions {
  repoRoot: string
  templatePath?: string
  schemaPath?: string
  force?: boolean
}

export function initConfigFile(options: InitConfigOptions): { targetPath: string, schemaRef: string } {
  const skillRoot = path.resolve(import.meta.dir, '..')
  const templatePath = options.templatePath ?? path.join(skillRoot, 'references', 'patchouli-go.template.yaml')
  const schemaPath = options.schemaPath ?? path.join(skillRoot, 'references', 'patchouli-go.schema.json')
  const targetPath = path.join(options.repoRoot, CONFIG_FILENAME)

  if (fs.existsSync(targetPath) && !options.force) {
    throw new Error(`${CONFIG_FILENAME} 已存在 (${targetPath})；如需覆盖请传 --force`)
  }

  const relSchema = toPosixPath(path.relative(options.repoRoot, schemaPath))
  const schemaRef = relSchema.startsWith('..')
    ? 'https://raw.githubusercontent.com/zthxxx/zthxxx-skills/main/plugins/patchouli-go/skills/patchouli-go/references/patchouli-go.schema.json'
    : `./${relSchema}`

  const template = fs.readFileSync(templatePath, 'utf8')
  const content = template.replace(SCHEMA_LINE_RE, `# yaml-language-server: $schema=${schemaRef}`)
  fs.writeFileSync(targetPath, content, 'utf8')
  return { targetPath, schemaRef }
}

if (import.meta.main) {
  const argv = process.argv.slice(2)
  let repoRootArg: string | undefined
  let force = false

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!
    if (arg === '--force') {
      force = true
    }
    else if (arg === '--repo' && argv[i + 1]) {
      repoRootArg = path.resolve(argv[++i]!)
    }
    else if (arg === '-h' || arg === '--help') {
      console.log('用法: bun init-config.ts [--repo <dir>] [--force]')
      process.exit(0)
    }
  }

  const repoRoot = repoRootArg ?? (await $`git rev-parse --show-toplevel`.quiet().text()).trim()
  const { targetPath, schemaRef } = initConfigFile({ repoRoot, force })
  console.log(`Created ${targetPath} ($schema=${schemaRef})`)
}
