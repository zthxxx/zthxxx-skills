#!/usr/bin/env bun
/**
 * patchouli-go 质量守卫 CLI
 *
 * 需求：在提交前、合并前或手动全量检查时，校验知识经验仓库的配置文件完整性、引用完整、
 *   已启用分区索引可达、无绝对路径与环境路径存在性 (~/ 按顶层 / hosts/<tag> / hosts/<hostname> 作用域)
 *
 * 用法：
 *   bun scripts/lint.ts [--staged | --all | --post-rewrite] [--repo <dir>] [--hostname <name>]
 */

import type { LintMode } from './lib/types'
import path from 'node:path'
import { $ } from 'bun'
import { lintRepository } from './lib/lint/engine'
import { defaultDeviceContext } from './lib/paths'

interface CliArgs {
  mode: LintMode
  repoRoot?: string
  hostname?: string
  help: boolean
}

function parseArgs(argv: readonly string[]): CliArgs {
  const args: CliArgs = { mode: 'staged', help: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!
    if (a === '--all') {
      args.mode = 'all'
    }
    else if (a === '--staged') {
      args.mode = 'staged'
    }
    else if (a === '--post-rewrite') {
      args.mode = 'post-rewrite'
    }
    else if (a === '--repo' && argv[i + 1]) {
      args.repoRoot = path.resolve(argv[++i]!)
    }
    else if (a === '--hostname' && argv[i + 1]) {
      args.hostname = argv[++i]!
    }
    else if (a === '-h' || a === '--help') {
      args.help = true
    }
  }
  return args
}

const parsed = parseArgs(process.argv.slice(2))
if (parsed.help) {
  console.log([
    'patchouli-go lint: 知识经验仓库质量守卫',
    '',
    '用法:',
    '  bun lint.ts [--staged | --all | --post-rewrite] [--repo <dir>] [--hostname <name>]',
    '',
    '选项:',
    '  --staged        仅检查暂存区改动文件 (默认，用于 pre-commit / pre-merge-commit)',
    '  --all           全量检查仓库内所有文件',
    '  --post-rewrite  rebase 后全量检查并报告 (提示修复，不阻断已完成操作)',
    '  --repo <dir>    指定知识经验仓库根目录 (默认取当前 git 顶层目录)',
    '  --hostname <h>  覆盖检测到的本机 hostname -s',
  ].join('\n'))
  process.exit(0)
}

const repoRoot = parsed.repoRoot ?? (await $`git rev-parse --show-toplevel`.quiet().text()).trim()
const baseDevice = defaultDeviceContext()
const device = parsed.hostname ? { ...baseDevice, hostname: parsed.hostname } : baseDevice

const result = await lintRepository({
  repoRoot,
  mode: parsed.mode,
  device,
})

if (result.issues.length === 0) {
  const tagNote = result.activeTags.length > 0 ? ` [tags: ${result.activeTags.join(', ')}]` : ''
  console.log(`patchouli-go lint passed (${result.checkedFiles} files checked, mode=${parsed.mode}${tagNote})`)
  process.exit(0)
}

console.error(`patchouli-go lint failed: ${result.issues.length} error(s) found (mode=${parsed.mode})`)
console.error('')
for (const issue of result.issues) {
  console.error(`  ${issue.file}:${issue.line}  [${issue.rule}]  ${issue.message}`)
  console.error(`    fix: ${issue.fix}`)
}
console.error('')

if (parsed.mode === 'post-rewrite') {
  console.error('提示: rebase 后发现跨设备合并产生的问题，请立即修复并提交')
  process.exit(0)
}
process.exit(1)
