# patchouli-go

跨项目、跨设备、多 Agent 与人协作的知识经验仓库目录分类、协作规范、`setup` 流程与 Bun TypeScript lint / git hooks 套件

适用三类场景：

- **消费与查阅**：直接读 [SKILL.md](SKILL.md) 了解分区定义、目录结构与分层索引渐进式披露
- **维护与写入**：在 [SKILL.md](SKILL.md) 基础上阅读 [references/maintenance.md](references/maintenance.md)，
  了解角色权限、文档格式、Lint 阻断规则与多 Agent 并发规范
- **配置接入 (`/patchouli-go setup`)**：按 [references/setup.md](references/setup.md) 初始化目录、
  配置 `patchouli-go.yaml` 并接入全局配置与客户端插件

配套文件：

- 核心概念与消费规范：[SKILL.md](SKILL.md) (同时由 `SessionStart` Hook 直接注入，单一事实源)
- 维护、写入、Lint 与并发规范：[references/maintenance.md](references/maintenance.md)
- 仓库配置与全局接入流程：[references/setup.md](references/setup.md)
- 仓库级配置模板与 Schema：[references/patchouli-go.template.yaml](references/patchouli-go.template.yaml)、
  [references/patchouli-go.schema.json](references/patchouli-go.schema.json)
- 全局配置模板与 Schema (`~/.config/patchouli-go/patchouli-go.yaml`)：
  [references/global-config.template.yaml](references/global-config.template.yaml)、
  [references/global-config.schema.json](references/global-config.schema.json)
- `SessionStart` 注入排版模板：
  [references/session-start-context.template.md](references/session-start-context.template.md)
- 脚本入口：`scripts/indexes.ts`、`scripts/register.ts`、`scripts/session-start-hook.ts`、
  `scripts/init-config.ts`、`scripts/lint.ts`、`scripts/commit-msg.ts`、
  `scripts/install-hooks.ts` 与 `scripts/hooks/`
- 分层核心库：`scripts/lib/` (`types.ts`、`paths.ts`、`markdown.ts`、`hook-protocol.ts`、
  `config/`、`indexes/{resolve,collect,render}.ts`、`git/`、`lint/`)，仅依赖 Bun，无第三方 npm 依赖
