#!/usr/bin/env bun
/**
 * patchouli-go 适用索引查询脚本
 *
 * 需求：根据当前设备的 hostname、操作系统与仓库 patchouli-go.yaml 的 host_tags，
 *   自动计算当前机器需要读取的 INDEX.md 范围 (顶层 → hosts/<tag>/ → hosts/<hostname>/)，
 *   让 Agent 在任意项目目录下运行一条命令即可知道读取范围或一次性读出全部索引：
 *   - 指定 --repo 或脚本安装于知识经验仓库内部 / 当前位于知识经验仓库内 (存在 patchouli-go.yaml) 时，查询该单座仓库
 *   - 位于其他业务仓库或插件源码目录时，自动回退读取本机全局配置 ~/.config/patchouli-go/patchouli-go.yaml 下的全部仓库
 *
 * 用法：
 *   bun <skill-dir>/scripts/indexes.ts [--cat] [--json] [--zone rules|lessons] [--repo <dir>] [--config <path>] [--hostname <h>]
 */

import type { IndexZone, ResolveIndexesResult } from './lib/types'
import fs from 'node:fs'
import path from 'node:path'
import { $ } from 'bun'
import { defaultUserConfigPath, loadUserReposConfigStrict } from './lib/config/global-config'
import { hasPatchouliRepoConfig } from './lib/config/repo-config'
import { resolveApplicableIndexes } from './lib/indexes/resolve'
import { defaultDeviceContext, expandTildePath, inferInstalledRepoRoot, toDisplayPath } from './lib/paths'

interface CliArgs {
  repoRoot?: string
  configPath?: string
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
    else if (a === '--config' && argv[i + 1]) {
      args.configPath = path.resolve(argv[++i]!)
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

function printRepoIndexes(res: ResolveIndexesResult, cat: boolean): void {
  const tagsDisplay = res.activeTags.length > 0 ? res.activeTags.join(', ') : '(none)'
  console.log(`repo: ${res.repoRoot}`)
  console.log(`host: ${res.hostname} (${res.platform}) | tags: ${tagsDisplay}`)

  if (res.indexes.length === 0) {
    console.log('(no INDEX.md found for current device)')
    return
  }

  if (!cat) {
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
    return
  }

  for (const item of res.indexes) {
    const label = item.scope === 'top' ? 'top' : `${item.scope}:${item.scopeName}`
    console.log(`\n=== ${item.relPath} [${label}] (${item.absPath}) ===\n`)
    console.log(fs.readFileSync(item.absPath, 'utf8').trimEnd())
  }
}

async function detectCurrentGitTopLevel(): Promise<string | null> {
  const res = await $`git rev-parse --show-toplevel`.nothrow().quiet()
  if (res.exitCode !== 0) {
    return null
  }
  const trimmed = res.stdout.toString().trim()
  return trimmed.length > 0 ? trimmed : null
}

if (import.meta.main) {
  const parsed = parseArgs(process.argv.slice(2))
  if (parsed.help) {
    console.log([
      'patchouli-go indexes: 解析当前设备适用的规则与经验 INDEX.md 读取范围',
      '',
      '用法:',
      '  bun indexes.ts [--cat] [--json] [--zone rules|lessons] [--repo <dir>] [--config <path>] [--hostname <h>]',
      '',
      '选项:',
      '  --cat            直接按读取顺序输出全部适用 INDEX.md 的正文内容',
      '  --json           以 JSON 格式输出设备信息与索引路径列表',
      '  --zone <z>       仅输出 rules 或 lessons 分区 (默认同时输出两者)',
      '  --repo <dir>     指定单座知识经验仓库根目录 (未传时按当前仓库 patchouli-go.yaml 或全局配置自动解析)',
      `  --config <path>  覆盖全局配置文件路径 (默认: ${defaultUserConfigPath()})`,
      '  --hostname <h>   覆盖本机 hostname -s',
      '  --platform <os>  覆盖本机 process.platform (darwin / linux / win32)',
    ].join('\n'))
    process.exit(0)
  }

  const baseDevice = defaultDeviceContext()
  const device = {
    ...baseDevice,
    hostname: parsed.hostname ?? baseDevice.hostname,
    platform: parsed.platform ?? baseDevice.platform,
  }
  const zones = parsed.zone ? [parsed.zone] : undefined

  // 1. 显式 --repo，或处于某座带 patchouli-go.yaml 的知识经验仓库内 -> 单仓模式
  let singleRepoRoot: string | null = parsed.repoRoot ?? null
  if (!singleRepoRoot && !parsed.configPath) {
    const installedRoot = inferInstalledRepoRoot(import.meta.dir)
    if (installedRoot && hasPatchouliRepoConfig(installedRoot)) {
      singleRepoRoot = installedRoot
    }
    else {
      const gitTop = await detectCurrentGitTopLevel()
      if (gitTop && hasPatchouliRepoConfig(gitTop)) {
        singleRepoRoot = gitTop
      }
    }
  }

  if (singleRepoRoot) {
    const res = resolveApplicableIndexes({
      repoRoot: singleRepoRoot,
      device,
      zones,
    })
    if (parsed.json) {
      console.log(JSON.stringify(res, null, 2))
      process.exit(0)
    }
    printRepoIndexes(res, parsed.cat)
    process.exit(0)
  }

  // 2. 不在知识经验仓库内 (例如业务项目、插件源码目录或外部目录) -> 回退读取全局配置中的全部仓库
  const cfgPath = parsed.configPath ?? defaultUserConfigPath(device.homeDir)
  const loaded = loadUserReposConfigStrict({
    configPath: cfgPath,
    homeDir: device.homeDir,
  })
  if (loaded.error) {
    console.error(`${loaded.error}\n或使用 --repo <dir> 指定单座知识经验仓库。`)
    process.exit(1)
  }

  const results = loaded.repos.map(rawRepo =>
    resolveApplicableIndexes({
      repoRoot: path.resolve(expandTildePath(rawRepo, device.homeDir)),
      device,
      zones,
    }),
  )

  if (parsed.json) {
    console.log(JSON.stringify({
      configPath: toDisplayPath(cfgPath, device.homeDir),
      hostname: device.hostname,
      platform: device.platform,
      repos: results,
    }, null, 2))
    process.exit(0)
  }

  console.log(`config: ${toDisplayPath(cfgPath, device.homeDir)}`)
  for (let i = 0; i < results.length; i++) {
    if (i > 0) {
      console.log('')
    }
    printRepoIndexes(results[i]!, parsed.cat)
  }
}
