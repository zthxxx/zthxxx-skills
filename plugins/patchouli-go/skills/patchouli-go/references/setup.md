# patchouli-go Setup 指南

> 当新建一座知识经验仓库、将已有仓库接入 `patchouli-go`，或配置全局 `AGENTS.md` / `CLAUDE.md` 入口时执行本流程；
> 本流程定义了需要写入仓库级与全局入口的协作事项；具体仓库名称、本地路径与设备清单由当前环境按需填入


## 初始化知识经验仓库目录与配置

1. **安装全局客户端 Plugin** (安装与更新统一由插件管理，**无需把 `patchouli-go` 拷贝到各知识经验仓库的 `.agents/skills/`**)
   - 安装并启动任意会话 (或运行 `register.ts` / `install-hooks.ts`) 后，插件会自动维护稳定软链接
     `~/.config/patchouli-go/skill` 指向当前已安装插件的 `skills/patchouli-go/`，升级插件后自动跟随新版本
2. **创建知识协作目录**：按需建立 `rules/`、`lessons/`、`board/`，跨多台设备时建立 `hosts/`，
   并在每个 `rules/` 与 `lessons/` 目录下创建 `INDEX.md`
3. **生成 `patchouli-go.yaml`**：每个受 `patchouli-go` 管理的仓库均须在根目录创建 `patchouli-go.yaml`
   (必填 `scope` 说明本仓库定位与边界；可选 `entry` 默认 `AGENTS.md`；启用 `hosts/<tag>/` 时按需填写 `host_tags`)。
   运行初始化脚本从模板 [patchouli-go.template.yaml](patchouli-go.template.yaml) 生成配置文件
   (自动写入顶部 `$schema` 指向公开 Schema URL)，并按实际内容填写：

```bash
bun ~/.config/patchouli-go/skill/scripts/init-config.ts
```

4. **配置 Git Hooks**：在仓库根目录运行 `bun ~/.config/patchouli-go/skill/scripts/install-hooks.ts`，
   将当前仓库的 `core.hooksPath` 指向 `~/.config/patchouli-go/skill/scripts/hooks`，
   并运行 `bun ~/.config/patchouli-go/skill/scripts/lint.ts --all` 确认基线通过


## 配置文件 `patchouli-go.yaml`

仓库目录结构 (`rules/`、`lessons/`、`board/`、`hosts/`) 均由本 skill 固定约定，无需在配置里重复声明。
顶层存在 `patchouli-go.yaml` 的仓库才被识别为由 `patchouli-go` 管理的知识经验仓库；该文件不得留空或写空字段，
模板见 [patchouli-go.template.yaml](patchouli-go.template.yaml)，
顶部须通过 `# yaml-language-server: $schema=...` 指向 [patchouli-go.schema.json](patchouli-go.schema.json)
(或对应公开 raw Schema URL) 并带 `%YAML 1.2` 与 `---` 标记

配置字段：

- `scope` (必填)：一句话说明本仓库的定位、消费范围与共享边界，供 `SessionStart` 注入与维护者直接了解归仓口径
- `entry` (可选，默认 `AGENTS.md`)：仓库内协作消费前应先阅读的入口文件相对路径 (不得以 `/`、`~` 开头或含 `..`)
- `host_tags` (可选)：仅在启用 `hosts/<tag>/` 时声明各设备分组 `<tag>` 的匹配条件
  (`description`、`hostnames`、`hostname_patterns`、`os`，非空条件间采用逻辑与匹配)，
  供索引发现与 lint 判断本机归属哪些 `hosts/<tag>/`


## 写入仓库级 `AGENTS.md`

仓库根目录的 `AGENTS.md` 负责两件事：引导 Agent 遵循 `patchouli-go` 协作规范，以及声明本仓库的环境信息。
写入时应包含以下内容：

1. **规范指引**：声明本仓库遵循由插件全局安装的 `patchouli-go` 规范 (`~/.config/patchouli-go/skill/SKILL.md`)，
   其下 `rules/`、`lessons/`、`board/`、`hosts/` 均按该规范协作
2. **本仓库定位与环境信息 (由当前环境填入)**：
   - 仓库用途与消费范围 (哪些设备/项目会读取本仓库)
   - 本仓库在各设备上的约定路径 (用 `~/` 写法，不写含用户名的绝对路径)
   - 与其他知识经验仓库的单向引用边界 (如允许引用哪座仓库、禁止反向引用哪座仓库)
   - **本机索引补读命令**：直接给出 `bun ~/.config/patchouli-go/skill/scripts/indexes.ts --cat --repo <仓库路径>`
     (或在仓库内直接运行 `bun ~/.config/patchouli-go/skill/scripts/indexes.ts --cat`)，
     由脚本自动识别本机 `hostname` 与 `host_tags`，不再手写冗长的下层读取说明
3. **SSOT 与权限提醒**：
   - 保持 Single Source of Truth：私有文档或进行中 session 有重复内容时优先改写为引用本仓库；对外公开项目仓库严禁引用本仓库
   - 新建规则主题或经验话题仅在用户明确要求时执行；已有内容的读取与过时维护自动触发
   - 讨论板入口由用户指明，不做扫描；白板写回先读、融合并优先区域编辑
