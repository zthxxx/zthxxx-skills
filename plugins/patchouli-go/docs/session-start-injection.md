# SessionStart 索引注入方案设计

`patchouli-go` 在 Coding Agent 启动或上下文压缩后，通过插件内置的 `SessionStart` Hook，
将当前设备适用的知识经验仓库概览与主题目录地图自动注入对话上下文

本文档定义该机制的输入校验、仓库元信息、索引发现、Markdown 解析收集、分层模板拼装与协议封装规则，
作为 `skills/patchouli-go/scripts/lib/` 实现与后续演进的单一设计口径

本文档归属插件源码仓，供维护者评审与约束实现，不随 `skills/patchouli-go/` 同步到各知识经验仓库，
也不在 Agent 会话中自动加载


## 背景与目标

知识经验仓库的核心目的是跨项目、跨设备共享协作记忆：不同代码仓库里的 Agent 需要共享同一套长期约定、
分主题维护的实践经验，以及按需接入的异步协作白板

如果 `SessionStart` 只吐出一堆无背景的 Markdown 文件列表，冷启动 Agent 既不知道 `patchouli-go` 是什么，
也不知道每座仓库的定位、入口规范与目录边界；如果把各仓库的绝对路径重复印在每条链接里，
或者把每篇叶子文章的细碎触发条件摊平到总索引，既浪费上下文 token，又会让索引频繁漂移

因此 `SessionStart` 注入流程遵循四个设计原则：

1. **冷启动单源直注 (Context over Control + SSOT)**：注入块以 `<patchouli-go-inject-index>` 显式包裹隔离，
   直接注入剥离 frontmatter 后的精简 `SKILL.md` 正文 (并将 `references/` 相对链接与 `<skill-dir>` 展开为本机直达路径)，
   不再在模板里维护第二份概念简介；索引列表只提供主题目录地图，由 Agent 自主判断深入阅读
2. **先仓库、后分区的层级结构**：先展示每座仓库的 `Scope`、`Path` 与协作入口 (`<repo>/<entry>`)，
   再在其下列出 `### rules` 与 `### lessons`，每条链接统一改写为仓内相对路径以消除重复前缀
3. **两层渐进式披露**：`lessons/INDEX.md` 默认指向主题目录 (如 `lessons/browser-runtime/`)，
   目录内自由拆分具体讨论文件，避免增删单篇笔记导致顶层索引与启动注入频繁变动
4. **关注点分离与严格失败**：配置校验、索引发现、解析收集、模板渲染与客户端协议封装逐层解耦；
   全局配置或仓库必填元信息异常时显式报错 (`exit 1`)，不静默跳过


## 总体流水线与模块边界

`scripts/session-start-hook.ts` 作为薄入口，按顺序编排五个独立环节：

```mermaid
flowchart LR
  A["全局配置校验 (global-config.ts)"] --> B["索引发现 (resolve.ts)"]
  B --> C["解析与收集 (collect.ts + markdown.ts)"]
  C --> D["分层模板渲染 (render.ts)"]
  D --> E["Hook 协议封装 (hook-protocol.ts)"]
```

各核心模块位于 `skills/patchouli-go/scripts/lib/` 下，输入、输出与文件系统边界如下：

| 环节 | 负责模块 | 输入 | 输出 | 文件系统边界 |
| :--- | :--- | :--- | :--- | :--- |
| 配置加载 | `config/global-config.ts` | 全局配置路径、`homeDir` | `UserReposLoadResult` | 读全局配置；查仓库目录是否存在 |
| 索引发现 | `indexes/resolve.ts` | 单仓 `repoRoot`、设备与分区 | `ResolveIndexesResult` | 读仓库 YAML；查 `INDEX.md` 是否存在 |
| 解析收集 | `indexes/collect.ts` + `markdown.ts` | `repoRoots`、配置展示路径、设备 | `CollectedIndexes` | 校验仓库 YAML、调发现并读 `INDEX.md`；不碰模板 |
| 分层渲染 | `indexes/render.ts` | 收集结果、模板对象与 `SKILL.md` 正文 | 纯文本 Markdown | 仅读模板与 `SKILL.md`；不碰知识经验仓库 |
| 协议封装 | `hook-protocol.ts` | `stdin` 文本、格式与正文 | `plain` 或 Hook JSON | 无文件系统访问 |

解析收集层支持通过 `readFile` 回调注入内存文件内容，分层渲染层只接收纯数据对象与模板对象，
因此「文件怎么解析」与「文本怎么排版」可以完全分离验证


## 配置契约与严格校验口径

