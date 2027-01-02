---
id: EXP-02
fixture: tests/fixtures/export/web/EXP-02
unit: tests/unit_export.rs::web::exp_02_png_pdf_print_styles
integration: tests/integration/export/web.mjs
---

# EXP-02 PNG/PDF 导出与打印样式

## 行为

### PNG

点击 `#export-png` 后，`renderCanvas` 先等待 `document.fonts.ready`，再按共享 `table-layout` 规则重算表格列宽并等待正文内图片（加载完成/失败才结束；**没有固定超时**，可随时取消；进度 detail 在等待时显示 `等待图片：<图片 src/alt>（i/n）`）。有未加载图片时先关闭导出遮罩并弹出「部分图片未能加载」确认弹窗（列出图片路径），取消不下载、继续才生成 PNG。随后克隆 `.markdown-body`、移除代码复制条/媒体预览/回顶节点、把已加载图片重画为 PNG data URI，并在隐藏容器里测量克隆体高度。表格实际宽度超过正文时，`expandTablesForImage` 把画布加宽到「表格宽 + 正文左右内边距」，正文文字宽度不变，整张表完整进入图片而不裁掉溢出列。缩放系数取 `floor(min(MAX_SCALE=2, 16000/宽, 16000/高, sqrt(120000000/(宽×高))) × 2)/2`：常规文档 2x；高度 8k–16k 时降为 1.5x 或 1x；小于 1 时抛「文档过长」，按钮提示「文档太长，请改用导出 PDF」，不下载。PNG 始终使用浅色 token 与白色背景（`#ffffff`；深色页面也一样），但色板取当前 `resolvedPalette()`，因此深色页面 + moss 色板导出的 PNG 仍使用浅色 moss 主色（实测像素 `rgb(47,106,67)`）。

渲染时先把 `@font-face` 换成当前正文实际需要的 Roboto 子集（正体、斜体、Mono），再把收集到的 `collectCss()` 与克隆体包进 `foreignObject` SVG，经 `Image` 载入后画到 canvas；`canvas.toBlob('image/png')` 生成 Blob。下载文件名是 `safeName(data-export-name).png`（去掉 `\/:*?"<>|` 与控制字符，保留 CJK/空格，空名回退 `document`）。完成后 `flashDone` 给按钮加 `is-done`、切成 check 图标并禁用 500ms，期间再次点击不会重复导出；随后恢复原图标与可用状态。导出使用居中全屏遮罩（`data-dock` 不存在、铺满 scrim 并挡住页面点击），随阶段更新「正在导出… N%」与 `准备导出/等待图片/复制正文/测量高度/收集样式/绘制画布/排版分页/编码图片`，卡片右侧有「取消」按钮但不默认聚焦；取消会 abort 在途图片等待/请求、关闭遮罩、恢复按钮，不下载、不弹失败提示，可立即重试。完成或失败后移除遮罩并恢复按钮。

导出进度由 `createExportProgress` 统一报告（PNG、单文件 HTML 共用同一报告器；离线包复用同一遮罩与样式；显示层规范化与合并由 `progress.ts` 与 `run.ts` 实现）：详情文字先折叠空白并 trim；出现内联 data URI 时从 `data:` 起折叠为 `data:…`（data URI 负载与前缀不进入进度卡片 DOM），再按 Unicode 码点最多保留 72 字符（`PROGRESS_DETAIL_MAX_CHARS=72`），超出截断并在末尾加 `…`；长路径资源不会原样写入 DOM（截断为 ≤72 码点，或在 80ms 合并窗口内被后续更新覆盖）。进度更新约每 80ms（`PROGRESS_MIN_INTERVAL_MS=80`）合并一次：中间事件只保留最新待绘制状态，定时器到点最多绘制一次；`start()` 与确定/不确定模式切换立即绘制；只在 message、detail、进度值或模式变化时写 DOM。确定进度单调不回退，message 为「正在导出… N%」或不确定「正在导出…」，detail 为规范化后的阶段/资源标签；确认弹窗后 `start()` 恢复遮罩沿用上次进度值而非从 0% 重来（全新导出仍从 0 开始）；`end()`/`finish()` 关闭遮罩前先同步写出待绘制的最新一帧再清理定时器并移除遮罩。路径与阶段权重算法、文案均未改变。`.loading-detail` 固定单行（`min-height:18px`、`white-space:nowrap`、`overflow:hidden`、`text-overflow:ellipsis`，不再 `overflow-wrap:anywhere`），detail 文本长短变化时卡片高度与进度条位置保持稳定；离线包仍是不确定进度单次更新与固定 detail「生成离线包」（见 EXP-05）。

