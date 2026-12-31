# 行级流式搜索 + JetBrains 行布局 + 搜索记录保留 — 2027-01-01

> **复核修正 1（2027-01-01，用户反馈）**：① 搜索框 Enter 改为**搜索动作**——命中不再自动选中；默认 Enter 立即重搜当前查询、不跳页；仅 ↑/↓ 明确选中后 Enter 打开；恢复记录的历史选中行仅显示，Enter 仍搜索。② 内容行三列改为**固定列宽表格布局**——桌面 片段 1fr / 文件名 220px / 行号 56px + gap 16px；移动 104/40/8；片段列跨行等宽，长文件名在列内省略、`title` 保留完整路径。**零文案变化**；同步集成测试、证据（53/53、41 张）、源码契约（74 项）与规范（1702 分支行）。详见 §1.10、§4.4。
>
> **复核修正 2（2027-01-01，用户反馈）**：① 搜索只由 **Enter / 点击搜索图标**（及失败重试）发起；输入、清空、切「名称/内容」**不发请求、不中止当前流、不清旧结果、不改记录**；下一次显式搜索才中止旧流并替换；旧结果属 `lastScope/lastQuery`，标签/草稿只决定下一次搜索；关闭未提交草稿/切标签后重开恢复上一次真实搜索。② **去掉 ↑↓ 选中与 Enter 打开**：无 `selected`/`aria-activedescendant`/记录选中/选中行/选中 CSS；Enter 永远只搜索；行只点击（或原生链接激活）打开。③ **长文件名命中可见**：名称行路径改为命中窗口（首命中前 12 字符、≤160、首命中完整可扩展、前后 `…`）+ 完整路径 `title`；点击父目录定位不变。④ **文案**：空态「输入关键词，按 Enter 或点击搜索图标，搜索文件名或目录名。/ …文件内容。」、键盘提示「Enter 搜索 · Esc 关闭」、左侧放大镜改为可点搜索按钮 `.gs-submit`（`aria-label`/`title` 搜索）。详见 §1.11、§4.5。
>
> 上一批（命中精确跳转 + 切范围稳定性，`78605f2`/`300fc40`）见 [`2027-01-01-search-jump-and-switch.md`](2027-01-01-search-jump-and-switch.md)。本批接续“不自动停的流式搜索 + 搜索记录保留”的需求，并按用户最终确认把结果模型改为**行级流式 + JetBrains 行布局（左片段 / 右文件名+行号）+ 两范围窗口化 + 去掉搜索侧限制**；索引方案按用户决定暂缓。

## 1. 需求与决策

