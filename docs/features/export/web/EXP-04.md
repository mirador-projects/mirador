---
id: EXP-04
fixture: tests/fixtures/export/web/EXP-04
unit: tests/unit_export.rs::web::exp_04_standalone_recursion_confirm
integration: tests/integration/export/web.mjs
---

# EXP-04 单文件 HTML：链接文档递归、部分确认与复制反馈

## 行为

### 递归收集

`collectExportPages` 从根页出发按 BFS 收集链接文档：根页 id=1；同源 `.md/.markdown/.html/.htm` 与目录（尾斜杠或末段无扩展名，根 `/` 除外）进入队列；键是解码后的 pathname，去重/防循环；每个文档的片段（`#anchor`）只用于生成目标页锚点，不产生新页。抓取 Markdown 时自动加 `?__mirador=export`，HTML 页直接抓取，目录页从 `body[data-page="dir"]` 的 `.dir-row a.nm` 重建为 Markdown 列表（标题为目录名）。`?raw=1`、`?download=1`、`?view=1`、`?__mirador=`、根 `/`、跨源 URL 与非文档扩展名视为保留链接，不抓取并改写为绝对 URL。单页最多 200 篇、深度 16（默认值；`0` 表示不限制），超限时记录 `page-limit`/`depth-limit` 并 `limitReached`。

链接失败原因：HTTP 非 2xx（`http` + 状态）、网络/解析异常（`network`）、Markdown 响应无 `.markdown-body`（`missing-content`）、目录链接返回的页面 `body[data-page]` 不是 `dir`（`not-directory`）、预留预算失败（`budget`）；**没有固定抓取超时**，慢速链接会一直等待，导出可随时取消（取消不记录问题、不弹确认、不下载）。每项带归一化路径（目录键带尾斜杠，如 `/plain/`），按原因分组。嵌套 HTML 页的 head/body/脚本、锚点与切回 Markdown 的行为见 EXP-03。

导出不受 trust/safe/open 门禁限制：客户端无 `followLinks` 模式分支（`collectExportPages`/`buildStandaloneHtml` 无该参数），始终递归跟随 root 内链接文档；root 外链接保留服务器绝对 URL，不抓取。页面已不再输出 `data-export-follow-links`，前端也不读取。页数/深度/预算限制与部分确认流程不变。

### 部分确认与反馈（2B：跳过并导出 + 逐项分组）

只要有未内嵌内容（图片/样式/脚本/链接文档/音视频与 iframe 等嵌入内容/字体/预算）就弹出 `confirmPartialExport` 窗体：`role="dialog"`、`aria-modal="true"`、`aria-labelledby="export-confirm-title"`、`aria-describedby="export-confirm-subtitle export-confirm-message"`；标题「部分内容未内嵌」；副标题「有 <数量汇总>未内嵌<原因>。」，数量汇总固定按「图片、样式资源、脚本、链接文档、媒体或嵌入内容（仅音视频时写「音视频」）、字体资源」顺序（如「有 2 张图片、1 个脚本、1 篇链接文档未内嵌。」）；正文为已批准文案「继续导出会跳过未内嵌内容并保留原地址，离线打开会缺失；也可改用导出离线包。仍要继续吗？」；**初始焦点在弹窗容器，不聚焦取消按钮，页面无按钮默认选中态**。有分组时显示分组标题（含条目数）、路径列表、限制提示（页数/深度/资源上限，当前值为 0 时写「不限制」）、每组帮助信息触发器（`role="note"`，悬停/聚焦打开 `role="tooltip"`，文本含原因/建议/诊断码，Esc 优先关闭 tip）、复制反馈按钮（`aria-label="复制反馈信息"`）、取消与「跳过并导出」（`#export-confirm-continue`）。无分组时只有取消与跳过并导出（无复制反馈按钮）。PNG 缺图弹窗保持原样（标题「部分图片未能加载」、按钮「继续导出」、`未能加载的图片（N）` 分组与既有帮助文案不变）。

**逐项分组与顺序**：图片/样式资源/脚本分组 → 既有链接文档分组（含页数/深度/预算） → 媒体或 iframe 分组 → 字体分组 → 资源预算分组（`部分资源超出导出资源上限`）。新分组固定标题为「未能内嵌的图片（N）」「未能内嵌的样式资源（N）」「未能内嵌的脚本（N）」「无法离线内嵌的媒体或 iframe（N）」「未能内嵌的字体（N）」，组内按出现顺序列出每个失败项的路径（不截断；资源组按条目计数，不做去重合并，标题计数与汇总计数一致）。图片/样式/脚本/媒体或 iframe/字体分组的帮助文案分别为：

