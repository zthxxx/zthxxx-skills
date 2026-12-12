/**
 * Git 仓库快照加载器 (staged 暂存区合成视图 / all 全量工作区视图)
 */

import type { LintMode, RepoSnapshot } from '../types'
import fs from 'node:fs'
import path from 'node:path'
import { $ } from 'bun'
import { isIgnoredPath, toPosixPath } from '../paths'

function walkDirectory(rootDir: string, currentDir: string, out: Map<string, string>): void {
  if (!fs.existsSync(currentDir)) {
    return
  }
  for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
    const fullPath = path.join(currentDir, entry.name)
    const relPath = toPosixPath(path.relative(rootDir, fullPath))
    if (isIgnoredPath(relPath)) {
      continue
    }
    if (entry.isDirectory()) {
      walkDirectory(rootDir, fullPath, out)
    }
    else if (entry.isFile()) {
      try {
        out.set(relPath, fs.readFileSync(fullPath, 'utf8'))
      }
      catch {
        // 跳过不可按 utf8 读取的二进制文件
      }
    }
  }
}

export async function loadRepoSnapshot(repoRoot: string, mode: LintMode): Promise<RepoSnapshot> {
  const files = new Map<string, string>()
  const targets = new Set<string>()
  const deleted = new Set<string>()

  if (mode === 'all' || mode === 'post-rewrite') {
    walkDirectory(repoRoot, repoRoot, files)
    for (const file of files.keys()) {
      targets.add(file)
    }
    return { files, targets, deleted }
  }

  // staged 模式：仅以暂存区快照 (index) 为准，隔离同机其他 Agent 的未暂存局部修改
  const trackedRaw = (await $`git ls-files -z`.cwd(repoRoot).quiet().text()).split('\0').filter(Boolean)
  const diffRaw = (await $`git diff --cached --name-status -z`.cwd(repoRoot).quiet().text()).split('\0')

  const stagedModified = new Set<string>()
  for (let i = 0; i < diffRaw.length; i++) {
    const status = diffRaw[i]
    if (!status) {
      continue
    }
    if (status.startsWith('R') || status.startsWith('C')) {
      const oldPath = diffRaw[++i]
      const newPath = diffRaw[++i]
      if (status.startsWith('R') && oldPath) {
        deleted.add(toPosixPath(oldPath))
      }
      if (newPath) {
        stagedModified.add(toPosixPath(newPath))
      }
    }
    else {
      const filePath = diffRaw[++i]
      if (!filePath) {
        continue
      }
      const posix = toPosixPath(filePath)
      if (status === 'D') {
        deleted.add(posix)
      }
      else {
        stagedModified.add(posix)
      }
    }
  }

  const indexFiles = new Set<string>([...trackedRaw.map(toPosixPath), ...stagedModified])
  for (const del of deleted) {
    indexFiles.delete(del)
  }

  for (const relPath of indexFiles) {
    if (isIgnoredPath(relPath)) {
      continue
    }
    try {
      const content = await $`git show :${relPath}`.cwd(repoRoot).quiet().text()
      files.set(relPath, content)
    }
    catch {
      // 文件不在 index 或为二进制/子模块时跳过
    }
  }

  for (const relPath of stagedModified) {
    if (!isIgnoredPath(relPath) && files.has(relPath)) {
      targets.add(relPath)
    }
  }

  return { files, targets, deleted }
}