1. **单一流式 API，不保留多版本**：`/_search` 仅返回一条 `application/x-ndjson` 流：`hit` / `progress`（每 500 个普通文件）/ `done`（`stop:"complete"`、`scannedFiles`、`tookMs`）/ `error`；`scope` 缺省 `name`，`all`/空/未知 → JSON 400 `invalid_scope`；`cursor` 忽略；错误信封仅 `empty_query`/`invalid_query`/`invalid_scope`；HEAD 成功 NDJSON 头 + `Content-Length: 0` 空体不扫描、错误 JSON 400 头。删除分页 JSON、`hasMore`/`nextCursor`、`v2` 游标、`invalid_cursor`、`scope=all`、`MAX_FILES_SCANNED=5000`、`TIME_BUDGET_MS=3000`、`MAX_RESULT_FILES=50`、`partial/stop=files|time`、`cursor.rs`。
2. **内容范围行级流式**：内容 `hit` 为**一行一条**：`{kind:"line", path, line, text, href, locate}`；`text` 是完整显示物理行（去行尾 `\r`、保留缩进/空白、不 trim、不截断）；文件内按行号升序、文件按 walk 顺序（每层按文件名字典序）、命中即发。`href`：未超 `--max-preview` 时为源码页 + `#L<n>C<start>-<end>`（首次命中，1 基含首尾，含前导空白；Markdown/HTML/XHTML 用 `?raw=1`）；**超过 `--max-preview`** 时为普通文件页（无 `?raw=1`、无 `#L`）、`locate:false`（打开文件、不定位）。名称范围不变：`{kind:"file"|"dir", path, href, pathMatch, lineCount:0, lines:[]}`，全树排名后连续发。
3. **去掉搜索侧限制（用户明确批评“私自加限制”）**：删除查询 100 字符、单文件 2MiB、每文件 200 行、片段 240 字符与 `query_too_long`；查询长度/文件大小/每文件行数/行文本长度/结果数均无上限；不再因大小跳过文件。内容候选规则保留：归档容器/图片/音视频/PDF/已知二进制不读内容；未知扩展名/无扩展名嗅探 512B；UTF-32 BOM 跳过。大文本**分块流式解码**：先读首窗 64KiB 一次检测编码（BOM → UTF-16 启发 → UTF-8 → chardetng），再用 `encoding_rs` 增量解码、按 `\n` 切行去行尾 `\r`；长行/多字节/UTF-16 代理对/CRLF 可跨块；内存只保留当前行 + 64KiB 级解码缓冲。
4. **轻量源码页保持现状、搜索端决定“打开模式”**（用户确认）：超过 `--max-preview` 的文件，内容行 `href` 给普通文件页（Markdown → 渲染预览、HTML → 渲染页、文本/源码 → 轻量源码页顶部），不定位；行 item `locate:false`，无障碍标签「打开 {path}（仅打开文件）」、`title`「{path}（文件过大，仅打开文件）」；未超限仍精确定位 + 范围高亮。轻量页不新增行锚点/定位能力、不“返回不支持”。`--max-preview=0` 视为不限制 → 仍定位。
5. **JetBrains 行布局 + 窗口化（内容与名称两个范围）**：内容每条匹配一行：左侧片段（命中 `<mark>`，沿用 `warning-container`/`on-warning-container`）、右侧 `文件名  行号`（完整路径在 `title`）；整行点击；无文件头/无展开收起/无 200 行提示。行高 44px（≤600px 为 48px，CSS 变量 `--gs-flat-row-h`）；**内容行固定三列**（见 §1.10）：`minmax(0, 1fr) var(--gs-flat-file-col) var(--gs-flat-line-col)` + 固定 `column-gap`（桌面 220/56/16、≤600px 104/40/8），片段列恒为剩余宽度，文件名右对齐列内省略（`title` 完整路径）、行号右对齐 `tabular-nums`，`.gs-meta` 保留包装并 `display:contents`；每行 1px `outline-variant` 分隔线、hover `surface-container-highest`（无行选中态）；片段用应用正文字体 13px/20px（与现有内容行一致，不引入新字体/配色/圆角/动效）。**两个范围都只渲染视口 ±6 行 + 选中行**（`SEARCH_FLAT_BUFFER=6`），列表高度 = total × 行高，`flex: 0 0 auto`，`overflow-anchor: none`；追加只增数据/total/高度/计数（摘要与窗口 rAF 合并，首条/选中/finish/恢复/scroll/resize 同步 flush），不重建未变窗口、不移动已有行、不自动滚底。显示窗口取首命中前 24 字符起最多约 280 字符（`SEARCH_SNIPPET_BEFORE=24`/`SEARCH_SNIPPET_CHARS=280`，`…` 省略）——仅展示窗口，完整行数据保留、打开源码可见全部。名称范围文件/目录行视觉/图标/`data-gs-path`/aria-label/父目录定位不变（无右侧列、无 `.gs-group`/`.gs-section` 包装、无选中）；长路径按首命中前 12 字符、≤160 的窗口显示（首命中完整可扩展、前后 `…`），`title`/aria/data 保留完整路径。
6. **搜索记录保留（v1 仅内存，两范围数据快照）**：内容 `rows`（完整行数据）/名称 `items` + `total` + `scrollTop` + `phase`（done/interrupted/failed；**无 `selected`**）；只保存**上一次真实搜索**（`lastScope/lastQuery/view`）：草稿词、清空、切标签不覆盖记录；下一次显式搜索/重试开始时才替换。跳转、Esc、关闭按钮、遮罩、路由变化都保存；重开恢复不自动重搜；恢复先设 total/列表高度、再设 scrollTop、再渲染；中断记录「已找到 N 条匹配/个结果」且无 loading 行；完成「找到 N 条匹配/个结果」；部分失败保留行 + 底部失败行；0 命中 done → 无结果、failed → 整块失败；流式中 0 命中不保存；空查询重试清记录；整页刷新不保留。
7. **其余流式交互**：无遮罩、无整块「正在搜索…」、无停止按钮；摘要「已找到 N 条匹配/个结果」→「找到 N 条匹配/个结果」；底部固定 loading（列表滚动区外、键盘提示之上）；点任意结果中断并导航；重试 = 整体重来（当前活动标签+输入，清空回 0、新流、不续传不合并、焦点回输入框；空查询重试清记录回空态）；**无 300ms 防抖/无 input 监听**；**只有 Enter / 搜索图标按钮（及重试）发起搜索**；输入/清空/切标签零请求、不中止流、不清结果；空态/无结果/失败/重试/移动端/深色/打印/减动效沿用；输入框不再有 `maxlength`；标签 mousedown 不抢焦点、流式/加载态保持面板高度。
8. **索引暂缓**（用户：加索引更复杂，先做行级流式）：IDEA 式 trigram 预筛索引留待后续；本批实测仓库根（约 7.6 万文件）名称 0.2–0.5s、内容全量 5–9s、首条命中 28ms（`mirador`），无自动停。
9. **原型迭代（用户反馈）**：① 初版片段用代码字体 Roboto Mono + 无行分隔线 → 用户反馈“字体奇怪、行边界不清”；改为应用正文字体（与现有内容行一致）、加 1px 行分隔线、行高 40→44（移动 48）、文件名加重/行号变淡、等 `document.fonts.ready` 后截图。② 用户提醒“文件搜索太多也会卡”→ 名称范围也接入窗口化，两范围都用数据快照恢复。
10. **用户复核修正 1（2027-01-01；复核 2 已取代其中 ↑↓ 选中/Enter 打开模型，见第 11 条）**：① **Enter = 搜索**：用户反馈在搜索框按 Enter 跳到页面而非搜索。根因是旧版首条命中自动选中 + Enter 打开选中行；现改为：命中/追加/完成/失败/重试均不自动选中（`selected=-1`、无 `aria-activedescendant`）；输入框 Enter 在无显式选中时立即 `startRequest(session, query, true)` 重搜当前查询（300ms 防抖等待期间也立即发起；完成态/恢复记录同样重搜；空查询无动作），不跳页；只有本次以 ↑/↓ 明确选中（`explicitSelection=true`；从无选中 ↓→第 1 行、↑→末行）后 Enter 才打开选中行；恢复记录的选中行仍显示（保留 `aria-activedescendant`）但 `explicitSelection=false`，先按 Enter 仍搜索，重新 ↑/↓ 后才打开；新查询/清空/切范围/重试/Enter 重搜均重置。② **内容行固定三列**：用户反馈三列未固定、文件名/行号长度会挤片段列。现用 CSS Grid 固定表格列：`minmax(0,1fr) var(--gs-flat-file-col) var(--gs-flat-line-col)` + 固定 `column-gap`；桌面 file 220px / line 56px / gap 16px（行 padding 左 18/右 16），≤600px file 104px / line 40px / gap 8px（padding 12/10）；片段 1fr 跨行等宽；`.gs-meta` 保留 DOM/ARIA 包装并 `display:contents` 让两个子列成为网格项；文件名右对齐、列内 ellipsis（`title` 保留完整相对路径）、行号右对齐 `tabular-nums`；行高 44/48、1px 分隔、正文字体、配色/选中不变。**零文案变化**（键盘提示保留原文）；原型 9 张为确认前方向图，本轮为反馈修正，新增实现后截图 35–41。
11. **用户复核修正 2（2027-01-01，本轮追加）**：① **唯一搜索入口 + 不打断当前流**：用户指出“只有按回车或点搜索按钮才搜索；流式中改词切标签不要终止；清空也不终止”。现改为：删除 `SEARCH_DEBOUNCE_MS`/timer/`input` 监听；输入、清空、切标签只改输入/active tab（空态时更新空态文案/占位符），**不发请求、不 abort、不清结果、不改记录**；旧流继续追加；下一次 Enter/搜索按钮（或失败重试）才 abort 旧流并以当前 active scope + 当前输入从 0 搜索；关闭/Esc/遮罩/点结果/路由变化仍按会话结束中断并保存。旧结果属 `lastScope/lastQuery`，active tab/草稿只决定下一次搜索（流式中可暂时不一致）。② **去掉 ↑↓ 选中与 Enter 打开**：删除 `selected`/`explicitSelection`/`syncSelection`/`selectResultRow`/`aria-activedescendant`/记录 selected/窗口选中行/选中 CSS；行固定 `aria-selected=false`；Enter 永远只搜索（空查询无动作），Arrow 键不选行；行只点击（或原生链接激活）打开；恢复无选中。③ **长文件名命中可见**：用户反馈长路径结果看不到匹配位置（mark 在省略号外、无 title）。名称行改为命中窗口：首命中前 12 字符、≤160 字符（首命中完整可扩展）、前后 `…`、命中 `<mark>` 必在可视区；`title` 完整路径、aria/data 完整；点击仍打开父目录并定位；内容保持 24/280。④ **搜索按钮与文案**：左侧放大镜改为真实 `<button class="gs-submit">`（视觉不变、32×40 热区、hover/focus、aria/title「搜索」、点击与 Enter 共用 `submitSearch`、焦点回输入）；空态改「输入关键词，按 Enter 或点击搜索图标，搜索文件名或目录名。/ …文件内容。」；键盘提示改「Enter 搜索 · Esc 关闭」；清空（×）只清文字，不中止/不清结果，空词 Enter/点搜索无动作。