- 图片：原因「导出时无法读取或内嵌这些图片。」/ 建议「请检查图片地址是否可以访问；继续导出会跳过这些图片并保留原地址。」
- 样式资源：原因「导出时无法读取或内嵌这些样式资源。」/ 建议「请检查样式资源地址是否可以访问；继续导出会跳过这些样式并保留原地址。」
- 脚本：原因「这些脚本无法在单文件 HTML 中内嵌（例如模块脚本、非 JavaScript 脚本或读取失败）。」/ 建议「请确认脚本类型与地址；继续导出会跳过这些脚本并保留原地址。」
- 媒体或 iframe：原因「音视频、iframe、frame、object、embed 等外部内容无法在单文件 HTML 中离线内嵌。」/ 建议「请改为普通链接或移除后重试；继续导出会保留原地址。」
- 字体：原因「导出时无法读取或内嵌正文所需的字体。」/ 建议「请检查字体资源是否可以访问；继续导出会改用系统字体显示。」

**记录与归因**：`ExportIssues` 除计数汇总（`images/styles/scripts/pages/media/embeds/fonts`、`budgetExceeded`、`limitReached`）外，保存逐项 `resourceIssues`（`kind`/`path`/`reason`/`advice`/`code`，必要时标记 `budget`）与 `linkIssues`；失败发生在 embed/images/css/fonts/resources/docs 各处时立即记录，不截断路径。**预算导致失败不重复归因**：因字节预算被拒的图片/样式/脚本记录 `budget:true`，只进入 `部分资源超出导出资源上限（N）` 分组（带 `未内嵌内容：` 路径），不再出现在对应的图片/样式/脚本分组；副标题仍按类型计数并带「（超出导出大小上限）」，与既有行为一致。链接文档预算失败仍归入 `超出导出资源上限（N）` 链接分组（`未内嵌链接：`）。预算超限但没有具体资源/链接记录时保留无路径的「部分资源超出导出资源上限」兜底分组。

**媒体/iframe 与字体**：`audio`/`video`（含子 `source`/`track` 与 `poster` 路径回退）与 `iframe`/`frame`/`object`/`embed` 都记录为未内嵌项；仅音视频时副标题写「N 个音视频」，存在 iframe/frame/object/embed 时统一写「N 个媒体或嵌入内容」；分组标题固定「无法离线内嵌的媒体或 iframe（N）」。字体只内嵌正文所需的 Roboto 正体/斜体/Mono；任一必需字体资源加载失败时记录对应资源名（如 `roboto-latin-wght-normal.woff2`）到字体分组，导出继续并回退系统字体（正体缺失时不输出任何 `@font-face`）。

弹窗打开前会结束居中导出遮罩并禁用导出 HTML 按钮：`run.end()` 先同步 `flush()` 待绘制的最新一帧（构建完成时约 90%「组装文件」）再关闭遮罩并清理待绘制定时器；点击「跳过并导出」后调用 `progress.start('写入文件')` 重新显示遮罩时沿用同一导出运行的 `lastValue`（构建完成时约 0.9），因此恢复显示约 90% 而不是从 0% 重来；取消/关闭/Esc/外点都不下载、不重开遮罩。每次全新导出创建新的进度闭包，仍从 0% 开始。进度显示沿用 EXP-02 的 80ms 合并、确定进度单调与 detail 单行截断（≤72 码点 + `…`），路径与阶段权重算法、文案不变。点击「跳过并导出」最终写出 `文本/HTML` Blob（文件名 `safeName(name).html`），未内嵌内容保留原地址。复制反馈按钮进入 busy→copied/failed，成功显示「已复制」+ check 图标+`aria-label`，失败显示「复制失败」+ close 图标并 toast「复制失败，请重试」，3 秒后恢复。复制文本首行保持「单文件 HTML 导出未内嵌内容反馈」，包含来源页面、每组「【标签】/原因/建议/诊断信息/路径」、未内嵌汇总与「导出设置：导出资源上限 …；导出最大页数 …；导出最大深度 …」；**路径标签**：链接文档分组用「未内嵌链接：」，图片/样式/脚本/媒体或 iframe/字体及资源预算等新增内容分组用「未内嵌内容：」。焦点陷阱由共享 `openModal` 提供：打开时焦点在弹窗容器（无按钮选中描边），Tab/Shift+Tab 在可聚焦子节点间循环；关闭后焦点回到 `#export-html`（按钮恢复可用后重试一次）。

