# 文案清单（已确认并落地，含用户复核 3）：内容范围行级流式 + JetBrains 行布局（2027-01-01）

> 本文件是 [prototype/copy-checklist.md](prototype/copy-checklist.md) 的**确认后权威版本**。用户已确认「按行级流式第一条做」——内容范围每条匹配行一条结果（左片段 / 右文件名+行号），去掉搜索侧限制（2MiB / 200 行 / 100 字符 / 240 片段全部取消），大结果量窗口化；并追加确认名称范围也窗口化、两范围数据快照恢复、超 `--max-preview` 行打开不定位；复核 2 确认：**只有显式提交才发起搜索**、移除全部 ↑↓ 选中 / Enter 打开、长路径窗口 **12/160**、键盘提示「Enter 搜索 · Esc 关闭」、名称行 `title` 完整路径；**用户复核 3（2027-01-01，03:47 二进制）**进一步确认：**搜索框输入右侧新增可见「搜索」按钮**、**空态文案改「按 Enter 或点击搜索」**、**标签页分开 + 切换终止搜索**（流式中切标签 abort 并丢弃 partial；settled 页按标签缓存、同 query 恢复、不匹配空态；关闭只保留最后真实 settled、其他页缓存不跨关闭）。最终实现已按本清单落地，真实证据见 [final/README.md](final/README.md) 与 [final/stream-check.json](final/stream-check.json)。
>
> 实现位置：`web/src/global-search/view.ts`（`SEARCH_COPY`、`createSearchShell`（`.gs-submit` + `.gs-submit-text`）、`applyScope`、`appendMatchWindow`/`appendNamePath`、`buildNameRow`/`buildFlatRow`、`renderEmpty`、`finishStream`）、`web/src/global-search/index.ts`（显式 `submitSearch`/`startRequest`、`switchScope`（流式中 abort/丢弃；settled 缓存进 `session.pages`）、`restoreSearch`/`saveSnapshot`、`lastSnapshot`、重试）、`web/src/styles/search.css`（`.gs-field`/`.gs-submit`/`.gs-submit-text`、`.gs-flat-row`/`.gs-name-row`/`.gs-flat-list`）；服务端只发行级/名称 NDJSON item 与 `locate` 标志，不产生界面文案。
>
> 证据核对：`final/build.mjs`（**70/70 项检查通过、61 张截图 = 56 桌面 + 5 移动**）覆盖下列全部可见文案与状态；构建检查解码 `app.js` 的双层转义后确认新文案/新按钮存在、旧提示/旧空态/旧展开/旧分页文案不存在。上一版（复核 1/2）的摘要/超限/无结果/失败/长路径等文案继续有效。

## 用户复核 3（2027-01-01，03:47 二进制）：文案对照

