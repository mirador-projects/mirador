---
id: MED-02
fixture: tests/fixtures/media/preview/MED-02
unit: tests/unit_media.rs::preview::med_02_island_playlist_controls
integration: tests/integration/media/preview.mjs
---

# MED-02 媒体预览、目录播放列表与图片/音视频控制

## 行为

主站页面启动时，`app.js` 调用 `mountMediaViewer()` 在 `document.body` 下创建 `.media-viewer-host` 单例并渲染原生 `<dialog class="media-viewer" aria-modal="true" aria-label="预览 …">`，由 `showModal()` 打开；媒体查看器不是页面岛，页面 `data-islands` 不再包含 `media`，设置页不挂载。该全局查看器由目录媒体行、Markdown 图片与全站导航共用，跨客户端路由保持同一实例。目录行 `data-media` 固定输出（媒体识别固定内置，无插件开关）：支持媒体为 `image|video|audio`，不支持媒体类为 `unsupported`（判定见 MED-01）；`unsupported` 行与支持媒体行走同一入口、排除与下载协议。媒体行点击由全局查看器的文档级点击委托拦截并 `preventDefault`，不触发整行导航，也不写入目录返回定位（`mirador:dir-return`）。无修饰左键点击行内名称、图标、元信息（大小/时间）或行顶部空白区域都会打开查看器；`.dl` 下载、`.row-more`/`.more-panel`/`.more-btn`、带 Ctrl/Cmd/Shift/Alt 的点击与其他行操作仍走原链接语义。

**显式 opener 协议（F4）**：媒介入口不靠行/操作类名猜测，而由数据属性声明。`dirrows` 岛在挂载时为每个 `[data-media][data-media-src]` 行把文件名链接标为 `data-media-trigger`（也是焦点归还目标）、把 `.row-actions` 操作区标为 `data-media-ignore`；全局查看器只读取这些属性：点击 `data-media-ignore` 子树永不打开查看器（含操作区空白），其他链接/按钮等原生控件保持自身行为，只有 `data-media-trigger` 或图标/元信息/空白等非控件区域打开查看器。播放列表由所有 `[data-media][data-media-src]` 条目按 DOM 顺序组成（名称取 `data-media-name`），`unsupported` 条目也按同一属性参与，因此任何媒体列表都可用同一组属性复用查看器；从导航打开仍用 `mirador:media-open` 事件。点击目录行后先在打开前 `blur()` 当前焦点，再让对话框获得焦点。

全站导航中的媒体文件也打开同一个查看器（节点 `media=image|video|audio|unsupported` 始终输出，见 BRW-07）：导航通过 `mirador:media-open` 事件把单条条目交给全局查看器，不依赖当前页面的岛清单（源码页、错误页同样可用）。导航入口打开的是**单条播放列表**（没有上一项/下一项与计数，不写目录返回定位），点击后关闭导航浮层但保持当前页面与 URL；`Esc` 关闭查看器后焦点回到 `#nav-toggle`。`unsupported` 导航项同样打开单条查看器并显示类型不支持提示。带 Ctrl/Cmd/Shift/Alt 的点击、中键/右键以及浏览器不支持 `showModal` 时不被拦截，保持原链接导航。

打开目录媒体时，播放列表由当前 DOM 中全部 `.dir-row[data-media]`（含 `data-media="unsupported"`）按显示顺序组成：客户端按名称/大小/时间排序会重排 DOM，因此播放列表顺序跟随排序结果；起始项是实际被点击的行（点击不支持类型行时起始项就是该行）。工具条显示 `n / total`（`aria-live="polite"`）、上一项与下一项按钮（首项禁用上一项、末项禁用下一项，首尾不循环），PageUp/PageDown 也切换列表（首尾同样不循环；`event.repeat` 不重复触发）。单媒体目录（只有一个媒体行）不显示导航与计数，PageUp/PageDown 无效。切换时先暂停当前 `.media-video`/`.media-audio` 并把 `currentTime` 归零，再重置图片缩放/旋转/偏移并切换条目；旧媒体元素若与新条目同类型会被复用（仅替换 `src`），否则被卸载。切换/打开时新条目的媒体内容在就绪前保持隐藏（图片解码完成、音视频 `loadedmetadata` 就绪后才显示）；未就绪即失败时保持隐藏并直接显示加载失败提示，不闪出默认尺寸视频黑框、破图 alt 或音频卡片；同类型节点复用换 `src` 后按新条目重新就绪，旧条目的迟到事件与失败/就绪状态不会带过来。不支持条目没有媒体元素；切到支持条目再切回时提示随当前条目出现/消失，不残留旧提示。

