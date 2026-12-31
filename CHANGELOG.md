# Changelog

> 项目自 2026-12-19 起由 `mdview` 更名为 `mirador`（不做旧名兼容）；以下 3.3.0 及
> 更早版本记录保留当时的旧名与示例。旧 `docs/releases/`、`docs/archive/`、ADR 与
> 旧验收报告已随 2026-12-26 功能维度重建移除，可在 Git 历史中追溯。

## 未发布

> 各批次条目保留当时的验收总数；当前总数以最新批次为准。

### 修复：切标签中止保留已搜到结果 + 两页结果跨跳转/关闭保留（2027-01-01 用户复核 4）

- **问题（用户复核 4）**：① 用户反馈“点结果跳转之后，把内容页的结果清空了”，要求点跳转/关闭回来两页结果都还在；② 用户反馈“中断怎么把已经搜索到的内容给清空了”，要求切标签中止搜索时保留已找到的结果；同时明确**输入框保持共享**、不做每页独立输入。
- **流程**：`node tools/arch-index/preflight.mjs --feature BRW-10 --query 'search tab switch keep partial results persist both tab pages across close reopen jump return savedPages persistForReopen restoreScope' --path web/src/global-search/index.ts --path web/src/global-search/view.ts --no-ccc`（impact 命中 index/view/search.css；`ccc search` 跳过，日志 `.logs/workflow-usage.log`）；仅前端搜索标签页状态，不改后端。
- **流式中切标签保留已收结果**：`switchScope` 无论流式还是 settled 都先 `snapshotResults`（已收到的行/项，含 streaming partial，phase `interrupted`）存入 `session.pages[previous]` 与 `savedPages[previous]`，再 `cancelRequest`（abort、丢弃 DOM view 但保留缓存）。切回原标签（同 query）恢复「已找到 N …」、无 loading、不自动续搜、无选中、scrollTop 保持；按 Enter/点搜索才从 0 重搜（旧流保持 aborted）；0 命中在途无内容可留（不缓存）。
- **两页结果页跨关闭/跳转/路由保留**：新增模块级 `savedPages`（每标签页 `{query, scope, rows|items, total, scrollTop, phase}`）与 `restoreScope`；删除 `lastSnapshot`/`saveSnapshot`。`closeSearch` → `persistForReopen` 先快照当前活跃页（含 partial、settled 0 命中/失败）写入 `session.pages`/`savedPages`，另一页原样保留；`restoreScope` = 活跃页存在则活跃 scope，否则另一页存在则另一 scope，否则 null。`openSearch` 用 `{ ...savedPages }` 初始化 `session.pages` 并恢复 `restoreScope` 页（输入框填该页 query）；无任何页则默认名称空态。于是内容页 + 名称页都有结果时，点名称结果跳转/路由/关闭再回来：活跃页恢复，切另一页也恢复其自身结果（同 query、无请求、无 loading、无选中、scrollTop 保持、两页不混）；整页刷新清空（仅内存）。
- **只替换当前页**：`startRequest`（Enter/两按钮/带查询重试）先 `cancelRequest`、`delete savedPages[session.scope]`、`delete session.pages[session.scope]`，另一页结果页跨关闭仍在；空查询重试只清当前页的 `savedPages`/`session.pages` 并回当前标签空态。共享输入框与 query 匹配规则不变（切页仅当 `cached.query === 当前 trim 输入` 时恢复，否则目标空态保留草稿；输入/清空仍零请求、不中止、不清当前结果）。
- **同步**：`web/src/global-search/index.ts`（仅此生产文件；`view.ts`/`search.css` 未改）；`tests/check-source-contracts.mjs`（check 3 新名 `client searches only on explicit Enter/search-button submit; typing never searches; tab switches abort and keep received pages; both tabs survive close/reopen`，新增 `savedPages`/`restoreScope`/`persistForReopen`/`pages: { ...savedPages }`/`delete savedPages[session.scope]` 断言与 `lastSnapshot`/`saveSnapshot` 移除断言；仍 **74** 项）；集成 `_search-10-stream-lifecycle.mjs`、`_search-12-ui.mjs`、`_search-11-ui.mjs`、`_search-10-ui.mjs`、`_search-10-stream-ui.mjs`、`_search-probe.mjs`；规范 BRW-10/11/12、BRW-04、architecture、tests/README、夹具 README；证据 `final/build.mjs` + 截图/README/copy-checklist；报告/AGENTS/testing 索引。
- **验收**：`MIRADOR_FEATURE_JOBS=3 bash tests/run-all.sh` → `ALL LOCAL CHECKS PASSED`（**284s**，功能集成 228.3s）；Rust **670/0/1**；96 features / **10,987** assertions；源码契约 **74**；分支行 **1703**；集成场景 96；文档链接 **3269**；代码规模 204/306/2527；CSS 18/596；冒烟 7/0。定向 BRW-10 **312/0**、BRW-11 **68/0**、BRW-12 **73/0**（**453** assertions，180.5–181.2s，三次干净复跑一致）。证据 **85/85、74 张**（桌面 69 + 移动 5；`build.mjs` 2811 行；04:29:56 二进制；generatedAt 04:49:56；复跑两次 85/85）；`perf-search` 通过（小根首条 4ms/总 54ms；5,200 行首条 3ms/总 164ms；中断 3ms；RSS 191.6MB）；真实 Chrome 复核 `review4-probe` 10/10。
- **未包含 / 边界**：不改后端/索引/编码/打开模式；不改窗口化/固定三列/长路径窗口/双按钮/空态文案；不做每页独立输入框（共享输入框保持）；两页结果页仅内存、不跨整页刷新、不写存储；`query` 不匹配的切页规则不变。

### 修复：右侧「搜索」按钮 + 标签页独立结果/切换中止（2027-01-01 用户复核 3）

> 复核 4 已修订其中“流式中切标签丢弃 partial/不复活”“其他页缓存不跨关闭”“关闭只恢复最后真实 settled 搜索/重开默认名称空态”和 `lastSnapshot` 语义（改为每标签页结果页跨关闭/跳转保留），输入框仍共享；本节保留复核 3 当时的记录，最新见上。

- **问题（用户复核 3）**：① 用户反馈“没有搜索按钮，点搜索图标也没用”；② 切换「名称/内容」时未终止搜索、旧页结果留在另一标签，要求两页结果拆开、切换时终止搜索。
- **流程**：`node tools/arch-index/preflight.mjs --feature BRW-10 --query 'search submit button per-tab results abort on tab switch switchScope pages cache' --path web/src/global-search/index.ts --path web/src/global-search/view.ts --path web/src/styles/search.css --no-ccc`（impact 命中 index/view/search.css；`ccc search` 跳过，日志 `.logs/workflow-usage.log`）；仅前端搜索入口与标签页状态，不改后端。
- **右侧可见「搜索」按钮**：`.gs-field` 内 input 之后新增 `<button class="action primary gs-submit-text" type="button" data-gs-submit-text>搜索</button>`（桌面 40px、≤600px 44px，沿用主按钮 token/焦点环）；点击、Enter、左侧 `.gs-submit` 图标共用 `submitSearch`，空词无请求、点击焦点回输入；左侧图标按钮保留；空态改「输入关键词，按 Enter 或点击搜索，搜索文件名或目录名。/ …文件内容。」；键盘提示仍「Enter 搜索 · Esc 关闭」。
- **标签页独立结果 + 切换中止搜索**：`switchScope` 在流式中（state streaming/controller）立即 abort、丢弃 partial（不缓存、不复活）；settled 页切走先快照进 `session.pages[scope]` 并更新 `lastSnapshot`，再 `cancelRequest` 切目标；目标页仅当缓存 `query === 当前 trim 输入` 时 `restoreSearch` 恢复（无请求/无选中/scrollTop 保持），否则显示目标空态并保留草稿；切换永不自动搜索；名称/内容结果互不混入；新搜索清当前页缓存；输入/清空仍零请求、不中止当前流、不清当前结果/记录；`saveSnapshot` 仅当前页有真实快照才覆盖 `lastSnapshot`（切到空页关闭保留上次真实 settled；流式中切走关闭→重开默认名称空态；其他页缓存不跨关闭）。
- **同步**：`web/src/global-search/{index,view}.ts`、`web/src/styles/search.css`；`tests/check-source-contracts.mjs`（BRW-10 分组 `explicit submit` 7 项/共 **74**；check 3 新名 `client searches only on explicit Enter/search-button submit; typing never searches; tab switches abort and keep per-tab results`；check 7 双按钮共用 submitSearch）；集成 `_search-10-ui/_search-10-stream-ui/_search-10-stream-lifecycle/_search-11-ui/_search-12-ui/_search-probe`（新增 lifecycle helper，测试文件 306）；规范 `BRW-10/11/12`、`BRW-04`、`docs/architecture.md`、`tests/README.md`、夹具 README；证据 `docs/testing/evidence/2027-01-01/search-line-streaming/`（**70/70、61 张**=桌面 56+移动 5，旧 49 张重生成，build 2356 行）；报告/CHANGELOG/AGENTS/索引。
- **验收**：定向 `node tests/run-feature.mjs BRW-10 BRW-11 BRW-12 --jobs 1` → BRW-10 **296/0**、BRW-11 **68/0**、BRW-12 **69/0**（**433** assertions，**171.3–171.4s**，两次干净复跑一致；03:47:08 二进制）；证据 **70/70、61 张**（桌面 56 + 移动 5）；`perf-search` 通过（小根首条 4ms/总 50ms；5,200 行首条 3ms/总 159ms；中断 3ms；RSS 191.4MB）；全量 `MIRADOR_FEATURE_JOBS=3 bash tests/run-all.sh` → **`ALL LOCAL CHECKS PASSED`（277s；功能集成 223.1s）**；Rust **670/0/1**；96 features / **10,967** assertions；源码契约 **74**；分支行 **1703**；文档链接最终 **3236**（全量时刻 3236）；代码规模 204/**306**/**2527**，超限 0；CSS 18/596；产物冒烟 7/0。
- **说明**：本轮全量首跑即全绿；集成/证据迭代中的失败均为断言/夹具口径（按钮亚像素、恢复后 data-state、3 字符查询 href 列、CDP Enter 的 text、切页断言等），无实现缺陷。
- **未包含**：不改后端/索引/编码/打开模式；不改窗口化/固定三列/长路径窗口；其他标签页缓存仅本次会话打开期间保留、不跨关闭；未新增“清空即重置”行为（清空仍只清文本，切换才中止/分页）。

### 修复：搜索只由显式提交发起 + 去掉键盘选行 + 长文件名命中可见（2027-01-01 用户复核 2）

> 复核 3 已修订标签切换规则（终止搜索 + 两页独立缓存）、空态文案（点击搜索）并新增右侧可见「搜索」按钮；本节保留复核 2 当时的记录。

