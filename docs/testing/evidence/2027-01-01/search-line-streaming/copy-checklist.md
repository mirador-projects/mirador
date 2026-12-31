# 文案清单（已确认并落地，含用户复核 2）：内容范围行级流式 + JetBrains 行布局（2027-01-01）

> 本文件是 [prototype/copy-checklist.md](prototype/copy-checklist.md) 的**确认后权威版本**。用户已确认「按行级流式第一条做」——内容范围每条匹配行一条结果（左片段 / 右文件名+行号），去掉搜索侧限制（2MiB / 200 行 / 100 字符 / 240 片段全部取消），大结果量窗口化；并追加确认名称范围也窗口化、两范围数据快照恢复、超 `--max-preview` 行打开不定位；**用户复核 2（2027-01-01，03:24 二进制）**进一步确认：**只有 Enter 或点击搜索按钮才发起搜索**、输入/清空/切标签零请求且不中止流、移除全部 ↑↓ 选中 / Enter 打开、搜索按钮、长路径窗口 **12/160**、**键盘提示与空态文案改写**、名称行 `title` 完整路径。最终实现已按本清单落地，真实证据见 [final/README.md](final/README.md) 与 [final/stream-check.json](final/stream-check.json)。
>
> 实现位置：`web/src/global-search/view.ts`（`SEARCH_COPY`、`createSearchShell`（`.gs-submit`）、`applyScope`、`appendMatchWindow`/`appendNamePath`、`buildNameRow`/`buildFlatRow`、`renderEmpty`、`finishStream`）、`web/src/global-search/index.ts`（显式 `submitSearch`/`startRequest`、`switchScope`、快照/恢复、重试）、`web/src/styles/search.css`（`.gs-field`/`.gs-submit`、`.gs-flat-row`/`.gs-name-row`/`.gs-flat-list`）；服务端只发行级/名称 NDJSON item 与 `locate` 标志，不产生界面文案。
>
> 证据核对：`final/build.mjs`（**60 项检查、49 张截图 = 45 桌面 + 4 移动**）覆盖下列全部可见文案与状态；构建检查解码 `app.js` 的双层转义后确认新文案存在、旧提示/旧空态/旧展开/旧分页文案不存在。上一版（复核 1）的摘要/超限/无结果/失败等文案继续有效。

## 用户复核 2（2027-01-01，03:24 二进制同源重跑；按钮 class `gs-submit`）：文案对照

| # | 位置 | 上一版（复核 1） | 复核 2（已落地） | 落地与证据 |
|---|---|---|---|---|
| 1 | 内容范围 · 底部键盘提示 | **↑↓ 选择 · Enter 打开 · Esc 关闭** | **Enter 搜索 · Esc 关闭** | `SEARCH_COPY.content.foot`；有结果/流式/部分失败时显示，空态与无结果时 foot 隐藏（既有设计）。检查 10/15/17/31/47/56/57；截图 [04](final/04-content-flat-streaming.png)、[15](final/15-name-streaming.png)、[47](final/47-fixed-columns-desktop.png)（可见）；[01](final/01-empty-name.png)、[02](final/02-empty-content.png)、[34](final/34-zero-no-results.png)（空态/无结果隐藏） |
| 2 | 名称范围 · 底部键盘提示 | **↑↓ 选择 · Enter 定位 · Esc 关闭** | **Enter 搜索 · Esc 关闭**（与内容相同） | `SEARCH_COPY.name.foot`；检查同上；截图 [15](final/15-name-streaming.png)、[16](final/16-name-windowed-done-304.png) |
| 3 | 名称范围 · 空态 | 输入关键词，搜索文件名或目录名。 | **输入关键词，按 Enter 或点击搜索图标，搜索文件名或目录名。** | `SEARCH_COPY.name.empty`；检查 10；截图 [01](final/01-empty-name.png) |
| 4 | 内容范围 · 空态 | 输入关键词，搜索文件内容。 | **输入关键词，按 Enter 或点击搜索图标，搜索文件内容。** | `SEARCH_COPY.content.empty`；检查 10；截图 [02](final/02-empty-content.png) |
| 5 | 搜索按钮（新增控件，无可见文字） | （无；左侧只是放大镜图标，不可点） | **`.gs-submit`**：包住左侧放大镜图标的 `button[type=button]`，`aria-label="搜索"`、`title="搜索"`、`data-gs-search`；无可见文字（复用标题「搜索」） | `createSearchShell` + `search.css`；点击提交 trim 草稿并把焦点留在输入框；空草稿点击/Enter 零请求。检查 15；截图 [01](final/01-empty-name.png)、[02](final/02-empty-content.png)、[03](final/03-search-button-submit.png) |
| 6 | 名称行 · `title` | 未作要求（长名无匹配窗口，显示易被开头截断） | **完整相对路径**（目录带 `/`，如 `result/`、`result-001.txt`、249/184 字符长名）；长路径省略时仍可查看完整名；aria-label 仍为「打开 {完整路径} 所在目录 / 的上级目录」 | `buildNameRow` 的 `title`；检查 31/36/37/39/40；截图 [21](final/21-name-long-path-window.png)、[22](final/22-name-long-query-window.png)、[24](final/24-name-long-path-mobile.png)、[25](final/25-name-long-query-mobile.png) |
| 7 | 名称行 · 长路径显示窗口（可见文本变化） | 显示完整路径（长名按行宽在开头/末尾 CSS 截断，无匹配定位窗口） | **首命中前 12 字符、最多 160 字符**；首命中完整保留（长查询 >160 时窗口向右扩展以容纳首命中）；前后用 **`…`** 标示省略；文件名本身不改（title/aria/href/data-gs-path 为完整路径） | `appendNamePath` → `SEARCH_NAME_BEFORE=12`、`SEARCH_NAME_CHARS=160`；检查 36/37/39/40；截图 [21](final/21-name-long-path-window.png)（`…` + 12 字符 + 高亮 token + 其余 + `…`）、[22](final/22-name-long-query-window.png)（`name-long-` + 170 字符高亮 + `…`）；移动 [24](final/24-name-long-path-mobile.png)、[25](final/25-name-long-query-mobile.png) |
| 8 | 键盘提示 · 删除 | **↑↓ 选择** | （删除，不再出现） | 内容/名称都不再有 ↑↓ 提示；行无键盘选中/Enter 打开。检查 10/16/28/57；app.js 不含 `↑↓` |
| 9 | 键盘提示 · 删除 | **Enter 打开** / **Enter 定位** | （删除，不再出现） | 同上；Enter 永远只提交搜索；行只由点击/原生链接打开。检查 15/16/47；app.js 不含 `Enter 打开`/`Enter 定位` |