音视频条目使用浏览器原生控件：`<video controls playsinline preload="metadata">` 或 `<audio controls preload="metadata">`（外加 `.media-audio-card` 与文件名），不自动播放、默认暂停，由查看器工具栏只提供全屏/网页全屏与关闭（图片额外提供缩放/适应/1:1/旋转）。打开新条目时插入与图片相同的共享舞台，图片条目使用 `<img class="media-image">`。`unsupported` 条目没有 `img`/`video`/`audio` 媒体元素：`isImage=false`，不显示缩放/旋转/适应/1:1 控件，舞台光标为 `default`；工具条仍只有播放列表导航（目录打开时）与网页全屏/原生全屏/关闭。

**类型不支持提示**：打开或切换到 `unsupported` 条目时，查看器在 `.media-stage` 内渲染居中的共用提示（不叠第二个 dialog、不用 body toast）：提示直接落在舞台背景上，不设独立背景、边框或圆角，仅图标圆底保留 M3 容器色；info 图标、`role="status"`、`aria-live="polite"`，标题「暂不支持预览这种文件类型」、说明「可以下载后使用其他应用打开。」。提示出现时不自动消失，保持查看器打开，可切换/关闭；Esc/关闭按钮/背景关闭与统一焦点归还规则不变；提示不自动聚焦、不新增按钮或工具栏标签，现有 12 个工具栏 aria-label、「预览 」前缀与「1:1」文本不变。`unsupported` 行照常显示原文件图标，不按有无媒体图标判断支持性；行内 `.dl` 下载、`.row-more`/`.more-panel`/`.more-btn`、带 Ctrl/Cmd/Shift/Alt 的点击与无 `showModal` 回退保持原语义（名称链接导航到原文件）。加载失败（坏文件、浏览器不支持编码、外链图片被阻断等）使用同一提示样式但以 `role="alert"` + error 图标显示「无法预览这个文件」/「文件可能已损坏，或使用了当前浏览器不支持的格式。」，原生媒体元素保持挂载并视觉隐藏、切换后重置，细节见 MED-03。

Markdown 图片有两种入口：渲染器给普通图片包一层 `<a class="zoom" href="…"><img src="…" alt="…"></a>`，`href` 与 `src` 逐字节相同（含编码路径、中文、data URI、外部 URL）；点击 `a.zoom` 打开单图播放列表，名称取 `alt`（空 `alt` 回退为 `href`），源取 `href`。链接内的 badge 图片（如 `[![i](p.png)](u.md)`）不被包成 `a.zoom`，点击走普通链接导航，不打开查看器。Markdown 内不包在链接里的 `<img>`（原样 HTML 或未能包链接的图片）由 `.markdown-body img` 规则打开，名称取 `alt`，源取 `currentSrc || src`。外部图片 URL 与 data URI 都可进入查看器，不改写源地址；外部图片被 CSP/网络阻断而加载失败时按 MED-03 在查看器内显示加载失败提示（不再只显示破图），入口仍以原 URL 打开；链接中的图片不触发该规则。

关闭行为：`showModal` 不可用时打开器直接放行默认行为——目录媒体行的名称链接、`a.zoom` 与导航媒体文件都导航到原文件；不在链接内的原始 `<img>` 既不打开查看器也不导航。无 JS 降级已移除：禁用脚本不再承诺媒体预览或回退链接可用。媒体查看器固定启用，无插件关闭分支。事件与快捷键（PageUp/PageDown、Esc、空格、缩放等）由键盘集成场景 MED-03 覆盖。

