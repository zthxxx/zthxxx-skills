#!/usr/bin/env bun
/**
 * patchouli-go 用户级知识经验仓库注册脚本
 *
 * 需求：维护本机 ~/.config/patchouli-go/patchouli-go.yaml 中的知识经验仓库列表，
 *   让插件自带的静态 SessionStart Hook 无需耦合任何私有仓库路径即可自动发现并注入本机全部索引
 *
 * 用法：
 *   bun <skill-dir>/scripts/register.ts list [--config <path>]
 *   bun <skill-dir>/scripts/register.ts add <repo1> [<repo2> ...] [--config <path>]
 *   bun <skill-dir>/scripts/register.ts remove <repo1> [<repo2> ...] [--config <path>]
 */

import os from 'node:os'
import path from 'node:path'
import {
  defaultUserConfigPath,
  loadUserReposConfig,
  saveUserReposConfig,
} from './lib'

type Action = 'list' | 'add' | 'remove' | 'help'

interface CliArgs {
  action: Action
  targets: string[]
  configPath: string
}

function parseArgs(argv: readonly string[]): CliArgs {
  let action: Action = 'help'
  const targets: string[] = []
  let configPath = defaultUserConfigPath()

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!
    if (a === '--config' && argv[i + 1]) {
      configPath = path.resolve(argv[++i]!)
    }
    else if (a === '-h' || a === '--help') {
      action = 'help'
    }
    else if (action === 'help' && (a === 'list' || a === 'add' || a === 'remove')) {
      action = a
    }
    else {
      targets.push(a)
    }
  }

  return { action, targets, configPath }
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

if (import.meta.main) {
  const parsed = parseArgs(process.argv.slice(2))
  if (parsed.action === 'help' || (parsed.action !== 'list' && parsed.targets.length === 0)) {
    console.log([
      'patchouli-go register: 管理本机插件 SessionStart Hook 自动注入的知识经验仓库列表',
      '',
      '用法:',
      '  bun register.ts list [--config <path>]',
      '  bun register.ts add <repo1> [<repo2> ...] [--config <path>]',
      '  bun register.ts remove <repo1> [<repo2> ...] [--config <path>]',
      '',
      `默认配置路径: ${defaultUserConfigPath()}`,
    ].join('\n'))
    process.exit(parsed.action === 'help' ? 0 : 1)
  }

  const homeDir = os.homedir()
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