分组标签与诊断（链接文档）：404 →「文档不存在或已移动」（HTTP 404；明确「与导出设置无关」）；401/403 →「没有访问权限」；5xx →「服务器暂时无法响应」；其他状态 →「链接暂时无法访问」；network →「网络连接失败」；missing-content →「页面中没有可导出的正文」；not-directory →「链接目标不是文档或目录」；page-limit →「超过单文件页数上限」；depth-limit →「超过导出深度上限」；budget →「超出导出资源上限」。副标题原因只写「超出导出大小上限」/「超过链接文档页数或深度限制」。帮助 tip 由共享 `ui/help-surface` 统一管理：同一时刻只开一个、170ms 隐藏宽限、层栈/Esc/外点/选区保护；快速在两个 `.export-confirm-info` 间切换时旧 tip 立即关闭，第一次 Esc 关闭当前 tip、第二次 Esc 关闭弹窗（既有旧层残留边界已修复）。

### 导出文件的运行时

导出文档内联 `__MIRADOR_PAGES_LIST`：根 Markdown 页 html 为空，其余页保存改写后的完整 HTML。路由为 `#p<id>` 与 `#p<id>-<encodeURIComponent(anchor)>`；`hashchange` 驱动页面切换、后退/前进与深链。切到非根 Markdown 页或 HTML 页时替换根/正文、重新挂载脚本并滚动到锚点；切回根页恢复初始 head/body。导出文件以 `no-export-js` 起始并在脚本启动时移除；根页正文可读。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 递归与去重 | `doc.md` 链接引导/深层/目录/HTML/重复链接/回链 | 7 页（6 Markdown + 1 HTML）；Markdown 抓取带 `?__mirador=export`；raw/download/view/root/text/外链不抓取 | 浏览器 |
| 链接映射 | `file://` 导出根 | 文档 `#pN`；`guide.md#details`→`#p2-details`；HTML 页 `#p6-section`；根锚点 `#p1-root-section`；保留链接绝对 | 浏览器 |
| 页内/跨页锚点 | 点击 `#p1-root-section`、`#p2-details` | 目标滚动进视口；页面切换正确 | 浏览器 |
| HTML 页切换/历史 | 根→HTML→Markdown→后退→后退；深链 `#p6-section`→`#p1` | 标题/body class/脚本/CSS 恢复；历史与深链正确；切回根恢复 title=doc | 浏览器 |
| 零外部请求 | 干净导出文件 `file://` | 仅 file:/data: 请求 | 浏览器 |
| 404 分组 | `missing-a.md`、`missing-b.md` | 同组两条路径；HTTP 404；原因不归咎导出设置 | 浏览器 |
| 状态分组 | 403、500、418、网络失败、200 无正文；慢链接被拦截 | 对应标签/建议/诊断码；按首次出现顺序分组；慢链接最终成功时正常内嵌、不出现超时分组 | 浏览器 |
| 非目录 | 无扩展名普通文件 `plain` | 归入「链接目标不是文档或目录」，路径 `/plain/` | 浏览器 |
| 页数上限 | `--export-max-pages 1` + `chain.md` | 分组「超过单文件页数上限（1）」/路径 `/chain3.md`/提示「当前 1」；确认后 2 页 + 绝对链接 | 浏览器 |
| 深度上限 | `--export-max-depth 1` | 分组「超过导出深度上限（1）」/提示「当前 1」；取消不下载、回焦 | 浏览器 |
| 预算上限 | `--export-max-bytes 1` | 链接预算：分组「超出导出资源上限（1）」/1 B 提示/反馈含 1 B，路径标签「未内嵌链接：」；资源预算（图片等）：分组「部分资源超出导出资源上限（N）」/路径/「未内嵌内容：」，不重复出现在类型分组；确认后仅根页 + 绝对链接 | 浏览器 + 纯函数 |
| 逐项新分组 | 缺失图片/样式/脚本/媒体或 iframe/字体 | 固定标题「未能内嵌的图片（N）」「未能内嵌的样式资源（N）」「未能内嵌的脚本（N）」「无法离线内嵌的媒体或 iframe（N）」「未能内嵌的字体（N）」；按出现顺序列路径，标题数与汇总一致；帮助/反馈文案与已批准清单一致；字体失败导出回退系统字体 | 浏览器（EXP-03）+ 纯函数 |
| 副标题与路径标签 | 混合图片/样式/脚本/链接文档/音视频/iframe/字体 | 副标题按固定顺序与量词汇总（图片、样式资源、脚本、链接文档、仅音视频写「音视频」否则「媒体或嵌入内容」、字体资源）；链接组路径标签「未内嵌链接：」，其余内容组「未内嵌内容：」 | 纯函数 + 浏览器 |
| 不限制 | 三项上限均为 0 + 404 链接 | 复制反馈写「导出资源上限 不限制；导出最大页数 不限制；导出最大深度 不限制」 | 浏览器 |
| 确认弹窗生命周期 | 取消、Esc、外点、跳过并导出 | 默认焦点在弹窗容器（不聚焦取消按钮）；Tab 陷阱从首个可聚焦控件开始；动作顺序为复制反馈信息/取消/「跳过并导出」；确认前 0 下载；取消/Esc/外点 0 下载；「跳过并导出」1 下载；Esc/取消回焦 `#export-html` | 浏览器 |
| 确认后恢复进度 | `missing-only.md` 挂起 `/missing-a.md?__mirador=export` 请求，确认前停在「收集链接文档（0 篇）：/missing-a.md」约 13%；点「跳过并导出」 | 确认前遮罩 `aria-valuenow` > 0；弹窗打开时遮罩已关闭；确认后重新出现的遮罩 `aria-valuenow` 非 0 且 ≥ 确认前（沿用 `lastValue=0.9`，约 90%），message「正在导出… 90%」、detail「写入文件」；下载一次并关闭遮罩；全新导出的首个遮罩为 0%「打包文件」 | 浏览器 |
| 帮助 tip | 404 分组帮助触发器；快速在 info-0/info-1 间切换 | tooltip 含原因/建议/诊断码；同一时刻只有一个 tip 打开；第一次 Esc 关闭当前 tip、第二次关弹窗；旧层不残留 | 浏览器 |
| 复制反馈 | 成功/失败 | 标签/aria/图标切换；成功文本完整；失败 toast；3 秒回 idle | 浏览器 |
| 失败/完成/取消 | Blob 创建抛错；正常完成；导出中取消 | 失败 toast「导出失败，请重试」并恢复；完成移除居中遮罩；取消恢复按钮、不下载不提示（取消细节见 EXP-01） | 浏览器 |

