---
id: MED-03
fixture: tests/fixtures/media/preview/MED-03
unit: tests/unit_media.rs::preview::med_03_keyboard_focus_fullscreen_motion
integration: tests/integration/media/preview.mjs
---

# MED-03 键盘、焦点、全屏、关闭动画与减动效

## 行为

图片条目拥有完整查看器状态：`scale` 限制在 `[0.1, 8]`，初始/适应窗口按 `min(stageWidth/naturalWidth, stageHeight/naturalHeight, 1)` 计算并夹取；`rotation` 为 0/90/180/270；`offset` 为屏幕像素平移。图片用绝对定位居中（`left/top:50%`、`translate(-50%,-50%)`）并叠加 `translate(offset) scale(scale) rotate(deg)`，中心始终在舞台中心加偏移处。初始打开、`0`/适应窗口按钮、窗口 `resize`、进入/退出原生全屏与网页全屏都会重算 fit 并清空旋转/偏移（打开动画期间 `dialog` 的 `scale(.985)` 会在 `measureFit` 中补偿除回；动画 `finished` 后再测一次，使初始 fit 与静止后的精确 fit 一致）；用户手动缩放/旋转/平移后，开启动画结束或图片 `load` 触发的自动 fit 不再覆盖用户变换（`0`/适应窗口、窗口 `resize`、进入/退出原生全屏与网页全屏仍显式重置）；`1` 与「1:1」切到 100% 且偏移归零；旋转 90° 每次清空偏移；切换播放列表条目同样重置。

媒体查看器是主站文档级全局单例（首屏目录页即挂载 `.media-viewer-host` 与 `dialog.media-viewer` 各 1 个，页面清单不含 `media`；无媒体插件关闭分支），以下交互均在全局查看器上验证。

工具条图片按钮：`data-media="out|in|fit|actual|rotate"`，缩放步进 `1.25`（`STEP`），百分比显示在 `.media-scale[aria-live="polite"]`（四舍五入），播放列表计数在 `.media-count[aria-live="polite"]`；图片模式之外（视频/音频/`unsupported`）不显示缩放/旋转/适应/1:1 控件。图标互不重复：**适应窗口**用 `fit_screen`（`data-icon="fit_screen"`），**旋转**用 `refresh`，**网页全屏**用 `open_in_full`（`data-icon="open_in_full"`，不再与适应窗口共用 `fit_screen`），**原生全屏**用 `fullscreen`；`1:1` 是文字按钮。`open_in_full` 已纳入 UI 图标子集与选择器（UI-10）。键盘（仅在对话框打开时）：`+`/`=` 放大、`-`/`_` 缩小、`0` 适应窗口、`1` 原始大小、`r`/`R` 旋转、`w`/`W` 网页全屏、`f`/`F` 原生全屏；方向键平移，未按 Shift 为 20px，Shift 为 60px。**方向键每次把偏移设成该轴的步长并把另一轴归零**（不是累加），例如 ArrowRight 后为 `x=-20,y=0`，再按 ArrowUp 变为 `x=0,y=20`。滚轮缩放以指针为锚点，因子为 `exp(-deltaY * 0.0015)`，锚点公式保持指针下的图像点不动；鼠标左键拖动与触摸拖动以 pointer 增量平移（`setPointerCapture`；鼠标按键已松开时结束拖动），舞台 `touch-action:none`、`cursor:grab`（音视频/`unsupported`/提示状态为 `default`，含 `:active` 覆盖）。双击在 1:1 与 fit 间切换：当当前缩放接近 1（±0.01）时双击回 fit，否则双击到 1；双击同时清空偏移。