`SessionStart` 依赖两层 YAML 1.2 配置：本机固定全局配置登记仓库列表，各仓库根目录 `patchouli-go.yaml`
声明自身定位与入口信息


### 全局配置文件定位与稳定 Skill 入口

本机知识经验仓库列表固定保存在 `$XDG_CONFIG_HOME/patchouli-go/patchouli-go.yaml`；
未设置 `XDG_CONFIG_HOME` 时回退到 `~/.config/patchouli-go/patchouli-go.yaml`

同时，`patchouli-go` skill 与 hooks 统一由客户端插件全局安装与更新，不要求向各知识经验仓库拷贝副本。
从已安装插件运行 `session-start-hook.ts`、`register.ts` 或 `install-hooks.ts` 时，
会以原子方式维护同目录下的稳定软链接 `<config-dir>/skill` 指向当前活跃插件的 `skills/patchouli-go/`
(在源码仓开发预览或只读沙盒下自动跳过，不覆写也不阻断执行)，使各仓库的 `core.hooksPath`、
`lint.ts` 与 `indexes.ts` 命令在插件升级后自动跟随新版本

命令行支持通过 `--config <path>` 覆盖配置路径，供本地预览与隔离测试使用


### 仓库级元信息 (`patchouli-go.yaml`)

每座受 `patchouli-go` 管理的知识经验仓库根目录必须提供 `patchouli-go.yaml` (兼容 `.yml`，共存时优先 `.yaml`)，
包含 `# yaml-language-server: $schema=...` 注释与 `%YAML 1.2` 声明，字段定义如下：

- `scope` (必填，非空字符串): 一句话说明本仓库的定位、消费范围与边界，直接渲染到注入结果的 `Scope:` 行
- `entry` (可选，相对路径字符串，默认 `AGENTS.md`): 仓库内协作消费前应先阅读的入口文件，
  渲染为 `<repo>/<entry>`；禁止以 `/`、`~` 开头或包含 `..`
- `host_tags` (可选，非空映射对象): 仅在启用 `hosts/<tag>/` 设备分组时声明；若声明则不得为空对象


### 严格失败条件 (Fail-Loud)

安装插件意味着本机期望启用知识经验注入；配置异常时静默跳过会掩盖漏配或失效路径
`session-start-hook.ts` 遇到任一失败条件都会向 stderr 输出可操作报错，并以 `exit 1` 中止

其中第 1 到 6 项由 `loadUserReposConfigStrict` 按以下顺序校验，第 7 到 8 项由收集与入口层校验：

1. 全局配置文件不存在
2. 全局配置 YAML 语法解析失败
3. 全局配置缺少 `# yaml-language-server: $schema=...` 注释或 `%YAML 1.2` 声明
4. 全局配置解析结果为空，或顶层不是 YAML 映射对象
5. 全局配置缺少 `repos` 数组字段，或过滤掉非字符串与空白项后 `repos` 为空
6. `repos` 中存在任意一条展开 `~/` 后在本地找不到的目录路径
7. 任一已注册仓库缺少 `patchouli-go.yaml`、缺少必填字段 `scope`，或 YAML / `entry` / `host_tags` 校验失败
8. 全部已注册仓库完成发现与收集后，有效索引计数 `indexCount === 0`


### 设备上下文解析

默认设备上下文 `defaultDeviceContext()` 读取以下运行态信息：

- `hostname`: 取 `os.hostname()` 并截断首个 `.` 之前的短主机名 (等价于 `hostname -s`)
- `platform`: 取 `process.platform` (常见如 `darwin`、`linux`、`win32`)
- `homeDir`: 取 `os.homedir()`

CLI 允许通过 `--hostname`、`--platform` 覆盖设备信息，另支持 `--zone` 限定读取分区，
供跨设备调试与离线验证


## 索引发现规则

索引发现由 `resolveApplicableIndexes` 承担，只回答「本机应读取哪些 `INDEX.md` 以及按什么顺序读取」，
不读取任何 `INDEX.md` 正文


### 设备标签匹配 (`host_tags`)

当仓库 `patchouli-go.yaml` 中配置了 `host_tags` 时，针对每个 `<tag>` 规则，
已声明且非空的条件之间采用逻辑与 (`AND`) 判定：

- `hostnames`: 包含当前 `device.hostname`
- `hostname_patterns`: 任一正则匹配当前 `device.hostname` (非法正则视为不匹配)
- `os`: 包含当前 `device.platform` (仅接收 `darwin`、`linux`、`win32`，其余值在解析时过滤)

