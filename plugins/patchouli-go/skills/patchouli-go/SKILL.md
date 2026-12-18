---
name: patchouli-go
description: |
  定义跨项目、跨设备、多 Agent 协同、Agent 与人协作的知识经验在仓库如何管理/使用的协作规范，
  管理维护仓库的规则 rules、经验 lessons、设备差异 hosts、讨论板 board 与分层索引渐进式披露索引；读取知识经验仓库时、更新维护知识经验时使用；
---

# `patchouli-go`：跨项目知识经验仓库协作规范

本 skill 制定一套与具体环境、客户端解耦的知识经验仓库结构与协作规范。
"Patchouli, go!" 源自『東方Project』中紅魔館の Patchouli Knowledge 整理图书馆的意象，
图书馆即受管理的跨项目知识经验仓库，让多项目、多设备上的 Agent 与用户共享约定、复用经验并异步协作

各仓库的路径、Scope 与引用边界定义在仓库各自的 `patchouli-go.yaml` 与 `AGENTS.md`
(本机已接入仓库列表随会话启动附于下方)

按当前场景决定加载范围：

- **消费与查阅** (理解目录概念、按目录地图查阅规则或经验)：仅凭本规范即可，无需再加载其他文档
- **维护与写入** (新增、修改、迁移、删除、权限边界、Lint 与并发写入)：
  继续阅读 [maintenance.md](references/maintenance.md)
- **配置与接入** (新建或改造仓库、`patchouli-go.yaml` 字段、全局配置与插件安装，或 `/patchouli-go setup`)：
  执行 [setup.md](references/setup.md)


## 知识经验仓库目录分类

顶层存在 `patchouli-go.yaml` 的仓库，才视为由 `patchouli-go` 管理的知识经验仓库
(配置字段与 Schema 见 `setup.md`)。
`docs/`、`scripts/`、skill 安装目录等其他目录不由本 skill 定义，由仓库自理：

```text
<知识经验仓库>/
├── AGENTS.md          # 仓库协作指引、路径、设备与单向引用边界
├── README.md          # 人类阅读概览
├── patchouli-go.yaml  # 仓库元信息与设备分组配置 (详见 setup.md)
├── rules/             # 规则区：INDEX.md + <topic>.md
├── lessons/           # 经验区：INDEX.md + <topic>/ (含可选子 INDEX.md 与 <sub-topic>.md)
├── board/             # 讨论板：<YYMMDDHHmm>-<topic>/ (whiteboard.md + 可选 <channel>.md)
└── hosts/             # 可选设备分层：<tag>/ 与 <hostname -s>/ (内含 README.md、rules/、lessons/)
```


### 规则 `rules/`

- **定义**：具体做事的原则与长期操作约定 (可含必要的执行方式，但尽量保持原则性指导)
- **读取、新建与维护**：Agent 按任务上下文自动查阅；实战中发现已有规则过时或有误时，
  交互式 Agent 负有直接更新维护的责任；新建规则主题或删除规则仅在用户明确要求时执行；
  只读角色 (如只读沙盒 Bot) 不得写入
- **规范要求**：一个主题一个文件或目录；`rules/INDEX.md` 作为稳定指路目录，简明交代各规范主题定位，
  不将易变子命令或具体域名写死进总索引；写入路径、Lint 与并发规范见 `maintenance.md`


### 经验 `lessons/`

- **定义**：跨项目长期复用的客观事实、排坑结论、使用指南与实测技巧，供不同任务按需消费；
  不应存放一次性执行过程、流水帐或易过期失效的细碎状态，过程细节留在 board 或外部记录，有价值可通过 `sources` 字段溯源
- **读取、新建与维护**：Agent 判断话题相关或用户给出路径时自动查阅；
  发现结论过时、有误或补充新实测时，交互式 Agent 负有直接维护的责任；
  新建话题或从其他仓库迁入经验仅在用户明确要求并指明目标仓库时执行；只读角色不得写入
- **规范要求**：按话题分目录、一条独立结论一个文件；顶层 `lessons/INDEX.md` 只指向主题目录
  (如 `lessons/<topic>/`)，目录内自由拆分多篇文档并按需维护子 `INDEX.md`；
  旧经验被取代时保留原文件并标注 `superseded`，frontmatter、路径与 Lint 规范见 `maintenance.md`


### 讨论板 `board/`

- **定义**：multi-agents 跨项目异步协作的讨论白板，用来记录思考、讨论、共识、分工与下一步计划，
  避免在规则 rule、经验 lessons 与代码仓库中堆入过多思考过程
- **读取、新建与维护**：**不做主动扫描或检索**，仅在用户或任务上下文明确给出白板路径时打开
  (未指明即视为不存在)；用户与参与该事项的交互式 Agent 均可共同写回；新建与关闭由用户或协作发起方触发
- **规范要求**：坚持快照原则 (先读、融合、区域编辑，不写流水账)；关键结论须署名来源，
  严禁写入密钥、令牌与个人隐私；事毕或放弃时原地将 `status` 改为 `closed`，
  不移动目录 (细则见 `maintenance.md`)


### 设备分层 `hosts/<host>/`

- **定义**：按设备分组 `<tag>` 或单机 `hostname -s` 存放局部差异内容的增量层
- **读取、新建与维护**：按本机匹配的 `<tag>` 与 `<hostname -s>` 自动纳入索引范围，
  其下 `rules/`、`lessons/` 的读取、新建与维护规则与顶层完全一致
- **规范要求**：增量优先、不放副本 (共同部分留顶层，设备目录只写差异增量)；
  设备目录下仅设 `rules/` 与 `lessons/`，不嵌套 `hosts/` 与 `board/` (讨论板跨设备共用同一 thread)


## 核心原则

- **Single Source of Truth (SSOT)**：凡与知识经验仓库主题重复的私有文档、本地配置，
  优先改为引用指向知识经验仓库以改动时遗漏造成冲突。对外公开的代码项目仓库则必须保持自洽，严禁直接引用私有知识经验仓库
- **分层索引与渐进式披露**：`patchouli-go` plugin 在安装时会注册 `SessionStart` hook，
  在会话启动时自动注入本规范与 `<patchouli-go-inject-index>` 目录地图，
  Agent 结合任务上下文自主决定下钻查阅哪些规则或经验主题目录。
  仅当上下文缺失 `<patchouli-go-inject-index>` 或压缩后丢失目录时，才按 `setup.md` 排查修复，
  并在本次对话 fallback 运行 `bun <skill-dir>/scripts/indexes.ts --cat` 获取本机适用的顶层、
  `hosts/<tag>/` 与 `hosts/<hostname -s>/` 索引
