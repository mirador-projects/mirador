# 行级流式搜索 + JetBrains 行布局 + 搜索记录保留 — 2027-01-01

> **复核修正（2027-01-01，用户反馈）**：① 搜索框 Enter 改为**搜索动作**——命中不再自动选中；默认 Enter 立即重搜当前查询、不跳页；仅 ↑/↓ 明确选中后 Enter 打开；恢复记录的历史选中行仅显示，Enter 仍搜索。② 内容行三列改为**固定列宽表格布局**——桌面 片段 1fr / 文件名 220px / 行号 56px + gap 16px；移动 104/40/8；片段列跨行等宽，长文件名在列内省略、`title` 保留完整路径。**零文案变化**；同步集成测试、证据（53/53、41 张）、源码契约（74 项）与规范（1702 分支行）。详见 §1.10、§4.4。
>
> 上一批（命中精确跳转 + 切范围稳定性，`78605f2`/`300fc40`）见 [`2027-01-01-search-jump-and-switch.md`](2027-01-01-search-jump-and-switch.md)。本批接续“不自动停的流式搜索 + 搜索记录保留”的需求，并按用户最终确认把结果模型改为**行级流式 + JetBrains 行布局（左片段 / 右文件名+行号）+ 两范围窗口化 + 去掉搜索侧限制**；索引方案按用户决定暂缓。

## 1. 需求与决策