`--export-max-bytes` 等上限仅影响单文件 HTML/离线包，不影响 PNG/PDF 的生成；PNG 不会修改页面。

### PDF 与打印

`#export-pdf` 直接调用 `window.print()`，由浏览器打印；`@media print` 隐藏顶栏、面包屑、导航、页头/岛头、TOC（轨/内联/浮岛）、媒体预览、回顶、代码条、滚动条、查找面板与 loading 遮罩，强制 `color-scheme: light`、白底与浅色 token（即使屏幕是深色主题 + moss 色板），保留正文的标题、段落、列表、引用、代码、图片与表格。打印下 `pre,blockquote,table,img` 与 `tr/li` 避免跨页拆分（表格本身可拆，`tr` 不拆），标题 `break-after: avoid`；宽表用固定布局 `table-layout: fixed`、`min-width: 0`、`white-space: normal`、`overflow-wrap: anywhere`、`word-break: break-word`，`.table-scroll` 溢出可见，并重置运行时写入的 `col`/`th`/`td` 宽度，长 JDBC URL 折行且不裁列；页面边距 `@page { margin: 16mm 14mm }`。表格打印规则与预览/离线导出共用 [`tables.css`](../../../../web/src/styles/tables.css)。目录、错误页打印时同样隐藏外壳并保留各自内容（目录行、错误标题与建议）。`Page.printToPDF` 输出 `%PDF-`。

