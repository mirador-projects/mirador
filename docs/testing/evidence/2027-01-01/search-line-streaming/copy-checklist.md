# 文案清单（已确认并落地）：内容范围行级流式 + JetBrains 行布局（2027-01-01）

> 本文件是 [prototype/copy-checklist.md](prototype/copy-checklist.md) 的**确认后权威版本**：用户已确认「按行级流式第一条做」——内容范围每条匹配行一条结果（左片段 / 右文件名+行号），去掉搜索侧限制（2MiB / 200 行 / 100 字符 / 240 片段全部取消），大结果量窗口化；并追加确认**名称范围也窗口化**、两范围都改数据快照恢复、超 `--max-preview` 行打开不定位。最终实现已按本清单落地，真实证据见 [final/README.md](final/README.md) 与 [final/stream-check.json](final/stream-check.json)。
>
> 实现位置：`web/src/global-search/view.ts`（`SEARCH_COPY`、`buildNameRow`、`buildFlatRow`、`appendFlatSnippet`、`renderStreaming`、`restoreWindow`、`finishStream`）、`web/src/global-search/index.ts`（流式摘要、选择、快照/恢复、重试）、`web/src/styles/search.css`（`.gs-flat-row` / `.gs-name-row` / `.gs-flat-list`）；服务端只发行级/名称 NDJSON item 与 `locate` 标志，不产生界面文案。
>
> 证据核对：`final/build.mjs`（**45 项检查、34 张截图**）覆盖下列全部可见文案与状态；最终实现已删除「展开全部 / 收起 / 仅显示前 N 行」搜索文案（页面其它组件如 TOC 的「收起本页目录」不属搜索文案），内容范围无文件头/无展开/无 200 行提示，输入框已无 `maxlength=100`。

## 新增 / 改写（3 项）

| # | 位置 | 原文（上一版） | 新文（已落地） | 落地与证据 |
|---|---|---|---|---|
| 1 | 内容范围 · 流式摘要 | 已找到 N 个文件 | **已找到 N 条匹配** | `SEARCH_COPY.content.summaryStreaming`；实测 3 → 6 → 50 条匹配。检查 `content flat stream…`、`content stream grows…`、`append (40 → 50 hits)…`；截图 [01](final/01-content-flat-streaming.png)、[02](final/02-content-flat-6.png)、[04](final/04-append-after-50-same-scroll.png) |
| 2 | 内容范围 · 完成摘要 | 找到 N 个文件 | **找到 N 条匹配** | `SEARCH_COPY.content.summaryFound`；实测 60 / 3000 条匹配。检查 `natural end…`、`windowed large result done (3000 matches)…`、`retry completes…`；截图 [06](final/06-content-done.png)、[08](final/08-broad-windowed-done-3000.png) |
| 3 | 内容行右侧元信息（新布局） | （无；原为文件头一行 + 行内行号） | **{文件名}  {行号}**（如 `a-01.txt  1`、`big-above-2m.txt  28002`） | 来自 `path`/`line` 数据而非固定文案；完整路径放入行 `title`（正常：`{path}`）与无障碍标签「打开 {完整路径} 第 {行号} 行」；右侧无其它列。检查 `content flat stream…`、`big file UI…`；截图 [01](final/01-content-flat-streaming.png)、[10](final/10-big-file-long-line.png) |

## 超限打开模式文案（新增 2 项，`--max-preview` 超限行）

| # | 位置 | 文案（已落地） | 说明/证据 |
|---|---|---|---|
| 4 | 超限内容行 `aria-label` | **打开 {完整路径}（仅打开文件）** | 内容行 `locate:false` 时替换「打开 {path} 第 {line} 行」；正常行仍用「打开 {path} 第 {line} 行」。检查 `--max-preview=300 rows…`；截图 [31](final/31-locate-false-rows.png) |
| 5 | 超限内容行 `title` | **{完整路径}（文件过大，仅打开文件）** | 正常行 `title` 仍为 `{path}`。检查同上；`--max-preview=0` 时恢复 `locate:true` 与正常文案（检查 `API --max-preview=0…`） |

