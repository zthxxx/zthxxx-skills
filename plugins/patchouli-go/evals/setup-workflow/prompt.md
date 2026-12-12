---
max_turns: 6
allowed_tools: [Read, Glob, Grep, Skill]
---

I am setting up a brand new `patchouli-go` knowledge-experience repository on a machine that already has the `patchouli-go` plugin installed. Do not run commands or modify files; just give me the concise setup checklist covering:

1. Which fixed global configuration file registers repositories for `SessionStart` index injection, what YAML directives/headers are required, and what happens if that file is missing or points to a non-existent directory?
2. Which script command registers a newly initialized repository and removes a deleted repository?
3. When setting up the repository's `AGENTS.md` and the client's global `AGENTS.md` / `CLAUDE.md`, should I use `@path` import syntax in global entries?
