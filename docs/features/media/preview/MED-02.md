---
id: MED-02
fixture: tests/fixtures/media/preview/MED-02
unit: tests/unit_media.rs::preview::med_02_island_playlist_controls
integration: tests/integration/media/preview.mjs
---

# MED-02 媒体预览岛、目录播放列表与图片/音视频控制

## 行为

目录页与 Markdown 文档页挂载 `media` 岛（页面 `data-islands` 含 `media`；源码页与搜索页不挂）。客户端在 `document.body` 下创建 `.media-viewer-host` 并渲染原生 `<dialog class="media-viewer" aria-modal="true" aria-label="预览 …">`，由 `showModal()` 打开。目录行 `data-media` 只由媒体插件启用时输出；媒体行点击由岛拦截并 `preventDefault`，不触发整行导航，也不写入目录返回定位（`mirador:dir-return`）。无修饰左键点击行内名称、图标、元信息（大小/时间）或行顶部空白区域都会打开预览岛；`.dl` 下载、`.row-more`/`.more-panel`/`.more-btn`、带 Ctrl/Cmd/Shift/Alt 的点击与其他行操作仍走原链接语义。点击目录行后先在打开前 `blur()` 当前焦点，再让对话框获得焦点。

打开目录媒体时，播放列表由当前 DOM 中全部 `.dir-row[data-media]` 按显示顺序组成：客户端按名称/大小/时间排序会重排 DOM，因此播放列表顺序跟随排序结果；起始项是实际被点击的行。工具条显示 `n / total`（`aria-live="polite"`）、上一项与下一项按钮（首项禁用上一项、末项禁用下一项，首尾不循环），PageUp/PageDown 也切换列表（首尾同样不循环；`event.repeat` 不重复触发）。单媒体目录（只有一个媒体行）不显示导航与计数，PageUp/PageDown 无效。切换时先暂停当前 `.media-video`/`.media-audio` 并把 `currentTime` 归零，再重置图片缩放/旋转/偏移并切换条目；旧媒体元素若与新条目同类型会被复用（仅替换 `src`），否则被卸载。

音视频条目使用浏览器原生控件：`<video controls playsinline preload="metadata">` 或 `<audio controls preload="metadata">`（外加 `.media-audio-card` 与文件名），不自动播放、默认暂停，由预览岛工具栏只提供全屏/网页全屏与关闭（图片额外提供缩放/适应/1:1/旋转）。打开新条目时插入与图片相同的共享舞台，图片条目使用 `<img class="media-image">`。

Markdown 图片有两种入口：渲染器给普通图片包一层 `<a class="zoom" href="…"><img src="…" alt="…"></a>`，`href` 与 `src` 逐字节相同（含编码路径、中文、data URI、外部 URL）；点击 `a.zoom` 打开单图播放列表，名称取 `alt`（空 `alt` 回退为 `href`），源取 `href`。链接内的 badge 图片（如 `[![i](p.png)](u.md)`）不被包成 `a.zoom`，点击走普通链接导航，不打开预览岛。Markdown 内不包在链接里的 `<img>`（原样 HTML 或未能包链接的图片）由 `.markdown-body img` 规则打开，名称取 `alt`，源取 `currentSrc || src`。外部图片 URL 与 data URI 都可进入查看器，不改写源地址；链接中的图片不触发该规则。

关闭行为：`showModal` 不可用时打开器直接放行默认行为——目录媒体行的名称链接与 `a.zoom` 都导航到原文件；不在链接内的原始 `<img>` 既不打开查看器也不导航。无 JavaScript 时 `media` 岛不挂载（无 `.media-viewer-host` 与对话框），目录媒体行保持普通链接，点击直接打开原文件（媒体清单仍由服务端输出，但客户端不启动）。媒体插件关闭时目录行没有 `data-media`、目录/文档清单没有 `media` 岛，`a.zoom` 标记仍存在但点击回退到原图导航。事件与快捷键（PageUp/PageDown、Esc、空格、缩放等）由键盘集成场景 MED-03 覆盖。