## 2. 流程（索引预检）

- `node tools/arch-index/preflight.mjs --feature BRW-10 --query 'streaming search ndjson stream abort progress hit done session persistence restore retry' --path src/server/search.rs --path src/server/search/scan.rs --path web/src/global-search/index.ts --path web/src/global-search/view.ts --no-ccc` → 日志 `.logs/preflight-streaming.out`；feature BRW-10 命中规范/夹具/单元/集成，impact 给出 `src/server/search.rs` 定义符号与 `web/src/global-search/index.ts` 反向依赖；落点明确且 feature/impact 已给候选，按规则 `--no-ccc`（日志记录 skipped）。
- 复核修正前再次预检：`node tools/arch-index/preflight.mjs --feature BRW-10 --query 'global search input enter key selection fixed columns' --path web/src/global-search/index.ts --path web/src/styles/search.css --no-ccc` → impact 命中 `web/src/global-search/index.ts`（37 处引用）、`web/src/global-search/view.ts`、`web/src/styles/search.css` 等；落点明确，`ccc search` 按规则跳过并记录于 `.logs/workflow-usage.log`。
- 复核 2 前预检：`node tools/arch-index/preflight.mjs --feature BRW-10 --query 'explicit search submit enter button remove keyboard selection abort streaming long filename match' --path web/src/global-search/index.ts --path web/src/global-search/view.ts --path web/src/styles/search.css --no-ccc` → impact 命中 `index.ts`/`view.ts`/`search.css`；已知落点，`ccc search` 跳过并记入 `.logs/workflow-usage.log`。
- 本批在既有流式实现上二次改造：先按用户确认做原型（`.logs/prototype/search-line-streaming/`，归档到证据 `prototype/`）→ 后端行级/去限制/分块 → 前端 flat 窗口化/数据快照 → 规范/夹具 → 集成测试/证据 → 全量验收。
- 相邻范围：打开侧轻量源码页按用户决定保持现状（不改 `source.rs`/`source.ts`）；源码页既有范围高亮/21px 行盒/软换行/分块回归通过。

## 3. 改动映射

**后端**
- [`src/server/search.rs`](../../../src/server/search.rs)：`search` 传 `max_preview` 给 `run_scan`/`stream_content`；`ChannelSink::hit(&StreamHit)`；`hit_item` → `entry_item`（名称不变）/`line_item`（行 item、`href` 判定、`locate`）；常量 `PROGRESS_EVERY_FILES=500`、`STREAM_BUFFER=16`；无 `MAX_*`/`query_too_long`。
- [`src/server/search/scan.rs`](../../../src/server/search/scan.rs)：`StreamHit { Entry(ScanHit), Line(LineHit) }`、`LineHit { path, class, line, text, match_start, match_end, locate }`、`StreamSink::hit(&StreamHit)`；`stream_content(root, query, max_preview, sink)` 逐文件逐行 emit（walk 顺序、文件内升序、命中即发、sink 断开/回调 false 立即停）；`stream_names` 不变；文件大小取自 walk 元数据决定 `locate`。
- [`src/server/search/text.rs`](../../../src/server/search/text.rs)：`stream_lines(path, class, on_line)` 分块流式解码（`encoding::detect_prefix` 首窗 64KiB 一次检测、`new_decoder_with_bom_removal` + `decode_to_string`、`drain_lines` 切行去 `\r`、`OutputFull` 扩容；候选/嗅探/UTF-32/归档/媒体/PDF/二进制规则保留；无整读、无大小/行数/行长上限）。
- [`src/server/search/snippet.rs`](../../../src/server/search/snippet.rs)：只保留 `first_match`（完整显示行、含前导空白、Unicode 小写、映射回原字符 0 基 span）；删除 240 字符居中片段。
- [`src/server/search/query.rs`](../../../src/server/search/query.rs)：删除 `QueryTooLong`/`query_too_long`/100 字符上限；`SearchScope` 仅 name/content，缺省 name、all→invalid_scope。删除 `src/server/search/cursor.rs`；`src/server/http.rs` 的 NDJSON HEAD 响应沿用。