4. **并发写入与质量守卫**：
   - 同机多 Agent 常规并发修改直接在仓库内区域编辑、只暂存自己改动的文件，避免整文件覆盖；
     仅在预计有大量迁移或重构等高冲突改动时建立临时 git worktree
   - 提交前确保通过 `lint.ts`，不跳过 git hooks


## 写入仓库级 `README.md`

面向人类读者的仓库说明，应简明交代：

1. 本仓库的定位、存放内容与适用设备范围
2. `rules/`、`lessons/`、`board/`、`hosts/` 四个分区的用途与维护分工
3. 新设备接入步骤 (克隆仓库后运行 `install-hooks.ts` 与 `lint.ts --all` 核对本地环境路径是否齐备)


## 配置全局 `AGENTS.md` / `CLAUDE.md` 入口

全局入口可能被同步复用到多个 Coding Agent 客户端 (如 Claude Code、Codex CLI、Antigravity CLI)，
必须采用**所有客户端通用的纯 Markdown 语法** (不使用特定客户端独有的 `@path` 等展开语法)：

1. **只留通用原则，不重复写工具规则**：具体工具规则全部收拢进知识经验仓库，保持单一事实源
2. **直接指向知识经验仓库入口 (不在全局入口展开下层 `hosts/` 细节)**：

```markdown
## Knowledge & Experience Repositories

When `<patchouli-go-inject-index>` is absent (e.g. after compaction or hook failure), read the repo entry `AGENTS.md` or run `indexes.ts --cat`:

- <仓库说明>：`~/<知识经验仓库路径>/AGENTS.md`
```

- 若本机同时维护多份全局入口副本 (例如同步复制到不同客户端目录)，仅维护唯一来源文件再同步


## 维护本机全局配置与插件自动注入


### 全局配置文件 `~/.config/patchouli-go/patchouli-go.yaml`

为了让各 Coding Agent 在会话启动时自动注入本机适用的全部规则与经验索引 (且不在 Hook 命令里硬编码仓库列表)，
本机通过固定全局配置文件 `~/.config/patchouli-go/patchouli-go.yaml` (遵循 `XDG_CONFIG_HOME`) 登记已接入的知识经验仓库：

- **默认模板与 Schema**：模板见 [global-config.template.yaml](global-config.template.yaml)，
  JSON Schema 见 [global-config.schema.json](global-config.schema.json)；
  文件顶部固定包含 `# yaml-language-server: $schema=...`、`patchouli-go` 说明与 GitHub 链接，
  以及 `%YAML 1.2` 与 `---` 标记
- **严格校验**：插件 `SessionStart` Hook 启动时自动读取该文件；若文件缺失、`repos` 为空、
  缺少 `$schema` / `%YAML 1.2` 或配置中任一目录不存在，Hook 将非零退出并报错提醒用户配置或卸载插件


### 仓库生命周期维护命令 (`scripts/register.ts`)

1. **首次初始化全局配置文件** (可省略，`add` 会在文件不存在时自动生成标准头)：

```bash
bun <skill-dir>/scripts/register.ts init
```

2. **setup 初始化或新接入知识经验仓库时，将其加入全局配置**：

```bash
bun <skill-dir>/scripts/register.ts add ~/<知识经验仓库>
```

3. **删除、归档或不再使用某座知识经验仓库时，将其从全局配置剔除** (防止残留失效路径触发 Hook 报错)：

```bash
bun <skill-dir>/scripts/register.ts remove ~/<知识经验仓库>
```

4. **查看当前已注册列表**：

```bash
bun <skill-dir>/scripts/register.ts list
```


### 安装客户端 Plugin (自带独立 Hooks 配置)

推荐通过各客户端原生插件安装 `patchouli-go`，不修改客户端全局单一配置文件 (`settings.json` / `hooks.json`)：

- **Claude Code**：先 `claude plugin marketplace add zthxxx/zthxxx-skills`，
  再 `claude plugin install patchouli-go@zthxxx-skills`
  (自动加载 `hooks/hooks.json`，支持启动与压缩后自动重注入)
- **Antigravity CLI**：
  `agy plugin install https://github.com/zthxxx/zthxxx-skills/tree/main/plugins/patchouli-go`
  (自动加载插件根目录 `hooks.json`；会话压缩后由全局 `AGENTS.md` 补读)
- **Codex CLI**：先 `codex plugin marketplace add zthxxx/zthxxx-skills`，
  再 `codex plugin add patchouli-go@zthxxx-skills`
  (通过 `plugin.json` 的 `extensions.com.openai.hooks` 加载 `./hooks/hooks.json`，支持启动与压缩后自动重注入；
  首次运行在 Codex 的 `Hooks need review` 中确认一次信任即可)
- 配置完成后在任意业务项目目录验证：启动全新会话确认无需首轮多次 tool call 即可命中对应规则或经验，
  且仓库全量 lint 通过