原生音视频：`<video controls playsinline preload="metadata">` 与 `<audio controls preload="metadata">`，不自动播放、初始暂停。空格规则：焦点不在按钮/链接/输入/选择/文本域/`role=button`/`contenteditable`/媒体自身时，空格切换当前播放/暂停；播放结束时先 `currentTime=0` 再 `play()`；焦点在媒体自身时完全交给原生控件（媒体查看器不调用 `play/pause`，避免与原生控件双触发）；焦点在工具条按钮上时空格激活该按钮（如切换网页全屏）且不切播放。PageUp/PageDown 在列表大于 1 时切换并暂停/归零旧音视频。`unsupported` 条目没有媒体元素：空格规则保持原样，没有可播放媒体时既不播放也不报错；滚轮/拖动/双击/缩放/旋转/全屏外的图片手势都不生效；提示不自动聚焦，空格也不会把焦点移到提示。媒体内容在就绪前（视频/音频 `loadedmetadata`，图片解码完成）以 `visibility: hidden` 隐藏，就绪后才显示；未就绪即失败时保持隐藏并直接显示提示，切换不闪出默认尺寸黑框/破图/音频卡。

**加载失败提示**：图片/视频/音频条目加载或解码失败时（无效 MP4、坏 PNG、无效 MP3、浏览器不支持的编码、外部图片被 CSP/网络阻断等），查看器在 `.media-stage` 内显示与类型不支持共用的居中提示：提示直接落在舞台背景上（无独立背景、边框或圆角，仅图标圆底使用 M3 容器色）；error 图标、`role="alert"`，标题「无法预览这个文件」、说明「文件可能已损坏，或使用了当前浏览器不支持的格式。」。原生 `img`/`video`/`audio` 元素保持挂载（不卸载，`video.error` / `audio.error` / `img.naturalWidth===0` 状态成立），**就绪前**舞台缺少 `is-media-ready` 类、**失败时**加 `has-notice` 类，均以 `visibility: hidden` 视觉隐藏媒体内容（不是 `display: none`，保留元素与布局）；媒体仅在就绪后（图片 `load` 且 `naturalWidth>0`、音视频 `loadedmetadata`，舞台加 `is-media-ready`）才可见，未就绪即失败时不会先闪出默认 300×150 视频黑框、破图 alt 或音频卡片；图片失败时仍保留现有缩放状态与图片控件（`isImage=true`，缩放/旋转变换继续可用）。提示出现时不自动消失、保持对话框打开、不自动聚焦提示、不新增/修改工具条 aria-label；**失败与就绪状态按条目访问代次隔离**：切换条目（含视频→视频、音频→音频复用节点换 `src`）时旧代次立即失效，迟到事件不会显示提示或露出媒体，失败状态重置、旧提示不残留；错误事件即使早于提交后的 effect 到达也不会被清掉，已缓存/已失败的图片与已报错的媒体在提交后补检，因此直接打开坏文件也稳定显示提示；超出播放列表首尾时仍按原边界停在首尾；Esc/关闭按钮/背景关闭与焦点归还规则不变。`unsupported` 条目的提示使用 info 图标、`role="status"`、`aria-live="polite"`，标题「暂不支持预览这种文件类型」、说明「可以下载后使用其他应用打开。」，无媒体元素、无缩放/旋转控件、光标 `default`；提示仍保持查看器打开、可切换/关闭，网页全屏与原生全屏下提示可见，关闭回焦规则与其他条目一致（MED-02 覆盖播放列表与入口）。

全屏两种模式：原生全屏对 `.media-panel` 调 `requestFullscreen()`（`f` 或全屏按钮），进入后 `.media-panel:fullscreen` 铺满、按钮 `aria-label` 变「退出全屏」，`fullscreenchange` 同步状态，退出/再次点击/`Esc` 后回到「全屏」；`requestFullscreen` 被拒绝或不支持时静默保持窗口状态、不报错。网页全屏由 `w` 或网页全屏按钮切换 `.media-viewer.is-web-full`，宽高 `100vw/100dvh`、`aria-pressed` 与 `aria-label`（「网页全屏」/「退出网页全屏」）同步；两种模式都触发图片重 fit。原生全屏中按 Esc 先由浏览器退出全屏、对话框保持打开并回到窗口 fit；再按 Esc 才关闭对话框。全屏请求需要用户手势（真实指针/键盘/带 userGesture 的求值）。