## 验证映射

- 夹具：[`tests/fixtures/export/web/EXP-04/README.md`](../../../../tests/fixtures/export/web/EXP-04/README.md)，含 `doc.md`、`guide.md`、`deep/`、`sub/`、`page.html`、`issues.md`、`missing-only.md`、`chain*.md`、`plain` 等。
- 动态/拦截：403/500/418/网络/无正文/慢链接由 CDP Fetch 拦截（慢链接最终 200 成功）；404 与非目录用真实服务；导出文件写入临时目录用 `file://` 打开。确认恢复进度场景在确认前暂停 `/missing-a.md?__mirador=export` 请求并记录 `aria-valuenow`，用页面内 MutationObserver 捕获确认后同一任务链内出现又移除的遮罩节点，断言恢复值非 0 且不小于确认前值。
- 单元：`tests/unit_export.rs::web::exp_04_standalone_recursion_confirm`，覆盖夹具服务端路由（Markdown 预览/raw/download/目录/HTML 页与缺失页）、内部查询标记与无扩展名文件不被当作目录。
- 跨层契约：[`tests/check-source-contracts.mjs`](../../../../tests/check-source-contracts.mjs) 的 EXP-04 组（A7 收敛后 2 项）只固定跨层请求标记：内部查询标记 `raw/download/view/__mirador` 与 Markdown 递归抓取的 `__mirador=export`（与服务端 `file_service.rs` 导出入口和内部标记对齐）。trust 分支移除、链接分类/同源目录判定/跨源与锚点保留、`#pN-<anchor>` 页哈希、`missing-content`/`not-directory`/`network`/`budget` 诊断、depth/page 上限、确认弹窗标题/正文/副标题原因/按钮/复制反馈与 7 个问题分组标签由 EXP-04 浏览器场景（含 7 类失败链接组、复制反馈、焦点容器与 Tab 陷阱）覆盖。
- 集成：`tests/integration/export/web.mjs` 的 `EXP-04`（`_web-04.mjs`），真实二进制与 Chrome 的递归、锚点/历史/深链、弹窗键盘/焦点/复制（含快速切换帮助 tip）、限制服务和失败状态、缺失导出触发器时的 `returnFocus` 行为；`_web-04.mjs` 另调用 `_web-progress.mjs::runConfirmResumeProgress` 验证确认后遮罩从当前进度（约 90%）恢复而非归零、全新导出从 0% 开始；`_web-pure.mjs::assertExportLinksPure` 以真实 `links.ts` 验证链接 key 归一化（百分号解码、目录尾斜杠、根链接、内部查询标记、页哈希）；`assertExportIssuesPure` 验证副标题顺序、分组标题/路径/帮助文案、路径标签、预算归因与复制反馈文本；EXP-03 的 `_web-03.mjs` 覆盖图片/样式/脚本/媒体或 iframe/字体分组的真实浏览器场景。
- 实现入口：[`web/src/islands/export/standalone.ts`](../../../../web/src/islands/export/standalone.ts)（`buildStandaloneHtml`、`embedPageResources`）、[`web/src/islands/export/docs.ts`](../../../../web/src/islands/export/docs.ts)（`collectExportPages`、`fetchLinkedDoc`、`buildDirectoryArticle`、`serializeHtmlDocument`）、[`web/src/islands/export/links.ts`](../../../../web/src/islands/export/links.ts)（`parseDocLink`、`collectDocLinks`、`rewriteDocLinks`、`pageHash`）、[`web/src/islands/export/issues.ts`](../../../../web/src/islands/export/issues.ts)（`ExportIssues`、逐项记录与已批准文案表）、[`web/src/islands/export/issue-groups.ts`](../../../../web/src/islands/export/issue-groups.ts)（`exportIssuesMessage`、`buildExportLinkIssueGroups`、分组/副标题/反馈构建）、[`web/src/islands/export/confirm.ts`](../../../../web/src/islands/export/confirm.ts)（`confirmPartialExport`、`confirmMissingImages`、`dismissExportConfirm`）、[`web/src/islands/export/runtime.ts`](../../../../web/src/islands/export/runtime.ts)（`exportRuntimeScript`、复制/导航脚本）、[`web/src/islands/export/run.ts`](../../../../web/src/islands/export/run.ts)。