未声明 `host_tags` 时按空映射处理；某个 `<tag>` 未声明任何有效条件则不匹配任何设备；
所有命中的 `<tag>` 按字典序 (`Array.prototype.sort()`) 排定，确保跨运行顺序确定


### 候选路径顺序与去重

默认扫描 `zones = ['rules', 'lessons']` (可通过 `--zone` 限定单个分区)
对每个 `zone`，按以下固定优先级生成候选路径，按相对路径去重并过滤仅保留本地实际存在的文件：

1. `<zone>/INDEX.md` (`scope: 'top'`)
2. `hosts/<tag>/<zone>/INDEX.md` (`scope: 'tag'`，按命中的 `activeTags` 字典序逐一加入)
3. `hosts/<hostname>/<zone>/INDEX.md` (`scope: 'host'`)

这一顺序保证通用规范在前、设备分组与单机增量在后


## 文件解析与条目收集规则

`collectRepoIndexSections` 按全局配置 `repos` 顺序遍历各仓库，读取并校验仓库 `patchouli-go.yaml`，
随后对每个 `zone` 依次读取命中的 `INDEX.md`，执行「仓内相对链接重写 → 指针条目抽取 → 按仓库分层聚合」


### 仓内相对链接重写

由于渲染阶段会在每个 `## Repo: <repo>` 头部统一声明 `Path: ~/...`，
条目内的链接不需要重复完整仓库路径，由 `rewriteIndexLinksToRepoRelative` 改写为相对于仓库根的路径：

- **跳过不改写**：外部协议 (`http:`、`https:`、`mailto:`、`tel:`、`data:`)、绝对路径 (`/`)、
  家目录路径 (`~`)、页内锚点 (`#`) 以及含占位符 (`<`、`>`、`*`、`...`、`…`) 的目标
- **仓内目标改写**：分离路径部分与可选 `#anchor`，基于当前 `INDEX.md` 所在目录执行 `path.resolve`
  得到绝对路径后，换算为相对于 `repoRoot` 的 POSIX 路径 (保留目录链接末尾的 `/`)，再拼回 `#anchor`
  - 例如 `rules/INDEX.md` 中的 `[cli-tool.md](cli-tool.md)` 改写为 `[cli-tool.md](rules/cli-tool.md)`
  - `lessons/INDEX.md` 中的 `[browser-runtime/](browser-runtime/)`
    改写为 `[browser-runtime/](lessons/browser-runtime/)`
  - `hosts/workstation-a/rules/INDEX.md` 中的 `[host-ops.md](host-ops.md)`
    改写为 `[host-ops.md](hosts/workstation-a/rules/host-ops.md)`
- **跨出仓库根的相对链接**：若解析结果越出 `repoRoot` (相对路径以 `..` 开头)，
  自动回退为 `toDisplayPath` 生成的 `~/...` 路径，防止链接失效


### 指针条目抽取

`extractIndexPointerLines` 负责从改写后的 `INDEX.md` 中抽取可导航的指针行，
同时移除重复的文件头与空占位说明

解析器按行顺序执行状态机，规则如下：

1. **起始行判定**：遇到匹配 `/^\s*[-*]\s+/` 的无序列表项时，结束上一条目并开启新条目
2. **多行续行合并**：当前已有进行中条目且下一行匹配 `/^\s{2,}\S/` (前导至少 2 个空白字符的非空行) 时，
   将其 `trim()` 后并入当前条目；若前段末尾是中文停顿标点 (`，`、`、`、`。`、`；`、`：`) 则直接拼接，
   否则补一个半角空格
3. **条目终止与筛选**：遇到其他任意行 (空行、标题、引用、普通段落等) 或文件结束时结算当前条目；
   **只有合并后的整行包含至少一个行内 Markdown 链接 `[...](...)` 时才保留**，否则丢弃

按上述规则，各类 Markdown 元素的保留口径明确如下：

| `INDEX.md` 内容类型 | 是否保留 | 原因与边界说明 |
| :--- | :--- | :--- |
| `- [topic/](topic/) — 主题概述` 及缩进续行 | 保留 | 目录或文件导航条目，多行折行合并为单行以压缩注入体积 |
| `* [doc.md](doc.md) — 主题概述` | 保留 | 与 `- ` 等价的无序列表项 |
| 开头 `#` / `##` 标题、引导段、`>` 引用 | 丢弃 | 多仓多端拼接时标题与说明高度重复，保留会稀释首轮上下文 |
| 无链接的占位文本或纯文字列表项 | 丢弃 | 如 `*(暂无顶层条目)*`，无法指向具体目录或文档，避免产生空分区 |
| 有序列表 (`1. ...`)、表格 | 丢弃 | 当前解析器仅识别 `- ` / `* ` 无序列表语法 |
| 代码块与 frontmatter | 按行判定 | 解析器不跟踪围栏状态；仅因内部通常不含带链接列表项而被跳过 |

