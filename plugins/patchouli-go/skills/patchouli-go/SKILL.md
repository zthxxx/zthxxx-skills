---
name: patchouli-go
description: |
  定义跨项目、跨设备、多 Agent 协同、Agent 与人协作的知识经验在仓库如何管理/使用的协作规范，
  管理维护仓库的规则 rules、经验 lessons、设备差异 hosts、讨论板 board 与分层索引渐进式披露索引；读取知识经验仓库时、更新维护知识经验时使用；
---

# `patchouli-go`：跨项目知识经验仓库协作规范

本 skill 制定一套与具体环境/Agent解耦的 知识经验仓库协作规范、目录结构规范、与 lint 检查方式，它们构成了 知识经验仓库 如何消费使用的基础约定；

"Patchouli, go!" 这句是指在叫『東方Project』中紅魔館の Patchouli Knowledge 去整理它的图书馆，
从中取信息或者归类维护的意思，而图书馆则是这些被管理的知识经验仓库的喻义；

具体知识经验仓库名称、存放地址、设备列表与多仓引用关系不在本 skill 中定义，而写在各知识经验仓库与全局的 `AGENTS.md` 中；

使用 `patchouli-go` skill 时通常会有几种情况：
- 配置接入：建立一个新的知识经验仓库 (或将已有仓库改造为符合 skill 约定要求管理的仓库结构) 、
  首次接入知识经验仓库或配置全局入口时 (或用户显式触发 setup 时如 `/patchouli-go setup`)，
  根据 [setup.md](references/setup.md) 执行
- 消费：需要理解知识经验仓库结构、查找和阅读知识与经验，
  仅阅读本 SKILL 文件、无需额外的 references 文件
- 维护：更新与维护知识经验，包括规则与经验的新增、修改、迁移与删除，
  仅阅读本 SKILL 文件、无需额外的 references 文件


## 知识经验仓库目录分类

以下仅列本 skill 定义的知识协作目录与配置文件，
一个仓库顶层有 `patchouli-go.yaml` 的配置文件的时候，才被视为使用和由本 skill `patchouli-go` 管理的知识经验仓库，没有则不是此模式管理的；

> skill 安装目录与 lock 文件、`docs/`、`scripts/` 等其他与知识协作本身无关的目录不由本 skill 定义，由仓库按需自理：

```text
<知识经验仓库>/
├── AGENTS.md          # 由 setup 写入的协作指引 + 本仓库路径、设备与引用边界
├── README.md          # 由 setup 写入的人类阅读概览
├── patchouli-go.yaml  # 仓库元信息配置
├── rules/             # 规则区：长期遵守的操作约定
│   ├── INDEX.md       # 规则目录索引 (稳定规范主题概览)
│   └── <topic>.md
├── lessons/           # 经验区：跨项目复用的排坑结论、技巧与实测
│   ├── INDEX.md       # 经验总索引 (指向各主题目录)
│   └── <topic>/
│       ├── INDEX.md   # 可选：目录下文档较多时的主题子索引
│       └── <sub-topic>.md
├── board/             # 讨论板：跨项目异步协作白板
│   └── <YYMMDDHHmm>-<topic>/
│       ├── whiteboard.md  # 总体的讨论白板文档入口
│       └── <channel>.md   # 按需建立的子频道 (如 subagents 分工)
└── hosts/                 # 可选目录：按设备分组 tag 或单机 hostname 存放差异内容
    ├── <tag>/             # 同类设备共享的规则与经验
    │   ├── README.md
    │   ├── rules/
    │   └── lessons/
    └── <hostname>/        # 单台设备独有差异，目录名取 `hostname -s`
        ├── README.md
        ├── rules/
        └── lessons/
```

rules 是具体做事的原则，也可能还有一些部分具体的要执行的方式，但它尽量应该是原则性指导
lessons 是客观的信息，用于不同做事的时候去消费的
board 是 multi agents 跨项目异步协作的讨论白板，用于记录思考、讨论、共识、分工与下一步计划，避免在规则与经验、代码中直接写过多的思考细节


### 规则 `rules/`