焦点策略：打开时记录被点击行/图片链接的 `lastFocus`（目录行为行内 `.nm`，Markdown 为 `a.zoom`，原始 img 为图片本身），随后先把 `activeElement` `blur()`，对话框获得焦点（不留下行链接的蓝色焦点环）。**统一焦点策略**：Esc/cancel、关闭按钮与点击背景（backdrop）三种关闭入口都把焦点还给当前条目的 `lastFocus`；切换到别的条目后关闭则还给当前条目的 `lastFocus`。原始 HTML `<img>` 本身不可聚焦，关闭时为其补 `tabindex="-1"`（不进 Tab 顺序）后聚焦，使焦点真正回到图片。打开/关闭动画期间焦点从对话框/工具条按钮移走，避免关闭后空格误触按钮。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 目录行点击区域 | 名称/图标/大小/时间/行顶部空白（支持与不支持媒体行） | 打开媒体查看器，起始项为被点行；名称链接带 `data-media-trigger` | 集成 |
| 行操作排除 | `.dl` 下载、`.row-more`/`.more-btn`/`.more-panel`、操作区 `data-media-ignore` 空白（含不支持行） | 不打开查看器，URL 不变；声明式忽略区整块不响应 | 集成 |
| 显式 opener 协议 | 5 个目录媒体行；注入的非 `.dir-row` 媒体列表（`data-media`/`data-media-src`/`data-media-name` + `data-media-trigger` + `data-media-ignore`） | 行声明 trigger 与 ignore 区；列表项加入播放列表并按其 DOM 位置起播；忽略控件不打开；Esc 焦点回声明的 trigger | 集成 |
| 播放列表来源 | 根目录 5 个混合媒体行；`unsupported/` 1 个支持图片 + 3 个不支持项 | 列表按当前 DOM 顺序，含 `image/video/audio/unsupported`；按 `[data-media][data-media-src]` 协议条目收集，非媒体不进入 | 集成 |
| 起始项与计数 | 点击第 2/3/4 行；点击不支持行 `b-scan.tif` | `n / total` 与起始项匹配被点行（不支持行起始为该项，`2 / 4`） | 集成 |
| 不支持提示 | 打开/切换到 `unsupported` 条目 | 舞台内居中共享提示（无独立背景/边框/圆角，直接落在舞台背景上；仅图标圆底保留容器色）；`role=status`、`aria-live=polite`、info 图标、已定标题/说明；不自动消失/不自动聚焦；无媒体元素、无缩放/旋转/适应/1:1 控件、光标 `default` | 集成 |
| 不支持项混合播放列表 | `unsupported/` 4 项：`a-ok.png` 支持 + `b-scan.tif`/`c-clip.avi`/`d-tone.wma` 不支持 | 上一项/下一项与 PageUp/PageDown 可用、首尾禁用不循环；切到支持项提示消失并恢复图片控件，切回提示重新出现；关闭后无残留 | 集成 |
| 首尾边界 | 首项按 PageUp/点禁用上一项；末项 PageDown/禁用下一项（含不支持目录） | 不循环，计数不变 | 集成 |
| 键盘翻页 | PageUp/PageDown（含不支持目录） | 上一项/下一项切换并更新计数 | 集成 |
| 单媒体 | `solo/` 只有一张图 | 无 `.media-nav`、无计数、无 prev/next；翻页键无效 | 集成 |
| 客户端排序 | 点击名称列降序 | 播放列表按排序后的 DOM 顺序，起始索引随行位置 | 集成 |
| 切换重置 | 放大+旋转+方向键后翻页，再回到图片；不支持↔支持切换；好/坏视频与音频互切 | 旧音视频暂停且 `currentTime=0`；图片旋转/偏移归零、缩放回 fit；新条目就绪前隐藏、就绪后显示；坏条目直接显示提示且不闪默认尺寸黑框/破图/音频卡；提示随条目出现/消失 | 集成 |
| 原生音视频 | 打开视频/音频条目 | `controls/playsinline/preload=metadata`、无 autoplay、初始暂停；元数据就绪前隐藏、就绪后显示；音频卡片显示名称 | 集成 |
| Markdown a.zoom | 本地、带空格编码、空 alt、data URI、外部 URL | 名称=alt/回退 href，源=href，且与 img src 逐字节相同；单图无导航；外部 URL 被阻断时显示 alert 加载失败提示且 img 仍挂载 | 集成 |
| 原始 HTML img | `.markdown-body img` 不在链接内 | 以 `currentSrc` 打开，名称=alt | 集成 |
| 链接内 badge | `[![i](p.png)](…)` | 不包 a.zoom、不打开查看器、链接正常导航（如 `#badge`） | 单元 + 集成 |
| 焦点归还 | Esc/关闭按钮/背景关闭；原始 `<img>` 入口 | 三种关闭入口都回当前行 `.nm`、`a.zoom` 或原始 `<img>`（补 `tabindex="-1"`）；按钮/背景不再落 body | 集成 |
| 打开前焦点 | 点击已聚焦行/链接 | 打开后焦点在 dialog，不在行链接 | 集成 |
| 无 showModal | 删除 `showModal` 后点行名/a.zoom/导航媒体文件/不支持行名 | 默认导航到原文件；无查看器；原始 img 不动作；不支持行不拦截默认跳转 | 集成 |
| 返回定位 | 打开/关闭媒体行 | 目录 URL 不变；不写 `mirador:dir-return`；无 `.is-return` | 集成 |
| 导航媒体（全局查看器） | 目录/文档/源码/错误页打开导航，点图片/视频/不支持媒体文件 | 复用全局查看器，单条无计数/导航，URL 不变，导航关闭，host 数仍为 1；Esc 回焦 toggle；不支持项显示状态提示 | 集成 |
| 导航媒体修饰键 | Ctrl/Cmd/Shift/Alt 点击导航媒体文件 | 不 `preventDefault`、不打开查看器、不关闭导航，保持原链接语义 | 集成 |
| 全局 host 范围 | 目录、Markdown、源码、错误页、设置页 | 主站页面启动后存在 `.media-viewer-host`（含源码/错误/无媒体行目录页）；页面 `data-islands` 均不含 `media`；设置页无 host；SSR 无对话框/host | 单元 + 集成 |

