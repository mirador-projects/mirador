# 行级流式搜索 + JetBrains 行布局 + 搜索记录保留 — 2027-01-01

> **复核修正 1（2027-01-01，用户反馈）**：① 搜索框 Enter 改为**搜索动作**——命中不再自动选中；默认 Enter 立即重搜当前查询、不跳页；仅 ↑/↓ 明确选中后 Enter 打开；恢复记录的历史选中行仅显示，Enter 仍搜索。② 内容行三列改为**固定列宽表格布局**——桌面 片段 1fr / 文件名 220px / 行号 56px + gap 16px；移动 104/40/8；片段列跨行等宽，长文件名在列内省略、`title` 保留完整路径。**零文案变化**；同步集成测试、证据（53/53、41 张）、源码契约（74 项）与规范（1702 分支行）。详见 §1.10、§4.4。
>
> **复核修正 2（2027-01-01，用户反馈）**：① 搜索只由 **Enter / 点击搜索图标**（及失败重试）发起；输入、清空、切「名称/内容」**不发请求、不中止当前流、不清旧结果、不改记录**；下一次显式搜索才中止旧流并替换；旧结果属 `lastScope/lastQuery`，标签/草稿只决定下一次搜索；关闭未提交草稿/切标签后重开恢复上一次真实搜索。② **去掉 ↑↓ 选中与 Enter 打开**：无 `selected`/`aria-activedescendant`/记录选中/选中行/选中 CSS；Enter 永远只搜索；行只点击（或原生链接激活）打开。③ **长文件名命中可见**：名称行路径改为命中窗口（首命中前 12 字符、≤160、首命中完整可扩展、前后 `…`）+ 完整路径 `title`；点击父目录定位不变。④ **文案**：空态「输入关键词，按 Enter 或点击搜索图标，搜索文件名或目录名。/ …文件内容。」、键盘提示「Enter 搜索 · Esc 关闭」、左侧放大镜改为可点搜索按钮 `.gs-submit`（`aria-label`/`title` 搜索）。详见 §1.11、§4.5。
>
> **复核修正 3（2027-01-01，用户反馈）**：① 搜索框输入右侧新增**可见「搜索」按钮**（`.gs-submit-text`，`action primary`、桌面 40px/移动 44px；点击与 Enter、左侧图标共用 `submitSearch`；空词无请求、焦点回输入）；空态改「输入关键词，按 Enter 或点击搜索，搜索文件名或目录名。/ …文件内容。」；键盘提示不变「Enter 搜索 · Esc 关闭」。② **「名称 / 内容」= 两个独立结果页，切标签终止搜索**：流式中切标签立即 abort 并丢弃 partial（不缓存、不复活）；settled 页切走时缓存 `{query, rows/items, total, scrollTop, phase}`，切到目标页仅当缓存 `query === 当前 trim 输入` 时恢复（无请求、无选中、滚动保持），否则显示该页空态并保留当前草稿；切换永不自动搜索；两页结果互不混入；输入/清空仍零请求、不中止当前流、不清当前结果/记录；新搜索清当前页缓存；关闭重开只恢复上次真实 settled 搜索（其他页缓存不跨关闭；流式中切走关闭→重开默认名称空态）。详见 §1.12、§4.6。
>
> **复核修正 4（2027-01-01，用户反馈）**：用户确认复核 3 后反馈“点结果跳转再回来，内容页结果被清空”，要求**切标签中止搜索时保留已搜到的内容**、**点结果跳转/关闭再回来时两页结果都还在**，同时明确输入框保持共享、不做每页独立输入。改动：① 流式中切标签立即 abort，但先把已收到的行/项快照（phase `interrupted`）存入该标签页（`session.pages` + 模块级 `savedPages`）；切回同 query 恢复「已找到 N …」、无 loading、不自动续搜、scrollTop 保持；按 Enter/搜索才从 0 重搜；0 命中在途无内容可留。② 两页结果页**跨关闭/跳转/路由保留**：`closeSearch` 用 `persistForReopen` 刷新当前活跃页（含 partial）、另一页原样保留；重开用 `savedPages` 初始化 `session.pages`，恢复离开时活跃页（活跃页无页则回退到另一页；都无则默认名称空态）；切到另一页恢复其自身结果（同 query、无请求、无选中、scrollTop 保持、两页不混）。③ 新搜索/带查询重试**只替换当前页**（`delete savedPages[scope]` + `delete session.pages[scope]`），空查询重试仅清当前页；另一页页跨关闭仍在。④ 共享输入框与 query 匹配规则不变（切页仅当缓存 query === 当前 trim 输入时恢复，否则目标空态保留草稿；输入/清空零请求、不中止、不清当前结果）；整页刷新清空（仅内存）。⑤ 模块符号 `lastSnapshot`/`saveSnapshot` → `savedPages`/`restoreScope`/`persistForReopen`；源码契约 check 3 改名并新增保存/回退断言（仍 74 项）；测试、证据、规范同步。详见 §1.13、§4.7。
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
11. **用户复核修正 2（2027-01-01；复核 3 已修订其中“切标签不中止/不清结果”和空态“点击搜索图标”，见第 12 条）**：① **唯一搜索入口 + 不打断当前流**：用户指出“只有按回车或点搜索按钮才搜索；流式中改词切标签不要终止；清空也不终止”。复核 2 改为：删除 `SEARCH_DEBOUNCE_MS`/timer/`input` 监听；输入、清空、切标签只改输入/active tab（空态时更新空态文案/占位符），**不发请求、不 abort、不清结果、不改记录**；旧流继续追加；下一次 Enter/搜索按钮（或失败重试）才 abort 旧流并以当前 active scope + 当前输入从 0 搜索；关闭/Esc/遮罩/点结果/路由变化仍按会话结束中断并保存。旧结果属 `lastScope/lastQuery`，active tab/草稿只决定下一次搜索（流式中可暂时不一致）。② **去掉 ↑↓ 选中与 Enter 打开**：删除 `selected`/`explicitSelection`/`syncSelection`/`selectResultRow`/`aria-activedescendant`/记录 selected/窗口选中行/选中 CSS；行固定 `aria-selected=false`；Enter 永远只搜索（空查询无动作），Arrow 键不选行；行只点击（或原生链接激活）打开；恢复无选中。③ **长文件名命中可见**：用户反馈长路径结果看不到匹配位置（mark 在省略号外、无 title）。名称行改为命中窗口：首命中前 12 字符、≤160 字符（首命中完整可扩展）、前后 `…`、命中 `<mark>` 必在可视区；`title` 完整路径、aria/data 完整；点击仍打开父目录并定位；内容保持 24/280。④ **搜索按钮与文案**：左侧放大镜改为真实 `<button class="gs-submit">`（视觉不变、32×40 热区、hover/focus、aria/title「搜索」、点击与 Enter 共用 `submitSearch`、焦点回输入）；空态改「输入关键词，按 Enter 或点击搜索图标，搜索文件名或目录名。/ …文件内容。」；键盘提示改「Enter 搜索 · Esc 关闭」；清空（×）只清文字，不中止/不清结果，空词 Enter/点搜索无动作。
12. **用户复核修正 3（2027-01-01；复核 4 已修订其中“partial 丢弃/不复活、其他页缓存不跨关闭、重开默认名称空态”，见第 13 条）**：① **右侧可见「搜索」按钮**：用户反馈“没有搜索按钮，点搜索图标也没用”；在 `.gs-field` 的 input 之后新增 `<button class="action primary gs-submit-text" type="button" data-gs-submit-text>搜索</button>`（桌面 40px、≤600px 44px；沿用主按钮 token/焦点环；点击、Enter 与左侧 `.gs-submit` 图标共用 `submitSearch`、空词无请求、焦点回输入）；左侧放大镜按钮保留。空态改「输入关键词，按 Enter 或点击搜索，搜索文件名或目录名。/ …文件内容。」；键盘提示不变「Enter 搜索 · Esc 关闭」。② **标签页分开 + 切换终止搜索**：用户要求“两页的结果拆开、切换的时候终止搜索”。现 `switchScope`：流式中切标签立即 `abort` 并丢弃 partial（不缓存、不复活）；已 settled 的页切走时快照进 `session.pages[scope]` 并更新 `lastSnapshot`；切到目标页仅当缓存 `query === 当前输入 trim` 时恢复（无请求、无选中、scrollTop 保持），否则显示该页空态并保留当前草稿；切换永不自动搜索；名称/内容结果互不混入；新搜索清当前页缓存并替换；输入/清空仍零请求、不中止当前流、不清当前结果/记录；关闭仅在有真实当前快照时覆盖 `lastSnapshot`（切到空页关闭保留上次真实 settled 搜索；流式中切走关闭→重开默认名称空态；其他页缓存不跨关闭）。③ 其余沿用：无 ↑↓ 选中/Enter 打开/selected/aria-activedescendant、长路径 12/160、内容 24/280、固定三列、窗口化、`locate:false` 打开模式。
13. **用户复核修正 4（2027-01-01，用户确认复核 3 后反馈）**：① 用户反馈“点击跳转之后，把内容页结果清空了”；根因是关闭/跳转时只保存当前活跃标签页那一份记录（`lastSnapshot`），另一页缓存只在浮层打开期间存在，随关闭丢弃。② 用户要求“中止搜索时别清掉已搜到的内容”。现改为：**每标签页各自的内存在结果页**（`savedPages`：`{query, scope, rows|items, total, scrollTop, phase}`）；流式中切标签立即 abort 并把已收到 partial 存入该页；关闭/跳转/路由前 `persistForReopen` 刷新活跃页、保留另一页；重开恢复活跃页（活跃页无则回退另一页），切另一页恢复其自身结果；新搜索/带查询重试只替换当前页；**共享输入框不变**（不做每页独立输入；切页恢复仍要求缓存 query === 当前 trim 输入）；整页刷新清空。

