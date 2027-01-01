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

导出不受 trust/safe/open 门禁限制：服务端始终输出 `data-export-follow-links="1"`，客户端已无 `followLinks` 模式分支（`collectExportPages`/`buildStandaloneHtml` 无该参数，也不再读取 `data-export-follow-links`），始终递归跟随 root 内链接文档；root 外链接保留服务器绝对 URL，不抓取。页数/深度/预算限制与部分确认流程不变。

### 部分确认与反馈

只要有未内嵌内容（图片/样式/脚本/链接文档/音视频/预算）就弹出 `confirmPartialExport` 窗体：`role="dialog"`、`aria-modal="true"`、`aria-labelledby="export-confirm-title"`、`aria-describedby="export-confirm-subtitle export-confirm-message"`；标题「部分内容未内嵌」，副标题「有 <数量汇总>未内嵌<原因>。」，正文说明离线会缺失、可改用离线包并询问是否继续；**初始焦点在弹窗容器，不聚焦取消按钮，页面无按钮默认选中态**。有分组时显示分组标题（含路径数）、路径列表、限制提示（页数/深度/资源上限，当前值为 0 时写「不限制」）、每组帮助信息触发器（`role="note"`，悬停/聚焦打开 `role="tooltip"`，文本含原因/建议/诊断码，Esc 优先关闭 tip）、复制反馈按钮（`aria-label="复制反馈信息"`）以及取消/继续导出。无分组时只有取消与继续。

弹窗打开前会结束居中导出遮罩并禁用导出 HTML 按钮；取消/关闭/Esc/外点都不下载，继续才调用 `progress.start('写入文件')` 并写出 `文本/HTML` Blob（文件名 `safeName(name).html`）。复制反馈按钮进入 busy→copied/failed，成功显示「已复制」+ check 图标+`aria-label`，失败显示「复制失败」+ close 图标并 toast「复制失败，请重试」，3 秒后恢复。复制文本包含：标题、来源页面、每组「【标签】/原因/建议/诊断信息/未内嵌链接」、汇总与「导出设置：导出资源上限 …；导出最大页数 …；导出最大深度 …」。焦点陷阱由共享 `openModal` 提供：打开时焦点在弹窗容器（无按钮选中描边），Tab/Shift+Tab 在可聚焦子节点间循环；关闭后焦点回到 `#export-html`（按钮恢复可用后重试一次）。

分组标签与诊断：404 →「文档不存在或已移动」（HTTP 404；明确「与导出设置无关」）；401/403 →「没有访问权限」；5xx →「服务器暂时无法响应」；其他状态 →「链接暂时无法访问」；network →「网络连接失败」；missing-content →「页面中没有可导出的正文」；not-directory →「链接目标不是文档或目录」；page-limit →「超过单文件页数上限」；depth-limit →「超过导出深度上限」；budget →「超出导出资源上限」；只超预算而无对应链接分组时追加「部分资源超出导出资源上限」。副标题原因只写「超出导出大小上限」/「超过链接文档页数或深度限制」。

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
| 预算上限 | `--export-max-bytes 1` | 分组「超出导出资源上限（1）」/1 B 提示/反馈含 1 B；确认后仅根页 + 绝对链接 | 浏览器 |
| 不限制 | 三项上限均为 0 + 404 链接 | 复制反馈写「导出资源上限 不限制；导出最大页数 不限制；导出最大深度 不限制」 | 浏览器 |
| 确认弹窗生命周期 | 取消、Esc、外点、继续 | 默认焦点在弹窗容器（不聚焦取消按钮）；Tab 陷阱从首个可聚焦控件开始；确认前 0 下载；取消/Esc/外点 0 下载；继续 1 下载；Esc/取消回焦 `#export-html` | 浏览器 |
| 帮助 tip | 404 分组帮助触发器 | tooltip 含原因/建议/诊断码；Esc 先关 tip 再关弹窗 | 浏览器 |
| 复制反馈 | 成功/失败 | 标签/aria/图标切换；成功文本完整；失败 toast；3 秒回 idle | 浏览器 |
| 失败/完成/取消 | Blob 创建抛错；正常完成；导出中取消 | 失败 toast「导出失败，请重试」并恢复；完成移除居中遮罩；取消恢复按钮、不下载不提示（取消细节见 EXP-01） | 浏览器 |

## 验证映射