- **组织**：一个主题一个文件 (或主题目录)；`rules/INDEX.md` 作为稳定的指路目录，简明交代各规范主题定位，
  不把内部具体子命令、特定域名或高频变动细节写死进总索引，由 Agent 按任务上下文自行决定是否查阅
- **新建权限**：Agent 默认不主动新建规则主题，仅在用户明确要求时创建
- **读取与维护**：由 Agent 自动触发；实战中发现已有规则过时或有误时直接更新


### 经验 `lessons/`

- **组织**：按话题分目录、一条独立结论一个文件；顶层 `lessons/INDEX.md` 指向**主题目录** (如 `lessons/<topic>/`)
  并概括该话题讨论范围，不把零散叶子文件与细碎症状摊平到顶层索引。主题目录内可自由拆分多篇文档，
  文档较多时在目录内维护子 `INDEX.md`；新增话题目录或调整顶层结构时，在同一个 commit 中同步更新顶层 `INDEX.md`
- **新建与迁移权限**：Agent 默认不主动新建话题或迁入新经验，仅在用户明确要求往指定知识经验仓库写入或迁移时执行
- **读取与维护**：由 Agent 自动触发；结合任务上下文判断话题相关或用户直接给出目录路径时主动读取，有主动发现过时、修正或补充实测时对它直接维护的责任
- **元信息与来源**：建议在 frontmatter 记录 `symptom`、`conclusion`、`applies-to`、`verified`、`status`
  (`current` 或 `superseded by <路径>`) 与一手 `sources` (`<仓库>@<commit>` 与文档锚点，未推送时注明)。
  被取代的旧经验保留文件并在 `status` 指向新文件，保护外部链接不断；未核实的推测明确标「未核实」
- **文件引用路径写法**：仓库内引用一律用相对路径，引用仓库外路径统一用 `~/` 开头，禁止出现包含用户名的绝对路径


### 讨论板 `board/`

- **快照原则**：白板记录一件事的当前状态、共识、分工与下一步，不存追加式流水账。
  每次写回先读、融合，优先对变更段落做区域编辑，及时整理压缩，演变历史交由 git 留痕
- **入口机制**：不做扫描或检索；由用户明确给出白板路径 (或写在事项背景资料中)，未指明即不存在
- **署名与安全**：关键结论与意见标明来源设备 (`host`)、项目或角色 (用户写 `user`)、会话与时间 (建议带时区)；
  整理压缩时不吞掉用户拍板意见。严禁写入密钥、令牌与个人隐私
- **关闭**：事情完成或放弃时原地将 `status` 改为 `closed` 并写明结果，不移动目录，防止外部引用失效


## 设备分层 (`hosts/<host>`)

- **增量优先、不放副本**：同一主题在设备间有局部差异时，共同部分留顶层，tag 或单机目录只写差异增量，避免多份说法冲突
- **目录结构**：设备目录下面与外层一样，同样有 `rules/` 和 `lessons/` ，并且其协作规范和维护规范也是一致的。
  但是 host 的设备目录下面不再嵌套 `hosts/` `board/` 目录, 讨论板按事项组织，跨设备共用同一个 thread


## 配置文件 `patchouli-go.yaml`

仓库目录结构 (`rules/`、`lessons/`、`board/`、`hosts/`) 均由本 skill 固定约定，无需在配置里重复声明。
每个受 `patchouli-go` 管理的知识经验仓库根目录均须提供 `patchouli-go.yaml` 以声明仓库定位 (`scope`)，
不得留空或写空字段，模板见 [patchouli-go.template.yaml](references/patchouli-go.template.yaml)
(可运行 `bun <skill-dir>/scripts/init-config.ts` 生成)，
顶部须通过 `# yaml-language-server: $schema=...` 指向 [patchouli-go.schema.json](references/patchouli-go.schema.json)
(或对应公开 raw Schema URL) 并带 `%YAML 1.2` 与 `---` 标记

配置字段：