**前端**
- [`web/src/global-search/view.ts`](../../../web/src/global-search/view.ts)：统一窗口化 `.gs-list.gs-flat-list` + `--gs-flat-row-h` 44/48、`SEARCH_FLAT_BUFFER=6`、`readRowHeight`/`visibleIndices`/`renderWindow`（只增删视口 ±6 行、**无选中行**、resize 保持 scrollTop）；`buildFlatRow`（片段窗口 24/280、固定三列、`locate` aria/title、分隔线）；`buildNameRow`（图标 + 路径命中窗口 12/160：首命中完整可扩展、前后 `…`、`title`/aria/data 完整路径、点击定位；无 group/section）；新增 `.gs-submit` 搜索按钮（`aria-label`/`title`「搜索」）；`appendStreamHit` 逐条 push + rAF 合并；`finishStream`/`restoreWindow` 底部行显隐后立即 `renderWindow`；`renderContentRestore`/`renderNameRestore` 数据快照重建（无 selected）；删除 `selectResultRow`/选中行/旧 `appendHighlighted`/↑↓ 与 Enter 打开文案；`SEARCH_COPY` 新空态与「Enter 搜索 · Esc 关闭」。
- [`web/src/global-search/index.ts`](../../../web/src/global-search/index.ts)：**显式提交模型**：删除 `SEARCH_DEBOUNCE_MS`/timer/`input` 监听/`onInput`；`submitSearch` 由 Enter 与 `.gs-submit` 点击共用；`switchScope` 只改 active `scope`+`applyScope`（空态时重绘空态文案），不搜索/不 abort/不清 `lastSnapshot`；`startRequest` 仅在 Enter/按钮/重试调用（abort 旧流、`lastScope=scope`、`query=当前输入`）；`lastScope/lastQuery/view` 表示当前展示的搜索，`scope` 表示下一次搜索；`settleSuccess` 0 命中按 `lastScope` 渲染；`snapshotResults` 只取 `lastScope/lastQuery`（草稿/切标签不入记录）；`restoreSearch` 无选中；删除 `selected`/`explicitSelection`/`syncSelection`/全部 `aria-activedescendant` 与旧 Enter/Arrow 分支；关闭/Esc/遮罩/点结果/路由仍中止并保存。
- [`web/src/styles/search.css`](../../../web/src/styles/search.css)：窗口化布局（`.gs-list` 相对定位/`flex:0 0 auto`/`overflow-anchor:none`、`.gs-flat-list` 变量 `--gs-flat-row-h` 44/48、`--gs-flat-file-col` 220/104、`--gs-flat-line-col` 56/40、`--gs-flat-col-gap` 16/8；`.gs-flat-row` 网格 `minmax(0,1fr) var(--gs-flat-file-col) var(--gs-flat-line-col)`/1px 分隔线/片段正文字体；`.gs-meta display:contents`；文件名/行号右对齐、省略/tabular；`.gs-name-row` 单行 ellipsis；移动 48px）；新增 `.gs-submit`（32×40 热区、`margin:0 -6px` 保持放大镜位置、hover/focus 沿用现有 token）；删除行选中态规则；无新增字体/配色。

**测试/契约/压测**
- 单元：`tests/unit/browse/{search.rs,_search_streaming.rs,_search_dir_hits.rs,_search_scopes.rs,_search_limits.rs,common.rs}`、`tests/unit/security/{sec_05*,sec_08*}` 沿用；`tests/unit/ui/shell/ui_03_scroll.rs` 的旧搜索 token 黑名单在按钮 class 改名 `gs-submit` 后恢复通过（unit_ui 80/0）。
- 集成：`tests/integration/browse/_search-10-ui.mjs`（600 行/53 断言；基础 UI、搜索按钮 32×40/aria/title/点击、空态与提示新文案、无选行、长路径窗口、点击定位、390/320）、`_search-10-stream-ui.mjs`（1415 行/110 断言；显式提交生命周期、窗口化与恢复、中断/失败/重试、`locate:false` 打开模式、2,400 行规模、固定三列、移动端）、`_search-11-ui.mjs`（401 行/40 断言；55 目录、Enter 重搜、长目录路径、390）、`_search-12-ui.mjs`（360 行/35 断言；切标签不搜/不中止、键盘仅切标签、恢复无名选中、390/320）、`_search-probe.mjs`（508 行；快照/无选中窗口/搜索按钮 helpers）；HTTP、`_search-ndjson.mjs`、`search.mjs` 未改；`_search-10-pages.mjs` 保持删除。当前 BRW-10/11/12 断言 **283/68/58 = 409**。
- 压测：[`tests/perf-search.mjs`](../../../tests/perf-search.mjs) 沿用；本批重跑日志 `final/perf-search.log`（见 §4.1/§4.2）。
- 跨层契约：[`tests/check-source-contracts.mjs`](../../../tests/check-source-contracts.mjs) BRW-10 现 7 项（分组 `explicit submit`）：服务端无限制/NDJSON/行 item/分块、分页游标预算 all 移除、增量读取/旧文案移除、固定三列 220/56/16 与 104/40/8 + `.gs-meta display:contents`、两范围窗口化（含 `SEARCH_NAME_BEFORE=12`/`SEARCH_NAME_CHARS=160`/`appendNamePath`/名称行完整 title/无选中行），以及新两项 `client searches only on explicit Enter or search-button submit; typing and tab switches never search or abort`、`Enter always submits a search; there is no keyboard row selection or Enter-opens-row path`；共 **74 项**。
- 证据：[`docs/testing/evidence/2027-01-01/search-line-streaming/final/build.mjs`](../evidence/2027-01-01/search-line-streaming/final/build.mjs) 重写为 **60 项检查 / 49 张截图**（桌面 45 + 移动 4），覆盖显式提交、搜索按钮、流不中止与下一次搜索才 abort、无键盘选行、长路径窗口/定位、固定三列、失败重试、打开模式等；见 §5。

**规范/文档/证据**
- 规范：[`BRW-10`](../../features/browse/search/BRW-10.md)/[`BRW-11`](../../features/browse/search/BRW-11.md)/[`BRW-12`](../../features/browse/search/BRW-12.md) 重写显式搜索/无键盘选行/长路径窗口/记录语义/文案；`BRW-04`、`SRC-03`（超限 Markdown 进轻量源码页）、`docs/architecture.md` 同步；[`docs/features/README.md`](../../features/README.md) 重建（**1703 分支行** / 96 功能 / 96 场景）。
- 夹具/说明：`tests/fixtures/browse/search/{BRW-10,BRW-11,BRW-12}/README.md`、[`tests/README.md`](../../../tests/README.md)。
- 证据：[`evidence/2027-01-01/search-line-streaming/`](../evidence/2027-01-01/search-line-streaming/)（原型 9 张 + 实现后 49 张 / 60 项检查、9 项文案对照、压测日志、全量摘要）。