| # | 位置 | 上一版（复核 2） | 复核 3（已落地） | 落地与证据 |
|---|---|---|---|---|
| 1 | 名称范围 · 空态 | 输入关键词，按 Enter 或点击搜索图标，搜索文件名或目录名。 | **输入关键词，按 Enter 或点击搜索，搜索文件名或目录名。** | `SEARCH_COPY.name.empty`；检查 10/17/20/23/25；截图 [01](final/01-empty-name.png)、[45](final/45-settled-switch-name-empty.png)、[56](final/56-query-mismatch-empty.png)、[61](final/61-after-reopen-content-empty.png) |
| 2 | 内容范围 · 空态 | 输入关键词，按 Enter 或点击搜索图标，搜索文件内容。 | **输入关键词，按 Enter 或点击搜索，搜索文件内容。** | `SEARCH_COPY.content.empty`；检查 10/18/23/25；截图 [02](final/02-empty-content.png)、[43](final/43-tab-switch-back-no-revive.png)、[56](final/56-query-mismatch-empty.png)、[61](final/61-after-reopen-content-empty.png) |
| 3 | 搜索框 · **可见「搜索」按钮（新增控件）** | （无；右侧只有输入框） | **`.gs-submit-text`**：`button[type=button]`，class `action primary gs-submit-text`、`data-gs-submit-text`、文字「搜索」；**无 `aria-label`/`title`**；位于输入框右侧、`.gs-field` 内；桌面高 40（padding 0 18，65.89×39.93）、移动高 44（padding 0 16，62×44）；与 Enter、左侧图标共用 `submitSearch`；空词零请求；点击后焦点回输入框 | `createSearchShell` + `search.css`；检查 11/12/13/15；截图 [01](final/01-empty-name.png)、[02](final/02-empty-content.png)、[03](final/03-search-button-submit.png)、[52](final/52-mobile-search-buttons.png) |
| 4 | 搜索框 · 左侧放大镜按钮（保留） | `.gs-submit`：包住左侧放大镜的 `button[type=button]`，`aria-label/title="搜索"`、`data-gs-search`、无可见文字、32×40 热区、20×20 图标 | **保留**；与可见「搜索」按钮、Enter 共用提交；空词零请求；点击后焦点回输入框 | `createSearchShell` + `search.css`；检查 11/12/14；截图 [01](final/01-empty-name.png)、[02](final/02-empty-content.png)、[51](final/51-search-icon-button.png)、[52](final/52-mobile-search-buttons.png) |
| 5 | 底部键盘提示 | Enter 搜索 · Esc 关闭 | **不变**（名称/内容相同；空态与无结果时 foot 隐藏） | `SEARCH_COPY.*.foot`；检查 10/13/27/53；截图 [03](final/03-search-button-submit.png)、[04](final/04-content-flat-streaming.png)、[15](final/15-name-streaming.png)（可见）；[01](final/01-empty-name.png)、[02](final/02-empty-content.png)、[34](final/34-zero-no-results.png)（空态/无结果隐藏） |
| 6 | 「点击搜索图标」措辞 | 空态含此句 | **移除**；不再出现；`app.js` 构建检查断言不含 `按 Enter 或点击搜索图标` | 检查 1/10；截图 [01](final/01-empty-name.png)、[02](final/02-empty-content.png) |
| 7 | 标题/按钮文案「搜索」 | 标题 + 图标按钮 `aria-label/title` 复用「搜索」 | **不变**；可见「搜索」按钮直接显示文字「搜索」（不设 aria-label/title，避免与图标按钮重名） | `SEARCH_COPY.title`；检查 11；截图 [01](final/01-empty-name.png)、[03](final/03-search-button-submit.png) |

说明：**内容片段显示窗口保持 24/280**（未变，检查 39 第 28002 行显示窗口 282 字符）；名称长路径窗口 **12/160** 未变（检查 46–50）；摘要/无结果/失败/重试/超限文案均未变。

## 保持不变（沿用既有文案，均已核对）

- 标题「搜索」（同时作为左侧图标按钮的 `aria-label/title`）、关闭「关闭搜索」、标签「名称 / 内容」、范围无障碍名「搜索范围」、占位符「搜索文件名或目录名 / 搜索文件内容」、可见「搜索」按钮文字「搜索」。
- 内容摘要「已找到 N 条匹配 / 找到 N 条匹配」；名称摘要「已找到 N 个结果 / 找到 N 个结果」。证据：`content flat stream…`、`content stream grows…`、`natural end…`、`name stream…`、`name done windowed…`；截图 [04](final/04-content-flat-streaming.png)、[09](final/09-content-done.png)、[15](final/15-name-streaming.png)、[16](final/16-name-windowed-done-304.png)。
- 内容无结果「没有找到匹配的内容。」；名称无结果「没有找到匹配的文件或目录。」；两者 foot 隐藏。证据：`zero-hit completion…`（切标签显示名称空态、Enter 才跑名称搜索）；截图 [34](final/34-zero-no-results.png)、[35](final/35-name-no-results.png)。
- 底部固定行「正在搜索…」；部分失败底部行「搜索失败，请重试。」+「重试」；整块失败「搜索失败，请重试。」+「重试」。证据：`content stream: fixed bottom loading row…`、`partial failure…`、`retry…`、`zero-hit failure…`；截图 [04](final/04-content-flat-streaming.png)、[26](final/26-partial-failure.png)、[27](final/27-retry-streaming.png)、[36](final/36-zero-failure.png)、[37](final/37-zero-retry-streaming.png)。
- 内容行无障碍标签正常「打开 {完整路径} 第 {行号} 行」、title「{完整路径}」；超限行 aria「打开 {完整路径}（仅打开文件）」、title「{完整路径}（文件过大，仅打开文件）」；超限行 href 为普通文件页（无 `#L`），未超限仍 `#L<n>C<a>-<b>`。证据：`--max-preview=300 rows…`、`over --max-preview click…`、`under --max-preview row click…`；截图 [39](final/39-locate-false-rows.png)、[40](final/40-locate-false-lightweight-top.png)、[41](final/41-locate-true-small-highlight.png)。
- 名称行无障碍标签「打开 {path} 所在目录」/「打开 {path} 的上级目录」；文件夹图标/trailing slash、文件图标、路径高亮、`data-gs-path`、点击定位父目录高亮（`mirador:dir-return` 由目标页消费后清除属正常）；名称行无右侧列。证据：`name stream…`、`name scope parent locate…`、`name long row parent locate…`；截图 [20](final/20-name-parent-locate.png)、[23](final/23-name-long-parent-locate.png)。
- 轻量源码页提示「文件超过预览上限（<1 KB），已改用轻量源码模式：关闭语法高亮、缩略图、页内搜索和行锚点。」（属预览/源码，未改；超限行打开它）。证据：`over --max-preview click…`；截图 [40](final/40-locate-false-lightweight-top.png)。
- 无停止按钮、无「继续」、无「上次搜索」标签、无分页/展开/收起/仅显示前文案；输入框无 maxlength。

