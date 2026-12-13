#!/usr/bin/env bun
/**
 * patchouli-go git hooks 安装入口
 *
 * 需求：将当前知识经验仓库的 git core.hooksPath 指向全局插件维护的稳定入口
 *   (~/.config/patchouli-go/skill/scripts/hooks)，确保插件升级版本后 hooks 自动跟随更新，
 *   不再要求把 patchouli-go 拷贝到每个知识经验仓库内部
 *
 * 用法：在知识经验仓库根目录运行 bun ~/.config/patchouli-go/skill/scripts/install-hooks.ts
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { $ } from 'bun'
import {
  defaultUserConfigPath,
  isRunningFromPluginSourceRepo,
  syncGlobalSkillLink,
} from './lib/config/global-config'
import { toDisplayPath } from './lib/paths'

const scriptDir = import.meta.dir
const skillDir = path.resolve(scriptDir, '..')
const hooksDir = path.join(scriptDir, 'hooks')
const repoRoot = (await $`git rev-parse --show-toplevel`.quiet().text()).trim()

// 确保 hook 脚本均具备可执行权限
for (const name of fs.readdirSync(hooksDir)) {
  const full = path.join(hooksDir, name)
  if (fs.statSync(full).isFile()) {
    fs.chmodSync(full, 0o755)
  }
}

const relHooks = path.relative(repoRoot, hooksDir)
let hookConfigValue: string

if (!relHooks.startsWith('..')) {
  // 兼容仓库内自包含副本场景：写相对路径以兼容 worktree
  hookConfigValue = relHooks.split(path.sep).join('/')
}
else if (isRunningFromPluginSourceRepo(skillDir)) {
  // 从插件源码仓直接运行 (如测试套件)：隔离不改动本机 ~/.config/patchouli-go/skill
  hookConfigValue = hooksDir
}
else {
  // 从已安装插件全局运行：同步稳定软链接并指向 ~/.config/patchouli-go/skill/scripts/hooks
  const homeDir = os.homedir()
  const configPath = defaultUserConfigPath(homeDir)
  const synced = syncGlobalSkillLink({ skillDir, configPath, homeDir })
  const linkedHooks = path.join(synced.linkPath, 'scripts', 'hooks')
  hookConfigValue = fs.existsSync(linkedHooks)
    ? toDisplayPath(linkedHooks, homeDir)
    : hooksDir
}

await $`git config core.hooksPath ${hookConfigValue}`.cwd(repoRoot).quiet()
console.log(`Configured core.hooksPath = ${hookConfigValue} (repo: ${repoRoot})`)