焦点策略：打开时记录被点击行/图片链接的 `lastFocus`（目录行为行内 `.nm`，Markdown 为 `a.zoom`，原始 img 为图片本身），随后先把 `activeElement` `blur()`，对话框获得焦点（不留下行链接的蓝色焦点环）。关闭时仅 Esc/cancel 路径（`close(true)`）把焦点还给打开时的 `lastFocus`；切换到别的条目后关闭则还给当前条目的 `lastFocus`。**点击关闭按钮与点击背景（backdrop）不恢复焦点**（当前实测 `activeElement` 为 `body`），这与仅 Esc/cancel 回焦的现状一致。打开/关闭动画期间焦点从对话框/工具条按钮移走，避免关闭后空格误触按钮。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 目录行点击区域 | 名称/图标/大小/时间/行顶部空白 | 打开预览岛，起始项为被点行 | 集成 |
| 行操作排除 | `.dl` 下载、`.row-more`/`.more-btn`/`.more-panel` | 不打开预览岛，URL 不变 | 集成 |
| 播放列表来源 | 目录 5 个混合媒体行 | 列表按当前 DOM 顺序，混合 image/video/audio | 集成 |
| 起始项与计数 | 点击第 2/3/4 行 | `n / total` 与起始项匹配被点行 | 集成 |
| 首尾边界 | 首项按 PageUp/点禁用上一项；末项 PageDown/禁用下一项 | 不循环，计数不变 | 集成 |
| 键盘翻页 | PageUp/PageDown | 上一项/下一项切换并更新计数 | 集成 |
| 单媒体 | `solo/` 只有一张图 | 无 `.media-nav`、无计数、无 prev/next；翻页键无效 | 集成 |
| 客户端排序 | 点击名称列降序 | 播放列表按排序后的 DOM 顺序，起始索引随行位置 | 集成 |
| 切换重置 | 放大+旋转+方向键后翻页，再回到图片 | 旧音视频暂停且 `currentTime=0`；图片旋转/偏移归零、缩放回 fit | 集成 |
| 原生音视频 | 打开视频/音频条目 | `controls/playsinline/preload=metadata`、无 autoplay、初始暂停；音频卡片显示名称 | 集成 |
| Markdown a.zoom | 本地、带空格编码、空 alt、data URI、外部 URL | 名称=alt/回退 href，源=href，且与 img src 逐字节相同；单图无导航 | 集成 |
| 原始 HTML img | `.markdown-body img` 不在链接内 | 以 `currentSrc` 打开，名称=alt | 集成 |
| 链接内 badge | `[![i](p.png)](…)` | 不包 a.zoom、不打开预览岛、链接正常导航（如 `#badge`） | 单元 + 集成 |
| 焦点归还 | Esc 关闭 vs 关闭按钮/背景 | Esc 回当前行 `.nm` 或 `a.zoom`；按钮/背景留在 body | 集成 |
| 打开前焦点 | 点击已聚焦行/链接 | 打开后焦点在 dialog，不在行链接 | 集成 |
| 无 showModal | 删除 `showModal` 后点行名/a.zoom | 默认导航到原文件；无查看器；原始 img 不动作 | 集成 |
| 无 JS | 禁用脚本 | 无 host/dialog；媒体行普通链接直达原图 | 集成 |
| 媒体插件关闭 | `ext-media=false` | 无 data-media、清单无 media、无 host；行/zoom 回退原图 | 单元 + 集成 |
| 返回定位 | 打开/关闭媒体行 | 目录 URL 不变；不写 `mirador:dir-return`；无 `.is-return` | 集成 |
| 岛清单范围 | 目录、Markdown、源码、搜索 | 仅目录与 Markdown 页含 `media` 岛；SSR 无对话框/host | 单元 |

## 验证映射