1. **单一流式 API，不保留多版本**：`/_search` 仅返回一条 `application/x-ndjson` 流：`hit` / `progress`（每 500 个普通文件）/ `done`（`stop:"complete"`、`scannedFiles`、`tookMs`）/ `error`；`scope` 缺省 `name`，`all`/空/未知 → JSON 400 `invalid_scope`；`cursor` 忽略；错误信封仅 `empty_query`/`invalid_query`/`invalid_scope`；HEAD 成功 NDJSON 头 + `Content-Length: 0` 空体不扫描、错误 JSON 400 头。删除分页 JSON、`hasMore`/`nextCursor`、`v2` 游标、`invalid_cursor`、`scope=all`、`MAX_FILES_SCANNED=5000`、`TIME_BUDGET_MS=3000`、`MAX_RESULT_FILES=50`、`partial/stop=files|time`、`cursor.rs`。
2. **内容范围行级流式**：内容 `hit` 为**一行一条**：`{kind:"line", path, line, text, href, locate}`；`text` 是完整显示物理行（去行尾 `\r`、保留缩进/空白、不 trim、不截断）；文件内按行号升序、文件按 walk 顺序（每层按文件名字典序）、命中即发。`href`：未超 `--max-preview` 时为源码页 + `#L<n>C<start>-<end>`（首次命中，1 基含首尾，含前导空白；Markdown/HTML/XHTML 用 `?raw=1`）；**超过 `--max-preview`** 时为普通文件页（无 `?raw=1`、无 `#L`）、`locate:false`（打开文件、不定位）。名称范围不变：`{kind:"file"|"dir", path, href, pathMatch, lineCount:0, lines:[]}`，全树排名后连续发。
3. **去掉搜索侧限制（用户明确批评“私自加限制”）**：删除查询 100 字符、单文件 2MiB、每文件 200 行、片段 240 字符与 `query_too_long`；查询长度/文件大小/每文件行数/行文本长度/结果数均无上限；不再因大小跳过文件。内容候选规则保留：归档容器/图片/音视频/PDF/已知二进制不读内容；未知扩展名/无扩展名嗅探 512B；UTF-32 BOM 跳过。大文本**分块流式解码**：先读首窗 64KiB 一次检测编码（BOM → UTF-16 启发 → UTF-8 → chardetng），再用 `encoding_rs` 增量解码、按 `\n` 切行去行尾 `\r`；长行/多字节/UTF-16 代理对/CRLF 可跨块；内存只保留当前行 + 64KiB 级解码缓冲。
4. **轻量源码页保持现状、搜索端决定“打开模式”**（用户确认）：超过 `--max-preview` 的文件，内容行 `href` 给普通文件页（Markdown → 渲染预览、HTML → 渲染页、文本/源码 → 轻量源码页顶部），不定位；行 item `locate:false`，无障碍标签「打开 {path}（仅打开文件）」、`title`「{path}（文件过大，仅打开文件）」；未超限仍精确定位 + 范围高亮。轻量页不新增行锚点/定位能力、不“返回不支持”。`--max-preview=0` 视为不限制 → 仍定位。
5. **JetBrains 行布局 + 窗口化（内容与名称两个范围）**：内容每条匹配一行：左侧片段（命中 `<mark>`，沿用 `warning-container`/`on-warning-container`）、右侧 `文件名  行号`（完整路径在 `title`）；整行点击；无文件头/无展开收起/无 200 行提示。行高 44px（≤600px 为 48px，CSS 变量 `--gs-flat-row-h`）；**内容行固定三列**（见 §1.10）：`minmax(0, 1fr) var(--gs-flat-file-col) var(--gs-flat-line-col)` + 固定 `column-gap`（桌面 220/56/16、≤600px 104/40/8），片段列恒为剩余宽度，文件名右对齐列内省略（`title` 完整路径）、行号右对齐 `tabular-nums`，`.gs-meta` 保留包装并 `display:contents`；每行 1px `outline-variant` 分隔线、hover `surface-container-highest`、选中 `secondary-container`/`on-secondary-container`；片段用应用正文字体 13px/20px（与现有内容行一致，不引入新字体/配色/圆角/动效）。**两个范围都只渲染视口 ±6 行 + 选中行**（`SEARCH_FLAT_BUFFER=6`），列表高度 = total × 行高，`flex: 0 0 auto`，`overflow-anchor: none`；追加只增数据/total/高度/计数（摘要与窗口 rAF 合并，首条/选中/finish/恢复/scroll/resize 同步 flush），不重建未变窗口、不移动已有行、不自动滚底。显示窗口取首命中前 24 字符起最多约 280 字符（`SEARCH_SNIPPET_BEFORE=24`/`SEARCH_SNIPPET_CHARS=280`，`…` 省略）——仅展示窗口，完整行数据保留、打开源码可见全部。名称范围文件/目录行视觉/高亮/选中/图标/`data-gs-path`/aria-label/父目录定位不变（无右侧列、无 `.gs-group`/`.gs-section` 包装）。
6. **搜索记录保留（v1 仅内存，两范围数据快照）**：内容 `rows`（完整行数据）/名称 `items` + `total` + `selected` + `scrollTop` + `phase`（done/interrupted/failed）；跳转、Esc、关闭按钮、遮罩、路由变化都保存；重开恢复不自动重搜；恢复先设 total/列表高度、再设 scrollTop、再渲染（避免被夹到 0）；中断记录「已找到 N 条匹配/个结果」且无 loading 行；完成「找到 N 条匹配/个结果」；部分失败保留行 + 底部失败行；0 命中 done → 无结果、failed → 整块失败；流式中 0 命中不保存；输入新词/清空/切范围替换；整页刷新不保留。
7. **其余流式交互不变**：无遮罩、无整块「正在搜索…」、无停止按钮；摘要「已找到 N 条匹配/个结果」→「找到 N 条匹配/个结果」；底部固定一行 loading（列表滚动区外、键盘提示之上）；点任意结果中断并导航；重试 = 整体重来（清空回 0、同查询同范围新流、不续传不合并、焦点回输入框）；300ms 防抖、无默认选中、↑↓ 显式选中后 Enter 打开、无显式选中 Enter 立即搜索、标签按住不抢焦点、流式期间保持面板高度、空态/无结果/失败/重试/移动端/深色/打印/减动效沿用；输入框不再有 `maxlength`。
8. **索引暂缓**（用户：加索引更复杂，先做行级流式）：IDEA 式 trigram 预筛索引留待后续；本批实测仓库根（约 7.6 万文件）名称 0.2–0.5s、内容全量 5–9s、首条命中 28ms（`mirador`），无自动停。
9. **原型迭代（用户反馈）**：① 初版片段用代码字体 Roboto Mono + 无行分隔线 → 用户反馈“字体奇怪、行边界不清”；改为应用正文字体（与现有内容行一致）、加 1px 行分隔线、行高 40→44（移动 48）、文件名加重/行号变淡、等 `document.fonts.ready` 后截图。② 用户提醒“文件搜索太多也会卡”→ 名称范围也接入窗口化，两范围都用数据快照恢复。
10. **用户复核修正（2027-01-01，本轮追加）**：① **Enter = 搜索**：用户反馈在搜索框按 Enter 跳到页面而非搜索。根因是旧版首条命中自动选中 + Enter 打开选中行；现改为：命中/追加/完成/失败/重试均不自动选中（`selected=-1`、无 `aria-activedescendant`）；输入框 Enter 在无显式选中时立即 `startRequest(session, query, true)` 重搜当前查询（300ms 防抖等待期间也立即发起；完成态/恢复记录同样重搜；空查询无动作），不跳页；只有本次以 ↑/↓ 明确选中（`explicitSelection=true`；从无选中 ↓→第 1 行、↑→末行）后 Enter 才打开选中行；恢复记录的选中行仍显示（保留 `aria-activedescendant`）但 `explicitSelection=false`，先按 Enter 仍搜索，重新 ↑/↓ 后才打开；新查询/清空/切范围/重试/Enter 重搜均重置。② **内容行固定三列**：用户反馈三列未固定、文件名/行号长度会挤片段列。现用 CSS Grid 固定表格列：`minmax(0,1fr) var(--gs-flat-file-col) var(--gs-flat-line-col)` + 固定 `column-gap`；桌面 file 220px / line 56px / gap 16px（行 padding 左 18/右 16），≤600px file 104px / line 40px / gap 8px（padding 12/10）；片段 1fr 跨行等宽；`.gs-meta` 保留 DOM/ARIA 包装并 `display:contents` 让两个子列成为网格项；文件名右对齐、列内 ellipsis（`title` 保留完整相对路径）、行号右对齐 `tabular-nums`；行高 44/48、1px 分隔、正文字体、配色/选中不变。**零文案变化**（键盘提示保留原文）；原型 9 张为确认前方向图，本轮为反馈修正，新增实现后截图 35–41。

