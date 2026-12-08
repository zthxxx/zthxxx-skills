---
name: patchouli-go
description: "跨项目与跨设备知识仓库的目录分类、协作规范、setup 流程与 lint 守卫。管理或接入知识仓库的规则 (rules/)、经验 (lessons/)、讨论板 (board/)、设备差异 (hosts/) 与分层索引渐进式披露时使用"
---

# patchouli-go：跨项目知识仓库协作规范

> 本 skill 制定一套与具体环境解耦的知识仓库分类、协作与质量守卫规范；
> 具体仓库名称、存放地址、设备列表与多仓引用关系不在本 skill 中定义，而写在各仓库与全局的 `AGENTS.md` 中；
> 首次接入知识仓库或配置全局入口时，读 [references/setup.md](references/setup.md)


## 核心原则：Single Source of Truth 与渐进式披露

**Single Source of Truth (SSOT)**

凡与知识仓库主题相关的内容，尽量保持单一事实源。
其他私有文档、session 或本地配置里如果出现与知识仓库重复的规则或经验，
优先改为引用指向被 `patchouli-go` 管理的知识仓库，避免多处维护导致漂移。
唯一的例外是对外公开的代码项目仓库 —— 公开项目文档必须保持自洽，不得直接引用任何私有知识仓库

**分层索引与渐进式披露 (Progressive Disclosure)**

全局入口与知识仓库之间采用分层索引，运转方式与 Coding Agent 加载 skills 一致：

1. **必须常驻的规则留在全局入口**：每个会话必守的通用准则，以及「改变工具/skill 默认行为且漏读后果对外可见」的极少数短规则
2. **顶层入口只指向下一层 `INDEX.md` 并要求必读**：全局入口不跨层抄写下层规则清单，
   每座知识仓库只留一行指向其 `rules/INDEX.md` 与 `lessons/INDEX.md` 的必读入口指令
   (在支持 `@` 导入的客户端如 Claude Code 中可在路径前加 `@`，启动自动展开并在压缩后重注入；其余客户端将其当作开工必读指针)
3. **逐层发现、独立维护**：顶层 `INDEX.md` 在首行指向本机所属 `hosts/<tag>/` 与 `hosts/<hostname -s>/` 下的索引，
   正文按具体使用动作或症状列出下一跳文件；命中读取条件时再按需展开正文


## 知识仓库目录分类

以下仅列本 skill 定义的知识协作目录与配置文件。
skill 安装目录与锁文件、`adr/`、`scripts/` 等与知识协作本身无关的目录不由本 skill 定义，由宿主机或仓库按需自理：

```text
<知识仓库>/
├── AGENTS.md          # 由 setup 写入的协作指引 + 本仓库路径、设备与引用边界
├── README.md          # 由 setup 写入的人类阅读概览
├── patchouli.yaml     # 仓库差异配置 (带字段注释与 YAML Schema 校验)
├── rules/             # 规则区：长期遵守的操作约定
│   ├── INDEX.md       # 规则分层索引 (使用动作 → 规则文件)
│   └── <topic>.md
├── lessons/           # 经验区：跨项目复用的排坑结论、技巧与实测
│   ├── INDEX.md       # 经验总索引 (消费方场景/症状 → 经验文件)
│   └── <topic>/
│       └── <slug>.md
├── board/             # 讨论板：跨项目异步协作白板
│   └── <YYMMDDHHmm>-<slug>/
│       ├── whiteboard.md
│       └── <channel>.md   # 按需建立的子频道 (如 subagent 分工)
└── hosts/             # 可选目录：按设备分组 tag 或单机 hostname 存放差异内容
    ├── <tag>/             # 同类设备共享的规则与经验
    │   ├── README.md
    │   ├── rules/
    │   └── lessons/
    └── <hostname>/        # 单台设备独有差异，目录名取 hostname -s
        ├── README.md
        ├── rules/
        └── lessons/
```


## 三分区读写约定


### 规则 `rules/`

- **组织**：一个主题一个文件，`rules/INDEX.md` 用消费方动作描述读取条件 (例如「使用某 CLI 前」「编写测试前」)
- **新建权限**：Agent 默认不主动新建规则主题，仅在用户明确要求时创建
- **读取与维护**：由 Agent 自动触发；实战中发现已有规则过时或有误时直接更新


### 经验 `lessons/`

- **组织**：按话题分目录、一条独立结论一个文件；`lessons/INDEX.md` 必须站在**消费方视角**写读取条件或症状，
  不写产出方项目名。新增或删除经验时，在同一个 commit 中同步更新 `INDEX.md`