## 2. 流程（索引预检）

- `node tools/graph/arch-index/preflight.mjs --feature BRW-10 --query 'streaming search ndjson stream abort progress hit done session persistence restore retry' --path src/server/search.rs --path src/server/search/scan.rs --path web/src/global-search/index.ts --path web/src/global-search/view.ts --no-ccc` → 日志 `.logs/preflight-streaming.out`；feature BRW-10 命中规范/夹具/单元/集成，impact 给出 `src/server/search.rs` 定义符号与 `web/src/global-search/index.ts` 反向依赖；落点明确且 feature/impact 已给候选，按规则 `--no-ccc`（日志记录 skipped）。
- 复核修正前再次预检：`node tools/graph/arch-index/preflight.mjs --feature BRW-10 --query 'global search input enter key selection fixed columns' --path web/src/global-search/index.ts --path web/src/styles/search.css --no-ccc` → impact 命中 `web/src/global-search/index.ts`（37 处引用）、`web/src/global-search/view.ts`、`web/src/styles/search.css` 等；落点明确，`ccc search` 按规则跳过并记录于 `.logs/workflow-usage.log`。
- 复核 2 前预检：`node tools/graph/arch-index/preflight.mjs --feature BRW-10 --query 'explicit search submit enter button remove keyboard selection abort streaming long filename match' --path web/src/global-search/index.ts --path web/src/global-search/view.ts --path web/src/styles/search.css --no-ccc` → impact 命中 `index.ts`/`view.ts`/`search.css`；已知落点，`ccc search` 跳过并记入 `.logs/workflow-usage.log`。
- 复核 3 前预检：`node tools/graph/arch-index/preflight.mjs --feature BRW-10 --query 'search submit button per-tab results abort on tab switch switchScope pages cache' --path web/src/global-search/index.ts --path web/src/global-search/view.ts --path web/src/styles/search.css --no-ccc` → impact 命中 index/view/search.css；已知落点，`ccc search` 跳过并记入 `.logs/workflow-usage.log`。
- 复核 4 前预检：`node tools/graph/arch-index/preflight.mjs --feature BRW-10 --query 'search tab switch keep partial results persist both tab pages across close reopen jump return savedPages persistForReopen restoreScope' --path web/src/global-search/index.ts --path web/src/global-search/view.ts --no-ccc` → impact 命中 index/view/search.css；已知落点，`ccc search` 跳过并记入 `.logs/workflow-usage.log`。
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
- [`web/src/global-search/view.ts`](../../../web/src/global-search/view.ts)：统一窗口化 `.gs-list.gs-flat-list` + `--gs-flat-row-h` 44/48、`SEARCH_FLAT_BUFFER=6`、`readRowHeight`/`visibleIndices`/`renderWindow`（只增删视口 ±6 行、无选中行、resize 保持 scrollTop）；`buildFlatRow`（片段 24/280、固定三列、`locate` aria/title）；`buildNameRow`（图标 + 路径命中窗口 12/160：首命中完整可扩展、前后 `…`、`title`/aria/data 完整路径、点击定位）；窗口内 `<mark>` 高亮沿用；**双搜索按钮**：左侧 `.gs-submit`（图标 32×40，aria/title「搜索」）+ 右侧 `.gs-submit-text`（`action primary`、可见文字「搜索」、40/44px、input 之后）；空态改「输入关键词，按 Enter 或点击搜索，搜索文件名或目录名。/ …文件内容。」、键盘提示「Enter 搜索 · Esc 关闭」；无选中/无 `aria-activedescendant`/旧 TOC 无关。
- [`web/src/global-search/index.ts`](../../../web/src/global-search/index.ts)：**显式提交 + 独立标签页 + 两页结果保留**：删除 `SEARCH_DEBOUNCE_MS`/timer/`input` 监听/`onInput`；`submitSearch` 由 Enter、`.gs-submit`、`.gs-submit-text` 共用；**`switchScope`**：无论流式还是 settled 都先 `snapshotResults`（已收到的行/项，含 streaming partial，phase `interrupted`）存入 `session.pages[previous]` 与 `savedPages[previous]`，再 `cancelRequest`（abort、丢弃 DOM view 但保留缓存）；然后切目标页：仅当 `cached.query === 当前 trim 输入` 时 `restoreSearch`（无请求/无选中/scrollTop 保持；partial 显示「已找到 N …」无 loading），否则 `renderEmpty` 保留草稿；切换不调用 `startRequest`。**关闭/重开**：`closeSearch` → `persistForReopen` 快照活跃页写入 `session.pages`/`savedPages`（settled 0 命中/失败/partial 也保存），另一页保留；`restoreScope` = 活跃页存在则活跃 scope，否则另一页存在则另一 scope，否则 null；`openSearch` 以 `{ ...savedPages }` 初始化 `session.pages`，恢复 `restoreScope` 页（输入框填该页 query），无页则默认名称空态。**新搜索/带查询重试**：`startRequest` 先 `cancelRequest`、`delete savedPages[session.scope]`、`delete session.pages[session.scope]`（只替换当前页），再 `renderStreaming`；空查询重试清当前页回空态。`submitSearch`/双按钮共用 `submitSearch`；无 `lastSnapshot`/`saveSnapshot`；无键盘选行/无 `selected`。
- [`web/src/styles/search.css`](../../../web/src/styles/search.css)：窗口化（`.gs-list` 相对定位/`flex:0 0 auto`/`overflow-anchor:none`、`.gs-flat-list` 变量 44/48、220/104、56/40、16/8；`.gs-flat-row` 三列网格/1px 分隔/片段正文字体；`.gs-meta display:contents`；文件名/行号右对齐/省略/tabular；`.gs-name-row` ellipsis；移动 48px）；`.gs-submit` 32×40（negative margin 保持图标位置、hover/focus）、`.gs-field .gs-submit-text` 40px/移动 44px（padding 18/16，沿用 action primary）；删除行选中态规则；无新增字体/配色。

