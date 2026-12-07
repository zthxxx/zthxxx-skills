# patchouli-go Setup 指南

> 当新建一座知识仓库、将已有仓库接入 `patchouli-go`，或配置全局 `AGENTS.md` / `CLAUDE.md` 入口时执行本流程。
> 本流程定义了需要写入仓库级与全局入口的协作事项；具体仓库名称、本地路径与设备清单由当前环境按需填入


## 一、初始化知识仓库目录与配置

1. **创建知识协作目录**：按需建立 `rules/`、`lessons/`、`board/`，跨多台设备时建立 `hosts/`，
   并在每个 `rules/` 与 `lessons/` 目录下创建 `INDEX.md`
2. **创建 `patchouli.yaml`**：在仓库根目录生成配置文件，首行声明 YAML Schema 来源并附字段说明注释：

```yaml
# yaml-language-server: $schema=./.agents/skills/patchouli-go/references/patchouli.schema.json
# 若 skill 安装在其他路径或希望指向公开 Schema，可将上方路径改为实际路径或 raw GitHub URL

# 本仓库全文禁止出现的名称 (如在受限子仓库中禁止反向引用主仓库名)
forbidden_names: []

# 本仓库追加的内部密钥/令牌正则 (通用私钥头、GitHub/AWS/OpenAI/Slack 令牌已内置)
extra_secret_patterns: []
#  - name: internal-token
#    pattern: 'INTERNAL_TOKEN_[A-Za-z0-9]{24,}'

# 设备分组 tag 匹配规则，供 lint 判断当前设备应校验哪些 hosts/<tag>/ 目录
host_tags: {}
#  linux-devbox:
#    os: [linux]
#    hostname_patterns: ['^devbox-']
```

3. **配置 Git Hooks**：在仓库根目录运行 `bun <skill-dir>/scripts/install-hooks.ts`，
   将当前仓库的 `core.hooksPath` 指向 skill 的 `scripts/hooks/` 目录，并运行 `bun <skill-dir>/scripts/lint.ts --all` 确认基线通过


## 二、写入仓库级 `AGENTS.md`

仓库根目录的 `AGENTS.md` 负责两件事：引导 Agent 遵循 `patchouli-go` 协作规范，以及声明本仓库的环境信息。
写入时应包含以下内容：

1. **规范指引**：指向已安装的 `patchouli-go/SKILL.md`，声明本仓库的 `rules/`、`lessons/`、`board/`、`hosts/` 均按其规范协作
2. **本仓库定位与环境信息 (由当前环境填入)**：
   - 仓库用途与消费范围 (哪些设备/项目会读取本仓库)
   - 本仓库在各设备上的约定路径 (用 `~/` 写法，不写含用户名的绝对路径)
   - 与其他知识仓库的单向引用边界 (如允许引用哪座仓库、禁止反向引用哪座仓库)
   - `hosts/` 下的设备 tag 列表与单机目录读取顺序 (顶层 → 所属 `hosts/<tag>/` → 本机 `hosts/<hostname -s>/`)
3. **SSOT 与权限提醒**：
   - 保持 Single Source of Truth：私有文档或进行中 session 有重复内容时优先改写为引用本仓库；对外公开项目仓库严禁引用本仓库
   - 新建规则主题或经验话题仅在用户明确要求时执行；已有内容的读取与过时维护自动触发
   - 讨论板入口由用户指明，不做扫描；白板每次先读、融合、整篇改写
4. **并发写入与质量守卫**：
   - 同机多 Agent 并发修改时，在临时 git worktree 中同步、修改、提交与推送，主 clone 保持干净只读快进
   - 提交前确保通过 `lint.ts`，不跳过 git hooks


## 三、写入仓库级 `README.md`

面向人类读者的仓库说明，应简明交代：

1. 本仓库的定位、存放内容与适用设备范围
2. `rules/`、`lessons/`、`board/`、`hosts/` 四个分区的用途与维护分工
3. 新设备接入步骤 (克隆仓库后运行 `install-hooks.ts` 与 `lint.ts --all` 核对本地环境路径是否齐备)


## 四、配置全局 `AGENTS.md` / `CLAUDE.md` 入口

全局入口遵循**分层索引与渐进式披露 (Progressive Disclosure)**，写入两类内容：

1. **保留常驻核心**：只保留每个会话必守的通用规则，以及少数「改变工具/skill 默认行为且漏读后果对外可见」的短规则 (不与仓库规则重复)
2. **写入下一层索引入口 (每座本机可见的知识仓库一行)**：

```markdown
## 知识仓库索引 (渐进式披露)

开始任务前，按分层索引读取以下知识仓库的顶层索引，命中读取条件时再按需展开具体规则或经验；
若本机存在对应的 `hosts/<tag>/` 或 `hosts/<hostname -s>/` 索引，按顶层索引首行提示一并读取：

- 开始任务时，读 @~/<知识仓库路径>/rules/INDEX.md 与 @~/<知识仓库路径>/lessons/INDEX.md
```

- 在支持 `@` 导入的客户端 (如 Claude Code 用户级 `~/.claude/CLAUDE.md`) 中，`@` 路径会在启动时展开并在上下文压缩后重新注入
- 在无 `@` 导入语法的客户端 (如 Codex) 中，同一行文字作为开工必读指针生效
- 若本机同时维护多份全局入口副本 (例如同步复制到不同客户端目录)，仅维护唯一来源文件再同步
- 写入后在任意业务项目目录验证：Agent 调用受管工具前能按索引找到并遵守对应规则，且仓库全量 lint 通过