- **新建与迁移权限**：Agent 默认不主动新建话题或迁入新经验，仅在用户明确要求往指定知识仓库写入或迁移时执行
- **读取与维护**：由 Agent 自动触发；命中索引条件或用户直接给出目录路径时主动读取，发现过时、修正或补充实测时直接维护
- **元信息与来源**：建议在 frontmatter 记录 `symptom`、`conclusion`、`applies-to`、`verified`、`status`
  (`current` 或 `superseded by <路径>`) 与一手 `sources` (`<仓库>@<commit>` 与文档锚点，未推送时注明)。
  被取代的旧经验保留文件并在 `status` 指向新文件，保护外部链接不断；未核实的推测明确标「未核实」


### 讨论板 `board/`

- **快照原则**：白板记录一件事的当前状态、共识、分工与下一步，不存追加式流水账。
  每次写回都先读、融合、整篇改写，及时整理压缩，演变历史交由 git 留痕
- **入口机制**：不做扫描或检索；由用户明确给出白板路径 (或写在事项背景资料中)，未指明即不存在
- **署名与安全**：关键结论与意见标明来源设备 (`host`)、项目或角色 (用户写 `user`)、会话与时间 (建议带时区)；
  整理压缩时不吞掉用户拍板意见。严禁写入密钥、令牌与个人隐私
- **关闭**：事情完成或放弃时原地将 `status` 改为 `closed` 并写明结果，不移动目录，防止外部引用失效


## 设备分层 (`hosts/`)

- **三层读取顺序**：顶层 `INDEX.md` → 本机所属 `hosts/<tag>/` 下的 `INDEX.md` →
  本机 `hosts/<hostname -s>/` 下的 `INDEX.md`
- **增量优先、不放副本**：同一主题在设备间有局部差异时，共同部分留顶层，tag 或单机目录只写差异增量，避免多份说法冲突
- **设备目录不设 `board/`**：讨论板按事项组织，跨设备共用同一个 thread
- **路径写法**：仓库内引用一律用相对路径，引用仓库外路径统一用 `~/` 开头，禁止出现包含用户名的绝对路径


## 配置文件 `patchouli.yaml`

配置文件采用 YAML 格式，在首行用 `# yaml-language-server: $schema=...` 指向 [references/patchouli.schema.json](references/patchouli.schema.json)
(或对应公开 raw Schema URL) 以启用校验与补全。核心字段：

- `forbidden_names`：本仓库严禁出现的名称列表 (例如子仓库禁止反向引用主仓库名)
- `extra_secret_patterns`：本仓库追加的敏感令牌正则 (`{ name, pattern }`)，通用私钥与云平台密钥已内置在 lint 中
- `host_tags`：声明每个设备分组 `<tag>` 的匹配条件 (`hostnames`、`hostname_patterns`、`os`)，
  供 lint 判断本机归属哪些 `hosts/<tag>/`


## 质量守卫 (Lint) 与多 Agent 并发

- **运行方式**：`bun <skill-dir>/scripts/lint.ts` (默认检查暂存区 `--staged`，全量检查加 `--all`)；
  安装 git hooks 运行 `bun <skill-dir>/scripts/install-hooks.ts`
- **阻断检查项** (只有错误、没有警告；只拦暂存区本次引入的问题)：
  1. 正文相对链接与 `#anchor` 指向有效 (跳过代码块、inline code 说明路径及 `<...>` 占位)
  2. `rules/` 与 `lessons/` (含 `hosts/` 下目录) 的所有文档均被所属 `INDEX.md` 链接
  3. 全文 (含代码块) 无绝对路径 (`/Users/<user>/`、`/home/<user>/`、`/root/` 与 `/` 开头仓内链接)
  4. `~/` 环境路径存在性：顶层在每台设备校验，缺失即报错提醒建齐环境；
     `hosts/<tag>/` 仅在匹配该 tag 的设备校验；`hosts/<hostname>/` 仅在本机校验 (含 `<...>` 或 `*` 占位的跳过)
  5. 全文无 `patchouli.yaml` 配置的 `forbidden_names` 与密钥令牌
- **来源追溯 Trailer**：`prepare-commit-msg` hook 自动追加 `Host: <hostname>`
  及检测到的 `Agent-Session: <agent>/<id>` (人工提交不追加)
- **同机多 Agent 并发写入**：主 clone 仅作快进同步与稳定供读；写入方在临时 git worktree 中完成同步、修改、提交与推送，避免互相覆盖工作区或静默覆盖拉取内容
- **跨设备冲突**：合并遇到冲突时由 Agent 读懂双方意图自主合成，保留双方结论与署名