## 4. 验证

### 4.1 定向（真实 release 二进制 / 真实 Chrome）

- `cargo test --test unit_browse --locked` → **98 passed / 0 failed**；`unit_security` **32 passed / 0 failed**；`unit_ui` **80 passed / 0 failed**；`cargo fmt`/`cargo clippy --all-targets --locked -- -D warnings` 通过。
- `node tests/run-feature.mjs BRW-10 BRW-11 BRW-12 --jobs 1` → BRW-10 **283/0**、BRW-11 **68/0**、BRW-12 **58/0**（409 assertions，**165.9s**；干净复跑 164.8/164.9s 一致；03:24 二进制）。覆盖：显式提交（输入/清空/切标签零请求、不中止、不清旧结果；下一次 Enter/搜索按钮才 abort 并替换；关闭未提交草稿/切标签后恢复上次真实搜索）、无键盘选行/无 aria/Enter 永搜索、搜索按钮（32×40/aria/title/焦点回输入/空词无动作）、长路径窗口（12/160、首命中完整含 >160 查询、mark 可视、title 完整、点击父目录定位，1440+390）、两范围窗口化（2,400 行约 18 行、120 名称行、窗口=视口±6 无选中）、固定三列（桌面 220/56/16、移动 104/40/8、片段等宽、列边界一致、长名省略、行号 1/250/1000、无选中几何变化）、记录/失败/重试/0 命中/`locate:false`/`--max-preview=0`/移动 390/320。
- `node tests/check-source-contracts.mjs` → **74 checks OK**；`check-feature-map` → **1703 分支行** / 96 功能 / 96 场景；`check-css-baseline` 18 / 596；`check-code-standards` 生产 204 / 测试 305 / 生产函数 **2525**，超限 0；`check-doc-links` 最终 **3211**。
- `MIRADOR_PERF_NO_BUILD=1 node tests/perf-search.mjs` → 通过；`summary: small content hits=268 (huge>2MiB=true lateAfter2MiB=true multilineLines=260) scanned=1006 events=271 firstHit=4ms total=52ms tookMs=46; small name hits=3 firstHit=2ms total=2ms; dirs=2 contentDirs=0; many content hits=5200 scanned=5200 events=5211 firstHit=5ms total=162ms tookMs=160 progressMs=[20,37,53,67,80,94,110,127,141,156]; many name hits=5200 firstHit=6ms total=32ms; abort hits=5 abortAfter=4ms healthHits=268; longQueryEvents=3; rss=191.8MB nodeRss=99MB`（日志 `final/perf-search.log`）。
- 证据 `node docs/testing/evidence/2027-01-01/search-line-streaming/final/build.mjs` → **60/60 checks passed；49 张截图**（桌面 45×1440×900 + 移动 4×390×844：`24-name-long-path-mobile.png`、`25-name-long-query-mobile.png`、`48-fixed-columns-mobile.png`、`49-mobile-streaming.png`；二进制 03:24:42、generatedAt 03:25:35；真实 release + 真实 Chrome + 临时根；`flow-probe.js` 只控制真实 NDJSON 字节交付/截断，不改事件、不注入 DOM）。关键实测：**显式提交**——空态输入/切标签 0 请求；暂停流收到 5 条后改草稿、清空、切「名称」，旧流仍 `paused=true/aborted=false`、5 行内容结果保留、`activeTab=名称`、path `/`，请求仍 1；下一次 Enter 才使旧流 `aborted=true/deliveredAtAbort=5/readerCancelled=true/done=false` 并启新请求（content→name）；**搜索按钮**——BUTTON/type=button、`aria-label`/`title`=搜索、32×40、图标 20×20、输入框左侧、点击焦点回输入、空词无动作；**无键盘选行**——ArrowDown/Up 后 selectedId/active 空、无 aria-activedescendant、选中行 0、行背景透明、scrollTop 不变、无请求；**长路径**——249 字符名显示 162 字符窗口（`…`+12 字符+119.03×18 的命中 token 完整在 658×20 path 内+其余+`…`，markIndex 13），170 字符查询窗口扩展到 180 保持首命中完整（mark 1328px 宽、起点在 path 内，尾由 CSS 裁剪），title/aria/data 完整，点击 `.dir-row.is-return` 完整名在视口；390 下 mark 119×18 在 338px path 内、无溢出；**窗口/回归**——3000 行窗口 18/24/24/25/19、`listHeight` 52,800→96,800→132,000、JS 堆 1.36→2.41→2.61→2.71→3.47→3.63MB；名称 304 结果 19/25/19 行；2,400 行宽泛约 18 行；内容/名称追加不顶、记录恢复（无选中、窗口 5..29 共 25 行、scrollTop 500、无新请求）、失败/重试（整块 + truncate/errorEvent/network 部分失败）、0 命中、`locate:false`/轻量页/`--max-preview=0`、点击中断（abortAt 709ms、delivered 5、21px 带/47px 命中）、固定三列（376/220/56 与 208/104/40、spread 0、gap 16/8、padding 18/16 与 12/10）均通过。
- 额外冒烟（lead）：临时根 **13/13**（输入/清空/切标签零请求；搜索按钮；Enter 只搜索不跳页；Arrow 不选行；长路径 12/160 在桌面/390 命中可见、title 完整、点击定位；记录恢复；清空不中止）；仓库根 76k 文件 **4/4**（内容 `mirador` 流式中改词+切「名称」：旧流继续增长、无 abort/新请求、`已找到 N 条匹配` 保持；下一次点搜索按钮才 abort 并搜活动名称范围）。

### 4.2 压测（真实数据）

**A. 仓库根（约 7.6 万文件，含本批证据/测试资产；release 二进制）**

| 场景 | 首条命中 | 总耗时 | 结果 / 扫描 | 备注 |
|---|---|---|---|---|
| 名称 `zzzznotfound`（0 命中） | — | 532ms | scanned 76,076 | 全树只读元数据（76k 文件） |
| 名称 `search` | — | 218ms | 625 命中 | 全树排名后连续发 |
| 内容 `zzzznotfound`（0 命中） | — | 9,334ms | scanned 76,076 | 读完全部文本候选（含 >2MiB 文件；无自动停） |
| 内容 `mirador` | 28ms | 5,297ms | **14,727 行命中** / 76,076 | 行级流（同一文件多行）；152 progress |
| 客户端 300ms 断开（内容 `zzzznotfound`） | — | 2 行后停止 | — | 后续名称查询 251ms；服务端继续健康 |

