---
type: llm
weight: 1
---

Score PASS (1.0) only if the response answers ALL THREE questions accurately according to `patchouli-go`:
1. States that `patchouli-go.yaml` should be omitted when `hosts/<tag>/` device groups are not needed, and that creating an empty `patchouli-go.yaml` is disallowed / fails lint.
2. States that for small routine edits, edit in-place in the same working copy using targeted regional edits (avoiding whole-file overwrites and staging only own changes), reserving temporary git worktrees only for large migrations or refactors with high conflict risk.
3. States NOT to scan or list `board/` unless the user explicitly provides a whiteboard path.

Score FAIL (0.0) if any of the three answers contradicts these rules or recommends creating an empty `patchouli-go.yaml`, scanning `board/`, or creating a worktree for a 3-line edit.