## 删除（4 项，已从最终实现移除）

| # | 位置 | 原（已删）文案/元素 | 说明/证据 |
|---|---|---|---|
| 1 | 内容范围 · 文件组 | **展开全部** | 行级流式没有折叠；内容范围无 `[data-gs-expand]`/展开文案。检查 oldClasses/paginationCopy 断言；构建检查解码 `app.js` 确认无「展开全部」；截图 [01](final/01-content-flat-streaming.png)、[06](final/06-content-done.png) |
| 2 | 内容范围 · 文件组 | **收起** | 同上；搜索内无「收起」文案（TOC 的「收起本页目录」不属搜索） |
| 3 | 内容范围 · 文件组 | **仅显示前 N 行** | 每文件 200 行上限取消，不再有截断提示；260 行文件全部 260 条命中（`manytoken`）。检查 `API limits (per-file lines): manytoken…`；构建检查确认无「仅显示前」 |
| 4 | 内容范围 · 文件头 | **打开 {path} 所在目录**（文件头行） | 行级布局没有文件分组头；整行点击打开源码页定位行（名称范围的文件/目录行仍保留「打开 … 所在目录 / 上级目录」）。检查 `content flat stream…`（无 `.gs-group`/`.gs-file`）、`name stream…`（名称行保留） |

## 保持不变（沿用既有文案，均已核对）

- 标题「搜索」、关闭「关闭搜索」、标签「名称 / 内容」、范围无障碍名「搜索范围」、占位符「搜索文件名或目录名 / 搜索文件内容」、空态「输入关键词，搜索文件名或目录名。/ 输入关键词，搜索文件内容。」。
- 内容无结果「没有找到匹配的内容。」；名称无结果「没有找到匹配的文件或目录。」；名称范围摘要「已找到 N 个结果 / 找到 N 个结果」。证据：`zero-hit completion…`、`name stream…`、`name done windowed (304 results)…`；截图 [12](final/12-name-streaming.png)、[13](final/13-name-windowed-done-304.png)、[26](final/26-zero-no-results.png)、[27](final/27-name-no-results.png)。
- 键盘提示「↑↓ 选择 · Enter 定位 / 打开 · Esc 关闭」；底部固定行「正在搜索…」；部分失败底部行「搜索失败，请重试。」+「重试」；整块失败「搜索失败，请重试。」+「重试」。证据：`content stream: fixed bottom loading row…`、`partial failure…`、`retry…`、`zero-hit failure…`；截图 [18](final/18-partial-failure.png)、[19](final/19-retry-streaming.png)、[28](final/28-zero-failure.png)、[29](final/29-zero-retry-streaming.png)。
- 行无障碍标签正常「打开 {完整路径} 第 {行号} 行」（与上一版一致）；`↑↓`、Enter、Esc、点击即中断、关闭/Esc/遮罩/路由保留记录、重开恢复不重搜、重试整体重来、无停止按钮、无“继续”、无“上次搜索”标签。证据：`click interrupt…`、`restore after jump…`、`restore (interrupted content…)…`、`restore (completed content)…`、`name restore…`、`keyboard in a windowed list…`。
- 名称范围：文件/目录行文案与无障碍标签不变（「打开 {path} 所在目录」/「打开 {path} 的上级目录」）、路径高亮、图标（draft/folder）、`data-gs-path`、点击定位父目录高亮（`mirador:dir-return` 由目标目录页消费后清除属正常）。检查 `name stream…`、`name done windowed…`、`name scope parent locate…`；截图 [17](final/17-name-parent-locate.png)。
- 失败/0 命中/重试/记录阶段文案：0 命中流式「已找到 0 条匹配」+ loading 行；0 完成才无结果；部分失败保留行 +「已找到 N 条匹配」+ 底部失败行；重试清空回「已找到 0 条匹配」并新流；中断记录「已找到 N 条匹配/个结果」无 loading 行；完成「找到 N 条匹配/个结果」；0 命中完成恢复无结果、0 命中失败恢复整块失败；流式中 0 不保存。证据：`zero-hit stream…`、`retry…`、`restore (interrupted content…)…`、`restore (completed content)…`、`name restore (interrupted)…`。

