# 文案清单（已确认并落地，含用户复核 3/4）：内容范围行级流式 + JetBrains 行布局（2027-01-01）

> 本文件是 [prototype/copy-checklist.md](prototype/copy-checklist.md) 的**确认后权威版本**。用户已确认「按行级流式第一条做」——内容范围每条匹配行一条结果（左片段 / 右文件名+行号），去掉搜索侧限制（2MiB / 200 行 / 100 字符 / 240 片段全部取消），大结果量窗口化；并追加确认名称范围也窗口化、两范围数据快照恢复、超 `--max-preview` 行打开不定位；复核 2 确认：**只有显式提交才发起搜索**、移除全部 ↑↓ 选中 / Enter 打开、长路径窗口 **12/160**、键盘提示「Enter 搜索 · Esc 关闭」、名称行 `title` 完整路径；**用户复核 3（2027-01-01，03:47 二进制）**确认：**搜索框输入右侧新增可见「搜索」按钮**、**空态文案改「按 Enter 或点击搜索」**、标签页独立结果；**用户复核 4（2027-01-01，04:29 二进制）无文案/样式变化**（`view.ts` 03:45:57、`search.css` 03:37:21 未改，仅 `index.ts` 04:28:38 标签页/结果页逻辑更新）：流式中切标签保留已收 partial 并切回恢复、两页跨关闭/跳转/路由保留、新搜索只替换当前页、空查询重试只清当前页、空页关闭 fallback 另一页、无页默认名称空态、query 不匹配空态。最终实现已按本清单落地，真实证据见 [final/README.md](final/README.md) 与 [final/stream-check.json](final/stream-check.json)。
>
> 实现位置：`web/src/global-search/view.ts`（`SEARCH_COPY`、`createSearchShell`（`.gs-submit` + `.gs-submit-text`）、`applyScope`、`appendMatchWindow`/`appendNamePath`、`buildNameRow`/`buildFlatRow`、`renderEmpty`、`renderStreaming`/`restoreWindow`/`finishStream`）、`web/src/global-search/index.ts`（显式 `submitSearch`/`startRequest`、`switchScope`（先 `snapshotResults` 保留 partial 再 abort）、`snapshotResults`、`savedPages`/`restoreScope`/`persistForReopen`、`restoreSearch`、`retrySearch`、重试）、`web/src/styles/search.css`（`.gs-field`/`.gs-submit`/`.gs-submit-text`、`.gs-flat-row`/`.gs-name-row`/`.gs-flat-list`）；服务端只发行级/名称 NDJSON item 与 `locate` 标志，不产生界面文案。
>
> 证据核对：`final/build.mjs`（**85/85 项检查通过、74 张截图 = 69 桌面 + 5 移动**）覆盖下列全部可见文案与状态；构建检查解码 `app.js` 的双层转义后确认新文案/新按钮存在、旧提示/旧空态/旧展开/旧分页文案不存在。上一版（复核 1/2）的摘要/超限/无结果/失败/长路径等文案继续有效；复核 4 无文案改动，新增/改写的是标签页/结果页行为（见“行为变化（非文案，复核 3/4）”）。

## 用户复核 3（2027-01-01，03:47 二进制；按钮 class `gs-submit`/`gs-submit-text`）：文案对照

