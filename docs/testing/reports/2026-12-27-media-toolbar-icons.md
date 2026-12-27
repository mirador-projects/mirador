# 媒体查看器工具栏：网页全屏改用独立图标（2026-12-27）

## 1. 背景与范围

用户反馈媒体查看器工具栏中「1:1 左边的按钮」（适应窗口）与「网页全屏」图标长得一样，难以区分。核对代码确认：适应窗口使用 `<Icon name="fit" />`（`fit_screen`），网页全屏也复用了同一个 `fit` 图标；原生全屏用 `fullscreen`，旋转用 `refresh`。

本次只改图标：**网页全屏改用 `open_in_full`**，适应窗口保留 `fit_screen`，原生全屏保留 `fullscreen`；按钮顺序、`data-media` 控件值、`aria-label`（网页全屏/退出网页全屏）、快捷键与全部行为不变，不新增/修改界面文案，不调整布局。

## 2. 改动与测试映射

| 层 | 改动 | 测试 |
|---|---|---|
| 图标映射 | `web/src/icons.tsx` 新增 `open-in-full → open_in_full`；`web/src/islands/media.tsx` 的 `data-media="webfull"` 改用 `<Icon name="open-in-full" />` | `tests/unit/media/preview/med_03_keyboard_focus_fullscreen_motion.rs`（内嵌 JS 的图标映射）、`tests/integration/media/_preview-med03.mjs`（浏览器 `data-icon` 实际值） |
| 图标子集 | `web/src/styles/m3.css` 的 UI 图标选择器加入 `[data-icon="open_in_full"]`；运行 `tools/build-assets/subset-material-symbols.py` 重建 `assets/fonts/material-symbols-rounded-ui.woff2`（61 个图标、52604 字节，含 `open_in_full` 连字） | 单元断言选择器含 `[data-icon=open_in_full]`；浏览器实测只请求 UI 子集字体，未请求 5.2 MB 全量字体 |
| 规范/夹具 | `MED-03` 行为、分支矩阵、验证映射；`UI-10` 子集大小/图标映射；`tests/fixtures/media/preview/MED-03/README.md` | `node tests/check-feature-map.mjs`、`node tests/check-doc-links.mjs` |
| 证据 | 真实实现截图与说明 | 见下 |

## 3. 环境

- macOS 27.2.1（aarch64）、`rustc 1.101.0`、`node v22.22.3`、Google Chrome 159.0.8154.113（headless）
- 图标子集重建使用临时 venv 中的 `fonttools` + `brotli`（仅本地构建工具，不加入仓库）

## 4. 验收结果

- 局部：`cargo test --locked --test unit_media preview::med_03` → 4 passed；`node tests/run-feature.mjs MED-03 --jobs 1` → **MED-03 PASS=87 FAIL=0**（原 86，新增 1 条工具栏图标断言）。
- 失败与修复：首次全量在 `rustfmt` 门禁失败（新单元测试 `assert!` 换行未格式化），执行 `cargo fmt --all` 后重跑；这是本次改动导致的真实门禁失败，不是偶发。
- 浏览器实测：`data-icon` 为 `{fit: fit_screen, rotate: refresh, webfull: open_in_full, fullscreen: fullscreen}`；只请求 `material-symbols-rounded-ui.woff2` 等四个预载字体，`fullFontRequested=false`；岛错误为空。
- 全量 `bash tests/run-all.sh`：**ALL LOCAL CHECKS PASSED**
  - Rust **523 passed / 1 ignored / 0 failed**
  - 功能集成 **88 features / 8549 assertions / 0 failed**
  - 功能追踪 13 大类 / 21 小类 / 88 功能点 / **1374 分支行** / 88 集成场景
  - 源码契约 **391** 项；文档链接 **1490** 项
  - 代码规模 生产 **145** 文件 / 测试 **254** 文件 / 生产函数 **1959**，超限 0
  - CSS/JS 基线、cargo audit/deny、release 构建、baseline-probe、源码性能、产物冒烟 7/7 通过

## 5. 证据

- [`docs/testing/evidence/2026-12-27/media-toolbar-icons/`](../evidence/2026-12-27/media-toolbar-icons/README.md)
  - `01-media-toolbar-distinct-icons.png`：`b-wide.png` 的图片查看器工具栏，`1:1` 左侧为适应窗口（`fit_screen`），右侧依次为旋转（`refresh`）、网页全屏（`open_in_full`）、全屏（`fullscreen`）。
- 复现：`node tests/run-feature.mjs MED-03 --jobs 1`，或在演示服务打开任意图片查看器查看工具栏。

## 6. 已知边界与未覆盖项

- 仅替换网页全屏的图标；适应窗口、原生全屏与旋转的图标保持原样。工具栏顺序、按钮 `data-media`、`aria-label`、快捷键（`0`/`1`/`r`/`w`/`f`）与布局未改。
- 视频/音频模式没有适应窗口/1:1/旋转；网页全屏的 `open_in_full` 图标在两种模式都生效。
- `open_in_full` 已进入 UI 子集；未新增其它图标。图标子集脚本对未使用的 `format_list_bulleted` 仍给出既有的选择器提示，与本次改动无关。
- 未单独做真实触摸设备与屏幕阅读器人工验证；`aria-label` 保持「网页全屏/退出网页全屏」，现有 MED-03 键盘/焦点/ARIA 断言继续通过。