## 2. 流程（索引预检）

- `node tools/arch-index/preflight.mjs --feature BRW-10 --query 'streaming search ndjson stream abort progress hit done session persistence restore retry' --path src/server/search.rs --path src/server/search/scan.rs --path web/src/global-search/index.ts --path web/src/global-search/view.ts --no-ccc` → 日志 `.logs/preflight-streaming.out`；feature BRW-10 命中规范/夹具/单元/集成，impact 给出 `src/server/search.rs` 定义符号与 `web/src/global-search/index.ts` 反向依赖；落点明确且 feature/impact 已给候选，按规则 `--no-ccc`（日志记录 skipped）。
- 复核修正前再次预检：`node tools/arch-index/preflight.mjs --feature BRW-10 --query 'global search input enter key selection fixed columns' --path web/src/global-search/index.ts --path web/src/styles/search.css --no-ccc` → impact 命中 `web/src/global-search/index.ts`（37 处引用）、`web/src/global-search/view.ts`、`web/src/styles/search.css` 等；落点明确，`ccc search` 按规则跳过并记录于 `.logs/workflow-usage.log`。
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
- [`web/src/global-search/view.ts`](../../../web/src/global-search/view.ts)：统一窗口化 `.gs-list.gs-flat-list` + `--gs-flat-row-h` 44/48、`SEARCH_FLAT_BUFFER=6`、`readRowHeight`/`visibleIndices`/`renderWindow`（只增删进出窗口行、选中行常驻、`selectResultRow` 键盘滚动可见、resize 重算保持 scrollTop）；`buildFlatRow`（片段窗口/高亮、`fileName`+行号、`locate` aria/title、分隔线）、`buildNameRow`（图标+路径、无 group/section）；`appendStreamHit` 逐条 push + rAF 合并；`finishStream`/`restoreWindow` 在底部行显隐后立即 `renderWindow`（窗口同步小修）；`renderContentRestore`/`renderNameRestore` 数据快照重建（先高度/scrollTop 再渲染）；`SEARCH_COPY` 内容「条匹配」、名称「个结果」；删除 `SEARCH_INITIAL_LINES`/`pendingLines`/`toggleExpanded`/`expand`/`collapse`/`linesCapped`/`.gs-group`/`.gs-section`/`.gs-line*`；`parseSearchEvent` 校验行/名称 item。
- [`web/src/global-search/index.ts`](../../../web/src/global-search/index.ts)：行级 `hit` 消费（内容 line/名称 file|dir 严格匹配 scope）；命中不自动选中（`selected=-1`、无活动项），输入框 Enter 无显式选中时立即 `startRequest(session, query, true)` 重搜当前查询（防抖期间也触发、不跳页），仅本次 ↑/↓ 设 `explicitSelection=true` 后 Enter 用 `rowNodes` 打开选中行；恢复记录保留历史选中/aria 但 `explicitSelection=false`，先 Enter 仍搜索；`cancelRequest`/恢复/新查询重置；两范围数据快照 `{rows|items,total,selected,scrollTop,phase}`、保存/恢复（不重搜、不内嵌 innerHTML）、0 命中/失败/中断规则；移除 `maxlength`、`innerHTML` 快照；其余生命周期/中断/重试/路由/焦点不变。
- [`web/src/styles/search.css`](../../../web/src/styles/search.css)：窗口化布局（`.gs-list` 相对定位/`flex:0 0 auto`/`overflow-anchor:none`、`.gs-flat-list` 变量 `--gs-flat-row-h` 44/48、`--gs-flat-file-col` 220/104、`--gs-flat-line-col` 56/40、`--gs-flat-col-gap` 16/8；`.gs-flat-row` 网格 `minmax(0,1fr) var(--gs-flat-file-col) var(--gs-flat-line-col)`/分隔线/片段正文字体/元信息；`.gs-meta display:contents`；文件名/行号右对齐、省略/tabular、选中色；`.gs-name-row`、移动端 48px）；删除旧 `.gs-group`/`.gs-line`/`.gs-expand`/`.gs-more`/`.gs-state-loading` 等；无新增字体/配色。