无 JS 降级已移除：导出动作不再由 `html.no-js` CSS 隐藏，禁用脚本时导出入口不在保证范围。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| PNG 2x + 白底 + 当前色板 | 深色 + moss 页面，注入 moss 主色块与红色图片 | 下载 `doc.png`（PNG 魔数）；宽 2×正文；角像素白；色块像素 `rgb(47,106,67)`；红图像素存在 | 浏览器 |
| PNG 文件名 | `导出 笔记.md` | 下载名 `导出 笔记.png` | 浏览器 |
| 慢图等待与取消 | 注入被暂停的 `slow.png`，保持超过 3 秒后点「取消」，再重试 | 居中遮罩、`等待图片：/slow.png（2/2）` 4%、按钮禁用、打印下隐藏；超过 3 秒仍在等待且 0 下载；取消后遮罩移除、0 下载、无 toast、按钮恢复；重试完成 `doc.png` | 浏览器 |
| 图片加载失败 | `media.md` 的 2 张缺失图片 | 弹「部分图片未能加载」确认：标题/副标题/正文、分组「未能加载的图片（2）」列出两条 `missing.png`、默认焦点在弹窗容器、无复制按钮、遮罩已关闭、0 下载；取消 0 下载无 toast；继续下载 `media.png` 无 toast | 浏览器 |
| 长文档缩降级 | 临时生成 `mid.md`(≈8k 高)/`tall.md`(≈11k 高) | 1.5x / 1x；宽高不超过 16000；PNG 仍有效 | 浏览器 |
| 超长失败 | 临时生成 `huge.md`(≈55k 高) | toast「文档太长，请改用导出 PDF」；无下载；按钮恢复 | 浏览器 |
| 常量与算法 | 源码与行为 | `MAX_SIDE=16000`、`MAX_AREA=120000000`、`MAX_SCALE=2`、`DONE_MS=500`；无 `IMAGE_WAIT_MS`/`EXPORT_FETCH_TIMEOUT_MS`；`floor(limit*2)/2`、`<1` 抛错；PNG 2x/降级/失败与图片重绘结果由浏览器验证 | 跨层契约脚本 + 浏览器 |
| PNG 宽表完整展示 | `wide-table.md`（12 列，实际宽 > 正文） | 导出前重算列宽；画布宽度超过正文 2×，右侧扩展区域有表格内容；不裁列 | 浏览器 |
| done 锁 | PNG / 单文件 HTML | 完成后 `is-done` + disabled + check；约 500ms 后恢复；锁内点击不重复下载 | 浏览器 |
| 居中导出遮罩 | PNG / 单文件 HTML | 全屏 scrim + 居中卡片、场景 export、阶段文案、进度、取消按钮（不默认聚焦、按钮不自动选中）；完成后移除、按钮恢复 | 浏览器 |
| 阶段与进度 | PNG 完整导出（挂起页面追加的真实图片 `anim.gif` 请求保证 4%/等待图片落帧；延迟 `canvas.toBlob` 回调让 90%/编码图片 在遮罩可见期间落帧；关闭遮罩前另行写出最新待帧） | detail 含 `等待图片：<图片>` 与精确的 `编码图片`（均 ≤72 码点）、`aria-valuenow` 单调不回退、出现 4 与 ≥50、无底部 dock；释放后图片真实加载并完成导出 | 浏览器 |
| 单文件长明细与布局稳定 | 临时生成含 4 张长路径图片（标签 >72 码点）与 1 张内联 data URI 图片的 `progress-long.md`；CDP Fetch 逐张暂停图片请求，随后挂起 tablelayout 请求 | detail 全部 ≤72 码点，长路径 detail 以 `…` 结尾且保留资源前缀；data URI 标签折叠为 `data:…`（本场景中该资源更新被 80ms 合并跳过），完整 data URI/base64 不进入详情；`aria-valuenow` 只增不减（0→36→86）；长/短 detail 切换时 `.loading-card`/`.loading-progress` 的 top 与高度漂移 ≤1px、detail 高度约 18px；`.loading-detail` 计算样式为 nowrap/ellipsis/hidden/18px 且非 anywhere 折行 | 浏览器 |
| 进度合并/截断/单调常量 | 源码与行为 | 跨层契约只固定 `PROGRESS_MIN_INTERVAL_MS=80` 与 `PROGRESS_DETAIL_MAX_CHARS=72`；`progressDetail`（空白折叠、data URI 折叠为 `data:…`、72 码点截断）与 `progressMessage` 由 `_web-pure.mjs` 执行真实 TS 模块断言；合并、单调、确认后不归零、关闭前写出最新帧与 `.loading-detail` 单行省略由浏览器断言；不改变路径与阶段权重算法与文案 | 跨层契约脚本 + 纯函数 + 浏览器 |
| PDF 按钮 | 点击 `#export-pdf` | `window.print()` 被调用一次 | 浏览器 |
| 打印外壳 | 文档页 print 媒体 | 隐藏 topbar/面包屑/导航/TOC/岛头/媒体/回顶/滚动条/代码条/查找/loading；白底浅色文字 | 浏览器 |
| 打印分页 | 含代码/引用/图片/列表/表格的 doc | pre/blockquote/img/li/tr `break-inside: avoid`，table 可拆；标题 `break-after: avoid` | 浏览器 + 跨层契约脚本 |
| 宽表打印 | `jdbc-table.md` print | fixed、overflow visible、单元格不裁、文档不横向溢出、长 URL 折行；生成 PDF | 浏览器 |
| 目录/错误页打印 | `/`、缺失文件 | 隐藏外壳，保留行/错误卡与白底；均生成 PDF | 浏览器 |

