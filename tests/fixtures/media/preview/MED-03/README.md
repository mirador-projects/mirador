# MED-03 夹具：键盘、焦点、全屏、关闭动画与减动效

- 规范：[`docs/features/media/preview/MED-03.md`](../../../../../docs/features/media/preview/MED-03.md)
- 场景：`node tests/run-feature.mjs MED-03`（集成脚本 `tests/integration/media/preview.mjs`）
- 单元：`cargo test --test unit_media`（`med_03_keyboard_focus_fullscreen_motion`）

## root/ 内容

按文件名排序的 12 个根目录媒体行（播放列表顺序即 `a`..`l`）：

- `a-broken.mp4`：含 NUL 的无效 MP4 容器，进入 `video/mp4` 后原生元素报解码错误（坏视频加载失败提示分支）。
- `b-clip.webm`：真实 VP8 160×120 0.6s，视频原生控件/空格/结束重置/同类型切换复用节点；也是坏视频切走后的正常视频。
- `c-clip.mp4`：真实 H.264 320×180 1s，视频→视频切换与全屏/播放列表验证。
- `d-extreme.png`：1600×10 RGB，极端宽高比长条。
- `e-giant.png`：20000×10 RGB，用于 fit 下限 0.1 的夹取（真实可解码 PNG）。
- `f-large.png`：1200×900 RGB，主变换/全屏/关闭/焦点样本（fit 小于 1）。
- `g-tall.png`：300×1200 RGB，纵向样本；快速关闭重开的目标条目。
- `h-tiny.png`：32×32 RGB，fit 上限 1 与放大到 125% 的样本。
- `i-tone.wav`：真实 0.4s PCM，音频卡片/空格/同类型切换复用节点。
- `j-tone.mp3`：真实 0.4s MP3，i-tone 的下一项；也是坏图/坏音频切走后的正常音频。
- `k-bad.png`：文本字节的图片扩展，强制作 `image/png` 后原生 `<img>` 加载失败（坏图片加载失败提示分支；图片元素保持挂载与缩放状态）。
- `l-bad.mp3`：含 NUL 的无效 MP3 字节，强制作 `audio/mpeg` 后原生 `<audio>` 报解码错误（坏音频加载失败提示分支，末项 `12 / 12`）。
- `readme.md`：非媒体行，不计入播放列表（确保根目录媒体行恰为 12 个）。
- `unsupported/scan.tif`：`unsupported/` 子目录中的单个不支持媒体类文件（Binary 类、扩展 MIME 为 image/tiff），不计入根目录 12 个媒体行；用于验证不支持项提示、无媒体元素/无缩放控件/光标 `default`、空格与手势无操作、网页全屏/原生全屏与关闭回焦。

## 覆盖分支

初始 fit（动画期间补偿 + 动画结束后重测，初始即精确）与 0.1–8 夹取、适应窗口、1:1、按钮与 `+/-/=/0/1/r/w/f`（含 `_` 与大写 `R/W/F` 别名）键盘、工具条图标（适应窗口 `fit_screen`、旋转 `refresh`、网页全屏 `open_in_full`、原生全屏 `fullscreen`，网页全屏不再与适应窗口共用图标）、缩放上下限、90° 旋转清偏移、方向键/Shift（每次覆盖两轴）、滚轮以指针为锚点的缩放、鼠标与触摸拖动、双击 fit↔1、resize 重 fit、极端宽高比/超大宽度/小图、百分比与 `aria-live`、原生视频/音频属性与不自动播放、空格规则（dialog/媒体自身/工具条按钮）、ended 先回 0、切换暂停归零、错误媒体源、原生全屏（进入/退出/Esc/`f`/`F`/拒绝/不支持）、网页全屏（按钮/`w`/`W`/重 fit）、关闭 140ms 动画与 200ms 兜底、Esc/背景/关闭按钮均回焦当前行、减动效、模态 Tab 约束与工具条焦点环、图片空格不滚动（按键前后变换快照对比）、快速关闭重开的 generation 防竞态、连续 PageDown；单元层只保留 `data-media` 动作名与按钮可访问标签的控制协议窄契约。

加载失败与不支持项：`a-broken.mp4`/`k-bad.png`/`l-bad.mp3` 在原生元素报错后于舞台内显示居中提示（无独立背景、边框或圆角，直接落在舞台背景上；`role=alert`、error 图标、已定标题「无法预览这个文件」与说明「文件可能已损坏，或使用了当前浏览器不支持的格式。」），不自动消失、不自动聚焦、对话框保持打开；原生 video/img/audio 仍挂载但以 `visibility: hidden` 隐藏，图片保留缩放控件与变换状态；坏视频直接打开连续 3 次都稳定出现提示，且切到正常条目后提示消失、媒体在就绪（图片解码完成/音视频 `loadedmetadata`）后可见（视频、图片、音频各自验证）；坏音频作为末项 `12 / 12` 且下一项禁用。帧采样断言媒体在就绪前从不显示、坏视频经播放列表切换（好→坏）时只显示提示而不闪默认 300×150 黑框、音频卡片不闪、坏图 alt 不闪。`unsupported/scan.tif` 覆盖：`role=status` + `aria-live=polite` + info 图标 + 已定标题/说明、无媒体元素、无缩放/旋转/适应/1:1 控件、stage `cursor: default`、不自动消失/不聚焦、空格无播放无报错、滚轮/拖动无操作且无异常、网页全屏与原生全屏下提示保持可见、两次 Esc（先退全屏再关闭）回焦当前行。

## 运行与清理

```bash
cargo test --test unit_media
node tests/run-feature.mjs MED-03
```

所有视频/音频与图片均为夹具内真实文件；无效媒体样本（无效 MP4、坏 PNG、无效 MP3）用于错误分支，`unsupported/` 中的 .tif 仅用于不支持类型提示。播放断言仅在浏览器支持解码时执行（当前 Chrome 可解 WebM、MP4/H.264、WAV、MP3），否则按 `canPlayType`/元数据回退为原生元素与结构断言，并在日志输出可检索的 `SKIP` 行（不改变 runner 通过计数）。自动化在真实输入前调用 `Page.bringToFront`，规避 headless 关闭对话框后页面后台化造成的 5 秒鼠标延迟；这不改变产品行为。
