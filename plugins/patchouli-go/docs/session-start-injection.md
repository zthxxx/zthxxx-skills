# SessionStart 索引注入方案设计

`patchouli-go` 在 Coding Agent 启动或上下文压缩后，通过插件内置的 `SessionStart` Hook，
将当前设备适用的知识经验索引自动注入对话上下文

本文档定义该机制的输入校验、索引发现、Markdown 解析收集、模板拼装与协议封装规则，
作为 `skills/patchouli-go/scripts/lib/` 实现与后续演进的单一设计口径

本文档归属插件源码仓，供维护者评审与约束实现，不随 `skills/patchouli-go/` 同步到各知识经验仓库，
也不在 Agent 会话中自动加载


## 背景与目标

知识经验仓库采用分层索引与渐进式披露机制：日常会话只需要先拿到本机适用的触发条件与目标文件路径，
命中具体场景时再按需读取正文

仅靠 Agent 主动寻找索引路径容易漏读或额外消耗首轮工具调用；
若在 `SessionStart` 把所有 `INDEX.md` 原文直接拼接，又会混入大量重复标题、引导说明和空占位行，
且不同知识经验仓库里的相对链接脱离所在目录后无法直接读取

因此 `SessionStart` 注入流程需要同时满足四个目标：

1. **零仓库硬编码**：Hook 脚本不接收硬编码仓库参数，统一读取本机固定全局配置，配置无效时显式失败
2. **设备精确路由**：按当前设备的 `hostname -s`、`process.platform` 与仓库 `host_tags` 决定读取范围
3. **正文紧凑直达**：只提取有效的索引指针条目，并将相对路径重写为 `~/` 开头的可直达路径
4. **关注点分离**：发现、解析收集、模板拼装与客户端协议封装逐层解耦，任一层可独立测试或替换


## 总体流水线与模块边界

`scripts/session-start-hook.ts` 作为薄入口，按顺序编排五个独立环节：

```mermaid
flowchart LR
  A["全局配置校验 (global-config.ts)"] --> B["索引发现 (resolve.ts)"]
  B --> C["解析与收集 (collect.ts + markdown.ts)"]
  C --> D["模板聚合渲染 (render.ts)"]
  D --> E["Hook 协议封装 (hook-protocol.ts)"]
```

各核心模块位于 `skills/patchouli-go/scripts/lib/` 下，输入、输出与文件系统边界如下：

| 环节 | 负责模块 | 输入 | 输出 | 文件系统边界 |
| :--- | :--- | :--- | :--- | :--- |
| 配置加载 | `config/global-config.ts` | 配置路径、`homeDir` | `UserReposLoadResult` | 读全局配置；查仓库目录是否存在 |
| 索引发现 | `indexes/resolve.ts` | 单仓 `repoRoot`、设备与分区 | `ResolveIndexesResult` | 读仓库 YAML；查 `INDEX.md` 是否存在 |
| 解析收集 | `indexes/collect.ts` + `markdown.ts` | `repoRoots`、设备与分区 | `CollectedIndexSections` | 调索引发现并读命中 `INDEX.md`；不碰模板 |
| 聚合渲染 | `indexes/render.ts` | 收集结果与模板对象 | 纯文本 Markdown | 仅读模板文件；不碰知识经验仓库 |
| 协议封装 | `hook-protocol.ts` | `stdin` 文本、格式与正文 | `plain` 或 Hook JSON | 无文件系统访问 |

解析收集层允许通过 `readFile` 回调注入内存文件内容，聚合渲染层只接收纯数据对象与模板对象，
因此「文件怎么解析」与「文本怎么排版」可以完全分离验证


## 全局配置与严格校验口径

`SessionStart` 的仓库列表全部来自本机固定全局配置，不接受命令行写死仓库路径


### 配置文件定位

本机知识经验仓库列表固定保存在 `$XDG_CONFIG_HOME/patchouli-go/patchouli-go.yaml`；
未设置 `XDG_CONFIG_HOME` 时回退到 `~/.config/patchouli-go/patchouli-go.yaml`

命令行支持通过 `--config <path>` 覆盖配置路径，供本地预览与隔离测试使用


### 严格失败条件 (Fail-Loud)

安装插件本身意味着本机期望启用知识经验注入；若全局配置异常，静默跳过会掩盖漏配或失效路径
因此 `session-start-hook.ts` 遇到任一失败条件都会向 stderr 输出可操作报错，并以 `exit 1` 中止

