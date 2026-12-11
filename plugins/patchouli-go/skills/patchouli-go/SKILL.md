---
name: patchouli-go
description: 跨项目、跨设备、多 Agent 协同、Agent 与人协作的知识经验在仓库如何管理/使用的协作规范；管理维护仓库的规则 rules、经验 lessons、设备差异 hosts、讨论板 board 与分层索引渐进式披露索引；读取知识经验时、更新维护知识经验时使用；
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

以下仅列本 skill 定义的知识协作目录与配置文件。
> skill 安装目录与 lock 文件、`docs/`、`scripts/` 等其他与知识协作本身无关的目录不由本 skill 定义，由仓库按需自理：

```text
<知识经验仓库>/
├── AGENTS.md          # 由 setup 写入的协作指引 + 本仓库路径、设备与引用边界
├── README.md          # 由 setup 写入的人类阅读概览
├── patchouli-go.yaml  # 仓库差异配置 (带字段注释与 YAML Schema 校验)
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


### 规则 `rules/`

- **组织**：一个主题一个文件，`rules/INDEX.md` 用消费方动作描述读取条件 (例如「使用某 CLI 前」「编写测试前」)
- **新建权限**：Agent 默认不主动新建规则主题，仅在用户明确要求时创建
- **读取与维护**：由 Agent 自动触发；实战中发现已有规则过时或有误时直接更新


### 经验 `lessons/`

- **组织**：按话题分目录、一条独立结论一个文件；`lessons/INDEX.md` 必须站在**消费方视角**写读取条件或症状，
  不写产出方项目名。新增或删除经验时，在同一个 commit 中同步更新 `INDEX.md`
- **新建与迁移权限**：Agent 默认不主动新建话题或迁入新经验，仅在用户明确要求往指定知识经验仓库写入或迁移时执行
- **读取与维护**：由 Agent 自动触发；命中索引条件或用户直接给出目录路径时主动读取，发现过时、修正或补充实测时直接维护
- **元信息与来源**：建议在 frontmatter 记录 `symptom`、`conclusion`、`applies-to`、`verified`、`status`
  (`current` 或 `superseded by <路径>`) 与一手 `sources` (`<仓库>@<commit>` 与文档锚点，未推送时注明)。
  被取代的旧经验保留文件并在 `status` 指向新文件，保护外部链接不断；未核实的推测明确标「未核实」


### 讨论板 `board/`

- **快照原则**：白板记录一件事的当前状态、共识、分工与下一步，不存追加式流水账。
  每次写回先读、融合，优先对变更段落做区域编辑，及时整理压缩，演变历史交由 git 留痕
- **入口机制**：不做扫描或检索；由用户明确给出白板路径 (或写在事项背景资料中)，未指明即不存在
- **署名与安全**：关键结论与意见标明来源设备 (`host`)、项目或角色 (用户写 `user`)、会话与时间 (建议带时区)；
  整理压缩时不吞掉用户拍板意见。严禁写入密钥、令牌与个人隐私
- **关闭**：事情完成或放弃时原地将 `status` 改为 `closed` 并写明结果，不移动目录，防止外部引用失效


## 设备分层 (`hosts/`)

- **自动解析读取范围**：不依赖在每个文件手写分层说明，直接运行 `bun <skill-dir>/scripts/indexes.ts`
  (或加 `--cat` 一次性读出正文)，脚本按「顶层 → 本机所属 `hosts/<tag>/` → 本机 `hosts/<hostname -s>/`」
  返回当前设备实际存在的 `INDEX.md` 列表
- **增量优先、不放副本**：同一主题在设备间有局部差异时，共同部分留顶层，tag 或单机目录只写差异增量，避免多份说法冲突
- **设备目录不设 `board/`**：讨论板按事项组织，跨设备共用同一个 thread
- **路径写法**：仓库内引用一律用相对路径，引用仓库外路径统一用 `~/` 开头，禁止出现包含用户名的绝对路径


## 配置文件 `patchouli-go.yaml` (按需创建)

仓库目录结构 (`rules/`、`lessons/`、`board/`、`hosts/`) 均由本 skill 固定约定，无需在配置里重复声明。
`patchouli-go.yaml` **仅在启用 `hosts/<tag>/` 并需要声明 `host_tags` 时创建**；若本仓库不需要按设备类别分组，可省略该文件。
一旦存在该文件，不得留空或写空字段，模板见 [patchouli-go.template.yaml](references/patchouli-go.template.yaml)
(可运行 `bun <skill-dir>/scripts/init-config.ts` 生成)，
首行应通过 `# yaml-language-server: $schema=...` 指向 [patchouli-go.schema.json](references/patchouli-go.schema.json) 以启用校验与补全
  (或对应公开 raw Schema URL)