## 验证映射

- 夹具：[`tests/fixtures/export/web/EXP-02/README.md`](../../../../tests/fixtures/export/web/EXP-02/README.md)，含 `doc.md`、`jdbc-table.md`、`wide-table.md`（12 列宽表，用于 PNG 加宽画布）、`media.md`、`导出 笔记.md`、`red.png` 与复制的小图片。
- 动态输入：集成场景在临时 root 生成 `mid.md` / `tall.md` / `huge.md`，通过 CDP Fetch 暂停 `slow.png` 请求验证等待无固定超时、可取消与重试；`media.md` 的缺失图片验证缺图确认；长明细场景生成 `progress-long.md` 与 `progress-long-assets/`（4 张长路径图片与 1 张内联 data URI 图片），用 CDP Fetch 逐张暂停图片请求并挂起 `tablelayout` 请求，让长 detail 与短 detail「内嵌字体」都稳定落帧；不写入仓库。
- 单元：`tests/unit_export.rs::web::exp_02_png_pdf_print_styles`，覆盖服务端打印目标标记、宽表/错误页内容与 CJK 文件名。
- 跨层契约：[`tests/check-source-contracts.mjs`](../../../../tests/check-source-contracts.mjs) 固定不可在浏览器中稳定观测的 `MAX_SIDE`/`MAX_AREA`/`MAX_SCALE`/`DONE_MS` 与 `shell.css` 的打印禁止拆块/`@page 16mm 14mm` 规则，并只固定进度合并间隔 `PROGRESS_MIN_INTERVAL_MS=80` 与 detail 上限 `PROGRESS_DETAIL_MAX_CHARS=72` 两个跨层常量（私有实现、合并/单调/flush/单行省略不进入源码契约）；导出纯函数行为（`safeName` 文件名净化、导出上限默认值/零值、预算预留与释放、PNG 上限、无超时常量、取消信号抛 AbortError/透传、`progressDetail` 空白折叠/data URI 折叠/72 码点截断与 `progressMessage` 文案）由 `tests/integration/export/_web-pure.mjs` 在 Node 中执行真实 TS 模块断言；缩放公式/2x/降级/「文档过长→导出 PDF」toast/500ms 完成锁/慢图等待与取消/缺图确认/打印隐藏外壳与居中导出遮罩/表格打印/PDF 由 EXP-02 与 UI-09 浏览器场景覆盖。
- 集成：`tests/integration/export/web.mjs` 的 `EXP-02`（`_web-02.mjs`），真实 Chrome 的 Blob/图像解码、像素取色、无超时等待与取消重试、缺图确认、降级/失败、PNG 宽表加宽、打印媒体计算样式与 `Page.printToPDF`；`_web-02.mjs` 另调用 `_web-progress.mjs::runSingleFileProgressDetail`，用真实二进制/Chrome/HTTP 与 CDP Fetch 请求挂起验证单文件长明细截断、80ms 合并、单调进度与卡片/进度条布局稳定。
- 实现入口：[`web/src/islands/export/render.ts`](../../../../web/src/islands/export/render.ts)（`renderCanvas`、`renderPng`、`safeName`、`flashDone`、`download`）、[`web/src/islands/export/standalone.ts`](../../../../web/src/islands/export/standalone.ts)（`exportExtraCss`）、[`web/src/islands/export/base.ts`](../../../../web/src/islands/export/base.ts)（常量、预算/取消）、[`web/src/islands/export/fonts.ts`](../../../../web/src/islands/export/fonts.ts)（字体加载）、[`web/src/islands/export/css.ts`](../../../../web/src/islands/export/css.ts)（`collectCss`/`paletteFor`）、[`web/src/islands/export/run.ts`](../../../../web/src/islands/export/run.ts)（按钮绑定、进度合并、toast）、[`web/src/islands/export/progress.ts`](../../../../web/src/islands/export/progress.ts)（进度常量、detail 规范化与消息文案）、[`web/src/table-layout.ts`](../../../../web/src/table-layout.ts)（列宽与 PNG 画布扩展）、[`web/src/styles/tables.css`](../../../../web/src/styles/tables.css)（表格屏幕/打印规则）、[`web/src/styles/m3-components.css`](../../../../web/src/styles/m3-components.css)、[`web/src/styles/shell.css`](../../../../web/src/styles/shell.css)、[`web/src/styles/loading.css`](../../../../web/src/styles/loading.css)。