关闭与动效：打开时对 `dialog` 做 220ms 位移/缩放、对内容层做 180ms 淡入、遮罩 180ms 淡入；`prefers-reduced-motion: reduce` 时全部跳过。关闭时先加 `.is-closing`（`.media-panel` 禁用指针事件），`dialog` 做 140ms `opacity 1→0` + `scale(1→.97)`，`::backdrop` 走 `media-backdrop-out .14s` 同步淡出；动画 `finished` 或 200ms 超时兜底（防止动画暂停卡在 `is-closing`）后真正 `dialog.close()` 并清理 `is-closing`、取消当前播放列表与网页全屏状态。减动效下打开不创建任何 JS/backdrop 动画，关闭同步完成且不出现 `.is-closing`。Esc/cancel、关闭按钮与背景关闭都归还焦点到当前条目 `lastFocus`（原始 `<img>` 补 `tabindex="-1"` 后聚焦；见 MED-02）。模态 `<dialog>` 的 Tab 在弹层控件间循环；首尾之间会有一步落在 `document.body`（不是背景行/链接），背景目录行不可聚焦。图片模式下空格在对话框上 `preventDefault`，不滚动背景也不改变换。快速关闭后立刻从目录重新打开新条目时，旧关闭定时器/动画的 generation 检查保证不会关掉新打开的查看器；快速连按 PageDown 最终索引稳定。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 初始 fit/显示 | 1200×900 图片在 1280×800 窗口 | 缩放 ∈ [0.1,1]、百分比匹配、居中且不超舞台；初始值可在静止 fit 的 3% 内 | 集成 |
| 全局查看器首屏 | 目录页加载完成 | `.media-viewer-host` 与 `dialog.media-viewer` 各 1；未挂载 `media` 岛；页面清单为 `appearance nav dirrows dirzip more totop scrollbar` | 集成 |
| 适应窗口/1:1 | `0`、适应按钮、`1`、1:1 按钮 | fit 精确等于舞台 fit；1:1 为 100%、1200×900、偏移 0 | 集成 |
| 按钮/键盘缩放 | `in/out`、`+/-/=/_` | 每次 ×/÷1.25；中心不变；百分比同步 | 集成 |
| 工具条图标 | 图片模式打开查看器 | 适应窗口 `fit_screen`、旋转 `refresh`、网页全屏 `open_in_full`、原生全屏 `fullscreen`；网页全屏不再与适应窗口共用图标；子集包含 `open_in_full` | 集成 |
| 缩放上下限 | 连续放大/缩小 | 夹在 8×（800%）与 0.1×（10%），继续按不越界 | 集成 |
| 旋转 | 旋转按钮、`r` | 每次 +90° 并清偏移；包围盒宽高互换、中心不变；循环回 0 | 集成 |
| 方向键平移 | 方向键/Shift+方向键 | 20px/60px；每次覆盖两轴（只动对应轴） | 集成 |
| 滚轮锚点 | 指针在舞台偏心处滚轮放大/缩小 | 缩放符合 exp 因子，指针下图像点保持不动 | 集成 |
| 鼠标拖动 | 左键按下移动 | 拖动中实时平移，释放后保持；中心移动量=拖动增量，缩放不变 | 集成 |
| 触摸拖动 | 触摸 pointer 拖动 | 平移生效；`touch-action:none`、`grab` 光标 | 集成 |
| 双击切换 | fit ↔ 1:1 | 双击从 fit 到 1；再次双击回 fit；偏移归零 | 集成 |
| resize 重 fit | 视口 1280×800 → 1000×600 → 还原 | 旋转/偏移清零并按新舞台 fit；还原后再次 fit | 集成 |
| 极端宽高比 | 20000×10、1600×10、32×32 | 20000 宽被夹到 0.1（10%）；1600×10 保持 160:1；32×32 fit=1 可放大 | 集成 |
| 原生视频 | WebM（支持时） | controls/playsinline/preload、不自动播放、初始暂停、焦点在 dialog 时空格播放/暂停 | 集成（条件） |
| 焦点在媒体/按钮 | 媒体自身或工具条按钮聚焦 | 媒体焦点空格交给原生（JS 不调用 play/pause）；按钮焦点空格激活按钮且不切媒体 | 集成（播放条件） |
| 播放结束 | ended 后按空格 | 先回 0 再播放，`ended=false`、`paused=false` | 集成（播放条件） |
| 切换暂停重置 | 视频→视频、音频→音频、音频→图片 | 旧媒体暂停并 `currentTime=0`；同类型复用节点换 `src` | 集成（播放条件） |
| 播放列表计数 | MED-03 根目录 12 个媒体行 | 打开 `f-large.png` 为 `6 / 12`；连按 3 次 PageDown 到 `d-extreme.png` 为 `4 / 12`；`l-bad.mp3` 为末项 `12 / 12` | 集成 |
| 坏视频加载失败 | `a-broken.mp4` | 原生 `video.error`、video 保持挂载且 `visibility: hidden`、`has-notice`；提示 `role=alert` + error 图标 + 已定标题/说明、居中、不自动消失、不自动聚焦、对话框保持打开；直接打开连续 3 次都出现提示；PageDown 到正常视频后提示消失且元数据就绪后媒体可见；再 PageUp 切回坏视频时提示出现、video 隐藏且不标记就绪 | 集成 |
| 坏图片加载失败 | `k-bad.png` | `img.naturalWidth===0`、img 保持挂载且隐藏；提示 `role=alert`；图片缩放/旋转控件保留且缩放状态在提示期间继续可用；PageUp 到正常音频后提示消失并随就绪显示卡片 | 集成 |
| 坏音频加载失败 | `l-bad.mp3` | 原生 `audio.error`、audio 与音频卡片保持挂载且卡片隐藏；末项 `12 / 12`、下一项禁用；提示 `role=alert`；PageUp 到正常音频后提示消失且卡片在元数据就绪后恢复可见 | 集成 |
| 就绪前隐藏与提示样式（2027-01-02） | 坏视频/坏音频/坏图片直接打开与好↔坏切换（含视频→视频、音频→音频复用节点）；提示背景 | 帧采样期间媒体内容在就绪前不可见（可见的视频/音频/图片必须已就绪且无提示）；坏条目只出现提示，不闪默认 300×150 黑框、破图 alt 或音频卡片；提示无自身背景、边框与圆角（背景透明、border 0、radius 0），直接使用舞台背景；图标圆底保留 secondary/error 容器色 | 集成 |
| 不支持类型提示 | `unsupported/scan.tif` | 无媒体元素、无缩放/旋转/适应/1:1 控件、光标 `default`；`role=status` + `aria-live=polite` + info 图标 + 已定标题/说明；不自动消失/不自动聚焦；空格/滚轮/拖动无操作无异常；网页全屏与原生全屏下提示可见；两次 Esc 先退全屏再关闭并回焦行 | 集成 |
| 原生全屏 | 按钮、`f`、再次按钮、Esc | 面板进入全屏、标签/状态同步、重 fit；Esc 先退全屏再关对话框 | 集成 |
| 全屏拒绝/不支持 | `requestFullscreen` reject / undefined | 静默保持窗口状态与「全屏」标签，无异常 | 集成 |
| 网页全屏 | 按钮、`w` | `.is-web-full` 铺满视口、`aria-pressed`/标签同步、重 fit；再次关闭恢复窗口 fit | 集成 |
| 关闭动画 | 正常动效关闭 | 同步出现 `.is-closing`、140ms 动画运行、backdrop 0.14s；结束后清理 | 集成 |
| 关闭兜底 | `animate()` 永不 resolve | 仍由 200ms 定时器关闭（实测 ≥150ms 且有限时间内完成） | 集成 |
| Esc/背景/关闭按钮 | 三种关闭入口 | 三种入口都回焦当前行/锚点/原始图片；背景点击关闭不导航 | 集成 |
| 减动效 | `prefers-reduced-motion: reduce` | 无入场/关闭/遮罩动画；关闭同步且无 `.is-closing`；Esc 仍关闭并回焦 | 浏览器 |
| 模态 Tab | 连续 Tab 14 次 | 焦点只在 dialog 内或 body；不落到背景目录行/链接；可回到关闭/下一个媒体按钮 | 集成 |
| 图片空格防滚动 | 图片模式按空格 | 不滚动内容卡/窗口、变换不变、`defaultPrevented=true` | 集成 |
| 快速关闭重开 | 关闭后立即点另一行 | 旧关闭不生效，新条目保持打开 450ms 后仍显示新图 | 集成 |
| 快速翻页 | 连按 3 次 PageDown | 最终条目与计数一致（4 / 12） | 集成 |
| 控制协议窄契约 | 嵌入 app.js | 10 个 `data-media` 动作名与 12 个可访问标签键（其余按钮/焦点/打印/动效行为由浏览器场景断言） | 单元（窄控制协议） |