- **问题（用户复核 2）**：① 输入/切标签会自动发请求，流式中改词/切标签会中止当前流；用户要求只有 Enter 或点搜索按钮才发起搜索，改词/切标签/清空不中止，下一次搜索才中止上一个。② 去掉 ↑↓ 明确选中行 + Enter 打开逻辑。③ 长文件名结果看不到命中位置（`<mark>` 被末尾省略号裁掉、无完整路径 title）。
- **流程**：`node tools/arch-index/preflight.mjs --feature BRW-10 --query 'explicit search submit enter button remove keyboard selection abort streaming long filename match' --path web/src/global-search/index.ts --path web/src/global-search/view.ts --path web/src/styles/search.css --no-ccc`（impact 命中 index/view/search.css；`ccc search` 跳过，日志 `.logs/workflow-usage.log`）；仅改前端搜索语义/名称路径窗口，不动后端 API/限制。
- **唯一入口 / 不中止**：删除 `SEARCH_DEBOUNCE_MS`/timer/`input` 监听/`onInput`；输入、清空、切「名称/内容」只改输入/active tab（空态更新文案），**零请求、不 abort、不清旧结果、不改记录**；旧结果属 `lastScope/lastQuery`，active tab/草稿只为下一次搜索；下一次 Enter/搜索按钮/重试才 abort 旧流并以当前标签+输入从 0 搜索；关闭/Esc/遮罩/点结果/路由仍中止并保存上次真实搜索；关闭未提交草稿/切标签后重开恢复上次真实搜索。
- **搜索按钮 / 无键盘选行 / 文案**：左侧放大镜改为 `<button class="gs-submit">`（32×40 热区、hover/focus、aria/title「搜索」、点击与 Enter 共用 `submitSearch`、焦点回输入）；删除 `selected`/`explicitSelection`/`syncSelection`/`selectResultRow`/`aria-activedescendant`/记录 selected/窗口选中行/选中 CSS；Enter 永远只搜索（空词无动作），Arrow 键不选行，行只点击（或原生链接激活）打开；空态「输入关键词，按 Enter 或点击搜索图标，搜索文件名或目录名。/ …文件内容。」、键盘提示「Enter 搜索 · Esc 关闭」；清空（×）只清文字，不中止/不清结果。
- **长文件名**：名称行路径窗口——首命中前 12 字符、≤160（首命中完整可扩展，>160 查询窗口随之扩展）、前后 `…`，命中 `<mark>` 必在可视区；`title`/aria/`data-gs-path` 完整路径；点击父目录定位不变；内容保持 24/280。
- **同步**：`web/src/global-search/{index,view}.ts`、`web/src/styles/search.css`；`tests/check-source-contracts.mjs`（BRW-10 分组 `explicit submit`，7 项/共 **74**；新检查名 `client searches only on explicit Enter or search-button submit; typing and tab switches never search or abort`、`Enter always submits a search; there is no keyboard row selection or Enter-opens-row path`）；`tests/integration/browse/{_search-10-ui,_search-10-stream-ui,_search-11-ui,_search-12-ui,_search-probe}.mjs`；规范 `BRW-10/11/12`、`BRW-04`、`SRC-03`、`docs/architecture.md`、`tests/README.md`、夹具 README；证据 `docs/testing/evidence/2027-01-01/search-line-streaming/`（**60/60、49 张**=桌面 45+移动 4，旧 41 张重生成）；报告/CHANGELOG/AGENTS/索引。
- **验收**：定向 `node tests/run-feature.mjs BRW-10 BRW-11 BRW-12 --jobs 1` → BRW-10 **283/0**、BRW-11 **68/0**、BRW-12 **58/0**（409 assertions，**164.8–165.9s**）；证据 **60/60、49 张**（03:24:42 二进制）；`perf-search` 通过（小根 268 行首条 4ms/总 52ms；5,200 行首条 5ms/总 162ms；中断 4ms；RSS 191.8MB）；全量 `MIRADOR_FEATURE_JOBS=3 bash tests/run-all.sh` → **`ALL LOCAL CHECKS PASSED`（274s；功能集成 223.5s）**；Rust **670/0/1**；96 features / **10,943** assertions；源码契约 **74**；分支行 **1703**；文档链接最终 **3211**（全量时刻 3210）；代码规模 204/305/**2525**，超限 0；CSS 18/596；产物冒烟 7/0。
- **失败与修复记录**：首轮全量在 `unit_ui` 失败——旧搜索 token 黑名单命中新按钮 class 中的 `search-submit`（`gs-search-submit`）；未放宽黑名单，按钮 class 改名 `gs-submit`（行为不变），同步测试/证据/文档后 `unit_ui` 80/0、集成 409/0、证据 60/60、全量复跑全绿。
- **未包含**：不改后端/索引/编码/打开模式；不新增可见按钮文字；清空只清文本（不中止/不清结果）；320 长路径仅基础无溢出断言，几何证据在 1440/390。

### 修复：搜索框 Enter 触发搜索 + 内容行三列固定宽度（2027-01-01 用户复核）

> 以下为复核 1 当时的实现与验收数值（自动搜索/↑↓ 选中模型、契约 74、分支行 1702、证据 53/53、41 张等）；复核 2 已改为显式提交/无键盘选行/长路径窗口，见上一条。

- **问题（用户复核）**：① 搜索框获得焦点后按 Enter 触发的是“打开当前结果”，而不是搜索（旧版沿用首条命中自动选中 + Enter 打开）；② 内容结果行三列未固定宽度，文件名/行号长度变化会挤占左侧片段列。
- **流程**：复核修正前运行 `node tools/arch-index/preflight.mjs --feature BRW-10 --query 'global search input enter key selection fixed columns' --path web/src/global-search/index.ts --path web/src/styles/search.css --no-ccc`（impact 命中 index.ts 37 处、view.ts、search.css；`ccc search` 因已知落点跳过，日志 `.logs/workflow-usage.log`）；仅改 Enter/选中语义与内容行固定列宽，不新增文案/页面/后端限制。
- **Enter = 搜索，无默认选中**：`web/src/global-search/index.ts` 移除 hit 到达自动选中首条（`session.selected=-1`、无 `aria-activedescendant`）；输入框 Enter 在无显式选中时立即 `startRequest(session, query, true)` 重搜当前查询（含 300ms 防抖等待期间、完成后、恢复记录后；空查询无动作），不跳页；只有本次 ↑/↓ 设 `explicitSelection=true` 才在 Enter 打开选中行（从无选中：↓→第 1 行，↑→末行）；恢复记录仍显示历史选中行/aria，但 `explicitSelection=false`，先 Enter 仍搜索；新查询/清空/切范围/重试/Enter 重搜重置。
- **固定三列**：`web/src/styles/search.css` 内容行改 `grid-template-columns: minmax(0,1fr) var(--gs-flat-file-col) var(--gs-flat-line-col)` + 固定 `column-gap`；桌面 file 220px / line 56px / gap 16px（行 padding 18/16）、≤600px 104/40/8（padding 12/10）；片段 1fr 跨行恒定；`.gs-meta { display: contents }`；文件名右对齐列内省略（`title` 完整路径）、行号右对齐 tabular；选中/分隔线/字体/行高 44/48 不变；**零文案变化**（键盘提示保留「↑↓ 选择 · Enter 打开/定位 · Esc 关闭」）。
- **同步**：`web/src/global-search/index.ts`、`web/src/styles/search.css`；`tests/check-source-contracts.mjs`（BRW-10 现 7 项，共 **74**）；`tests/integration/browse/{_search-10-ui,_search-10-stream-ui,_search-11-ui,_search-12-ui}.mjs`；规范 `BRW-10/11/12`、`BRW-04`、`docs/architecture.md`、`tests/README.md`、夹具 README；证据 `docs/testing/evidence/2027-01-01/search-line-streaming/`（**53/53、41 张**，新增 35–41）；报告 `docs/testing/reports/2027-01-01-search-line-streaming.md`。
- **验收**：定向 `node tests/run-feature.mjs BRW-10 BRW-11 BRW-12 --jobs 1` → BRW-10 **248/0**、BRW-11 **56/0**、BRW-12 **49/0**（353 assertions，**160.6s**）；证据 **53/53、41 张**（桌面 39 + 移动 2；02:15:51 二进制）；`perf-search` 通过（小根 268 行首条 3ms/总 50ms；5,200 行首条 6ms/总 170ms；中断 3ms；RSS 191.4MB）；全量 `MIRADOR_FEATURE_JOBS=3 bash tests/run-all.sh` → **`ALL LOCAL CHECKS PASSED`（276s；功能集成 219.0s）**；Rust **670/0/1**；96 features / **10,887** assertions；源码契约 **74**；分支行 **1702**；文档链接最终 **3201**（全量时刻 3201）；代码规模 204/305/2527，超限 0；CSS 18/596；产物冒烟 7/0。
- **未包含**：不改键盘提示文案；不改编码/扫描/索引范围；固定列宽几何证据在 1440/390（320px 只由 BRW-12 基础无溢出断言覆盖）。

### 行级流式搜索 + JetBrains 行布局 + 搜索记录保留（2027-01-01）

> 首次交付时的验收数值（契约 72、分支行 1700、证据 45/45、34 张、首条自动选中）保留在本节；随后用户复核修正见上一条。

- **单一流式 API（不保留多版本）**：`GET /_search?__mirador=search&q=…&scope=name|content` 只返回一条 `application/x-ndjson` 流：`hit` / `progress`（每 500 普通文件）/ `done`（`stop:"complete"`、`scannedFiles`、`tookMs`）/ `error`；`scope` 缺省 `name`，`all`/空/未知 → JSON 400 `invalid_scope`；`cursor` 忽略；错误仅 `empty_query`/`invalid_query`/`invalid_scope`；HEAD 成功 NDJSON 头 + `Content-Length: 0` 不扫描、错误 JSON 400 头；方法矩阵/真实 `_search` 文件优先/多根/日志脱敏不变。删除分页 JSON、`hasMore`/`nextCursor`、`v2` 游标、`invalid_cursor`、`scope=all`、`MAX_FILES_SCANNED=5000`、`TIME_BUDGET_MS=3000`、`MAX_RESULT_FILES=50`、`partial`、`cursor.rs`。
- **内容范围 = 行级流式**：每条匹配行一个 hit `{kind:"line",path,line,text 完整物理行,href,locate}`；`text` 去行尾 `\r`、保留缩进/空白、不 trim/不截断；walk 顺序（每层文件名字典序）、文件内行号升序、命中即发；`href` 未超 `--max-preview` 为 `#L<n>C<start>-<end>`（首次命中、Markdown/HTML/XHTML `?raw=1`），超限为普通文件页（无 `?raw=1`/无 `#L`）、`locate:false`（打开文件不定位；轻量源码页保持现状，不新增锚点/不“返回不支持”）；`--max-preview=0` 仍定位。名称范围不变（file/dir 项、全树排名后连续发）。
- **去掉搜索侧限制**：删除查询 100 字符、单文件 2MiB、每文件 200 行、片段 240 字符、`QueryTooLong`/`query_too_long`；查询长度/文件大小/每文件行数/行文本/结果数均无上限；不再因大小跳过文件；内容候选（归档/媒体/PDF/二进制仅路径、嗅探、UTF-32 BOM 跳过）保留；大文本**分块流式解码**（首窗 64KiB 检测一次：BOM→UTF-16 启发→UTF-8→chardetng；`encoding_rs` 增量解码、`\n` 切行去 `\r`；长行/多字节/代理对/CRLF 跨块；内存=当前行+64KiB 级缓冲）。
- **JetBrains 行布局 + 两范围窗口化**：内容 flat 行（左片段+`<mark>` 命中，右 `文件名  行号`，完整路径 title；整行点击；无文件头/展开/收起/200 行提示）；行高 44px/移动 48px（`--gs-flat-row-h`）、1px `outline-variant` 分隔线、hover/选中沿用现有 token、片段用应用正文字体 13/20（不新增字体/配色/圆角/动效）；**内容与名称两个范围统一窗口化**（`.gs-list.gs-flat-list` 只渲染视口 ±6 行 + 选中行；高度=total×行高、`flex:0 0 auto`、`overflow-anchor:none`；追加只增数据/total/高度/计数、rAF 合并摘要与窗口、不重建未变行/不移动已有行/不自动滚底；名称 `a.gs-item.gs-name-row.gs-file|gs-dir` 视觉/高亮/选中/`data-gs-path`/aria/父目录定位不变、无 group/section 包装）；选中行常驻、↑↓ 滚动可见、Enter 点击、resize 保持 scrollTop。
- **搜索记录保留（v1 仅内存，数据快照）**：内容 `rows`/名称 `items` + total + selected + scrollTop + phase（done/interrupted/failed）；跳转、Esc、关闭按钮、遮罩、路由变化都保存；重开恢复不自动重搜（先 total/高度→scrollTop→窗口）；中断摘要「已找到 N 条匹配/个结果」无 loading；完成「找到 N 条匹配/个结果」；部分失败保留行 + 底部失败行；0 命中 done→无结果、failed→整块失败；流式中 0 命中不保存；新词/清空/切范围替换；整页刷新不保留；输入框无 `maxlength`。
- **其余流式交互**：无遮罩/无整块「正在搜索…」/无停止按钮；底部固定 loading 行（列表滚动区外、键盘提示上）；点任意结果中断并导航；重试=整体重来（清空回 0、同查询同范围新流、不续传不合并、焦点回输入框）；300ms 防抖、首条自动选中、标签按住不抢焦点、流式期间保持面板高度、空态/无结果/失败/重试/移动端/深色/打印/减动效沿用。
- **文案**：内容摘要「已找到 N 条匹配」→「找到 N 条匹配」；名称仍「已找到 N 个结果」→「找到 N 个结果」；右侧 `文件名  行号`；`locate:false` 行「打开 {path}（仅打开文件）」/`title`「{path}（文件过大，仅打开文件）」；删除内容范围「展开全部」「收起」「仅显示前 N 行」与文件头；其余不变（清单：`docs/testing/evidence/2027-01-01/search-line-streaming/copy-checklist.md`）。
- **原型迭代**：按用户反馈把片段从代码字体改回应用正文字体、加 1px 行分隔线、行高 40→44/48、文件名加重/行号变淡；用户提醒文件搜索多结果也会卡 → 名称范围也接入窗口化；原型 9 张 + 文案清单已归档。
- **压测/实测**：`perf-search`：small 1,006 文件/268 行（含 >2MiB 命中、2MiB 后行、260 行不截断）首条 3ms/总 54ms；many 5,200 文件/5,200 行 + 10 progress 首条 3ms/总 165ms；中断 4ms、之后仍完整；长查询 events=3；RSS 191.7MB。仓库根 76,076 文件：名称 0.22–0.53s；内容 `zzz` 9.33s、`mirador` 首条 28ms/总 5.30s/14,727 行命中；300ms 断开→2 行后停、后续 251ms；宽泛后 RSS≈352MB（分配器高水位）。浏览器：3000 行单文件流式 25→25→26 行、JS 堆 1.36→3.32MB；名称 304 结果 19/26/20 行；2400 行约 18 行；追加不顶（scrollTop 260→260、底部行位置不变）；记录恢复无新请求。
- **同步**：`src/server/search.rs`、`search/{scan,text,snippet,query}.rs`（删除 `cursor.rs`）；`web/src/global-search/{index,view}.ts`、`web/src/styles/search.css`；`tests/check-source-contracts.mjs`（BRW-10 现 5 项，共 72）；单元（`unit_browse` 98/0 含新增 `_search_limits.rs`、`unit_security` 32/0）、集成（`_search-10-http/ui/stream-ui`、`_search-11-*`、`_search-12-*`、`_search-ndjson.mjs`、`_search-probe.mjs`；删除 `_search-10-pages.mjs`）、`perf-search.mjs` 重写；规范 BRW-10/11/12、SRC-01..04、SEC-05/08、DLV-05、BRW-04、架构、夹具 README、`tests/README.md`、功能目录（1700 分支行）；证据 `2027-01-01/search-line-streaming`（原型 9 张 + 实现后 34 张 / 45 项检查）、报告、CHANGELOG、AGENTS 与索引。
- **验收**：`MIRADOR_FEATURE_JOBS=3 bash tests/run-all.sh` → `ALL LOCAL CHECKS PASSED`（**274s**，功能集成 214.9s）；Rust **670 passed / 0 failed / 1 ignored**；96 features / **10,867 assertions**；源码契约 72；分支行 1700；文档链接 3162（最终；全量时刻 3258）；代码规模 204/305/2527，超限 0；CSS 18/596；产物冒烟 7/0；`perf-search` 通过；证据 45/45。定向：BRW-10 230/0、BRW-11 55/0、BRW-12 48/0（333，147.6s）；`unit_browse` 98/0；`unit_security` 32/0。
- **未包含**：trigram 索引（用户决定暂缓，见报告 §7 估算）；内容并行扫描；`error` 事件故障注入与服务端中断耗时指标；跨刷新/跨标签记录（v1 仅内存）。

### 修复：命中范围高亮与行号行盒对齐（2027-01-01）

- **问题（用户复核）**：单行/包裹行命中时，`.gutter a.target` 是 21px 行盒，而范围蓝带/命中盒按 Range 字形行高（约 18px）绘制并另加 `a.target`，行号块与色带高度对不上。
- **修复**：范围高亮改为按显示行盒（`line-height`，21px）对齐——`.source-target-line` 蓝带与 `.source-target-match` 命中盒都取整行盒高度；**带范围时不再加 `a.target`**（蓝带从行号列起覆盖整行）：单行 = 21px 整行带，包裹行 = 行数×21px；直接 `#L<n>`（无范围）仍是 `a.target` + 整行覆盖层，超高行仍是 21px `a.target-start`。
- **同步**：`web/src/islands/source-highlight.ts`（行盒对齐、范围模式不加 gutter 目标）、`web/src/styles/m3-components.css`（注释）、`tests/integration/browse/_search-10-ui.mjs`、`tests/integration/source/_view-src02.mjs`、证据 `docs/testing/evidence/2027-01-01/search-jump-and-switch/final/`（重拍 7 张 / 8 项检查：蓝带 84px、命中盒 21px、短行 21px 整行带无 `a.target`）；规范 BRW-10/12、SRC-01/02；报告与 AGENTS 基线。
- **验收**：定向 `BRW-10` 131/0、`BRW-12` 41/0、`SRC-02` 71/0、`SRC-04` 112/0；`node docs/testing/evidence/2027-01-01/search-jump-and-switch/final/build.mjs` 8/8；全量 `MIRADOR_FEATURE_JOBS=3 bash tests/run-all.sh` → **`ALL LOCAL CHECKS PASSED`（231s；功能集成 177.7s）**；Rust **662 passed / 0 failed / 1 ignored**；**96 features / 10,745 assertions**；分支行 1689；文档链接 **3039**；代码 205/302/2521。
### 内容命中精确跳转 + 切换范围稳定性（2027-01-01）

- **行为（两项原型均已确认；命中范围按用户选择的“统一模型”）**：
  - **统一命中范围**：每条内容行 `href` 增加首次命中的行内范围 `#L<n>C<start>-<end>`（Markdown/HTML/XHTML 为 `?raw=1#L…`；1 基、含首尾、显示物理行字符列，含前导空白；短行与超长行同一形式，JSON 字段集不变）。源码页对带范围链接只高亮命中附近：**240 字符上下文蓝带**（`.source-target-line`，短行即整行）+ **命中黄底**（`.source-target-match`，与搜索 `<mark>` 同色，跨折行逐行盒）+ 滚动到命中；不再整行涂蓝；`a.target` 仅在折行 ≤2 视口时加。**直接 `#L<n>`**（行号栏/旧链接/手动地址）：普通行保持整行高亮；折行后高于 2 个视口的超长行不整行涂蓝，只亮 **21px 行号小条**（`a.target-start`）并滚到行首。非法/越界范围回退整行定位；软换行/resize/分块重排后重算。
  - **切换稳定性**：鼠标在 `名称`/`内容` 标签按下时不把焦点移出输入框（`mousedown` 阻止默认；焦点环/光标不闪），松手才切换；切换/重新输入/重试进入加载态时保持当前弹窗高度（结果区临时 `min-height`，按切换前高度计算），结果/无结果/空态/失败渲染时清除并恢复自然高度；键盘 Tab/Enter/空格/←→ 与焦点归位不变。
  - **零文案变更**：无新增提示行/按钮/浮层文字/快捷键；搜索面板、摘要、展开、分页、`scope=all` 兼容、不写 URL/存储均不变；不做虚拟化；软换行（#233）保留。
- **同步**：`src/server/search/{snippet,scan,search}.rs`（`Snippet` 命中 span、`ScanLine::match_start/match_end`、内容行 `#L<n>C<a>-<b>`）；`web/src/islands/source-highlight.ts`（hash 解析、Range 矩形、蓝带 + 命中盒、滚动、超高行降级、分块/软换行重算）；`web/src/global-search/{index,view}.ts`（标签 `mousedown`、加载态保持高度、settled 清除）；`web/src/styles/m3-components.css`（`.source-target-match`、`a.target-start`）；测试同步（`tests/unit/browse/search.rs` 新命中范围用例；`_search-10-{http,ui}.mjs`、`_search-12-{http,ui}.mjs`、`_view-src02.mjs`、`_view-src04.mjs`）；规范 `BRW-10`、`BRW-12`、`SRC-01`、`SRC-02`、`SRC-04`、`docs/architecture.md`、夹具 README、功能目录（1689 分支行）；证据 `docs/testing/evidence/2027-01-01/search-jump-and-switch/`（已批准原型 2 套 + 实现后 7 张/8 项检查）；报告 `2027-01-01-search-jump-and-switch.md`；`AGENTS.md` 与索引计数。
- **验收**：`MIRADOR_FEATURE_JOBS=3 bash tests/run-all.sh` → **`ALL LOCAL CHECKS PASSED`（228s；功能集成 180.7s）**；Rust **662 passed / 0 failed / 1 ignored**；**96 features / 10,745 assertions**（原 10,735）；分支行 **1689**；集成场景 **96**；源码契约 **69**；CSS 18 / 596；代码规模 生产 **205** / 测试 **302** / 生产函数 **2521**，超限 0；文档链接 **3039**（全量运行时刻 3039）。定向：`unit_browse` 90/0；BRW-10 131/0；BRW-11 39/0；BRW-12 41/0；SRC-01 186/0、SRC-02 71/0、SRC-03 42/0、SRC-04 112/0；证据 `final/build.mjs` 8/8、7 张。
- **未包含**：用户提出的“不自动停的流式搜索 + 手动停止”与“跳转后保留搜索记录”两项新需求，方案/原型待确认后另批实现。
### 搜索双范围（JetBrains 式「名称 / 内容」，BRW-12 新功能点）（2026-12-31）

- **行为（用户确认）**：搜索浮层改为**一个输入框 + `名称`（默认）/ `内容` 两个范围标签**，标签下方**无范围提示行**（删除 `.gs-scope`），直接是结果区。**名称**：只按路径找文件与目录（隐藏/生成目录、空目录纳入；链接/特殊/归档仅自身路径；非标准名排除）；全局排序（basename 完全>前缀>子串>仅路径 → 路径深度 → 小写路径 → 原路径），`fixture` 首条为 `fixture/`（仓库根为文件夹靠前，`docs` 首条 `docs/`）；50 条/页、偏移游标 `v2.name.50.`；结果单行（文件无内容行/无展开/无徽标）；**文件与文件夹都只定位**——点击/Enter 回父目录并居中高亮该行（`mirador:dir-return`，约 2.2s），不提供行内「打开/进入/定位」按钮。**内容**：只按文件内容命中，只列带匹配行的文件（**无目录行、无仅路径项**；二进制/媒体/PDF/归档/超大只在名称范围按名字出现）；沿用 3 行 + 展开全部/收起（收起在末尾）、200 行上限、文件头定位、内容行进源码页行、页内按路径排序 + 跨页 walk 续接 + 50 文件/页 + 5000 文件/3000ms 预算/空页续取/失败重试；游标 `v2.content.<walkSkip>.`。切换标签保留关键词、立即请求、取消在途、重置选中/滚动/展开、焦点回输入框；标签上 `←`/`→` 可切换；空查询切换只换占位符/空态文案；每次打开默认名称；不写 URL/存储。`scope=all` 仍为 API 缺省（旧混合行为 + `v2.all.` 游标），UI 不再暴露；非法/空 scope → 400 `invalid_scope`；`v2` 游标绑定 scope/查询/根/位置，旧 `v1` 失效；跨 scope/根/查询/篡改 → 400 `invalid_cursor`。文案：占位符/无障碍名（名称「搜索文件名或目录名」/内容「搜索文件内容」）、空态/无结果按范围、摘要（名称「个结果」/内容「个文件」）、键盘提示（名称「Enter 定位」/内容「Enter 打开」）。
- **同步**：`src/server/search/{query,cursor,scan,search}.rs`（`SearchScope`/`parse_scope`/`InvalidScope`、`v2` 游标、`scan_names_page`/`scan_content_page`/`NameOutcome`、`PageData` 分派）；`web/src/global-search/{view,index}.ts`（标签、范围文案/摘要/分节、切换/取消/焦点、CSS 移除 `.gs-scope` 加 `.gs-tabs/.gs-tab`）；新增 `docs/features/browse/search/BRW-12.md`、`tests/fixtures/browse/search/BRW-12/`、`tests/unit/browse/_search_scopes.rs`（`brw_12_search_scopes`，6 测）、`_search-12-{http,ui}.mjs`、`_search-10-pages.mjs`；重写 `_search-10-ui.mjs`；更新 `_search-10-http.mjs`/`_search-11-{http,ui}.mjs`/单元游标测试/`perf-search.mjs`；`BRW-10/BRW-11` 规范、`docs/architecture.md`、`tests/README.md`、`DLV-05`、taxonomy（96 features / 1686 分支行 / 96 场景）、交付计数（95→96）、`AGENTS.md`；证据 `docs/testing/evidence/2026-12-31/global-search-scopes/`（已批准原型 `prototype/` 9 张 + 实现后 `final/` 8 张 / 10 项检查）；报告 `2026-12-31-global-search-scopes.md`。
- **流程**：`preflight --feature BRW-10 --query 'search scope name content cursor ranking pagination tabs switch' --path src/server/search.rs --path src/server/search/cursor.rs --path src/server/search/query.rs --path web/src/global-search/view.ts --path web/src/global-search/index.ts --no-ccc`（`.logs/preflight-dual-scope.out`）：命中 BRW-10 规范与 25 个相关文件，确认 `scan.rs`/`query.rs`/`cursor.rs`/`search.rs`/`global-search/{view,index}.ts`/`search.css` 落点，影响 BRW-10/11/12 与交付计数。
- **验收**：`MIRADOR_FEATURE_JOBS=3 bash tests/run-all.sh` → **`ALL LOCAL CHECKS PASSED`（299s；功能集成 178.0s）**；Rust **661 passed / 0 failed / 1 ignored**；**96 features / 10,735 assertions**（BRW-10 130、BRW-11 39、BRW-12 39；原 10,700）；分支行 **1686**；集成场景 **96**；源码契约 **69**；CSS 18 / 596；代码规模 生产 **205** / 测试 **302** / 生产函数 **2509**，超限 0；文档链接 **2993**（全量运行时刻 2991）。定向：`unit_browse` 89/0；BRW-10 130/0；BRW-11 39/0；BRW-12 39/0；`perf-search` 通过（名称/内容范围与 scope 分页；5,000 文件页 1 104ms/页 2 11ms；120 文件三 scope 50/50/20 各 0–3ms）；`global-search-scopes/final/build.mjs` 10/10；真实仓库根名称范围 0.2–0.6s/页（56,135 文件、仅元数据、无缓存）。全量首跑在 `rust clippy` 停在新增 `_search_scopes.rs` 的 2 个 lint（`needless_lifetimes`/`comparison_to_empty`），修正后复跑全绿（299s）。

### 搜索范围对齐目录页 + 目录名命中（BRW-11 新功能）（2026-12-31）

- **行为（用户确认口径）**：① **搜索范围/匹配规则与目录页显示一致**：递归当前根下全部真实目录，不再按名字跳过隐藏目录（`.hidden`/`.git` 等）与生成目录（`node_modules`/`target`/`dist`/`build`/`__pycache__`/`venv`）；符号链接（文件/目录，不跟随）、归档容器（不进入内部）、二进制/媒体/PDF/超大文件、FIFO/socket/设备按文件行**仅路径命中**、不读内容、不计入 `scannedFiles`；文本内容仍只搜文本候选且 2 MiB 上限不变；排序不变；非 UTF-8 或含反斜杠/NUL 的路径（含子树）继续排除。② **新功能点 BRW-11「搜索目录名」**：目录按相对路径小写子串命中，作为单独一行目录结果出现（`.gs-item.gs-dir[role=option]`：folder 图标、`<path>/`、`aria-label=打开 <path> 的上级目录`、`data-gs-path`、父目录 `href`；无内容行/展开/徽标）；空目录可命中；根目录本身不是命中；真实目录名以 `.zip` 结尾仍是目录命中；符号链接目录/归档内部不产生目录命中。③ **点击/Enter 目录行 = 定位该文件夹**：进入其**父目录页**（不进入目录本身），写入 BRW-04 `mirador:dir-return`（`{dir, file: 目录名}`），目录页消费后把该目录行滚动到视口居中并加 `.is-return` 约 2200ms 后清除（记录消费即删）；文件头仍高亮文件行、内容行仍进源码页行。④ **响应/分页**：item 新增 `kind: file|dir`；目录项 `pathMatch=true`、`lineCount=0`、`lines=[]`；每页 50 条（文件+目录合计）；游标仍按 walk 条目续扫；`scannedFiles` 只数普通文件。⑤ **文案**：占位符/无障碍名「搜索文件名、目录名和内容」；范围说明「当前目录 · 含隐藏/生成目录 · 文件名、目录名与文本内容」；空态/无结果含目录；摘要「找到/已显示/已显示全部 N 个结果」（文件+目录合计）。
- **同步**：`src/server/search/scan.rs`（删 `SKIP_DIRS`/`filter_entry`、全量遍历、`HitKind`/目录命中、链接/特殊仅路径）、`src/server/search.rs`（`kind`、目录父目录 href、空 `lines`）、`web/src/global-search/{view,index}.ts`（`SearchItem.kind`、`buildDirectoryRow`、混排、`isSearchResponse` 校验、文案/摘要、目录行复用返回定位）、`web/src/styles/search.css`（`.gs-dir`）；新增 `docs/features/browse/search/BRW-11.md`、`tests/fixtures/browse/search/BRW-11/`、`tests/unit/browse/_search_dir_hits.rs`（`brw_11_directory_hits`，4 测）、`tests/integration/browse/_search-11-{http,ui}.mjs` 与 `search.mjs` 场景、taxonomy（95 features）；`BRW-10`/`BRW-04`/`BRW-01` 规范、`BRW-10` 夹具与 README、`tests/unit/browse/search.rs`（范围重写、`kind`、`_search_pagination.rs` 不变）、`_search-10-{http,ui}.mjs`、`tests/perf-search.mjs`、`docs/architecture.md`、`tests/README.md`、`DLV-05`、交付计数（94→95）、`AGENTS.md`；证据 `docs/testing/evidence/2026-12-31/global-search-scope/`（6 张/11 项检查、文案清单、README；分页批 `final/` 与旧清单标为历史存档）；报告 `2026-12-31-global-search-scope.md`。
- **流程**：`preflight --feature BRW-01 --query 'directory listing entries hidden files symlinks archives sort folders first display rules' --path src/server/browse.rs --path web/src/islands/dirrows.ts --no-ccc`（`.logs/preflight-dir-display.out`）确认目录页显示规则；`--feature BRW-10 ... --path src/server/search/scan.rs --no-ccc`（`.logs/preflight-dir-hit.out`、`.logs/preflight-search-scope.out`）确认当前只返回文件并定位到 `scan.rs`/`text.rs`/`search.rs`/`global-search/{view,index}.ts`，影响 BRW-10/BRW-11/BRW-04/BRW-01 与交付计数。
- **验收**：`MIRADOR_FEATURE_JOBS=3 bash tests/run-all.sh` → **`ALL LOCAL CHECKS PASSED`（294s；功能集成 174.0s）**；Rust **655 passed / 0 failed / 1 ignored**；**95 features / 10,700 assertions**（BRW-10 134 = HTTP 83 + 浏览器 51；BRW-11 39 = HTTP 21 + 浏览器 18）；分支行 **1673**；集成场景 **95**；源码契约 **69**；CSS 18 / 596；代码规模 生产 **205** / 测试 **298** / 生产函数 **2491**，超限 0；文档链接 **2944**（全量运行时刻 2942）。定向：`unit_browse` 83/0；BRW-10 134/0（16.7s）；BRW-11 39/0（11.7s）；`perf-search` 通过（small 1,004 文件、隐藏/生成纳入、目录命中；5,000 文件页 1 105ms/页 2 7ms；120 文件 50/50/20 各 2/3/2ms）；`global-search-scope/build.mjs` 11/11；真实仓库根探测（约 5.1 万文件）无命中约 3s/11 页、命中按页懒加载。

### 搜索分页复核补充：文件头进目录定位高亮 + 「收起」移到展开末尾（2026-12-31）

- **行为（用户复核补充）**：① 点击/Enter 搜索结果**文件头**进入父目录页时，除不打开文件外，现在会把该文件行**滚动到视口居中并短暂高亮**（BRW-04 既有 `.is-return` 约 2200ms），确保一眼看到文件在目录里的位置：`web/src/global-search/index.ts` 在文件头导航前调用既有 `saveReturnTarget({ dir, file })`（`mirador:dir-return`，不带 `y`；`data-gs-path` 提供路径），目录页 `takeReturnTarget` 消费并 `flashRow` 居中/高亮，记录消费即删；内容行与修饰键点击不写，搜索打开/输入/结果不写存储。② **展开后「收起」移到展开内容末尾**：组内 DOM 改为 文件头 → 前 3 行 → 其余匹配行（`hidden`）→（>200 条上限提示，`hidden`）→ 展开/收起按钮；折叠时「展开全部」仍在第 3 行后，展开后按钮落在全部匹配行（及超限提示）之后的组末并显示「收起」；选项顺序/ID、键盘可选、选中回退、焦点与滚动保持不变。其余（无「加载更多」按钮、无行号徽标、默认 3 行/上限 200、文件头→目录/内容行→源码页行、分页/游标/摘要）不变。
- **同步**：`web/src/global-search/{index,view}.ts`（`rememberDirectoryTarget`、`data-gs-path`、按钮 DOM 顺序）；`tests/integration/browse/_search-10-ui.mjs`（文件头高亮/居中/记录消费/约 2.2s 清除、远端 `m-50.txt` 滚动可见、展开后按钮为组末且在最后可见行后）；`docs/features/browse/search/BRW-10.md`（行为/文件头→目录页定位高亮/收起位置/边界/分支矩阵/验证映射）与 `docs/features/browse/directory/BRW-04.md`（搜索文件头写记录；新增分支行「搜索文件头 → 目录」，分支行 1663→1664；验证映射与边界）；证据 `final/` 15/15（9 张重拍）、`copy-checklist.md`、目录 README；报告 §7.7。
- **验收**：`MIRADOR_FEATURE_JOBS=3 bash tests/run-all.sh` → **`ALL LOCAL CHECKS PASSED`（220s；功能集成 172.6s）**；Rust **651 passed / 0 failed / 1 ignored**；**94 features / 10,662 assertions**（BRW-10 135 = HTTP 84 + 浏览器 51；原 133）；分支行 **1664**；源码契约 **69**；CSS 18 / 596；代码规模 生产 **205** / 测试 **295** / 生产函数 **2490**，超限 0；文档链接 **2900**（全量运行时刻 2900）。定向：BRW-10 135/0（约 16.3s）；`unit_browse` 79/0；`final/build.mjs` 15/15；`perf-search` 通过。

### 全局搜索分页交互调整：滚动加载、无行数徽标、匹配行可展开、文件头跳目录页（2026-12-31）

- **行为（用户复核调整）**：① 去掉底部「加载更多」按钮与常驻加载区，只靠滚动结果列表到底（≤120px，含内容不足一屏的自动检查）加载下一页；加载中仅显示瞬时状态行 spinner +「正在加载更多…」+ `.gs-body` `aria-busy`（无按钮）；失败显示错误图标 +「加载更多失败，请重试」+「重试」（加载区唯一按钮），保留已加载结果/选中/滚动、滚动不自动重试、不抢焦点，重试触发时焦点回输入框、失败再聚焦「重试」；到底隐藏状态行。② 去掉每文件「N 行」徽标与固定「仅显示前 3 行」提示。③ 匹配行改为**默认显示前 3 行 +「展开全部/收起」显示全部**：后端 `MAX_LINES_PER_FILE` 3→200、`lines` 返回全部匹配行（最多 200 条，`lineCount` 仍为全部），前端 `SEARCH_INITIAL_LINES=3` 默认 3 行、其余行以 `hidden` 预渲染并在展开时按 DOM 顺序加入键盘可选选项（选项 `id` 仍按 DOM 顺序分配、隐藏行占号、展开不重编号）；仅命中 >200 条时展开后提示「仅显示前 200 行」；收起被选中的隐藏行时选中回退到文件头。④ **点击/Enter 文件头进入该文件所在目录页，不再打开文件**（`href = UrlSpace::dir(父目录)`：根级 `/`、嵌套 `/docs/`、多根 `/alpha/`；`aria-label` 改为「打开 <path> 所在目录」）；**只有点击内容行**才进入源码页物理行（Markdown/HTML/XHTML `?raw=1#L<n>`、其余 `#L<n>`，不变）。⑤ 其余不变：每页 50 文件、游标/预算/摘要三态/排序/`partial` 仅诊断/空页续取/移动端/深色/打印/减动效。
- **同步**：`src/server/search.rs`（文件头目录 href、`MAX_LINES_PER_FILE=200`）、`web/src/global-search/{index,view}.ts`（无按钮滚动加载、瞬时状态行/重试、展开/收起、去徽标、目录 label、选项 id 计数器）、`web/src/styles/search.css`（删 `.gs-more-btn`/`.gs-file-count`，加 `.gs-expand`/`.gs-more-retry`）、`tests/check-source-contracts.mjs`（200 行 + `SEARCH_INITIAL_LINES=3`，仍 69 项）；单元 `unit_browse` 79（+5 行全量与 200 上限、目录 href）、HTTP（目录 href）、浏览器（无按钮/无徽标/展开收起与选中回退/文件头→`/` 与 `/docs/`/内容行→源码页行/加载中/失败重试/移动端，BRW-10 133 = HTTP 84 + 浏览器 49）；`tests/perf-search.mjs` 复跑通过；`docs/features/browse/search/BRW-10.md`（行为/分支矩阵/验证映射/边界）、夹具 README、`docs/architecture.md`、`tests/README.md`；证据 `final/`（9 张真实截图/14 项检查）+ 旧原型/实现标注为首版存档；报告 §7。
- **顺带修复既有偶发**：最终全量首跑 `RUN-09` 失败 1 条「instances cleanup preserves a pending restart request for the live code」——测试在 SIGSTOP 窗口内执行 `instances --json` 后于 `SIGCONT` 之后才检查请求文件，并行负载下主循环可能已消费请求；修复为在仍暂停的窗口内读取结果（不放宽断言，非产品缺陷），单独 3/3、全量复跑通过。
- **流程与体验**：用户叫停分页原型/证据子智能体（首版原型/文案/截图因交互调整已过时）；改在实现与测试稳定后用一份精简 `final/` 脚本一次拍最终状态，旧 `prototype/`、`implementation/` 仅作首版存档，不再重拍。预检用 `--no-ccc` 并查 `BRW-04` 目录返回定位（搜索结果不写 `mirador:dir-return`，避免扩大“搜索不写存储”约定）；`run-feature.mjs` 日志刷写修复继续生效。
- **验收**：`MIRADOR_FEATURE_JOBS=3 bash tests/run-all.sh` → **`ALL LOCAL CHECKS PASSED`（192s；功能集成 167.3s）**；Rust **651 passed / 0 failed / 1 ignored**；**94 features / 10,660 assertions**；分支行 **1663**；源码契约 **69**；CSS 18 / 596；代码规模 生产 **205** / 测试 **295** / 生产函数 **2489**，超限 0；文档链接 **2895**（全量运行时刻 2893）。定向：`unit_browse` 79/0；BRW-10 133/0（约 13.3s）；`RUN-09` 103/0；`perf-search` passed（5,000 文件页 1 104ms/页 2 7ms；120 文件 50/50/20 各 2/2/1ms）；`final/build.mjs` 14/14。

### 全局搜索分页：每页 50 个命中文件、无状态游标续扫、滚到底自动加载（2026-12-31）

- **行为（后端）**：`GET /_search`（多根 `/<root>/_search`）新增不透明游标分页。响应新增 `hasMore`/`nextCursor`（`hasMore=false` 恒为 `null`）；第一页不带 `cursor`，后续带 `cursor=<v1.<skip>.<checksum>>`。游标无服务端状态，校验和为覆盖跳过量、trim 后查询词与当前根挂载前缀（单根 `/`、多根 `/<encoded-root>/`）的 FNV-1a 64 位值，篡改/错查询/错根/空值/格式不符 → 400 JSON `invalid_cursor`（HEAD 为 400 JSON 头 + 空 body；URL 编码损坏仍 `invalid_query`）；HEAD 校验查询与游标但不扫描，合法游标 200 空 body。续扫按 walk 条目跳过前缀（不重读、不占本页预算），每页独立 5000 文件/3000ms 预算；满页（第 51 个命中）→ `stop=results`、`partial=false`、下一页从第 51 个命中开始；预算触顶 → `stop=files|time`、`partial=true`、下一页从首个未处理条目开始；本页首个条目之前触顶不发游标（防不前进死循环）。`scan_root` 保留为首页包装；`scan_root_page` 承载续扫。`scannedFiles` 只统计本页普通文件（满页含预读第 51 个）。
- **行为（前端）**：结果态且 `hasMore=true` 时在列表底部（`.gs-body` 外、`.gs-foot` 前）显示固定加载区：原生按钮「加载更多」+ `role=status`/`aria-live=polite` 状态区；滚动 `.gs-body` 距底 ≤120px 自动加载，按钮可点击/键盘 Enter；加载中 spinner +「正在加载更多…」、按钮可见且原生 disabled（视觉降级）、`.gs-body[aria-busy=true]`；失败「加载更多失败，请重试」+「重试」，保留已加载结果/选中/滚动，且滚动不自动重试；到底隐藏整个加载区。追加不重建节点，选项 `id`（`gs-opt-<n>`）跨页递增、选中项/`aria-activedescendant`/输入焦点/滚动保持，方向键可跨页；按钮触发先把焦点移回输入框，失败聚焦「重试」，自动加载不移动焦点。首页 0 条且 `hasMore=true` 自动续取下一页（不误报无结果）；加载更多空页+`hasMore` 同样续取；重复游标判失败防死循环。摘要：首页即到底「找到 N 个文件」、有下一页「已显示 N 个文件」、翻到底「已显示全部 N 个文件」；旧「显示 N 个文件，结果可能不完整」/「搜索范围较大。请换一个更具体的关键词。」退休，`data-state` 不再有 `partial`。新查询/清空/关闭/路由变化中止在途分页并重置；`isSearchResponse` 强校验分页字段。样式补 `.gs-more-wrap`/`.gs-more-status`/`.gs-more-btn`（含 `:disabled`、移动端 44px 与安全区），删除退休 `.gs-notice*`，同类型相邻段（`data-gs-section`）不重复画分隔线；跨层覆盖预算维持 596。
- **同步**：新增 `src/server/search/cursor.rs`；修改 `src/server/search.rs`、`search/{query,scan}.rs`、`web/src/global-search/{index,view}.ts`、`web/src/styles/search.css`；BRW-10 规范（行为/分支矩阵 1660→1663 行/验证映射/边界）、夹具 README；`tests/unit/browse/search.rs` 新增测试并拆出 `_search_pagination.rs`（`include!` 保持模块路径，规避 1500 行上限）；`_search-10-http.mjs`（51→50+1、120→50/50/20、游标错误/跨根/HEAD）、`_search-10-ui.mjs`（真实 55 文件分页 + 0 条/空页合成探针，共 45 断言）、`tests/perf-search.mjs`（分页/预算续页基准）；证据 [`docs/testing/evidence/2026-12-31/global-search-pagination/`](docs/testing/evidence/2026-12-31/global-search-pagination/)（实现前原型 14 张/327 项检查 + 文案清单 32 项、实现后 8 张/230 项检查）；报告 [`docs/testing/reports/2026-12-31-global-search-pagination.md`](docs/testing/reports/2026-12-31-global-search-pagination.md)。
- **流程与工具改进**：按预检开工（`feature BRW-10` + `impact` × 2 + `ccc`；`rg` 精确盘点），`ccc` 查询里的 `cursor` 被 `view.ts` 局部变量带偏 → `preflight.mjs` 新增 `--no-ccc`（日志记录 skipped，不静默跳过）并同步 AGENTS/README；全量首跑 222s 日志尾部（两个 UI 模块与 `Features:` 汇总）因 `run-feature.mjs` 立即 `process.exit()` 截断管道、改为「刷新 stdout/stderr 后退出」（中间自然退出版被残留句柄拖到 609s）后 200s 完整；证据自检发现并修复加载中按钮无禁用视觉、第 2 页同类型段重复分隔线两处实现问题（重建后重拍/重跑 230/230）。
- **验收**：`MIRADOR_FEATURE_JOBS=3 bash tests/run-all.sh` → **`ALL LOCAL CHECKS PASSED`（200s；功能集成 171.6s）**；Rust **650 passed / 0 failed / 1 ignored**；**94 features / 10,656 assertions**（BRW-10 129 = HTTP 84 + 浏览器 45）；分支行 **1663**；源码契约 **69**；CSS 18 / 596；代码规模 生产 **205** / 测试 **295** / 生产函数 **2484**，超限 0；文档链接 **2870**（全量运行时刻 2856；报告/索引/证据登记后）。定向：`unit_browse` 78/0；BRW-10 129/0（约 14.5s）；并行复跑（BRW-10 + UI-01/02/09/13 + DLV-05，`--jobs 3`）3/3（BRW-10 129/0、6 features/403 assertions）；`perf-search`：5,000 文件页 1 127ms、页 2 9ms（跳过 5,001 条目只扫 200 文件）、120 文件 50/50/20 各 3/2/2ms。
- **失败/修复记录**：见分页报告 §4.4（测试模板转义、`aria-busy` 空值、按钮 Enter 需 `keyDown+text`、选项计数期望、单测文件超限拆分、证据自检两处 UI 问题、`run-feature.mjs` 日志截断/残留句柄；最终无产品失败、无偶发）。

### 开发流程：索引预检改为开工强制步骤（2026-12-31）

- **问题**：用户复核发现 Markdown 内容行定位改动仍用 `grep -rn` 翻代码，没有按索引工作流走。原因不是工具完全无用：`query.mjs feature`/`impact` 与 `rg` 字面量检索有效，但流程被写成“本地可选/自用”、缺少单命令入口与使用记录、主工作流程 1–9 未强制，默认的 grep/通读习惯就回潮了；`ccc search` 仅在不知道落点时用于候选召回且需英文关键词，不要求每次命中。
- **修正**：新增 `tools/arch-index/preflight.mjs`——一条命令依次跑 `query.mjs feature` + `ccc search`（英文/代码关键词、只搜生产代码）+ `query.mjs impact`，并把本次使用记录追加到 `.logs/workflow-usage.log`；AGENTS 工作流程新增第 10 条「索引预检（开发/调查前必须，不可跳过）」，第 4 条与「索引辅助开发」改为预检优先；tools/arch-index/README 的推荐开发循环以预检为第 0 步；报告/CHANGELOG 的「流程」要求写明 feature/query/impact 查询及结论，未记录视为未按流程完成；`dev-fast`/`run-all` 只做验证，不替代预检；若仍不触发，下一步把预检接入本地脚本/钩子强制。
- **验证**：`node tools/arch-index/preflight.mjs --feature BRW-10 --query 'search result line link raw anchor' --path src/server/search.rs` → exit 0，输出 feature/impact/ccc search 并写入 `.logs/workflow-usage.log`；仅工具/文档改动，`check-doc-links` 2782 通过；本地提交，不 push。
### 搜索内容行定位：Markdown 命中改到源码页物理行（2026-12-31）

- **行为**：全文搜索的内容命中统一定位到源码页物理行，不再落到渲染行。`FileClass::Markdown` 的内容行 href 从 `#L<n>` 改为 `?raw=1#L<n>`（HTML/XHTML 原已如此；Text/源码本身是源码页仍用 `#L<n>`）；文件头链接不变（Markdown 仍打开渲染文档、HTML 原字节文档、源码/文本源码页）。搜索按原始源码匹配并展示片段（`**行星**` 等行内语法原样参与），点击内容行打开 `?raw=1` 源码页并由 `#L<n>` 行锚点/覆盖层定位；非轻量 Markdown 源码页保留「预览」返回渲染文档。
- **轻量源码页**：超过 `--max-preview` 的文件进入轻量源码页（SRC-03/MD-07）：无 `L` 锚点、无 source 岛（高亮/缩略图/页内搜索/行锚点一并关闭），`#L` 无法定位。这是既有设计取舍，不是搜索新增限制；默认 `--max-preview=20M` 而搜索内容上限 2 MiB，默认配置下内容命中不会落入轻量页，仅手动把 `--max-preview` 调低时才会遇到。
- **同步**：`src/server/search.rs`（Markdown 行链接走源码页）、`tests/unit/browse/search.rs`、`tests/integration/browse/_search-10-http.mjs`、`_search-10-ui.mjs`（断言 Markdown 行 `?raw=1#L<n>`、点击后 `?raw=1` + `.source-wrap` + `#L5` 锚点）、`docs/features/browse/search/BRW-10.md`（行为/href、新增分支行「内容命中定位」、验证映射、轻量边界）、报告第 8 节。
- **验收**：`cargo test --test unit_browse` 73/0；`node tests/run-feature.mjs BRW-10 --jobs 1` 94/0；并行复跑（BRW-10 + UI-01/02/09/13 + DLV-05，`--jobs 3`）5/5 通过；最终 `MIRADOR_FEATURE_JOBS=3 bash tests/run-all.sh` → `ALL LOCAL CHECKS PASSED`（**198s**；功能集成 171.2s）；Rust **645 passed / 0 failed / 1 ignored**；**94 features / 10,621 assertions**；分支行 **1660**；源码契约 **69**；文档链接 **2782**；代码规模 204/294/2460，超限 0。
- **失败/复跑**：首次全量 BRW-10 1 条失败「outside click closes the modal and restores focus to the trigger」，并行负载下可 2/3 复现；根因是 Markdown 内容行改跳 `?raw=1` 后触发完整 SPA 导航，测试在 `appReady`/`islandsReady` 与 loading overlay 收尾前就继续 open/close，焦点恢复与路由收尾竞态；修复 `_search-10-ui.mjs` 的 `lineJump` 等待 ready 标记与无 loading overlay（不改产品代码）；并行 5/5、全量全绿。
### 索引工作流复盘修正：CocoIndex 只索引生产代码 + 英文关键词查询（2026-12-31）

- **复盘发现**：Issue #284 实现前的架构影响分析（`arch-impact-284.md`）是**直接阅读源码/规范**完成的，并未使用 CocoIndex/SCIP；`workflow-analysis.md` 来自本地全量日志与 GitHub Actions API；`feature`/`impact`/健康快照查询是完成后补的证据。此前把“工具能跑”写成“流程已验证”不准确，原目标中“验证 CocoIndex + SCIP 驱动流程”这一项未完成。开发流程提速（dev-fast、run-all 计时/并行度、CI `--jobs 3`、perf-search）来自日志/CI 数据并已实际计时验证，不受影响。
- **问题**：旧 CocoIndex 索引 713 文件 / 11,590 chunks 中测试 6,946（60.0%）、文档 1,782（15.4%）、生产代码仅 2,654（22.9%）；且全局 embedding 为英文模型 `Snowflake/snowflake-arctic-embed-xs`，中文查询会退化到 `settings_help.rs`/文档，默认 `ccc search` 大多是文档/测试。
- **修正**：`tools/arch-index/cocoindex.settings.yml` 收窄为只索引生产/工具代码（`src/**/*.rs`、`build.rs`、`web/src/**/*.{ts,tsx,css}`、`web/build.mjs`、`scripts/**`、`tools/**/*.{mjs,py,sh}`）→ **212 文件 / 2,736 chunks**（rust 1,378、typescript 850、css 359、tsx 72、javascript 60、bash 10、python 5、text 2）；`ccc index` 3s 完成并移除旧文档/测试 chunks；不改 embedding 模型，固定用英文/代码关键词查询（不需要用户参与）；`tools/arch-index/README.md`、`build.mjs` 覆盖说明、`AGENTS.md` 索引辅助开发同步。
- **验证与证据**：`code-search-pilot.txt`（10 组英文查询 top-5 全为生产代码且相关；中文负对照；#284 集成点回放命中 `modal.ts`/`layers.ts`/`app.ts`/`page.rs`/`url.rs`/`global-search/index.ts`，路由/符号类需配合 `query.mjs`/`rg`；`feature`/`impact`/`rdeps` 与单次查询约 200ms）；报告第 7 节与 `architecture-index/README.md` 复核修正。
- **仍待验证**：下一个真实改动按“推荐开发循环”实际使用并记录是否减少通读/grep、是否漏影响面；无增益则降级/移除 CocoIndex，保留 SCIP + 功能关系库 + `rg`。

### 全局搜索（Issue #284 / BRW-10）：服务端 + 前端浮层 + 索引工具链（2026-12-31）

- **行为（服务端）**：新增根作用域全局搜索端点 `GET /_search?__mirador=search`（单根）与 `GET /<root>/_search?__mirador=search`（多根），带 `__mirador=search` 且命中当前根 `_search` 时进入，否则回退普通文件处理（真实 `_search` 文件/目录优先，`/search` 不复活旧页面）。当前根内同时按文件名/相对路径与文件内容做 Unicode 小写字面量子串匹配：路径命中在前、组内按小写路径升序、同文件行号升序；隐藏/生成目录、符号链接/特殊文件、二进制/媒体/归档、超 2 MiB 文件内容跳过（隐藏文件可搜、可路径命中）；GBK/UTF-16/UTF-32、512B 嗅探、物理行/CRLF、240 字符居中片段；固定预算 100 字符/2 MiB/5000 文件/3000ms/50 文件/3 行/240 字符与 `partial`/`stop`；`GET`/`HEAD`/405 矩阵、JSON 错误信封 `empty_query`/`query_too_long`/`invalid_query`、`tookMs`、`scannedFiles`；HTML/XHTML 行链接 `?raw=1#L<n>`、其余 `#L<n>`（Markdown 内容行随后改为源码页 `?raw=1#L<n>`，见上方条目）；`_search` 加入根保留名；`--verbose` 访问日志对 `q`/`token`/`access` 按解码后参数名脱敏；`spawn_blocking` 失败固定 JSON 500 `search_failed`。
- **行为（前端）**：有根页面顶栏 `.topbar-actions` 最前新增 `gs-trigger` 搜索按钮（无根页面不渲染）；点击或 `Ctrl/Cmd+K` 打开文档级模态浮层（`gs-overlay`/`gs-dialog`，输入框自动聚焦，300ms 防抖、`AbortController` 取消旧请求与序号守卫，失败保留查询与「重试」）；空/加载/无结果/失败/结果/部分结果六态；路径命中在前、`<mark>` 高亮按同一小写映射、文件内容只用文本节点（原始 HTML 行为纯文本）、`N 行` 徽标、`仅显示前 3 行`、纯路径不显示 0 行；默认选中首项，`↑`/`↓` 循环、`Enter` 真实导航（含行号），焦点留输入框；`Esc`/关闭/遮罩关闭并恢复焦点，结果链接关闭不抢焦点；`/` 不再打开搜索；快捷键守卫可编辑元素/已打开层/原生 dialog/IME；路由变化关闭；打开不改变 URL、不写存储；`role=combobox/listbox/option/status/alert`、`aria-activedescendant`/`aria-expanded` 完整。≤900px 全屏 sheet（关闭 44px、输入 16px、无键盘提示），深色/打印隐藏/减动效；样式新增 `web/src/styles/search.css`（仅 `.gs-*`、现有 M3 token，`app.ts` 在 `archive.css` 之后、`palettes-dark.css` 之前导入，`roots.css` 最后；跨层覆盖预算 594→596 为 2 处 `100vh→100dvh` 回退）。
- **文案**：按 2026-12-31 审核结论实现 20 项文案清单；范围说明保留「当前目录 · 跳过隐藏/生成目录、二进制、超大文件与压缩包内部」；部分结果说明去重且不加「重试」；不加可见分组标题；键盘提示仅结果态显示；关闭按钮无 tooltip；遮罩覆盖顶栏。
- **同步**：`src/server/search.rs` + `search/{query,scan,text,snippet}.rs`、`src/server.rs` 路由/日志、`src/server/http.rs`、`src/server/url.rs`、`src/roots.rs`、`settings_help.rs`、`web/src/roots-validation.ts`、`src/server/page.rs`、`web/src/global-search/{index,view}.ts`、`web/src/styles/search.css`、`web/src/ui/{modal,layers}.ts`、`web/src/app.ts`；BRW-10 规范/夹具/17 单元测试/HTTP 66 + 浏览器 28 断言；`tests/check-source-contracts.mjs` 新增 BRW-10 组（67→69）与 CSS 16 项顺序；`tests/check-css-baseline.mjs` 预算；UI-01/UI-03/UI-09/UI-12 旧断言与 `_shell-01`/`_interaction-09` 浏览器断言同步；`docs/architecture.md`、`tests/README.md`、`docs/testing/README.md`、报告/证据。
- **索引工具链**：新增 `tools/arch-index/{README.md,build.mjs,query.mjs,setup.sh,health.mjs,cocoindex.settings.yml}`（CocoIndex 语义索引 + Rust/TS SCIP + 功能关系 SQLite/JSONL/短 Markdown 入口；`health.mjs` 固化 `scip-cli analyze` 健康快照）；本地 `.cocoindex_code/` 不入库；实测增量 `ccc index` 2s、Rust SCIP 15s、TS SCIP 4s、关系库 1s（94 功能点/470 产物/714 文件/7,434 符号/39,571 引用/1,629 文件边/0 警告）；影响分析见 `arch-impact-284.md`（人工直接阅读完成，非索引驱动）、流程分析见 `workflow-analysis.md`、查询与健康快照固化在证据目录；该工作流的实际使用复盘与范围修正见上一条。
- **开发流程提速**：新增 `scripts/dev-fast.sh`（静态门禁 + 受影响单测/集成；`BRW-10` 实测 10s）；`tests/run-all.sh` 总耗时/末段计时与 `MIRADOR_FEATURE_JOBS`；`tests/run-feature.mjs` 各 feature 耗时；CI `.github/workflows/ci.yml` 功能集成 `--jobs 3`（本地 3 job 验证，未 push 未实跑 CI）；`tests/perf-search.mjs` 独立基准（1,002 文件 cold 28ms/warm 20ms；5,000 文件预算 96ms）。
- **验收**：`MIRADOR_FEATURE_JOBS=3 bash tests/run-all.sh` → `ALL LOCAL CHECKS PASSED`（最终复跑 **191s**；功能集成 165.1s；首次全绿 212s，及 1 次 SET-07 偶发失败后修复复跑）；Rust **645 passed / 0 failed / 1 ignored**；**94 features / 10,621 assertions**；分支行 **1659**（Markdown 内容行定位调整后 1660）；源码契约 **69**；文档链接 **2782**（全量运行时刻 2776；报告/索引/证据及索引工作流复盘登记后 `check-doc-links.mjs` 为 2782）；代码规模 生产 **204** / 测试 **294** / 生产函数 **2460**，超限 0；CSS 18 stylesheets/596；定向 BRW-10 94/0、unit_ui 80/0、unit_browse 73/0、UI-01+UI-09 119/0；实现后证据 25 张真实 Chrome 截图/195 项检查。首次全量因新改 Rust 测试未格式化在 `cargo fmt --check` 失败，`cargo fmt --all` 后复跑全绿；随后登记文档/证据时的全量暴露既有 SET-07 焦点时序偶发（隐藏已聚焦的自定义 host 输入框导致 `focusout` 校验与断言竞争；单独复跑 3/3 通过），根因修复 `tests/integration/settings/_page-set07.mjs` 等待失焦稳定后再断言 settled 状态（不改产品代码/不放宽业务断言），最终全量复跑全绿；其它失败/复跑见报告。报告见 `docs/testing/reports/2026-12-31-global-search.md`，证据见 `docs/testing/evidence/2026-12-30/global-search/`。本地提交 `23b703e`（后端+索引工作流）、`dd9452a`（健康脚本）、`6a6daea`（AGENTS goal/审核规则）及本批次收尾 commit；**未 push、未开 PR**。
### 测试修复：PLG-09 格式化点击等待 `source` 岛挂载（PR #288 CI）（2026-12-30）

