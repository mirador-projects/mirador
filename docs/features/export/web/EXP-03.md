---
id: EXP-03
fixture: tests/fixtures/export/web/EXP-03
unit: tests/unit_export.rs::web::exp_03_standalone_html_embedding
integration: tests/integration/export/web.mjs
---

# EXP-03 单文件 HTML：资源内嵌、主题字体与离线运行

## 行为

`buildStandaloneHtml` 从当前 `.markdown-body` 生成自包含 HTML：根元素固定 `<!doctype html><html lang="zh-CN" class="no-export-js" data-theme="<light|dark>" data-palette="<id>">`，`<title>` 是导出词干（如 `doc`），`<style>` 内含按当前主题/色板裁剪后的站点 CSS、内嵌字体与导出打印兜底，`<body>` 只含 `<div class="doc-prose" data-mirador-markdown="1"><article class="markdown-body">…</article></div>` 与内联运行时脚本。导出不含顶栏、面包屑、TOC、页头/岛头、导出按钮或任何 `/_assets/` 地址；只保留正文。

资源内嵌遵循以下规则：

- 图片：`img[src]`、`img[srcset]` 与 `picture source[srcset]` 同源 `fetch` 原字节转 `data:<mime>;base64,…`；已验证 PNG/JPEG/GIF/SVG/WebP 与已有 data URI 保留。MIME 先取响应 `Content-Type`，再按扩展名/魔数嗅探。取不到、CORS/网络失败、超预算时保留解析后的绝对 URL，并按文档中的引用路径逐项记录到 `ExportIssues`（图片分组；预算拒绝标 `budget` 只归预算组），同时累计 `issues.images`；`a.zoom` 图片放大链接仍指向服务器绝对 URL（它是链接，不是资源加载）。
- 链接：同源文档（`.md/.markdown/.html/.htm` 与目录）重写为 `#pN`/`#pN-anchor`；同源 `?raw=1`、`?download=1`、`?view=1`、`?__mirador=`、根 `/`、非文档扩展名、跨源链接都保留/转为绝对 URL，不抓取。
- 正文：原有 `<s>`、`<table>`、引用块、标题 id 等语义原样保留；服务端渲染出的 `src-line`/标题锚点也保留。
- 表格：导出页内嵌与预览同一份共享 `tablelayout.js` 运行时；导出的根文档保留当前列宽，`file://` 打开后缩放窗口或切换链接文档时重新计算列宽（96px 保底、320px 换行阈值、长列分剩余宽度、实际总宽超正文才横向滚动）。
- 代码：`highlightMarkdownCode` 对每块 `pre > code` 在 Worker 中高亮（单块文本超过导出共享阈值 `web/src/ui/limits.ts::HIGHLIGHT_SKIP_CHARS`（256K 字符）时跳过并标记 `data-highlight-skipped="1"`）；没有固定超时，导出取消信号会传给 Worker 并在中止时终止 Worker，导出取消后不再继续高亮；Worker 报错/跳过仍标记 `data-highlight-skipped="1"`。`prepareCodeBlocks` 为每块补 `.code-block`/`.code-bar`（语言名，跳过时追加「高亮已关闭」）与 `.copy-btn`（复制图标与 `复制` 文案）。复制由内联脚本处理，兼容 Clipboard API 与旧式 `execCommand`，更新 `data-copy-state`、`.copy-label`、`aria-label` 与 SVG 图标，3 秒后恢复；该运行时来自单一来源 `web/src/contracts/export-copy-runtime.txt`（离线包页面共用同一份，反馈时长仍由 `export-rules.json` 注入）。
- 字体：只内嵌 Roboto 正体（始终）、Roboto 斜体（正文含 `em/i/cite/var/dfn`）与 Roboto Mono（含 `code/pre/kbd/samp`），`@font-face` 改写为 woff2 data URI；不内嵌 Material Symbols。`plain.md` 只得到 1 个字体面；含斜体与代码的 `doc.md` 得到 3 个。任一必需字体资源加载失败时记录到「未能内嵌的字体」分组（路径为字体资源名，如 `roboto-latin-wght-normal.woff2`），导出继续并改用系统字体（正体缺失时不输出任何 `@font-face`）。
- 主题/色板：`collectExportCss` 按当前主题/色板裁剪屏幕样式，跳过非当前主题的深色规则与其他色板规则（`:root` 浅色基础 token 始终保留），保留 `@data-copy-state` 复制反馈规则与表格运行时选择器（`[data-table-*]`）。`@media print` 规则整段复用站点样式（含共享表格打印规则），不再在导出侧手写表格兜底；导出额外补上导出页专用项：隐藏 `.code-bar/.copy-btn`、`@page` 边距与 `.doc-prose` 间距。浅色/tide 导出不含 moss/rose 与 `[data-theme="dark"]`；深色/moss 导出包含 `[data-palette="moss"]` 与 `[data-theme="dark"]`。
- 滚动：导出文档是 standalone 文档，不继承应用的固定外壳视口锁（只有含 `.app` 的页面才锁 html/body 并让主岛内部滚动）；任何宽度下都是原生页面滚动，≤900px 也能滚到文档底部，窄屏不会出现“内容被裁住、没有滚动条”。导出仍携带站点样式，但固定外壳根规则通过 `:has(.app)` 只作用于应用页面。
- 运行时：内联 `__MIRADOR_PAGES_LIST`、导航脚本与复制脚本；`no-export-js` 在脚本启动时移除，脚本运行前 `.copy-btn` 由 CSS 隐藏。`file://` 打开后无外部请求，字体、样式、脚本均由文档内提供。无 JS 降级已移除：禁用脚本不再作为导出文件的受支持阅读路径。

