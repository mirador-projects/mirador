# 全站导航媒体文件接入媒体岛证据（2026-12-27）

本目录记录真实实现后的浏览器状态（`target/release/mirador` + headless Chrome，1440×900），不是原型图。复现路径使用仓库根目录作为 `--root`，演示运行单元为 `demo`。

- `01-nav-file-icons-open.png`：打开 `/assets/file-icons/`，点击顶栏全站导航按钮；导航树展开到 `assets/file-icons`，其中 `audio.svg` 为媒体文件（节点带 `media=image`）。
- `02-nav-opened-audio-svg.png`：在导航浮层点击 `audio.svg` 后，导航浮层关闭、地址仍为 `/assets/file-icons/`（未跳转到 `/assets/file-icons/audio.svg`），媒体查看器以单条播放列表打开 `audio.svg`（工具栏只有查看/缩放/关闭，没有上一项/下一项与计数）。
- `03-nav-source-page-open.png`：直接打开源码页 `/tests/fixtures/media/preview/MED-03/root/readme.md?raw=1`（`data-page="source"`，清单不含 `media` 岛）并打开导航浮层；导航树列出当前目录的图片/音视频文件。
- `04-nav-source-detached-viewer.png`：在该源码页从导航浮层点击 `d-extreme.png`：URL 仍为 `readme.md?raw=1`，导航浮层关闭，媒体查看器由导航岛临时挂载并打开单条图片；`window.__miradorIslands.errors` 为空，`hosts=1`。客户端换页时该临时查看器会被销毁（MED-02 集成场景断言换页后 host 数正确）。

复现命令：

```bash
node tests/run-feature.mjs BRW-07 BRW-08 MED-02 --jobs 1
node tests/run-feature.mjs --list   # 查看功能点与场景
```

截图通过真实鼠标事件（CDP `Input.dispatchMouseEvent`）打开导航并点击媒体文件；状态核对同时读取 `location`、`dialog.media-viewer`、`#nav-panel`、`.media-viewer-host` 与 `window.__miradorIslands`。相关规范见 [`MED-02`](../../../../../docs/features/media/preview/MED-02.md)、[`BRW-07`](../../../../../docs/features/browse/nav/BRW-07.md)、[`BRW-08`](../../../../../docs/features/browse/nav/BRW-08.md)，验收报告见 [`2026-12-27-nav-media-preview.md`](../../../reports/2026-12-27-nav-media-preview.md)。
