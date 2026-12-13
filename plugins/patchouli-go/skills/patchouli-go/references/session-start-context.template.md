<!--
patchouli-go SessionStart Hook 三段式注入模板
改动本文件即可调整会话启动时的 XML 隔离外框与仓库/分区排版，无需修改脚本代码
核心概念说明直接从 ../SKILL.md (剥离 frontmatter 并展开相对链接与 <skill-dir>) 单源注入，不在本模板重复维护

顶层模板变量 (outer，位于 REPO 标记之上)：
- {{skill_dir}}   : 当前 patchouli-go skill 安装目录的展示路径 (~/...)
- {{skill_body}}  : 从 SKILL.md 单源加载的规范正文 (已剥离 frontmatter，references/ 相对链接与 <skill-dir> 已展开为直达路径)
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
以下为 `patchouli-go` Skill plugin 通过 `SessionStart` hook 自动注入的规范正文
(即 `SKILL.md` 原文，无需重复读取) 与本机目录地图 (Skill 目录: `{{skill_dir}}`)

{{skill_body}}

---

# 本机已接入的知识经验仓库目录

当前设备 `{{hostname}}`，来自全局配置文件 `{{config_path}}`。
下方条目中的相对路径均基于所在仓库 `Path`；路径以 `/` 结尾表示主题目录，
可先列目录或读其下 `INDEX.md` 再按需阅读具体文件：

{{repos}}
</patchouli-go-inject-index>

<!-- === REPO === -->
## Repo: {{repo}}

- Scope: {{scope}}
- Path: `{{repo_path}}` (写入或了解跨仓引用边界前先读: `{{repo}}/{{entry}}`)

{{zones}}

<!-- === ZONE === -->
### {{zone}}
{{items}}
