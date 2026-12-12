#!/usr/bin/env bun
/**
 * patchouli-go commit message trailer 注入脚本 (prepare-commit-msg hook 调用)
 *
 * 需求：多台设备、多个 Agent 共用同一 git 身份提交时，自动在提交说明末尾追加
 *   Host 与 Agent-Session trailer，方便回溯来源；用户手动提交时仅追加 Host
 *
 * 用法：bun scripts/commit-msg.ts <commit-msg-file> [source]
 */

import fs from 'node:fs'
import { appendCommitTrailers } from './lib/git/trailers'
import { getShortHostname } from './lib/paths'

const [msgFile, source] = process.argv.slice(2)
if (!msgFile) {
  console.error('用法: bun commit-msg.ts <commit-msg-file> [source]')
  process.exit(1)
}

// squash / merge / commit amend 等场景仍保持幂等，不重复追加
if (source === 'squash') {
  process.exit(0)
}

const original = fs.readFileSync(msgFile, 'utf8')
const updated = appendCommitTrailers(original, {
  hostname: getShortHostname(),
  env: process.env,
})

if (updated !== original) {
  fs.writeFileSync(msgFile, updated, 'utf8')
}
