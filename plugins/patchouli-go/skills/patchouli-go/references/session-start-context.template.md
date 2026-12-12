<!--
patchouli-go SessionStart Hook 注入模板
改动本文件即可调整会话启动时注入的提示词与整体排版，无需修改脚本代码。

顶层模板变量：
- {{hostname}} : 当前本机 hostname -s
- {{sections}} : 由下方 SECTION 模板逐项渲染并以空行拼接的所有非空索引分段

分段模板变量 (位于 === SECTION === 之下)：
- {{repo}}     : 知识经验仓库目录名
- {{zone}}     : 分区名 (rules 或 lessons)
- {{items}}    : 当前设备适用的索引指针列表 (相对链接已改写为 ~/... 直达路径)
-->
[patchouli-go] Applicable indexes (host: {{hostname}}): read the linked file directly when a trigger matches; open `board/` only from a user-given path.

{{sections}}

<!-- === SECTION === -->
## {{repo}} ({{zone}})
{{items}}