## 验证映射

- 夹具：[`tests/fixtures/media/preview/MED-03/README.md`](../../../../tests/fixtures/media/preview/MED-03/README.md)（真实尺寸 PNG：1200×900、300×1200、32×32、1600×10、20000×10；真实 WebM/MP4/WAV/MP3；无效 `a-broken.mp4`、坏 `k-bad.png` 与坏音频 `l-bad.mp3`；根目录 12 个媒体行 + 只读 `readme.md` 非媒体行；`unsupported/scan.tif` 为不支持项，不计入根目录媒体行）。
- 单元测试：[`tests/unit/media/preview/med_03_keyboard_focus_fullscreen_motion.rs`](../../../../tests/unit/media/preview/med_03_keyboard_focus_fullscreen_motion.rs)，只保留内嵌产物中稳定的控制协议窄契约：10 个 `data-media` 动作名与 12 个可访问按钮标签（含「预览 」前缀与 `1:1` 文本）。已删除压缩 `app.js`/`app.css` 的键名、计时器、CSS 规则与媒体属性字面量匹配：键盘别名/空格/PageUp-PageDown、全屏两种模式、140ms/200ms 关闭兜底、减动效、打印隐藏、触摸手势、图标映射与 ARIA 动态状态全部由集成浏览器场景（`_preview-med03.mjs`、`_interaction-09.mjs`）断言；提示不是新的工具条动作，不改变这组窄契约（role/文案/图标/隐藏与重置由集成浏览器场景断言）；工具条焦点环与对话框无 outline 由 `_preview-med03.mjs` 的 Tab 焦点检查补充覆盖。
- 集成测试：[`tests/integration/media/preview.mjs`](../../../../tests/integration/media/preview.mjs) 的 `MED-03`（实现于 `_preview-med03.mjs`），用真实 Chrome 的 CDP 指针/滚轮/触摸/键盘与 Fullscreen API 断言几何、变换、播放、焦点、工具条图标、全屏、关闭时序与减动效；音视频播放断言仅在浏览器 `canPlayType`/元数据可用时执行，否则仍断言原生元素与结构；加载失败/不支持提示断言 role/文案/图标/居中/无自身背景与边框/不自动消失/不聚焦/媒体挂载与 `visibility: hidden`/就绪前隐藏、就绪后显示/切换重置/直接打开坏文件稳定提示/关闭回焦，以及不支持项的空格、手势、全屏与焦点路径。
- 实现入口：[`web/src/islands/media.tsx`](../../../../web/src/islands/media.tsx)（图片变换/工具条/舞台/dialog、就绪门控与共享提示）、[`web/src/islands/media/notice.tsx`](../../../../web/src/islands/media/notice.tsx)（`MediaNotice` 与 `useMediaState`：按条目访问代次记录就绪/失败状态与共享错误处理）、[`web/src/islands/media-hooks.ts`](../../../../web/src/islands/media-hooks.ts)（公开入口；`useMediaTransform` 在 [`media/transform.ts`](../../../../web/src/islands/media/transform.ts)，`useMediaGestures`/`useFullscreen`/`useImageRefit` 在 [`media/gestures.ts`](../../../../web/src/islands/media/gestures.ts)，`useMediaKeys` 在 [`media/keys.ts`](../../../../web/src/islands/media/keys.ts)，`useMediaClose` 在 [`media/dialog.ts`](../../../../web/src/islands/media/dialog.ts)）、[`web/src/icons.tsx`](../../../../web/src/icons.tsx)（`info`/`error` 图标映射）、[`web/src/styles/media.css`](../../../../web/src/styles/media.css)（共享提示、就绪/光标与 `visibility` 隐藏规则）、[`web/src/styles/base.css`](../../../../web/src/styles/base.css) 与 [`web/src/styles/m3.css`](../../../../web/src/styles/m3.css)（全屏/减动效/焦点/手势样式）。