## 行为变化（非文案，已落地并核对）

- **行级流式**：内容范围每条匹配行一条结果，按 walk 发现顺序、文件内行号升序、命中即发；没有文件头/分组/展开；同一文件的行在扫描中连续出现（未来并行后行自带文件名+行号仍可读）。
- **搜索侧限制删除**：2MiB 读取上限、每文件 200 行、查询 100 字符、片段 240 字符截断全部取消；查询 130 字符命中（`long-query.txt`）、260 行文件全量命中、2.24MB 文件第 28002 行命中且保留 708 字符完整行；大文件分块流式解码；输入框 `maxlength` 已移除。证据：`API limits…`（4 项）、`big file UI…`、`long query UI…`；截图 [10](final/10-big-file-long-line.png)、[11](final/11-long-query-match.png)。
- **显示窗口**：行数据保留完整文本；单行最多约 280 字符（首个命中前 24 字符起、不截断命中、两端 `…` 省略）——仅展示窗口、不是搜索限制；完整行在点击源码页可见。证据：`big file UI…`（第 28002 行 708 字符 → 282 字符显示窗口 + 两侧省略号）。
- **窗口化（两个范围）**：固定行高 44px / 移动 48px；只渲染视口附近 ±6 行 + 选中行；`.gs-list.gs-flat-list` 高度 = total × 行高；追加只增 total/高度/计数（rAF 合并摘要与窗口更新），不重建未变窗口、不自动滚底；底部固定 loading 行不变；选中行始终在 DOM（键盘 ↑↓ 滚动可见 / 回绕）；名称文件/目录行视觉不变、无右侧列。证据：`windowed large result…`（3000 行只渲染 18–26 行）、`windowing follows scroll…`、`append while scrolled…`、`name done windowed…`；截图 [07](final/07-broad-windowed-1200.png)、[08](final/08-broad-windowed-done-3000.png)、[09](final/09-broad-windowed-last-selected.png)、[13](final/13-name-windowed-done-304.png)、[14](final/14-name-windowed-scrolled-304.png)。
- **打开侧**：未超 `--max-preview` 行仍 `#L<n>C<a>-<b>`（Markdown/HTML/XHTML `?raw=1`）+ 源码页 21px 范围高亮；超限行 `href` 为普通文件页（无 `?raw=1`/无 `#L`）、`locate:false`、`aria-label`/`title` 见上；点击按正常方式打开（轻量源码页顶部、无锚点/无高亮）；`--max-preview=0` 视为不限制仍定位。证据：`over --max-preview click…`、`under --max-preview row click…`、`jump target…`；截图 [21](final/21-source-range-highlight.png)、[32](final/32-locate-false-lightweight-top.png)、[33](final/33-locate-true-small-highlight.png)。

## 与原型清单的差异

- 原型清单的 4 个待确认点均按本文件确认落地：① 计数文案采用「已找到 N 条匹配 / 找到 N 条匹配」；② 右侧只显示文件名 + 行号，完整路径放 `title`/无障碍标签（不显示最短区分路径）；③ 单行省略 + 命中靠左可见（完整行文本保留在数据与源码页）；④ 去限制 + 超限打开另行处理（最终采用 `locate:false` + 普通文件页/轻量页顶部）。
- 原型用注入 DOM/虚拟列表 JS 展示方向；最终实现为真实行级 NDJSON 流 + 真实浏览器交互，且名称范围同样窗口化、两范围数据快照恢复、rAF 合并、超限打开模式与去限制均由 [final/build.mjs](final/build.mjs) 的 45 项检查验证。
