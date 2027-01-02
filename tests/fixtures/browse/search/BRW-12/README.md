# BRW-12 搜索范围（名称 / 内容）夹具

静态 `root/` 可直接作为 `--root` 启动：`fixture/readme.md`、`tests/fixtures/a.txt`、`docs/guide.md`、`notes.md`。用于验证两条范围与单一 NDJSON 流（内容为行级）的差异：

- **名称范围**（默认；只走路径、全树排名后连续发）：搜 `fixture` → `fixture/`（名称完全匹配，第 1 条）、`tests/fixtures/`（名称前缀）、`fixture/readme.md`、`tests/fixtures/a.txt`（仅路径命中，按 depth/小写路径），共 4 个结果；**不含** `notes.md`（只有内容命中）与 `docs/guide.md`。搜 `内容关键词` → 空流（无 `hit`，直接 `done`），无结果。名称范围视觉/计数/父目录定位不变，但同样窗口化（只渲染视口 ±6 行、无选中行、固定行高 44/48、DOM 恒定；名称行 `a.gs-item.gs-name-row.gs-file`/`gs-dir`，路径 12/160 窗口 + `title` 完整路径、无 `.gs-group`/`.gs-section`；记录按 `items` 数据快照重建（无 `selected`）、不重搜；无选中行/无 `aria-activedescendant`；行只点击/原生激活定位）。
- **内容范围**（行级；按 walk 发现顺序、文件内行号升序、命中即发）：搜 `fixture` → `notes.md` 第 1 行（`fixture 只在内容里。`，`/notes.md?raw=1#L1C1-7`）、`tests/fixtures/a.txt` 第 1 行（`fixture 内容。`，`/tests/fixtures/a.txt#L1C1-7`）共 **2 条行级匹配**，完成摘要「找到 2 条匹配」；**不含**目录行、文件头、`fixture/readme.md`（内容不含）与 `docs/guide.md`。搜 `内容关键词` → `docs/guide.md` 第 1 行（`内容关键词在这里。`，`/docs/guide.md?raw=1#L1C1-5`），摘要「找到 1 条匹配」；名称范围无结果。内容 flat 行整行点击/原生链接激活；无选中行/无选中样式，输入框 Enter 只搜索、不打开行。未超限内容行跳转在源码页为一次性范围目标（落地去 hash、2.4 秒清高亮、刷新不重播；普通 `#L` 行号定位点与文档锚点不变（源码页行号不可点击、无反选）），浏览器覆盖见 BRW-10 `_search-10-ui.mjs`/`_search-10-stream-ui.mjs` 与 SRC-02 `_view-src02.mjs`。
- **没有 `all` 兼容模式**：`scope=all`（及空/未知）→ 400 JSON `invalid_scope`；请求缺省 `scope` 时按 `name` 处理；`cursor` 被忽略，响应无 `items`/`hasMore`/`nextCursor`/`partial`/页大小/偏移；查询长度无上限（无 `query_too_long`）。