## 行为边界

- **初始 fit 的动画补偿**：打开动画期间 `dialog` 有 `translateY(10px) scale(.985)`，`stage.getBoundingClientRect()` 会反映该缩放；`useMediaTransform::measureFit()` 用 `getComputedStyle(dialog).transform` 的矩阵缩放除回得到布局 stage，且 `useMediaDialog` 在动画 `finished` 后再执行一次 `reset()`，因此初始 scale 与静止后的精确 fit 一致（集成以 0.2% 容差断言动画稳定后的初始 fit，并校验显示百分比）。按 `0`/适应窗口/`resize`/全屏重 fit 继续得到精确值。
- **关闭完成时间不按 140ms 硬断言**：声明动画为 140ms、兜底为 200ms；headless 下动画/定时器可被渲染负载拉长（实测远超 140ms），因此集成测试断言声明时长、`.is-closing`、backdrop 名称与兜底在有限时间内完成（≥150ms、≤3s），而不是墙钟精确 140ms。
- **同类型音视频切换复用节点**：视频→视频、音频→音频只替换 `src` 而不是卸载后重建；暂停与 `currentTime=0` 仍成立。只有跨类型（视频→图片/音频）才会卸载旧元素。
- **Esc 与原生全屏**：原生全屏中的第一次 Esc 由浏览器消费为退出全屏，不触发 dialog 的 cancel；对话框保持打开并在窗口模式重 fit；第二次 Esc 才关闭并回当前行焦点。
- **空格交给原生控件**：焦点在媒体元素本身时，媒体查看器的 keydown 直接返回，不调用 `play/pause`；实际播放/暂停由 Chrome 原生控件决定（本机实测会切换）。测试只断言「媒体查看器未调用 JS play/pause 且焦点仍在媒体上」，避免绑定不同平台的原生空格行为。
- **方向键不是累加**：方向键每次把对应轴设为步长并将另一轴归零；Shift 步长为 60px。若期望连续拖动式多轴累积需改产品行为与测试。
- **快速连按 PageDown 的索引稳定**：播放列表索引在 hook 内维护同步 ref，`go()` 读取最新索引而非渲染闭包值；同一任务内连续 3 次 PageDown 不会被合并成一次（集成以同一任务内连续键盘事件验证快速翻页，其余单页/翻页仍用真实 CDP 按键）。
- **Tab 的中间 body 停靠点**：模态 dialog 的 Tab 循环在最后一个按钮与第一个按钮之间会有一站 `document.body`；背景目录行/链接始终不可聚焦。这是浏览器对 `showModal` 的实测行为，测试允许 `BODY` 但不允许背景控件。
- **全屏 API 需要用户手势**：无手势调用会被浏览器拒绝；集成通过真实指针/键盘点击触发，`requestFullscreen` 被拒或不存在时静默忽略，标签保持「全屏」。
- **播放条件性**：音视频解码取决于浏览器（本机 Chrome 支持 WebM、MP4/H.264、WAV、MP3、M4A、FLAC、Opus）。测试只有在 `canPlayType` 与元数据加载成功时才断言真实播放、ended 重置与切换归零；否则在日志输出可检索的 `SKIP` 行并只断言原生元素与结构，避免跨平台误报（不改 runner 计数）。
- **错误媒体源与提示**：D3 后音频/视频扩展始终按二进制原字节返回（即使字节为无 NUL 文本也不会再被嗅探为源码页，见 MED-01），无效 `.mp4`/`.mp3` 会进入 `video/mp4`/`audio/mpeg` 由原生元素报解码错误；本夹具使用含 NUL 的无效二进制容器以贴近真实损坏文件，坏图片使用图片扩展强制二进制后的无效 PNG 字节，原生 `<img>` 报错但查看器不崩溃，改为显示加载失败提示。
- **就绪前与加载失败仅视觉隐藏**：媒体内容在就绪前（舞台无 `is-media-ready`）或失败时（`.media-stage.has-notice`）由 `visibility: hidden` 隐藏（不是 `display: none`，也不卸载），因此 `video.error`/`audio.error`/`img.naturalWidth===0` 与图片缩放状态继续成立；媒体就绪后（图片 `load`、音视频 `loadedmetadata`）才可见，切换或直接打开坏文件不会先闪默认尺寸黑框/破图/音频卡。失败/就绪状态按条目访问代次记录，切换条目（含同类型节点复用换 `src`）立即失效旧代次，错误事件早于提交后 effect 也不会被空清理抹掉；提示不自动消失、不自动聚焦、不新增/修改现有工具条 aria-label，关闭后旧提示不残留。
- **不支持项的键盘与焦点**：`data-media="unsupported"` 没有媒体元素，`isImage=false`，因此不显示缩放/旋转/适应/1:1 控件、stage 光标 `default`；空格在无媒体元素时不播放不报错，滚轮/拖动/双击无操作；网页全屏与原生全屏按钮仍可用且提示保持可见；提示 `role=status` + `aria-live=polite`，不自动聚焦，Esc/关闭按钮/背景关闭回焦规则与其他条目一致（播放列表/入口见 MED-02）。
- **提示与原型一致**：类型不支持与加载失败共用 `.media-stage` 内同一居中提示（`max-width: min(420px, calc(100% - 48px))`、`padding: 28px 30px`、无背景/边框/圆角/阴影，直接落在舞台背景 `--md-sys-color-surface-container-lowest` 上；≤640px 时 `padding: 22px 20px`）；仅 info 图标圆底用 secondary 配色、error 图标圆底用 error 配色；unsupported 为 `role=status` + `aria-live=polite`，失败为 `role=alert`。
- **静态契约在 A7 收敛后的边界**：键位处理、关闭动画时序、`preload`/`playsinline`/`controls`、图标映射、打印/减动效 CSS 与 `aria-modal`/`aria-live`/`aria-pressed` 均已由真实 Chrome 行为断言覆盖，不再用压缩产物字符串重复锁定；仅保留 `data-media` 动作名与按钮可访问标签这一跨 CSS/浏览器/辅助技术的协议。
- **自动化前台提示**：关闭模态 `<dialog>` 后 headless 页面会落入后台，后续鼠标移动延迟约 5 秒并节流媒体元数据；测试辅助在真实指针/滚轮/触摸/键盘前调用 `Page.bringToFront`。这是测试环境行为，不是产品行为。