## 行为边界

- 帮助 tip 由共享 `ui/help-surface` 协调：隐藏宽限统一 170ms，同一时刻只开一个；快速在两个 `.export-confirm-info` 间切换时旧 tip 立即关闭，不再残留旧层，第一次 Esc 关闭当前 tip、第二次 Esc 关闭弹窗。单 tip 场景（UI-09 与本文主流程）行为相同。
- `not-directory` 的路径按目录键归一化为 `/plain/`，但导出文件中链接仍是 `http://host/plain`（无尾斜杠）；复制反馈与分组里显示的是归一化键。
- 递归去重会合并同一文档的不同片段链接（如 `guide.md` 与 `guide.md#details` 共用一个页面 id），只在实际目标页内生成对应 `#pN-anchor`。
- 没有固定抓取超时：慢链接一直等待，用户可通过居中导出遮罩「取消」中止（取消不记问题、不弹确认、不下载）；等待期间进度 detail 显示当前链接路径。
- 确认后恢复的遮罩与下载/`finish()` 在同一个任务链内完成（`run.start('写入文件')` → 0.94 更新 → 下载 → `finish()`），常规 CDP 轮询可能采样不到该瞬态遮罩；集成用页面内 MutationObserver 捕获新增遮罩节点上的 `aria-valuenow`/message/detail。确认前 DOM 可见进度取决于最后一次 80ms 落帧（可能低于内部 `lastValue`），因此断言恢复后的值非 0 且 ≥ 确认前可见值，而非要求与确认前严格相等；`run.start` 之后的 0.94 更新会经 `finish()` 的 `flush()` 在遮罩移除前同步写出，但同一任务内即关闭，外部采样不到。
- 页数/深度/预算都触发时，副标题原因会合并成「超出导出大小上限，超过链接文档页数或深度限制」；不同原因的分组仍各自显示。`0` 仅在反馈与提示中显示为「不限制」；对应上限不会触发。
- HTML 页内脚本在每次切入该页时重新执行（通过重建 `<script>`），因此多次前进/后退会重复脚本副作用；这是运行时按原行为恢复脚本的结果。
- 导出前检查不到 `#export-html` 按钮被禁用或不存在时，`confirmPartialExport` 的 `returnFocus` 为空，关闭后不回焦；常规从按钮发起时回焦到按钮（按钮恢复可用后重试一次）。集成分别覆盖常规回焦与触发器被移除后关闭不恢复已移除控件。
- BFS/去重/循环安全、目录正文重建、运行时页面切换/历史/深链、焦点陷阱、帮助 tip、复制反馈文本和确认后下载由浏览器集成覆盖；`collectExportPages`/`parseRoute`/`showHtml`/`showMarkdown` 等内部函数与分支字面量不再逐字断言。问题分组的长段原因/建议/诊断格式由集成反馈文本断言与脚本中的分组标签/诊断原因共同固定。