**测试/契约/压测**
- 单元：`tests/unit/browse/{search.rs,_search_streaming.rs,_search_dir_hits.rs,_search_scopes.rs,_search_limits.rs,common.rs}`、`tests/unit/security/{sec_05*,sec_08*}` 沿用；`tests/unit/ui/shell/ui_03_scroll.rs` 的旧搜索 token 黑名单在按钮 class 改名 `gs-submit` 后恢复通过（unit_ui 80/0）。
- 集成：`tests/integration/browse/_search-10-ui.mjs`（664 行/59 断言；基础 UI、双搜索按钮、空态新文案、无选行、长路径窗口、点击定位、390/320）、`_search-10-stream-ui.mjs`（1115 行/78 断言；窗口化/恢复、中断/失败/重试、`locate:false` 打开模式、2,400 行规模、固定三列、移动端）、`_search-10-stream-lifecycle.mjs`（421 行/39 断言；从 stream-ui 拆出 `explicitSubmitLifecycle`：显式提交、双按钮、输入/清空不中止、切标签 abort/缓存、两页分离、关闭重开）、`_search-11-ui.mjs`（410 行/40 断言；55 目录、Enter 重搜、长目录路径、390）、`_search-12-ui.mjs`（415 行/46 断言；标签页独立结果/切换中止缓存/键盘 ←→、恢复无名选中、390/320）、`_search-probe.mjs`（529 行；无选中窗口/双按钮/切页 helpers）；HTTP、`_search-ndjson.mjs`、`search.mjs` 未改；`_search-10-pages.mjs` 保持删除。当前 BRW-10/11/12 断言 **296/68/69 = 433**（两次干净复跑一致）。
- 压测：[`tests/perf-search.mjs`](../../../tests/perf-search.mjs) 沿用；本批重跑日志 `final/perf-search.log`（见 §4.1/§4.2）。
- 跨层契约：[`tests/check-source-contracts.mjs`](../../../tests/check-source-contracts.mjs) BRW-10 现 7 项（分组 `explicit submit`）：服务端无限制/NDJSON/行 item/分块、分页游标预算 all 移除、增量读取/旧文案移除、固定三列 220/56/16 与 104/40/8 + `.gs-meta display:contents`、两范围窗口化（12/160、`appendNamePath`、完整 title、无选中行），新两项 `client searches only on explicit Enter/search-button submit; typing never searches; tab switches abort and keep per-tab results`、`Enter always submits a search; there is no keyboard row selection or Enter-opens-row path`（含 `pages:`/`delete session.pages`/switchScope 缓存/abort 片段/双按钮）；共 **74 项**。
- 证据：[`docs/testing/evidence/2027-01-01/search-line-streaming/final/build.mjs`](../evidence/2027-01-01/search-line-streaming/final/build.mjs) 重写为 **85 项检查 / 74 张截图**（桌面 69 + 移动 5），覆盖右侧可见「搜索」按钮、空词无请求、流式中切标签保留已收 partial、两页结果隔离/跨关闭/跳转/路由保留、输入/清空不中止、长路径窗口、固定三列、失败重试、打开模式等；见 §5。

**规范/文档/证据**
- 规范：[`BRW-10`](../../features/browse/search/BRW-10.md)/[`BRW-11`](../../features/browse/search/BRW-11.md)/[`BRW-12`](../../features/browse/search/BRW-12.md) 重写显式搜索/独立标签页/切换中止/双搜索按钮/长路径窗口/记录语义/文案；`BRW-04`、`SRC-03`（超限 Markdown 进轻量源码页）、`docs/architecture.md` 同步；[`docs/features/README.md`](../../features/README.md) 重建（**1703 分支行** / 96 功能 / 96 场景）。
- 夹具/说明：`tests/fixtures/browse/search/{BRW-10,BRW-11,BRW-12}/README.md`、[`tests/README.md`](../../../tests/README.md)。
- 证据：[`evidence/2027-01-01/search-line-streaming/`](../evidence/2027-01-01/search-line-streaming/)（原型 9 张 + 实现后 74 张 / 85 项检查、复核 3 文案对照、压测日志、全量摘要）。