**测试/契约/压测**
- 单元：重写 `tests/unit/browse/{search.rs,_search_streaming.rs,_search_dir_hits.rs,_search_scopes.rs,common.rs}`，新增 `_search_limits.rs`（>100 字符查询、>2MiB 命中/2MiB 后行、>2MiB 单行全文、UTF-16/GBK 大文件、跨 64KiB 块多字节/CRLF/代理对、205 行全流式、`--max-preview` 阈值/0、5,100 文件不自动停/progress/断开、名称范围/编码/归档/媒体/安全边界）；`tests/unit/security/{sec_05*,sec_08*}` 更新行 item/locate/>100 字符/无 query_too_long/HEAD/scope。
- 集成：重写 `tests/integration/browse/` 的 `_search-10-http/ui/stream-ui`、`_search-11-http/ui`、`_search-12-http/ui`；新增 `_search-10-stream-ui.mjs`（1033 行，flat/窗口化/记录/失败/重试/打开模式/移动端）、`_search-ndjson.mjs`、`_search-probe.mjs`；删除 `_search-10-pages.mjs`；`search.mjs` 仍 3 场景。
- 压测：重写 [`tests/perf-search.mjs`](../../../tests/perf-search.mjs)（small 1,006 文件/268 行命中含 >2MiB/2MiB 后/260 行不截断；many 5,200 文件/5,200 行 + 10 progress；首条/总耗时/耗时曲线/中断/RSS；`MIRADOR_PERF_NO_BUILD=1`）。
- 跨层契约：[`tests/check-source-contracts.mjs`](../../../tests/check-source-contracts.mjs) BRW-10 现 7 项（原 5 项：服务端无限制/NDJSON/行 item/分块、分页游标预算 all 移除、300ms 防抖、增量读取/旧文案移除、两范围窗口化/44-48 行高/数据快照/无 innerHTML 赋值/无展开；新增：固定三列 220/56/16 与 104/40/8 + `.gs-meta display:contents`，Enter 搜索/仅 ↑↓ 显式选中/无自动选中）；共 **74 项**。

**规范/文档/证据**
- 规范：[`BRW-10`](../../features/browse/search/BRW-10.md)/[`BRW-11`](../../features/browse/search/BRW-11.md)/[`BRW-12`](../../features/browse/search/BRW-12.md) 重写行级流式/去限制/窗口化/数据快照/打开模式；`SRC-01..04`、`SEC-05/08`、`DLV-05`、`BRW-04`、`docs/architecture.md` 同步；[`docs/features/README.md`](../../features/README.md) 重建（**1700 分支行** / 96 功能 / 96 场景）。
- 夹具/说明：`tests/fixtures/browse/search/{BRW-10,BRW-11,BRW-12}/README.md`、`tests/fixtures/source/view/SRC-0*/README.md`、`tests/fixtures/security/http/SEC-08/README.md`、[`tests/README.md`](../../../tests/README.md)。
- 证据：[`evidence/2027-01-01/search-line-streaming/`](../evidence/2027-01-01/search-line-streaming/)（原型 9 张 + 实现后 41 张 / 53 项检查、文案清单、压测日志、全量摘要）。

## 4. 验证

### 4.1 定向（真实 release 二进制 / 真实 Chrome）

