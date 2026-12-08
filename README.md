# zthxxx-skills

A collection of personal [Claude Code](https://claude.ai/code) extensions — skills (auto-triggered) and commands (user-invoked).


## Install Skills

```bash
npx skills add zthxxx/zthxxx-skills
```


## Skills


### [say-it-pro](./skills/say-it-pro/)

像一个专业人士一样写作与对话风格，包含写文档、方案、说明、commit/PR、群消息、或组织聊天回复时需要遵循的风格规范，让产出读起来像有品味的专业人士写的、而非一眼能感觉到 AI 味。

它管内容取舍、排版呼吸、中英混排标点，并给出一份具体的 AI 味禁用清单 (各类黑话、认证式夸奖、「不是…，而是…」这种听吐的结构) 及其替换写法


### [tuning](./skills/tuning/)

Code review 批注的批量执行器，用 `/tuning` 手动调用

Review 时在代码里留下 `/// fix:` `/// refactor:` `/// ??:` 行内批注，运行后 Agent 扫描全部批注、通读上下文、列出计划待确认，再逐条修改并跑 lint/测试验证，最后清理批注标记；批注里带的领域知识会保留成代码注释或写进 spec


### [collab-session](./skills/collab-session/)

Agent 与人在仓库里协作的 session 规范：一件事项一个 `sessions/<name>/` 工作区，工作过程进 git，人能看见、按事聚合、并行不撞、断点可恢复。两个 skill 配套使用，配套脚本只依赖 [Bun](https://bun.sh/)

- [use-collab-session](./skills/collab-session/use-collab-session/)：规范本体，接入后由 Agent 常驻加载；建立、接手、归档、恢复 session 的脚本随 skill 分发
- [setup-collab-session](./skills/collab-session/setup-collab-session/)：让一个仓库接入 use-collab-session，用 `/setup-collab-session` 手动调用。检查环境、写入常驻指引，处理与现有规范和第三方 skills (目前内置 Matt Pocock 系列) 的冲突，并迁移文件；跑完后仓库就是 use-collab-session 的结构


### [patchouli-go](./skills/patchouli-go/)

跨项目、跨设备、多 Agent 与人协作的知识经验仓库规范与工具套件 (取意『東方Project』中叫紅魔館の Patchouli Knowledge 去整理她的图书馆)：按 `rules/`、`lessons/`、`board/` 与可选 `hosts/<tag|hostname>/` 分区，采用分层索引渐进式披露 (Progressive Disclosure) 与 Single Source of Truth 原则，覆盖配置接入 (`/patchouli-go setup`)、消费阅读与更新维护三类场景；附带 `patchouli-go.yaml` 模板、JSON Schema、`init-config.ts`、强校验 lint 与来源追溯 git hooks (仅依赖 [Bun](https://bun.sh/))


## Development

Requires [pnpm](https://pnpm.io/) for package management and [Bun](https://bun.sh/) as the script runtime.

```bash
pnpm install
npm run lint
```


### Dev Symlink

Requires [go-task](https://taskfile.dev/) (`brew install go-task`).

```bash
# Clone the repo
git clone https://github.com/zthxxx/zthxxx-skills.git
cd zthxxx-skills

# Hard link all commands and skills into ~/.claude/
task update
```

This hard links all commands into `~/.claude/commands/` and all skills into `~/.claude/skills/`, making them globally available. Run `task update` again after pulling new changes.


## License

MIT