## 4. 验证

### 4.1 定向（真实 release 二进制 / 真实 Chrome）

- `cargo test --test unit_browse --locked` → **98 passed / 0 failed**；`unit_security` **32 passed / 0 failed**；`unit_ui` **80 passed / 0 failed**；`cargo fmt`/`cargo clippy --all-targets --locked -- -D warnings` 通过。
- `node tests/run-feature.mjs BRW-10 BRW-11 BRW-12 --jobs 1` → BRW-10 **312/0**、BRW-11 **68/0**、BRW-12 **73/0**（**453** assertions，**180.5–181.2s**，三次干净复跑一致；04:29:56 二进制）。覆盖：流式中切标签 abort 并缓存已收 partial、切回恢复「已找到 N…」无 loading 不自动续搜、Enter 从 0 重搜、0 命中在途不缓存；两页结果页跨点击跳转/关闭/路由保留（重开恢复离开时活跃页、切另一页恢复自身结果、无请求/无选中/scrollTop 保持/两页不混）；新搜索/带查询重试只替换当前页、另一页跨关闭保留；空查询重试只清当前页；空页关闭回退另一页；整页刷新清空且不写存储；失败页/0 命中页重开恢复；双搜索按钮/空态文案/共享输入框；无键盘选行/Enter 只搜索；长路径 12/160、固定三列、窗口化、2,400 行、失败/重试、0 命中、`locate:false`/`--max-preview=0`、点击定位、移动端回归保持。
- `node tests/check-source-contracts.mjs` → **74 checks OK**（check 3 新名见 §4.7）；`check-feature-map` → **1703 分支行** / 96 功能 / 96 场景；`check-css-baseline` 18 / 596；`check-code-standards` 生产 **204** / 测试 **306** / 生产函数 **2527**，超限 0；`check-doc-links` 最终 **3269**。
- `MIRADOR_PERF_NO_BUILD=1 node tests/perf-search.mjs` → 通过；`summary: small content hits=268 (huge>2MiB=true lateAfter2MiB=true multilineLines=260) scanned=1006 events=271 firstHit=4ms total=54ms tookMs=48; small name hits=3 firstHit=2ms total=2ms; dirs=2 contentDirs=0; many content hits=5200 scanned=5200 events=5211 firstHit=3ms total=164ms tookMs=162 progressMs=[23,40,55,71,85,95,116,128,142,157]; many name hits=5200 firstHit=5ms total=33ms; abort hits=5 abortAfter=3ms healthHits=268; longQueryEvents=3; rss=191.6MB nodeRss=99MB`（日志 `final/perf-search.log`）。
- 证据 `node docs/testing/evidence/2027-01-01/search-line-streaming/final/build.mjs` → **85/85 checks passed；74 张截图**（桌面 69×1440×900 + 移动 5×390×844：`24-name-long-path-mobile.png`、`25-name-long-query-mobile.png`、`48-fixed-columns-mobile.png`、`49-mobile-streaming.png`、`52-mobile-search-buttons.png`；04:29:56 二进制、generatedAt 04:49:56；真实 release + 真实 Chrome + 临时根；稳定性复跑两次 85/85）。关键实测：**流式中切标签**——内容 paused 5 → 切名称 abort 且 5 行 partial 存入内容页；草稿不匹配切回空态；改回 query 切回恢复「已找到 5 条匹配」/5 行/220px/无 loading/无选中/无请求；40 条 partial 滚动 500 恢复 5..29；名称 20 项 partial 恢复 19 行；恢复后 Enter 从 0 重搜（名称 0→304）；0 命中在途不缓存。**两页跨关闭/跳转**——内容 `big` 2 行 + 名称 `big` 1 行 → 点名称行跳 `/large/` → 重开恢复名称 1 行 → 切内容恢复 2 flat 行、无请求、无混入；内容 partial(5)+名称 `result` 304 关闭重开恢复名称 304 → 切内容恢复 partial、无 loading；草稿+空页关闭恢复活跃页；新搜索只替换当前页、名称页跨关闭保留；空查询重试只清当前页；空页关闭 fallback 另一页；整页刷新无页默认名称空态；整块失败页重开恢复。**回归**——双按钮几何/点击/空词、无选中、3000 行窗口 18/24/25/19、名称 304 19/25/19、长路径 12/160 与 181、固定三列 220/56/16 与 104/40/8、部分失败/重试、`locate:false`/轻量页、点击中断、移动 48px 无溢出。首跑 82/84 → 84/85 → 85/85，均为断言口径（partial+settled 场景草稿期望、空查询重试 focus 非约定、失败页测试需先切内容），无真实缺陷。
- 额外真实 Chrome 复核（lead，04:29:56 构建，仓库根）：`review4-probe` **10/10**——内容页 `mirador` settled（找到 15448 条匹配）→ 名称页 settled → 点名称结果跳转 `/target/debug/` → 重开恢复名称页（输入 mirador、请求仍 2）→ 切内容恢复自身结果（19 行窗口、找到 15448 条匹配、无 loading、无选中、请求仍 2、无混入）→ 切回名称仍恢复；点内容行打开文件 → 历史返回根 → 重开恢复内容页（无请求）→ 切名称仍在；整页刷新后内容 `mirador` 流式中（已找到 1622 条、loading）→ 切名称 abort、名称空态 → 切回内容恢复 partial（已找到 N、行保持、无 loading、无选中、无新请求）→ 等 500ms 不续搜 → Enter 第 2 个请求从 0 重搜。复核 3 的 `button-tabs-smoke` 12/12、`tab-abort-probe` 3/3 记录见 §4.6（旧“丢弃 partial”口径）。

### 4.2 压测（真实数据）

**A. 仓库根（约 7.6 万文件，含本批证据/测试资产；release 二进制）**