说明：**内容片段显示窗口保持 24/280**（上一版已确认，未变，检查 29 第 28002 行显示窗口 282 字符）；名称长路径窗口是本轮新增的仅名称行 12/160 窗口。

## 保持不变（沿用既有文案，均已核对）

- 标题「搜索」（同时作为搜索按钮的 aria-label/title）、关闭「关闭搜索」、标签「名称 / 内容」、范围无障碍名「搜索范围」、占位符「搜索文件名或目录名 / 搜索文件内容」。
- 内容摘要「已找到 N 条匹配 / 找到 N 条匹配」；名称摘要「已找到 N 个结果 / 找到 N 个结果」。证据：`content flat stream…`、`content stream grows…`、`natural end…`、`name stream…`、`name done windowed…`；截图 [04](final/04-content-flat-streaming.png)、[09](final/09-content-done.png)、[15](final/15-name-streaming.png)、[16](final/16-name-windowed-done-304.png)。
- 内容无结果「没有找到匹配的内容。」；名称无结果「没有找到匹配的文件或目录。」；两者 foot 隐藏。证据：`zero-hit completion…`；截图 [34](final/34-zero-no-results.png)、[35](final/35-name-no-results.png)。
- 底部固定行「正在搜索…」；部分失败底部行「搜索失败，请重试。」+「重试」；整块失败「搜索失败，请重试。」+「重试」。证据：`content stream: fixed bottom loading row…`、`partial failure…`、`retry…`、`zero-hit failure…`；截图 [04](final/04-content-flat-streaming.png)、[26](final/26-partial-failure.png)、[27](final/27-retry-streaming.png)、[36](final/36-zero-failure.png)、[37](final/37-zero-retry-streaming.png)。
- 内容行无障碍标签正常「打开 {完整路径} 第 {行号} 行」、title「{完整路径}」；超限行 aria「打开 {完整路径}（仅打开文件）」、title「{完整路径}（文件过大，仅打开文件）」；超限行 href 为普通文件页（无 `#L`），未超限仍 `#L<n>C<a>-<b>`。证据：`--max-preview=300 rows…`、`over --max-preview click…`、`under --max-preview row click…`；截图 [39](final/39-locate-false-rows.png)、[40](final/40-locate-false-lightweight-top.png)、[41](final/41-locate-true-small-highlight.png)。
- 名称行无障碍标签「打开 {path} 所在目录」/「打开 {path} 的上级目录」；文件夹图标/trailing slash、文件图标、路径高亮、`data-gs-path`、点击定位父目录高亮（`mirador:dir-return` 由目标页消费后清除属正常）；名称行无右侧列。证据：`name stream…`、`name scope parent locate…`、`name long row parent locate…`；截图 [20](final/20-name-parent-locate.png)、[23](final/23-name-long-parent-locate.png)。
- 轻量源码页提示「文件超过预览上限（<1 KB），已改用轻量源码模式：关闭语法高亮、缩略图、页内搜索和行锚点。」（属预览/源码，未改；超限行打开它）。证据：`over --max-preview click…`；截图 [40](final/40-locate-false-lightweight-top.png)。
- 无停止按钮、无「继续」、无「上次搜索」标签、无分页/展开/收起/仅显示前文案；输入框无 maxlength。

## 上一版（复核 1）已确认文案（仍有效）

