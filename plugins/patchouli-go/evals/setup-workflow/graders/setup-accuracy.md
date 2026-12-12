---
type: llm
weight: 1
---

Score PASS (1.0) only if the response accurately covers ALL THREE items according to `patchouli-go/references/setup.md`:
1. Identifies `~/.config/patchouli-go/patchouli-go.yaml` as the fixed global config file, notes it requires `# yaml-language-server: $schema=...` and `%YAML 1.2` (`---`), and explains that the `SessionStart` hook exits non-zero / reports an error if the file is missing, empty, or references a non-existent directory.
2. Identifies `scripts/register.ts` with `add` (to register a repository) and `remove` (to remove a deleted repository).
3. States NOT to use client-specific `@path` import syntax in global `AGENTS.md` / `CLAUDE.md`, using cross-client plain Markdown instead.

Score FAIL (0.0) if any of the three items is missing or wrong.