- 夹具：[`tests/fixtures/media/preview/MED-02/README.md`](../../../../tests/fixtures/media/preview/MED-02/README.md)（根目录 5 个混合媒体行、`gallery.md` 覆盖 a.zoom/空 alt/data URI/外部 URL/原始 img/badge、`assets/my file.png` 与 `solo/` 单媒体目录）。
- 单元测试：[`tests/unit/media/preview/med_02_island_playlist_controls.rs`](../../../../tests/unit/media/preview/med_02_island_playlist_controls.rs)，覆盖 Markdown zoom 包装与 href/src 一致性、badge/原始 img/代码/拒绝协议、目录行顺序与属性、岛清单与无 JS 链接合同。
- 集成测试：[`tests/integration/media/preview.mjs`](../../../../tests/integration/media/preview.mjs) 的 `MED-02`（实现于 `_preview-med02.mjs`），真实 Chrome 指针/键盘验证行点击区域、排除项、播放列表、排序、切换重置、焦点归还、Markdown 各入口、`showModal` 缺失、无 JS 与插件关闭。
- 实现入口：[`web/src/islands/media.tsx`](../../../../web/src/islands/media.tsx)（dialog/toolbar/stage 渲染）、[`web/src/islands/media-hooks.ts`](../../../../web/src/islands/media-hooks.ts)（`useMediaPlaylist`、`useMediaOpeners`、`useMediaDialog`、`useMediaClose`）、[`web/src/islands.ts`](../../../../web/src/islands.ts)（`media` 岛根）、[`web/src/islands/dirrows.ts`](../../../../web/src/islands/dirrows.ts)（媒体行跳过整行导航与返回定位）、[`web/src/return-position.ts`](../../../../web/src/return-position.ts)、[`src/render.rs`](../../../../src/render.rs)（a.zoom 包装）、[`src/server/browse.rs`](../../../../src/server/browse.rs)、[`src/server/page.rs`](../../../../src/server/page.rs)（岛清单）。

## 已知边界

- **关闭按钮与背景不回焦**：只有 Esc/cancel（`close(true)`）把焦点归还 `lastFocus`；点击关闭按钮或背景关闭后 `activeElement` 实测为 `body`。需求要求的现状已由测试固定；若以后要统一回焦需改产品行为与测试。
- **无 `showModal` 的回退**：目录行名称与 `a.zoom` 因在 `preventDefault` 前检查能力而回退为默认导航；原始 HTML `<img>` 不在链接内，既不打开查看器也不导航。媒体行空白/图标区域在该环境下同样不会打开（无默认链接可走）。
- **同类型音视频切换复用节点**：视频→视频或音频→音频切换时 Preact 复用同一 `<video>`/`<audio>` 元素并替换 `src`，旧元素不是卸载而是暂停/归零后复用；因此“旧元素已断开”不是契约，`paused=true` 与 `currentTime=0` 是契约。
- **排序与播放列表**：列表在打开瞬间从 DOM 收集；打开期间再做客户端排序不会改变当前列表。排序会改变 DOM，因此下一次打开的起始索引与顺序按新 DOM 计算。
- **外部图片**：`a.zoom` 对外部图片 URL 打开查看器不改写源；离线环境下外部图片本身可能加载失败，但查看器仍以原 URL 打开（测试用 `Network.setBlockedURLs` 阻止真实外网请求）。
- **无 JS 的岛清单**：服务端仍输出 `data-islands="… media …"`；是客户端启动条件（脚本未运行）导致不挂载，因此“无 media 岛”在无 JS 场景体现为无 host/对话框，在插件关闭场景体现为清单也没有 `media`。
- **原始 img 的焦点归还**：原始 HTML `<img>` 没有可聚焦语义，虽然记录为 `lastFocus`，`focus()` 不保证把 `activeElement` 放回图片；本场景不对其焦点归还做断言（仅断言菜单关闭与行为）。
- **焦点归还目标**：从目录打开后切到别的条目再关闭时，Esc 归还的是**当前条目**所在行的 `.nm`，不是最初点击的行；这是现有 `lastFocus` 随条目切换的实测行为。