## 验证映射

- 夹具：[`tests/fixtures/media/preview/MED-02/README.md`](../../../../tests/fixtures/media/preview/MED-02/README.md)（根目录 5 个混合媒体行、`gallery.md` 覆盖 a.zoom/空 alt/data URI/外部 URL/原始 img/badge、`assets/my file.png`、`solo/` 单媒体目录与 `unsupported/`：`a-ok.png` 支持图片 + `b-scan.tif`/`c-clip.avi`/`d-tone.wma` 不支持项 + `notes.txt`/`module.ts` 非媒体；根目录媒体行仍为 5 个）。
- 单元测试：[`tests/unit/media/preview/med_02_island_playlist_controls.rs`](../../../../tests/unit/media/preview/med_02_island_playlist_controls.rs)，覆盖 Markdown zoom 包装与 href/src 一致性、badge/原始 img/代码/拒绝协议、目录行顺序与属性、不支持行加入同一协议且无 `?raw=1`/保留下载与图标、目录/文档岛清单不含 `media`、SSR 无 host 与媒体行链接合同；目录/文档/源码/归档/错误页清单不含 `media` 与格式化器关闭时媒体行不变由 [`med_01_identity_bytes_mime_security.rs`](../../../../tests/unit/media/preview/med_01_identity_bytes_mime_security.rs) 覆盖；导航节点始终输出 `media` 字段由 [`brw_07_nav_payload_security.rs`](../../../../tests/unit/browse/nav/brw_07_nav_payload_security.rs) 覆盖。
- 集成测试：[`tests/integration/media/preview.mjs`](../../../../tests/integration/media/preview.mjs) 的 `MED-02`（实现于 `_preview-med02.mjs`），真实 Chrome 指针/键盘验证行点击区域、排除项、显式 opener 协议（媒体行 `data-media-trigger`/`data-media-ignore`、声明忽略区空白不打开、注入的非 `.dir-row` 媒体列表复用协议并加入播放列表、Esc 回声明 trigger）、播放列表、排序、切换重置、焦点归还、Markdown 各入口、导航媒体入口（全局查看器、单条、焦点、修饰键）、`showModal` 缺失与全局 host 覆盖范围（目录/文档/源码/错误/无媒体行目录，跨客户端路由保持同一 host）；`unsupported/` 场景验证不支持行图标/播放列表/起播、状态提示（role/aria-live/info 图标/已定文案/不自动消失/不聚焦/无缩放控件/光标 default/无自身背景与边框且与舞台背景一致）、上一项/下一项/PageDown/首尾禁用、切到支持项提示消失并恢复图片控件、切回提示重现、关闭无残留、行内下载/忽略区/修饰键/`showModal` 缺失语义、导航不支持项单条查看器+提示与 Esc 回焦导航按钮；外部图片被阻断后的加载失败提示（alert/error 图标/原生 img 挂载且隐藏）同场景验证；设置页无 host 由 UI-11 集成覆盖。
- 实现入口：[`web/src/islands/media.tsx`](../../../../web/src/islands/media.tsx)（`mountMediaViewer` 幂等全局单例并返回清理函数、`MediaViewer` 的 dialog/toolbar/stage 渲染、就绪门控与共享提示）、[`web/src/islands/media/notice.tsx`](../../../../web/src/islands/media/notice.tsx)（`MediaNotice` 与 `useMediaState`：按条目访问代次记录就绪/失败状态与共享错误处理）、[`web/src/islands/media-hooks.ts`](../../../../web/src/islands/media-hooks.ts)（公开入口；`useMediaPlaylist` 在 [`media/playlist.ts`](../../../../web/src/islands/media/playlist.ts)，`useMediaOpeners` 在 [`media/openers.ts`](../../../../web/src/islands/media/openers.ts)，`useMediaDialog`/`useMediaClose` 在 [`media/dialog.ts`](../../../../web/src/islands/media/dialog.ts)）、[`web/src/contracts/media-contract.ts`](../../../../web/src/contracts/media-contract.ts)（`MediaKind` 含 `unsupported`、`MEDIA_OPEN_EVENT`、`MediaItem`/`MediaOpenRequest` 协议类型与显式 opener 协议：`data-media`/`data-media-src`/`data-media-name`/`data-media-trigger`/`data-media-ignore` 与收集/忽略判定）、[`web/src/icons.tsx`](../../../../web/src/icons.tsx)（`info`/`error` 图标映射）、[`web/src/styles/media.css`](../../../../web/src/styles/media.css)（共享提示、就绪/光标与隐藏规则）、[`web/src/islands/nav.tsx`](../../../../web/src/islands/nav.tsx)（入口；导航媒体点击派发 `mirador:media-open`，入口 `mountNav`）、[`web/src/islands/nav/model.ts`](../../../../web/src/islands/nav/model.ts)（`NavNode.media` 沿用 `MediaKind`）、[`web/src/app.ts`](../../../../web/src/app.ts)（主站启动时调用 `mountMediaViewer()`）、[`web/src/islands/dirrows.ts`](../../../../web/src/islands/dirrows.ts)（入口；媒体行跳过整行导航与返回定位，实现在 `dirrows/navigation.ts`）、[`web/src/return-position.ts`](../../../../web/src/return-position.ts)、[`src/domain/render.rs`](../../../../src/domain/render.rs)（a.zoom 包装）、[`src/http/browse/mod.rs`](../../../../src/http/browse/mod.rs)、[`src/http/media_files.rs`](../../../../src/http/media_files.rs)（`media_kind` 与 `media_open_kind`）、[`src/http/nav.rs`](../../../../src/http/nav.rs)（导航媒体类型）、[`src/http/page/mod.rs`](../../../../src/http/page/mod.rs)（`page_islands`，不含 `media`）。