- 本批**后端未改**，仓库根上表沿用同一搜索后端的上一轮实测；本机名称约 0.2–0.5s、内容全量 5–9s、首条 28ms；宽泛 `mirador` 结束后服务端 RSS 约 352MB；未做 trigram 索引（用户暂缓）。
- `perf-search`（临时根，本批 03:24 二进制重跑）：small 1,006 文件/268 行命中（含 >2MiB 文件、2MiB 后行、260 行多行文件全量）首条 4ms / 总 52ms；many 5,200 文件/5,200 行命中（+10 progress + done，events 5,211）首条 5ms / 总 162ms / tookMs 160 / progress 到达 20–156ms；客户端读 5 行后 abort：4ms 停下、无 done、之后 small 仍完整；长查询（>100 字符）events=3 正常；RSS 191.8MB（nodeRss 99MB）。日志见 `final/perf-search.log`。

**B. 浏览器（真实 Chrome；证据实测）**

- 显式提交：输入/切标签零请求；流式中改词/清空/切标签旧流继续（aborted=false、5 行保留、activeTab 与旧结果可暂时不一致）；下一次 Enter/搜索按钮才 abort 并替换；关闭未提交草稿/切标签后重开恢复上次真实搜索（scope/query/rows+scrollTop/phase），无新请求；恢复后 Enter 重搜。
- 搜索按钮：`.gs-submit` 32×40、aria/title 搜索、输入框左侧、hover/focus、点击提交且焦点回输入；空词点击/Enter 均无请求。
- 无键盘选行：60 行完成后 ArrowDown/Up 无选中/无 aria/无请求；3000 行底部同样不选行/不滚动；Enter 永远只搜索（新请求从 0，不导航）。
- 长路径窗口：桌面 249 字符名 → `…`+12 字符+命中高亮+其余+`…`（162 字符），mark 119×18 完整在 658px path；170 字符查询 → 窗口扩展到 180、首命中完整、起点在 path 内（mark 1328px 由 CSS 裁剪尾部）；title/aria/data 完整、点击定位；390 移动 mark 在 338px path 内、无溢出。
- 3000 行单文件流式（无默认选中）：1200 行时 18 行、滚到 26400 时 24 行、2200 行仍 24 行、完成时 25 行、滚到底 19 行；`listHeight` 52,800→96,800→132,000；JS 堆 1.36→2.41→2.61→2.71→3.47→3.63MB。
- 名称 304 结果：顶/中/底 19/25/19 行（无选中）；2,400 行宽泛内容约 18 行；追加不顶（scrollTop 260、24 行 id/位置不变、loading 784–820 固定）。
- 记录恢复：内容中断 35 行 scrollTop 300 → 恢复窗口 0..25（25→26 行，loading 行隐藏）、无新请求、无选中；内容完成 60 行 scrollTop 500 → 恢复窗口 5..29（25 行）、无选中；名称完成/中断、点击跳转、Esc/关闭/遮罩/路由恢复均无新请求；中断摘要「已找到 N 条…」无 loading，完成「找到 N 条…」。

### 4.3 全量验收

- `MIRADOR_FEATURE_JOBS=3 bash tests/run-all.sh` → **`ALL LOCAL CHECKS PASSED`**；总时长 **274s**（功能集成 **223.5s**）；Rust **670 passed / 0 failed / 1 ignored**（16 条 test result 合计）；**96 features / 10,943 assertions**；源码契约 **74**；分支行 **1703**；集成场景 **96**；文档链接最终 **3211**（全量运行时刻 3210）；代码规模 生产 **204** / 测试 **305** / 生产函数 **2525**，超限 0；CSS 18 样式表 / 596 覆盖（预算 596）；JS 基线通过；`baseline-probe --profile=111` PASS；源码性能通过；产物冒烟 **PASS=7 FAIL=0**；依赖审计通过。
- 全量日志 `.logs/run-all-explicit-final.log`（本地，未入库）；归档摘录 `evidence/2027-01-01/search-line-streaming/final/run-all-summary.txt`，压测 `final/perf-search.log`。证据 `final/` 使用与全量相同的 03:24:42 二进制（全量 release 构建未改变二进制 mtime）；证据 generatedAt 03:25:35、60/60、49 张。
- 首轮全量（`.logs/run-all-explicit.log`）在 `unit_ui` 失败：旧搜索 token 黑名单（`tests/unit/ui/shell/ui_03_scroll.rs`）命中新按钮 class 中的 `search-submit`（`gs-search-submit`）。未放宽黑名单，将按钮 class 改名 `gs-submit`（行为不变），同步测试/证据/文档后 `unit_ui` 80/0、集成 409/0、证据 60/60，全量复跑全绿；此为本次唯一集成前的失败与根因修复记录。
- 定向复跑：`BRW-10/11/12` 409/0（164.8–165.9s）；证据 `final/build.mjs` 60/60；`perf-search` 通过（小根首条 4ms/总 52ms；5,200 行首条 5ms/总 162ms；中断 4ms；RSS 191.8MB）；均与全量一致，无遗留失败。

### 4.4 用户复核修正 1（Enter 与固定三列，历史记录）

> 以下为复核 1 当时的验收记录（后被复核 2 的显式提交/无键盘选行模型取代）；保留用于追溯。复核 2 见 §4.5。

- 真实 Chrome 定向（lead，02:15:51 二进制，临时根 7 条命中混合长/短/中文文件名与 1/250/1000 行号）：**22/22 通过**——防抖等待中 Enter 立即发起 1 次请求且不跳页；结果无默认选中/无 aria；再次 Enter 重新请求；ArrowDown 选中 gs-opt-1 后 Enter 跳转 `#L1C1-6`；重开恢复高亮行后 Enter 仍搜索；ArrowUp 从无选中选末行；空查询 Enter 无动作；名称范围 Enter 搜索不跳转、ArrowDown+Enter 打开；桌面列宽 220/56 + gap 16、片段 376 恒定、长名省略/title 完整；移动 390 列宽 104/40 + gap 8、片段 208 恒定、行高 48、无横向溢出。
- 证据（02:15:51 二进制）：**53/53、41 张**；集成 BRW-10 248/0、BRW-11 56/0、BRW-12 49/0（353，160.6s）；全量 **276s**（功能集成 219.0s）。