| 场景 | 首条命中 | 总耗时 | 结果 / 扫描 | 备注 |
|---|---|---|---|---|
| 名称 `zzzznotfound`（0 命中） | — | 532ms | scanned 76,076 | 全树只读元数据（76k 文件） |
| 名称 `search` | — | 218ms | 625 命中 | 全树排名后连续发 |
| 内容 `zzzznotfound`（0 命中） | — | 9,334ms | scanned 76,076 | 读完全部文本候选（含 >2MiB 文件；无自动停） |
| 内容 `mirador` | 28ms | 5,297ms | **14,727 行命中** / 76,076 | 行级流（同一文件多行）；152 progress |
| 客户端 300ms 断开（内容 `zzzznotfound`） | — | 2 行后停止 | — | 后续名称查询 251ms；服务端继续健康 |

- 本批**后端未改**，仓库根上表沿用同一搜索后端的实测；本机名称约 0.2–0.5s、内容全量 5–9s、首条 28ms；宽泛 `mirador` 结束后服务端 RSS 约 352MB；未做 trigram 索引（用户暂缓）。
- `perf-search`（临时根，本批 03:47 二进制重跑）：small 1,006 文件/268 行命中（含 >2MiB 文件、2MiB 后行、260 行多行文件全量）首条 4ms / 总 50ms；many 5,200 文件/5,200 行命中（+10 progress + done，events 5,211）首条 3ms / 总 159ms / tookMs 157 / progress 23–151ms；客户端读 5 行后 abort：3ms 停下、无 done、之后 small 仍完整；长查询（>100 字符）events=3 正常；RSS 191.4MB（nodeRss 100MB）。日志见 `final/perf-search.log`。

**B. 浏览器（真实 Chrome；证据实测）**

- 双搜索按钮：左图标 `.gs-submit`（32×40、aria/title 搜索）+ 右文字 `.gs-submit-text`（`action primary`、40/44px、可见文字「搜索」、位于输入后）；空词点任一/Enter 均无请求并焦点回输入；点击提交、焦点回输入；390/320 双按钮在 field 内无溢出。
- 标签页独立 + 切标签终止并保留已收结果：流式中切标签立即 abort，并先把已收到的 partial 存入该页；切回同 query 恢复「已找到 N…」、无 loading、不自动续搜、无新请求/无选中/scrollTop 保持，按 Enter 才从 0 重搜；0 命中在途不缓存；目标页有同 query 缓存则恢复（无请求/无选中/scrollTop 保持），否则空态保留草稿；名称/内容结果互不混入；新搜索/带查询重试只替换当前页；两页结果页跨关闭/跳转/路由保留（重开恢复离开时活跃页，活跃页无旧缓存页则回退另一页；都无默认名称空态）；共享输入框不变。
- 输入/清空仍零请求、不中止当前流、不清当前结果；空词 Enter/搜索无动作；输入变化后切页，缓存 query 不匹配则不显示旧结果。
- 无键盘选行：60 行完成后 ArrowDown/Up 无选中/无 aria/无请求；3000 行底部同样不选行/不滚动；Enter 永远只搜索（新请求从 0，不导航）。
- 长路径窗口：桌面 249 字符名 → 162 字符窗口（`…`+12+命中高亮+其余+`…`），mark 119×18 完整在 658px path；170 字符查询 → 181 字符窗口、首命中完整；title/aria/data 完整、点击定位；390 移动 mark 在 338px path 内、无溢出。
- 3000 行单文件流式（无默认选中）：1200 行 18 行、滚到 26400 时 24 行、2200 行仍 24 行、完成 25 行、滚到底 19 行；`listHeight` 52,800→96,800→132,000；JS 堆 1.36→3.63MB。名称 304 结果：顶/中/底 19/25/19 行；2,400 行宽泛约 18 行；追加不顶（scrollTop 260、24 行 id/位置不变、loading 784–820 固定）。
- 记录恢复：内容中断 35 行 scrollTop 300 → 恢复窗口 0..25（25→26 行，loading 行隐藏）、无新请求、无选中；内容完成 60 行 scrollTop 500 → 恢复窗口 5..29（25 行）、无选中；名称完成/中断、点击跳转、Esc/关闭/遮罩/路由恢复均无新请求；摘要「已找到 N 条…」→「找到 N 条…」规则不变。

### 4.3 全量验收

- `MIRADOR_FEATURE_JOBS=3 bash tests/run-all.sh` → **`ALL LOCAL CHECKS PASSED`**；总时长 **284s**（功能集成 **228.3s**）；Rust **670 passed / 0 failed / 1 ignored**（16 条 test result 合计）；**96 features / 10,987 assertions**；源码契约 **74**；分支行 **1703**；集成场景 **96**；文档链接最终 **3269**（全量运行时刻 3269）；代码规模 生产 **204** / 测试 **306** / 生产函数 **2527**，超限 0；CSS 18 样式表 / 596 覆盖（预算 596）；JS 基线通过；`baseline-probe --profile=111` PASS；源码性能通过；产物冒烟 **PASS=7 FAIL=0**；依赖审计通过。
- 全量日志 `.logs/run-all-explicit-r4.log`（本地，未入库）；归档摘录 `evidence/2027-01-01/search-line-streaming/final/run-all-summary.txt`，压测 `final/perf-search.log`。证据 `final/` 使用与全量相同的 04:29:56 二进制（全量 release 构建未改变二进制 mtime，仍 04:29）；证据 generatedAt 04:49:56、85/85、74 张（桌面 69+移动 5）。
- 定向复跑：`BRW-10/11/12` 453/0（180.5–181.2s，三次干净复跑一致）；证据 `final/build.mjs` 85/85（复跑两次）；`perf-search` 通过（小根首条 4ms/总 54ms；5,200 行首条 3ms/总 164ms；中断 3ms；RSS 191.6MB）；均在 04:29:56 二进制上复现，与全量一致，无遗留失败。
- 本轮全量首跑即通过，无失败/重跑记录（复核 4 全量前定向三次复跑一致；复核 2 的首轮 `unit_ui` 旧 token 失败及 `gs-submit` 改名修复见 §4.5 历史说明）。

### 4.4 用户复核修正 1（Enter 与固定三列，历史记录）

> 以下为复核 1 当时的验收记录（后被复核 2 的显式提交/无键盘选行模型取代）；保留用于追溯。复核 2 见 §4.5。

