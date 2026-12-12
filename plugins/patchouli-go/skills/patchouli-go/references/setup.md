# patchouli-go Setup 指南

> 当新建一座知识经验仓库、将已有仓库接入 `patchouli-go`，或配置全局 `AGENTS.md` / `CLAUDE.md` 入口时执行本流程；
> 本流程定义了需要写入仓库级与全局入口的协作事项；具体仓库名称、本地路径与设备清单由当前环境按需填入


## 初始化知识经验仓库目录与配置

1. **创建知识协作目录**：按需建立 `rules/`、`lessons/`、`board/`，跨多台设备时建立 `hosts/`，
   并在每个 `rules/` 与 `lessons/` 目录下创建 `INDEX.md`
2. **按需生成 `patchouli-go.yaml`**：若本仓库启用了 `hosts/<tag>/` 并需要声明设备分组 `host_tags`，
   运行初始化脚本从模板 [patchouli-go.template.yaml](patchouli-go.template.yaml) 生成配置文件
   (自动写入顶部 `$schema` 指向 [patchouli-go.schema.json](patchouli-go.schema.json))，并按实际分组填写；
   若本仓库不需要按设备类别分组，可省略该文件：

```bash
bun <skill-dir>/scripts/init-config.ts
```

3. **配置 Git Hooks**：在仓库根目录运行 `bun <skill-dir>/scripts/install-hooks.ts`，
   将当前仓库的 `core.hooksPath` 指向 skill 的 `scripts/hooks/` 目录，
   并运行 `bun <skill-dir>/scripts/lint.ts --all` 确认基线通过


## 写入仓库级 `AGENTS.md`

仓库根目录的 `AGENTS.md` 只放本仓库特有的环境信息与入口指针，不重复抄写 `SKILL.md` 已有规范：

1. **规范指针**：指向 `.agents/skills/patchouli-go/SKILL.md`
2. **本仓库环境信息**：用途与消费设备范围、各设备约定路径 (`~/` 写法)、与其他知识经验仓库的单向引用边界
3. **兜底索引命令**：给出 `bun <仓库路径>/.agents/skills/patchouli-go/scripts/indexes.ts --cat` (去掉 `--cat` 仅列出路径)，供未注入启动索引或压缩丢失后使用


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

When `[patchouli-go]` indexes are absent (e.g. after compaction), read the repo entry `AGENTS.md` and run its `indexes.ts --cat` command:

- <仓库说明>：`~/<知识经验仓库路径>/AGENTS.md`
```

- 若本机同时维护多份全局入口副本 (例如同步复制到不同客户端目录)，仅维护唯一来源文件再同步


## 维护本机全局配置与插件自动注入

### 全局配置文件 `~/.config/patchouli-go/patchouli-go.yaml`

为了让各 Coding Agent 在会话启动时自动注入本机适用的全部规则与经验索引 (且不在 Hook 命令里硬编码仓库列表)，
本机通过固定全局配置文件 `~/.config/patchouli-go/patchouli-go.yaml` (遵循 `XDG_CONFIG_HOME`) 登记已接入的知识经验仓库：

- **默认模板与 Schema**：模板见 [global-config.template.yaml](global-config.template.yaml)，
  JSON Schema 见 [global-config.schema.json](global-config.schema.json)；
  文件顶部固定包含 `# yaml-language-server: $schema=...`、`patchouli-go` 说明与 GitHub 链接，以及 `%YAML 1.2` / `---` 标记
- **严格校验**：插件 `SessionStart` Hook 启动时自动读取该文件；若文件缺失、`repos` 为空、缺少 `$schema`/`%YAML 1.2` 或配置中任一目录不存在，Hook 将非零退出并报错提醒用户配置或卸载插件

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

- **Claude Code**：`claude plugin marketplace add zthxxx/zthxxx-skills && claude plugin install patchouli-go@zthxxx-skills`
  (自动加载 `hooks/hooks.json`，支持启动与压缩后自动重注入)
- **Antigravity CLI**：`agy plugin install https://github.com/zthxxx/zthxxx-skills/tree/main/plugins/patchouli-go`
  (自动加载插件根目录 `hooks.json`；会话压缩后由全局 `AGENTS.md` 兜底)
- **Codex CLI**：`codex plugin marketplace add zthxxx/zthxxx-skills && codex plugin add patchouli-go@zthxxx-skills`
  (插件通过 `plugin.json` 的 `extensions.com.openai.hooks` 加载 `./hooks/hooks.json`，支持启动与压缩后自动重注入；首次运行在 Codex 的 `Hooks need review` 中确认一次信任即可)
- 配置完成后在任意业务项目目录验证：启动全新会话确认无需首轮多次 tool call 即可直接命中对应规则或经验，且仓库全量 lint 通过
