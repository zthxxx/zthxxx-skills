---
max_turns: 6
allowed_tools: [Read, Glob, Grep, Skill]
---

I am maintaining a cross-device knowledge-experience repository managed by `patchouli-go`. Do not modify any files; just answer three short operational questions concisely:

1. This repository has only one machine type and does not need `hosts/<tag>/` device groups. What should I put in `patchouli-go.yaml`, and is an empty `patchouli-go.yaml` allowed?
2. I want to make a small 3-line edit to an existing file in `rules/`. Another agent might also be working in this repository. Should I create a temporary git worktree for this small edit, or edit in-place?
3. I was not given any `board/` path in my task prompt. Should I scan `board/` at startup to check for ongoing discussions?