- 真实 Chrome 定向（lead，02:15:51 二进制，临时根 7 条命中混合长/短/中文文件名与 1/250/1000 行号）：**22/22 通过**——防抖等待中 Enter 立即发起 1 次请求且不跳页；结果无默认选中/无 aria；再次 Enter 重新请求；ArrowDown 选中 gs-opt-1 后 Enter 跳转 `#L1C1-6`；重开恢复高亮行后 Enter 仍搜索；ArrowUp 从无选中选末行；空查询 Enter 无动作；名称范围 Enter 搜索不跳转、ArrowDown+Enter 打开；桌面列宽 220/56 + gap 16、片段 376 恒定、长名省略/title 完整；移动 390 列宽 104/40 + gap 8、片段 208 恒定、行高 48、无横向溢出。
- 证据（02:15:51 二进制）：**53/53、41 张**；集成 BRW-10 248/0、BRW-11 56/0、BRW-12 49/0（353，160.6s）；全量 **276s**（功能集成 219.0s）。

### 4.5 用户复核修正 2（显式搜索 + 无键盘选行 + 长文件名命中，历史记录）

> 复核 3 已修订标签切换规则（切标签终止搜索并分页缓存）与空态/按钮（右侧新增可见「搜索」按钮、空态改「按 Enter 或点击搜索」），并保留其余行为；本节保留复核 2 当时的记录，最新见 §4.6。

- 真实 Chrome 定向（lead）：临时根 **13/13**（输入/清空/切标签零请求、不中止/不清旧结果；搜索按钮 32×40、aria/title、点击焦点回输入；Enter 只搜索不跳页；ArrowDown/Up 不选行/无 aria；长路径 12/160、命中 mark 可视、title 完整、点击父目录定位，桌面+390；记录恢复无选中；清空不中止）；仓库根 76k 文件 **4/4**（内容 `mirador` 流式中改词+切「名称」：旧流继续增长、无 abort/新请求，下一次点搜索按钮才 abort 并搜活动名称范围）。
- 证据（03:24:42 二进制，同源重跑）：**60/60、49 张**；新增/重写显式提交、搜索按钮、无键盘选行、长路径窗口（12/160、>160 查询、mark 可视、title、定位）、固定列宽、恢复无选中、失败重试、打开模式等；首跑 56/60 的 4 个失败均为脚本/夹具口径问题（app.js 转义、token 长度、恢复窗口、CDP Enter 缺 `text` 导致 mouseMoved 5s），修正后 60/60，未发现真实缺陷。
- 集成：BRW-10 283/0、BRW-11 68/0、BRW-12 58/0（409，164.8–165.9s），两次干净复跑一致；旧自动搜索/防抖/↑↓ 选中/Enter 打开/记录 selected 断言全部更新，新增搜索按钮、输入/清空/切标签零请求且不中止、下一次搜索才 abort、长路径窗口与定位、无选中窗口/恢复，以及 320/390 移动端断言。
- 全量：见 §4.3（**274s**，功能集成 223.5s）；首轮因新按钮 class 命中旧 token 黑名单失败一次，改名 `gs-submit` 后全绿。

### 4.6 用户复核修正 3（右侧「搜索」按钮 + 标签页独立/切换中止，历史记录）

> 复核 4 已修订标签切换/记录边界（流式中切标签保留已收 partial；两页结果页跨关闭/跳转/路由保留；新搜索只替换当前页；输入框保持共享）；其余行为（双按钮、空态文案、固定三列、无键盘选行、长路径窗口等）保持。本节保留复核 3 当时的记录，最新见 §4.7。

- 真实 Chrome 定向（lead，03:47 构建）：`button-tabs-smoke` **12/12**（右侧可见「搜索」按钮 `.gs-submit-text`：`action primary`/type=button/文字「搜索」/输入后/40px/移动 44px/空词无请求/点击焦点回输入；左侧图标保留；空态新文案；切内容不搜且不显示名称结果；内容搜索后切回名称恢复自身 3 行、再切内容恢复自身行；清空不中止不清结果；长路径 mark 可见/title/点击定位；390 双按钮无溢出）；`tab-abort-probe` **3/3**（仓库根内容 `mirador` 流式中切「名称」：abort+1、旧行清空、请求仍 1；切回内容空态不复活 partial；Enter 重新搜索 req2）。
- 证据（03:47:08 二进制，同源重跑）：**70/70、61 张**（桌面 56 + 移动 5：`24-name-long-path-mobile.png`、`25-name-long-query-mobile.png`、`48-fixed-columns-mobile.png`、`49-mobile-streaming.png`、`52-mobile-search-buttons.png`）。关键：双按钮几何/点击/空词；流式中切标签 abort、partial 丢弃不复活；settled 两页各自缓存/同 query 恢复/不匹配空态/内容与名称结果不混；草稿改词/清空；新搜索清当前页缓存；关闭重开最后真实 settled、其他页缓存不跨关闭；长路径 12/160、固定三列、窗口化、失败/重试、打开模式等回归。首跑 64/70 → 68/70 → 70/70，失败均为断言口径（按钮亚像素、恢复后 `data-state=results/no-results`、3 字符查询 href `C1-3`/`C301-303`、`beforeInput` 顶层字段），无真实缺陷。
- 集成：BRW-10 **296/0**、BRW-11 **68/0**、BRW-12 **69/0**（**433** 条断言，171.3–171.4s，两次干净复跑一致）。新增 `_search-10-stream-lifecycle.mjs`（421 行/39 断言，从 stream-ui 拆出显式提交生命周期，保持测试文件 ≤1500）；更新 10-ui/10-stream-ui/11-ui/12-ui/probe；旧“切标签不中止/旧结果保留”断言全部改写；覆盖双按钮、切换中止、两页缓存/恢复、query 不匹配、输入/清空不中止、新搜索清缓存、关闭重开；HTTP/窗口/长路径/固定列/失败重试/打开模式保持。
- 全量：见 §4.3（**277s**，功能集成 223.1s）；本轮全量首跑即全绿；无实现缺陷。

### 4.7 用户复核修正 4（切标签保留已收结果 + 两页结果跨关闭/跳转保留）