## 行为边界

- 接近 `MAX_SIDE` 的长文档导出可能很慢：一次高度约 15932px 的探测在 20 秒内未完成下载，而 10982px（1x）与 8012px（1.5x）约 0.5 秒完成、55532px 立即失败。测试使用 8k/11k/55k 三档覆盖降级与失败，不锁定近 16000px 的耗时。
- `MAX_AREA` 在本站正文宽度（约 1200px）下不会先于 `MAX_SIDE` 触发，因此由 `tests/check-source-contracts.mjs` 的常量契约与 `_web-pure.mjs` 的导出常量断言覆盖，没有单独的浏览器边界样例；缩放公式由 `_web-pure.mjs` 与浏览器 2x/降级样例覆盖。
- 图片等待没有固定超时：慢图会一直等到加载/失败或用户取消；取消不下载、不提示，缺图确认取消同样不下载。继续导出时未加载完成的图片不会进入画布（克隆体保留原始地址，SVG 作为图片渲染时不会回源加载外部图片）。
- 打印验收基于计算样式与整页 `Page.printToPDF` 字节头/大小，不做逐页视觉或分页位置比对；不同浏览器打印引擎的分页差异不在自动化范围。
- 进度明细规范化只影响显示层：`progressDetail` 在写入 DOM 前折叠空白、把 `data:` 起的 data URI 折叠为 `data:…`（不暴露负载），再按 72 码点截断并加 `…`，卡片 CSS 再对超出宽度的文本做单行省略；不改变阶段权重、消息文案（`正在导出… N%` / `正在导出…`）或导出文件内容。
- 80ms 合并意味着快速阶段（复制/测量/收集样式等）可能不单独落帧；`end()`/`finish()` 关闭前会同步写出最新待帧（如 `编码图片` 90%、`写入文件` 94%），但紧接着在同一任务内移除遮罩，外部轮询或 MutationObserver 未必能观察到最后这一帧。测试因此通过暂停真实图片/表运行时请求与延迟 `canvas.toBlob` 回调，让关键阶段在遮罩可见期间落帧，不假设每次进度更新都能被采样到。确认后恢复沿用同一次导出已到达的进度值（约 90% 继续），全新导出使用新闭包从 0 开始（见 EXP-04）。
- 打印 CSS 中 `table` 明确设置 `break-inside: auto`（便于宽表跨页），只有 `tr/li` 避免拆分；这与 `pre/blockquote/img` 的避免拆分不同。
- PNG 宽表导出会加宽画布（仍受 `MAX_SIDE`/`MAX_AREA` 与缩放降级约束）；正文文字宽度保持原样，表格向右扩展。
- PDF 按钮的验证通过替换 `window.print` 计数完成；无头 Chrome 不弹出系统打印对话框。真实 PDF 生成由 `Page.printToPDF` 在 print 媒体下单独验证。
- 打印 CSS 不再逐字比对压缩后的 `app.css`：脚本对 authored `web/src/styles/*.css` 做空白归一后的规则断言（含 `@supports`/`@media print` 块），浏览器验证打印媒体下的计算样式与 PDF 输出。`DONE_MS = 500` 由脚本固定真实值；不再有图片等待/导出抓取超时常量。PNG 渲染内部函数调用（`inlineImages`/`drawImage`/`toDataURL` 等）由像素与离线请求行为覆盖，不再逐字断言源码。