配置字段：

- `host_tags`：声明每个设备分组 `<tag>` 的匹配条件 (`hostnames`、`hostname_patterns`、`os`)，
  供 lint 判断本机归属哪些 `hosts/<tag>/`


## 核心原则：Single Source of Truth 与渐进式披露

**Single Source of Truth (SSOT)**

凡与知识经验仓库主题相关的内容，尽量保持单一事实源。
其他私有文档、session 或本地配置里如果出现与知识经验仓库重复的规则或经验，
优先改为引用指向被 `patchouli-go` 管理的知识经验仓库，避免多处维护导致漂移。
唯一的例外是对外公开的代码项目仓库 —— 公开项目文档必须保持自洽，不得直接引用任何私有知识经验仓库

**分层索引与渐进式披露 (Progressive Disclosure)**

全局入口与知识经验仓库之间采用跨客户端兼容的分层下钻与启动自动注入机制 (不依赖特定客户端的 `@` 展开语法)，运转方式与 Coding Agent 加载 skills 的 description 一致：

1. **插件自带 `SessionStart` Hook 自动注入本机索引 (推荐)**：通过各客户端原生插件安装 `patchouli-go`
   (自带独立 `hooks/hooks.json` 与 `hooks.json`，命令不传仓库参数、不修改客户端全局单一配置文件)，并运行 `scripts/register.ts add` 将本机知识经验仓库登记到固定全局配置 `~/.config/patchouli-go/patchouli-go.yaml` (配置缺失、为空或目录不存在时 Hook 会明确报错提醒配置)。
   会话启动与压缩后，插件 Hook 自动把本机适用的顶层、`hosts/<tag>/` 与 `hosts/<hostname -s>/` 索引注入上下文，并将相对链接解析为可直接读取的路径，省去首轮多次 tool call 冷启动
2. **全局入口保持精简与兜底**：全局 `AGENTS.md` / `CLAUDE.md` 只保留与具体工具无关的通用准则，
   并以纯 Markdown 直接指向各知识经验仓库的 `AGENTS.md` (不在全局入口重复写具体工具规则或下层设备目录细节)；
   当未配置启动 Hook 或客户端不支持压缩重注入时，Agent 按仓库入口的 `indexes.ts --cat` 兜底获取本机索引
3. **按需展开正文、禁止扫描 `board/`**：仅在任务命中索引读取条件时直接读取对应规则或经验文件，不主动扫描仓库目录或 `board/`


## Lint 检查 与多 Agent 并发

- **运行方式**：`bun <skill-dir>/scripts/lint.ts` (默认检查暂存区 `--staged`，全量检查加 `--all`)；
  安装 git hooks 运行 `bun <skill-dir>/scripts/install-hooks.ts`
- **阻断检查项** (只有错误、没有警告；只拦暂存区本次引入的问题；密钥与禁词等通用安全/拼写检查交由 `gitleaks`、`cspell` 等专门工具处理)：
  1. 若存在 `patchouli-go.yaml`，必须非空、顶部带 `$schema` 指向，且包含非空的 `host_tags` 配置
  2. 正文相对链接与 `#anchor` 指向有效 (跳过代码块、inline code 说明路径及 `<...>` 占位)
  3. `rules/` 与 `lessons/` (含 `hosts/` 下目录) 的所有文档均被所属 `INDEX.md` 链接
  4. 全文 (含代码块) 无绝对路径 (`/Users/<user>/`、`/home/<user>/`、`/root/` 与 `/` 开头仓内链接)
  5. `~/` 环境路径存在性：顶层在每台设备校验，缺失即报错提醒建齐环境；
     `hosts/<tag>/` 仅在匹配该 tag 的设备校验；`hosts/<hostname>/` 仅在本机校验 (含 `<...>` 或 `*` 占位的跳过)
- **来源追溯 Trailer**：`prepare-commit-msg` hook 自动追加 `Host: <hostname>`
  及检测到的 `Agent-Session: <agent>/<id>` (人工提交不追加)
- **同机多 Agent 并发写入**：常规修改直接在同一个仓库工作副本内操作，对文件采用**区域编辑** (不整文件覆盖重写)
  且仅暂存自己改动的文件以减少冲突；只有预计涉及大量迁移或重构、极易引发冲突的改动，才建立临时 git worktree 隔离执行
- **跨设备冲突**：合并遇到冲突时由 Agent 读懂双方意图自主合成，保留双方结论与署名