| # | 位置 | 上一版（复核 2） | 复核 3/4（已落地，复核 4 未变） | 落地与证据 |
|---|---|---|---|---|
| 1 | 名称范围 · 空态 | 输入关键词，按 Enter 或点击搜索图标，搜索文件名或目录名。 | **输入关键词，按 Enter 或点击搜索，搜索文件名或目录名。** | `SEARCH_COPY.name.empty`；检查 10/17/24/29/35；截图 [01](final/01-empty-name.png)、[42](final/42-streaming-tab-switch-aborts.png)、[45](final/45-settled-switch-name-empty.png)、[56](final/56-query-mismatch-empty.png)、[70](final/70-no-pages-default-empty.png)、[73](final/73-zero-inflight-switch-empty.png) |
| 2 | 内容范围 · 空态 | 输入关键词，按 Enter 或点击搜索图标，搜索文件内容。 | **输入关键词，按 Enter 或点击搜索，搜索文件内容。** | `SEARCH_COPY.content.empty`；检查 10/18/23/29/31/33/34/67；截图 [02](final/02-empty-content.png)、[43](final/43-partial-restored-on-return.png)、[56](final/56-query-mismatch-empty.png)、[59](final/59-draft-tab-before-close.png)、[67](final/67-empty-query-retry-current-page.png)、[69](final/69-fallback-content-empty.png)、[73](final/73-zero-inflight-switch-empty.png) |
| 3 | 搜索框 · **可见「搜索」按钮（复核 3 新增）** | （无；右侧只有输入框） | **`.gs-submit-text`**：`button[type=button]`，class `action primary gs-submit-text`、`data-gs-submit-text`、文字「搜索」；**无 `aria-label`/`title`**；位于输入框右侧、`.gs-field` 内；桌面高 40（padding 0 18，65.89×39.93）、移动高 44（padding 0 16，62×44）；与 Enter、左侧图标共用 `submitSearch`；空词零请求；点击后焦点回输入框 | `createSearchShell` + `search.css`；检查 11/12/13/15；截图 [01](final/01-empty-name.png)、[02](final/02-empty-content.png)、[03](final/03-search-button-submit.png)、[52](final/52-mobile-search-buttons.png) |
| 4 | 搜索框 · 左侧放大镜按钮（保留） | `.gs-submit`：包住左侧放大镜的 `button[type=button]`，`aria-label/title="搜索"`、`data-gs-search`、无可见文字、32×40 热区、20×20 图标 | **保留**；与可见「搜索」按钮、Enter 共用提交；空词零请求；点击后焦点回输入框 | `createSearchShell` + `search.css`；检查 11/12/14；截图 [01](final/01-empty-name.png)、[02](final/02-empty-content.png)、[51](final/51-search-icon-button.png)、[52](final/52-mobile-search-buttons.png) |
| 5 | 底部键盘提示 | Enter 搜索 · Esc 关闭 | **不变**（名称/内容相同；空态与无结果时 foot 隐藏） | `SEARCH_COPY.*.foot`；检查 10/13/24/31；截图 [03](final/03-search-button-submit.png)、[04](final/04-content-flat-streaming.png)、[15](final/15-name-streaming.png)、[43](final/43-partial-restored-on-return.png)（可见）；[01](final/01-empty-name.png)、[02](final/02-empty-content.png)、[34](final/34-zero-no-results.png)（空态/无结果隐藏） |
| 6 | 「点击搜索图标」措辞 | 空态含此句 | **移除**；不再出现；`app.js` 构建检查断言不含 `按 Enter 或点击搜索图标` | 检查 1/10；截图 [01](final/01-empty-name.png)、[02](final/02-empty-content.png) |
| 7 | 标题/按钮文案「搜索」 | 标题 + 图标按钮 `aria-label/title` 复用「搜索」 | **不变**；可见「搜索」按钮直接显示文字「搜索」（不设 aria-label/title，避免与图标按钮重名） | `SEARCH_COPY.title`；检查 11；截图 [01](final/01-empty-name.png)、[03](final/03-search-button-submit.png) |

说明：**内容片段显示窗口保持 24/280**（未变，检查 52 第 28002 行显示窗口 282 字符）；名称长路径窗口 **12/160** 未变（检查 59–63）；摘要/无结果/失败/重试/超限文案均未变；**复核 4 无文案改动**。

## 保持不变（沿用既有文案，均已核对）

