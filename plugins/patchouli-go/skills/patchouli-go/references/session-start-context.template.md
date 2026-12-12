<!--
patchouli-go SessionStart Hook 三段式注入模板
改动本文件即可调整会话启动时注入的上下文说明、XML 包裹与仓库/分区排版，无需修改脚本代码。

顶层模板变量 (outer，位于 REPO 标记之上)：
- {{hostname}}    : 当前本机 hostname -s
- {{config_path}} : 当前加载的全局配置文件展示路径 (如 ~/.config/patchouli-go/patchouli-go.yaml)
- {{repos}}       : 由下方 REPO 模板逐仓渲染并以空行拼接的所有非空仓库段

单仓库模板变量 (repo，位于 REPO 与 ZONE 标记之间)：
- {{repo}}        : 知识经验仓库目录名
- {{scope}}       : 来自仓库 patchouli-go.yaml 的 scope 说明
- {{repo_path}}   : 知识经验仓库本地路径 (~/... 写法)
- {{entry}}       : 来自仓库 patchouli-go.yaml 的 entry 相对路径 (默认 AGENTS.md)
- {{zones}}       : 由下方 ZONE 模板逐区渲染并以空行拼接的所有非空分区段

单分区模板变量 (zone，位于 ZONE 标记之下)：
- {{repo}}        : 知识经验仓库目录名
- {{zone}}        : 分区名 (rules 或 lessons)
- {{items}}       : 当前设备适用的索引指针列表 (相对链接已改写为仓内相对路径，均基于所在仓库 Path)
-->
<patchouli-go-inject-index>
本段内容由 `patchouli-go` Skill plugin 通过 `SessionStart` hook 自动注入。

`patchouli-go` 用于把跨项目、跨设备复用的操作约定、实践经验与异步协作收敛到独立的知识经验仓库，
避免经验散落在单次对话中失传，或把各领域细则堆进全局配置。
仓库按固定目录结构组织：`rules/` (长期操作约定)、`lessons/` (按主题分目录维护的跨项目经验)、
`hosts/` (按设备分组或单机存放的差异增量)、`board/` (跨项目协作白板，仅在用户给出路径时打开)。

下方是当前设备 (`{{hostname}}`) 可访问的知识经验目录地图 (条目中的相对路径均基于所在仓库 `Path`)，
供你按当前任务上下文自行判断是否需要深入阅读；如需写入、维护或了解完整协作规范，请先阅读对应仓库的入口文件。

本机上遵守 `patchouli-go` 定义结构的知识经验仓库有以下这些 (来自全局配置文件 `{{config_path}}`)：

{{repos}}
</patchouli-go-inject-index>

<!-- === REPO === -->
## Repo: {{repo}}

- Scope: {{scope}}
- Path: `{{repo_path}}`，仓库内协作消费前先读: `{{repo}}/{{entry}}`

{{zones}}

<!-- === ZONE === -->
### {{zone}}
{{items}}