- `scope` (必填)：一句话说明本仓库的定位、消费范围与边界，供 `SessionStart` 注入与维护者直接了解归仓口径
- `entry` (可选，默认 `AGENTS.md`)：仓库内协作消费前应先阅读的入口文件相对路径
- `host_tags` (可选)：仅在启用 `hosts/<tag>/` 时声明各设备分组 `<tag>` 的匹配条件 (`hostnames`、`hostname_patterns`、`os`)，
  供索引发现与 lint 判断本机归属哪些 `hosts/<tag>/`


## 核心原则：Single Source of Truth 与渐进式披露

**Single Source of Truth (SSOT)**

凡与知识经验仓库主题相关的内容，尽量保持单一事实源。
其他私有文档、session 或本地配置里如果出现与知识经验仓库重复的规则或经验，
优先改为引用指向被 `patchouli-go` 管理的知识经验仓库，避免多处维护导致漂移。
唯一的例外是对外公开的代码项目仓库 —— 公开项目文档必须保持自洽，不得直接引用任何私有知识经验仓库

**分层索引与渐进式披露 (Progressive Disclosure)**

全局入口与知识经验仓库之间采用跨客户端兼容的分层索引与渐进式披露机制 (不依赖特定客户端的 `@` 展开语法)，运转方式与 Coding Agent 加载 skills 一致：

patchouli-go plugin 在安装时会注入 SessionStart Hooks，用来在 Agent 启动时注入一遍知识经验仓库的索引文件内容

如果你看到上下文开头并没有 `<patchouli-go-inject-index>` 目录地图这一段注入内容，那么说明 Hooks 自动注入的机制已经坏掉了，
需要修复，应该重新运行 patchouli-go Setup 方案，
并在本次对话中 fallback 到使用脚本来帮你找出需要关注的索引内容，而不依赖在每个文件手写分层说明：

直接运行 `bun <skill-dir>/scripts/indexes.ts`，
脚本按「顶层 → 本机所属 `hosts/<tag>/` → 本机 `hosts/<hostname -s>/`」
返回当前设备实际存在的 `INDEX.md` 列表 (或加 `--cat` 一次性读出正文)，按任务相关性直接查阅对应目录或文档


## 维护知识经验仓库时的 Lint 检查 与多 Agent 并发

- **运行方式**：`bun <skill-dir>/scripts/lint.ts` (默认检查暂存区 `--staged`，全量检查加 `--all`)；
  安装 git hooks 运行 `bun <skill-dir>/scripts/install-hooks.ts`
- **阻断检查项** (只有错误、没有警告；只拦暂存区本次引入的问题；密钥与禁词等通用安全/拼写检查交由 `gitleaks`、`cspell` 等专门工具处理)：
  1. 仓库根目录必须存在非空 `patchouli-go.yaml`，顶部带 `$schema` 与 `%YAML 1.2` 声明，包含非空必填字段 `scope`，以及合法的可选 `entry` / `host_tags`
  2. 正文相对链接与 `#anchor` 指向有效 (跳过代码块、inline code 说明路径及 `<...>` 占位)
  3. `rules/` 与 `lessons/` (含 `hosts/` 下目录) 的所有文档均可通过所属 `INDEX.md` (直连文件、链接主题目录或经主题子 `INDEX.md`) 到达
  4. 全文 (含代码块) 无 HOME 内绝对路径 (`/Users/<user>/`、`/home/<user>/`、`/root/` 开头仓内链接)
  5. `~/` 环境路径存在性：顶层在每台设备校验，缺失即报错提醒建齐环境；
     `hosts/<tag>/` 仅在匹配该 tag 的设备校验；`hosts/<hostname>/` 仅在本机校验 (含 `<...>` 或 `*` 占位的跳过)
- **来源追溯 Trailer**：`prepare-commit-msg` hook 自动追加 `Host: <hostname>`
  及检测到的 `Agent-Session: <agent>/<id>` (人工提交不追加)
- **同机多 Agent 并发写入**：常规修改直接在同一个仓库工作副本内操作，对文件采用**区域编辑** (不整文件覆盖重写)
  且仅暂存自己改动的文件以减少冲突；只有预计涉及大量迁移或重构、极易引发冲突的改动，才建立临时 git worktree 隔离执行
- **跨设备冲突**：合并遇到冲突时由 Agent 读懂双方意图自主合成，保留双方结论与署名