- 标题「搜索」（同时作为左侧图标按钮的 `aria-label/title`）、关闭「关闭搜索」、标签「名称 / 内容」、范围无障碍名「搜索范围」、占位符「搜索文件名或目录名 / 搜索文件内容」、可见「搜索」按钮文字「搜索」。
- 内容摘要「已找到 N 条匹配 / 找到 N 条匹配」；名称摘要「已找到 N 个结果 / 找到 N 个结果」。证据：`content flat stream…`(40)、`content stream grows…`(42)、`natural end…`(45)、`name stream…`(54)、`name done windowed…`(55)；截图 [04](final/04-content-flat-streaming.png)、[09](final/09-content-done.png)、[15](final/15-name-streaming.png)、[16](final/16-name-windowed-done-304.png)。**恢复 partial 页时摘要为「已找到 N …」**（无 loading；检查 19/21/22/37），恢复 completed 页为「找到 N …」（检查 25/32）。
- 内容无结果「没有找到匹配的内容。」；名称无结果「没有找到匹配的文件或目录。」；两者 foot 隐藏；settled 0 命中页可缓存/恢复（检查 68/69）。证据：`zero-hit completion…`；截图 [34](final/34-zero-no-results.png)、[35](final/35-name-no-results.png)。
- 底部固定行「正在搜索…」；部分失败底部行「搜索失败，请重试。」+「重试」；整块失败「搜索失败，请重试。」+「重试」。证据：`content stream: fixed bottom loading row…`(41)、`partial failure…`(64)、`retry…`(65)、`zero-hit failure…`(70)；截图 [04](final/04-content-flat-streaming.png)、[26](final/26-partial-failure.png)、[27](final/27-retry-streaming.png)、[36](final/36-zero-failure.png)、[37](final/37-zero-retry-streaming.png)。
- 内容行无障碍标签正常「打开 {完整路径} 第 {行号} 行」、title「{完整路径}」；超限行 aria「打开 {完整路径}（仅打开文件）」、title「{完整路径}（文件过大，仅打开文件）」；超限行 href 为普通文件页（无 `#L`），未超限仍 `#L<n>C<a>-<b>`。证据：`--max-preview=300 rows…`(78)、`over --max-preview click…`(79)、`under --max-preview row click…`(80)；截图 [39](final/39-locate-false-rows.png)、[40](final/40-locate-false-lightweight-top.png)、[41](final/41-locate-true-small-highlight.png)。
- 名称行无障碍标签「打开 {path} 所在目录」/「打开 {path} 的上级目录」；文件夹图标/trailing slash、文件图标、路径高亮、`data-gs-path`、点击定位父目录高亮（`mirador:dir-return` 由目标页消费后清除属正常）；名称行无右侧列。证据：`name stream…`(54)、`name scope parent locate…`(57)、`name long row parent locate…`(61)；截图 [20](final/20-name-parent-locate.png)、[23](final/23-name-long-parent-locate.png)。
- 轻量源码页提示「文件超过预览上限（<1 KB），已改用轻量源码模式：关闭语法高亮、缩略图、页内搜索和行锚点。」（属预览/源码，未改；超限行打开它）。证据：`over --max-preview click…`(79)；截图 [40](final/40-locate-false-lightweight-top.png)。
- 无停止按钮、无「继续」、无「上次搜索」标签、无分页/展开/收起/仅显示前文案；输入框无 maxlength。

## 上一版（复核 2）已确认文案（仍有效）

- 键盘提示改「Enter 搜索 · Esc 关闭」（名称/内容相同，空态与无结果 foot 隐藏）；删除 ↑↓ 选择 / Enter 打开 / Enter 定位 提示；`app.js` 不含 `↑↓`/`Enter 打开`/`Enter 定位`。
- 内容摘要改为「已找到 N 条匹配 / 找到 N 条匹配」（原「个文件」）；内容行右侧元信息为「{文件名}  {行号}」（完整路径进 title/aria）；内容范围删除文件头/文件组与「展开全部」「收起」「仅显示前 N 行」；名称行保留原文件/目录行文案。
- 名称行 `title` 为完整相对路径（目录带 `/`）；长路径显示窗口 12/160（首命中完整保留、长查询可扩展、前后 `…`）；内容片段 24/280。
- 超限打开模式：超限行 aria-label「打开 {完整路径}（仅打开文件）」、title「{完整路径}（文件过大，仅打开文件）」；正常行保持「打开 {完整路径} 第 {行号} 行」/「{完整路径}」。
- 证据：以上复核 2 文案继续由 85 项检查覆盖（10、39–63、78–83 等）与截图 04–25、39–41、47–49。

## 行为变化（非文案，复核 3/4 已落地并核对）

