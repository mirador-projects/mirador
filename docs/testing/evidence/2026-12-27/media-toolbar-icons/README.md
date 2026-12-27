# 媒体查看器工具栏图标证据（2026-12-27）

真实实现截图（`target/release/mirador` + headless Chrome，1440×900），不是原型图。

- `01-media-toolbar-distinct-icons.png`：在 `/tests/fixtures/media/preview/MED-02/root/` 打开 `b-wide.png`；工具栏从左到右的图标按钮为：适应窗口（`fit_screen`）、`1:1`（文字）、旋转（`refresh`）、网页全屏（`open_in_full`）、全屏（`fullscreen`）、关闭。网页全屏不再与适应窗口共用 `fit_screen`。

同次浏览器检查（performance resource 条目）：只加载 `material-symbols-rounded-ui.woff2` 等四个预载字体，未请求 5.2 MB 全量字体 `material-symbols-rounded.woff2`；`data-icon` 分别为 `fit_screen` / `refresh` / `open_in_full` / `fullscreen`；`window.__miradorIslands.errors` 为空。图标子集由 `python3 tools/build-assets/subset-material-symbols.py` 重建（61 个图标，约 51 KB，含 `open_in_full` 连字）。

相关规范：[`MED-03`](../../../../../docs/features/media/preview/MED-03.md)、[`UI-10`](../../../../../docs/features/ui/interaction/UI-10.md)；验收报告：[`2026-12-27-media-toolbar-icons.md`](../../../reports/2026-12-27-media-toolbar-icons.md)。