由于解析器不跟踪围栏代码块，在 `INDEX.md` 中若写入带示例链接的代码块，
应使用 `<...>` 占位符或避免写成 `- [a](b)` 列表行，防止被误当作真实索引条目收集


### 按仓库与分区聚合

- 单个 `INDEX.md` 若抽取结果为空 (`pointers.length === 0`)，不计入 `sourceIndexCount` 与 `indexCount`
- 同一座仓库的同一 `zone` 下，来自 `top`、`hosts/<tag>`、`hosts/<hostname>` 的全部条目按发现顺序合并进同一个
  `ZoneIndexSection`；由于链接已改写为仓内相对路径 (`rules/...` vs `hosts/<scope>/rules/...`)，
  设备增量来源仍然一目了然
- 同一座仓库的所有非空 `ZoneIndexSection` 归组到同一个 `CollectedRepoIndexes`
  (携带 `repoName`、`repoDisplayPath`、`scope`、`entry` 与 `zones[]`)
- 若某座仓库所有 `zone` 均为空，不生成该仓库分段且不计入 `reposLoaded`


## 分层模板加载与 `SKILL.md` 单源渲染规则

展示外框、XML 隔离边界与仓库/分区排版独立存放于
`skills/patchouli-go/references/session-start-context.template.md`，
核心概念说明则直接复用精简后的 `skills/patchouli-go/SKILL.md` 正文，避免在模板与 skill 中维护两份定义


### `SKILL.md` 正文加载与路径展开

`loadSkillBodyForInjection` 从插件自带的 `skills/patchouli-go/SKILL.md` 读取规范正文，并在注入前做三步无副作用转换：

1. **剥离 YAML frontmatter**：线性跳过文件首行起始的 `--- ... ---` 元数据块，仅保留 Markdown 正文
2. **改写 `references/` 相对链接**：调用 `rewriteIndexRelativeLinks` 将正文中的相对链接
   (如 `[setup.md](references/setup.md)`、`[maintenance.md](references/maintenance.md)`)
   展开为本机 `~/...` 直达路径，确保 Agent 在任意业务工作目录下都能直接按需下钻阅读维护或接入文档
3. **展开 `<skill-dir>` 占位符**：将正文中的 `<skill-dir>` 替换为当前插件安装目录的 `~/...` 展示路径，
   使文档内脚本命令 (如 `indexes.ts`) 开箱即可执行


### 三段式模板格式约定

1. **顶部说明注释剥离**：`loadSessionStartTemplate` 使用线性循环剥离文件开头连续的 HTML 注释块
   (`<!-- ... -->`)，允许维护者在模板顶部写清变量说明而不消耗实际注入 token
2. **三段切分标记**：模板正文必须按顺序包含 `<!-- === REPO === -->` 与 `<!-- === ZONE === -->`
   两处分段标记 (约定独占一行)，缺失或顺序颠倒时抛出错误，切分为：
   - `outer`: 顶层包裹模板，使用 `<patchouli-go-inject-index> ... </patchouli-go-inject-index>`
     明确隔离注入上下文，通过 `{{skill_body}}` 直接嵌入精简 `SKILL.md` 正文，下方衔接本机仓库目录
   - `repo`: 单座仓库模板，输出 `## Repo: {{repo}}`、`- Scope: {{scope}}`、
     `- Path: \`{{repo_path}}\` (写入或了解跨仓引用边界前先读: \`{{repo}}/{{entry}}\`)` 与 `{{zones}}`
   - `zone`: 单个分区模板，输出 `### {{zone}}` 与 `{{items}}`
3. **占位变量替换**：
   - `outer`: `{{skill_dir}}`、`{{skill_body}}`、`{{hostname}}`、`{{config_path}}`、
     `{{repos}}` (各仓库段以 `\n\n` 拼接)
   - `repo`: `{{repo}}`、`{{scope}}`、`{{repo_path}}`、`{{entry}}`、`{{zones}}` (各分区段以 `\n\n` 拼接)
   - `zone`: `{{repo}}`、`{{zone}}`、`{{items}}` (各条目以 `\n` 拼接)
4. **空结果处理**：若 `collected.repos.length === 0`，`renderSessionStartContext` 直接返回空字符串


## 多客户端 Hook 协议封装

`lib/hook-protocol.ts` 将渲染好的纯文本按目标客户端契约封装为 stdout 输出，
使三端插件共用同一套收集与渲染逻辑


