# BRW-11 搜索目录名夹具

静态 `root/` 可直接作为 `--root` 启动：`docs/guide.md`、`docs/features/a.txt`、`top.md`、中文目录 `中文 目录/说明.md`。静态夹具只保留小文件；**空目录**（`docs/empty/`、`中文 目录/空 子目录/`）、长列表/全量流用的 55 个目录（`m-00`..`m-54`，含远端 `m-35` 用于滚动定位）、真实 ZIP 容器、符号链接目录与多根临时根都在测试临时副本/临时目录中现场生成，不提交空目录或生成物。

静态样例查询（名称范围按全局排名流式返回，目录与文件同池）：

- `docs` → 依次 `docs`（basename 完全匹配）、`docs/empty`、`docs/features`、`docs/guide.md`（同为 depth 2、按小写路径）、`docs/features/a.txt`（depth 3），共 5 个结果；目录名与文件路径命中同一排名，目录行只定位到父目录。
- `empty` → 仅 `docs/empty` 目录命中（空目录也可被搜到）。
- `中文` → `中文 目录`（basename 前缀）、`中文 目录/空 子目录`、`中文 目录/说明.md`（深度与小写路径排序；编码后的父目录 href）。
- 根目录本身、符号链接目录与归档内部条目不是目录命中（见规范边界）；**内容范围不返回目录行/文件头/文件组**，只有行级 `kind="line"`（见 BRW-10）。

**流式与全量（名称范围不变 + 两范围窗口化 + 名称路径窗口）**：目录命中只出现在名称范围，随全树排名在一**条** NDJSON 流中连续发出；不再有 50 条/页、偏移或游标，`scope=all` 被拒绝为 `invalid_scope`。55 个目录一次请求完整返回（`hit` 连续、末尾 `done`），目录不计 `scannedFiles`，遍历期间每 500 个普通文件一次 `progress`；断开时在下一 walk 入口/发送处停止。**窗口化覆盖名称范围与内容范围**：名称文件/目录行也只渲染视口 ±6 行、固定行高 44/48、DOM 恒定、无选中行；名称行为 `a.gs-item.gs-name-row.gs-file`/`gs-dir`（`id=gs-opt-<index+1>`，无 `.gs-group`/`.gs-section` 包装），视觉、`aria-label`/`data-gs-path`、父目录定位/高亮与记录行为不变；**名称路径窗口**：首可见命中前 12 字符起最多约 160 字符（首可见命中完整保留、可超出 160）、前后 `…`、`<mark>` 可见；`title` 为完整路径（目录带尾 `/`），`aria-label`/`data-gs-path`/`href` 完整，点击省略行仍定位完整行；**显式提交**（Enter/搜索按钮/重试才搜索；输入/清空/切标签零请求零中止不清结果不改记录；旧结果属 `lastScope`/`lastQuery`；下一次显式提交才 abort/替换；关闭未提交草稿/切标签后重开恢复上次真实搜索）；**无键盘选行/无 Enter 打开**（行恒 `aria-selected="false"`、无活动项/无 `aria-activedescendant`；Enter 永远只搜索；行只点击/原生激活定位）；键盘提示统一「Enter 搜索 · Esc 关闭」；空态「输入关键词，按 Enter 或点击搜索图标，搜索文件名或目录名。」。全部已收条目保留在内存 `items` 数组中（无隐藏上限），记录按 `items` 数据快照 + `scrollTop` + 阶段恢复、不重搜（无 `selected`、不再 DOM/HTML 快照）。摘要与窗口 DOM 用 `requestAnimationFrame` 合并（轮询可观测 DOM）。

单元/HTTP 在临时目录动态生成空目录、55 目录、真实 `.zip` 目录、符号链接目录与多根，验证全局排名期望重算、父目录 href、空目录、符号链接/二进制/归档仅名称范围路径命中、目录不计 `scannedFiles`、内容范围无目录行/文件头；浏览器生成 `m-00`..`m-54` 长列表/55 目录与长目录名，验证点击目录行（或原生激活）定位高亮、长路径 12/160 窗口命中可见 + `title` 完整路径、流式暂停 10 条→放行 55 条（「已找到 10 个结果」→「找到 55 个结果」、固定 loading 行、只追加、无停止/继续按钮、一次请求无分页/游标字段）、名称窗口化 DOM 恒定/无选中行、显式提交与零请求零中止、记录恢复（`items` 快照、无 `selected`）；名称范围目录行的路由记录恢复见 BRW-12 浏览器场景；`tests/perf-search.mjs` 的 `small` 根含 `node_modules` 目录命中。

运行：

```bash
cargo test --test unit_browse --locked search::brw_11
node tests/run-feature.mjs BRW-11 --jobs 1
```

规范见 [`docs/features/browse/search/BRW-11.md`](../../../../../docs/features/browse/search/BRW-11.md)。