## 上一版（复核 2）已确认文案（仍有效）

- 键盘提示改「Enter 搜索 · Esc 关闭」（名称/内容相同，空态与无结果 foot 隐藏）；删除 ↑↓ 选择 / Enter 打开 / Enter 定位 提示；`app.js` 不含 `↑↓`/`Enter 打开`/`Enter 定位`。
- 内容摘要改为「已找到 N 条匹配 / 找到 N 条匹配」（原「个文件」）；内容行右侧元信息为「{文件名}  {行号}」（完整路径进 title/aria）；内容范围删除文件头/文件组与「展开全部」「收起」「仅显示前 N 行」；名称行保留原文件/目录行文案。
- 名称行 `title` 为完整相对路径（目录带 `/`）；长路径显示窗口 12/160（首命中完整保留、长查询可扩展、前后 `…`）；内容片段 24/280。
- 超限打开模式：超限行 aria-label「打开 {完整路径}（仅打开文件）」、title「{完整路径}（文件过大，仅打开文件）」；正常行保持「打开 {完整路径} 第 {行号} 行」/「{完整路径}」。
- 证据：以上复核 2 文案继续由 70 项检查覆盖（10、26–50、63–68 等）与截图 04–25、39–41、46–49。

## 行为变化（非文案，复核 3 已落地并核对）