单元/HTTP/压测还在临时目录中动态生成：单元/HTTP 的 55 个文件名/内容（名称与内容全量流一次返回、无分页/游标）、120 行级命中、多根前缀与 `scope` 错误、`--max-preview` 小阈值下的 `locate:false` 内容行；`tests/perf-search.mjs` 的 `many` 5,200 文件行级流（无自动停、`progress` 每 500 普通文件、耗时曲线/中断/内存）；浏览器流式 UI 的初始空态新文案（「按 Enter 或点击搜索」）/仅右侧可见「搜索」按钮 `.gs-submit-text`（`action primary`，桌面 40px/移动 44px；左侧 `.gs-submit`/`data-gs-search` 不存在）/键盘提示「Enter 搜索 · Esc 关闭」、显式提交 + 单共享输入 + 每标签各自上次结果页（只打字/清空零请求不中止不清当前结果不改页缓存；名称搜 `fixture` → 切内容（输入框仍 `fixture`）→ 内容搜 `内容关键词` → 切回名称：输入框仍为 `内容关键词`，名称仍显示 `fixture` 的 4 行旧结果；内容页仍是自己的 `内容关键词` 1 行；名称按 Enter 才用当前共享输入替换名称页、内容页保持；切换前后 `input.value` 完全不变；流式中切标签先缓存当前页（N>0 partial 与 0 命中中断页均为 `phase:"interrupted"`）再 abort（切回即恢复自身页：N>0「已找到 N」、0 命中「已找到 0」结果框架，不自动续搜；0 命中中断页由 `_search-10-stream-lifecycle.mjs` 覆盖）；settled/恢复页同样缓存；不按输入词过滤；切换永不自动搜索；下一次 Enter/搜索按钮只清当前页缓存/替换当前页；空输入无动作；两页结果页跨关闭/跳转/路由保留、重开恢复最后停留标签（无页显示该标签空态、不回退另一标签；输入框从恢复页 query 初始化））、无键盘选行/无 Enter 打开/无 `aria-activedescendant`/无选中行、名称长路径窗口 12/160 + `title` 完整路径、内容 flat 行固定三列（桌面 220/56/16、移动 104/40/8；snippet `minmax(0,1fr)`、`.gs-meta display:contents`、文件名右对齐 ellipsis、行号右对齐 tabular）与窗口化、记录/缓存按数据快照恢复（`rows`/`items` + `scrollTop` + 阶段，无 `selected`）、未提交草稿/清空不改变页缓存、恢复后 Enter 重搜、追加不顶/底部固定行/失败整体重试；不提交大文件或生成物。

**测试规模**：本夹具对应 `_search-12-http.mjs`（117 行）+ `_search-12-ui.mjs`（463 行 / 50 断言）→ BRW-12；实际通过数与耗时以`node tests/run-feature.mjs BRW-10 BRW-11 BRW-12 --jobs 1` 的输出为准。

运行：

```bash
cargo test --test unit_browse --locked search::brw_12
node tests/run-feature.mjs BRW-12 --jobs 1
```

规范见 [`docs/features/browse/search/BRW-12.md`](../../../../../docs/features/browse/search/BRW-12.md)。

切换与标签页（2027-01-02 复核 6）：标签 `mousedown` 不抢焦点（焦点环不闪）；切标签先快照当前页（流式已收 N>0 的 partial 与 0 命中中断页都缓存为 `interrupted`；settled/恢复页同样；空页不写）写入 `savedPages[previous]`，流式中再 abort（不自动续搜）；目标页存在即恢复（无请求、无选中、`scrollTop` 保持；不按输入词过滤；partial 为「已找到 N…」、0 命中中断页为「已找到 0…」结果框架无 loading 不自动续搜），否则空态；**输入框在切换前后完全不变**；切换永不自动搜索、名称/内容结果不混；输入/清空零请求不中止不清当前结果；桌面弹窗固定 520px、≤900px 全屏；显式搜索/重试/完成/无结果/失败/取消/切标签/恢复都不改变弹窗高度（无临时 `min-height`、结果区无内联高度）；切范围/恢复不合成选中、恢复名称记录后 Enter 重搜；**两页结果页跨关闭/跳转/路由保留**（`closeSearch` → `persistForReopen`：快照活跃页含 0 命中/N>0 中断页、settled 0 命中/失败，另一页原样保留，`lastScope = session.scope`；活跃标签无页只记录 `lastScope`；`openSearch` 按 `lastScope ?? "name"` 只恢复该标签的 `savedPages` 页，输入框从恢复页 query 初始化；重开恢复最后停留标签（该标签无页则显示该标签空态、不回退另一标签）；整页刷新清空）；新搜索/带查询重试/空查询重试只清当前页；无 `restoreScope`/`session.pages`/`session.lastScope`/`lastSnapshot`/`saveSnapshot`；由 `_search-12-ui.mjs`/`_search-10-ui.mjs`/`_search-10-stream-lifecycle.mjs`/`_search-10-stream-ui.mjs` 覆盖；名称长路径窗口 12/160 与无选中行见 BRW-10/11；内容行 `href` 带命中范围与源码页局部高亮见 BRW-10/SRC-01/SRC-02；超 `--max-preview` 的内容行打开普通文件页不定位（`locate:false`；Markdown/文本/源码为轻量源码页、不渲染 `.markdown-body`，HTML/XHTML 为原始文档）见 BRW-10/SRC-03。