HTML 页资源（`html-doc.md` 链接的 `page.html`）由递归导出收集后单独内嵌：

- `<link rel="stylesheet">` 被取回并转成 `<style>`，CSS 内 `@import url(...)` 会递归内联（带媒体条件），`url(...)` 资源转 data URI；`style` 属性里的 `url(...)` 同样内嵌。`@import` 与 `url()` 的改写沿用 `rewriteCssText`。
- classic `<script src>` 被取回后内联执行（`integrity/crossorigin` 移除）；`type="module"` 与非 JS 类型（如 `application/json`）保留外部绝对 `src` 并逐项记录到「未能内嵌的脚本」分组；取回失败或超预算也保留绝对 URL 并记录（超预算只归资源预算组）。
- 链接 HTML 页与根 Markdown 原始 HTML 中的 `audio/video/source/track/iframe/frame/embed/object/video[poster]`（链接页另含 `link/area`）的 `src/href/data` 绝对化；图片仍按图片规则内嵌。`audio`/`video` 元素与 `iframe`/`frame`/`object`/`embed` 元素逐项记录为未内嵌的媒体或嵌入内容（路径取 `src`/`data`/子 `source`/`track`/`poster` 回退），累计 `issues.media`/`issues.embeds` 并在部分导出确认的「无法离线内嵌的媒体或 iframe」分组中提示；仅音视频时副标题写「音视频」，含嵌入元素时写「媒体或嵌入内容」。
- 切到 HTML 页时运行时替换 `<html>`/`<body>` 属性、`<head>` 与 `<body>` 子节点并重新挂载脚本，标题、样式、body class 与脚本状态都恢复；切回 Markdown 页时恢复导出时的 head/body。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 干净单文件导出 | light+tide 的 `doc.md` | `lang=zh-CN`、`no-export-js`、light/tide、只留正文、无外壳/按钮/外部资源 | 浏览器 |
| 原生页面滚动 | 390×420 打开导出的单文件 HTML | `html/body` overflow-y 非 hidden；`scrollHeight > clientHeight`；设置 `scrollTop` 后可滚动到文档底部 | 浏览器 |
| 资源内嵌 | PNG/JPEG/GIF/SVG/WebP、data URI、`picture/source/srcset` | data URI 字节与夹具原字节一致；srcset 改写；data URI 保留 | 浏览器 |
| 主题/色板裁剪 | light+tide 与 dark+moss | 仅当前色板/主题规则；离线后 `--md-sys-color-primary` 分别为 moss 浅/深值 | 浏览器 |
| 字体按需 | `plain.md` vs `doc.md` | 1 个 vs 3 个 Roboto `@font-face`（正/斜/Mono）；无 Material Symbols | 浏览器 + 跨层契约脚本 |
| 代码块 | 普通代码 vs 生成 300K 字符代码 | 普通块补 `.code-bar`/复制按钮并高亮；超共享 256K 阈值跳过高亮且标「高亮已关闭」，导出不阻塞 | 浏览器 + 跨层契约脚本 |
| 导出取消 | 导出中取消（见 EXP-01/EXP-02 的居中导出遮罩取消） | 在途链接抓取/资源内嵌/代码高亮 Worker 收到同一 abort 信号并停止；不下载、不弹确认/失败窗、不残留遮罩 | 浏览器 |
| HTML 页样式/脚本 | `html-doc.md` → `page.html` | CSS/@import/url/style 属性内嵌；classic 脚本内联；module+json 外链保留并进入「未能内嵌的脚本（2）」；影像与 iframe 绝对化并进入「无法离线内嵌的媒体或 iframe（3）」；副标题含「2 个脚本」「3 个媒体或嵌入内容」 | 浏览器 |
| 切到 HTML 页 | `file://` 导出文件 | 标题/body class/CSS/脚本恢复；HTML → Markdown 链接回 `#pN` | 浏览器 |
| 原始 HTML 行为 | `raw.md` | 内联脚本与 onclick 在 `file://` 仍执行；复制运行时保留 | 浏览器 |
| 离线表格布局 | `doc.md` 的裸表与长网址表，`file://` 打开并缩窄视口 | 内嵌共享列宽运行时；短列 96px、长列拿剩余宽度并换行；缩放后重算，表格铺满正文不横向滚动 | 浏览器 |
| 离线零请求 | `doc.md` 导出文件 `file://` | 仅 file:/data: 请求；字体、图片、链接、复制均可用 | 浏览器 |
| 缺失/失败资源 | `missing-media.md` | 图片与音视频分别进入「未能内嵌的图片（1）」「无法离线内嵌的媒体或 iframe（1）」并列出路径；图片保留绝对 URL；未加确认前不下载 | 浏览器 |
| 预算降级 | `--export-max-bytes 1` + `image-only.md` | 分组「部分资源超出导出资源上限（1）」+ 路径 `pic.png` +「未内嵌内容：」+ 1 B 提示；不重复进入图片分组；图片保留绝对 URL | 浏览器 + 纯函数 |
| 外链失败 | 不可达外链图片 | 保留绝对 URL、进入「未能内嵌的图片（2）」分组并列出路径、确认后下载 | 浏览器 |
| 字体失败 | 拦截 `roboto-latin-wght-normal.woff2` 后导出 `doc.md` | 副标题含「1 个字体资源」；分组「未能内嵌的字体（1）」路径 `roboto-latin-wght-normal.woff2`、帮助文案为已批准原因/建议；复制反馈用「未内嵌内容：」；导出仍下载且回退系统字体（无 `@font-face`） | 浏览器 + 纯函数 |
| 链接绝对化/锚点 | `doc.md` 各链接 | 文档 `#pN`；锚点 `#p1-root-section`；raw/download/view/open/marker/root/text/external 绝对 | 浏览器 |