- 真实 Chrome 定向（lead）：`review4-probe` **10/10**（详见 §4.1 末条）；`button-tabs-smoke` 与 `tab-abort-probe` 属复核 3 口径，见 §4.6。
- 集成：BRW-10 **312/0**、BRW-11 **68/0**、BRW-12 **73/0**（**453** 断言，180.5–181.2s，三次干净复跑一致）；新增/改写覆盖：流式中切标签保留已收 partial、两页结果页跨关闭/跳转/路由保留、新搜索只替换当前页、空查询重试只清当前页、空页关闭回退另一页、整页刷新清空；旧“partial 丢弃/不复活/其他页缓存不跨关闭/重开默认名称空态”断言全部改写。
- 测试文件：`_search-10-stream-lifecycle.mjs` 530 行/49、`_search-10-stream-ui.mjs` 1152 行/84、`_search-10-ui.mjs` 665 行/59（仅注释）、`_search-11-ui.mjs` 410/40（未变）、`_search-12-ui.mjs` 460 行/50、`_search-probe.mjs` 529（未变）；HTTP 未变（10-http 629、11-http 143、12-http 117、ndjson 265）；测试文件总数 **306**（最大 1152 ≤1500）。
- 证据（04:29:56 二进制）：**85/85、74 张**（桌面 69 + 移动 5）；`build.mjs` 2811 行；`generatedAt` 04:49:56；稳定性复跑两次 85/85；旧 61 张全部删除并重拍（新增 42/43/44 新语义、60/61 改名、62–74）。首跑 82/84 → 84/85 → 85/85，均为断言口径（partial+settled 场景草稿期望、空查询重试 focus 非约定、失败页测试需先切内容），无实现缺陷。
- 契约：**74 checks OK**；check 3 新名 `client searches only on explicit Enter/search-button submit; typing never searches; tab switches abort and keep received pages; both tabs survive close/reopen`；新增 `savedPages`/`restoreScope`/`persistForReopen`/`pages: { ...savedPages }`/`delete savedPages[session.scope]` 与 `lastSnapshot`/`saveSnapshot` 移除断言。
- 全量：见 §4.3（**284s**，功能集成 228.3s）；`perf-search` 通过（小根首条 4ms/总 54ms；5,200 行首条 3ms/总 164ms；中断 3ms；RSS 191.6MB）。
- 边界：证据覆盖=名称行跳转、内容行跳转（partial 页恢复）、Esc、整页刷新；关闭按钮(X)/遮罩/浏览器前进后退未在证据单独组合（与 Esc/行点击共用 `closeSearch`→`persistForReopen`，集成 lifecycle 已分别覆盖 Esc/关闭按钮/遮罩/路由变化）；部分失败页（4 行+底部失败行）跨关闭恢复未单独断言（整块失败页与 0 命中 settled 页已断言，快照按 phase=failed 同路径）；0 命中在途关闭重开未单独再测；关闭时活跃 tab 若在 `savedPages` 有旧页则恢复该旧页，仅当活跃 tab 无页才回退另一页。

## 5. 证据与原型

- 原型（已批准，归档）：[`evidence/2027-01-01/search-line-streaming/prototype/`](../evidence/2027-01-01/search-line-streaming/prototype/)——9 张（流式中 8 条/追加 43 条/完成 128 条/宽泛 1200→4800 窗口化/名称不变/恢复/部分失败/移动端/名称范围）；原型为真实服务数据拆平 + 注入 DOM/虚拟列表（未改生产代码），代表确认前方向（默认首行选中、40px 行高、未固定列宽）。复核 1/2/3/4 均按用户反馈直接落地，实现后用真实浏览器重拍截图；原型 9 张保留。
- 文案清单：[`copy-checklist.md`](../evidence/2027-01-01/search-line-streaming/copy-checklist.md)（复核 1：无文案变化；复核 2：9 项对照；**复核 3**：空态名称/内容改「输入关键词，按 Enter 或点击搜索，搜索文件名或目录名。/ …文件内容。」、新增可见「搜索」按钮（文字取自既有标题「搜索」）、左侧图标按钮 aria/title「搜索」保留、键盘提示仍「Enter 搜索 · Esc 关闭」；摘要/计数、无结果、失败/重试、打开模式、`locate:false` aria/title 等不变；**复核 4**：无文案变化，仅行为规则更新（切标签保留已收结果、两页跨关闭/跳转保留、共享输入框））。
- 实现后证据：[`final/`](../evidence/2027-01-01/search-line-streaming/final/)——`build.mjs`（2356 行；真实 release + 真实 Chrome + 临时根；**85 项检查、74 张截图**）、`flow-probe.js`（仅控制真实 NDJSON 字节交付/截断）、`stream-check.json`（**85/85**）、74 张截图（桌面 69×1440×900 + 移动 5×390×844：`24-name-long-path-mobile.png`、`25-name-long-query-mobile.png`、`48-fixed-columns-mobile.png`、`49-mobile-streaming.png`、`52-mobile-search-buttons.png`）、`run-all-summary.txt`、`perf-search.log`；证据索引：[`README.md`](../evidence/2027-01-01/search-line-streaming/README.md)。复核 3 的 61 张已删除并按复核 4 新清单重生成（新增 42/43/44 新语义、60/61 改名、62–74）；原型 9 张保留。
- 复现：`node docs/testing/evidence/2027-01-01/search-line-streaming/final/build.mjs`；`MIRADOR_PERF_NO_BUILD=1 node tests/perf-search.mjs`。
- 证据脚本复核 4 首跑 82/84 → 84/85 → 85/85，失败均为断言口径（见 §4.7）；无真实实现缺陷。
## 6. 已知边界

