# BRW-11 搜索目录名夹具

静态 `root/` 可直接作为 `--root` 启动：`docs/guide.md`、`docs/features/a.txt`、`top.md`、中文目录 `中文 目录/说明.md`。静态夹具只保留小文件；**空目录**（`docs/empty/`、`中文 目录/空 子目录/`）、长列表/全量流用的 55 个目录（`m-00`..`m-54`，含远端 `m-35` 用于滚动定位）、真实 ZIP 容器、符号链接目录与多根临时根都在测试临时副本/临时目录中现场生成，不提交空目录或生成物。

静态样例查询（名称范围按全局排名流式返回，目录与文件同池）：

- `docs` → 依次 `docs`（basename 完全匹配）、`docs/empty`、`docs/features`、`docs/guide.md`（同为 depth 2、按小写路径）、`docs/features/a.txt`（depth 3），共 5 个结果；目录名与文件路径命中同一排名，目录行只定位到父目录。
- `empty` → 仅 `docs/empty` 目录命中（空目录也可被搜到）。
- `中文` → `中文 目录`（basename 前缀）、`中文 目录/空 子目录`、`中文 目录/说明.md`（深度与小写路径排序；编码后的父目录 href）。
- 根目录本身、符号链接目录与归档内部条目不是目录命中（见规范边界）；**内容范围不返回目录行/文件头/文件组**，只有行级 `kind="line"`（见 BRW-10）。

**流式与全量（名称范围不变 + 两范围窗口化 + 名称路径窗口）**：目录命中只出现在名称范围，随全树排名在一**条** NDJSON 流中连续发出；不再有 50 条/页、偏移或游标，`scope=all` 被拒绝为 `invalid_scope`。55 个目录一次请求完整返回（`hit` 连续、末尾 `done`），目录不计 `scannedFiles`，遍历期间每 500 个普通文件一次 `progress`；断开时在下一 walk 入口/发送处停止。**窗口化覆盖名称范围与内容范围**：名称文件/目录行也只渲染视口 ±6 行、固定行高 44/48、DOM 恒定、无选中行；名称行为 `a.gs-item.gs-name-row.gs-file`/`gs-dir`（`id=gs-opt-<index+1>`，无 `.gs-group`/`.gs-section` 包装），视觉、`aria-label`/`data-gs-path`、父目录定位/高亮与记录行为不变；**名称路径窗口**：首可见命中前 12 字符起最多约 160 字符（首可见命中完整保留、可超出 160）、前后 `…`、`<mark>` 可见；`title` 为完整路径（目录带尾 `/`），`aria-label`/`data-gs-path`/`href` 完整，点击省略行仍定位完整行；**显式提交 + 标签页独立结果页**（Enter/左侧图标/右侧可见「搜索」/重试才搜索；输入/清空零请求不中止不清当前结果不改页缓存；切标签先快照当前页（含流式已收 N>0 的 partial）写入 `session.pages`/`savedPages`，流式中再 abort（不自动续搜）；切回且缓存 query===当前输入 trim 时恢复名称页自身结果（无请求、无选中、`scrollTop` 保持；partial 为「已找到 N 个结果」无 loading 不自动续搜）否则空态并保留草稿；切换永不自动搜索；新显式搜索/空查询重试只清当前页；两页结果页跨关闭/跳转/路由保留，重开恢复活跃标签页（活跃标签有旧缓存页即恢复该页，即使当前显示空态；仅活跃标签无旧缓存页才回退另一页））；**无键盘选行/无 Enter 打开**（行恒 `aria-selected="false"`、无活动项/无 `aria-activedescendant`；Enter 永远只搜索；行只点击/原生激活定位）；键盘提示统一「Enter 搜索 · Esc 关闭」；空态「输入关键词，按 Enter 或点击搜索，搜索文件名或目录名。」；右侧可见主按钮 `.gs-submit-text`（`action primary`，40/44px、文字「搜索」）。全部已收条目保留在内存 `items` 数组中（无隐藏上限），记录/缓存按 `items` 数据快照 + `scrollTop` + 阶段恢复、不重搜（无 `selected`、不再 DOM/HTML 快照）。摘要与窗口 DOM 用 `requestAnimationFrame` 合并（轮询可观测 DOM）。

单元/HTTP 在临时目录动态生成空目录、55 目录、真实 `.zip` 目录、符号链接目录与多根，验证全局排名期望重算、父目录 href、空目录、符号链接/二进制/归档仅名称范围路径命中、目录不计 `scannedFiles`、内容范围无目录行/文件头；浏览器生成 `m-00`..`m-54` 长列表/55 目录与长目录名，验证点击目录行（或原生激活）定位高亮、长路径 12/160 窗口命中可见 + `title` 完整路径、流式暂停 10 条→放行 55 条（「已找到 10 个结果」→「找到 55 个结果」、固定 loading 行、只追加、无停止/继续按钮、一次请求无分页/游标字段）、名称窗口化 DOM 恒定/无选中行、显式提交与零请求（输入/清空不中止不清当前结果）、标签页独立结果页/流式中切标签缓存已收 partial/两页跨关闭保留、记录恢复（`items` 快照、无 `selected`）；名称范围目录行的路由记录恢复见 BRW-12 浏览器场景；`tests/perf-search.mjs` 的 `small` 根含 `node_modules` 目录命中。

**测试规模与证据（2027-01-01 复核 4 冻结）**：本夹具对应 `_search-11-http.mjs`（143 行、贡献 28 断言）+ `_search-11-ui.mjs`（410 行 / 40 断言，本轮无改动）→ BRW-11 **68 passed / 0 failed**；release 二进制 2027-01-01 04:29:56；`node tests/run-feature.mjs BRW-10 BRW-11 BRW-12 --jobs 1` 三次干净复跑（180.5s / 180.6s / 181.2s）→ BRW-10 312 / BRW-11 68 / BRW-12 73，合计 **453 passed / 0 failed / 0 zero-assertions**。证据：[最终实现证据](../../../../../docs/testing/evidence/2027-01-01/search-line-streaming/final/README.md)（`build.mjs` 2811 行；**85/85 checks、74 张截图**＝桌面 69 + 移动 5；稳定性复跑 85/85；`generatedAt` 04:49:56 +08；本轮新增 62–74 共 13 张、旧 43/44/60/61 替换）。标签页重开恢复判定（`restoreScope` 只看 `savedPages` 是否存在；活跃标签有旧缓存页即恢复该页，即使当前显示空态；「当前为空态但仍有旧 `savedPages` 页」子分支由实现/源码契约固定、最终证据检查 31 覆盖）见 BRW-10/12 规范已知边界。

运行：

```bash
cargo test --test unit_browse --locked search::brw_11
node tests/run-feature.mjs BRW-11 --jobs 1
```

规范见 [`docs/features/browse/search/BRW-11.md`](../../../../../docs/features/browse/search/BRW-11.md)。