其中第 1 到 6 项由 `loadUserReposConfigStrict` 按以下固定顺序校验并返回错误对象，
第 7 项由 `session-start-hook.ts` 在收集完成后校验：

1. 全局配置文件不存在
2. YAML 语法解析失败
3. 缺少 `# yaml-language-server: $schema=...` 注释或 `%YAML 1.2` 声明
4. 解析结果为空，或顶层不是 YAML 映射对象
5. 缺少 `repos` 数组字段，或过滤掉非字符串与空白项后 `repos` 为空
6. `repos` 中存在任意一条展开 `~/` 后在本地找不到的目录路径
7. 全部已注册仓库完成发现与收集后，有效索引计数 `indexCount === 0`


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

每座仓库根目录下的 `patchouli-go.yaml` (同时兼容 `.yml`，两者共存时优先 `.yaml`) 是可选文件：
若文件不存在或解析失败，发现阶段不阻断 Hook，按 `host_tags: {}` 降级，仅检查顶层与本机 `hostname` 目录

存在有效 `host_tags` 时，针对每个 `<tag>` 规则，已声明且非空的条件之间采用逻辑与 (`AND`) 判定：

- `hostnames`: 包含当前 `device.hostname`
- `hostname_patterns`: 任一正则匹配当前 `device.hostname` (非法正则视为不匹配)
- `os`: 包含当前 `device.platform` (仅接收 `darwin`、`linux`、`win32`，其余值在解析时过滤)

若某个 `<tag>` 未声明任何有效条件，该 `<tag>` 不匹配任何设备；
所有命中的 `<tag>` 按字典序 (`Array.prototype.sort()`) 排定，确保跨运行顺序确定


### 候选路径顺序与去重

默认扫描 `zones = ['rules', 'lessons']` (可通过 `--zone` 限定单个分区)
对每个 `zone`，按以下固定优先级生成候选路径，按相对路径去重并过滤仅保留本地实际存在的文件：

1. `<zone>/INDEX.md` (`scope: 'top'`)
2. `hosts/<tag>/<zone>/INDEX.md` (`scope: 'tag'`，按命中的 `activeTags` 字典序逐一加入)
3. `hosts/<hostname>/<zone>/INDEX.md` (`scope: 'host'`)

这一顺序保证通用规范在前、设备分组与单机增量在后，符合阅读时的覆盖直觉


## 文件解析与条目收集规则

`collectRepoIndexSections` 按全局配置 `repos` 顺序遍历各仓库，对每个仓库的每个 `zone`
依次读取索引发现阶段命中的 `INDEX.md`，执行「相对链接重写 → 指针条目抽取 → 分区聚合」三步处理


### 相对链接重写

`rewriteIndexRelativeLinks` 扫描正文中的所有行内 Markdown 链接 `[label](target)`：

- **跳过不改写**：外部协议 (`http:`、`https:`、`mailto:`、`tel:`、`data:`)、绝对路径 (`/`)、
  家目录路径 (`~`)、页内锚点 (`#`) 以及含占位符 (`<`、`>`、`*`、`...`、`…`) 的目标
- **改写规则**：分离文件路径与可选 `#anchor`，将文件路径基于当前 `INDEX.md` 所在目录执行 `path.resolve`，
  再经 `toDisplayPath` 归约为 `~/...` 写法 (位于 `$HOME` 之外时保留绝对路径)，最后拼回 `#anchor`

经过这一步后，Agent 在任意业务项目工作目录下收到注入内容时，都能直接拿链接路径调用读文件工具，
不需要再反推仓库根路径或拼接相对目录


### 指针条目抽取

`extractIndexPointerLines` 负责从改写后的 `INDEX.md` 中抽取可导航的指针行，
这是「`INDEX.md` 开头标题与说明在注入结果中被移除」的直接原因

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
| `- 触发条件 → [doc.md](doc.md)` 及缩进续行 | 保留 | 核心导航条目，多行折行合并为单行以压缩注入体积 |
| `* 触发条件 → [doc.md](doc.md)` | 保留 | 与 `- ` 等价的无序列表项 |
| 开头 `#` / `##` 标题、引导段、`>` 引用 | 丢弃 | 多仓多端拼接时标题与说明高度重复，保留会稀释首轮上下文 |
| 无链接的占位文本或纯文字列表项 | 丢弃 | 如 `*(暂无顶层条目)*`，无法指向具体文档，避免产生空分段噪声 |
| 有序列表 (`1. ...`)、表格 | 丢弃 | 当前解析器仅识别 `- ` / `* ` 无序列表语法 |
| 代码块与 frontmatter | 按行判定 | 解析器不跟踪围栏状态；仅因内部通常不含带链接列表项而被跳过 |