## 验证映射

- 夹具：[`tests/fixtures/export/web/EXP-03/README.md`](../../../../tests/fixtures/export/web/EXP-03/README.md)，含 `doc.md`（裸表与长网址表）、`guide.md`、`sub/`、`plain.md`、`raw.md`、`html-doc.md`、`page.html` 与 `assets/`、`missing-media.md`、`image-only.md` 及小图片。
- 动态输入：`huge-code.md`（约 300K 字符代码块）与不可达外链在集成场景生成/注入；不写入仓库。
- 单元：`tests/unit_export.rs::web::exp_03_standalone_html_embedding`，覆盖 theme manifest 参数化（色板/主题归一化）、夹具 Markdown 原始 HTML/目录/HTML 页服务端标记，以及字体与 Worker 资产的真实路由（MIME、非空字节）。
- 跨层契约：[`tests/check-source-contracts.mjs`](../../../../tests/check-source-contracts.mjs) 固定共享 `assetUrl` 表格运行时接入、共享 `HIGHLIGHT_SKIP_CHARS` 256K 阈值复用，以及导出嵌入 Roboto 三字体且不含图标字体。导出壳（`zh-CN`/`no-export-js`/theme+palette）、脚本 JSON 转义、图片 MIME 嗅探/data URI/绝对 URL 回退/CORS 成功与失败分支、`DEFAULT_EXPORT_MAX_BYTES/PAGES/DEPTH`、内嵌字节、字体族、huge code「高亮已关闭」、链接 HTML 脚本/媒体重写、打印兜底与离线零请求由 EXP-03 浏览器场景与 `tests/integration/export/_web-pure.mjs` 对真实 TS 纯函数的 Node 行为断言覆盖（脚本转义与图片嵌入不再用源码字符串锁定）。
- 集成：`tests/integration/export/web.mjs` 的 `EXP-03`（`_web-03.mjs`），真实 Chrome 的 Blob 导出、字节比对、`file://` 打开与零外部请求、字体加载与字体失败分组、复制反馈、离线表格布局与缩放重排、HTML 页切换、`@import`/style/媒体改写、逐项分组（图片/样式/脚本/媒体或 iframe/预算/字体）、超预算与超大代码；`_web-pure.mjs::assertExportIssuesPure` 以真实模块断言分组顺序/标题/文案/路径标签。
- 实现入口：[`web/src/islands/export/standalone.ts`](../../../../web/src/islands/export/standalone.ts)（`buildStandaloneHtml`、`embedPageResources`、`exportDocumentHtml`、`loadTableLayoutRuntime`、`exportExtraCss`）、[`web/src/islands/export/base.ts`](../../../../web/src/islands/export/base.ts)（常量、预算/取消）、[`web/src/islands/export/mime.ts`](../../../../web/src/islands/export/mime.ts)（MIME 表/嗅探/Blob data URI）、[`web/src/islands/export/images.ts`](../../../../web/src/islands/export/images.ts)（`rewriteImageUrl`、`embedImages`、`fetchImageAsDataUri`）、[`web/src/islands/export/css.ts`](../../../../web/src/islands/export/css.ts)（`collectExportCss`、`paletteFor`、`rewriteCssText`、`embedStylesheets`、`rewriteStyleAttributes`）、[`web/src/islands/export/fonts.ts`](../../../../web/src/islands/export/fonts.ts)（`embeddedExportFontFaces`、字体失败记录）、[`web/src/islands/export/code-blocks.ts`](../../../../web/src/islands/export/code-blocks.ts)（`prepareCodeBlocks`）、[`web/src/islands/export/runtime.ts`](../../../../web/src/islands/export/runtime.ts)（复制/导航脚本与 `exportRuntimeScript`）、[`web/src/islands/export/resources.ts`](../../../../web/src/islands/export/resources.ts)（`embedScripts`、`recordMediaIssues`、`absolutizeAttributes`、`highlightMarkdownCode`）、[`web/src/islands/export/docs.ts`](../../../../web/src/islands/export/docs.ts)（`collectExportPages`、`fetchLinkedDoc`、`serializeHtmlDocument`）、[`web/src/islands/export/issues.ts`](../../../../web/src/islands/export/issues.ts) 与 [`issue-groups.ts`](../../../../web/src/islands/export/issue-groups.ts)、[`web/src/islands/export/run.ts`](../../../../web/src/islands/export/run.ts)、[`web/src/table-layout.ts`](../../../../web/src/table-layout.ts)、[`web/src/styles/tables.css`](../../../../web/src/styles/tables.css)、[`src/core/theme.rs`](../../../../src/core/theme.rs)、[`web/src/ui/limits.ts`](../../../../web/src/ui/limits.ts)、[`web/src/ui/asset-url.ts`](../../../../web/src/ui/asset-url.ts)。