- `cargo test --test unit_browse --locked` → **98 passed / 0 failed**；`cargo test --test unit_security --locked` → **32 passed / 0 failed**；`cargo fmt`/`cargo clippy --all-targets --locked -- -D warnings` 通过。
- `node tests/run-feature.mjs BRW-10 BRW-11 BRW-12 --jobs 1` → BRW-10 **248/0**、BRW-11 **56/0**、BRW-12 **49/0**（353 assertions，**160.6s**）。覆盖行级 6 字段/完整行/walk+行升序/首匹配 span、>2MiB 早/晚命中、250 行全出、70k 长行全文、120/250 字符查询、GBK/UTF-16LE/BE/CRLF 分块、UTF-32/二进制/媒体/归档排除、`--max-preview` 20 阈值/等于/0、5,100 文件全量 + progress + abort + 健康、多根/真实 `_search`/日志脱敏/根名 CLI；BRW-11 55 目录单流无分页；BRW-12 默认名称/`all`→400/cursor 忽略/两范围全量；UI：两范围窗口化（2400 行只渲染约 18 行、名称 120 行窗口、窗口严格=视口±6+选中行、DOM 恒定）、flat 行/分隔线/行高 44/48、追加不顶/节点复用/底部行固定、两范围完成/中断/失败数据快照恢复不重搜、0 命中/无结果/整块失败/部分失败/重试整体重来、点行中断+源码范围 21px 高亮、`locate:false` 打开 light 页无 hash/无锚点、`--max-preview=0` 定位、移动端 390；**复核修正新增覆盖**：无默认选中（命中/追加/完成/失败/重试/恢复）、Enter 搜索语义（防抖期间立即请求、无显式选中重搜不跳页、恢复记录 Enter 重搜）、ArrowDown/ArrowUp 从无选中选首/末行且 Enter 才打开、固定三列几何（桌面 220/56/16、390 移动 104/40/8；片段等宽/列边界一致/长名省略与完整 title/选中不改几何/无横向溢出）。
- `node tests/check-source-contracts.mjs` → **74 checks OK**；`check-feature-map` → 1702 分支行 / 96 功能 / 96 场景；`check-css-baseline` 18 / 596；`check-code-standards` 生产 204 / 测试 305 / 生产函数 2527，超限 0；`check-doc-links` 最终 **3201**。
- `MIRADOR_PERF_NO_BUILD=1 node tests/perf-search.mjs` → 通过；`summary: small content hits=268 (huge>2MiB=true lateAfter2MiB=true multilineLines=260) scanned=1006 events=271 firstHit=3ms total=50ms tookMs=44; small name hits=3 firstHit=2ms total=2ms; dirs=2 contentDirs=0; many content hits=5200 scanned=5200 events=5211 firstHit=6ms total=170ms tookMs=168 progressMs=[33,44,64,78,91,102,124,138,149,163]; many name hits=5200 firstHit=5ms total=32ms; abort hits=5 abortAfter=3ms healthHits=268; longQueryEvents=3; rss=191.4MB nodeRss=100MB`（日志 `final/perf-search.log`）。
- 证据 `node docs/testing/evidence/2027-01-01/search-line-streaming/final/build.mjs` → **53/53 checks passed；41 张截图**（桌面 39 + 移动 2）（真实 release + 真实 Chrome + 临时根；`flow-probe.js` 只控制真实 NDJSON 字节交付/截断，不改事件、不注入 DOM）。关键实测：3000 行单文件流式（无默认选中）1200 行时 18 行、滚到 26400 时 24 行（594..617）、完成时 25 行（594..618）、滚到底 19 行（2981..2999）、显式选中末行时 26 行（594..618+2999）、`listHeight` 52,800→96,800→132,000、JS 堆 1.35→2.42→3.14→3.13MB；名称 304 结果窗口 19/25/19 行；2400 行宽泛查询约 18 行；`big-above-2m.txt` 2,240,740B 第 28002 行完整 708 字符、`#L28002C301-308`、`locate:true`；130 字符查询 `#L1C8-137`；`--max-preview=300` 下 oversized 行 `locate:false`、`href=/oversized.txt`、aria「打开 oversized.txt（仅打开文件）」、title「oversized.txt（文件过大，仅打开文件）」，点击打开 `/oversized.txt` 无 hash、`data-source-lite=1`、无锚点/无高亮；`--max-preview=0` 恢复 `locate:true/#L`；小文件仍 21px 盒/带对齐；两范围记录恢复/部分失败/重试/0 命中/移动端 390（行高 48、固定 104/40/8）均通过；复核修正新增：固定三列桌面 376/220/56、移动 208/104/40（spread 0、gap 16/8、padding 18/16 与 12/10，`.gs-meta display:contents`），防抖期间 Enter（1ms 后按、1.4ms 发起请求且仅 1 次）、无选中重搜（2 次请求）、ArrowDown→gs-opt-2 + Enter 跳到 `/a-01.txt#L2C1-6`（mark/band 21px）、恢复记录 Enter 重搜不导航。
- 额外冒烟（lead，8020/8023 临时根）：内容 `needle` 2653 行、`PostMapping` 9 行、`big.txt` 24002 行（>2MiB 后）命中、`many.txt` 250 行全出、名称 `bulk` 801 行窗口化、滚动 50000 点行跳转 `#L1C1-6`（range mark/band=1）重开恢复 scrollTop 50000 不重搜、`--max-preview=1000` 下 `big.txt` 行 `href=/big.txt`、aria/title、点击轻量页顶部（`sourceLite=1`、无锚点）——符合设计。

### 4.2 压测（真实数据）

**A. 仓库根（约 7.6 万文件，含本批证据/测试资产；release 二进制）**

| 场景 | 首条命中 | 总耗时 | 结果 / 扫描 | 备注 |
|---|---|---|---|---|
| 名称 `zzzznotfound`（0 命中） | — | 532ms | scanned 76,076 | 全树只读元数据（76k 文件） |
| 名称 `search` | — | 218ms | 625 命中 | 全树排名后连续发 |
| 内容 `zzzznotfound`（0 命中） | — | 9,334ms | scanned 76,076 | 读完全部文本候选（含 >2MiB 文件；无自动停） |
| 内容 `mirador` | 28ms | 5,297ms | **14,727 行命中** / 76,076 | 行级流（同一文件多行）；152 progress |
| 客户端 300ms 断开（内容 `zzzznotfound`） | — | 2 行后停止 | — | 后续名称查询 251ms；服务端继续健康 |