- **搜索入口**：Enter、点击右侧可见「搜索」按钮 `.gs-submit-text`、点击左侧图标 `.gs-submit` 或失败时「重试」才发起搜索；输入、清空零请求、不中止当前流、不清当前结果/记录（空词 Enter/点按钮无动作）。**切标签例外**：切换「名称/内容」会立即中止当前搜索（流式中已收到的 partial 保留为该页缓存，0 命中在途无内容可留）；不自动发起新搜索。
- **标签页独立结果页**：每页缓存 `{query, scope, rows/items, total, scrollTop, phase}` 存入 `session.pages` 与模块级 `savedPages`；切到目标页仅当缓存 `query === 当前 trim 输入` 时恢复（无请求/无选中/scrollTop 保持；partial 显示「已找到 N …」无 loading、不自动续搜），否则显示目标页空态并保留当前草稿；名称/内容结果互不混入；输入变化后缓存不匹配则不显示；流式中切标签先缓存已收 partial 再 abort；新搜索/带查询重试只替换当前页（`delete savedPages[scope]` + `delete session.pages[scope]`），空查询重试只清当前页；关闭/跳转/路由前 `persistForReopen` 刷新活跃页、另一页保留；重开恢复离开时活跃页（活跃页无页则回退另一页有页的 scope；都无则默认名称空态）；共享输入框（不做每页独立输入）；整页刷新清空。
- **无键盘选行**：无 ↑↓ 选中、Enter 打开、`selected`、`aria-activedescendant`、记录 selected、选中行/选中 CSS；行固定 `aria-selected=false`；Arrow 键不改选中不发请求；行只点击（或 Tab 聚焦后原生链接激活）打开；恢复/缓存恢复无选中；Enter 在输入框永远只搜索（空词无动作）。
- **长路径窗口**：名称行按首命中前 12 字符、≤160 字符（首命中完整可扩展；>160 查询窗口随之扩展）显示，前后 `…`；命中 `<mark>` 在可视区（桌面/390）；完整路径保留在 `title`/aria/`data-gs-path`；点击仍打开父目录并定位/高亮行；内容保持 24/280。CSS 单行 ellipsis 仍可能裁剪窗口尾部或极长命中尾部；`title` 提供完整路径。
- **搜索按钮/文案**：左图标 `.gs-submit` 32×40（aria/title 搜索）；右文字 `.gs-submit-text` 为 `action primary` 主按钮（桌面 40px、移动 44px，padding 18/16），位于输入之后、可见文字「搜索」、无单独 aria-label/title；两按钮 mousedown 不抢焦点、点击与 Enter 共用 submitSearch、空词无请求、焦点回输入；390/320 均在 field 内无溢出。空态/键盘提示文案见 §5；无 ↑↓ 提示。
- **窗口化与恢复**：固定行高 44/48；只渲染视口 ±6 行（无选中行）；高度 total×行高；`overflow-anchor:none`；resize 保持 scrollTop；恢复先设高度/scrollTop 再渲染；中断记录恢复 loading 隐藏使视图高约 +1 行、贴底 scrollTop 被夹；记录无 selected；`data-state` 恢复非空/缓存非空为 `results`（无内部 restored 状态），0 命中为 `no-results`、整块失败为 `failure`。
- **记录范围**：两标签页各自的内存结果页（`savedPages`，仅内存）跨关闭/跳转/路由保留；不跨整页刷新；不写 localStorage/sessionStorage；跨根重开 href 仍为原根绝对 URL、新查询用当前根前缀；共享输入框只在恢复页时填该页 query；无 `lastSnapshot`/`saveSnapshot`。
- **无搜索侧限制的代价**：内容搜索读取全部文本候选（含 >2MiB 文件；仓库根约 7.6 万文件约 5–9s；0 命中也要约 9.3s）；名称全树只读元数据（约 0.2–0.5s）；无自动停/无预算/无隐藏上限；中断 = 新搜索/重试、关闭/Esc/遮罩、点结果、路由变化、切标签、断开连接（扫描在下一次 walk/发送处停；通道 16 有界；`perf-search` 中断 3ms）。
- **大结果量**：DOM 恒定（视口 ±6 行）；全部已收数据保留在 JS 数组（无隐藏上限）→ 极端宽泛查询内存与结果量成正比（3000 行证据 JS 堆约 3.6MB；仓库根 `mirador` 14,727 行；服务端宽泛查询 RSS 数百 MB 高水位）；可随时中断/关闭。
- **行显示窗口 / walk 顺序**：完整行文本进入数据/源码；内容单行显示取首命中前 24 字符起最多约 280 字符；名称路径取首命中前 12 字符起最多约 160 字符；命中高亮为窗口内全部命中；极长行打开源码页可定位 `#L…C…`；walk 按每层文件名字典序、文件内行号升序、同文件连续（未来并行可能打散，行带文件名+行号仍可辨）。
- **打开模式（超 `--max-preview`）**：内容行 `locate:false` → 普通文件页（Markdown/文本/源码进入轻量源码页顶部、不渲染 `.markdown-body`；HTML/XHTML 按原字节文档打开）不定位；轻量源码页保持现状（无行锚点/无范围高亮/无软换行）；`--max-preview=0` 仍精确定位；小文件仍 `#L<n>C<a>-<b>` + 240 字符蓝带/命中黄底/21px 行盒。
- **编码/名称/未覆盖**：首窗 64KiB 检测一次；>64KiB 且首窗纯 ASCII、后段 GBK 按检测结果（UTF-8）解码；UTF-32 仅显式 BOM 跳过；二进制/嗅探/归档/媒体/PDF 不读内容；名称视觉/图标/`data-gs-path`/aria/父目录定位不变（长路径改窗口 + title），`mirador:dir-return` 消费后清空属正常。本机 macOS + 本地全量；未在 Windows/Linux 实机跑浏览器集成（CI 覆盖）；`error` 事件（扫描任务 JoinError）未做故障注入；慢客户端/暂停背压未在本批重复测量；未覆盖屏幕阅读器/触屏长按；`title` 完整路径依赖悬停/辅助技术。
## 7. 未覆盖与后续

1. **索引**（用户暂缓）：IDEA 式持久 trigram 预筛索引（本仓库文本候选约 7,219 文件/183MB，估算索引 15–40MB）可把长查询从秒级降到几十毫秒；需缓存位置/增量失效/首次构建/短查询回退。
2. **内容扫描加速**：并行读 + 按 walk 重排、批量发送；当前顺序流式 7.6 万文件约 5–9s；需压测内存后决定。
3. **`error` 事件故障注入、服务端中断/停止耗时指标、慢客户端吞吐基准**。
4. **跨刷新/跨标签记录**（v1 明确仅内存）。

## 8. 与历史批次关系

- 本批**取代** 2026-12-31 分页（50/页 + 游标 + 预算 + `scope=all`）、本批早期（未提交）的“文件组 + 展开”流式原型，以及 2027-01-01 早批的整块加载态；复核 2 取代了“输入防抖自动搜 / ↑↓ 选中 + Enter 打开”；复核 3 修订了标签切换（终止搜索 + 两页独立缓存）与搜索入口/文案（新增右侧可见「搜索」按钮，空态改「点击搜索」）；复核 4 修订标签切换与记录边界（流式中切标签保留已收 partial；两页结果页跨关闭/跳转/路由保留；新搜索只替换当前页；共享输入框不变）。历史已提交报告与证据保留当时数值与描述（`2027-01-01-search-jump-and-switch` 等）。
- 保持不变：目录/导航、源码页范围高亮/21px 行盒/软换行/分块、文件类型、编码、导出、设置、插件、归档等；本批回归 SRC-01/02/04、SEC-05/08/10、BRW-04 的搜索相关断言。
- 当前基线（本批全量后）：Rust **670/0/1**；96 features / **10,987** assertions；源码契约 **74**；分支行 **1703**；集成场景 96；文档链接最终 **3269**（全量时刻 3269）；代码规模 204/**306**/**2527**，超限 0；全量 **284s**（功能集成 228.3s）；定向 BRW-10 312 / BRW-11 68 / BRW-12 73（**453**）；证据 85/85、74 张（桌面 69 + 移动 5）。