- **现象**：PR #288 首轮 CI（run 52774176041）`test (ubuntu-24.04)` feature 集成在 PLG-09 失败：`failing rs formatter opens dialog (expected true, got false)`，随后读取失败弹窗 `textContent` 抛 `TypeError`，套件 93 features / 10486 passed / 2 failed；Windows、msrv、baseline、dependency audit 通过。
- **根因**：`source` 岛是 `when: 'visible'`（IntersectionObserver 异步挂载），而 `format-toggle` 是服务端渲染的；`tests/integration/plugins/_support.mjs::clickFormat` 在 `format-toggle` 出现后立即点击，慢机/并行 CI 下可能早于 `mountSource()` 绑定点击处理器，格式化请求未发出、失败弹窗不出现。属测试就绪竞态，不是产品行为回退；其它 source 集成已等待 `window.__miradorIslands.mounted.includes('source')`。
- **修复**：`clickFormat` 点击前等待 `window.__miradorIslands?.mounted.includes('source')`（5s，超时抛 `source island did not mount before format click`）；覆盖 PLG-05..10 与 `_format-06-large` 全部格式化场景，不改产品代码、不放宽业务断言。
- **验收**：`node tests/run-feature.mjs plugins --jobs 2` → 10 features / 910 assertions / 0 failed（PLG-09 319）；本地 `bash tests/run-all.sh` → `ALL LOCAL CHECKS PASSED`（Rust **628 passed / 0 failed / 1 ignored**；**93 features / 10520 assertions**；分支行 **1629**；源码契约 **67**；文档链接 **2672**；代码规模 196 / 289 / 2390，超限 0）；CI 重跑（run 52776656417）全部 required jobs 通过，PLG-09 319 passed。报告见 `docs/testing/reports/2026-12-30-pr-ci-fixes.md`，证据见 `docs/testing/evidence/2026-12-30/pr-ci-fixes/`。

### 设置页字体层级重设计（方案 B：24 / 22 / 18 / 14 / 13 / 12）（2026-12-30）

- **行为**：重做运行单元设置页（全局设置页共用样式）文字层级：顶部「实例信息」「运行状态」卡片标题与 6 个折叠组标题统一为 18px/600（原卡片 14、分组 16）；卡片行标签 11→14px（次要色 500）、值/状态 14px、路径/单元名等代码 11→13px 等宽；卡片行高 34→38px、标签列宽 96→120px（≤640 视口 112px），「插件与格式化器」不再折行。表单主内容保持 14px；帮助正文与事实值 13→14px；分组说明、帮助触发「?」、事实标签/备注、字段错误、根列表列头、根名 chip、摘要「已修改」、插件芯片/状态/原因/锁定、确认弹窗字段标签与提示统一 12px；页面标题 24px、确认弹窗标题 22px、字段值/输入/按钮 14px 保持。去掉此前的 11px 正文与 16px 标题；13px 仅用于等宽代码（卡片路径、单元名、插件 ID/工具名、格式化器卡片 ID）。文案、结构、交互、校验与 `settings.toml` 行为不变。
- **同步**：`web/src/styles/settings.css`、`settings-help.css`、`loading.css`；SET-05 规范新增「字体层级」与分支行、夹具 README 同步；`tests/integration/settings/_page-set05.mjs` 新增真实浏览器字号断言（全页计算字号集合 24/22/18/14/13/12 + 标题/卡片行/表单/帮助/插件关键元素字号，SET-05 119→122 assertions）；新增报告与证据（方案 A/B 原型、实现后 8 张截图、DOM 字号事实输出）。
- **验收**：`bash tests/run-all.sh` → `ALL LOCAL CHECKS PASSED`；Rust **628 passed / 0 failed / 1 ignored**；**93 features / 10520 assertions**；**1629** 分支行；源码契约 **67**；文档链接 **2666**；代码规模 生产 **196** / 测试 **289** / 生产函数 **2390**，超限 0。定向：SET-05 122/0；`check-css-baseline` 17 stylesheets / 594 overrides within budget。报告见 `docs/testing/reports/2026-12-30-settings-typography.md`，证据见 `docs/testing/evidence/2026-12-30/settings-typography/`。

### 运行单元设置页动态状态与文件唯一来源（停止态可打开 / 只保存）（2026-12-30）

- **行为**：运行单元设置页统一为按运行单元名绑定的动态页面（`instance::settings_unit_key`，隐藏命令 `__settings-serve <名字>`），不再分固定的运行态/停止态进程；每次页面打开/刷新/保存后重渲染都重新读取 `instances/<名字>/settings.toml` 并实时检测在线实例，整页状态随检测结果切换。表单初值、根目录、基线、运行状态卡根目录只以 `settings.toml` 为唯一来源（缺字段用内置默认值），不再以运行快照补齐。运行状态卡只有两行：`状态`（绿点 `运行中` / 红点 `未运行`）与 `根目录`（两种状态都显示，取 `settings.toml` `[roots]`，带复制按钮）；不再显示监听端口。运行中保留「保存」+「保存并重启」；未运行只有「保存」（可重复保存），不做「保存并启动」及启动相关文案。TLS 与诊断分组删除整段「当前监听：…」状态行（运行态/停止态/待切换/待移除都不显示），TLS 字段、上传、移除、`tls_clear` 与校验不变。`settings-link` 支持已配置但停止的单元（有可解析 `settings.toml`）；不存在且无配置报「找不到运行单元 {名字}；可先运行 mirador run {名字} 创建」。设置进程不再监听主实例锁，只在停止文件、链接 10 分钟过期、保存并重启通知或系统信号时退出；主进程退出/SIGKILL 后设置页保持可访问并刷新为 `未运行`。运行中页面隐藏字段 `restart_code` 携带渲染时在线 code；保存并重启仅当它与提交时在线 code 一致才写 `run/<code>.restart.toml`，旧页面提交只保存、不重启新实例、仍按正常流程撤销链接/结束设置页；`cleanup_stale_runtime` 清理 dead code 请求、`generate_code` 跳过带 `.restart.toml` 的 code。
- **同步**：`src/instance.rs`、`src/main.rs`、`src/cli.rs`、`src/server/settings_ui/{process,editor,save,form,page_form}.rs`、`src/server/settings_runtime.rs`、`web/src/islands/settings-fields.ts`、`web/src/styles/settings.css`；同步 RUN-01/07/09、SET-05/07/08/10/11、SEC-09 规范/夹具/单元/集成（新增 `set05::runtime_status_and_roots_are_dynamic_and_file_driven`、`set08::stale_restart_never_targets_a_later_instance`；`_ops-run07.mjs`/`_ops-run09.mjs` 重写生命周期与陈旧重启断言；`_page-set05/set07/set10/set11` 更新动态断言），README、`docs/architecture.md`、报告与证据；测试 harness `stop()` 按单元 key 清理设置进程，避免设置进程不再随主锁退出后残留。
- **验收**：`bash tests/run-all.sh` → `ALL LOCAL CHECKS PASSED`；Rust **628 passed / 0 failed / 1 ignored**；**93 features / 10517 assertions**；**1628** 分支行；源码契约 **67**；文档链接 **2646**；代码规模 生产 **196** / 测试 **289** / 生产函数 **2390**，超限 0。定向：`unit_settings` 81 passed/1 ignored、`unit_runtime` 90 passed；settings 11 features/846 assertions、runtime 11 features/1525 assertions；RUN-07 182、RUN-09 103、SET-05 119、SET-10 112、SET-11 66、SEC-09 240。报告见 `docs/testing/reports/2026-12-30-settings-offline-lifecycle.md`，证据见 `docs/testing/evidence/2026-12-30/settings-offline-lifecycle/`。

### 运行单元取消 `port=0` 自动端口 + 设置页监听范围单选组（2026-12-30）

- **行为**：运行单元 `--port` 与设置页端口统一为 1–65535：`--port 0` 由 clap 以 `ValueValidation` 拒绝（退出 2），`run --help` 标注「监听端口（1–65535）」；已存 `settings.toml` 的 `port = 0` 在启动时退出 1 并报「监听端口必须是 1–65535 的整数」（原配置不变、不产生运行记录；显式 `--port` 可覆盖）；不再有 `startup_port`/`actual_port` 自动端口回显；设置页进程自身仍使用系统临时端口。设置页「监听范围」由下拉框改为三选一单选组（仅本机 / 对外开放 / 自定义地址）+ 条件输入（占位 `例如 192.168.1.20 或 localhost`）；删除「当前命令行值（{host}）」；确认清单显示 `自定义地址（{host}）`；帮助追加「「自定义地址」只监听填写的主机名或 IP。」。
- **同步**：新增 `web/src/islands/settings-host.ts`；同步 `src/cli.rs`、`src/main.rs`、`src/server/{boot.rs,settings_help.rs,settings_runtime.rs,settings_ui/*}`、`web/src/islands/{settings-controller,settings-fields,settings-validation}.ts`、`web/src/styles/settings.css`；更新 RUN-01/06/11、SET-05/07 规范/夹具/单元/集成，README、`docs/architecture.md`、报告与证据；本机 `local`/`large-test`/`preview` 配置检查无 `port=0`。
- **验收**：`bash tests/run-all.sh` → `ALL LOCAL CHECKS PASSED`；Rust **626 passed / 0 failed / 1 ignored**；**93 features / 10471 assertions**；**1618** 分支行；源码契约 **67**；文档链接 **2626**；代码规模 生产 **196** / 测试 **289** / 生产函数 **2388**，超限 0。定向：RUN-01 235、RUN-06 65、RUN-11 260、SET-01 52、SET-05 116、SET-07 79、SET-08 75、SET-09 47、SET-11 66。报告见 `docs/testing/reports/2026-12-30-run-port-and-host-control.md`，证据见 `docs/testing/evidence/2026-12-30/settings-host-port-cleanup/`。

### 移除设置页「已保存待重启」卡与旧设计语义审计（2026-12-30）

- **行为**：运行单元设置页不再渲染「已保存待重启」卡（含 `settings-saved-root*`、`settings-saved-main-port` 与 `settings-saved-html-port`）；「运行状态」卡固定单列，只显示当前运行的监听端口与根目录；保存但不重启只写入该运行单元配置并在表单回显，运行服务与运行状态卡保持运行值；`--port 0` 不再误报「监听端口 0」。保存 / 保存并重启、确认弹窗、`设置已保存。` flash、TLS 当前监听说明均不变。
- **旧设计语义审计**：保留「已修改 N 项」/确认弹窗修改清单（保存前表单差异）、TLS「当前监听：… 已保存，重启后切换」、根目录与全局设置的“重启后生效”说明（合法的保存未生效状态）。发现两处未清理的旧 #199/命令行模型遗留，本次只报告未改：① `port=0` 表单仍回显实际端口并作为基线，原样保存会把自动端口固化成固定端口（端口帮助仍写「页面显示实际绑定的端口」）；② 自定义 host 下拉仍显示「当前命令行值（{host}）」，应改为自定义/当前值。
- **同步**：删除 `settings_runtime.rs` 的待重启比较/渲染与 `editor.rs` 的 `has_saved`；同步 SET-05/SET-11 规范、夹具、单元/集成断言、`docs/architecture.md`、报告与原型/实现后截图。
- **验收**：`bash tests/run-all.sh` → `ALL LOCAL CHECKS PASSED`；Rust **626 passed / 0 failed / 1 ignored**；**93 features / 10444 assertions**；**1612** 分支行；源码契约 **67**；文档链接 **2595**；代码规模 生产 **195** / 测试 **289** / 生产函数 **2384**，超限 0。定向：`SET-05 + SET-11 + SET-08` 257 passed，`unit_settings` 79 passed/1 ignored。报告见 `docs/testing/reports/2026-12-30-settings-pending-removal.md`，证据见 `docs/testing/evidence/2026-12-30/settings-pending-removal/`。注：上一批次 10446 断言 / 2387 生产函数 / 2573 文档链接为当时总数；本批次起以本条目为准。

### settings-link LAN 监听与 `0.0.0.0` 输出本机 IPv4（2026-12-30）

- **行为**：`settings-link <名字>` 与 `settings-link --global` 新增 `--host <HOST>`（默认 `127.0.0.1`，不自动继承运行单元 host），支持 `0.0.0.0` 与具体本机 IPv4/主机名（`::` 保持原行为）。`run --host 0.0.0.0` 与设置页 `--host 0.0.0.0` 现在解析并输出本机非回环 IPv4：banner `listen:`、运行记录 `main_origin`/`settings_origin`、`instances` 主地址/设置页地址、`settings-link` stdout/ready 均用同一 IPv4，`settings.toml` 仍保存 `0.0.0.0`。没有可用非回环 IPv4 时：`run` 在写配置与绑定前失败，`settings-link` 在停止旧设置进程、生成链接前失败（错误 `绑定 0.0.0.0 需要本机有可用的非回环 IPv4 地址；当前未找到` 与 `无法生成设置页链接：…`）。多网卡选择优先实体网卡/默认路由，VPN/点对点/链路本地回退；可用 `--host <具体 IPv4>` 指定。`run` 的 `0.0.0.0`/`::` 警告改为 `warning: listening on all interfaces …`；非回环设置页监听成功后新增明文 HTTP 网络暴露警告。设置页 UI、字段、校验、会话/Cookie 与 `instances` 列结构不变。
- **同步**：新增 `src/net_addr.rs`（唯一 IPv4 选择实现）与 Windows 目标 `windows-sys` 直接依赖；`src/cli.rs`、`src/main.rs`、`src/server/boot.rs`、`settings_ui/process.rs`、`settings_ui/global/process.rs` 接入；同步 RUN-01/06/07/08/10/11、SET-04/06/10、SEC-09 规范/夹具/单元/集成，README、`docs/architecture.md`、报告与证据。
- **验收**：`bash tests/run-all.sh` → `ALL LOCAL CHECKS PASSED`；Rust **626 passed / 0 failed / 1 ignored**；**93 features / 10446 assertions**；**1612** 分支行；源码契约 **67**；文档链接 **2573**；代码规模 生产 **195** / 测试 **289** / 生产函数 **2387**，超限 0。定向：`unit_runtime` 90 passed、`unit_settings` 79 passed/1 ignored；RUN-06 61、RUN-11 256、RUN-07 150、RUN-08 131、RUN-10 193（含真实 PTY）。报告见 `docs/testing/reports/2026-12-30-settings-lan-ipv4.md`，证据见 `docs/testing/evidence/2026-12-30/settings-lan-ipv4/`。

### 旧共享 `plugins.toml [plugins]` 表改为静默忽略（2026-12-30 后续调整）

- **行为**：按用户要求移除 Wave 4 D13 为旧共享 `[plugins]` 表新增的检测与忽略诊断（`共享配置 plugins.toml 的 [plugins] 表已不再生效，已忽略；请在运行单元设置中调整插件开关`）。`PluginConfigFile` 不再建模 `plugins` 字段，旧表与其它未知顶层键一样被 serde 静默忽略：不产生诊断、不进入 `PluginConfig`、不参与宿主组合，含非布尔值也不再导致整份配置解析失败；全局保存仍不写 `[plugins]`，下次保存自然清理。运行单元 `settings.toml [plugins]` 仍是唯一生效的插件开关来源；其它插件诊断（未知格式化器路径、上传上限非法、核心不可关闭、manifest 诊断）不变。
- **同步**：SET-03/SET-02/PLG-02/PLG-04 规范与夹具 README、`docs/architecture.md`、SET-03/PLG-04 单元与集成断言（旧表诊断断言改为静默忽略/负向断言；新增非法值类型旧表忽略覆盖）、最终验收报告边界项与 Wave 4 历史说明、AGENTS 基线与索引。CI 交付修正：修复 2 处指向本地 `.logs/audit/` 的 Markdown 链接，`tests/check-doc-links.mjs` 跳过本地 `.logs` 与 `format-tools` 子模块（非主仓库文档），本地与 CI 计数一致；Windows 测试辅助 `overrides` 改为跨平台；Linux 功能集成安装 `fonts-noto-cjk` 以固定中文长名布局字体度量。后续 CI 修复：Windows UI-12 多根测试规范化 fixture 根；MED-03 快速连按 PageDown 改为同步索引 ref（消除闭包竞态，集成以同一任务内连续事件确定性覆盖）；UI-13 补齐根目录行渲染等待；SET-06 身份探测对 Linux ETXTBSY/`Interrupted`/`WouldBlock` 瞬态启动错误做 9×10ms 重试（不再把有效上传误报为无效），规范同步。
- **验收**：`bash tests/run-all.sh` → `ALL LOCAL CHECKS PASSED`；Rust **621 passed / 0 failed / 1 ignored**；**93 features / 10401 assertions**；**1605** 分支行；源码契约 **67** 项；文档链接 **2547**；代码规模 生产 **194** / 测试 **289** / 生产函数 **2375**，超限 0。定向：unit_settings SET-03 4 passed、unit_plugins PLG-04 4 passed、SET-03 60/0、PLG-04 78/0（138 assertions）。共享配置仍保留空 `[plugins]` 表时 `mirador run local` 启动不再输出该诊断。报告见 `docs/testing/reports/2026-12-30-legacy-plugins-silent-ignore.md`，证据见 `docs/testing/evidence/2026-12-30/legacy-plugins-silent-ignore/`。注：最终验收条目中的 10401 断言、2540 文档链接等为当时总数；本条目为当前总数。

### 全量审计整改最终验收：独立复审清零 + 复审新发现修复（2026-12-30）

- **独立复审闭环**：8 名全新独立复审员（`audit2-*`）按原 8 域 + 后端/前端架构逐条复核 168 条 BACKLOG 并主动查找新问题，修复后全部完成第二轮复核：**8/8 域无遗留 P0/P1/P2**；原 168 条 = 166 `fixed+verified` + 2 `accepted-boundary` + 0 open；复审报告见 `docs/testing/evidence/2026-12-30/final-acceptance/reaudit/`。
- **复审新发现 P2 修复（14 条）**：加密 ZIP/7z 路径冲突误报“密码不正确”（`EntryRead` + 7z 写/路径错误映射）；7z 构造条目名触发 `is_limit` 文本启发式并回显 decoder 原文/临时路径（移除启发式、原始错误仅内部 `raw_decoder`）；仅含子目录的目录页误挂 `more` 岛（`Page.dir_has_files`）；harness `stop()` 重启后仍用旧运行 code、默认写 unit+global stop 掩盖全局存活（stop 时刷新记录、默认不写 stop、按 unit/global 分锁等待）；noSettings 场景遗留全局设置进程；TLS prune 按词法路径误删别名引用托管文件且先于写入（文件身份比较 + 写成功后 prune）；ARCH glob 门禁可绕过；矩阵自动化列虚标/注释 ID 被当契约（`contractHasFeature` 只认真实调用标签）；源码字面量契约回填与“`ui_13` 锁 15 项顺序”过期表述（逐条例外登记 + contracts 补 15 项顺序断言）；SRC-04 长文件查找居中无断言、SRC-02 恒超时死等待；CRLF 夹具 index 交付检查。
- **门禁/测试补强**：源码契约 **64→67**（+ CSS 15 项导入顺序、UI-13 safe-area `env()`、SET-06 `PROBE_BUDGET=5s`）；`harness-selftest` 74 项接入 `run-all` 与 CI；`contractHasFeature` 去注释；`_runtime-helpers` TOML 解析迁入 `runtime-contract.mjs`；RUN-10 30 列钳制强断言；SET-11 legacy/持久化根精确断言；RUN-08 unit stop 后全局仍存活断言；`_http-06` 隐藏路径内容断言；`_browse-03` 加密冲突/构造名回归；`_view-src04` 长文件查找滚动居中断言；`_view-src02` 死等待修复；`_page-set11` 持久化 `[roots]` 路径/顺序解析。
- **验收与证据**：连续两次 `bash tests/run-all.sh` → `ALL LOCAL CHECKS PASSED`；Rust **621 passed / 0 failed / 1 ignored**；**93 features / 10401 assertions**；**1605** 分支行；源码契约 **67** 项；文档链接 **2540**（最终登记后）；代码规模 生产 **194** / 测试 **289** / 生产函数 **2375**，超限 0；`BRW-08+UI-03` 10/10、`SET-02+SET-06` 5/5；6 项故障注入全部按预期失败并恢复。报告见 `docs/testing/reports/2026-12-30-remediation-final.md`，证据见 `docs/testing/evidence/2026-12-30/final-acceptance/`。注：Wave 4 条目中的 Rust 620 / 10370 / 1604 / 契约 64 / 文档链接 2498 / 生产函数 2373 为当时总数；A7 后补与最终验收后以本条目为准。

### 全量审计整改 Wave 4：架构收口（后端/前端/测试基础设施）+ D13/A-03 + 自动化列门禁

- **后端架构**：A2b `src/server/**` `use super::*` 清零、`asset_routes↔settings_ui` 解环、`state.rs` 封装 AppState cache/zip_tokens、ARCH 4 项依赖门禁、`field_completeness` 20 字段守卫；A3b `path_policy::resolve_doc_link` 统一文档链接 + `file_types.rs` 单一分类/媒体/MIME 登记表；`server/url.rs` 统一 URL 编码与构造 helper；F-06/F-07/F-10 typed `PluginConfigError::{RevisionConflict,Other}` + `plugin` 去 cli/settings 反向依赖；F-08/F-09 `main.rs` settings-link 分支合并、`global.rs` 928→31 行拆 6 子模块、`offline_package*` 迁 `export_route.rs`、共享 shell/session/process helper；A-03 服务端错误字段结构化定位（资源限制/TLS/格式化器/双值/上传超限）。
- **前端/UI**：F1 `page/error.rs` 唯一错误页/标题/岛清单/模板真源；F2 `page/chrome.rs` + `data-shell-chrome`；F3 `roots-validation.ts`/`HIGHLIGHT_SKIP_CHARS`/导出常量；F5 island root 缺失诊断/单例清理/roots 非单例；F6 `ui/asset-url.ts`；F4 `media-contract.ts`（`data-media-trigger`/`data-media-ignore`）；F8 `format/media/archive.css` 分层 + 删 222 死规则 + CSS 所有权/顺序/覆盖预算门禁（15 张截图逐像素一致）；UI-A2 `scroll-rail.ts`、UI-A3 `action-menu.ts`、UI-A5 15 项顺序断言、UI-A6 `bootStandalone`、F15 `ripple.ts`；F11 `requestControl`/`escapeHtml`。
- **设置/插件**：D13 删除 `plugins.toml [plugins]` 死覆盖与写回，旧表读取给忽略诊断；`PluginHost::compose_for_test` 窄 seam + PLG-01/02 Blocked/Failed/回滚行为测试；A-05 glob 清零与 global.rs 拆分。
- **测试/门禁**：`check-source-contracts.mjs` 475→64（保留安全/常量/架构门禁，删 411 项实现细节）；去除 `ui_11` `include_str!`、`ui_01/ui_13` 读 TS/CSS、MED-03 压缩 app.js 断言；行为迁移 +94 集成断言；`harness.mjs` 拆 9 模块 + `runtime-contract.mjs`/`layout.mjs`/`harness-selftest.mjs`（74 项）；`check-feature-map` 自动化列受控词表与可验证映射（30 条违规修正）；runtime `_shared.rs` 去重。
- **验收**：`bash tests/run-all.sh` → `ALL LOCAL CHECKS PASSED`；Rust **620 passed / 0 failed / 1 ignored**；**93 features / 10370 assertions**；**1604** 分支行；源码契约 **64** 项；文档链接 **2498**（登记前）；代码规模 生产 **194** 文件 / 测试 **289** 文件 / 生产函数 **2373**，超限 0。首轮全量发现的 DLV-05 probe `mkdir` 与 PLG-10 旧 `field:null` 期望已修复并复跑。全部 168 条 BACKLOG 关闭（166 fixed+verified、2 accepted-boundary）；独立复审/故障注入/连续复跑见最终验收报告。报告见 `docs/testing/reports/2026-12-29-remediation-wave4.md`，证据见 `docs/testing/evidence/2026-12-29/remediation-wave4/`。

### 全量审计整改 Wave 3：已知缺陷修复（D1–D8、D12）+ 设置进程失败清理

- **已知缺陷修复**：D1 SET-04 `keepUnlocked` 仅真正提交时置位（取消/客户端校验失败/服务端错误后离开仍锁定，`_page-set04.mjs` 覆盖取消、`archive_max_entries=0` 校验失败、409 三种路径）；D2 SET-10 新设置进程以 stored TLS 为准（清除待重启保持“已保存为移除”，重启切回 HTTP，不回写 TLS）；D3 MED-01 音/视频扩展强制二进制原字节返回（不再被文本嗅探成源码页）；D4 ARC-03 ZIP 重复名 400“压缩包包含重复路径”、`not supported` 归“暂不支持这种压缩格式”；D5 EXP-03 导出中根 Markdown 原始媒体/iframe 绝对化；D6 UI-04 minimap 监听 `data-palette` 并重绘；D7 SET-10 每次保存后清理不再引用的托管 `cert.pem`/`key.pem`/`.tmp`（外部文件不删）；D8 空目录页 `Page.dir_empty` 不挂载 `dirrows`/`dirzip`/`more`、不消费返回记录；D12 ARC-03 7z 高字典改用真实 `7z` 生成（200 MiB 真实文本+结束标记、`-m0=lzma2:d=256m`、断言 LZMA2:28 字典 ≥128 MiB 且 `7z t` 通过；CI Linux job 安装 p7zip-full）。
- **运行时/设置**：W2-READY-FAIL 新增 `SettingsStartupCleanup` RAII，ready 写失败/提前退出/绑定失败时撤销设置链接、清运行记录 origin、删 ready/stop/tmp；`main.rs::write_ready_error` 写失败时清理原子临时文件；新增 `process_ready_cleanup.rs` 4 测试与 RUN-07/08 集成断言。W2-SET02-TIMING 将格式化器身份探测单格预算 2s→5s（并发 4，最坏 3 轮约 15s）。
- **文档/规范**：更新 SET-04/05/06/10、UI-04/05、SRC-04、MED-01、ARC-03、EXP-03、RUN-07/08、PLG-10、BRW-03/04、`docs/architecture.md`、夹具 README 与 `BACKLOG` 状态；`WAVE3` 证据含前后端执行日志。
- **验收**：`bash tests/run-all.sh` → `ALL LOCAL CHECKS PASSED`；Rust **604 passed / 0 failed / 1 ignored**；**93 features / 10240 assertions**；**1595** 分支行；源码契约 **471** 项；文档链接 **2458**（登记后；首轮 2439）；代码规模 生产 **170** 文件 / 测试 **271** 文件 / 生产函数 **2278**，超限 0。同类空目录期望（`ui_03_scroll`）随 D8 修正；其余 Wave 4/5 架构、D13、PLG F-04、A7 与最终独立复审继续。报告见 `docs/testing/reports/2026-12-29-remediation-wave3.md`，证据见 `docs/testing/evidence/2026-12-29/remediation-wave3/`。