- 本机实测（行级版）：名称 0.2–0.5s；内容全量 5–9s（首条 28ms）；断开在 300ms 时及时停止；宽泛 `mirador` 结束后服务端 RSS 约 352MB（分配器高水位；通道 16 有界；无界缓冲未复测）。**未做 trigram 索引**（用户暂缓）；名称/内容流式/断开/首条/总耗时/进度曲线/中断/RSS 见 `perf-search` 日志。
- `perf-search`（临时根，release 二进制，01:51）：small 1,006 文件/268 行命中（含 >2MiB 文件、2MiB 后行、260 行多行文件全量）首条 3ms / 总 54ms；many 5,200 文件/5,200 行命中（+10 progress + done，events 5,211，无 5,000 自动停）首条 3ms / 总 165ms / tookMs 164 / progress 到达 21–158ms；客户端读 5 行后 abort：4ms 停下、无 done、之后 small 仍完整；长查询（>100 字符）events=3；RSS 191.7MB。

**B. 浏览器（真实 Chrome；证据实测）**

- 3000 行单文件流式（无默认选中）：1200 行时渲染 18 行、滚到 26400 时 24 行（594..617）、完成时 25 行（594..618）、滚到底 19 行（2981..2999）；显式 ArrowUp 选中末行后窗口为 594..618+2999=26 行；`listHeight` 52,800→96,800→132,000，滚到中部后 `scrollTop` 26,400 不动；完成隐藏 loading 行使体高 +1 行；JS 堆 1.35→2.42→3.14→3.13MB。
- 名称 304 结果：顶/中/底 19/25/19 行（无选中；显式选中后窗外选中行常驻）；2400 行宽泛内容：约 18 行；40 名称窗口追加：节点复用、scrollTop 保持、无默认选中、底部 loading 行位置固定。
- 追加不顶（真实滚轮）：`scrollTop` 0→260 后追加仍 260、前 10 组 rect 不变、无默认选中、不自动滚底；底部行 769–805 / 784–820 四次采样不变。
- 记录恢复：内容中断 35 行 scroll 300/选中 gs-opt-31（窗外仍渲染）→ 恢复窗口 25→26 行（loading 行隐藏）、无新请求；名称中断/完成、内容完成 120 行、点击跳转后恢复、Esc/关闭/遮罩/路由均无新请求；中断摘要「已找到 N 条…」无 loading，完成「找到 N 条…」。

### 4.3 全量验收

- `MIRADOR_FEATURE_JOBS=3 bash tests/run-all.sh` → **`ALL LOCAL CHECKS PASSED`**；总时长 **276s**（功能集成 **219.0s**）；Rust **670 passed / 0 failed / 1 ignored**（16 条 test result 合计）；**96 features / 10,887 assertions**；源码契约 **74**；分支行 **1702**；集成场景 **96**；文档链接最终 **3201**（全量运行时刻 3201）；代码规模 生产 **204** / 测试 **305** / 生产函数 **2527**，超限 0；CSS 18 样式表 / 596 覆盖（预算 596）；JS 基线通过；`baseline-probe --profile=111` PASS；源码性能通过；产物冒烟 **PASS=7 FAIL=0**；依赖审计通过。
- 全量日志 `.logs/run-all-line-fix.log`（本地，未入库）；归档摘录 `evidence/2027-01-01/search-line-streaming/final/run-all-summary.txt`，压测 `final/perf-search.log`。证据 `final/` 使用与全量相同的 02:15:51 二进制（全量 release 构建未改变二进制 mtime）。
- 定向复跑：`BRW-10/11/12` 353/0（160.6s）；证据 `final/build.mjs` 53/53；`perf-search` 通过（小根首条 3ms/总 50ms；5,200 行首条 6ms/总 170ms；中断 3ms；RSS 191.4MB）；均与全量一致，无遗留失败。
- 定向复跑与全量一致；无遗留失败。

### 4.4 用户复核修正（Enter 与固定三列）

- 真实 Chrome 定向（lead，02:15:51 二进制，临时根 7 条命中混合长/短/中文文件名与 1/250/1000 行号）：**22/22 通过**——防抖等待中 Enter 立即发起 1 次请求（<250ms，证据 1.0/1.4ms）且不跳页；结果无默认选中/无 aria；再次 Enter 重新请求（calls+1）不跳页；ArrowDown 选中 gs-opt-1 后 Enter 跳转 `#L1C1-6`；重开恢复高亮行后 Enter 仍搜索（不导航、calls+1、选中清空）；ArrowUp 从无选中选末行再回绕；空查询 Enter 无动作；名称范围 Enter 搜索不跳转、ArrowDown+Enter 打开文件行；桌面列宽 220/56 + gap 16、片段 376 恒定、长名省略/title 完整；移动 390 列宽 104/40 + gap 8、片段 208 恒定、行高 48、无横向溢出。
- 证据（真实 Chrome，02:15:51 二进制）：**53/53、41 张**；新增固定列宽/Enter/恢复截图 35–41；更新无默认选中、ArrowUp 起点、窗口期望等既有检查；未发现真实实现缺陷。
- 集成：BRW-10 248/0、BRW-11 56/0、BRW-12 49/0（353 assertions，160.6s）；旧「首条自动选中/Enter 直接打开」断言全部更新，并新增固定三列与 Enter 场景。
- 全量：见 §4.3（**276s**，功能集成 219.0s）。

