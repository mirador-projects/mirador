# MED-02 夹具：媒体预览、目录播放列表与图片/音视频控制

- 规范：[`docs/features/media/preview/MED-02.md`](../../../../../docs/features/media/preview/MED-02.md)
- 场景：`node tests/run-feature.mjs MED-02`（集成脚本 `tests/integration/media/preview.mjs`）
- 单元：`cargo test --test unit_media`（`med_02_island_playlist_controls`）

## root/ 内容

- 根目录媒体行（按显示顺序）：`a-pixel.png`（64×64）、`b-wide.png`（800×450）、`c-clip.mp4`（真实 320×180 H.264）、`d-tone.wav`（真实 0.4s WAV）、`e-photo.jpg`。混合 image/image/video/audio/image，用于播放列表、排序与起点。
- `gallery.md`：Markdown 图片入口全分支——`![pixel alt](a-pixel.png)`（alt/标题）、`![space alt](assets/my%20file.png)`（编码路径，href/src 逐字节一致）、`[![badge alt](a-pixel.png)](#badge)`（链接内 badge 不打开）、`![](a-pixel.png)`（空 alt 回退 href）、data URI 图片、外部 `https://example.invalid/ext.png` 图片（场景中用 CDP 阻断外网请求）、原始 HTML `<img id="raw-img" src="a-pixel.png" alt="raw alt">` 与普通链接。
- `assets/my file.png`：带空格的真实 PNG，验证源路径编码与查看器 src。
- `solo/only.png` + `solo/readme.md`：单媒体目录，验证无导航、无计数、翻页键无效。
- `solo/readme.md`（`?raw=1` 源码页）：页面清单不含 `media`；主站全局媒体查看器在启动后已挂载，导航浮层里的媒体文件复用同一全局查看器（不随换页销毁）。
- `unsupported/` 子目录（不影响根目录的 5 个媒体行）：`a-ok.png`（真实 PNG，支持图片）、`b-scan.tif`、`c-clip.avi`、`d-tone.wma`（Binary 类媒体扩展，行标记 `data-media="unsupported"`）、`notes.txt` 与 `module.ts`（非媒体，`module.ts` 是文本类型，即使 `mime_guess` 映射为视频 MIME 也不进入播放列表）。按显示顺序媒体行为 `a-ok.png`（image）、`b-scan.tif`（unsupported）、`c-clip.avi`（unsupported）、`d-tone.wma`（unsupported），供混合播放列表、提示、忽略区、修饰键与导航单条入口测试。
- `solo/`、`assets/` 与 `unsupported/` 是目录行，不是媒体行；根目录媒体行恰好 5 个。

## 覆盖分支

目录行名称/图标/大小（`.meta-size`）/时间（`.meta-time`）/行顶部空白打开；`.dl` 与 `.row-more`/`.more-btn`/`.more-panel` 排除（后三者为事件级合成点击校验，面板展开交互由更多菜单/UI 功能点覆盖）；**显式 opener 协议**：每个媒体行文件名链接带 `data-media-trigger`、`.row-actions` 带 `data-media-ignore`，点击声明忽略区（含操作区空白）不打开查看器/不导航；注入的非 `.dir-row` 媒体列表用同一组属性复用查看器（加入播放列表、按 DOM 位置起播、忽略控件不打开、Esc 回 trigger 焦点）；播放列表由 DOM 顺序组成与起始索引；首尾禁用与 PageUp/PageDown 不循环；单媒体无导航；客户端名称排序改变顺序；切换时旧音视频暂停/归零、图片状态重置；原生音视频控件与不自动播放；`a.zoom` 名称/源、空 alt、data URI、外部 URL、原始 `<img>`、badge 链接不打开；打开前 blur 与焦点在 dialog；Esc/关闭按钮/背景关闭都回当前行/锚点/原始 `<img>`（原始图片补 `tabindex=-1`）；`showModal` 缺失回退导航；媒体行不写返回定位；全站导航点媒体文件（所有主站页面复用全局查看器、单条无播放列表、Ctrl/Cmd/Shift/Alt 修饰键在导航与目录行均不拦截、`showModal` 缺失回退原文件导航）；页面清单不含 `media` 且主站全局 `.media-viewer-host` 启动后存在（含源码/错误/无媒体行目录页），设置页无 host。

`unsupported/` 覆盖：不支持行照常显示文件图标并加入同一播放列表（`n / 4`、上一项/下一项、PageUp/PageDown；点击不支持行起播为该项）；不支持项无媒体元素、无缩放/旋转/适应/1:1 控件、stage 光标 `default`，舞台内居中提示（无独立背景/边框/圆角，直接落在舞台背景上，仅图标圆底保留容器色）`role=status` + `aria-live=polite` + info 图标 + 已定标题/说明，不自动消失、不自动聚焦、不新增/修改工具条标签；切到支持项提示消失、切回重新出现；关闭后无残留提示；行内下载、忽略区空白、修饰键与 `showModal` 缺失保持原语义；导航中的不支持项也打开全局查看器的单条播放列表并显示提示，Esc 回焦导航按钮。外部图片被 CDP 阻断后显示加载失败提示（`role=alert`、error 图标、原生 img 保持挂载并隐藏）由本场景覆盖；好视频/音频在元数据就绪前隐藏、就绪后显示与坏文件/坏音频提示由 MED-03 覆盖。播放条件不满足时在日志输出可检索的 `SKIP` 行。

## 运行与清理

```bash
cargo test --test unit_media
node tests/run-feature.mjs MED-02
```

媒体查看器固定内置（无媒体插件关闭分支）；外部图片请求被 CDP 阻止，不访问外网。音视频播放与暂停归零在浏览器可解码时断言（本机 Chrome 支持 H.264/WAV），否则仍断言原生元素与结构。