### 全量审计整改 Wave 2：6 域测试/夹具/规范真实化 + 架构并行第一批

- **6 域修复**：runtime/delivery（新补 RUN-09 主锁失效/SIGKILL 退出、`--from` 损坏/旧格式残留、旧运行记录清理、RUN-10 边界/COLUMNS、多根+TLS 顺序、DLV-01 第 10 产物 tablelayout.js、DLV-05 行为测试等 21 条）；content/markdown/source/encoding（CRLF 夹具真实 CRLF + `.gitattributes -text`、编码夹具保护迁移、MD-01/05/06 弱断言、TOC 自动 id/hash、SRC-04 查找细节等 13 条）；security/browse（BRW-03 不可读根启动失败、BRW-01 真实 app-shell/`?download=1` 双路径、SEC-09 过期描述清理、矩阵虚标、跨类别夹具解耦等 8 条）；archives/media/export（加密内层泄漏断言用真实条目、MED-03 快照对比、EXP-05 root 外软链接、固定等待改轮询、ARC-04/06 夹具与规范对齐等 16 条）；settings/plugins（校验顺序、SET-07 已删字段 POST、PLG-09 contentFamily 52 token 矩阵、矩阵虚标、夹具/README、PLG 临时目录泄漏、固定 sleep、tools 目录/plugins.lock 等 9 条 + F-04 文档侧）；ui（42 条：UI-05 页底真实断言、UI-13 blur 流程、UI-06 层栈契约、UI-01 tooltip 关闭路径、UI-03 同页 resize、UI-04 读取异常、UI-07 排除分支、UI-10 夹具、UI-11 取消保存、UI-12/13 矩阵与固定 sleep 清理）。
- **架构并行**：A1 新增 `file_service.rs`/`archive_access.rs`/`archive_walk.rs`/`addr.rs`，拆掉 routing↔content、routing↔browse、browse↔archive_unlock 三组循环，`use super::*` 33→12（余 settings_ui）；A2 `overlay_scalar_fields`/`EffectiveSettings::overlay_stored`/`StoredSettings::with_defaults`/`scalar_settings!` 宏 + 全字段往返测试（新增字段改动点 5 文件/11 处→3 文件/6 处）；A3a `path_policy.rs`（normalize/resolve_under/archive_entry_path/is_contained/symlink_target_within_root）；A5a `SYSTEM_TOOLS.probe_marker` + `apply_formatter_env` + `verify_formatter_identity_with_env`；A6a settings-session 975→426 并拆 6 模块；A6b `island-events.ts` 事件常量 + 消除伪造 hashchange；A6c `navigation-intent.ts` 统一导航/加载判定（行为矩阵 5376 例 0 差异）。同步 `docs/architecture.md`、相关功能规范实现入口、`tests/README.md`。
- **验收**：`bash tests/run-all.sh` → `ALL LOCAL CHECKS PASSED`；Rust **598 passed / 0 failed / 1 ignored**；**93 features / 10211 assertions**；**1594** 分支行；源码契约 **471** 项；文档链接 **2438**；代码规模 生产 **170** 文件 / 测试 **270** 文件 / 生产函数 **2275**，超限 0。各域定向测试见报告；Wave 3 已知缺陷（D1–D15 剩余）与 A3b/A4/A5b/A6d/A7、最终独立复审仍待继续。报告见 `docs/testing/reports/2026-12-29-remediation-wave2.md`，证据见 `docs/testing/evidence/2026-12-29/remediation-wave2/`。

### 全量审计整改 Wave 1：测试基础设施可信化 + 两条 flaky + 架构并行第一刀

- **测试基础设施**：`t.eq`/`t.includes`/`t.excludes` 保留并打印第 4 个诊断参数（修复 UI 集成 99 处现场 JSON 被丢弃）；新增 `mustWaitFor` 严格等待；`startServer().stop()` 不再固定 `sleep(800)`，改为轮询设置进程锁释放，并支持可选不写 stop 文件（为 RUN-09 主锁失效/SIGKILL 场景铺路）；导航探针记录浏览器侧 `performance.now()`。
- **flaky 根因修复**：BRW-08 悬停预热改用浏览器时间戳断言请求不早于 150ms 阈值、离开即取消、子用例清日志（不再用 Node `sleep(80)` 猜浏览器定时器）；UI-03 等真实就绪（`lines>=300`、单 rail、reserve 156px）后再断言并拆成具名断言，避开占位 `"0"`。
- **契约**：新增 BRW-08 组固定 `HOVER_DELAY = 150` 等；源码契约 465→468；PLG-07 组路径改到 `format_route.rs`。断言总数 9600→9602（BRW-08 63→62、UI-03 25→28）。
- **架构并行第一刀**：新增 `src/server/format_route.rs` 承载 `/_format`，`content.rs` 不再引用 `routing::handle`，打断 `routing ↔ content` 循环依赖；同步 SEC-03/05/08、PLG-07、`docs/architecture.md`、`tests/README.md`、AGENTS 代码地图。
- **审计台账**（`.logs/audit/`，不入库）：REMEDIATION-PLAN（架构并行化）、BACKLOG（165 条）、BASELINE、DECISIONS。
- **验收**：`bash tests/run-all.sh` 连续 2 次 `ALL LOCAL CHECKS PASSED`；Rust **587 passed / 0 failed / 1 ignored**；**93 features / 9602 assertions**；**1591** 分支行；源码契约 **468** 项；文档链接 **2327**；代码规模 生产 **157** 文件 / 测试 268 文件 / 生产函数 2209，超限 0。定向 6 功能点 831 断言全过；BRW-08+UI-03 `--jobs 1` 连续 10 次全过；总体验证其余 164 条 finding 按计划 Wave 2–5 继续，最终以独立复审清零为准。报告见 `docs/testing/reports/2026-12-29-remediation-wave1.md`，证据见 `docs/testing/evidence/2026-12-29/remediation-wave1/`。

### 多根模式（P1：根模型、CLI、持久化、迁移脚本与运行记录）

> 注：本批次引入的迁移脚本 `scripts/migrate-roots.mjs` 已在后续「移除配置迁移脚本」批次删除；旧 `root` 配置改为启动失败并提示手动改为 `[roots]` 表。

- **多根 `--root`**：`--root` 改为可重复、也可一次多值的 `Vec<String>`（`num_args = 1..` + `Append`，`explicit_flags` 仍识别 `root`）；单根裸路径保存为根名 `default`、`name:path` 使用自定义根名；多根每项必须是 `name:path`（裸路径/裸绝对路径报错）。取值先判路径前缀（`/`、`./`、`../`、`~/`、`\`、Windows 盘符 `X:\`/`X:/`），否则首个冒号在首个 `/` 或 `\` 前时按 `name:path` 拆分（相对路径第一段含冒号写 `./foo:bar`，路径可继续含冒号）；声明顺序即根集合与展示顺序。根名白名单（中文/字母/数字/空格/`-_.`，≤24 字符，保留名 `_assets`/`_format`/`_nav`/`_archive`，重名拒绝）与路径校验（目录、可读性）在 CLI、设置页与持久化间共用。
- **`[roots]` 持久化**：`settings.toml` 只写 `[roots]` 名称→规范路径表（启用 `toml` `preserve_order` 保留声明顺序），不再写顶层 `root`；显式 `--root` 整体替换已存根集合，无显式参数沿用已存 `[roots]`，首次无根参数以当前目录为 `default`；`--from` 复制 `[roots]` 与顺序；启动写回、`--from` 与 TLS 路径改写均保持顺序。
- **旧配置不兼容与迁移脚本**：二进制不再读取或自动迁移旧顶层 `root`，遇到即启动失败并指向迁移脚本 `scripts/migrate-roots.mjs`；整份 TOML 损坏、非 UTF-8、顶层非表启动失败且不改原文件、不写运行记录；`[roots]` 结构错误、空表与已选中的非法已存根启动失败（显式 `--root` 可整体覆盖恢复）；非根字段（类型非法、未知键与旧 `safe`/`html_port`/`no_search`/`search_*`）保持容错。新增 `scripts/migrate-roots.mjs`：默认预览、`--write` 原子写入并在首次改动前备份 `.bak`、幂等、保留其它键/注释/插件表、`root` 与 `[roots]` 共存时保留 `[roots]`（空表则把 `root` 值移入 `default`）、支持 `--config-dir`/`--json`/`--verbose`；不迁移运行记录。
- **运行记录、banner 与 `instances`**：运行记录改为有序 `[[roots]] name/path`（`RuntimeRecord.roots` / `RuntimeContext.roots`，无 `root` 字段）；旧单根运行记录不兼容，被当作无效记录清理（升级前应停止旧实例，重启重建）。banner 单根 `root:` 不变，多根为 `roots: N 个` 加逐行 `  根名: 路径`；`--host 0.0.0.0`/`::` 警告改为 `exposes the configured roots to the network`。`instances` 新增有序 `roots`（单根 `root` 仍为路径、多根 `root: null`），TTY/TSV 多根根目录列显示 `N 个根：名称1、名称2…`，五列结构与列序不变。
- **规范与文档**：新增 RUN-11 规范与夹具并在 `tests/feature-taxonomy.json` 注册；更新 RUN-01/02/03/04/05/06/10 与 SET-01；同步 README（单/多根 `--root`、`[roots]` 与升级迁移说明）、多根方案/文案清单/原型 README 的最终决定（二进制不兼容旧配置、脚本迁移、旧运行记录不兼容）；`docs/features/README.md` 由 `node tests/check-feature-map.mjs --write` 重建。
- **升级步骤**：先停止旧实例；运行 `node scripts/migrate-roots.mjs` 预览，再加 `--write` 迁移 `settings.toml`；启动新版本重建运行记录。旧运行记录不保留，迁移脚本不处理运行记录。
- **验证（RUN-11 与文档侧，P1 入树时）**：`cargo test --locked --test unit_runtime run_11` 24 passed；`node tests/run-feature.mjs RUN-11 --jobs 1` PASS=337 FAIL=0；`node tests/check-doc-links.mjs` 通过（1721 链接）；`node tests/check-feature-map.mjs` 通过（13 大类 / 21 小类 / 89 功能点、1441 分支行、89 集成场景）；`docs/features/README.md` 已由 `--write` 重建。后续功能点与全量验收数字以最终全量运行记录为准。

### 多根模式（P2：前缀路由、URL 空间、根作用域端点与跨根隔离）

- **URL 空间与入口路由**：新增 `src/server/url.rs`（`UrlSpace`、`RequestRoot`、`resolve_route`）；多根 `/` 输出选择页、`/<根名>` 301 到 `/<根名>/` 并保留查询串、`/<根名>/...` 进入根内页面、未知根 404；单根不解析根名、URL 与历史完全不变。`routing.rs` 入口只解析一次路由并把根上下文传给页面/文件/归档/导航等分派；`PagePayload` 与 body 增加 `rootName`/`rootPrefix`/`rootHome`/`homeHref`/`multiRoot`/`navApi`，客户端应用壳按当前根前缀去前缀、恢复面包屑与首页链接。
- **全站链接走统一前缀**：服务端页面/目录行/空态/父级/面包屑/导航/归档/下载/媒体/源码/导出与压缩包路由全部经 `UrlSpace` 生成；多根目录与 Markdown 在线根相对链接（含 `/`）映射到当前根，离线包保持根相对；`render.rs` 新增 `link_prefix` 与 `render_markdown_mounted`，单根输出不变。站点级错误页/未知根不显示根导航；根页面/面包屑根名/错误页「返回首页」回到 `/` 选择页。
- **根作用域端点与跨根隔离**：多根下 `/_nav`、`/_archive` 改为 `/<根名>/_nav`、`/<根名>/_archive`（origin 级多根请求 404）；Markdown 渲染缓存键改为（根名, 物理路径），同一物理目录挂多个根互不串缓存；zip token、离线导出 token 绑定根名与相对路径，跨根使用返回 410；归档解锁授权按根隔离（同一 Cookie 会话在 A 根解锁同一归档，B 根仍要求密码）。修复编码根名（中文/空格）归档内点击的 Referer 校验：解码 path 与 `root_prefix` 后再剥前缀，续读不再弹密码框。
- **规范与测试**：新增 SEC-10（多根前缀路由、根名解析与跨根隔离）与 BRW-09（多根 URL 前缀、面包屑与导航）规范/夹具/单元/集成；更新 BRW-07（不可读根启动失败）与现有 browse/security/archives/export/UI 场景；`docs/architecture.md` 补充 `UrlSpace`、根作用域端点、缓存/token/授权隔离与 Markdown 双模式。

### 多根模式（P3：目录选择页 UI-13）

- **独立选择页**：新增 `src/server/root_page.rs`；多根 `/` 是独立服务端渲染文档（`data-page="roots"`、`data-islands="appearance roots"`），不进入应用壳，无顶栏/全站导航/面包屑/页脚/可见标题（`.sr-only` H1 供可访问名称）；`X-Mirador-Page` 返回 `{kind:"document"}` 与一次性 bypass Cookie，点击根卡片整页导航到 `/<根名>/`。
- **根卡片视觉与派生**：按声明顺序输出 `data-root-card` 根岛网格；底色为 M3 tonal 纯色（无渐变，`color-mix()` 在 `@supports` 内并保留纯色回退），色相/倾斜/出血位置/文件夹缩放由根名经 FNV-1a 64 + SplitMix64 稳定派生；背景为超大、倾斜、被卡片裁切的实心 Material Symbols `folder`；六套色板与明暗/跟随系统、`prefers-reduced-motion` 均适用；右上 44px 外观按钮复用 `appearance` 岛与浮层。
- **响应式、名称与 tooltip**：新增 `web/src/styles/roots.css` 与 `web/src/islands/roots.ts`（`roots` 岛，共 18 岛）。桌面（可悬停且 ≥641px）根名两行截断；悬停或键盘聚焦整张根卡片时总是用 body 级 portal 显示完整根名的反色 Material tooltip（短名也显示、避开卡片裁切、视口夹取/翻转，Esc/滚动/resize/离开/blur 关闭）；≤640px 与触屏不显示 tooltip，根名完整换行、卡片随内容增高、整页纵向滚动、无卡内滚动与横向溢出；320/390/640/641/759/760/768/1024/1440/1920 与横屏、深色移动端均有覆盖。
- **规范与测试**：新增 UI-13 规范/夹具/单元（7 tests）与真实浏览器集成（61 断言，含响应式断点、派生稳定性、tooltip、外观、进入根与返回选择页）；`UI-10`/`architecture.md` 岛数更新为 18（`roots`）；修复 Escape 默认 blur→focus 导致 tooltip 复显（tooltip 可见且无上层弹层时 `preventDefault`），并拆分 `RootTooltip` 以满足生产函数 ≤150 行。

### 多根模式（P4：设置页根列表编辑器与多根运行状态 SET-11）

- **根列表编辑器**：新增 `src/server/settings_ui/roots.rs`、`web/src/islands/settings-roots.ts`；设置页「服务 → 根目录」改为根列表（列头/占位符「名称」「目录路径」、删除图标、末尾「添加根目录」带 `add` 图标、仅剩 1 行时删除禁用）。新增/删除只改表单，保存/保存并重启后写入；行顺序即 `[roots]` 保存顺序与选择页顺序。
- **表单契约与校验**：配对字段 `root_name_{id}`/`root_path_{id}`（服务端按数值 id 排序，新增 id 单调递增）；空行报 `根名不能为空。`、路径空报 `根目录不能为空`、无根字段组级报 `至少保留一个根目录。`（`root_rows`）；名称/路径/重名/保留名与 CLI、已存 `[roots]` 共用校验；错误行内显示并 `aria-invalid`、首错定位（空行聚焦名称，`root_rows` 聚焦添加按钮）；JSON 保存失败返回 `field` 为根字段/`root_rows` 与 `dialog:"confirm"`；旧 `root` 字段兼容为单根 `default`，与配对字段并存时配对字段胜出。
- **基线、确认与运行状态**：`#settings-unit-baseline` 不再含 `root`，新增有序 JSON `#settings-roots-baseline`；确认弹窗「服务」下新增 `根目录` 项（`名称：路径`，多项 `；` 连接）；单根运行状态保持原路径行；多根逐行显示根名 chip + 路径 + 复制（首行显示「根目录」标签，后续行对齐），待重启按名称/路径/顺序比较并在「已保存待重启」按保存顺序显示；仅改名/改路径/改顺序都触发待重启，`save-only` 不改运行中路由；1↔2 根保存并重启后首页在直达目录页与选择页间切换。
- **图标与测试**：Material Symbols UI 子集新增 `delete`（61→62 个，53,596 字节），同步 `page_icon`、`m3.css` 与 UI-10 文档；新增 SET-11 规范/夹具/单元（7 tests）与集成（58 断言），更新 SET-05/07/08/09 相关单元/集成/规范/夹具；`docs/architecture.md` 与 README 补充根列表编辑器说明。

### 多根模式（P1–P4 合计验收）

- **验收**：`bash tests/run-all.sh` 全绿（`ALL LOCAL CHECKS PASSED`）：Rust **577 passed / 1 ignored**；**93 features / 9525 assertions**；**1547** 分支行；**1822** 文档链接；源码契约 **465** 项；代码规模 生产 **150** 文件 / 测试 **267** 文件 / 生产函数 **2119**，超限 0。新增 5 个功能点（RUN-11、SEC-10、BRW-09、UI-13、SET-11）及其规范/夹具/单元/集成；定向 RUN-11 **337**、SEC-10 **236**、BRW-09 **161**、UI-13 **61**、SET-11 **58** 断言全过；UI-13 场景连续复跑两次一致。首次全量暴露 `DLV-04`/`DLV-05` 两处「88 features」旧计数断言失败（功能点已增至 93），修正断言与 DLV-05/`docs/README.md` 后复跑全绿；非产品行为或偶发失败。报告见 `docs/testing/reports/2026-12-28-multi-root.md`，证据见 `docs/testing/evidence/2026-12-28/multi-root/`。

### 顶栏实例信息增加「目录」行（2026-12-28 后续）

- **行为**：主站顶栏右侧「实例信息」按钮浮层（`#instance-toggle` → `#instance-pop`）在「运行单元」行之后新增「目录」行（用户确认文案为「目录」，不叫「当前根」），值为当前页面所在根的名称，与面包屑/导航根名一致：多根与命名单根显示根名，单根 `default` 显示目录 basename，不显示路径；24 字符长名称自动换行；无当前根的站点级错误页（未知根 404）只保留「运行单元」；选择页无实例信息。`instance_info_html(state, root)` 接收当前根，直出页面与应用壳首屏传入当前根；应用壳内客户端路由不跨根，目录行随页面根固定。设置页「实例信息」卡、`mirador instances` CLI、根命名/显示名规则均不变。
- **测试与文档**：UI-01 新增单元测试 `instance_info_names_the_current_directory`（单根 `default`、命名单根、多根含空格、未知根错误页、选择页）与 4 条真实浏览器断言（UI-01 44→48）；同步 UI-01 规范/分支矩阵（1547→1548）/夹具 README 与架构说明；`docs/features/README.md` 由 `--write` 重建；新增文案清单（确认「目录」）、6 张开发前原型与 6 张实现后真实截图。首次全量暴露 UI-11 旧断言把实例信息 `目录` 行误判为目录分组文案，已将该断言限定到 `<main>` 主岛并在 UI-11 规范说明后复跑全绿。
- **验收**：`bash tests/run-all.sh` 全绿（`ALL LOCAL CHECKS PASSED`）：Rust **578 passed / 0 failed / 1 ignored**；**93 features / 9529 assertions**；**1548** 分支行；源码契约 **465** 项；文档链接 **1866**；代码规模 生产 **150** 文件 / 测试 **267** 文件 / 生产函数 **2119**，超限 0。报告见 `docs/testing/reports/2026-12-28-instance-info-directory.md`，证据见 `docs/testing/evidence/2026-12-28/instance-root-name/`。

### 导航岛目录默认收起（2026-12-28 后续）

- **行为**：导航岛打开时所有目录默认收起，不再自动展开当前路径祖先或当前目录自身；展开集为当前文档级会话状态（导航岛在应用壳 SPA 换页时重挂载仍保持；整页刷新后全部收起）；不读取、不写入 `localStorage`，旧 `mirador-nav-expanded`（含多根命名空间键与损坏内容）被忽略。手动展开/收起、children 懒加载合并、hover 预热、触摸、空目录、失败重试、`partial`、媒体点击、Esc/外点关闭、焦点归还均不变；当前文件仅在其所在目录被手动展开后显示 `.is-active` 并滚入面板可视区；服务端 `active` 预取与 payload 不变。无文案/布局/样式变化。
- **测试与文档**：BRW-08 集成 58→63（默认全收起、手动展开当前目录、SPA 换页保持并重新懒加载、整页刷新收起、旧 localStorage 有效/损坏均忽略且不写入、active 展开后滚入）；BRW-09 集成 161→162（多根默认全收起、深层 active 页手动展开、无 localStorage 写入）；UI-06 规范补充可见 active 条件；BRW-08/BRW-09 规范、夹具 README 与 `docs/architecture.md` 同步；修复 BRW-08 `openDirs` 选择器被点击 ripple span 干扰；`docs/features/README.md` 由 `--write` 重建；新增 3 张开发前原型与 5 张实现后截图。
- **验收**：`bash tests/run-all.sh` 全绿（`ALL LOCAL CHECKS PASSED`）：Rust **578 passed / 0 failed / 1 ignored**；**93 features / 9535 assertions**；**1548** 分支行；源码契约 **465** 项；文档链接 **1907**；代码规模 生产 **150** 文件 / 测试 **267** 文件 / 生产函数 **2118**，超限 0。报告见 `docs/testing/reports/2026-12-28-nav-default-collapsed.md`，证据见 `docs/testing/evidence/2026-12-28/nav-default-collapsed/`。

### 移除配置迁移脚本（2026-12-28 后续）

- **移除**：删除 `scripts/migrate-roots.mjs`，不再提供独立迁移工具/选项；旧顶层 `root` 配置仍不兼容，启动失败文案改为「运行单元配置仍是旧格式（root 字段），请把 settings.toml 的 root 改为 [roots] 表后重试：{路径}」，不改原文件、不写运行记录；`root` 与 `[roots]` 共存同样按旧格式失败（需手动删除顶层 `root`）；损坏 TOML、非 UTF-8、`[roots]` 结构错误/空表、非法已存根与旧运行记录等严格加载行为不变。
- **本地 `--from` 多根覆盖验证**：以 `run multi --from demo --root 项目:<repo> --root 文档:<repo>/docs --root 测试:<repo>/tests --host 127.0.0.1 --port 8001` 启动本地多根实例 `multi`（配置目录 `.logs/mirador-demo-config`，不入 Git）；实测 `[roots]` 为新三根顺序、`port = 8001`、`max_preview`/`[plugins]` 等由 `demo` 复制、源 `demo` 配置字节不变，`instances` 同时列出 `demo`（单根）与 `multi`（3 个根），选择页 `http://127.0.0.1:8001/` 三张根卡顺序 `项目`/`文档`/`测试`、各自根页 200。另在临时配置目录实测多根源 `src`（`文档`、`测试`）经 `--from src --root 项目:… --root 文档:… --root 示例:…` 覆盖为新三根 `dst`（`src` 字节不变、选择页 3 根均 200），测试后已清理。
- **测试与文档**：RUN-11 删除迁移脚本场景（集成 337→250 断言），标题改为「多根 `--root`、`[roots]` 持久化与严格加载」，单元 24 项与旧 `root` 精确文案更新；RUN-11 规范/夹具、RUN-02/04、SET-01、README、architecture 同步；taxonomy RUN-11 标题更新、`docs/features/README.md` 由 `--write` 重建（分支行 1548→1540）；新增 2 张本地多根实例截图与证据说明。
- **验收**：`bash tests/run-all.sh` 全绿（`ALL LOCAL CHECKS PASSED`）：Rust **578 passed / 0 failed / 1 ignored**；**93 features / 9448 assertions**；**1540** 分支行；源码契约 **465** 项；文档链接 **1934**；代码规模 生产 **150** 文件 / 测试 **267** 文件 / 生产函数 **2118**，超限 0。报告见 `docs/testing/reports/2026-12-28-remove-migration-script.md`，证据见 `docs/testing/evidence/2026-12-28/remove-migration-script/`。

### 根内首页回根目录 + 顶栏「返回目录页」按钮（2026-12-28 后续）

- **根内首页统一回当前根**：进入某个根后整套体验按单根——根首页为 `root_home()`（单根 `/`，多根 `/<根名>/`）；顶栏主页、面包屑根名（多根根目录页也自链根首页）、错误页「返回首页」/「返回上一页」fallback、空态（恢复单根规则：根首页无动作、浅层仅上一级、深层上一级+返回首页；归档虚拟空目录同规则）与客户端兜底错误页全部回当前根首页。`/` 只作多根选择页入口。
- **顶栏「返回目录页」按钮**：多根根内页面（含根内错误页）在顶栏最左新增图标按钮 `#roots-back`（`href="/"`、`aria-label`/`data-tip=返回目录页`、`arrow_back`，在主页 brand 之前）；单根与无当前根的站点级错误页不渲染，仍以 `/` 为首页；根内首页走 SPA，`/` 沿用 document bypass 整页进入选择页。tooltip 以按钮左缘为锚向右展开，不被视口裁切。
- **移除重复首页字段**：删除 `PagePayload.homeHref` 与 `data-home-href`，统一 `rootHome`/`data-root-home`；`UrlSpace::site_home()` 改名 `roots_page()`（仅选择页入口），`root_home()` 为根内首页单一来源。空态 `data-empty-action="home"`、错误页两动作/`data-history-fallback`、客户端 `fallbackPayload` 均改用根首页。
- **移动端多根顶栏**：≤900px 且存在 `#roots-back` 时顶栏 `flex-wrap: nowrap`，标题为静态弹性列在按钮组之间收缩并省略（320px 不再把操作区挤到第二行溢出顶栏/压住面包屑；390px 标题完整）；单根保持原居中限宽布局。
- **测试与文档**：BRW-09 单元 6 / 集成、SEC-10 单元 6 / 集成、UI-01 集成 49→**52**（新增多根顶栏顺序与 `#roots-back` 属性、tooltip 左锚、390/320 移动布局）、UI-13 rootState/brand 停留根首页 + `#roots-back` 回选择页、MD-05 去 `data-home-href`；同步 BRW-09/SEC-10/UI-01/UI-02/UI-13 规范、四个夹具 README、README、architecture；`docs/features/README.md` 由 `--write` 重建（分支行 1540→**1543**）；新增文案清单、5 张开发前原型与 8 张实现后真实截图。
- **验收**：`bash tests/run-all.sh` 全绿（`ALL LOCAL CHECKS PASSED`）：Rust **578 passed / 0 failed / 1 ignored**；**93 features / 9460 assertions**；**1543** 分支行；源码契约 **465** 项；文档链接 **1992**；代码规模 生产 **150** 文件 / 测试 **267** 文件 / 生产函数 **2118**，超限 0。报告见 `docs/testing/reports/2026-12-28-root-home-and-roots-entry.md`，证据见 `docs/testing/evidence/2026-12-28/root-home-and-roots-entry/`。

### 顶栏主页按钮 hover 提示 + `house` 图标（2026-12-28 后续）

- **行为**：用户反馈顶栏回到主页的按钮没有 hover 提示、`home` 图标观感不佳。顶栏主页按钮（`a.icon-btn.brand`）图标由 `home` 换为 `house`（线框，Material Symbols Rounded），新增 `data-tip="返回首页"`（与 `aria-label` 同文），复用既有顶栏反色 tooltip；左侧组（「返回目录页」、主页）tooltip 均左对齐（`left:0; right:auto`）从按钮左缘向右展开，悬停/键盘聚焦显示、移出/失焦隐藏，触屏沿用不显示；错误页/空态上的「返回首页」文字按钮仍用 `home`（按用户确认只改顶栏）；链接目标 `root_home`、`aria-label`、顶栏顺序与其它按钮提示不变。
- **图标子集**：`page_icon` 新增 `"house"` 映射（保留 `"home"`）；`web/src/styles/m3.css` UI 子集选择器加入 `[data-icon="house"]`；重建 `material-symbols-rounded-ui.woff2`（**62→63 个图标，53,596→55,568 字节**，+1,972 字节），普通页面仍只请求 UI 子集、不回退 5.4 MB 全量字体。
- **测试与文档**：UI-01 单元断言 brand `data-icon="house"`/`data-tip="返回首页"`/`aria-label`；UI-01 集成 52→**53**（单根顶栏 `brandIcon`/`brandTip`、多根 `brandTip`、悬停主页 tooltip 文案与左对齐/移出隐藏）；UI-07 单元 brand 加载断言补 `data-tip`；同步 UI-01/UI-10 规范、UI-01 夹具 README 与 `docs/features/README.md`（`--write`，分支行 1543→**1544**）；新增文案清单、图标候选原型（`home`/`house`/`cottage`/`home` 实心等）与 6 张实现后真实截图。
- **验收**：`bash tests/run-all.sh` 全绿（`ALL LOCAL CHECKS PASSED`）：Rust **578 passed / 0 failed / 1 ignored**；**93 features / 9461 assertions**；**1544** 分支行；源码契约 **465** 项；文档链接 **2045**；代码规模 生产 **150** 文件 / 测试 **267** 文件 / 生产函数 **2118**，超限 0。报告见 `docs/testing/reports/2026-12-28-home-button-tooltip-icon.md`，证据见 `docs/testing/evidence/2026-12-28/home-button-tooltip-icon/`。

### 用户测试反馈 · 第一批修复（2026-12-28 后续）

- **移动端导出菜单改父子层**：折叠态从「更多」点「导出 HTML」时父面板保持打开、导出子菜单按可见按钮定位；Esc 逐层关闭并回焦，外点/选完导出命令后父子一起关闭并回焦可见触发器。`layers.ts` 新增 `parentId`/`parent` 关闭原因、父层关闭级联子层、`layerIdContaining`/`dismissLayerContaining`；`more.ts` 按 `aria-haspopup` 识别子菜单触发器，不再把导出 HTML 当普通动作关闭；移除 EXP-01 的“面板先关闭/定位不稳”已知边界。
- **导出 HTML 原生页面滚动**：固定外壳根规则改为只匹配含 `.app` 的应用页面（`html:has(.app), body:has(.app)`），设置页/根选择页/导出的单文件与离线包都保持原生页面滚动；修复 ≤900px 时导出文档被锁成 `height:100%; overflow-y:hidden`、无法滚到底的问题。打印块补同特异性重置。
- **实例设置链接固定本机 HTTP**：设置进程只监听 `127.0.0.1` 且不再加载 TLS，`settings-link`/运行记录/`instances` 的设置页地址始终为 `http://127.0.0.1:<设置端口>`（LAN/IPv6 host 也固定回环），设置会话 Cookie 不设 `Secure`；主实例启用 TLS 时主地址仍为 `https://`，设置页仍正确显示「当前监听：HTTPS」。
- **`.repo` 登记高亮**：按 DNF/YUM INI 格式把 `repo` 加入 `file_types.rs` 的 INI 登记项（label `INI`、highlight `ini`、icon `settings`），未引入语言包/插件；新增 `.repo` 夹具与单元/集成断言。
- **主表面阴影统一**：删除按页类型对主岛 `box-shadow:none` 的三处重复旧规则，顶栏/主岛/TOC 岛/根卡统一 `elevation-1`，保留各页底色差异；打印仍无阴影。
- **测试与文档**：EXP-01 41→46（父子层、逐层 Esc、选完两层关闭+下载）、EXP-03 44→45、EXP-05 93→94（390 原生滚动）、UI-01 53→54（阴影跨页一致）、SRC-01 183→186（`.repo` 映射）、RUN-07 109→111、SEC-09 232→217（设置页改回环 HTTP 后移除旧的 settings TLS/Secure 断言）；SET-10 89、UI-06 53、UI-02 24、UI-03 25 保持全过；单元 harness/`SEC-09`/`SET-04` 同步设置页 HTTP 语义；规范 EXP-01/03/05、UI-01/02/03/06、SRC-01、RUN-06/07、SET-04/10、SEC-09 与夹具 README 同步；`docs/features/README.md` 重建（分支行 1544→1550）；新增 7 张实现截图、实测 JSON 与设置链接证据。
- **未纳入本批（待确认后继续）**：顶栏文件名 hover/移动端标题、移动端目录排序、上传组件互斥、压缩包“正在解压…”提示与缓存说明；已完成实测/成熟方案原型（`.logs/triage/patterns/`、`.logs/triage/archive-ui/`）。
- **验收**：`bash tests/run-all.sh` 全绿（`ALL LOCAL CHECKS PASSED`）：Rust **578 passed / 0 failed / 1 ignored**；**93 features / 9459 assertions**；**1550** 分支行；源码契约 **465** 项；文档链接 **2103**；代码规模 生产 **150** 文件 / 测试 **267** 文件 / 生产函数 **2122**，超限 0。报告见 `docs/testing/reports/2026-12-28-tester-feedback-batch1.md`，证据见 `docs/testing/evidence/2026-12-28/tester-feedback-batch1/`。