## 5. 证据与原型

- 原型（已批准，归档）：[`evidence/2027-01-01/search-line-streaming/prototype/`](../evidence/2027-01-01/search-line-streaming/prototype/)——9 张（流式中 8 条/追加 43 条/完成 128 条/宽泛 1200→4800 窗口化/名称不变/恢复/部分失败/移动端/名称范围）；原型为真实服务数据拆平 + 注入 DOM/虚拟列表（未改生产代码）；初版代码字体/无分隔线被用户反馈后改为正文字体 + 1px 分隔线 + 44/48 行高重拍。
- 文案清单：[`copy-checklist.md`](../evidence/2027-01-01/search-line-streaming/copy-checklist.md)（新增「已找到 N 条匹配/找到 N 条匹配」、右侧 `文件名 行号`、`locate:false` 无障碍/title 文案；删除展开/收起/200 行提示/内容文件头；名称、空态、无结果、失败/重试、键盘提示等不变；**复核修正批次无文案变化**，键盘提示保留原文）。
- 实现后证据：[`final/`](../evidence/2027-01-01/search-line-streaming/final/)——`build.mjs`（真实 release + 真实 Chrome + 临时根；53 项检查）、`flow-probe.js`（仅控制真实 NDJSON 字节交付/截断）、`stream-check.json`（53/53）、41 张截图（桌面 39×1440×900 + 移动 2×390×844：`34-mobile-streaming.png`、`37-fixed-columns-mobile.png`）、`run-all-summary.txt`、`perf-search.log`；证据索引：[`README.md`](../evidence/2027-01-01/search-line-streaming/README.md)。
- 复现：`node docs/testing/evidence/2027-01-01/search-line-streaming/final/build.mjs`；`MIRADOR_PERF_NO_BUILD=1 node tests/perf-search.mjs`。
- 复核修正新增截图 35–41：固定三列（桌面/选中/移动）、恢复记录 Enter 重搜、防抖期间 Enter 搜索、无选中 Enter 重搜、ArrowDown 选中后 Enter 打开；旧截图全部按新语义重拍。

## 6. 已知边界