## 测试环境说明

- 外链图片的 CORS 成功分支不在无头 Chrome 159 的集成断言范围（测试环境说明）：从 `http://127.0.0.1:<port>` 页面对另一源的 `fetch`（即使响应带 `Access-Control-Allow-Origin: *`）以及 `Fetch.fulfillRequest` 均报 `Failed to fetch`，跨源图片也不加载；因此集成用不可达外链验证失败保留绝对 URL 的路径，CORS 成功/失败、`credentials: 'same-origin'` 与 abort signal、data URI/绝对 URL 回退、MIME 嗅探由 `tests/integration/export/_web-pure.mjs` 在 Node 中加载真实 `images.ts`/`mime.ts`/`runtime.ts`/`base.ts`/`render.ts` 模块、只桩掉网络边界做行为断言（成功响应返回 data URI、HTTP/网络失败/非图片/超预算回落解析后的绝对 URL 并报告 missing）；`exportRuntimeScript` 的 `<`/U+2028/U+2029 转义与 `safeName` 文件名净化同样由该行为断言覆盖。这是测试环境说明：该无头浏览器环境无法完成跨源成功请求，成功分支由 Node 纯函数探针覆盖，不改变产品逻辑。

## 行为边界

- 图片放大链接 `<a class="zoom" href="/pic.png">` 在导出文件中保留服务器绝对 URL；图片本身是 data URI，离线不加载，但点击放大在离线会访问原服务器。属于链接绝对化策略而非资源外链。
- 导出 CSS 不是逐字节裁剪：为保留命中正文的规则，少数分组选择器（如 `.toc-rail`）文本仍会出现在样式表中；导出的 HTML 标记不含这些外壳节点。
- `@font-face` 只内嵌正文用到的 Roboto 字体；复制反馈规则中会保留 `.material-symbols-rounded` 选择器文本（用于图标类名），但没有任何 Material Symbols 字体数据或 `/_assets/` 引用。
- 导出的 `<title>` 取导出词干而不是文档 H1；`<html lang>` 固定 `zh-CN`。
- HTML 页/根 Markdown 中保留的外部 module/非 JS 脚本以及绝对化后的音视频/iframe 在离线打开时会按原地址访问服务器；这是「保留原行为/逐项记录 issues」的设计结果，不包含在离线零请求断言中。根 Markdown 的缺失媒体导出后 src 为服务器绝对 URL（不再保留相对路径）；这些元素分别进入脚本与媒体或 iframe 分组。
- 导出 CSS 裁剪函数内部（`collectExportCss`/`keepExportRule`/`rootSelectorAllowed` 等实现细节）、运行时页切换内部函数与分支字面量不再逐字断言；主题/色板裁剪、字体数量、HTML 页切换与离线零请求由真实 `file://` 导出集成覆盖，跨层壳/转义/嵌入不变量由脚本固定。