- **流式中切标签保留 partial + 切回恢复（复核 4，取代旧“丢弃 partial/不复活”）**：切标签先快照已收行/项（phase=interrupted）存入该页与 `savedPages`，再 abort；目标页空态或按缓存恢复；切回同 query → 「已找到 N …」无 loading、不自动续搜、无选中、scrollTop 保持、无新请求；0 命中在途不缓存；再按 Enter/点搜索才从 0 重搜（5 → 60）。证据：检查 17/18/19/20/21/22/23/67；截图 [42](final/42-streaming-tab-switch-aborts.png)、[43](final/43-partial-restored-on-return.png)、[44](final/44-partial-new-search-from-zero.png)、[62](final/62-partial-restored-scroll.png)、[63](final/63-name-partial-restored.png)、[73](final/73-zero-inflight-switch-empty.png)。
- **两页跨关闭/跳转/路由保留（复核 4，取代旧“其他页缓存不跨关闭/重开默认名称空态”）**：关闭（Esc/关闭按钮/遮罩/点击结果跳转/路由变化）先快照当前活跃页（含流式 partial；settled 0 命中/失败也保存），另一页保留；重开恢复离开时活跃页，活跃页无页则 fallback 另一页，都无则默认名称空态；整页刷新清空。证据：检查 27/28/31/34/35/36/37；截图 [60](final/60-reopened-active-page.png)、[61](final/61-reopened-other-page.png)、[64](final/64-two-pages-after-jump-name.png)、[65](final/65-two-pages-after-jump-content.png)、[68](final/68-fallback-reopened-name.png)、[70](final/70-no-pages-default-empty.png)、[71](final/71-partial-after-close-reopen.png)、[74](final/74-failure-reopened.png)。
- **新搜索/带查询重试只替换当前页（复核 4）**：只清当前 scope 的 `savedPages`/`session.pages` 并替换；另一页保留（跨关闭重开仍在）；空查询重试只清当前页；恢复页不合并旧 partial。证据：检查 20/30/32/33/38；截图 [56](final/56-query-mismatch-empty.png)、[57](final/57-content-result-no-results.png)、[58](final/58-name-304-restored.png)、[66](final/66-new-search-other-page-kept.png)、[67](final/67-empty-query-retry-current-page.png)、[72](final/72-name-page-after-content-restart.png)。
- **query 不匹配空态（复核 3/4）**：缓存 query ≠ 当前 trim 输入 → 目标空态保留草稿；缓存页留在内存，改回 query 再切到该页可恢复（检查 18/19/29/36/37）；输入/清空零请求、不中止当前流、不清当前结果（检查 16/29）。证据：截图 [42](final/42-streaming-tab-switch-aborts.png)、[56](final/56-query-mismatch-empty.png)。
- **三入口显式提交**：Enter、点击可见「搜索」（`.gs-submit-text`）与点击左侧放大镜（`.gs-submit`）共用 `submitSearch`；空草稿三者均零请求、焦点回输入框；输入本身零请求；「重试」仍保留。证据：检查 11–15；截图 [01](final/01-empty-name.png)、[02](final/02-empty-content.png)、[03](final/03-search-button-submit.png)、[51](final/51-search-icon-button.png)、[52](final/52-mobile-search-buttons.png)。
- **无键盘选行 / Enter 只搜索**：无 `aria-activedescendant`、无 `aria-selected=true`、无选中 CSS；ArrowDown/ArrowUp 不选行/不滚动/不请求；Enter 永远只提交搜索、不跳页；行只由点击/原生链接打开；点击行仍中断流、跳转并 21px 高亮。证据：检查 39/72/73/75/81；截图 [46](final/46-enter-always-searches.png)、[29](final/29-source-range-highlight.png)。
- **名称长路径窗口**：首命中前 12 字符、最多 160（首命中完整保留、长查询可扩展）、前后 `…`、mark 可见；内容保持 24/280；长行点击父目录定位仍工作。证据：检查 59–63；截图 [21](final/21-name-long-path-window.png)、[22](final/22-name-long-query-window.png)、[23](final/23-name-long-parent-locate.png)、[24](final/24-name-long-path-mobile.png)、[25](final/25-name-long-query-mobile.png)。
- **窗口化/追加/恢复/固定三列**：无选中行、窗口视口 ±6；内容 44px/固定三列 220/56/16（移动 104/40/8）；名称行高 44/48；恢复时 loading 行隐藏使窗口 +1 行；Arrow 键不改变列几何。证据：检查 40–51、76–77、81–83；截图 [10](final/10-broad-windowed-1200.png)、[11](final/11-broad-windowed-done-3000.png)、[47](final/47-fixed-columns-desktop.png)、[48](final/48-fixed-columns-mobile.png)。

## 与原型清单的差异

- 原型（确认前）清单保留“待确认”历史状态：原型默认选中首行、行高 40px、提示「↑↓ 选择 · Enter 定位/打开 · Esc 关闭」、空态「输入关键词，搜索…」、无可见「搜索」按钮、无 per-tab 缓存/两页保留。最终实现与这些方向不同：无选中/无键盘选行、44/48 行高、新提示「Enter 搜索 · Esc 关闭」、新空态文案「按 Enter 或点击搜索」、可见「搜索」按钮 + 保留左侧图标按钮、标签页分开/切换中止并保留 partial/两页跨关闭跳转保留、名称长路径窗口 12/160、固定三列；最终语义以本文件与 [final/README.md](final/README.md) 为准。
- 原型用注入 DOM/虚拟列表 JS 展示方向；最终实现为真实行级 NDJSON 流 + 真实浏览器交互，名称范围同样窗口化、两范围数据快照恢复、rAF 合并、超限打开模式、显式提交/无键盘选行/长路径窗口/可见搜索按钮/标签页与两页保留均由 [final/build.mjs](final/build.mjs) 的 **85 项检查、74 张截图**验证。
