# AGENTS.md

## Layout & Conventions

- `plugins/<name>/` — self-contained multi-client plugins (`plugin.json`, `.claude-plugin/`, `.codex-plugin/`, `.antigravity-plugin/`, `hooks/`, `hooks.json`, `skills/`, `docs/`, `evals/`, `tests/`)
- `skills/<name>/SKILL.md` (or `skills/<group>/<name>/SKILL.md` for a skill family) — standalone skills; tests mirror under `tests/<name>/`
- `dict/project-words.txt` — add repo-specific technical terms here when CSpell flags them
- Skill scripts execute directly with Bun (`bun <script>`); pre-commit runs ESLint + CSpell via `lint-staged`
- Public repo invariant: never commit private repository names, personal home paths, or hardcoded secret-like test literals (generate runtime flags in memory)

## Verification Commands

```bash
# Run all tests (set SKIP_AGENT_CLI_SMOKE=1 to skip live 3-CLI smoke)
bun test

# Filter by basename (no relative paths needed)
bun test patchouli.test.ts
bun test agent-cli-smoke.test.ts

# Claude Code plugin eval (with-without ablation)
claude plugin eval ./plugins/patchouli-go --ablation with-without --runs 1 --trust-plugin --no-publish
```

## Maintenance Rules

When adding or modifying a skill or plugin:

1. Keep standalone skills in `skills/` and multi-client plugins (with hooks/evals/tests) self-contained in `plugins/<name>/`
2. Update `README.md` listing and the Catalog below

## Catalog

- **say-it-pro** (`skills/say-it-pro/`) — 工作场景写作与对话风格规范 (文档、方案、commit/PR、群消息、去 AI 味)；references 按需加载
- **collab-session/use-collab-session** (`skills/collab-session/use-collab-session/`) — `sessions/<name>/` 协作规范与 Bun 脚本；agent-invoked (`user-invocable: false`)，经仓库入口常驻加载
- **collab-session/setup-collab-session** (`skills/collab-session/setup-collab-session/`) — 仓库接入 `use-collab-session` 的初始化流程；user-invoked (`/setup-collab-session`)
- **tuning** (`skills/tuning/`) — 批量处理代码 review 行内批注 (`/// fix:`、`/// refactor:`、`/// ??:`)；user-invoked (`/tuning`)
- **patchouli-go** (`plugins/patchouli-go/`) — 跨项目跨设备知识经验仓库规范 (`rules/`、`lessons/`、`board/`、`hosts/`)、YAML 1.2 + Schema 校验、lint/git hooks 与多端 Plugin `SessionStart` 索引注入