- **三入口显式提交**：Enter（输入框）、点击可见「搜索」（`.gs-submit-text`）与点击左侧放大镜（`.gs-submit`）共用 `submitSearch`；空草稿三者均零请求、焦点回输入框；输入本身零请求；「重试」仍保留为从头重来当前查询/范围。证据：检查 11–15；截图 [01](final/01-empty-name.png)、[02](final/02-empty-content.png)、[03](final/03-search-button-submit.png)、[51](final/51-search-icon-button.png)、[52](final/52-mobile-search-buttons.png)。
- **输入/清空不中止、不清当前结果**：内容流暂停 5 条时草稿改 `result` → 清空 → 重输 `result`：请求数仍 1、旧请求 `paused=true/aborted=false/deliveredHits=5`、5 行保持、activeTab 可与旧结果暂时不一致。证据：检查 16；截图 [42](final/42-streaming-tab-switch-aborts.png)（切标签前）。
- **流式中切标签立即 abort + 丢弃 partial + 目标空态**：旧请求 `aborted=true/deliveredAtAbort=5/readerCancelled=true/done=false`；5 行 partial 丢弃；目标页空态（草稿保留、0 行、无请求、无选中）。证据：检查 17；截图 [42](final/42-streaming-tab-switch-aborts.png)。
- **切回不复活、下一次显式 Enter 从 0**：切回内容仍空态（无 loading、旧请求仍 aborted、`allSearchCalls=1`）；再 Enter → 新请求 2 从 0（5 → 60）。证据：检查 18/19；截图 [43](final/43-tab-switch-back-no-revive.png)、[44](final/44-after-abort-new-search.png)。
- **settled 页按标签缓存、同 query 才恢复**：内容 60 完成（scrollTop 500、25 行）切名称 → 名称空态；切回内容（草稿仍 `needle`）→ 恢复自身 60/25 行、scrollTop 500、无 loading、无选中、无新请求。证据：检查 20/21；截图 [45](final/45-settled-switch-name-empty.png)、[50](final/50-settled-content-restored.png)。
- **名称/内容结果分离**：同名 query `big` 下内容 2 条 flat 行（`#L1C1-3`/`#L28002C301-303`）、名称 1 条名称行（`large/big-above-2m.txt`）；切回各自恢复自身数据、无混入、无新请求。证据：检查 22；截图 [53](final/53-name-big-result.png)、[54](final/54-content-big-restored.png)、[55](final/55-name-big-restored.png)。
- **缓存 query 必须等于当前 trim 草稿**：草稿改 `result` 后切换 → 缓存 query `needle` ≠ `result` → 目标页空态 + 草稿保留、0 行、无请求。证据：检查 23；截图 [56](final/56-query-mismatch-empty.png)。
- **新搜索清当前页缓存并替换**：内容 `result` Enter → 新请求 2 从 0 完成 0 命中 → 内容无结果（缓存替换）；切名称 → 空态（无缓存）→ Enter → 请求 3 → 304；切回内容恢复无结果、名称恢复 304（均无请求）。证据：检查 24；截图 [57](final/57-content-result-no-results.png)、[58](final/58-name-304-restored.png)。
- **关闭只保留最后真实 settled；其他页缓存不跨关闭**：名称 304 + 草稿 `draft-query` + 切空页关闭 → 重开恢复名称/`result`/304/19 行（草稿与标签未覆盖记录、无新请求）；重开后切内容 → 空态（关闭前缓存页不恢复）。证据：检查 25；截图 [59](final/59-draft-tab-before-close.png)、[60](final/60-reopened-last-settled.png)、[61](final/61-after-reopen-content-empty.png)。
- **无键盘选行 / Enter 只搜索**：无 `aria-activedescendant`、无 `aria-selected=true`、无选中 CSS；ArrowDown/ArrowUp 不选行/不滚动/不请求；Enter 永远只提交搜索、不跳页；行只由点击/原生链接打开；点击行仍中断流、跳转并 21px 高亮。证据：检查 26/38/57/58/67；截图 [46](final/46-enter-always-searches.png)、[29](final/29-source-range-highlight.png)。
- **名称长路径窗口**：首命中前 12 字符、最多 160（首命中完整保留、长查询可扩展）、前后 `…`、mark 可见；内容保持 24/280；长行点击父目录定位仍工作。证据：检查 46–50；截图 [21](final/21-name-long-path-window.png)、[22](final/22-name-long-query-window.png)、[23](final/23-name-long-parent-locate.png)、[24](final/24-name-long-path-mobile.png)、[25](final/25-name-long-query-mobile.png)。
- **窗口化/追加/恢复/固定三列**：无选中行、窗口视口 ±6；内容 44px/固定三列 220/56/16（移动 104/40/8）；名称行高 44/48；恢复时 loading 行隐藏使窗口 +1 行；Arrow 键不改变列几何。证据：检查 27–38、60–62、66–69；截图 [10](final/10-broad-windowed-1200.png)、[11](final/11-broad-windowed-done-3000.png)、[47](final/47-fixed-columns-desktop.png)、[48](final/48-fixed-columns-mobile.png)。

## 与原型清单的差异

- 原型（确认前）清单保留“待确认”历史状态：原型默认选中首行、行高 40px、提示「↑↓ 选择 · Enter 定位/打开 · Esc 关闭」、空态「输入关键词，搜索…」、无可见「搜索」按钮、无 per-tab 缓存。复核 2/3 的最终实现与这些方向不同：无选中/无键盘选行、44/48 行高、新提示「Enter 搜索 · Esc 关闭」、新空态文案「按 Enter 或点击搜索」、可见「搜索」按钮 + 保留左侧图标按钮、标签页分开/切换中止/per-tab 缓存、名称长路径窗口 12/160、固定三列；最终语义以本文件与 [final/README.md](final/README.md) 为准。
- 原型用注入 DOM/虚拟列表 JS 展示方向；最终实现为真实行级 NDJSON 流 + 真实浏览器交互，名称范围同样窗口化、两范围数据快照恢复、rAF 合并、超限打开模式、显式提交/无键盘选行/长路径窗口/可见搜索按钮/标签页规则均由 [final/build.mjs](final/build.mjs) 的 **70 项检查、61 张截图**验证。