## 行为边界

- **统一焦点归还**：三种关闭入口（Esc/cancel、关闭按钮、背景）都调用 `close(true)` 并把焦点还给当前条目的 `lastFocus`；只有焦点在关闭动画期间被移走以避开空格误触按钮，收尾时再归还。`finishClose` 直接恢复焦点，不依赖调用方传参。
- **无 `showModal` 的回退**：目录行名称、`a.zoom` 与导航媒体文件因在 `preventDefault` 前检查能力而回退为默认导航；原始 HTML `<img>` 不在链接内，既不打开查看器也不导航。媒体行空白/图标区域在该环境下同样不会打开（无默认链接可走）。
- **导航媒体为单条播放列表**：从导航树打开时不读取当前目录媒体行组成列表，也不提供上一项/下一项；页面内目录行/文档图片的播放列表与排序行为不变。
- **全局查看器生命周期**：主站页面启动时挂载一次 `.media-viewer-host`，客户端换页只清理页面岛，不销毁该 host；整页刷新自然重建；设置页不挂载。源码页/错误页没有目录媒体行与 `a.zoom`，只能从导航打开查看器；同一页面继续从导航点另一个媒体会复用同一查看器。
- **导航媒体关闭回焦**：点击导航媒体先关闭抽屉再打开查看器；Esc、关闭按钮与背景关闭后焦点都回到 `#nav-toggle`（与统一焦点策略一致）。
- **同类型音视频切换复用节点**：视频→视频或音频→音频切换时 Preact 复用同一 `<video>`/`<audio>` 元素并替换 `src`，旧元素不是卸载而是暂停/归零后复用；因此“旧元素已断开”不是契约，`paused=true` 与 `currentTime=0` 是契约。
- **排序与播放列表**：列表在打开瞬间从 DOM 收集；打开期间再做客户端排序不会改变当前列表。排序会改变 DOM，因此下一次打开的起始索引与顺序按新 DOM 计算。
- **外部图片**：`a.zoom` 对外部图片 URL 打开查看器不改写源；离线环境下外部图片本身可能加载失败，但查看器仍以原 URL 打开（测试用 `Network.setBlockedURLs` 阻止真实外网请求）。
- **不支持项不是媒体元素**：`data-media="unsupported"` 条目没有 `img`/`video`/`audio` 元素，因此不参与空格播放/暂停、滚轮缩放、拖动平移、双击 fit/1:1 或旋转；`isImage=false` 时工具条不显示缩放/旋转/适应/1:1 控件，舞台光标为 `default`（含 `:active` 覆盖）；空格规则保持原样——没有可播放媒体时既不播放也不报错。提示不自动聚焦（焦点仍在 dialog），也不含 `tabindex`。
- **共享提示**：类型不支持与加载失败共用 `.media-stage` 内同一居中提示样式与位置，直接落在舞台背景上（无独立背景、边框或圆角，仅图标圆底保留 M3 容器色）；类型不支持使用 info 图标、`role="status"`、`aria-live="polite"`，加载失败使用 error 图标、`role="alert"`（见 MED-03）。提示出现时不自动消失、不叠第二个 dialog、不用 body toast、不新增/修改现有 12 个工具栏 aria-label、「预览 」前缀或「1:1」文本；切换条目或关闭后旧提示不残留。
- **就绪前保持隐藏**：媒体内容只在就绪后显示——图片需解码完成（`complete` 且 `naturalWidth>0`），音视频需 `loadedmetadata`（舞台加 `is-media-ready`）；提交后补检已缓存/已失败的图片与已报错的媒体，音视频就绪以事件驱动（复用节点换 `src` 不会沿用旧 `readyState`）。未就绪即失败时媒体保持 `visibility: hidden` 并直接显示提示，因此切换或直接打开坏文件不会先闪出默认 300×150 视频黑框、破图 alt 文本或音频卡片。失败/就绪状态按条目访问代次隔离：错误事件早于提交后的 effect 到达也不会被空清理清掉，旧条目的迟到事件不会显示提示或露出新条目。
- **不支持项入口语义不变**：`unsupported` 行/导航项仍按显式 opener 协议进入播放列表、忽略区、修饰键与无 `showModal` 回退规则；行内 `.dl` 下载与 `.row-more` 等保持原链接语义，导航入口仍是单条播放列表。`unsupported` 不改变原字节/MIME/源码入口/安全边界（见 MED-01）。
- **播放条件性**：音视频播放/暂停归零仅在浏览器可解码时断言；条件不满足时测试在日志输出可检索的 `SKIP` 行（如 `SKIP MED-02 video playback reset: ...`）并保留原生元素/结构断言，不改变 runner 的通过计数。
- **原始 img 的焦点归还**：原始 HTML `<img>` 没有可聚焦语义；`finishClose` 在聚焦前为其补 `tabindex="-1"`（不进 Tab 顺序），Esc 与关闭按钮路径都断言 `document.activeElement === #raw-img`。
- **焦点归还目标**：从目录打开后切到别的条目再关闭时，Esc 归还的是**当前条目**所在行的 `.nm`，不是最初点击的行；这是现有 `lastFocus` 随条目切换的实测行为。
- **显式 opener 协议依赖 `dirrows` 打点**：`data-media-trigger`（文件名链接）与 `.row-actions` 的 `data-media-ignore` 由 `dirrows` 岛在挂载时写入；若 `dirrows` 未挂载/失败，名称链接会按普通链接导航（不会被误当媒体打开），图标/元信息/空白等非控件区域仍按协议打开查看器。查看器源码不再引用 `.dir-row`/`.dl`/`.row-more`/`.more-panel`/`.more-btn`/`.nm` 等行结构类名。
- **更多控件为事件级排除**：`.row-more` 与 `.more-panel` 位于声明忽略区内，`.more-btn` 是原生 `button`；MED-02 仍以合成 `MouseEvent` 验证“不打开媒体查看器、不 preventDefault”；真实更多面板展开/菜单交互由更多菜单/UI 功能点覆盖。
- **全局查看器生命周期（F13）**：`mountMediaViewer()` 幂等（已有 `.media-viewer-host` 时返回空清理）并返回 cleanup（`render(null, host)` 卸载 Preact 树、移除 host 与文档监听）；`app.ts` 作为文档级服务沿用既有生命周期，不在 SPA 换页时销毁；host 带 `data-media-viewer-host="1"`。
