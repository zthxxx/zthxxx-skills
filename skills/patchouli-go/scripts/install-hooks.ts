#!/usr/bin/env bun
/**
 * patchouli-go git hooks 安装入口
 *
 * 需求：将当前知识经验仓库的 git core.hooksPath 指向本 skill 随附的 scripts/hooks/ 目录，
 *   确保提交前、合并前、写提交信息与 rebase 后自动触发 lint 与 trailer 注入
 *
 * 用法：在知识经验仓库根目录运行 bun <skill-dir>/scripts/install-hooks.ts
 */

import fs from 'node:fs'
import path from 'node:path'
import { $ } from 'bun'

const scriptDir = import.meta.dir
const hooksDir = path.join(scriptDir, 'hooks')
const repoRoot = (await $`git rev-parse --show-toplevel`.quiet().text()).trim()

// 若 hooks 位于仓库内部 (如 .agents/skills/patchouli-go/scripts/hooks)，优先写相对路径以兼容 worktree
const relHooks = path.relative(repoRoot, hooksDir)
const hookConfigValue = relHooks.startsWith('..') ? hooksDir : relHooks.split(path.sep).join('/')

// 确保 hook 脚本均具备可执行权限
for (const name of fs.readdirSync(hooksDir)) {
  const full = path.join(hooksDir, name)
  if (fs.statSync(full).isFile()) {
    fs.chmodSync(full, 0o755)
  }
}

await $`git config core.hooksPath ${hookConfigValue}`.cwd(repoRoot).quiet()
console.log(`Configured core.hooksPath = ${hookConfigValue} (repo: ${repoRoot})`)
