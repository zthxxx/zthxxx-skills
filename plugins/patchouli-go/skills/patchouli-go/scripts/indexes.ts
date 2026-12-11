#!/usr/bin/env bun
/**
 * patchouli-go 适用索引查询脚本
 *
 * 需求：根据当前设备的 hostname、操作系统与仓库 patchouli-go.yaml 的 host_tags，
 *   自动计算当前机器需要读取的 INDEX.md 范围 (顶层 → hosts/<tag>/ → hosts/<hostname>/)，
 *   让 Agent 在任意项目目录下运行一条命令即可知道读取范围或一次性读出全部索引，
 *   避免在全局入口或每个 INDEX.md 里手写重复的分层读取说明
 *
 * 用法：
 *   bun <skill-dir>/scripts/indexes.ts [--cat] [--json] [--zone rules|lessons] [--repo <dir>] [--hostname <h>]
 */

import type { IndexZone } from './lib'
import fs from 'node:fs'
import path from 'node:path'
import { $ } from 'bun'
import { defaultDeviceContext, resolveApplicableIndexes } from './lib'

interface CliArgs {
  repoRoot?: string
  hostname?: string
  platform?: NodeJS.Platform
  zone?: IndexZone
  cat: boolean
  json: boolean
  help: boolean
}

function parseArgs(argv: readonly string[]): CliArgs {
  const args: CliArgs = { cat: false, json: false, help: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!
    if (a === '--cat') {
      args.cat = true
    }
    else if (a === '--json') {
      args.json = true
    }
    else if (a === '--repo' && argv[i + 1]) {
      args.repoRoot = path.resolve(argv[++i]!)
    }
    else if (a === '--hostname' && argv[i + 1]) {
      args.hostname = argv[++i]!
    }
    else if (a === '--platform' && argv[i + 1]) {
      args.platform = argv[++i]! as NodeJS.Platform
    }
    else if (a === '--zone' && argv[i + 1]) {
      const z = argv[++i]!
      if (z === 'rules' || z === 'lessons') {
        args.zone = z
      }
    }
    else if (a === '-h' || a === '--help') {
      args.help = true
    }
  }
  return args
}

/** 优先从脚本自身的安装路径 (<repo>/.agents/skills/patchouli-go/scripts) 推导所属知识经验仓库根目录 */
export function inferInstalledRepoRoot(scriptDir: string): string | null {
  const normalized = path.resolve(scriptDir)
  const parts = normalized.split(path.sep)
  const skillsIdx = parts.lastIndexOf('skills')
  if (skillsIdx >= 2 && (parts[skillsIdx - 1] === '.agents' || parts[skillsIdx - 1] === '.claude')) {
    return parts.slice(0, skillsIdx - 1).join(path.sep) || path.sep
  }
  return null
}

if (import.meta.main) {
  const parsed = parseArgs(process.argv.slice(2))
  if (parsed.help) {
    console.log([
      'patchouli-go indexes: 解析当前设备适用的规则与经验 INDEX.md 读取范围',
      '',
      '用法:',
      '  bun indexes.ts [--cat] [--json] [--zone rules|lessons] [--repo <dir>] [--hostname <h>]',
      '',
      '选项:',
      '  --cat            直接按读取顺序输出全部适用 INDEX.md 的正文内容',
      '  --json           以 JSON 格式输出设备信息与索引路径列表',
      '  --zone <z>       仅输出 rules 或 lessons 分区 (默认同时输出两者)',
      '  --repo <dir>     指定知识经验仓库根目录 (默认从 skill 安装位置或当前 git 顶层推导)',
      '  --hostname <h>   覆盖本机 hostname -s',
      '  --platform <os>  覆盖本机 process.platform (darwin / linux / win32)',
    ].join('\n'))
    process.exit(0)
  }

  const repoRoot = parsed.repoRoot
    ?? inferInstalledRepoRoot(import.meta.dir)
    ?? (await $`git rev-parse --show-toplevel`.quiet().text()).trim()

  const baseDevice = defaultDeviceContext()
  const device = {
    ...baseDevice,
    hostname: parsed.hostname ?? baseDevice.hostname,
    platform: parsed.platform ?? baseDevice.platform,
  }

  const res = resolveApplicableIndexes({
    repoRoot,
    device,
    zones: parsed.zone ? [parsed.zone] : undefined,
  })

  if (parsed.json) {
    console.log(JSON.stringify(res, null, 2))
    process.exit(0)
  }

  const tagsDisplay = res.activeTags.length > 0 ? res.activeTags.join(', ') : '(none)'
  console.log(`repo: ${res.repoRoot}`)
  console.log(`host: ${res.hostname} (${res.platform}) | tags: ${tagsDisplay}`)

  if (res.indexes.length === 0) {
    console.log('(no INDEX.md found for current device)')
    process.exit(0)
  }

  if (!parsed.cat) {
    for (const zone of ['rules', 'lessons'] as const) {
      const list = res.indexes.filter(item => item.zone === zone)
      if (list.length === 0) {
        continue
      }
      console.log(`\n${zone}:`)
      for (const item of list) {
        const label = item.scope === 'top' ? 'top' : `${item.scope}:${item.scopeName}`
        console.log(`  - [${label}] ${item.absPath}`)
      }
    }
    process.exit(0)
  }

  for (const item of res.indexes) {
    const label = item.scope === 'top' ? 'top' : `${item.scope}:${item.scopeName}`
    console.log(`\n=== ${item.relPath} [${label}] (${item.absPath}) ===\n`)
    console.log(fs.readFileSync(item.absPath, 'utf8').trimEnd())
  }
}
