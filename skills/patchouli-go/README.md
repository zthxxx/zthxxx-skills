# patchouli-go

跨项目、跨设备知识经验仓库的目录分类、协作规范、`setup` 流程与 Bun TypeScript lint / git hooks 套件

- 核心规范：[SKILL.md](SKILL.md)
- 仓库与全局入口接入流程：[references/setup.md](references/setup.md)
- 配置模板与 Schema：[references/patchouli-go.template.yaml](references/patchouli-go.template.yaml)、
  [references/patchouli-go.schema.json](references/patchouli-go.schema.json)
- 脚本：`scripts/init-config.ts`、`scripts/lint.ts`、`scripts/commit-msg.ts`、
  `scripts/install-hooks.ts` 与 `scripts/hooks/` (仅依赖 Bun，无第三方 npm 依赖)
