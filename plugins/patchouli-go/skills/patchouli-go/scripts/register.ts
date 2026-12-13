#!/usr/bin/env bun
/**
 * patchouli-go 全局配置维护脚本 (~/.config/patchouli-go/patchouli-go.yaml)
 *
 * 需求：创建与维护本机全局配置 ~/.config/patchouli-go/patchouli-go.yaml，
 *   自动写入 $schema 关联、patchouli-go 说明与 GitHub 链接、%YAML 1.2 标记；
 *   供 setup 初始化仓库时注册接入、删除仓库时剔除条目，让插件 SessionStart Hook 按该配置自动注入索引
 *
 * 用法：
 *   bun <skill-dir>/scripts/register.ts init [--force] [--config <path>]
 *   bun <skill-dir>/scripts/register.ts add <repo1> [<repo2> ...] [--config <path>]
 *   bun <skill-dir>/scripts/register.ts remove <repo1> [<repo2> ...] [--config <path>]
 *   bun <skill-dir>/scripts/register.ts list [--config <path>]
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  defaultUserConfigPath,
  loadUserReposConfig,
  saveUserReposConfig,
  syncGlobalSkillLink,
} from './lib/config/global-config'
import { defaultSkillDir } from './lib/indexes/render'

type Action = 'init' | 'list' | 'add' | 'remove' | 'help'

interface CliArgs {
  action: Action
  targets: string[]
  configPath: string
  force: boolean
}

function parseArgs(argv: readonly string[]): CliArgs {
  let action: Action = 'help'
  const targets: string[] = []
  let configPath = defaultUserConfigPath()
  let force = false

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!
    if (a === '--config' && argv[i + 1]) {
      configPath = path.resolve(argv[++i]!)
    }
    else if (a === '--force') {
      force = true
    }
    else if (a === '-h' || a === '--help') {
      action = 'help'
    }
    else if (action === 'help' && (a === 'init' || a === 'list' || a === 'add' || a === 'remove')) {
      action = a
    }
    else {
      targets.push(a)
    }
  }

  return { action, targets, configPath, force }
}

function normalizeForCompare(raw: string, homeDir: string): string {
  if (raw === '~') {
    return path.resolve(homeDir)
  }
  if (raw.startsWith('~/')) {
    return path.resolve(path.join(homeDir, raw.slice(2)))
  }
  return path.resolve(raw)
}

export function initGlobalConfigFromTemplate(options: {
  configPath?: string
  templatePath?: string
  force?: boolean
}): { configPath: string } {
  const skillRoot = path.resolve(import.meta.dir, '..')
  const templatePath = options.templatePath ?? path.join(skillRoot, 'references', 'global-config.template.yaml')
  const configPath = options.configPath ?? defaultUserConfigPath()

  if (fs.existsSync(configPath) && !options.force) {
    throw new Error(`全局配置已存在 (${configPath})；如需从模板覆盖请传 --force，追加仓库请使用 add`)
  }

  fs.mkdirSync(path.dirname(configPath), { recursive: true })
  fs.copyFileSync(templatePath, configPath)
  return { configPath }
}

if (import.meta.main) {
  const parsed = parseArgs(process.argv.slice(2))
  if (
    parsed.action === 'help'
    || ((parsed.action === 'add' || parsed.action === 'remove') && parsed.targets.length === 0)
  ) {
    console.log([
      'patchouli-go register: 创建与维护本机全局配置 ~/.config/patchouli-go/patchouli-go.yaml',
      '',
      '用法:',
      '  bun register.ts init [--force] [--config <path>]             从默认模板新建全局配置文件',
      '  bun register.ts add <repo1> [<repo2> ...] [--config <path>]  注册知识经验仓库 (自动创建/补齐头信息)',
      '  bun register.ts remove <repo1> [<repo2> ...] [--config <path>] 从全局配置剔除已删除或不再使用的仓库',
      '  bun register.ts list [--config <path>]                       查看当前已注册的仓库列表',
      '',
      `默认配置路径: ${defaultUserConfigPath()}`,
    ].join('\n'))
    process.exit(parsed.action === 'help' ? 0 : 1)
  }

  const homeDir = os.homedir()
  syncGlobalSkillLink({
    skillDir: defaultSkillDir(),
    configPath: parsed.configPath,
    homeDir,
  })

  if (parsed.action === 'init') {
    const { configPath } = initGlobalConfigFromTemplate({
      configPath: parsed.configPath,
      force: parsed.force,
    })
    console.log(`initialized: ${configPath}`)
    process.exit(0)
  }

  const current = loadUserReposConfig(parsed.configPath)

  if (parsed.action === 'list') {
    console.log(`config: ${parsed.configPath}`)
    if (current.length === 0) {
      console.log('(no repositories registered)')
    }
    else {
      for (const r of current) {
        console.log(`  - ${r}`)
      }
    }
    process.exit(0)
  }

  if (parsed.action === 'add') {
    const updated = saveUserReposConfig([...current, ...parsed.targets], parsed.configPath, homeDir)
    console.log(`updated: ${parsed.configPath} (${updated.length} repos)`)
    for (const r of updated) {
      console.log(`  - ${r}`)
    }
    process.exit(0)
  }

  const removeSet = new Set(parsed.targets.map(t => normalizeForCompare(t, homeDir)))
  const kept = current.filter(r => !removeSet.has(normalizeForCompare(r, homeDir)))
  const updated = saveUserReposConfig(kept, parsed.configPath, homeDir)
  console.log(`updated: ${parsed.configPath} (${updated.length} repos)`)
  for (const r of updated) {
    console.log(`  - ${r}`)
  }
}