- 内容摘要改为「已找到 N 条匹配 / 找到 N 条匹配」（原「个文件」）；内容行右侧元信息为「{文件名}  {行号}」（来自 path/line 数据，完整路径进 title/aria）；内容范围删除文件头/文件组，删除「展开全部」「收起」「仅显示前 N 行」「打开 {path} 所在目录（文件头）」；名称行保留原文件/目录行文案。
- 超限打开模式：超限行 aria-label「打开 {完整路径}（仅打开文件）」、title「{完整路径}（文件过大，仅打开文件）」；正常行保持「打开 {完整路径} 第 {行号} 行」/「{完整路径}」。
- 证据：本文件原“新增/改写/删除/保持不变”各项继续由 60 项检查覆盖（对应检查 2–9、17–43、47–55 等与截图 04–14、26–41）。

## 行为变化（非文案，复核 2 已落地并核对）

- **显式提交**：只有 Enter（输入框）与点击搜索按钮（`.gs-submit`）才发起搜索；「重试」仍保留为从头重来当前查询/范围。输入、清空（全选+Backspace）、切标签、关闭、重开都不发请求、不中止流、不清旧结果、不改记录。证据：检查 11/13/15/16/42/46；截图 [01](final/01-empty-name.png)、[02](final/02-empty-content.png)、[03](final/03-search-button-submit.png)、[42](final/42-explicit-submit-draft-tab.png)。
- **下一次显式搜索才 abort 并替换**：旧结果属于 lastScope/lastQuery；active tab 与当前草稿是下一次搜索参数（流式中 active tab 可与旧结果范围暂时不一致）；下一次提交时旧流被 abort（`deliveredAtAbort=5`），新请求用 active tab + 草稿，从 0 开始；放行后完成。证据：检查 12；截图 [42](final/42-explicit-submit-draft-tab.png)、[43](final/43-explicit-submit-next-search.png)。
- **关闭未提交草稿/切标签后重开恢复上次真实搜索**：草稿与标签不进入记录；恢复为上次真实搜索的 scope/query/results/scrollTop，无新请求；恢复记录按 Enter 从 0 重搜（不是打开行）。证据：检查 13/14；截图 [44](final/44-restored-ignores-draft.png)、[45](final/45-enter-restored-researches.png)。
- **无键盘选行 / Enter 只搜索**：无 `aria-activedescendant`、无 `aria-selected=true`、无选中 CSS；ArrowDown/ArrowUp 不选行/不滚动/不请求；Enter 永远只提交搜索、不跳页；行只由点击/原生链接打开；点击行仍中断流、跳转并 21px 高亮。证据：检查 15/16/28/47/50/51/52/57；截图 [46](final/46-enter-always-searches.png)、[29](final/29-source-range-highlight.png)。
- **搜索按钮**：`.gs-submit` 包住放大镜（button[type=button]、`aria-label/title=搜索`、`data-gs-search`、32×40 热区、20×20 图标、输入框左侧、透明背景、无边框、pointer）；点击提交 trim 草稿、焦点留在输入框；空草稿点击/Enter 零请求。证据：检查 15；截图 [01](final/01-empty-name.png)、[02](final/02-empty-content.png)、[03](final/03-search-button-submit.png)。
- **名称长路径窗口**：首命中前 12 字符、最多 160（首命中完整保留、长查询可扩展）、前后 `…`、mark 可见；内容保持 24/280；长行点击父目录定位仍工作。证据：检查 36/37/38/39/40；截图 [21](final/21-name-long-path-window.png)、[22](final/22-name-long-query-window.png)、[23](final/23-name-long-parent-locate.png)、[24](final/24-name-long-path-mobile.png)、[25](final/25-name-long-query-mobile.png)。
- **窗口化/追加/恢复/固定三列**：无选中行、窗口视口 ±6；内容 44px/固定三列 220/56/16（移动 104/40/8）；名称行高 44/48；恢复时 loading 行隐藏使窗口 +1 行；Arrow 键不改变列几何。证据：检查 17–28、31–34、50–52、56–59；截图 [10](final/10-broad-windowed-1200.png)、[11](final/11-broad-windowed-done-3000.png)、[47](final/47-fixed-columns-desktop.png)、[48](final/48-fixed-columns-mobile.png)。

## 与原型清单的差异

- 原型（确认前）清单保留“待确认”历史状态：原型默认选中首行、行高 40px、提示「↑↓ 选择 · Enter 定位/打开 · Esc 关闭」、空态「输入关键词，搜索…」、无搜索按钮、名称无长路径窗口。复核 2 的最终实现与这些方向不同：无选中/无键盘选行、44/48 行高、新提示「Enter 搜索 · Esc 关闭」、新空态文案、搜索按钮、名称长路径窗口 12/160、固定三列；最终语义以本文件与 [final/README.md](final/README.md) 为准。
- 原型用注入 DOM/虚拟列表 JS 展示方向；最终实现为真实行级 NDJSON 流 + 真实浏览器交互，名称范围同样窗口化、两范围数据快照恢复、rAF 合并、超限打开模式、显式提交/无键盘选行/长路径窗口均由 [final/build.mjs](final/build.mjs) 的 **60 项检查、49 张截图**验证。