### 用户测试反馈 · 第二批修复（2026-12-28 后续）

- **顶栏文件名**：PC 仅当 `h1` 实际截断时悬停显示完整文件名（body 级气泡在顶栏正下方、`max-width:400px`、长名换行；未截断不显示；触屏/≤900 不显示）；从 roots 抽出共享 `FloatingTooltip`（`web/src/ui/tooltip.ts`），roots 行为不变。手机 ≤900 有面包屑当前项时隐藏顶栏标题，完整名放 `.crumbs .current`（独占整行、16px/1.4、600、`overflow-wrap:anywhere`、无 clamp、不限行），顶栏保持 56px；SPA 文件/目录/错误页切换同步；`/` 根与错误页本来无标题保持原样。
- **手机目录排序**：≤720 隐藏表头；服务端输出吸顶工具栏（「当前排序：名称 · 升序」+ 44px `swap_vert`「排序」按钮，初始 `disabled`）与隐藏的底部面板骨架；`dirrows.ts` 单一 `{key, dir}` 状态机同时驱动桌面表头与手机面板/工具栏；底部面板含遮罩、横条、标题「排序」、关闭、排序依据（名称/大小/修改时间）、排列顺序（升序/降序）、方向说明与「完成」；实时重排（后续 2026-12-29 修正为面板内暂存、点「完成」才生效，见下条）、重开回显、遮罩/关闭/Esc 收起并把焦点还给「排序」、完成回顶、>720 自动收起、不持久化；桌面表头/排序不变；无 JS 保持默认顺序与禁用按钮。图标子集新增 `swap_vert`（63→64 图标、55,568→56,532 字节）。
- **上传组件一格一值互斥**：TLS 证书/私钥 + 9 个格式化器共 11 个 `.path-picker` 统一三态（路径 / 已选 / 已上传）；选文件清空并收起路径、显示「已选：文件名」+「更换文件」+「移除」，移除回空路径并聚焦，保存后显示「已上传」（隐藏输入保留托管路径 + `data-uploaded="1"`）；0 字节提示「这个文件是空的，请重新选择。」；确认清单/脏计数按一格一项（`上传 文件名` / `已移除` / `（空）`），`tls_clear` 联动禁用芯片按钮且只算 1 项；9 行外层 `label`→`div`，≤560px 文件条换行。服务端保留配置/字段名/存储/校验/事务，新增双值规则：路径==当前已保存值→按上传替换；不同新路径+文件→400 精确文案且不写任何文件/配置（TLS 两条映射 `settings_error_field`）；`action=save` JSON 增加 `uploaded`（只列本次上传字段）；TLS 状态行区分双托管/混合；标题去「路径」、按钮改「上传文件」、帮助删「上传优先」等 32 项文案全部落实。
- **压缩包加载提示与缓存帮助**：`loading.ts`/`app-shell.ts` 的 `extract` 场景文案「正在解压…」→「正在打开压缩包…」（冷/热均准确，场景名不变）；`settings_help.rs` 的「压缩包解压缓存上限」帮助改为：先解压到系统临时目录、超上限自动清理最久未用、正常退出自动删除、改上限需保存并重启且重启清空缓存（删除「缓存可随时清理」）。缓存/解压/清理行为不变，不新增占用/清理界面。
- **测试与文档**：UI-01 54→61、UI-02 24→36、UI-10 92→93、BRW-01 82→107、SET-03 49→54、SET-06 78→110、SET-09 45→47、SET-10 89→105、PLG-10 48→49；UI-13 62、SET-01/02/04/05/07/08/11、PLG-04 等回归全过；`unit_ui` 73→76、`unit_settings` 57→60（1 ignored）、`unit_browse` 56、`unit_plugins` 64；修改/同步规范 UI-01/02/10/13、BRW-01、SET-01..10、PLG-04/10、UI-07/11、README 与相关夹具 README；新增/更新标题、排序、上传、压缩包证据（截图 39 张 + 3 份实测 JSON/MD），`docs/features/README.md` 重建（分支行 1550→1580）。
- **验收**：`bash tests/run-all.sh` 全绿（`ALL LOCAL CHECKS PASSED`）：Rust **584 passed / 0 failed / 1 ignored**；**93 features / 9560 assertions**；**1580** 分支行；源码契约 **465** 项；文档链接 **2277**；代码规模 生产 **152** 文件 / 测试 **267** 文件 / 生产函数 **2171**，超限 0；UI 图标子集 **64** 图标 / **56,532** 字节。报告见 `docs/testing/reports/2026-12-28-tester-feedback-batch2.md`，证据见 `docs/testing/evidence/2026-12-28/tester-feedback-batch2/`。**（后续用户实测修正见下一条：手机排序改为点「完成」才生效、更多菜单重绑后可见；最终数字见下条。）**

### 用户测试反馈 · 第二批修正（2026-12-29）

- **手机「更多」菜单重绑后为空**：窄→宽→窄或手机端再次改变宽度后打开「更多」看不到动作。根因是 `islandhead.ts` 的 `expand()` 把内层动作槽 `.page-actions` 设成 `hidden`（`collapse()` 不清除），`more.ts` 只开关外层 `.more-panel`。修复：`expand()` 只隐藏外层 `.more-panel` 并重置 `aria-expanded`；`more.ts` 打开时显式清除槽位 `hidden`。顺带修复行内 >2 动作的 `.row-more` 菜单为空。UI-06 缺陷断言翻转为正常行为断言；UI-02 新增 1440→390→360 后重开「更多」7 个可见动作断言；BRW-02 缺陷断言翻转为「条目可见可点」。
- **手机目录排序改为点「完成」才生效**：`MobileSortSheet` 增加 `pending` 暂存，面板内点选只更新选中态与方向说明；点「完成」才提交：列表重排、工具栏摘要与桌面表头 `aria-sort` 同步、面板收起、列表回顶、焦点回「排序」；点遮罩/关闭按钮/按 Esc/>720 自动收起时放弃未确认选择，列表、工具栏、`aria-sort` 与重开回显保持上次已生效排序。BRW-01 集成新增暂存、完成提交、Esc/遮罩/关闭丢弃与重开回显断言；320px 用例同步。
- **测试与证据**：BRW-01 107→**126**、UI-02 36→**37**、BRW-02 73、UI-06 53；新增更多菜单重绑证据（`more-menu-after-rebind-390.png`、`more-menu-rebind.json`、本地实例 `live-*`）与排序暂存/取消实测（`title-dirsort-measurements.json` 新键）；title/dirsort、upload、archive 证据在修正后重新采集；`docs/features/README.md` 重建（分支行 1580→**1582**）；同步 BRW-01/BRW-02、UI-02/UI-06 规范与证据/报告说明。
- **验收**：`bash tests/run-all.sh` 全绿（`ALL LOCAL CHECKS PASSED`）：Rust **584 passed / 0 failed / 1 ignored**；**93 features / 9580 assertions**；**1582** 分支行；源码契约 **465** 项；文档链接 **2290**；代码规模 生产 **152** 文件 / 测试 **267** 文件 / 生产函数 **2172**，超限 0；UI 图标子集 **64** 图标 / **56,532** 字节。报告见 `docs/testing/reports/2026-12-28-tester-feedback-batch2.md`（§10），证据见 `docs/testing/evidence/2026-12-28/tester-feedback-batch2/`。

### 顶栏「运行信息」+ 全局设置保存时格式化器身份校验（2026-12-29）

- **顶栏「运行信息」**：仅改顶部岛：`#instance-toggle` 的 `aria-label`/`data-tip`、`#instance-pop` 的 `role=dialog` `aria-label` 与 `.instance-title` 由「实例信息」改为「运行信息」；设置页「实例信息」卡片、`mirador instances` CLI、运行记录均不变。同步 UI-01/04/09/11 规范、UI-01 夹具 README、architecture 与单元/集成断言。
- **保存时格式化器身份校验**：全局设置保存时校验**所有非空**格式化器格（9 个工具，不只是改动项）：上传文件写到配置目录临时可执行文件 `.mirador-probe-<command>-*` 后探测并立即清理；手填路径中已存在文件也探测；空值与不存在路径跳过并仍允许保存。探测按 `--version` → `--help` → `-h`，单格 2 秒预算、最多并发 4，stdout 与 stderr 各最多 64 KiB、忽略大小写包含工具名才通过；环境仅保留 `PATH`/`HOME`/Windows `SystemRoot` 与固定 `NO_COLOR`/`TERM`/`CLICOLOR`，tombi 加 `TOMBI_OFFLINE=true`。收集全部失败（不因首个错误中止），任一失败都不写工具/配置；校验顺序为路径 → 上传上限 413 → 双值 400 → 身份校验 400 → 插件 revision 409 → 写工具/提交。新文件 `src/plugin/identity.rs`、`src/server/settings_ui/formatter_validate.rs`，`Cargo.toml` 增 `futures-core`（lock 已有传递依赖）。错误文案：上传 `上传的文件不是 {工具} 格式化器，请选择对应的可执行文件。`；路径 `这个路径不是 {工具} 格式化器，请查看后重填。`；汇总 `有 N 个格式化器未通过校验。`；JSON 400 附 `errors:[{field,message}]`。
- **真实流式进度与多错误弹窗**：全局表单保存发送 `Accept: application/x-ndjson`；服务端在前置校验后返回 HTTP 200 NDJSON，起始与每格完成发 `{progress:{done,total}}`，末尾发成功/错误载荷；非流式 JSON/HTML 保持兼容。弹窗保存中 `aria-busy`、按钮禁用变淡、不提供取消；约 150ms 后显示等待行 `正在保存设置…`，收到进度改 `正在校验格式化器…`（`total>1` 带 `（done/total）` 与进度条）；失败显示可滚动多错误列表（汇总 + 每行 error 图标/文案 + `定位` 按钮，`定位` 复用 `.action settings-dialog-goto` 内嵌 2px 焦点环），一次性把所有失败字段标红并加行内错误；点「定位」关闭弹窗并聚焦对应字段（已选/已上传聚焦文件选择控件）；旧单错误协议保留。新文件 `web/src/islands/settings-errors.ts`、`settings-transport.ts`；`settings-controller.ts`/`settings-session.ts`/`settings.css` 同步。
- **保存中焦点**：点击确认后按钮禁用，浏览器不会再把焦点交给可滚动的变更清单（原来会出现蓝色焦点框）；保存开始时焦点移到弹窗宿主（运行时 `tabindex=-1`，弹窗自身不画焦点环），清单正常键盘焦点环保留。
- **测试与文档**：`unit_settings` 60→63（新增探测标记/识别与 9 格错误收集不落盘测试），Rust 总 584→587；SET-06 110→127（新增 9 格真实流式进度、焦点/无焦点环、3 错多列表/定位/行内错误/重试与取消、390 窄屏），SET-08 72→75（慢保存等待行、按钮变淡、焦点），合计断言 9580→9600；SET-03、PLG-10 假工具改为 probe-aware（断言数不变）；同步 SET-06/08/03/07、PLG-10、UI-11 规范与夹具 README；`docs/features/README.md` 重建（分支行 1582→1591）；新增报告与 7 张实现后截图 + 2 份实测 JSON。用户确认“软链接先不做”，本轮未改符号链接越界逻辑与 SEC-04/SEC-10 测试。
- **PR CI 修复**：首轮 Windows clippy 暴露 3 处仅 Unix 使用的测试导入/字段（`sec_10_multi_root_boundary.rs`、`_sec_10_support.rs`、`run_02_run_unit_config.rs`），以 `#[cfg(unix)]`/`#[cfg_attr(not(unix), allow(dead_code))]` 限定；第二轮 Windows `unit_settings` 暴露 `set06`/`set07`/`set10` 使用 Unix 绝对路径，改为测试临时目录派生的平台无关绝对路径，`set06` 依赖 shell 脚本的上传成功块以 `#[cfg(unix)]` 限定；Linux feature 集成 8 条字体/耗时敏感断言改为验证锚定/截断/换行 CSS、焦点归属、refit 后快照与 done-lock 时长，不再依赖 CJK 字体实际宽度或 PNG 检查耗时；PLG-08/09 的 `/_format` 计数误把导航岛 `/_nav` 预取算入，改用仅统计 `/_format` 的 `formatFetchLog`。断言总数不变（9600）。
- **验收**：`bash tests/run-all.sh` 全绿（`ALL LOCAL CHECKS PASSED`）：Rust **587 passed / 0 failed / 1 ignored**；**93 features / 9600 assertions**；**1591** 分支行；源码契约 **465** 项；文档链接 2298；代码规模 生产 **156** 文件 / 测试 **268** 文件 / 生产函数 2209，超限 0；UI 图标子集 **64** 图标 / **56,532** 字节。报告见 `docs/testing/reports/2026-12-29-format-validation-and-running-info.md`，证据见 `docs/testing/evidence/2026-12-29/format-validation-and-running-info/`。

## 4.2.0（2026-12-28）

> 发布：2026-12-28。包含 v4.2.0 初始批次与之后至本次发布的全部变更。
>
> 各批次条目保留当时的验收总数；当前总数以最新批次为准。

### 压缩包与 HTML

- **加密 ZIP / 7z 密码预览（#215，F-137，ADR 0054）**：`zip` 官方 AES-256/ZipCrypto
  + `sevenz-rust2` AES-256；每次进入/刷新/新标签弹窗输入密码，密码只在 POST 体与
  进程内存 `Zeroizing` 会话中，不写 URL/日志/profile；错误密码留在弹窗内；嵌套加密层
  逐层询问；部分加密 ZIP 解锁前不显示明文；多卷/损坏包区分格式错误。
- **Trust 压缩包软连接与包内硬链接（#216，F-136，ADR 0053）**：`Trusted && !safe`
  软链接按 Linux unzip/tar 语义跟随（提示宿主路径代价），tar 硬链接支持包内已有普通
  文件；非 Trust 仍全部跳过计数；FIFO/设备/socket 两种策略都跳过；缓存键含链接策略，
  拒绝经过软链接父路径写入。
- **`.xhtml` / `.xht` HTML 预览（#217，F-135，ADR 0052）**：与 `.html` 同 Trust 规则
  （trusted 主 origin `application/xhtml+xml`、untrusted 第二 origin、`--safe` 仅源码），
  压缩包内同规则；`.mf` 仍只走源码页。

### 浏览与交互

- **错误页返回上一页（#218，F-138）**：错误页统一新增「返回上一页」；Chromium 111+
  用 Navigation API `canGoBack`，有历史 `history.back()`，直接打开回首页且不压历史；
  无 JS 可用。
- **压缩包/目录返回原行定位（#219，F-139）**：按 pathname 的 `sessionStorage` 记录；
  返回真实目录/父虚拟目录时恢复滚动并短暂高亮原行；真实/虚拟/嵌套路径隔离；无 JS
  面包屑仍可用。
- **目录表头 hover 对称（#220）**：未排序 `.sort-mark` + gap 占位导致右侧多 14px；
  状态层排除空箭头槽、右对齐列将槽放标签左侧，保持列对齐与排序不跳字；桌面 6/6、
  390 4/4；focus-visible 环同步。
- **无内置格式化器收起入口与提示（#221）**：不显示格式化按钮，也删除页面上的
  “无内置格式化器/请安装 shfmt”等提示；文档支持矩阵保留。

### 设计重做

- **空目录空态（#223，F-140）**：方向 A「安静留白」；专用 `.empty-icon` 修复旧
  `margin-bottom` 造成的 6px 偏移（实测 0.00px）；五态正式文案与操作层级；根目录
  无自链、浅层仅上一级、深层加首页；过滤/安全仅显示“N 项未显示”。
- **设置页配置 `?` 说明（#224，F-141）**：67 个触发器覆盖服务/内容/导出/资源限制/
  TLS/插件；桌面浮层在字段下方、≤720px 内联展开；面板仅“含义/默认/建议/必要边界”，
  正式简洁、不暴露实现细节；aria 与焦点归还；无 JS 说明可见。
- **设置确认后校验错误内联（#225）**：确认弹窗提交改同源 fetch；端口/根目录/TLS/
  CSRF/会话/profile/插件冲突等服务端失败均在当前弹窗就地显示，保留表单值、动作与
  焦点，不再整页重渲染；保存/保存并重启成功语义不变；无 JS POST 降级保留。
- **按功能 loading 动效（#222，F-134 更新）**：仅现有耗时功能有专属场景——解压、
  格式化、搜索、预览导航、导出（底部 dock + 真实进度）；文件夹打包与通用导航用
  通用加载态；移除保存动画；正式标题、不添加解释性 detail；保留 180ms 防闪、取消/
  错误/进度/aria、reduced-motion 静态帧、pagehide/bfcache、无 JS、print 隐藏。
- **4.2.0 原型文档**：`docs/research/4.2.0-prototypes/`（空态 A/B、设置 `?`、loading
  原型与截图/GIF，原型检查 169 项通过）；实现按用户反馈收敛。

### 测试

- 全量 `bash tests/run-all.sh`：`ALL LOCAL CHECKS PASSED`；Rust **401**（238 单元 +
  4 + 13 + 5 + 1 + 2 + 138）；16 模块 **2630** 断言；TTY 10、性能 4、artifact 7；
  集成 QA **90/90** 通过、33 张新截图；三 OS PR CI 全绿。
- 代码规模基线按功能增长显式记录（11 个超限文件 / 24 个超限函数；主要 archive.rs、
  server.rs、settings_ui.rs、app.css 与新增 archive_unlock.rs、settings-help.ts）。
- 依赖：`zip` 启用 `aes-crypto`，新增 `zeroize`，`ctutils` 升至 0.4.9（RUSTSEC-2026-0385）；
  `cargo deny check` 全绿，第三方声明已更新。
- #214 多 root 仅记录设计、未实现；临时实例 TTY 信任维持现状；主题持久化未做。

### CI 偶发失败修复（PLG-07 瞬态启动、UI-04 minimap 同步）

- **问题**：PR #279 清理文档时 Ubuntu CI 的 `fallback_does_not_retry_output_timeout_or_unavailable` 偶发失败（期望 `output` 得到 `unavailable`）；该 PR 无生产代码/断言改动。根因是测试刚写入脚本就立即执行，并行测试线程 fork 继承可写 fd，Linux 返回 `ETXTBSY`（容器内复现 `Text file busy`），被 `run_system_formatter` 直接归为 `unavailable`。
- **修复**：`src/plugin/format.rs` 的 `command.spawn()` 对 `ExecutableFileBusy`/`Interrupted`/`WouldBlock` 最多重试 9 次 × 10ms，仍失败才归 `unavailable`；`NotFound`/权限等不重试，`fallback_args` 与错误分类/文案不变。新增 `formatter_output_survives_a_transiently_open_executable`（Linux 覆盖重试窗口、macOS 直接成功路径）；PLG-07 规范记录该边界。Rust 单元 526 → 527。
- **验证**：定向 `unit_plugins format::plg_07` 19 passed；本地全量 `ALL LOCAL CHECKS PASSED`（Rust **527 passed / 1 ignored**；**88 features / 8647 assertions**；1381 分支行；源码契约 465；文档链接 **1665**；生产 143 / 测试 255 / 生产函数 1950，超限 0）；PR #279 修复后 CI Ubuntu（含 Linux 新测试）/Windows/msrv/baseline/audit/ci 全绿。报告见 `docs/testing/reports/2026-12-28-plg07-startup-retry.md`，证据见 `docs/testing/evidence/2026-12-28/plg07-startup-retry/`。
- **UI-04 minimap 断言偶发**：同一 PR 第二次 Ubuntu CI 的 `switching only the palette leaves the minimap canvas unchanged` 偶发失败（本 PR 未改 UI；本地与上次 CI 通过）。根因是断言在源码懒高亮/minimap 80ms 颜色刷新完成前取基线，延迟重绘被误判为调色板导致。修复仅测试同步：等待源码高亮与两帧稳定、打开外观浮层后再取基线，并用 `stableCanvasData` 轮询到 canvas 稳定；UI-04 定向 32 assertions 通过，断言总数不变。

### 默认全显示与导航一致性（移除隐藏/跳过过滤）与仓库 gc