- 夹具：[`tests/fixtures/export/web/EXP-04/README.md`](../../../../tests/fixtures/export/web/EXP-04/README.md)，含 `doc.md`、`guide.md`、`deep/`、`sub/`、`page.html`、`issues.md`、`missing-only.md`、`chain*.md`、`plain` 等。
- 动态/拦截：403/500/418/网络/无正文/慢链接由 CDP Fetch 拦截（慢链接最终 200 成功）；404 与非目录用真实服务；导出文件写入临时目录用 `file://` 打开。
- 单元：`tests/unit_export.rs::web::exp_04_standalone_recursion_confirm`，覆盖夹具服务端路由（Markdown 预览/raw/download/目录/HTML 页与缺失页）、内部查询标记与无扩展名文件不被当作目录。
- 跨层契约：[`tests/check-source-contracts.mjs`](../../../../tests/check-source-contracts.mjs) 的 EXP-04 组（A7 收敛后 2 项）只固定跨层请求标记：内部查询标记 `raw/download/view/__mirador` 与 Markdown 递归抓取的 `__mirador=export`（与服务端 `file_service.rs` 导出入口和内部标记对齐）。trust 分支移除、链接分类/同源目录判定/跨源与锚点保留、`#pN-<anchor>` 页哈希、`missing-content`/`not-directory`/`network`/`budget` 诊断、depth/page 上限、确认弹窗标题/正文/副标题原因/按钮/复制反馈与 7 个问题分组标签由 EXP-04 浏览器场景（含 7 类失败链接组、复制反馈、焦点容器与 Tab 陷阱）覆盖。
- 集成：`tests/integration/export/web.mjs` 的 `EXP-04`（`_web-04.mjs`），真实二进制与 Chrome 的递归、锚点/历史/深链、弹窗键盘/焦点/复制、限制服务和失败状态。
- 实现入口：[`web/src/islands/export/standalone.ts`](../../../../web/src/islands/export/standalone.ts)（`collectExportPages`）、[`web/src/islands/export/confirm.ts`](../../../../web/src/islands/export/confirm.ts)（`exportIssuesMessage`、`buildExportLinkIssueGroups`、`confirmPartialExport`）、[`web/src/islands/export/assets.ts`](../../../../web/src/islands/export/assets.ts)（`parseDocLink`、`collectDocLinks`、`rewriteDocLinks`、`fetchLinkedDoc`、`buildDirectoryArticle`）、[`web/src/islands/export/embed.ts`](../../../../web/src/islands/export/embed.ts)（`exportRuntimeScript`、导航脚本）、[`web/src/islands/export/run.ts`](../../../../web/src/islands/export/run.ts)。

## 已知边界

- 帮助 tip 的延迟关闭为 160ms：快速在两个 `.export-confirm-info` 间切换时，旧 tip 的层可能短暂留在栈顶。实测 Tab 到 info-1 后立刻聚焦 info-0 再按 Esc，会先关闭旧的 info-1（info-0 仍开），需要再按一次 Esc 才关当前 tip；单 tip 场景（UI-09 与本文主流程）第一次 Esc 只关 tip、第二次关弹窗。集成在验证 Esc 前先点击弹窗标题区关闭旧 tip。
- `not-directory` 的路径按目录键归一化为 `/plain/`，但导出文件中链接仍是 `http://host/plain`（无尾斜杠）；复制反馈与分组里显示的是归一化键。
- 递归去重会合并同一文档的不同片段链接（如 `guide.md` 与 `guide.md#details` 共用一个页面 id），只在实际目标页内生成对应 `#pN-anchor`。
- 没有固定抓取超时：慢链接一直等待，用户可通过居中导出遮罩「取消」中止（取消不记问题、不弹确认、不下载）；等待期间进度 detail 显示当前链接路径。
- 页数/深度/预算都触发时，副标题原因会合并成「超出导出大小上限，超过链接文档页数或深度限制」；不同原因的分组仍各自显示。`0` 仅在反馈与提示中显示为「不限制」；对应上限不会触发。
- HTML 页内脚本在每次切入该页时重新执行（通过重建 `<script>`），因此多次前进/后退会重复脚本副作用；这是运行时按原行为恢复脚本的结果。
- 导出前检查不到 `#export-html` 按钮被禁用或不存在时，`confirmPartialExport` 的 `returnFocus` 为空，关闭后不回焦；常规从按钮发起时回焦到按钮（按钮恢复可用后重试）。
- BFS/去重/循环安全、目录正文重建、运行时页面切换/历史/深链、焦点陷阱、帮助 tip、复制反馈文本和确认后下载由浏览器集成覆盖；`collectExportPages`/`parseRoute`/`showHtml`/`showMarkdown` 等内部函数与分支字面量不再逐字断言。问题分组的长段原因/建议/诊断格式由集成反馈文本断言与脚本中的分组标签/诊断原因共同固定。