- **无搜索侧限制的代价**：内容搜索读取全部文本候选（含 >2MiB 文件；仓库根约 7.6 万文件约 5–9s；0 命中也要约 9.3s）；名称全树只读元数据（约 0.2–0.5s）。无自动停/无预算/无隐藏上限；中断 = 点结果、关闭/Esc/遮罩、切范围、改查询、路由变化、断开连接（扫描在下一次 walk/发送处停；通道 16 有界；`perf-search` 中断 4ms）。
- **大结果量**：DOM 恒定（视口 ±6 行 + 选中行；内容与名称同）；但全部已收数据保留在 JS 数组（无隐藏上限）→ 极端宽泛查询内存与结果量成正比（如 3000 行 3.3MB JS 堆；仓库根 `mirador` 14,727 行；服务端宽泛查询 RSS 数百 MB 高水位，分配器保留）；可随时中断/关闭。解析/内存成为问题时可后续做紧凑/增量存储优化，不以上限隐藏。
- **行显示窗口**：完整行文本进入数据/源码；单行显示取首命中前 24 字符起最多约 280 字符（`…` 省略）；命中高亮为窗口内全部命中。行文本极长（如单行 70k 字符）时源码页可定位到 `#L…C…`（普通源码页），列表行只显示窗口。
- **walk 顺序**：按每层文件名字典序（`scale-00..09, 100..109, 11, ...`），不是“自然数字序”；同一文件内行号升序；同一文件的行在单线程顺序扫描下连续出现（未来并行可能被打散，行带文件名+行号仍可辨）。
- **窗口化与恢复**：固定行高 44px / 移动 48px（`--gs-flat-row-h`；回退 44）；resize 重读并保持 scrollTop；恢复先设高度再设 scrollTop；中断记录恢复时 loading 行隐藏 → 视口变高约 1 行、贴近底部的 scrollTop 会被夹到新最大值（属正常；记录保存的是关闭时值；测试已在非贴底位置断言 + 窗口公式严格相等）。**默认无选中**；只有 ↑/↓ 设显式选中后才有选中行（窗外也在 DOM，`aria-activedescendant` 指向它），↑↓ 会滚动到可见并可回绕；恢复记录保留历史选中行/aria 但仅是显示，Enter 仍搜索直到本次再按 ↑/↓；追加不重建未变行/不滚底。
- **Enter 与选中语义**：Enter 默认搜索（不跳页/不打开）；仅本次 ↑/↓ 显式选中后 Enter 打开；恢复记录的历史选中行仅显示，Enter 仍重搜；新词/清空/切范围/重试/Enter 重搜清空选中；空查询 Enter 无动作。恢复后的高亮不代表“Enter 会打开”，需先 ↑/↓ 再选择。
- **固定三列**：桌面 file 220px / line 56px / gap 16px（行 padding 18/16）；≤600px file 104px / line 40px / gap 8px（padding 12/10）；片段列 1fr 随视口变化（证据 1440 下 376px、390 下 208px），但同一视口内不随内容长度/选中变化；文件名超列宽省略（`title`/aria 与行数据保留完整路径）；极长行号（约 7 位以上）在固定行号列内会被裁剪；390px 无横向溢出（320px 由 BRW-12 UI 基础无溢出断言覆盖）。
- **记录范围**：仅最近一次、仅内存；SPA 路由变化保留，整页刷新/新标签不保留；流式中 0 命中不保存；清空/新词/切范围替换；恢复不自动重搜；跨根重开后 href 仍为原根绝对 URL、新查询用当前根前缀；不写 localStorage/sessionStorage。
- **打开模式（超 `--max-preview`）**：内容行 `locate:false` → 普通文件页（Markdown 渲染预览 / HTML 渲染页 / 文本轻量源码页顶部）不定位；轻量源码页保持现状（无行锚点/无范围高亮/无软换行），不新增“返回不支持”；`--max-preview=0` 仍精确定位。小文件仍 `#L<n>C<a>-<b>` + 240 字符蓝带/命中黄底/21px 行盒。
- **编码**：首窗 64KiB 检测一次；>64KiB 且首窗纯 ASCII、后段 GBK 的文件按检测结果（UTF-8）解码（与现有流式 charset 检测语义一致；小文件等价全量）；UTF-32 仅显式 BOM 跳过；二进制 NUL/嗅探、归档/媒体/PDF 不读内容；大文件按块解码，单行可跨块完整保留。
- **名称范围**：视觉/文案/父目录定位/记录行为不变，但 DOM 改为窗口化（无 `.gs-group`/`.gs-section`）；`data-gs-path`、aria-label、`.dir-row.is-return` 定位不变；`mirador:dir-return` 被目标目录页消费后清空（正常）。
- **未覆盖/环境**：本机 macOS + 本地全量；未在 Windows/Linux 实机跑浏览器集成（CI 覆盖）；`error` 事件（扫描任务 JoinError）未做故障注入；服务端“断开停止耗时”无指标，由 `is_closed()` 机制 + 单测 sink + perf 中断 + 后续请求健康间接验证；慢客户端/暂停背压在上一文件组版验证（通道有界+暂停 RSS 24MB），本版通道 16 未重复暂停测量；浏览器/集成覆盖了内容与名称窗口化，未做独立虚拟列表库（自实现固定行高窗口）。

## 7. 未覆盖与后续

1. **索引**（用户暂缓）：IDEA 式持久 trigram 预筛索引（本仓库文本候选约 7,219 文件/183MB，估算索引 15–40MB）可把长查询从秒级降到几十毫秒；需缓存位置/增量失效/首次构建/短查询回退。
2. **内容扫描加速**：并行读 + 按 walk 重排、批量发送；当前顺序流式 7.6 万文件约 5–9s；需压测内存后决定。
3. **`error` 事件故障注入、服务端中断/停止耗时指标、慢客户端吞吐基准**。
4. **跨刷新/跨标签记录**（v1 明确仅内存）。

## 8. 与历史批次关系

- 本批**取代** 2026-12-31 分页（50/页 + 游标 + 预算 + `scope=all`）、本批早期（未提交）的“文件组 + 展开”流式原型，以及 2027-01-01 早批的整块加载态；历史已提交报告与证据保留当时数值与描述（`2027-01-01-search-jump-and-switch` 等）。
- 保持不变：目录/导航、源码页范围高亮/21px 行盒/软换行/分块、文件类型、编码、导出、设置、插件、归档等；本批回归 SRC-01/02/04、SEC-05/08/10、BRW-04 的搜索相关断言。
- 当前基线（本批全量后）：Rust **670/0/1**；96 features / **10,887** assertions；源码契约 **74**；分支行 **1702**；集成场景 96；文档链接最终 **3201**（全量时刻 3201）；代码规模 204/305/2527，超限 0；全量 **276s**（功能集成 219.0s）；定向 BRW-10 248 / BRW-11 56 / BRW-12 49；证据 53/53、41 张（桌面 39 + 移动 2）。