由于解析器不跟踪围栏代码块，在 `INDEX.md` 中若写入带示例链接的代码块，
应使用 `<...>` 占位符或避免写成 `- [a](b)` 列表行，防止被误当作真实索引条目收集


### 分区聚合与空项跳过

- 单个 `INDEX.md` 若抽取结果为空 (`pointers.length === 0`)，不计入 `sourceIndexCount` 与 `indexCount`
- 同一座仓库的同一 `zone` 下，来自 `top`、`hosts/<tag>`、`hosts/<hostname>` 的全部条目按发现顺序合并进同一个
  `IndexSection` (`repoName` 取 `path.basename(repoRoot)`)，不保留子文件各自的标题分层
- 若某个 `(repo, zone)` 合并后 `items` 为空，不生成该 `IndexSection`；
  若某座仓库所有 `zone` 均为空，该仓库不计入 `reposLoaded`


## 模板加载与聚合渲染规则

展示文案与排版结构独立存放于 `skills/patchouli-go/references/session-start-context.template.md`，
由 `lib/indexes/render.ts` 加载并渲染，修改提示语或分段格式无需改动 TypeScript 代码


### 模板格式约定

1. **顶部说明注释剥离**：`loadSessionStartTemplate` 使用线性循环剥离文件开头连续的 HTML 注释块
   (`<!-- ... -->`)，允许维护者在模板顶部写清变量说明而不消耗实际注入 token
2. **分段标记切分**：模板正文必须包含分段标记 `<!-- === SECTION === -->` (约定独占一行)，缺失时抛出错误；
   标记之前为外层模板 `outer`，标记之后为单分段模板 `section`
3. **占位变量替换**：
   - `outer` 支持 `{{hostname}}` (本机短主机名) 与 `{{sections}}` (各渲染分段以 `\n\n` 拼接)
   - `section` 支持 `{{repo}}` (`section.repoName`)、`{{zone}}` (`rules` 或 `lessons`) 与
     `{{items}}` (`section.items` 以 `\n` 拼接)
4. **空结果处理**：若 `collected.sections.length === 0`，`renderSessionStartContext` 直接返回空字符串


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
| 仓库来源 | 全局配置中的全部 `repos` | 仅针对单座仓库 (`--repo` 或自动推导) |
| 索引发现 | `resolveApplicableIndexes` | `resolveApplicableIndexes` (完全一致) |
| 开头标题与说明 | 解析收集时剥离，只留带链接列表项 | 原样全文输出，保留标题、说明与占位 |
| 相对链接 | 改写为 `~/...` 直达路径 | 保持仓库内原始相对路径 |
| 多层 `hosts/` 归属 | 同仓同区扁平合并为一个 `Section` | 每份保留独立头与 `[top]` / `[tag:<name>]` / `[host:<hostname>]` 标签 |


## `INDEX.md` 编写约定与已知取舍

由上述解析规则反推，编写 `rules/INDEX.md` 与 `lessons/INDEX.md` (含 `hosts/` 下索引) 需遵守以下约定：

1. **每条索引必须使用 `- ` 或 `* ` 无序列表项，并包含指向目标文档的 `[label](path)` 链接**
2. **多行折行必须缩进至少 2 个空白字符**，确保触发条件与目标链接合并为同一条目
3. **不要将必须让 Agent 遵守的语义约束只写在 `INDEX.md` 开头段落、无链接条目或 `##` 标题里**；
   这类内容仅作人类阅读引导，启动 Hook 不会将其注入会话，关键规则应放在具体规则文件并由列表项指向

**已知取舍与后续演进边界**

- **子分类标题 (`##`) 当前不保留**：如果后续单仓索引条目增多、确需按 `##` 子类分组注入，
  可在 `extractIndexPointerLines` 中增加「仅当某 `##` 标题下存在有效指针条目时保留该标题」的规则，
  同步更新本文档与 `tests/patchouli.test.ts`
- **索引格式尚未纳入 `lint.ts` 强拦截**：目前 `lint.ts` 校验「所有文档均被所属 `INDEX.md` 链接」，
  尚未强制要求这些链接必须出现在 `- ` / `* ` 列表项中；若出现维护者误用有序列表或表格导致启动漏注入，
  应在 `lib/lint/engine.ts` 补充对应规则