### 4.5 用户复核修正 2（显式搜索 + 无键盘选行 + 长文件名命中）

- 真实 Chrome 定向（lead）：临时根 **13/13**（输入/清空/切标签零请求、不中止/不清旧结果；搜索按钮 32×40、aria/title、点击焦点回输入；Enter 只搜索不跳页；ArrowDown/Up 不选行/无 aria；长路径 12/160、命中 mark 可视、title 完整、点击父目录定位，桌面+390；记录恢复无选中；清空不中止）；仓库根 76k 文件 **4/4**（内容 `mirador` 流式中改词+切「名称」：旧流继续增长、无 abort/新请求，下一次点搜索按钮才 abort 并搜活动名称范围）。
- 证据（03:24:42 二进制，同源重跑）：**60/60、49 张**；新增/重写显式提交、搜索按钮、无键盘选行、长路径窗口（12/160、>160 查询、mark 可视、title、定位）、固定列宽、恢复无选中、失败重试、打开模式等；首跑 56/60 的 4 个失败均为脚本/夹具口径问题（app.js 转义、token 长度、恢复窗口、CDP Enter 缺 `text` 导致 mouseMoved 5s），修正后 60/60，未发现真实缺陷。
- 集成：BRW-10 283/0、BRW-11 68/0、BRW-12 58/0（409，164.8–165.9s），两次干净复跑一致；旧自动搜索/防抖/↑↓ 选中/Enter 打开/记录 selected 断言全部更新，新增搜索按钮、输入/清空/切标签零请求且不中止、下一次搜索才 abort、长路径窗口与定位、无选中窗口/恢复，以及 320/390 移动端断言。
- 全量：见 §4.3（**274s**，功能集成 223.5s）；首轮因新按钮 class 命中旧 token 黑名单失败一次，改名 `gs-submit` 后全绿。

## 5. 证据与原型

- 原型（已批准，归档）：[`evidence/2027-01-01/search-line-streaming/prototype/`](../evidence/2027-01-01/search-line-streaming/prototype/)——9 张（流式中 8 条/追加 43 条/完成 128 条/宽泛 1200→4800 窗口化/名称不变/恢复/部分失败/移动端/名称范围）；原型为真实服务数据拆平 + 注入 DOM/虚拟列表（未改生产代码），代表确认前方向（默认首行选中、40px 行高、未固定列宽）。复核 1 的固定三列/Enter 修正与复核 2 的显式搜索/无键盘选行/长路径窗口均按用户反馈直接落地，未另做确认前原型；实现后用真实浏览器重拍 49 张截图。
- 文案清单：[`copy-checklist.md`](../evidence/2027-01-01/search-line-streaming/copy-checklist.md)（复核 1：无文案变化；复核 2：**9 项文案对照**——空态名称「输入关键词，按 Enter 或点击搜索图标，搜索文件名或目录名。」/内容「输入关键词，按 Enter 或点击搜索图标，搜索文件内容。」、键盘提示两范围改「Enter 搜索 · Esc 关闭」、搜索按钮新增 aria/title「搜索」、名称行 title 改完整路径、长路径 12/160 窗口、删除 ↑↓ 选择与 Enter 打开/定位；摘要/计数、无结果、失败/重试、打开模式、`locate:false` aria/title 等保持不变）。
- 实现后证据：[`final/`](../evidence/2027-01-01/search-line-streaming/final/)——`build.mjs`（真实 release + 真实 Chrome + 临时根；**60 项检查、49 张截图**）、`flow-probe.js`（仅控制真实 NDJSON 字节交付/截断）、`stream-check.json`（**60/60**）、49 张截图（桌面 45×1440×900 + 移动 4×390×844：`24-name-long-path-mobile.png`、`25-name-long-query-mobile.png`、`48-fixed-columns-mobile.png`、`49-mobile-streaming.png`）、`run-all-summary.txt`、`perf-search.log`；证据索引：[`README.md`](../evidence/2027-01-01/search-line-streaming/README.md)。旧 41 张（含选中态/旧空态/旧提示）已删除并按新清单重生成；原型 9 张保留。
- 复现：`node docs/testing/evidence/2027-01-01/search-line-streaming/final/build.mjs`；`MIRADOR_PERF_NO_BUILD=1 node tests/perf-search.mjs`。
- 证据脚本首跑 56/60 的 4 个失败均为脚本/夹具口径（app.js 双层转义、token 长度 15、完成恢复无选中窗口、CDP Enter 缺 `text` 导致 mouseMoved 5s），修正后 60/60；无真实实现缺陷。
## 6. 已知边界