### 协议自动识别

当 `--format` 为默认值 `auto` 且 stdin 非 TTY 时，`session-start-hook.ts` 带 150ms 超时读取 stdin：

- JSON 包含 `hookEventName` 或 `conversationId` → 识别为 `agy` (Antigravity CLI)
- JSON 包含 `hook_event_name` 或 `session_id` → 识别为 `claude` (Claude Code 与 Codex CLI 共用同一输出结构)
- stdin 为空、超时或无法识别 → 默认回退到 `claude`

显式指定 `--format` 时仍会短时排空非 TTY 的 stdin (50ms)，避免上游客户端写管道触发 `EPIPE`


### 输出载荷格式

| `--format` | 适用场景 | 输出内容 |
| :--- | :--- | :--- |
| `plain` | 本地预览与人工检查 | 直接输出渲染后的 Markdown 正文 |
| `claude` / `codex` | Claude Code、Codex CLI | `hookSpecificOutput.additionalContext` (事件名 `SessionStart`) |
| `agy` | Antigravity CLI | `injectSteps[0].systemMessage.systemMessage` |

完整 JSON 结构如下：

```jsonc
// claude / codex
{ "hookSpecificOutput": { "hookEventName": "SessionStart", "additionalContext": "..." } }

// agy
{ "injectSteps": [{ "systemMessage": { "systemMessage": "..." } }] }
```

当渲染文本为空白时，`plain` 输出空字符串，JSON 协议统一输出 `{}`


## 与手动读取路径 (`indexes.ts --cat`) 的口径对照

`indexes.ts --cat` 用于压缩后手动补读或终端排查单座仓库，与 `session-start-hook.ts` 共用索引发现逻辑，
后续处理刻意保持不同定位：

| 对比维度 | `session-start-hook.ts` (启动注入) | `indexes.ts --cat` (手动补读) |
| :--- | :--- | :--- |
| 仓库来源 | 全局配置中的全部 `repos` | 指定 `--repo` 或身处含 `patchouli-go.yaml` 仓库时查单仓；其余目录自动回退读全局配置全部 `repos` |
| 索引发现 | `resolveApplicableIndexes` | `resolveApplicableIndexes` (完全一致) |
| 背景与仓库元信息 | XML 包裹 + `patchouli-go` 简介 + `Scope` / `Path` / `entry` | 仅输出 `repo`、`host` 与 `tags` 头 |
| 开头标题与说明 | 解析收集时剥离，只留带链接列表项 | 原样全文输出，保留标题、说明与占位 |
| 相对链接 | 改写为仓内相对路径 (跨仓回退 `~/...`) | 保持 `INDEX.md` 原始相对路径 |
| 多层 `hosts/` 归属 | 按仓库分组后，同仓同区合并，相对路径自带 `hosts/` 前缀 | 每份保留独立头与 `[top]` / `[tag:<name>]` / `[host:<hostname>]` 标签 |


## `INDEX.md` 编写约定与 Lint 协同边界

由上述解析与渐进式披露规则，编写 `rules/INDEX.md` 与 `lessons/INDEX.md` (含 `hosts/` 下索引) 遵循以下约定：

1. **稳定主题目录优先**：索引描述聚焦「这里讨论什么主题 / 规范」，避免把内部具体子命令、特定域名或一次性症状写进总索引，
   让 Agent 自行决定是否按需深入阅读
2. **`lessons/` 指向主题目录**：顶层 `lessons/INDEX.md` 指向 `lessons/<topic>/` 目录；
   主题目录内可自由拆分多篇文档，文档较多时在目录内放置子 `INDEX.md`
3. **无序列表与缩进续行**：每条索引必须使用 `- ` 或 `* ` 无序列表项并包含 `[label](path)` 链接；
   多行折行必须缩进至少 2 个空白字符
4. **不在 `INDEX.md` 开头段存放唯一语义约束**：开头标题与引导语仅供人类与 `--cat` 阅读，
   启动 Hook 不会将其注入会话
5. **与 `lint.ts` 的两层可达性校验协同**：
   - `rules/INDEX.md` 与 `lessons/INDEX.md` 既可以直接链接单个 `.md` 文档，也可以链接主题目录 (如 `browser-runtime/`)
   - 若某主题目录下存在子 `INDEX.md` (如 `lessons/browser-runtime/INDEX.md`)，顶层索引链接该目录或其子 `INDEX.md` 即视为覆盖，
     子目录内的全部文档由该子 `INDEX.md` 负责覆盖校验
   - 若某主题目录没有子 `INDEX.md`，顶层索引链接该目录即覆盖其下全部文档