- **产品方向**：只读浏览默认不限制、全部显示；不再默认隐藏隐藏目录、`SKIP_DIRS` 名单或 `.DS_Store`。本 PR 不实现忽略文件夹设置；后续是否增加由用户另行决定。本轮 PR 主 Issue 为 [#275](https://github.com/mirador-projects/mirador/issues/275)。
- **目录列表**：`src/server/browse.rs` 移除 `.DS_Store`、隐藏目录、`SKIP_DIRS` 过滤，所有可读条目都显示；`filtered` 计数/空态只剩条目 metadata 读取失败来源。`/dist/` 不再显示 filtered 空态，而是列出 `__pycache__`。
- **导航树**：`src/server/nav.rs` 与目录列表保持一致——隐藏目录、`node_modules`、`__pycache__`、`.DS_Store`、符号链接与 FIFO/socket 都出现；链接/特殊条目作为 `type:"file"` 节点、不展开、`loading_scene` 缺省；隐藏目录/`node_modules` 可懒加载，`dir=` 仍拒绝符号链接段与非目录。`src/server.rs` 删除 `SKIP_DIRS` 常量。安全边界（遍历/绝对路径/反斜杠/NUL/盘符/越界、根外 403、断链 404）与文件夹打包跳过链接规则不变。
- **测试与规范**：更新 BRW-01/03/07、SEC-04、UI-06、UI-11、ARC-06 的单元/集成/夹具/规范及 `tests/README`、`docs/architecture.md`、`AGENTS.md`；`tests/check-source-contracts.mjs` 新增 BRW-01 组（8 项）固定旧过滤移除与导航一致策略。BRW-03 断言 141→98 是把隐藏/SKIP/`.DS_Store` 空态改为普通列表、filtered 仅保留 metadata 失败场景，不是覆盖缩水。
- **仓库维护与架构分析**：开发前执行 `git gc --prune=now`，`.git` 738 MB → 384 MB（主仓库 objects 475→121 MB，format-tools 子模块 263 MB 不变），回收约 354 MB。报告第 4 节分析优化空间：共享目录扫描/条目分类、共享文件分类/加载场景、路径校验基础函数、导航预载/大目录性能（实测根 `/_nav` 41,060→55,401 B、约 2–3 ms；根列表 43,112→48,688 B，后续可评估预载深度/分页）、`filtered` 状态与文档扫描同名常量；本轮不顺手重构以避免行为与结构混改。
- **验收**：`bash tests/run-all.sh` 全绿（`ALL LOCAL CHECKS PASSED`）：Rust **526 passed / 1 ignored**；**88 features / 8647 assertions**；**1381** 分支行；**1650** 文档链接；源码契约 **465** 项；代码规模 生产 **143** 文件 / 测试 **255** 文件 / 生产函数 **1950**，超限 0。定向 7 场景 578 断言、单元 190 项、演示冒烟 21 项全过。报告见 `docs/testing/reports/2026-12-27-default-show-all-navigation.md`，证据见 `docs/testing/evidence/2026-12-27/default-show-all-nav/`。

### 统一文件类型元数据与内容保持门结构优化

- **文件类型单一登记表**：新增 `src/file_types.rs`（942 行），每条 `FileType` 同时定义 `label`/`highlight`/`icon`/`text` 与 `file_names`/`file_prefixes`/`extensions` 匹配键，匹配大小写不敏感、优先级精确文件名 > 文件名前缀 > 扩展名。`src/server/source.rs` 的标签/高亮、`src/file_icons.rs` 的图标名、`src/server/mime.rs` 的文本判定全部委托；`src/server.rs` 删除 `TEXT_EXT`/`TEXT_NAMES`；`file_icons.rs` 只保留 40 个内嵌 SVG 资产。`plugins/format/core.rs` 仅对齐内置 Prettier 扩展名（46 个扩展名 + 4 个精确文件名）；系统工具、外部 manifest、HTTP MIME 与 HTML/媒体/归档分类保持独立，不并入登记表。
- **别名统一与缺口修复**：按用户逐项确认的清单统一语言别名与特殊文件身份：`.mts/.cts` → TypeScript、`.vue/.svelte` → Vue/Svelte、`.json5/.jsonc` → JSON5/JSONC、`.jsonl/.ndjson` → JSON Lines、`.webmanifest` → Web Manifest、`.mdown/.mkd/.mdtext/.mdtxt` → Markdown、`.rst` → reStructuredText、`.pyw/.pyi` → Python、`.erb` → ERB、Ruby/PHP/Shell/AWK/PowerShell/C++/C#/JSP/ASP/ASP.NET/HTML/XML/CSV/TSV/Gradle 等别名补齐；`.toml`/`Cargo.lock` 改用 `toml` 高亮；`.properties/.prop` → Properties；`.env`/`.env.*` → Env；`.editorconfig`、`.npmrc`、`.nvmrc`、`.gitignore`、`.gitmodules`、`.gitattributes`、`.dockerignore`、`Dockerfile.*`、Compose 文件、`Makefile.*`/`Gnumakefile`/`Kbuild`/`.mk`、`go.mod` 系列、`Gemfile`/`Rakefile`/`Vagrantfile` 补齐身份；补 `.gitignore`/`.gitmodules`/`.gitattributes` 配置图标与 `Cargo.lock` TOML 图标；`.rst` 改文档图标、`.dtd` 用 XML 图标；`.sass` 去掉 hljs 不存在的 `language-sass` 类。Swift/Dart/Scala/R/Protobuf/GraphQL 为清单外既有可见映射，原样保留（无图标）。
- **内容保持门结构**：新增 `web/src/format/trailing-comma.ts` 统一 JS/TS 尾逗号分析（区分 `}`/`]` 的 ES5 上下文与 `)` 的调用/参数上下文；尾逗号掩码用非空白占位符，修复 `copyFile(..., \`...\`)` 分隔逗号误判），`web/src/format/equivalence.ts` 以 `EQUIVALENCE_RULES` 按 17 个语言家族显式声明格式等价规则（仅 `clike` 的 `js-trailing-comma`）；`canonicalContent` 删除内联特判，raw 片段优先处理后统一查规则表；`detectJsStyle` 使用共享分析（`web/build.mjs` 现推断 `es5`）。`prettierOptionCandidates` 的 clike 由 4 组改为 5 组，覆盖 `none`/`es5`/`all` 且最接近原文优先；非尾逗号、JSON 尾逗号、补分号/改引号/改字面量等仍严格拒绝。
- **测试与文档**：SRC-01 新增 3 个表驱动测试（键唯一/字段自洽/40 图标全覆盖/映射矩阵/文本判定）与页面夹具；PLG-09 补尾逗号分析、等价规则表、5 组候选与真实 `web/build.mjs` 浏览器回归；UI-10/BRW-02/PLG-05/PLG-08 补新映射；源码契约新增 SRC-01 登记表组并迁移 PLG-08 标签断言；同步 SRC-01/UI-10/BRW-02/PLG-05/PLG-06/PLG-08/PLG-09/ENC-02、`docs/architecture.md`、`AGENTS.md` 与各夹具 README。修正文档中 Prettier 扩展名计数（47 → 46 个扩展名 + 4 个文件名）与家族计数（15 → 17）。
- **验收**：`bash tests/run-all.sh` 全绿（`ALL LOCAL CHECKS PASSED`）：Rust **526 passed / 1 ignored**；**88 features / 8685 assertions**；**1380** 分支行；**1626** 文档链接；源码契约 **457** 项；代码规模 生产 **143** 文件 / 测试 **255** 文件 / 生产函数 **1950**，超限 0。定向 6 场景 690 断言全过。报告见 `docs/testing/reports/2026-12-27-file-type-registry-content-gate.md`，证据见 `docs/testing/evidence/2026-12-27/file-type-registry-content-gate/`。

### 构建脚本格式化与特殊文件名高亮修复

- **`web/build.mjs` 格式化**：根因是文件混用尾逗号风格（对象内有尾逗号、数组末元素/部分调用无），Prettier 的 `trailingComma: all/es5/none` 候选都会被“内容保持门”拒绝，最终落到 144 行的保守排版并拆断 import。修复：`web/src/format/content.ts` 仅对 JS/TS（`clike`）忽略紧邻 `}`/`]`/`)` 的语义中性尾逗号；非尾逗号 `[1, , 2]`、JSON 尾逗号、补分号/改引号/折注释等仍严格拒绝。PLG-09 纯函数矩阵、假格式化器 `comma.js` 场景与“把真实 `web/build.mjs` 写入临时 root”的浏览器回归同步更新；`build.mjs` 现走 Prettier 输出（单行 import、展开的 plugins 数组）。
- **特殊文件名高亮**：`src/server/source.rs` 增加文件名级标签/高亮映射：`.gitignore` → `Git Ignore` + `properties`，`.gitmodules` → `Git Config` + `ini`，`Cargo.lock` → `TOML` + `ini`；highlight.js 全量 bundle 无专用 gitignore 语法，借用 properties 显示注释与模式行。SRC-01 夹具新增三个小样例，单元/集成各补 3 组标签与 `language-*` 断言；SRC-01 规范与夹具 README 同步。
- **过程记录与架构分析**：P2 报告中记录复现、Node 纯函数比对 Prettier 候选、内容门定位、修复与验证全过程，并分析改进空间（文件类型元数据多处重复、内容门 per-family 等价规则、保守 JS 排版粗糙、高亮别名缺少统一表、特殊文件名图标仍回退等）；本轮只做低风险修复，未改 `build.mjs` 源文件、未改图标映射。
- **验收**：`bash tests/run-all.sh` 全绿（`ALL LOCAL CHECKS PASSED`）：Rust **523 passed / 1 ignored**；**88 features / 8570 assertions**；**1378** 分支行；**1589** 文档链接；源码契约 **423** 项；代码规模 生产 **140** 文件 / 测试 **255** 文件 / 生产函数 **1931**，超限 0。报告见 `docs/testing/reports/2026-12-27-format-highlight-fixes.md`，证据见 `docs/testing/evidence/2026-12-27/format-highlight-fixes/`。

### 岛运行时 P2：archive 显式标记与 export 拆分

- **archive 显式触发**：`Page` 新增 `archive_unlock` 字段，`page_islands` 只读取该字段，不再扫描 `page.body.contains("data-archive-unlock=\"1\"")`；加密压缩包密码页显式置 `true`，错误页/目录/源码/文档置 `false`。新增 UI-10 夹具 `doc-with-archive-attr.md`（正文包含该字面量）回归用例：普通文档保持文档清单，不挂 `archive` 岛；源码契约固定显式标记并禁止正文扫描。
- **export 大岛拆分**：`web/src/islands/export.ts` 由 908 行改为公开 facade（11 行），拆出 `export/standalone.ts`（BFS/资源内嵌/单文件 HTML/打印样式）、`export/confirm.ts`（问题分组/确认弹窗/反馈复制）、`export/render.ts`（PNG 渲染/缩放/下载/完成锁）、`export/menu.ts`（导出菜单）；`export/run.ts` 直连子模块，无循环依赖。导出行为、文案、DOM、权限与断言数不变；源码契约按新模块重绑，UI-11 文案检查改读 `export/confirm.ts`。
- **评估后未做**：动态 import/代码分割（仅信任 nonce 的 CSP 不包含 `'self'`，与单文件内嵌资产模型冲突，会要求放宽 CSP/改造资产加载）；岛上下文 API（需改 17 岛签名，收益不足）；跨语言清单代码生成（17 岛规模下现有注册表↔清单交叉校验与源码契约已足够）。理由见 P2 报告。
- **文档**：同步 EXP-01..04、UI-09/UI-10 规范、`docs/architecture.md`、`tests/README.md`、UI-10 夹具说明；P0/P1 报告加注后续批次。
- **验收**：`bash tests/run-all.sh` 全绿（`ALL LOCAL CHECKS PASSED`）：Rust **523 passed / 1 ignored**；**88 features / 8553 assertions**；**1377** 分支行；**1568** 文档链接；源码契约 **423** 项；代码规模 生产 **140** 文件 / 测试 **255** 文件 / 生产函数 **1930**，超限 0。报告见 `docs/testing/reports/2026-12-27-island-runtime-p2.md`，证据见 `docs/testing/evidence/2026-12-27/island-runtime-p2/`。

### 岛运行时收敛与清单契约（可维护性优化）

- **共享岛运行时**：新增 `web/src/shell/island-runtime.ts`，`app.ts`（设置页/非应用壳）与 `shell/app-shell.ts`（主站应用壳）共用同一个挂载器，统一清单解析、`when`（immediate/idle/visible）调度、单例、cleanup、跨路由取消与 `window.__miradorIslands` 诊断。删除了 `app-shell.ts` 私有的挂载循环、`SINGLETON_ISLANDS` 重复单例清单与重复的 `markMounted`/`markError`；错误页回退清单收敛为命名常量 `ERROR_PAGE_ISLANDS`。
- **调度语义对齐**：主站路径也开始真正遵守 `when`；immediate 岛（含首屏主操作 `export`）完成后，应用壳置 `appReady`/`islandsReady`、设置页/非应用壳只置 `islandsReady`，换页开始先清除两者；idle（`code`/`linetarget`）与 visible（`source`）岛随后挂载；路由切换取消未完成的 idle/visible 任务并清理上一页面。同一页清单的重复岛名只挂载/调度一次。未知岛名写入 `errors`（`<name>: island is not registered`）并 `console.error`，不再静默跳过；诊断新增 `registry`（客户端 17 个注册岛名）。
- **测试契约与断言收敛**：UI-10 新增运行时探针，覆盖注册表↔页面清单交叉校验、未知岛名注入（置于清单开头并验证后续岛继续挂载）、idle/visible 懒挂载、已取消回调的无条件触发与运行时守卫、路由取消、单例 `.totop`/全局 `.media-viewer-host` 计数与无 errors；跨层契约新增 UI-10 分组 15 项。两轮共 23 个测试文件（首轮 UI/Markdown/归档/媒体/插件 15 个；补充源码与 MED-01 8 个）把重复完整清单比较收敛为与本功能相关的包含/排除检查；完整页面清单矩阵保留在 UI-01/UI-10 契约，设置页与错误页专用契约保留各自精确断言。
- **文档**：同步 UI-10/UI-12 规范、夹具说明、`docs/architecture.md`、`tests/README.md`，并更新 AGENTS 代码地图（含上一批遗留的媒体入口路径）。本批不改变界面布局、文案、SSR 输出、URL 或功能范围，不重新引入内置功能开关。
- **验收**：`bash tests/run-all.sh` 全绿（`ALL LOCAL CHECKS PASSED`）：Rust **523 passed / 1 ignored**；**88 features / 8553 assertions**；**1376** 分支行；**1534** 文档链接；源码契约 **421** 项；代码规模 生产 **136** 文件 / 测试 **255** 文件 / 生产函数 **1930**，超限 0。报告见 `docs/testing/reports/2026-12-27-island-runtime-contract.md`，证据见 `docs/testing/evidence/2026-12-27/island-runtime-contract/`。

### 移除内置功能开关、仅保留格式化器可选（高内聚低耦合整理）

- **内置功能全部常开**：移除 12 个内置功能插件（Markdown、压缩包、HTML、媒体、源码、导出、高亮、外观主题、全站导航、文内目录、页内查找与复制、文件夹打包下载）的插件注册、`PreviewKind/ActionKind/IslandKind/AssetKind/ServiceKind` 贡献类型与全部运行期门禁；11 个服务端文件中的 47 处 `plugins.island/preview/action` 判断改为直接启用。所有页面、入口、接口、快捷键与功能行为保持不变，功能没有删除。
- **插件宿主只服务核心能力与格式化器**：`src/plugins/` 只剩核心能力记录与 Prettier 插件；系统格式化工具与外部 manifest 继续保留，是唯一可选插件。`PluginHost`/`Context`/`Effect` 只围绕核心能力、format provider、能力依赖、诊断与回滚；`html`/`media` 辅助函数迁移到 `src/server/html_files.rs`、`src/server/media_files.rs`。
- **媒体查看器全局单例**：目录行、Markdown 图片与全站导航共用启动时初始化的 `.media-viewer-host` 全局服务（主站页面均可用，独立设置页不初始化）；页面 `data-islands` 不再含 `media`；删除临时查看器与换页销毁逻辑；导航打开媒体仍为单条播放列表、Esc 回焦导航按钮。
- **设置页与帮助文案**：插件区只剩「核心能力」（6 项只读）与「格式化器」两组，摘要副标题改为「核心能力与可选格式化器」；删除「内容与预览」「界面与工具」插件分组、12 张 `ext-*` 卡片与帮助；核心能力、格式化器、系统工具/外部工具、插件目录脚注保留。旧 `settings.toml` 里的 `ext-*` 覆盖被忽略且不改变行为。
- **测试与文档**：同步 PLG-01/02/04（PLG-02 改名为「核心能力与格式化器贡献、禁用回退」）、UI/BRW/MED/SRC/EXP/SEC/SET/MD/ARC 等规范与夹具说明；重建功能目录；新增设置页两组、全局媒体查看器与无 `media` 岛清单的真实浏览器证据。删除内置功能关闭回退测试，保留并更新常开行为与格式化器/外部工具覆盖。
- **验收**：`bash tests/run-all.sh` 结果：**ALL LOCAL CHECKS PASSED**（Rust **523 passed / 1 ignored**；**88 features / 8520 assertions**；**1370** 分支行；**1506** 文档链接；源码契约 **406** 项；代码规模 生产 **135** 文件 / 测试 **254** 文件 / 生产函数 **1923**，超限 0）。报告见 `docs/testing/reports/2026-12-27-remove-builtin-switches.md`，证据见 `docs/testing/evidence/2026-12-27/remove-builtin-switches/`。

### 媒体查看器网页全屏图标区分

- **图标**：图片查看器工具栏的「网页全屏」不再与「适应窗口」共用 `fit_screen`，改用 `open_in_full`（`web/src/icons.tsx` 新增 `open-in-full` 映射，`web/src/islands/media.tsx` 的 `data-media="webfull"` 使用新图标）；适应窗口保留 `fit_screen`，旋转 `refresh`，原生全屏 `fullscreen`。按钮顺序、`data-media`、`aria-label`（网页全屏/退出网页全屏）、快捷键与布局都不变，不新增或修改界面文案。
- **图标子集**：`web/src/styles/m3.css` 的 UI 图标选择器加入 `[data-icon="open_in_full"]`；用 `tools/build-assets/subset-material-symbols.py` 重建 `assets/fonts/material-symbols-rounded-ui.woff2`（61 个图标、52604 字节，含 `open_in_full` 连字）。浏览器只加载 UI 子集，不请求 5.2 MB 全量字体。
- **测试与文档**：MED-03 单元测试固定图标映射与选择器，浏览器集成断言 `data-icon` 实际值；同步 `MED-03`、`UI-10` 规范与 MED-03 夹具说明。
- **验收**：`bash tests/run-all.sh` 全绿（`ALL LOCAL CHECKS PASSED`）：Rust **523 passed / 1 ignored**；**88 features / 8549 assertions**；**1374** 分支行；**1490** 文档链接；源码契约 **391** 项；代码规模 生产 **145** 文件 / 测试 **254** 文件 / 生产函数 **1959**，超限 0；本地门禁、基线探针、源码性能与产物冒烟通过。报告见 `docs/testing/reports/2026-12-27-media-toolbar-icons.md`，证据见 `docs/testing/evidence/2026-12-27/media-toolbar-icons/`。

### 全站导航媒体文件接入媒体岛

- **导航 `media` 字段**：`/_nav` 文件节点在 Media 预览启用时为图片/视频/音频输出 `media=image|video|audio`；目录、非媒体文件与关闭预览时省略该字段；节点列表、`file_kind`、`loading_scene` 与安全校验不变。`ext-media` 关闭时导航仍列出文件并按普通链接打开原文件。
- **点击行为**：顶栏全站导航浮层里的媒体文件（无修饰左键）改为打开现有媒体查看器：关闭抽屉、保持当前页面与 URL、单条播放列表（无上一项/下一项/计数）；`Esc` 关闭后焦点回到导航按钮。当前页有媒体岛（含媒体行的目录页、Markdown 页）时复用；源码页、错误页与无媒体行的目录页由导航岛临时挂载同一查看器，客户端换页/导航岛卸载时销毁。带 Ctrl/Cmd/Shift/Alt、中键/右键、不支持 `showModal` 时保持原链接导航；页面 `data-islands`（源码页仍不挂 `media`）与导航 CSS/布局不变。
- **测试与文档**：更新 BRW-07（单元 + HTTP `media` 字段、Media 关闭省略）、BRW-08（浏览器导航媒体点击、源码页临时查看器、单条、Esc 回焦与无岛错误）、MED-02（目录/文档复用、临时查看器换页清理、修饰键、无 `showModal`、Media 关闭回退）；BRW-08 夹具新增 `cover.png`；同步三份规范、夹具说明、`docs/architecture.md` 与功能目录。
- **验收**：`bash tests/run-all.sh` 全绿（`ALL LOCAL CHECKS PASSED`）：Rust **523 passed / 1 ignored**；**88 features / 8548 assertions**；**1373** 分支行；**1482** 文档链接；源码契约 **391** 项；代码规模 生产 **145** 文件 / 测试 **254** 文件 / 生产函数 **1959**，超限 0；本地门禁、基线探针、源码性能与产物冒烟通过。报告见 `docs/testing/reports/2026-12-27-nav-media-preview.md`，证据见 `docs/testing/evidence/2026-12-27/nav-media-preview/`。

### 前端应用壳与可插拔能力改造（UI-12）

- **客户端应用壳**：主站浏览器顶层导航先返回快速外壳（真实顶栏/面包屑/骨架，`data-app-shell`、`data-skeleton`、`data-route-scene`），不在首字节前解压、渲染或遍历目录；`X-Mirador-Page` 请求复用现有 Rust 页面渲染并返回结构化载荷，`web/src/shell/app-shell.ts` 负责首访骨架、客户端路由/历史、表单拦截、动态 highlight 资源、加载卡/15s 兜底与页面岛屿清理/重挂载。HTTP 客户端与独立设置页保持原有服务端直出页面。
- **URL 直达不白屏**：首访 `/a.zip/...`、`/doc.md`、`?raw=1` 等慢页面先显示骨架与加载卡（180ms 防闪），内容返回后替换；目录缺尾斜杠 301 保留原生语义；应用内点击/标记 GET/POST 表单走客户端路由；原生 HTML/媒体/附件通过一次性 `mirador_shell_bypass` Cookie 完成归档预热后交回浏览器；归档解锁/嵌套/直入需密码语义保持。
- **可插拔能力**：新增 `ext-appearance`（外观主题）、`ext-navigation`（全站导航）、`ext-toc`（文内目录）、`ext-file-tools`（页内查找与复制）、`ext-folder-zip`（文件夹打包下载）；`ext-highlight` 不再依赖 `ext-source`；`core-navigation` 收敛为面包屑与返回首页，`core-shell` 提供 `core.layout/core.shell`。关闭能力会移除对应入口、岛屿、接口/资产并执行回退（TOC/查找复制/打包/导航/外观/主题首帧），设置页新增「界面与工具」分组与帮助文案；目录行/顶栏/主题脚本按能力门禁。
- **无 JS 降级移除**：删除 UI-08 规范/夹具/单元/集成；`html` 直接输出 `js`，移除 `no-js` 类切换、`html.no-js` CSS 与无脚本阅读承诺；SET-09 收敛为设置帮助与折叠；UI-03/UI-05 的 app.js 失败降级分支删除。`/search` 保持普通路径，不恢复全局搜索。
- **测试与文档**：新增 UI-12 规范/夹具/单元/集成；更新 UI-07、UI-01/04/05/06、PLG-01/02/04、ARC-05、BRW-04/05/07/08、MD-02/05/06、SRC-04 等规范与测试；`node tests/check-feature-map.mjs --write` 重建功能目录；架构文档同步应用壳/能力模型；原型与实现截图见 `docs/testing/evidence/2026-12-27/frontend-app-prototype/` 与 `frontend-app-capabilities/`。
- **验收**：`bash tests/run-all.sh` 全绿（`ALL LOCAL CHECKS PASSED`）：Rust **523 passed / 1 ignored**；**88 features / 8530 assertions**；**1366** 分支行；**1468** 文档链接；源码契约 **391** 项；代码规模 生产 **145** 文件 / 测试 **254** 文件 / 生产函数 **1950**，超限 0；本地门禁、基线探针、源码性能与产物冒烟通过。报告见 `docs/testing/reports/2026-12-27-frontend-app-capabilities.md`，证据见 `docs/testing/evidence/2026-12-27/frontend-app-capabilities/`。

### 单元测试去耦、显式环境注入与静态契约治理

- **生产侧显式环境注入**：`settings` 增加 `config_dir_from`/`prepare_config_dir_from`/`plugins_path_display_in`，plugin config 增加 `load_plugin_config_in`/`format_max_upload_limit_in`/`plugin_config_revision_in`/`prepare_plugin_config_update_in`/`update_plugin_config_in`（旧无参 API 保留为兼容包装）；新增 `PluginHostEnv`（config_dir、PATH、HOME、SystemRoot、exe 插件目录）与 `PluginHost::load_with_env`，discovery/ManifestPlugin 使用显式 PATH，formatter 子进程使用 host 环境快照、不再读 `std::env`；设置页、全局页、boot/settings 进程用 `runtime.instance.base_dir`/`for_config_dir` 显式目录；移除 `FormatterProcessEnv::from_process` 回退与旧 discovery 包装。行为保持不变。
- **测试去环境耦合**：settings 9 个 `#[ignore]` helper 降为 1 个（仅空白 `MIRADOR_CONFIG_DIR` 回退 `ProjectDirs`），其余 SET-01/02/03 用例直接调用显式目录 API；`unit_plugins` 删除 `ENV_LOCK`/`EnvScope`/`EnvLock`/`set_var`，改用 `PluginHostEnv`，`env -i` 污染环境运行仍 63 passed；media 删除 `ENV_LOCK`/`MIRADOR_CONFIG_DIR` 修改，media/security/ui/export 的插件关闭测试用 `tests/support/plugin_host.rs::builtins_without`；设置页测试新增 base_dir 路径断言并在 `MIRADOR_CONFIG_DIR=/nonexistent` 下通过。
- **时序与外部工具**：SET-04 删除 380ms/220ms 实时等待与轮询，150ms 节流/约 300ms 延迟删除由真实二进制集成覆盖，单元保留确定性锁/会话边界；SEC-09 删除 openssl 缺失时静默跳过，有效证书/错配正例迁入集成，单元只保留跨平台坏输入；BRW-05 改用 `libc::mkfifo` 并显式断言。
- **plugins 超级测试与去重**：plg_03 8→12、plg_07 6→18 拆分；PLG-04/10 的 `plugins.toml` 读取/诊断/revision/更新/上传校验归 SET-02/03；PLG-03/PLG-07 执行环境按 manifest 与 system formatter 归属收窄；PLG-04 两条精确断言迁入 SET-03；PLG-05/08 不同层覆盖保留。
- **静态源码契约**：新增 `tests/check-source-contracts.mjs`（940 行、392 项检查，跨平台 Node fs/path，登记 `run-all.sh` 与 CI Ubuntu+Windows）集中 UI/导出/源码/Markdown/plugins 的跨层常量、回退、资源嵌入/安全不变量与固定文案；删除 27 个纯静态测试函数及私有方法签名/内部变量/大段模板/压缩 CSS 断言；保留 UI shell authored CSS、UI-11 用户文案与 DLV 交付元数据契约；CSS 级联从 `app.ts` 读取，修复 `tables.css` 漂移。
- **文档与规范**：同步 SET/PLG/SEC/BRW/UI/SRC/EXP/MD/DLV 验证映射与已知边界、`tests/README.md`、`AGENTS.md`、验收索引与报告证据。
- **验收**：`bash tests/run-all.sh` 全量通过（`ALL LOCAL CHECKS PASSED`）：**526** 项 Rust 测试（1 ignored / 0 failed）、**88** 功能点 / **8599** 条断言、**1379** 分支行、**1461** 文档链接；源码契约 **392** 项；代码规模生产 135 文件 / 测试 254 文件 / 生产函数 1806，超限 0。说明与证据见 `docs/testing/reports/2026-12-27-unit-test-decoupling.md` 与 `docs/testing/evidence/2026-12-27/unit-test-decoupling/`。

### 移除全文搜索（保留主岛页内查找）

- **全文搜索整体移除**：删除 `/search` 路由与搜索页、顶栏搜索入口/弹层、`/` 快捷键、
  `search` 岛、search loading 场景、`search-more`、`__mirador=search` 路由语义；
  删除 `src/server/search.rs`、`web/src/islands/search.ts`、`src/plugins/search.rs`
  与 `core-search`/`ext-search-content` 插件、搜索页/结果样式与脚本。
- **主岛页内查找保留**：文档/源码页保留「搜索」（`#find-open`）、查找面板/计数、
  `mark.find-hit`、格式化/高亮查找重绑与卡片滚动/minimap 避让；`filetools` 岛继续
  承载复制、查找与面包屑返回。文档动作保持 7 项（搜索、复制、下载、源码、导出图片、
  导出 PDF、导出 HTML）；轻量源码不提供查找入口，提示保持「关闭语法高亮、缩略图、
  页内搜索和行锚点」。
- **CLI、限制与设置**：删除 `--search-scan-files`、`--search-scan-time-ms`、
  `--search-max-groups`、`--search-max-hits`、`--search-hits-per-file`、`--no-search`
  以及 `no_search`/5 个 `search_*` 设置字段、搜索帮助与加载限制；资源限制 13→8 项，
  运行单元设置字段 25→19 项，banner 删除 `search:` 行。旧 `settings.toml` 搜索键按
  未知键忽略并在保存时丢弃；旧 `--search-*`/`--no-search` 由 clap 拒绝。
- **路由现状**：`/search` 回到普通文件路径——root 存在同名真实文件时按真实文件返回，
  否则 404；`__mirador=search` 与 `q` 参数被忽略，`POST /search` 走 fallback 405。
- **功能点与测试**：删除 SCH-01..05 及搜索规范/夹具/单元/集成；MD-06 改名
  「文档行定位与行锚点」（`md_06_line_targets`）、SRC-04 保持「查找、复制、下载、
  minimap 与滚动条」（文件与模块改名为 `src_04_copy_download_minimap_scroll_and_line_target`）、
  ENC-01 标题去掉「/搜索」、ARC-06 标题去掉「/搜索」；原本把搜索当验证入口的
  UI/Markdown/源码/编码/安全/归档/浏览/媒体/导出/插件测试只删全文搜索断言、保留查找与
  各功能覆盖。功能树
  **14→13 大类、22→21 小类、93→88 功能点**；插件核心 7→6、ext 8→7、内置记录
  17→15；岛屿 19→18；loading 场景 6→5；视觉故事 9→8 张截图。
- **历史记录**：历史版本中的搜索发布记录、历史验收报告与截图保留为当时存档；当前
  代码、规范、夹具、测试、当前文档与本次证据已移除全文搜索功能。
- **验收**：`bash tests/run-all.sh` 全量本地验收通过（`ALL LOCAL CHECKS PASSED`）：
  **535** 项 Rust 测试（9 ignored / 0 failed）、**88** 功能点 / **8595** 条断言、
  **1377** 分支行、**1429** 文档链接；代码规模生产 135 文件 / 测试 249 文件 /
  生产函数 1785，超限 0。证据与说明见 `docs/testing/reports/2026-12-27-remove-search.md`。

### 表格列宽规则与共享运行时

- **表格列宽**：Markdown 表格在预览中不再“一超过正文就整表横向滚动”。列宽保底
  96px，单行内容（含左右内边距）超过 320px 视为长列；短列保持内容宽度、不换行，
  长列优先拿剩余宽度，仍放不下时在列内换行（长网址/连续英文允许断行）。表格能放进
  正文时铺满正文，只有各列排完的实际总宽超过正文时 `.table-scroll` 才横向滚动，
  页面本身不横向溢出。
- **导出同步**：离线 HTML 与离线包内嵌同一份列宽运行时，`file://` 打开与缩放窗口
  均生效；PNG 导出把宽表画布加宽到完整显示；PDF/打印仍收拢到纸张宽度并重置屏幕
  列宽，继续折行不裁列。
- **共享实现**：表格样式集中到 `web/src/styles/tables.css`（移除 base/m3/
  m3-components 中的旧表格定义与导出侧手写打印兜底）；列宽逻辑集中到
  `web/src/table-layout.ts`，预览随 `app.js` 使用同一源模块，独立构建的
  `tablelayout.js` 供单文件导出和离线包内嵌；新增 `tablelayout.js` 资产路由。
- **验收日志**：`tests/run-all.sh` 把完整输出同时写入固定 `.logs/run-all.log`
  （可用 `MIRADOR_RUN_ALL_LOG` 覆盖；`/.logs/` 已加入 `.gitignore`），
  证据目录不再存放运行日志。
- **功能点/测试**：MD-02/MD-05/EXP-02/EXP-03/EXP-05/UI-09/UI-10/DLV-01/DLV-04 的规范、
  夹具、单元与集成同步；新增 12 列宽表夹具、离线列宽/缩放重排与 PNG 宽表场景。
  当前总数：**579** 项 Rust 测试（9 ignored）、**93** 功能点 / **9159** 条断言、
  **1473** 分支行、**1483** 文档链接。`bash tests/run-all.sh` 全量本地验收通过
  （`ALL LOCAL CHECKS PASSED`：Rust 测试、功能集成、工程门禁、依赖审计、性能、
  基线探针与产物冒烟）；详见 `docs/testing/reports/2026-12-27-table-width.md`。

### 简化：移除 Trust、安全模式与 HTML 第二 origin

- **Workspace Trust 整套移除**：删除 `trust.toml`、`--trust`/`--untrusted`、TTY 信任询问、
  未信任 Markdown 拦截面与一次性 open token、Trust 设置页/Trust 列表；`security_level`
  0–3 与 `--safe` 安全模式一并删除。旧 `trust.toml` 不再读取或改写，旧 `settings.toml`
  的 `safe`/`html_port` 与旧运行记录字段按未知键忽略。
- **HTML 同源交付**：删除 HTML 第二 origin、`--html-port`/`html_port`、静态镜像与 302
  交接；HTML/XHTML（含归档内）统一在主 origin 原字节返回，脚本正常运行；Markdown 继续
  默认严格 CSP（nonce，禁内联脚本）；设置页继续使用独立 origin 与会话。
- **归档根内边界**：删除 Trusted/Skip 双策略与宿主路径读取特例。归档内相对且不越出归档根
  的软链接可浏览，绝对/越界链接与特殊条目跳过并计数；硬链接仅指向归档根内已解压普通文件；
  读取始终做 canonical 包含校验；删除 Trust 链接提示。加密归档跨第二 origin 的 entry
  pass 删除，同源解锁后的一次性放行保留并改名 `unlock_pass`。
- **导出与插件**：离线导出/单文件 HTML 不再受 Trust/safe/open 限制，只受相关插件与大小
  限制；离线包始终跟随 root/归档根内链接，单次下载 token 保留。插件能力删除
  `core.trust`；格式化始终允许系统工具；导出前端删除 open token/禁用分支。
- **设置页**：运行单元页删除 `html_port`、`safe`、Trust 配置行、HTML 端口行与相关帮助；
  全局页删除 Trust 行、Trust 列表与 `trust_revision`；全局保存仍对 `plugins.toml` 与上传
  工具做事务回滚。
- **修复**：`settings-link` 的 ready 文件与错误文本改为私有原子写入（0600），避免高并发下
  启动方读到空文件导致链接输出为空。
- **测试基础设施**：headless Chrome 的下载统一定向到系统临时目录（CDP
  `Browser.setDownloadBehavior`），浏览器关闭时清理，不再写入用户 `~/Downloads`；
  调试可设 `MIRADOR_KEEP_DOWNLOADS=1` 保留。
- **功能点/测试**：删除 SEC-01/02，重写 SEC-03/06 与 SET-02/SET-06，安全子类
  `trust` 改名 `boundary`；功能点 **95 → 93**。全量本地验收通过：578 项 Rust 测试
  （9 ignored）、93 个集成场景 / 9146 条断言、全部工程门禁、性能、基线探针与产物冒烟。

### 真实大文件用例与 7z 预算错误修复

- **PLG-06 真实大文件格式化**：删除 42 B 的 `big.rs` + 假 rustfmt 塞空行的模拟用例；测试运行时生成
  真实大 Rust 源（5403 行 / 421,361 B，约 411 KiB；全部 5400 条 `pub const` 行故意未规范化），
  经真实 rustfmt 1.12.0 格式化输出 5408 行 / 394,409 B，自然同时越过 `>256 KiB` 与 `>5000 行`
  两个阈值；真实 Chrome 验证整份文件被重排（输出中与输入不同的行 >5000、规范化 `ITEM_*` 恰 5400 条、
  无 `pub   const` 残留）、500 行分块、完整结束标记、minimap 与切回原文。
- **ARC-03/ARC-06 真实大归档**：运行时生成真实多 MB ZIP / tar.gz、真实大 Markdown/文本条目与真实大文件夹；
  用 `--archive-max-bytes`、`--archive-max-entry-bytes`、`--archive-max-extracted-bytes`、
  `--archive-max-entries`、`--folder-zip-max-bytes` 压低到真实数据附近验证预算（413 与具体上限文案）、
  大容器/条目下载逐字节一致、大条目真实渲染/分块/轻量、真实大文件夹 ZIP 成功与超限。
- **7z 预算错误修复**：真实大 7z 用例暴露单条目/解压总量/条目数超限被包成 `Other` 的问题——HTTP 400
  且页面/JSON 泄漏 `7z 解压失败: Other(...)`。`extract_7z` 现在保留原始 `ArchiveError`，
  `seven_z_error` 将 `EntryLimitExceeded`/`TotalSizeLimitExceeded` 映射为 `TooLarge`，统一 413 与
  干净的具体上限文案；`MaxMemLimited` 仍按规范 400 内存提示。新增真实约 3.1 MB 7z 单元用例覆盖。
- 全量验收更新：**578** 项 Rust 测试（9 ignored）、**93** 功能点 / **9146** 条断言、
  1468 条分支矩阵、`ALL LOCAL CHECKS PASSED`；大文件仍只在测试运行时生成，仓库未新增 >1 MB 文件。

### 文件夹打包下载超时用例

- **UI-07 120 秒超时动态覆盖**：此前规范只把文件夹 zip 的 120s 超时分支列为未动态触发的已知边界。新增真实 Chrome 用例
  （`_interaction-07.mjs`）：在测试页内把真实 `120000ms` 计时器缩短到 300ms 并挂起 `prepare=1`，断言超时后同一加载卡片进入
  error 态、文案「压缩超时，请重试」、`关闭` 获得焦点、静态错误图标且无场景动画，320ms 后仍保持，按 Esc 关闭；
  真实 `const ZIP_TIMEOUT = 120000;` 由 `unit_ui ui_07` 静态断言固定。未改生产代码、文案或动画。
- UI-07 断言 **60 → 64**，功能分支矩阵 **1467 → 1468**；全量验收：**578** 项 Rust 测试（9 ignored）、
  **93** 功能点 / **9146** 条断言、`ALL LOCAL CHECKS PASSED`。
- **全量偶发失败修复（仅测试）**：截图/浏览器验收暴露两处既有偶发失败——`browserDownload` 取下载目录第一份文件，
  会被 Chrome 后台组件下载（`downloads.html`）干扰；现改为按调用方传入的 `expected` 文件名等待（ARC-01/06 传
  `sample.zip`/`docs.zip`/`sub.zip`）。UI-05 长 TOC 点击在 keep-active-visible 副作用结算前就取坐标，列表可能
  在按下前再次滚动；现先等最后一项与目标链接可见再 `realClick`，失败断言输出明细。修复后连续 3 次全量
  exit 0（93 功能点 / 9146 断言 / 1468 分支行 / 1420 文档链接），定向并行压力 18/18 通过；生产代码未改。

### 运行单元与工具链

- **`instances` 五列表格**：终端下只保留运行单元、主地址、设置页地址、根目录、配置目录；
  窄终端在单元格内换行，极窄时五字段堆叠；不截断路径，不显示截断提示或“下一步”命令。
  TSV 与 `--json` 保持脚本兼容字段。
- **工具链固定**：`rust-toolchain.toml` 固定 Rust 1.101.0，`.node-version` 固定 Node 22.23.5；
  CI 测试/审计/发布使用 1.101.0，MSRV 1.93 由独立 job 验证。

### 修复

- **第二 origin 隐藏项收紧**：未信任 HTML 的静态第二 origin 对以 `.` 开头的路径段与
  `SKIP_DIRS`（`.git`、`node_modules` 等）返回 404；普通可见文件/资源保持可读，主 origin
  与 Trusted 文件夹 ZIP 隐藏项行为不变。
- **配置损坏保护与权限**：`settings.toml` 单字段类型错误或 `[plugins]` 个别非法值只丢弃
  对应字段并提示，其他合法设置保留；损坏文件覆盖前把原始字节备份为不覆盖旧备份的
  `settings.toml.bak`（必要时 `.bak.1`…）；`settings.toml`、`trust.toml`、`plugins.toml`
  在 Unix 下统一 0600 写入。
- **全局保存事务化**：Trust/plugins 写入失败时在锁内恢复旧配置、清理临时文件并删除本次
  新建的上传工具，不再出现返回 500 但部分配置已生效。
- **归档 Markdown 离线导出**：从归档最内层解压树构建离线包，ZIP 含入口 `index.html`、
  可达文档/资源与 `_mirador/*`；`files` 改为实际 ZIP 条目数，修正 CSS 资产重复计数。
- **保存并重启请求清理**：陈旧运行时清理保留 live code 的待处理
  `run/<code>.restart.toml`，只清理 dead/旧运行码的请求；`instances`/其他 `run` 不再误删
  正在等待主进程消费的重启请求。

### 测试与文档

- **功能维度重建**：以 14 个功能大类、22 个功能小类、95 个功能点重建规范、夹具、Rust
  单元/契约测试与真实二进制/浏览器集成测试；功能目录见 `docs/features/README.md`，
  1554 条分支矩阵、95 个集成场景。
- **旧资产移除**：旧文档（ADR、研究、手册、参考、旧报告/证据、预览样例）、旧测试套件、
  golden、旧夹具与源码内嵌 `#[cfg(test)]` 测试全部移除；工程门禁保留并接入
  `tests/run-all.sh`（含功能追踪、依赖审计、基线探针与产物冒烟）。
- 新体系全量本地验收通过：609 项 Rust 单元/契约测试（10 个隔离 helper ignored）、95 个
  集成场景 / 10280 条断言、全部静态门禁、审计、性能、基线探针与产物冒烟。

## 4.1.0（2026-12-22）

### 搜索与设置

- **搜索顺序、统计与高亮（#198）**：文件夹名 → 文件 basename → 内容；新增文件夹
  结果组和当前目录优先；未扫完只显示“已显示 …”，完成且未截断才显示精确总数；
  文件名/路径/内容片段与 JS 追加结果全部高亮；继续搜索区居中排版。
- **设置页实际端口（#199）**：主端口回退、HTML 第二 origin 与设置页端口按启动实际
  值展示/作为基线；未改动 auto 端口保持自动；运行状态卡区分当前运行与已保存待重启。
- **根目录可编辑（#200）**：默认 cwd / profile / 显式 `--root` 均可编辑；保存只写
  profile，不切运行 root；保存并重启只按 profile 重新执行，新 root 生效并清覆盖；
  临时实例改 root 走创建 profile；Trust/安全级别按新 root 的 `trust.toml` 既有条目。

### 压缩包与目录

- **链接/设备条目安全跳过（#201）**：tar/zip/7z 的软链、硬链、设备、FIFO 不拒整包，
  逐条跳过并统计提示，不写出、不跟随。
- **压缩包内文件夹打包下载（#202）**：虚拟目录文件夹行与真实目录一致提供
  `?download=zip`/prepare/token 下载；token 绑定虚拟目录，复用 TTL/大小限制。
- **空目录空态（#203）**：重做空态 + 返回上一级/首页；区分真空白与过滤后为空。
- **嵌套压缩包（#208，F-133）**：按路径段按需逐层进入；`--archive-max-depth`/
  设置页 `archive_max_depth` 默认 2、可配 1–5；到上限按普通文件/下载，目录提示
  “最深嵌套层（N 层）”；嵌套内 Markdown/HTML/媒体/源码/下载/文件夹打包/面包屑/
  跳过计数/预算复用既有管线；`--safe` 整链 404。

### 格式化与源码

- **格式化内容保持（#205）**：只允许空白变化；注释、字符串/数字字面量等非空白
  token 原文必须一致；Prettier 补分号/改引号/尾逗号/折注释候选一律拒绝；统一
  内容保持门 + 原文风格候选 + 保守空白排版兜底；系统 formatter 也过门；修
  properties 长注释 URL、YAML 引号与末尾多一行。
- **高亮与说明（#206）**：补 `.xsd`/`.dtd`/`.bat`/`.cmd` 标签与高亮；xsd 可格式化；
  Shell/DTD/BAT/CMD 无内置格式化器时说明原因与下一步。

### 表格、打印与交互

- **表格列宽/打印（#204）**：屏幕短列/短表头保宽，长 JDBC URL 由 `.table-scroll`
  横向滚动；打印保留 fixed + anywhere 兜底；单文件导出 extra `@media print` 补表格
  规则；离线包打印宽度修正；主页面/单文件 HTML/离线包打印三路径验证。
- **目录表头 hover（#204）**：padding + 负 margin 保持列对齐，状态层覆盖扩大后按钮。
- **统一 loading 遮罩（#209，F-134）**：新增 `web/src/ui/loading.ts` 全屏淡遮罩 +
  居中紧凑卡片（spinner/进度/取消/错误），替换整块格式化骨架；覆盖搜索、压缩包/
  嵌套、预览导航（180ms 防闪）、格式化、文件夹 zip、导出进度；排除下载/新 tab/
  修饰键/外部/hash；pagehide/pageshow/bfcache 清理与 15s 兜底；无 JS/减弱动效兼容。
- **`mirador instances`（#197）**：TTY 宽终端对齐/窄终端摘要/长路径中段截断；非 TTY
  7 列 TSV；`--json` 输出完整路径与 settings origin；未启动设置页提示下一步。

### 配置、协议与测试

- **资源限制配置（#207，F-132）**：14 个上限接入 CLI、Profile、设置页「资源限制」
  与运行时（压缩包 200M/1G/2 万条/100M/4G；搜索 2000/1200ms/40/200/5；folder zip
  256M；format 256M/32M/2）；默认不变，0/非法值明确拒绝；`--max-preview`/
  `--export-max-*` 语义保持；内部安全常量仍固定写入手册。
- **MITNC-1.0（#210）**：`LICENSE`、Cargo license-file + publish=false、npm metadata、
  README/THIRD-PARTY 与 deny private ignore 同步；依赖许可白名单不变。
- **测试工程**：Chrome for Testing 独立浏览器放 `.chrome-for-testing/` 并 gitignore；
  Linux 无头 hover 指针声明、后台标签页回前台与平台化修饰键用例修复假失败。

### 测试

- 全量：`ALL LOCAL CHECKS PASSED`；Rust **380** 项（224 单元 + 4 + 6 + 5 + 1 + 2 + 138）；
  16 个 feature 模块 **1791** 项断言通过；TTY 10、性能 4、artifact 7；三 OS CI 全绿。
- 证据与验收报告：旧证据与旧报告已随历史文档移除，可在 Git 历史中追溯。

## 4.0.0（2026-12-22）

### 架构与共享基础

- **server.rs 拆分与代码规模门禁**：#161/#170–#174 将 `src/server.rs` 从 12,624 行
  拆至 6,336 行，新增 `settings_ui`/`nav`/`search`/`source`/`browse`/`page` 子域；
  #168 接入生产文件/测试文件/生产函数规模检查与只许收紧的基线。
- **共享组件审计落地**：主题 manifest 单源（`theme.json` + `src/theme.rs` +
  `web/src/theme.ts`）与 `document.rs` 文档头收口；前端 `ui/layers.ts` 浮层栈与
  `ui/modal.ts` 焦点陷阱；服务端 `http.rs`/`asset_routes.rs`/`html_escape.rs`/
  `util.rs` 收口重复 helper/响应/资产路由；新增 `fsutil.rs` 统一私有写、原子写与
  文件锁。修复设置页 `ping`/`check_profile`/`lock` 缺失的 nosniff 头。
- **审计与 QA 报告入库**：共享组件审计（前端 + Rust）与三组 102 场景独立集成 QA
  的报告、截图/GIF、脚本与结果 JSON 收入 `docs/research/` 与 `docs/testing/reports/`。

### 体验与一致性

- **全站复制反馈（#181）**：六处复制统一为对号/失败状态与约 200ms 回弹，3 秒后
  恢复；文案/aria/tooltip 同步，失败保留 toast，尊重 `prefers-reduced-motion`。
- **主题与页面外壳**：默认色板统一为 tide，修掉 CSS `:root` 默认 fog 与 HTML 默认
  tide 的漂移；六套色板由同一 manifest 驱动；页面与设置页共用 document head。
- **浮层与弹窗**：Escape/外部点击按层栈只关栈顶，移除多处 `stopPropagation`；
  导出确认框统一 Tab 循环与焦点归还；设置/媒体 dialog 补 `aria-modal`。
- **导出与设置**：导出确认弹窗按失败原因分组列路径，帮助气泡改为可选中 DOM 文本；
  设置保存失败保持原子，命令行覆盖以 profile 值与内置默认值共用基线。

### 缺陷修复

- **TOC 常驻岛鼠标点击（#183）**：ripple 压扁 flex 子项导致 click 落空；加
  `flex: 0 0 auto` 并补真实鼠标回归。
- **压缩包虚拟目录搜索范围（#188）**：不再携带无效 `dir`；搜索页收到无效 `dir` 时
  302 到规范 URL，地址栏与表单一致。
- **设置页安全头**：补齐 `ping` / `check_profile` / `lock` 的 nosniff 与长度头。

### 测试

- Rust 333 项（194 单元 + 1 golden + 138 渲染兼容）；15 个 feature 模块 1054 项断言；
  TTY Trust 10、源码性能 4、artifact 冒烟 7；三 OS PR CI 全绿。旧版发布说明已随历史文档移除。

## 3.7.0（2026-12-20）

### 实例与配置

- **临时实例、共享 profile 与运行码（F-129）**：不带 `--profile` 启动为临时
  实例，不创建 `instances/` 目录或实例链接；`--profile <名称|路径>` 使用持久
  profile，多实例可共享同一 profile 并各自保持启动快照。首次保存弹出 profile
  命名弹窗并在客户端/服务端双重校验；临时实例通过私有暂存目录原子升格。
- **按需设置进程与可复用链接（F-126）**：主服务不监听设置页端口；执行
  `mirador settings-link <运行码>` 才按需启动独立设置进程，生成 10 分钟内可
  重复打开的设置链接，会话绑定链接哈希与过期时间，服务重启、重新生成链接或
  保存并重启后旧链接与会话失效；新增 `mirador instances` 运维命令。
- **保存与重启**：提供“保存”和“保存并重启”；保存保留链接并提示尚未重启，
  保存并重启立即失效旧页面并只按目标 profile 重新执行；显式命令行参数覆盖
  profile 时在设置页标记原值，确认保存后写入当前生效值并清除覆盖标记。
- **实例信息浮层**：顶栏 `info` 按钮显示实例类型、profile 名称与运行码，不显示
  根目录和服务器绝对路径。

### 设置页体验

- **监听范围与大小配置**：监听地址改为“仅本机/对外开放”两项选择；预览上限与
  导出资源上限拆分数值输入 + B/K/M/G 单位选择，兼容 `0` 不限制和原配置格式。
- **表单校验与确认弹窗**：为端口、整数、大小、路径等字段补输入级/失焦级校验和
  保存前整体校验；二次确认弹窗按设置分组只展示最终生效值，组内每行两项、长路径
  换行、窄屏单列，服务端校验错误保留在当前弹窗内。
- **配置摘要卡**：去掉重复说明与只读徽标，保留实例类型、运行码、配置目录与全局
  共享配置路径；临时实例配置来源为“内存”、配置文件为“无”；分组摘要去掉重复
  说明与问号。
- **TLS 配置**：仅在已配置 TLS 时显示移除选项，勾选后禁用并忽略路径/上传字段；
  保存时清理 profile 自管 `tls/` 文件而保留外部路径文件；只保存未重启时明确
  提示当前监听协议与重启后切换目标。
- **格式化器插件卡片**：重做卡片结构，插件名与分组标题统一字号/字体，能力说明
  收进 info 图标提示（无阴影、不裁切），不可用提示与可执行文件路径卡片保持
  紧凑层级。

### 测试

- `cargo test`：168 单元 + 138 渲染兼容 + 32 golden 语料通过。
- 模块 feature 测试：15 个模块 922 项断言（`settings` 388、`plugins` 119）。
- TTY 信任 10 项、源码页性能 4 项预算、artifact 冒烟 7 项通过；发布说明见
  `docs/releases/3.7.0.md`。

## 3.6.1（2026-12-20）

### 仓库与发布流程

- **格式化工具归档独立仓库**：各平台格式化探测工具预编译二进制迁到
  `mirador-projects/mirador-format-tools`，主仓库以 submodule 挂在 `format-tools/`，
  克隆主仓库不再下载 263 MB 二进制；按需 `git submodule update --init format-tools`。
  该仓库已发布 `v1.0.0`，提供 macOS arm64/x64、Linux x64/arm64、Windows x64/arm64
  归档与 `SHA256SUMS`。
- **发布说明链接**：mirador Release 说明末尾自动附上格式化工具 Release 链接，
  README 同步入口，不再把工具归档塞进 mirador Release 附件。
- **CI 精简**：PR CI 只做测试、基线、依赖审计与文档验证，四平台构建、打包与
  artifact 冒烟移到 tag 触发的 Release workflow；仅 `.github/` 与文档变更只跑
  文档链接检查。
- 修复 Release 说明附加链接步骤的 heredoc 缩进。

### 说明

- 本次不改变浏览、渲染、格式化与配置行为；自动验收基线沿用 3.6.0。

## 3.6.0（2026-12-20）

### 新增与改进

- **手机窄屏折叠不丢数据（F-130）**：≤900px 文档/源码页操作收进带“更多”文字的
  圆角菜单，元数据收进同高同圆角“信息”按钮与浮层，浮层保留类型、大小、编码、
  行数、修改时间，桌面端空间不足时也可折叠；≤720px 目录保留大小/修改时间与排序，
  长文件名完整换行，行操作显示文字标签，整行图标/元数据/空白区点击触发文件名链接；
  全局去掉移动端矩形点按高亮，hover 收进 `@media (hover: hover)`，目录行触屏按压
  保持整行高亮到导航；长面包屑换行不遮挡主岛。
- **固定外壳与主岛内滚动（F-111/F-130）**：PC 与移动端统一固定 `html/body`，
  `.content-card` 内部滚动并设置 `overscroll-behavior-y: none` 去掉页面弹性回弹，
  自定义滚动条内缩在主岛圆角内；源码页窄屏由 `scrollbar` 岛接管轨道，格式化后
  回顶/查找按钮不跳位；≤900px 首帧前按折叠单行头部渲染，避免头部高度跳变。
- **首帧字体与图标加载**：页面 `<head>` 一次预载 Roboto 正体/斜体、Roboto Mono 与
  54 KB 的 61 个在用图标子集（约 175 KB），首页加载一次取齐并长期缓存；全量
  5.2 MB Material Symbols 仅作未知图标回退，日常页面不再下载；文档/源码页去掉
  240ms 整卡透明淡入，PC 与移动端首帧直接显示内容。
- **文档与测试**：更新 F-111/F-118/F-125/F-126/F-130、AGENTS 约束、夹具说明与
  移动端视觉证据；新增图标子集生成脚本与布局/目录/源码/搜索/媒体回归断言。

### 修复

- 媒体预览工具条改为三段独立布局，切换媒体时前后切换按钮位置保持固定，≤760px
  分行显示；页脚“实例运行码”文案改为“运行码”；PC 文件名去掉矩形焦点框，
  目录行保持整行圆角高亮。

### 测试

- `cargo test`：157 单元/集成 + 138 渲染兼容 + 32 golden 语料；
- 模块 feature 测试：15 个模块 617 项断言（`settings` 179、`plugins` 109、
  `source` 109、`directory` 41、`layout` 41、`html` 20、`archives` 19、`security` 17、
  `search` 16、`media` 16、`navigation` 15、`markdown` 13、`export` 10、`encoding` 9、
  `baseline` 3）；
- TTY 信任 10 项、源码页性能 4 项预算、artifact 冒烟 7 项；
- 文档链接、CSS/JS 基线与格式/静态检查通过；本地 `bash tests/run-all.sh` 与 PR CI
  全绿后合并发布。发布说明见 `docs/releases/3.6.0.md`。

## 3.5.0（2026-12-20）

### 新增与改进

- **源码临时格式化（F-123，ADR 0048）**：内置 Prettier core 与独立 Java Worker 覆盖
  JSON/JSON5/JSONC、JS/JSX/MJS/CJS、TS/TSX、CSS/SCSS/Less、HTML/Vue/Svelte、
  Markdown/MDX、YAML、GraphQL、XML、INI/CFG/CONF、Properties/ENV/.editorconfig
  与 Java；新增 PATH 系统工具探测（Biome、rustfmt、gofmt、Ruff、clang-format、
  shfmt、fish_indent、StyLua、Tombi）与插件目录 TOML 清单；源码页暴露候选降级链，
  外部工具失败或超时自动继续下一候选，再回落内置 Prettier，全部失败才保留原文并
  提示。按性能实测移出过慢的 Black、Google Java Format、Taplo、ktfmt。
- **插件能力与设置页（F-126/F-128，ADR 0047–0049）**：引入 PluginHost/Context/Effect
  与类型化端口，内置插件声明与贡献拆分到 `src/plugins/`；新增设置页独立 origin、
  一次性链接与会话、配置位置横幅、插件能力面板、每工具路径配置（手动输入服务器
  绝对路径或上传到全局 `tools/<command>-<内容哈希>`）、TLS 手动路径/上传到实例
  `tls/`、配置路径与文件选择合并控件、“保存”与“保存并重启”两个操作。
- **多实例配置隔离与运行码（F-129，ADR 0050）**：每个实例使用独立配置目录
  （默认规范化根目录哈希 `instances/root-<hash>/`，支持 `--profile <名称|目录>`），
  保存 `settings.toml`、`tls/` 与设置链接；全局 `plugins.toml`（文件锁与版本冲突
  检测）和 `trust.toml`（按根目录加锁合并）共享；实例锁拒绝重复启动，运行码写入
  `run/<运行码>.toml` 并显示在页脚，新增 `mirador instances` 与
  `mirador settings-link <运行码>`（移除 `--url`），异常退出按锁清理陈旧运行文件；
  设置 Cookie 按实例隔离、配置目录规范化、上传工具内容哈希化避免覆盖运行中实例。
- **文档与测试**：新增 ADR 0047–0050、插件架构与功能矩阵，更新 README、安装指南、
  使用手册、夹具与测试；补充多实例整体回归（双实例并发、浏览器双标签页 Cookie
  隔离、全局插件版本冲突、Trust 双根合并、实例重启互不影响）。

### 修复

- 修复同一主机多个实例设置会话 Cookie 互相覆盖、符号链接配置目录锁分裂与上传工具
  覆盖运行中实例的问题；修复并发设置保存竞争。
- 升级被 yanked 的 `spin` 到 0.9.9；修复 Windows Clippy 条件编译告警；格式化加载
  覆盖层在布局变化后重新对齐；视觉巡览为 trusted/untrusted 服务使用独立配置目录。
- 修复配置位置横幅样式、路径选择控件焦点框与依赖提示气泡裁切。

### 测试

- `cargo test`：157 单元/集成 + 138 渲染兼容 + 32 golden 语料；
- 模块 feature 测试：15 个模块 568 项断言（`source` 104、`settings` 179、
  `plugins` 109、`markdown` 13、`directory` 22、`search` 15、`encoding` 9、
  `layout` 21、`navigation` 15、`html` 20、`archives` 19、`media` 12、`export` 10、
  `security` 17、`baseline` 3）；
- TTY 信任 10 项、源码页性能 4 项预算、视觉巡览 34/34、artifact 冒烟 7 项；
- 文档链接、CSS/JS 基线与格式/静态检查通过；本地 `bash tests/run-all.sh` 与 PR CI
  全绿后合并发布。发布说明见 `docs/releases/3.5.0.md`。

## 3.4.1（2026-12-19）

### 新增与改进

- **目录表头吸顶（F-118）**：目录页滚动时，名称/大小/修改时间/操作表头固定在主岛
  顶部；≥901px 固定在 `.content-card` 滚动容器顶部，≤900px 固定在 sticky 顶栏下方；
  压缩包目录页顺延顶部操作栏；表头使用不透明底色与页面表面色一致，层级低于行内
  更多菜单和自定义滚动条，排序按钮与行内操作不受影响。移除目录列表顶部 4px 内边距，
  避免吸顶启动时表头向上漂移。

### 修复

- **主岛自定义滚动条（F-111）**：轨道向主岛内侧缩进 10px，滑块距主岛右缘 12px，
  落在圆角内，修复滚动条看起来越过主岛右侧边缘的问题；源码页 minimap 的同款轨道、
  查找面板与 minimap 预留宽度同步调整。
- **回到顶部按钮（F-111）**：按滚动条轨道位置动态定位，与轨道保持 12px 空隙；
  窄屏恢复默认右侧位置；源码页仍位于 minimap 左侧 14px。
- 目录与源码模块夹具/自动测试补齐：目录测试增加表头无漂移、滚动条内缩、回顶间距
  与窄屏吸顶断言，源码测试增加 minimap 滚动条与回顶间距断言；同步 F-118、F-111、
  手动使用说明与夹具复测步骤。

### 测试

- `cargo test`：140 单元/集成 + 138 渲染兼容 + 32 golden；
- 模块 feature 测试：13 个模块、179 项断言（较 3.4.0 新增 9 项）；
- TTY 信任 10 项、源码页性能 4 项预算、artifact 冒烟 7 项；
- 文档链接、CSS/JS 基线与格式/静态检查通过；本地 `bash tests/run-all.sh` 与 PR CI
  全绿后合并发布。发布说明见 `docs/releases/3.4.1.md`。

## 3.4.0（2026-12-19）

### 更名与重新定位

- **项目更名为 mirador**：`mdview` 正式更名为 `mirador`，不做旧名兼容。Cargo 包名、
  二进制、配置目录、环境变量（`MIRADOR_*`）、内部查询标记 `__mirador`、本地存储
  `mirador-theme`、离线包 `_mirador/`、构建占位符与 GitHub 仓库地址统一为新名；
  历史文档、旧发布说明与 ADR 正文保留当时的 `mdview` 称呼。
- **定位调整为只读目录/工作区浏览服务器**：README、架构总览与功能矩阵改为
  “单文件、离线、零外部请求的只读目录/工作区浏览服务器，Markdown 是一等渲染能力”，
  覆盖目录、搜索、Markdown、源码、HTML/媒体、压缩包与导出整条浏览主线。

### 浏览器基线

- **Chromium 111 基线（F-93，ADR 0046）**：最低支持版本从 Chromium 88 提升到 111；
  JS/CSS 构建 target 固定 `chrome111` 并重建 `assets/highlight.min.js`。≤111 的
  `color-mix()`/`@container`/`:has()`/`dvh`/`overflow: clip` 可直接使用，>111 的
  `light-dark()`/`text-wrap`/`subgrid`/`@starting-style`/完整 CSS 嵌套等由
  `tests/check-css-baseline.mjs` 与 `tests/check-js-baseline.mjs` 拦截；保留
  `color-mix()`/`dvh` 与缺失可选 API 的低成本回退。CI 增加真实 Chromium 111 门禁
  与 109/105 诊断。

### 文档、夹具与测试

- **文档与 ADR 重整**：删除偏离当前实现或只含旧版本测量快照的 ADR，保留 22 篇现行
  ADR 并清理旧名与过期引用；删除旧日期验收报告、旧截图、已完成计划与非现行调研，
  `docs/testing/reports/` 改为可选人工验收模板，自动结果统一记录在
  `docs/testing/selftest.md`。
- **按功能模块重建夹具与自动测试**：夹具拆为 `markdown`/`directory`/`search`/
  `source`/`encoding`/`layout`/`navigation`/`html`/`archives`/`media`/`export`/
  `security`/`baseline` 13 个模块，统一 `README.md` + `root/`；新增共享 harness、
  13 个 `tests/features/*.test.mjs` 与 `tests/run-feature.mjs`，移除旧单体
  `browser-probe.mjs` 与 `selftest-rust.sh`；`run-all.sh` 与 CI 改为构建 release
  二进制后运行模块 feature 套件、TTY Trust、视觉巡览、性能预算与 artifact 冒烟。

### 测试

- `cargo test`：140 单元/集成 + 138 渲染兼容 + 32 golden；
- 模块 feature 测试：13 个模块、170 项断言；TTY 信任 10 项、源码页性能 4 项预算、
  artifact 冒烟 7 项；
- 文档链接、CSS/JS 基线与格式/静态检查通过；本地 `bash tests/run-all.sh` 与 PR CI
  全绿后合并发布。发布说明见 `docs/releases/3.4.0.md`。

## 3.3.0（2026-12-18）

### 新增

- **统一 Material 3 设计语言（F-121，ADR 0045）**：色彩收敛为低饱和雾蓝灰单一种子色
  `#5E6E82`：浅色 primary `#4F5F73`/background `#F8F9FB`/container-lowest `#FFFFFF`，
  深色 primary `#B9C8DD`/background `#121417`/container-lowest `#0D0F12`，系统深色与
  手动深色逐项一致；28px 圆角、40px 圆形图标按钮、tonal 元信息 chips、统一按钮/
  菜单/搜索条/对话框/错误页状态层与 ripple，继续遵守 Chromium 88 基线；源码页行号
  透明底、M3 条形 minimap、搜索高亮统一 primary 色系；新增评审原型
  `docs/prototypes/material-unified/` 与 ADR 0045。
- **文件类型图标（F-120/F-121）**：目录改用 40 个 Material Design Icons 7.4.47
  （Pictogrammers，Apache-2.0）单色 SVG，`fill="currentColor"` 覆盖各编程语言与
  常见格式；所有文件与文件夹统一放在 40px 中性 `surface-container-highest` 圆角
  底块内，不按类别区分底色；未知/无后缀回退 Material Symbols `draft`，文件夹用
  `folder`；新增 `assets/file-icons/LICENSE-material-design-icons.txt` 并更新许可。
- **导出改进**：单文件 HTML 内嵌同源目录列表页，离线包生成 `<目录>/index.html`
  并改写链接；离线 ZIP 使用 Deflate；导出字体按文档实际使用按需内嵌（正体必选，
  斜体与等宽字体按需）。

### 修复

- TOC 滚动到底自动激活最后一项，修复短页面尾部标题首次点击无法保持选中的问题。
- 审计修复：64 KiB UTF-8 边界、离线包 GBK HTML 解码与转义、tar `./` 根目录项、
  7z 大字典拒绝、目录 zip 前缀与归档子目录、未信任 HTML 子资源不绕过第二 origin、
  TLS 空闲连接不阻塞 308、Trust 非 TTY 不落盘、token 配额、日志脱敏等。
- 依赖升级：`comrak` 1.4（空 front matter 按新语义消费为空输出）、`sevenz-rust2`
  0.28、`lzma-rust2` 0.26、`rand` 0.10、`toml` 1、`tower-http` 0.7、`walkdir` 3 等。

### 维护

- CI 增加文档链接、CSS 基线与视觉巡览；更新 ADR 0045、AGENTS 协作流程、F-120/
  F-121、复测夹具、测试报告与截图证据。
- 本地验收：140 单元/集成 + 138 渲染兼容 + 32 golden、黑盒 362、TTY 10、浏览器
  探针 627、视觉巡览 34/34、artifact 7、源码页性能 4 项预算，`tests/run-all.sh`
  全绿。发布说明见 `docs/releases/3.3.0.md`。

## 3.2.0（2026-12-17）

### 新增

- **Material 3 全站迁移（F-121，ADR 0042）**：浅色采用 GitHub 配色、深色采用
  Dracula 配色；单一 Material 3 风格保留系统/浅色/深色三态，删除 xcode/classic
  预设与 `data-style`/`mdview-style`；全站内嵌 Roboto（正体/斜体）与 Roboto Mono
  （中文系统回退），单文件 HTML 导出与离线包内嵌两套文字字体；全量 Material
  Symbols Rounded 图标字体（3,949 个，woff2 约 5.2 MB）与 40 个彩色文件类型图标；
  M3 状态层、ripple 与标准动效支持 `prefers-reduced-motion`；保留可交互原型画廊与
  图标目录在 `docs/prototypes/material/`。
- **首页入口与品牌标（ADR 0043）**：顶栏返回首页入口改用 Material Symbols `home`
  图标，移除自定义品牌标、favicon 资产与路由。
- **超大文件轻量源码（F-05 / F-122，ADR 0044）**：`--max-preview`（默认 20 MiB，
  `0` 不限）不再强制下载。超限 Markdown 直接显示源码；HTML 直接访问仍正常渲染，
  其源码页与其他源码/文本超限后进入轻量模式：输出完整文本、保留分块加载/复制/
  下载，关闭语法高亮、minimap 缩略图、页内查找与 `#L` 行锚点，并使用岛内自定义
  滚动条；图片/音视频继续放行；仅显式 `?download=1` 返回附件。
- **媒体预览岛完善（F-105）**：图片/视频/音频相对舞台绝对居中自适应；视频/音频
  打开默认暂停、不自动播放，空格切换播放/暂停；窄屏 520px 以下工具条换行；
  关闭动画 dialog 与遮罩同步淡出；工具按钮鼠标点击不抢焦点且预览岛无蓝色 focus
  描边。

### 修复

- 导出图片底部不再被裁切：按克隆正文实际高度生成 SVG/画布，并内嵌 Roboto /
  Roboto Mono data URI。
- 打印/导出 PDF 时宽表格不再右侧裁切；Markdown 表格三列短列不再被压成竖排。
- 1100–1279px 细轨 TOC 浮层与提示定位到视口内；外观浮层宽度避免明暗选项换行；
  面包屑文件夹间隔收紧。
- 主岛顶部间距统一为 38px；顶栏左右图标间距统一为 4px 且位于同一水平线；
  源码页行号统一 Roboto Mono 12px/21px；正文/标题字重与顶栏背景不透明度调整。
- 压缩包超限错误页标题改为“无法预览”/“服务异常”，保留具体原因，不再误报
  “页面不存在”。

### 维护

- 新增 ADR 0042（Material 3）、ADR 0043（home 入口）、ADR 0044（超大文件轻量源码）；
  Material 3 原型画廊、图标目录、字体与图标许可说明更新。
- 新增视觉巡览脚本与超大文件轻量源码夹具/报告；测试矩阵同步到 121 单元 + 137
  渲染兼容 + 32 golden、360 黑盒、9 TTY、603 浏览器探针、4 性能预算。

### 测试

- `cargo test`：121 单元 + 137 渲染兼容 + 32 golden；
- 黑盒 HTTP 360、TTY 9、浏览器探针 603、artifact 7、源码页性能 4；
- 本地 `bash tests/run-all.sh` 与 PR #133 CI 全绿。

## 3.1.1（2026-12-17）

### 新增

- 目录列表增加表头，支持按名称/大小/修改时间排序与升降序切换；文件夹始终在
  前并显示修改时间与 `—` 大小占位；默认名称升序但表头无选中态，首次点击名称
  直接倒序，大小/时间首次升序；日期与大小列等宽数字对齐（F-118）。
- 目录列表按扩展名/文件名显示 Material Icon Theme 常用子集（40 个内联彩色 SVG），
  未知或无后缀回落通用线性图标；文件夹线性图标、目录行操作与媒体属性不变，
  无外部图标请求（F-120）。
- 导出 HTML 改为点击后弹出菜单，选择「单文件 HTML」或「离线包」；安全模式下
  禁用离线包选项；原独立「导出离线包」按钮移除（F-119）。
- HTTPS 同端口明文 HTTP 请求返回 308 跳转到 `https://`，保留方法/路径/查询（F-117）。

### 修复

- 修复离线包提示「无法生成离线包」：链接提取按字符边界扫描，中文链接/代码示例
  不再触发 UTF-8 切片 panic；离线包可包含并改写中文目标页。
- 手机/窄屏目录表头隐藏大小与时间列；无 JS 时排序按钮禁用且表头保持可读。

### 维护

- `THIRD-PARTY-NOTICES.md` 补充 Material Icon Theme 5.41.0（MIT）版权、上游与
  内联 SVG 说明；发布二进制约增加 32 KB。

### 测试

- 118 单元 + 137 渲染兼容 + 32 golden；黑盒 HTTP 329、TTY 9、浏览器探针 577、
  artifact 7、源码页性能 4；`bash tests/run-all.sh` 全绿。

## 3.1.0（2026-12-15）

### 新增

- 导出 HTML 增强：图片原始字节 data URI（保留 GIF/SVG/JPEG/WebP，超限/失败回退绝对 URL）；
  保留原始 HTML 可执行内容并为 Markdown 代码块重建离线复制按钮；递归内嵌同源
  md/html 链接文档，不透明 `#pN` 文件内导航/后退/深链，HTML 静态子资源离线内嵌；
  新增 `--export-max-bytes`（默认 `50M`）、`--export-max-pages`（默认 `200`）、
  `--export-max-depth`（默认 `16`）。
- 新增完整离线包导出：服务端生成当前文档可达集合 zip（Markdown 生成离线 HTML、
  HTML/静态资源按原路径复制并改写链接），>1 GiB 确认、一次性 token 下载与清理。
- 导出 CSS 按正文裁剪未使用规则；新增 HTTPS 服务：`--tls-cert` + `--tls-key`
  （必须成对提供，未信任 HTML 第二 origin 同证书 HTTPS）。

### 修复

- 单文件导出链接文档后退到空 hash 时正确切回根文档；导出根页不再在 body 与
  runtime 数据中重复存放。
- 导出图片/链接内容较大时提示改用导出离线包。

### 维护

- 引入纯 Rust `rustls`（ring）/`tokio-rustls`，使用 `rustls-pki-types` `PemObject`
  解析 PEM，`deny.toml` 放行 ISC 许可证。

### 测试

- 111 单元 + 137 渲染兼容 + 32 golden；黑盒 HTTP 315、TTY 9、浏览器探针 538、
  artifact 7、源码页性能 4；`bash tests/run-all.sh` 全绿。

## 3.0.4（2026-12-09）

### 修复

- highlight.js 延迟到达时在 `DOMContentLoaded` 后补色；大代码块 Worker 串行执行，
  单块超时只终止当前块；延迟高亮后查找自动重跑。
- 源码缩略图 dpr 变化重建 tile/canvas，系统明暗切换重采样，布局与滚动拆独立 rAF。
- 压缩包缓存驱逐跳过在用条目，命中校验解压根目录；锁中毒可恢复；目录 zip token
  先校验路径再消费。
- render 缓存键加入 `rel`，软链接别名与 `..` 拼写不再互相污染。
- 导出等待图片加载并兜底绝对 URL；搜索清理空状态、加 8 秒超时；目录菜单 resize
  保留打开状态；媒体关闭动画与代码块断点观察修正。
- `/_nav` 加 8 秒超时；目录压缩支持取消与 120 秒超时。

### 维护

- serde 1.0.230（1.0.229 已被 yanked）。

### 测试

- 108 单元 + 137 渲染兼容 + 32 golden；黑盒 310；TTY 9；浏览器 482；
  artifact 7；源码页性能 4；全量本地套件通过。

## 3.0.3（2026-12-08）

### 修复

- 源码缩略图对齐 VS Code proportional 窗口与字形：2px/行、1px 字符、120 列，ASCII 用加权字形采样，CJK 映射到 ASCII 字形而不是整块色块。
- 缩略图外壳随岛屿启动挂载，源码列宽度先由 CSS 预留，行模型与首个图块下一帧绘制。
- 390px 目录页长文件名两行截断并保留完整 `title`，操作列不被挤压。
- 新增归档单条/总解压上限与 LRU 淘汰单元测试。

### 测试

- 104 单元 + 137 渲染兼容 + 32 golden；黑盒 310；TTY 9；浏览器 477；
  artifact 7；源码页性能 4；全量本地套件通过。

## 3.0.2（2026-12-08）

### 修复

- Markdown code block 每一行输出 `L<n>` 锚点，搜索命中代码行时精确滚动。
- 新增加密 ZIP 与 CP437 文件名夹具/断言；加密包拒绝，CP437 名称正常解码。
- 无 JS 服务端不着色断言排除行锚点 span。

### 测试

- 101 单元 + 137 渲染兼容 + 32 golden；黑盒 310；TTY 9；浏览器 476；
  artifact 7；源码页性能 4；`bash tests/run-all.sh` 全绿。

## 3.0.1（2026-12-08）

### 修复

- Markdown 渲染页为每个文本行输出 `L<n>` 锚点；搜索结果优先跳到目标行，
  再高亮包含它的最小块，目标仍停在 sticky 页头下方 8px；代码块行回退块级。
- 小源码（不分块）的 `#L<n>` 现在高亮行号并叠加目标行底色。
- 新增 `prefers-reduced-motion: reduce` 断言，卡片动画与过渡必须关闭。
- 新增加密 ZIP 夹具与拒绝断言，避免加密包被当作可浏览归档。
- 更新手册第 17 节、F-34/F-40/F-66/F-73/F-83 与 3.0 后过时的限制说明。

### 测试

- 101 单元 + 137 渲染兼容 + 32 golden；黑盒 310；TTY 9；浏览器 474；
  artifact 7；源码页性能 4；`bash tests/run-all.sh` 全绿。

### 已知限制

- 代码块/行内代码行仍只能按最小块定位；缩略图字形仍是 1px 点近似；
  Chromium 88 无真机视觉回归；压缩包体积上限/CP437/LRU 仍缺完整夹具。

## 3.0.0（2026-12-08）

### 新增

- Markdown 语义基准切换为 comrak（ADR 0040）：开放表格、删除线、自动链接、
  任务列表、脚注、提示块、定义列表、emoji、上下标、高亮/插入/剧透、数学标记
  与稳定标题 id；不再逐字节对照 VS Code/markdown-it。
- 外观预设：Xcode 与经典两套风格，与跟随系统/浅色/深色三态分离，偏好持久化
  （ADR 0039）。
- 文档页导出 PDF（浏览器打印，只含正文、强制浅色）与单文件 HTML（内嵌样式、
  高亮代码、图片，离线可读）。
- 媒体预览岛：图片、视频、音频半透明弹层，支持缩放/旋转/全屏/键盘关闭与焦点
  归还（ADR 0041）。
- 源码页 VS Code 式 proportional 缩略图：120px、2px/行、真实字符与语法色，
  按可视窗口绘制，滑块悬停/滚动显示，支持点击、拖动、滚轮（F-107）。
- 主岛自定义滚动条：文档/目录/搜索页默认隐藏、滚动或悬停显示，从页头下方或
  主岛顶部内侧开始，支持拖动、滚轮，no-JS 回退原生（F-111）。
- 页内查找改为工具栏开关，查询与结果在同一文件内保留。

### 变更

- 最低 Rust 版本提升到 1.93（`sevenz-rust2` 安全修复要求）。
- Markdown 阅读行最多 1200px，单列正文铺满主岛；宽表格在正文列内横向滚动。
- Markdown 源码按行高亮，避免强调跨行配对吞掉加粗；超长行在缩略图左侧截断。
- 搜索 Markdown 行定位改在代码块语言条注入后执行，目标块停在页头下方 8px。
- 两套外观的明暗色板逐项对齐；深色只在屏幕媒体生效，打印回退浅色。
- `--version` 输出 `mdview 3.0.0`。

### 修复

- 390px 顶栏提示浮出视口把页面撑宽。
- 单列正文贴左、右侧留白过大；宽表格被主岛裁切。
- 源码缩略图超出主岛底边/圆角；缩略图与滚动条过于贴边。
- 原生滚动条横跨 sticky 页头、常显且轨道像在正文外。
- 搜索跳转被后插入的代码条推下、被 sticky 页头遮挡。
- 媒体预览关闭后目录行残留焦点框；主题切换不重绘缩略图。

### 测试

- 101 单元 + 137 渲染兼容 + 32 golden；黑盒 310；TTY 9；浏览器 470；
  artifact 7；源码页性能 4；`bash tests/run-all.sh` 全绿。

## 2.6.0（2026-11-11）

### 新增

- 顶栏最左新增 24×24 品牌标记（蓝色圆角方块 + 白色 Markdown “M”），点击回到首页；
  新增 `/_assets/favicon.svg|png?__mdview=asset` 两条嵌入 favicon 接口。
- 文件预览的面包屑/浏览器后退会回到刚刚预览的文件位置：面包屑保持普通目录 URL，
  通过 `sessionStorage` 记录来源文件，目录页滚动到该行并短暂高亮；后退恢复离开
  目录时的滚动位置。

### 变更

- 宽屏布局重做（ADR 0036）：`.app` 去掉 1680px 上限，顶栏与主岛铺满视口；
  ≥1280px 的 Markdown 页主岛左边缘不动，右边缘只向左让出“目录岛宽度 + 32px”，
  目录岛作为右侧独立面板与顶栏右边缘对齐，两块面板之间露出 32px 页面底色；
  正文在主岛内居中，主岛、工具栏、面包屑和目录岛位置不变。搜索页页头与结果同步
  限宽。
- 默认监听地址从 `0.0.0.0` 改为 `127.0.0.1`，默认只监听本机；局域网访问需显式
  `--host 0.0.0.0`。

### 性能

- highlight.js/highlight.css 改为按需加载：源码页和含代码文档才加载；目录、搜索、
  无代码文档不再下载 1 MB 高亮包。目录页总传输约 41 KB，性能 100。
- 文本响应启用 gzip/brotli；vendor CSS 在构建时 minify；清理旧侧栏/三列外壳 CSS；
  补 meta description。Lighthouse 手册桌面 89→95、移动 LCP 13.2s→8.5s、SEO 91→100。
- 见 ADR 0038。

### 修复

- 关闭主岛纵向滚动回弹（`overscroll-behavior-y: none`），横向仍放行浏览器后退/
  前进手势。
- 剪贴板 `writeText` 被拒时回退 `document.execCommand('copy')`；文件复制失败在
  页面底部显示 toast。
- 图片放大在不支持 `<dialog>.showModal` 的浏览器里退化为直接打开图片，不再拦截
  点击。

## 2.5.2（2026-11-07）

### 文档

- 新增面向使用者的功能手册 `docs/manual/README.md`，覆盖目录、Markdown、查找/
  复制、源码页、搜索、导航、主题、导出、HTML/第二 origin、Trust、压缩包、文件夹
  下载、编码、图片、错误页与无 JS，并附 17 张功能截图。
- README 精简为项目简介与能力、手动编译/运行、License 三部分；功能、边界、测试
  与架构信息移到 `docs/`。
- 新增 `docs/manual/testing-issues-2026-11-07.md`，记录本轮可视化验收发现但不修
  改的问题（功能矩阵/版本文案过期、复制失败提示不易察觉等）。

## 2.5.1（2026-11-07）

### 修复

- 源码页的代码背景与行号栏铺满主岛，短文件不再在下方留下大片空白；
  行号栏改为 46px 最小宽度与等宽数字。
- 只有 >256 KB 且 >500 行才分块；1 MB/11 行这类少行大文件保持单块，
  不再显示“文件较大”提示。
- 单块 >256K 字符的语法高亮迁移到同源 Web Worker，3 秒超时后回落纯文本；
  CSP 仅新增 `worker-src 'self'`，`script-src` 仍只信任 per-page nonce。

## 2.5.0（2026-11-07）

### 新增

- 文件预览页与源码页新增「搜索」「复制」：查找浮层显示匹配计数，支持上一个/
  下一个、Enter / Shift+Enter 与 Esc；复制取回原始全文并给出成功/失败反馈。
- 目录页文件夹支持打包下载：按需生成 zip，压缩期间全屏遮罩；临时文件写入系统
  临时目录，下载结束或中断后删除；一次性 token、10 分钟过期；跳过软链接；
  `--safe` 与未信任根禁用。
- 高亮主题切换为 VS Code Light+ / Dark+，浅色不再复用深色 token。

### 变更

- 页面身份重排：顶栏只保留导航、居中文件名、全局搜索与主题；面包屑左对齐移入
  顶栏与主岛之间的缝隙，换行时缝隙自然增高。
- 文件信息右对齐、操作左对齐，固定在主岛顶部 sticky 栏；Markdown 的源码/下载/
  导出与源码页预览/下载统一在该栏；窄屏先收「更多」再隐藏文件信息。
- 操作默认只显示图标，hover/聚焦显示功能名；搜索改名「全局搜索」，顶栏按钮改用
  即时浮层，去掉延迟的原生 `title`。
- 目录页列表限宽 1100px 居中留白，文件页保持铺满并加入 240ms 淡入转场；目录行
  操作常驻、固定两槽位、超出收进「更多」，移除「目录」「项目数」文字。
- 下载按钮同列右对齐，文件夹与文件下载 hover 只显示「下载」。
- HTML 源码页移除主岛上的「预览/源码」分段条，预览入口进入主岛功能区。
- 预览页补齐行数元信息。

### 修复

- 中文裸 URL 在 Unicode 空白或全角句末标点处截断，不再吞掉后续句子；URL 路径里
  的汉字保留，尖括号与显式 Markdown 链接不受影响。
- 大源码滚动高亮改为单块空闲调度：每轮 `requestIdleCallback` 只高亮一个可见块，
  快速滚过时跳过离开视口的排队块；滚动阶段不再出现多块叠加的 50ms+ 长任务。
- 打包遮罩的关闭按钮不再在压缩期间提前显示；下载完成反馈跟随操作区迁移；
  归档目录 `data-islands` 不再重复 `more`。

## 2.4.0（2026-11-07）

### 变更

- 未信任根的独立 HTML 不再使用 `sandbox` iframe，改为 302 到 **HTML 第二 origin**
  的只读静态镜像（默认主端口 + 1，`--html-port` 可覆盖）。module、sessionStorage、
  Service Worker、同源 fetch 与真实 MIME 恢复正常；主 origin 不直出未信任 HTML。
- 移除沙箱外壳、`?view=1` 裸页与相关 CSS；`?raw=1` 源码页与 `?download=1` 不变。
- 下载/导出图片完成后，工具栏图标换成绿色对勾并短暂禁用（约 500ms）防止重复点击，随后恢复；按钮文字不变；导出过程与成功都不显示右侧状态文案，只保留图标与禁用反馈。
- 页面身份与操作迁入全局顶栏：去掉 logo，左侧导航 + 面包屑，文件名 22px 居中、
  类型/大小/编码/更新时间第二行；四个操作收进 142px 点状二级菜单，搜索/主题保持
  图标；搜索页保留内容面页头与表单。
- 内容岛改为铺满 `.app` 并与顶栏左右对齐；阅读行上限提升到 1200px。Markdown 页
  在 ≥1280px 分出右侧 TOC 岛，主岛只收右边缘并播放分栏动画，正文行宽不变；
  1100–1279px 保留 24px 细轨，<1100px 回到内联目录。
- 源码页移除下载按钮，只保留预览（HTML 源码页保留预览/源码切换）；下载仍可通过
  `?download=1` 直接请求。
- 桌面端主岛固定为视口高度，正文、目录页、源码页与搜索结果都在岛内滚动；顶栏和
  TOC 岛不再随页面移动。移动端保留普通页面滚动。
- TOC 岛目录项较少时，“回到顶部”固定在岛底部，不再紧跟标题列表悬在岛中间。
- 主岛只拦截纵向滚动，横向双指滑动仍可触发浏览器前进/后退。
- 搜索改为分批扫描：每批最多 2000 个文件/约 1.2 秒、40 组、200 条结果；底部
  「继续搜索」有 JS 时追加结果，无 JS 时进入下一批。大目录不再一次扫完整棵树。

## 2.3.0（2026-11-05）

### 新增

- 文档页新增「导出图片」与「导出 PDF」：PNG 为白底长图，固定浅色、自动降级；
  PDF 走浏览器打印/另存为，隐藏应用外壳并自动分页。无 JS 时按钮隐藏。
- 新增 `export` 岛（第 10 个岛），导出不引入外部依赖。

### 修复

- 引用块底色内文字底部多出一行空带：上下内边距改为对称 8px，并收掉块内首/末
  子元素外边距；多段、嵌套与含列表引用块都生效。
- 旧浏览器（无 `Sec-Fetch-*`）把 JS/JSON 子资源当导航：`Accept: */*` + 子资源
  扩展名现在按子资源返回真实 MIME，`docs.js` 等脚本恢复执行。
- Chromium 86–97 的大源码分块：`content-visibility` 放进 intrinsic-size
  `@supports` 门禁，不支持时回退全量渲染，滚动与 `#L<n>` 锚点不再跳。
- `source.ts` 的 `replaceChildren` 增加回退，缺失该 API 时仍生成源码行号。

### 变更

- **浏览器支持基线提升到 Chromium 88**（ADR 0024）；Chromium 86/87 不再承诺，
  低于 88 不支持。构建 target 与 CSS lint 同步为 88；历史 Release 说明保留当时的 86。
- CI 的 rust-cache 按 target 隔离，避免 native 与 cross 互相复用 build script。

### 工程

- 归档旧浏览器兼容性审计与 Chromium 88 实测报告（25/25）。
- 新增 F-95（导出）并更新 F-31/F-57/F-76/F-93 的验收口径。
- 测试基线：90 单元、278 黑盒 HTTP、262 headless Chrome、9 TTY、4 性能、7 artifact。

## 2.2.3（2026-11-02）

### 修复

- 深色主题下文件导航目录行的展开三角不再发黑：`Icon` 组件始终保留 `icon` 基类，
  自定义 class 只叠加，SVG 恢复 `fill: none; stroke: currentColor`。此前
  `class="nav-chevron"` 会整个替换基类，退回浏览器默认的 `fill: black; stroke: none`。
- 右侧 TOC 改为覆盖 `h1`–`h6` 全层级（含正文第一个 `h1`），修复 `h1` 与
  `h4`–`h6` 标题不进入目录的问题。
- 长文档的 TOC 细轨限高独立滚动；scroll-spy 切换时自动把当前刻度滚入视野，
  不再有滚不到的后半段节点。
- 新增 `--border-strong` 深浅两套值（深色 `#6e7a86`），未选中刻度不再被
  `--border` 的低对比度吞掉。

### 改进

- TOC 扁平列表逐级缩进（`h3` 20px 起每级 +12px），刻度宽度随级别递减。
- `h1`–`h6` 锚点补齐 `scroll-margin-top`，跳转不被 sticky 顶栏遮挡。
- 浏览器探针新增 10 项断言（238 → 248），覆盖全层级、缩进、刻度宽度、
  深色 `--border-strong`、深色导航三角、长文档细轨滚动与当前项跟随。
- 新增 `tests/fixtures/toc-all-levels/`
  复测文档与夹具；同步 F-50、ADR 0010/0012。

### 兼容性

- 服务端行为、路由、Trust/CSP、编码检测、压缩包范围、配置格式与 CLI 参数不变。
- 唯一可见行为变化是页内目录条目范围扩大；无迁移步骤，替换二进制即可。
- 浏览器基线仍为 Chromium 86+，零外部请求。

### 已知限制

- TOC 由浏览器运行时生成；禁用 JS 时没有目录。
- 正文第一个 `h1` 按约定进入目录，与正文标题重复是预期行为。
- 细轨只表达标题位置；极长标题在展开的文字大纲里换行显示。

### 验证

```text
cargo test                    88 单元 + 27 golden + 134 渲染兼容
cargo fmt --all --check       ok
cargo clippy --all-targets    ok（-D warnings）
npm --prefix web run typecheck  ok
node tests/check-css-baseline.mjs  ok（Chromium 86+，3 份样式表）
node tests/check-doc-links.mjs     327 links ok
bash tests/run-all.sh         ALL LOCAL CHECKS PASSED
  黑盒 HTTP                   274/274
  TTY Trust                    9/9
  浏览器验收                 248/248
  源码页性能                   4/4
  artifact 冒烟                7/7
```

## 2.2.2（2026-10-31）

开发工具链版本，没有用户可见变化；交付二进制与 2.2.1 功能一致，仅 `--version`
输出不同。

### 改进

- 新增 `[profile.dev] debug = 1`：本地 debug 构建只保留行号级调试信息，体积比
  Cargo 默认的 `debug = 2` 小约 18%（干净构建，`cargo build` + `cargo test --no-run`：
  867 MB → 708 MB）。panic backtrace 仍能定位到源码行；需要变量级调试时用
  `CARGO_PROFILE_DEV_DEBUG=2 cargo build`。release profile 与交付物不变。
- 新增 `scripts/git-hooks/post-merge` 与 `scripts/install-git-hooks.sh`：合并或
  `git pull` 后 `target/debug` 超过 2 GB 自动清理，保留 `target/release`；hook
  永远以 0 退出，不阻塞 git；`MDVIEW_NO_AUTO_CLEAN=1` 关闭。
- 新增 `docs/guides/build-hygiene.md`：实测体积基线、清理命令与清理时机；
  ADR 0023 记录 `debug = 1` vs `debug = 0`、incremental 与 sccache 的取舍。
- 新增 `tests/fixtures/dev-build-size/` 与 `tests/fixtures/target-auto-clean/`
  两份复测文档。

### 已知限制

- 自动清理只在安装过 hook 的 clone 生效，且只处理 `target/debug`；阈值 2 GB。
- 体积数字来自 macOS arm64 + rustc 1.96 实测，其他平台只作量级参考。

## 2.2.1（2026-10-30）

### 修复

- 收敛浏览器兼容基线到 Chromium 86（360 信创版、统信 UOS 内置浏览器等旧内核）：
  `app.css` 不再使用 `light-dark()`（12 处）与 `color-mix()`（5 处），改为静态双色板
  和 `--topbar-bg`/`--surface-translucent`/`--accent-wash`/`--hover` 半透明 token；
  `inset: 0` 展开为四边。旧内核不再把整条声明判为无效，修复品牌块、顶栏底色与
  边框、搜索键帽、目录隔线、链接色与代码块底色全部丢失的问题。
- 构建 target 改为 `chrome86`：esbuild 压缩会把 `top/right/bottom/left` 合并回
  `inset` 简写，target 固定后产物不再回退到基线外语法。

### 改进

- 新增 `tests/check-css-baseline.mjs`：拦截基线外 CSS 语法（`light-dark()`、
  `color-mix()`、现代颜色函数、`inset`、`:is`/`:where`/`:has`、`@container`、
  CSS 嵌套、`dvh` 等）并逐项比对两份深色色板，接入 `tests/run-all.sh`。
- 文档：ADR 0022（浏览器兼容基线）、F-93、`tests/fixtures/chromium-baseline/`
  复测文档与旧内核自检页 `probe.html`；README 与 AGENTS 声明 Chromium 86+ 基线。

### 已知限制

- 浏览器基线为 Chromium 86+，Chromium 78 及更早不保证。
- 旧内核复测本轮使用 Ubuntu 26.04 arm64 + Chromium 92（Rosetta 转译）；统信 UOS +
  360 信创版真机尚未复测，失效机制相同。

## 2.2.0（2026-10-28）

### 新增

- 文件编码检测与预览：BOM → UTF-8 校验 → UTF-16 启发式 → chardetng；GBK、
  Shift_JIS、UTF-16 BOM 文件解码为 Unicode 后输出 UTF-8。Markdown 页头与源码页
  显示检测编码（含 BOM/有替换后缀）；搜索正文使用同一解码。
- 非 HTML 文本的 `?download=1` 与 raw 子资源 charset 使用检测值；HTML 响应保持
  `text/html` 不带 charset。UTF-32 按二进制下载。
- 全站导航改为分层预载：初始只取根 + 三层目录，深层目录通过
  `/_nav?__mdview=nav&dir=<相对路径>` 按需展开一层；`active=<当前路径>` 脊柱让深页
  打开导航一次定位当前文件；桌面悬停约 150ms 预热下一层。不再在每个页面空闲时
  递归扫描并传输整棵树。
- 压缩包格式扩展：新增 `.tar`、`.tar.bz2`/`.tbz2`/`.tbz`、`.tar.xz`/`.txz`，以及
  `.jar`/`.war`/`.ear`/`.apk`/`.aar`/`.whl`/`.nupkg`/`.vsix`/`.xpi`/`.ipa`/`.aab`/
  `.epub`/`.cbz`/`.kmz` 等 ZIP 容器；包内 `.xhtml`/`.xht`/`.mf` 按源码页查看。
  `.tar.xz` 使用纯 Rust `XzReader`，128 MiB 解码器内存上限。

### 改进

- 手动测试夹具按 feature 收拢到 `tests/fixtures/<feature>/`，每个目录可直接作为
  `--root` 启动；编码目录补齐 README、UTF-16 Markdown 与 UTF-32 样本，黑盒测试
  从目录整体复制。
- 开发流程固化：每个 feature/fix 在 `tests/fixtures/<slug>/README.md` 新增/更新人工
  复测文档（纯修复可 README-only），PR 描述与受影响 `F-xx` 链接它；`docs/testing/`
  只放执行记录与报告。
- 压缩包夹具补齐 tar.bz2/tar.xz、高字典 xz、JAR/EPUB/CBZ 与 `.xhtml`；黑盒与浏览器
  探针覆盖新格式、包内章节源码页与 `--safe` 隐藏。
- 源码页编码标签与 Markdown 页头统一为编码名（如 `GBK`），不再重复“编码”前缀。
- 文档站重整：当前报告移入 `docs/testing/reports/`；历史报告与证据归档到
  `docs/archive/testing/`；Python 台账、旧截图、已完成的 Rust 重写计划分别归档；
  新增 ADR 索引与归档索引。

### 已知限制

- 编码检测是启发式的；短小 legacy 文件可能误判，无 BOM 的中文 UTF-16 可能识别
  失败；本轮不提供手动编码覆盖。
- 导航第 3 层目录在展开前不知道是否为空，统一显示展开箭头；单个超大目录仍一次
  列出全部条目，未做分页/虚拟滚动。
- 压缩包不支持 `.tar.zst`/RAR/RAR5/单文件 `.gz`/`.bz2`/`.xz`/`.zst` 流与
  Office/ODF 容器（`.docx` 等）；ZIP 容器只做归档浏览，不渲染 EPUB/Office 原生
  格式。嵌套包不递归解包。

### 修复

- 修复导航开关在加载状态变化时重复注册监听器、可能连续 toggle 的竞态。

## 2.1.0（2026-10-27）

静态服务器兼容、内部 URL 查询参数消歧与 Markdown 扩展名口径。

### 变更

- 内部 URL 改用查询参数消歧：搜索页、导航 JSON、内嵌资产分别为
  `/search?__mdview=search`、`/_nav?__mdview=nav`、`/_assets/<name>?__mdview=asset`。
  不带标记的同路径按普通文件处理，同名文件/目录优先。
- `.markdown` 按 Markdown 文档渲染并进入正文搜索；`.mdx` 保持源码页（MDX 标签）。
- 目录始终列目录，不自动寻找 `index.html`/`index.htm`（明确非目标）。

### 破坏性变更

- 旧的不带 `__mdview` 标记的 `/search`、`/_nav`、`/_assets/*` 不再作为内部别名；
  旧搜索书签、旧导航请求与旧缓存页面里的资产请求会失效。

### 修复

- 文件路径带尾斜杠（字面 `/` 或 `%2f`）返回 404，与 Python 静态服务器及压缩包条目一致。
- `--safe` 的帮助文本改为与行为一致：放行 `.md`/`.markdown`、图片与 HTML 源码。
- `--safe` 下搜索不再扫描被拦截的文本/压缩包文件，避免直连 404 但搜索结果泄漏正文。
- `--safe` 现在也放行 `.markdown`，与新的 Markdown 扩展名口径一致。

## 2.0.1（2026-10-21）

HTML 文件 Trust 门控、压缩包虚拟目录、目录行布局与导航容错。

### 新增

- HTML 文件按 Trust 门控：已信任根 `/x.html` 直接以 `text/html` 顶层返回原文，
  无外壳/沙箱/CSP，脚本、localStorage、同源 fetch、下载与顶层链接都正常（Python/
  静态服务器行为）；未信任根才用外壳 + 沙箱 iframe，脚本处于 opaque origin。
  `?raw=1` 始终源码，`?view=1` 在可信时是原文、未信任时是沙箱裸页。
- HTML 预览子资源按真实 MIME 返回：相对 CSS/JS/JSON 可加载，直接导航仍进源码页；
  HTML 内容命中在搜索里跳到 `?raw=1#L<n>`。
- SVG 直开加 `CSP: sandbox`，内嵌 `<script>` 不再以同源执行。
- 压缩包预览：`.zip` / `.tar.gz` / `.tgz` / `.7z` 映射为虚拟目录
  （`/a.zip/docs/x.md`），包内 Markdown、HTML、源码、图片与下载复用现有管线；
  解压到进程私有临时缓存，支持整包与条目下载。嵌套包不递归；`--safe` 下不可见。
- `--verbose` 请求日志：方法、路径、`Sec-Fetch-Dest`、状态、`Content-Type/Length` 与耗时；启动时打印内嵌资产尺寸；`?open=` 一次性令牌脱敏。
- 目录行在触屏设备上常显下载/源码动作（`@media (hover: none)`）。

### 修复

- 构建时拒绝空的 `app.js` / `app.css`，启动时对空内嵌资产输出 warning；
  避免离线自编译产物静默丢样式。
- `--max-preview` 不再误伤预览内的 CSS/JS/图片子资源；直接打开文档仍按上限下载。
- 目录行改为图标/名称/大小/时间/操作五列固定布局；HTML 的源码入口不再把大小与
  修改时间列挤左，≤720px 隐藏大小/时间。下载入口改为图标 + 悬浮提示，与源码图标一致；操作点击区 36×36、间距 8，避免误触。
- `/_nav` 遇到读不了的目录/条目时跳过并标记 `partial`，不再让 `/lost+found`
  这类权限目录导致整树 500；导航浮岛显示“部分目录无法读取，内容未显示”。

### 文档

- ADR 0015（HTML 文件预览与沙箱）、ADR 0016（压缩包虚拟路径与解压缓存）。
- `AGENT.md` 更名为标准 `AGENTS.md`，补“Issue → 分支 → PR → 合并 → tag/Release”
  协作流程。

## 2.0.0（2026-10-20）

Rust 重写。旧 Python 单文件实现已删除；历史台账已随旧文档移除，可在 Git 历史中追溯。

### 新增

- 单文件原生二进制（macOS arm64 / Linux x86_64+arm64 musl / Windows x86_64 static CRT）；
  内嵌 VS Code `markdown.css`、`highlight.css`、highlight.js 11.11.1 与岛屿前端。
- 源码构建引入 `web/`（TypeScript + esbuild + Preact）与 Node 22；运行时仍不需要
  Node。CI 的 musl 构建使用 `MDVIEW_WEB_PREBUILT` 复用 host 产物。
- Markdown 语义与代码高亮对齐 VS Code 1.142.0；页面外壳改为文档站风格；
  P0 差分 98.07%（1015/1035），25 条 accepted deviations 有记录。
- Trust 模型：目录级信任、未信任 `.md` 的一次性令牌拦截面、用户配置持久化。
- 4 档 CSP：nonce-only `script-src`、`frame/base/object 'none'`、
  `form-action 'self'`（仅搜索表单）、nosniff。
- 非 Markdown 文本统一源码查看页（文件名为标题、类型/大小/行数/时间标签、行号、
  行锚点、客户端高亮）。
- `data:image/*;…` 在链接与图片位置放行（VS Code 1.142 行为）；拒绝 `vscode:` 链接。
- 岛屿前端：TypeScript + esbuild 单入口，Preact 用于 TOC/代码工具条/图片放大/全站导航；
  `body[data-islands]` 控制 9 个岛，外壳立即水合、重岛空闲/可见时启动。
- 内容主导的全宽外壳：内容面最大 1240px、阅读行最大 1000px；页头横跨内容面
  （左右 30px），搜索页表单在页头右侧；≥1360px 为正文 + 24px TOC 细轨，
  901–1359px 与 ≤900px 都为单列；搜索改成顶栏图标 + 弹层，路径移入正文头部。
- 全站导航浮岛：默认收起、页面空闲时预取 `/_nav`，包含所有可见目录与文件；
  目录行只展开、文件行导航，当前路径展开、用户展开状态记忆；桌面浮岛不挤压正文，
  ≤900px 为抽屉 + 遮罩。目录页改为无分组的统一列表。
- 搜索覆盖 Markdown/文本正文与所有文件名，结果按文件分组；每条结果整行可点击，
  Markdown 内容行跳到渲染页对应块并高亮，文件标题与文件条目跳到文件开头；
  不再有独立的“打开文档/源码 Ln”按钮。
- 页内目录（运行时 h2/h3、细轨 + 悬停文字大纲 + 固定 + scroll-spy）、代码块语言条、
  目录统一列表、源码页“预览”回链。
- 渲染页输出 `data-sourcepos`，由 `linetarget` 岛把搜索 `#L<n>` 映射到包含该行的
  最小渲染块；块级近似，无 JS 时仍打开文档但不滚动。
- 文件大小统一按 1024 进制显示 KB/MB/GB，1 位小数去尾零；0 字节为 `0 KB`，
  1–1023 字节为 `<1 KB`。
- 主题三态改为当前页面内存状态：localStorage 写入失败仍能继续切换；每次点击在
  按钮旁短暂显示“跟随系统/浅色/深色”。
- 前端文案去技术化：搜索结果统一用“条结果”，文件标题整行可点击；目录统计用
  “个项目”，错误页、Trust 拦截面、源码大文件提示与代码块提示改为用户语言。
- 文档按用途重组为 `architecture/`、`guides/`、`reference/`、`testing/`、
  `research/`、`archive/`；新增功能矩阵 `docs/reference/features.md`、浏览器验收
  报告与 agent 自主测试指南；`tests/run-all.sh` 和文档链接检查加入本地验收。
- 大文本源码页全文分块：>256 KB 仍输出全文，按 500 行分块并用
  `content-visibility: auto` 跳过离屏绘制；1 MB 文本从约 42 s 降到约 0.08 s，
  10 MB 约 0.11 s（本机基准）。行锚点与高亮由 JS 按可见块懒加载。
- 关闭 highlight.js 自动语言探测，仅对明确 `language-*` 的代码块高亮；
  大源码的每个可见块单独高亮，单块上限 256 KB。
- 资产 URL 内容哈希（`?v=<FNV-1a>`）+ `immutable` 缓存。

### 变更（与 1.x 不兼容）

- 裸 HTML **原样透传**，安全性由 Trust + CSP 承担（旧版一律转义）。
- 不生成标题 `id`；任务列表按字面量显示；`~~x~~` 输出 `<s>` 而非 `<del>`。
- linkify / reference definition / front matter / URL 与 alt 采用 comrak 行为：
  `www.` 与裸邮箱会链接化，全角句号进 URL，front matter 被消费。
- 相对路径解码两次：文件名里字面含 `%xx` 的文件不能通过相对 Markdown 目标到达。
- 非 Markdown 文本不再直接以 `text/plain` 发送，而是源码查看页。
- 删除 Python 实现、`dist/`、`tools/minify.py` 与 Python 测试。
- 不再支持缩进式代码块之外的旧自定义解析边角（转义装饰、标题锚点等）。

### 测试

- `cargo test`：50 项单元/集成 + 134 项渲染兼容 + 27 条 golden。
- `bash tests/selftest-rust.sh`：151 项黑盒 HTTP 断言；`trust-tty.sh` 9 项；
  `browser-probe.mjs` 163 项；性能预算 4 项；artifact 冒烟 7 项。
- CI：macOS / Linux / Windows 测试矩阵、4 目标构建、`cargo audit`。

### 已知后果

见 [README 已知限制](README.md#已知限制) 与
ADR 0007。