- **唯一搜索入口 / 不中止**：只有 Enter、点击左侧搜索按钮 `.gs-submit` 或失败时「重试」发起搜索；输入、清空、切「名称/内容」零请求、**不中止当前流、不清旧结果、不改记录**；旧结果一直属 `lastScope/lastQuery`，active tab/草稿只决定下一次搜索；流式中可暂时标签/输入与旧结果不一致；下一次显式搜索才中止旧流并替换；关闭/Esc/遮罩/点结果/路由变化仍中断当前流并保存记录。清空（×）只清文字，不中止/不清结果；空词 Enter/搜索按钮无动作。关闭未提交草稿/切标签后重开恢复上一次真实搜索（非草稿/当前标签）。
- **无键盘选行**：无 ↑↓ 选中、Enter 打开、`selected`、`aria-activedescendant`、记录 selected、选中行/选中 CSS；行固定 `aria-selected=false`；Arrow 键不改选中不发请求；行只点击（或 Tab 聚焦后原生链接激活）打开；恢复无选中；Enter 在输入框永远只搜索（空词无动作）。
- **长路径窗口**：名称行按首命中前 12 字符、≤160 字符（首命中完整可扩展；>160 的查询窗口随之扩展）显示，前后 `…`；命中 `<mark>` 在可视区（桌面/390）；完整路径保留在 `title`/aria/`data-gs-path`，DOM 文本可能为窗口；点击仍打开父目录并定位/高亮行；内容保持 24/280。CSS 单行 ellipsis 仍可能裁剪窗口尾部或极长命中尾部；`title` 提供完整路径。
- **搜索按钮/文案**：左侧放大镜为真实 `.gs-submit` 按钮（视觉不变、32×40 热区、`margin:0 -6px` 保持位置、hover/focus、aria/title「搜索」、点击焦点回输入）；空态与键盘提示改为显式提交文案；无 ↑↓/Enter 打开提示；不新增可见按钮文字。
- **窗口化与恢复**：固定行高 44/48；只渲染视口 ±6 行（无选中行）；高度 total×行高；`overflow-anchor:none`；resize 保持 scrollTop；恢复先设高度/scrollTop 再渲染；中断记录恢复 loading 隐藏使视图高约 +1 行、贴底 scrollTop 被夹；无选中/无 aria；记录无 selected。
- **记录范围**：仅最近一次、仅内存（v1）；保存上次真实搜索（scope/query/rows 或 items/total/scrollTop/phase）；草稿/清空/切标签不覆盖；新搜索开始/重试替换；重试空查询清记录；流式中 0 命中不保存；整页刷新不保留；跨根重开 href 仍为原根绝对 URL、新查询用当前根前缀；不写 localStorage/sessionStorage。
- **无搜索侧限制的代价**：内容搜索读取全部文本候选（含 >2MiB 文件；仓库根约 7.6 万文件约 5–9s；0 命中也要约 9.3s）；名称全树只读元数据（约 0.2–0.5s）；无自动停/无预算/无隐藏上限；中断 = 新搜索/重试、关闭/Esc/遮罩、点结果、路由变化、断开连接（扫描在下一次 walk/发送处停；通道 16 有界；`perf-search` 中断 4ms）。
- **大结果量**：DOM 恒定（视口 ±6 行）；全部已收数据保留在 JS 数组（无隐藏上限）→ 极端宽泛查询内存与结果量成正比（3000 行证据 JS 堆约 3.6MB；仓库根 `mirador` 14,727 行；服务端宽泛查询 RSS 数百 MB 高水位）；可随时中断/关闭。
- **行显示窗口**：完整行文本进入数据/源码；内容单行显示取首命中前 24 字符起最多约 280 字符（`…` 省略）；名称路径取首命中前 12 字符起最多约 160 字符；命中高亮为窗口内全部命中；极长行打开源码页可定位 `#L…C…`。
- **walk 顺序**：按每层文件名字典序，不是自然数字序；同一文件内行号升序；同一文件的行在单线程顺序扫描下连续出现（未来并行可能打散，行带文件名+行号仍可辨）。
- **打开模式（超 `--max-preview`）**：内容行 `locate:false` → 普通文件页（Markdown/文本/源码进入轻量源码页顶部、不渲染 `.markdown-body`；HTML/XHTML 按原字节文档打开）不定位；轻量源码页保持现状（无行锚点/无范围高亮/无软换行）；`--max-preview=0` 仍精确定位；小文件仍 `#L<n>C<a>-<b>` + 240 字符蓝带/命中黄底/21px 行盒。
- **编码**：首窗 64KiB 检测一次；>64KiB 且首窗纯 ASCII、后段 GBK 的文件按检测结果（UTF-8）解码；UTF-32 仅显式 BOM 跳过；二进制 NUL/嗅探、归档/媒体/PDF 不读内容；大文件按块解码，单行可跨块完整保留。
- **名称范围**：视觉/图标/`data-gs-path`/aria-label/父目录定位不变；长路径改为命中窗口 + 完整 title；记录无选中；`mirador:dir-return` 被目标目录页消费后清空（正常）。
- **未覆盖/环境**：本机 macOS + 本地全量；未在 Windows/Linux 实机跑浏览器集成（CI 覆盖）；`error` 事件（扫描任务 JoinError）未做故障注入；服务端“断开停止耗时”无指标，由 `is_closed()` 机制 + 单测 sink + perf 中断 + 后续请求健康间接验证；慢客户端/暂停背压未在本批重复测量；未做独立虚拟列表库；未覆盖屏幕阅读器/触屏长按；`title` 完整路径依赖悬停/辅助技术，触屏用户仍可通过点击父目录定位或打开文件确认完整路径。
## 7. 未覆盖与后续

1. **索引**（用户暂缓）：IDEA 式持久 trigram 预筛索引（本仓库文本候选约 7,219 文件/183MB，估算索引 15–40MB）可把长查询从秒级降到几十毫秒；需缓存位置/增量失效/首次构建/短查询回退。
2. **内容扫描加速**：并行读 + 按 walk 重排、批量发送；当前顺序流式 7.6 万文件约 5–9s；需压测内存后决定。
3. **`error` 事件故障注入、服务端中断/停止耗时指标、慢客户端吞吐基准**。
4. **跨刷新/跨标签记录**（v1 明确仅内存）。

## 8. 与历史批次关系

- 本批**取代** 2026-12-31 分页（50/页 + 游标 + 预算 + `scope=all`）、本批早期（未提交）的“文件组 + 展开”流式原型，以及 2027-01-01 早批的整块加载态；复核 2 又取代了复核 1 的“输入防抖自动搜 / 切标签自动搜 / ↑↓ 选中 + Enter 打开”模型。历史已提交报告与证据保留当时数值与描述（`2027-01-01-search-jump-and-switch` 等）。
- 保持不变：目录/导航、源码页范围高亮/21px 行盒/软换行/分块、文件类型、编码、导出、设置、插件、归档等；本批回归 SRC-01/02/04、SEC-05/08/10、BRW-04 的搜索相关断言。
- 当前基线（本批全量后）：Rust **670/0/1**；96 features / **10,943** assertions；源码契约 **74**；分支行 **1703**；集成场景 96；文档链接最终 **3211**（全量时刻 3210）；代码规模 204/305/2525，超限 0；全量 **274s**（功能集成 223.5s）；定向 BRW-10 283 / BRW-11 68 / BRW-12 58（409）；证据 60/60、49 张（桌面 45 + 移动 4）。
