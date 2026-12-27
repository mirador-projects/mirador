# 全站导航媒体文件接入媒体岛（2026-12-27）

## 1. 背景与范围

用户反馈：在顶栏「全站导航」浮层里点击媒体文件（截图路径 `/assets/file-icons/audio.svg`）时，浏览器直接打开原文件，没有使用媒体查看器；同时确认导航浮层 CSS 本身没有问题（此前对比未发现差异）。本次只改导航媒体入口：

- 全站导航树里的图片、视频、音频文件（`/_nav` 节点带 `media`）在普通左键点击时改为打开现有媒体查看器：关闭导航浮层、保持当前页面与 URL、不触发文件导航；查看器为单条播放列表（无上一项/下一项与计数）。
- 当前页已挂载媒体岛（目录页有媒体行、Markdown 文档页）时，通过 `mirador:media-open` 事件复用该查看器；没有媒体岛时（源码页、错误页、没有媒体行的目录页）由导航岛临时挂载同一查看器，导航岛卸载/客户端换页时销毁。
- 带 Ctrl/Cmd/Shift/Alt 的点击、中键/右键以及浏览器不支持 `showModal` 时不被拦截，保持原链接语义；Media 预览能力关闭时导航节点不输出 `media`，仍直接导航原文件。
- 导航浮层 CSS、布局、文案和目录行/文档图片的播放列表行为不变；目录行点击、排序、返回定位不变。
- 不改动页面 `data-islands` 清单：源码页仍不挂 `media` 岛。

## 2. 改动与测试映射

| 层 | 改动 | 测试 |
|---|---|---|
| 导航载荷 | `src/server/nav.rs`：`NavNode` 新增可选 `media`（`image`/`video`/`audio`，仅 Media 预览启用且文件为媒体时输出）；目录、其他文件与关闭 Media 预览时省略 | `tests/unit_browse.rs::nav::brw_07_nav_payload_security`（payload 字段、目录省略、Media 关闭）；`tests/integration/browse/_nav-07.mjs`（HTTP 字段） |
| 导航交互 | `web/src/islands/nav.tsx`：媒体文件左键点击关闭抽屉并打开查看器；修饰键/非左键/无 `showModal` 走原链接；`mountNav` 管理临时查看器并在卸载时销毁 | `tests/integration/browse/_nav-08.mjs`（源码页从导航打开封面图、单条、无岛错误、Esc 回焦）；`tests/integration/media/_preview-med02.mjs` |
| 媒体查看器 | `web/src/islands/media-hooks.ts`：`MEDIA_OPEN_EVENT` 事件与 `MediaOpenRequest`；`media.tsx`：`MediaViewer` 支持 `initialItem`、抽出 host 销毁逻辑、新增 `mountDetachedMediaViewer` | MED-02 浏览器集成（目录/文档页复用、源码页临时查看器、换页清理、修饰键、`showModal` 缺失、Media 关闭回退）；既有 MED-02/MED-03 回归 |
| 规范与夹具 | 更新 `BRW-07`、`BRW-08`、`MED-02` 规范、分支矩阵、已知边界与验证映射；BRW-08 夹具新增 `cover.png`（64×64 真实 PNG）与说明；MED-02 夹具 README 补充源码页入口路径；`docs/architecture.md` 同步 | `node tests/check-feature-map.mjs`、`node tests/check-doc-links.mjs` |
| 证据与记录 | 真实实现截图 4 张、证据 README、本报告、`CHANGELOG.md`、验收计数 | 见下 |

## 3. 环境

- macOS 27.2.1（aarch64）
- `rustc 1.101.0`
- `node v22.22.3`
- Google Chrome 159.0.8154.113（headless，真实二进制 `target/release/mirador`）

## 4. 验收结果

- `cargo test --locked`：**Rust 523 passed / 1 ignored / 0 failed**。
- 局部功能：
  - `node tests/run-feature.mjs BRW-07 BRW-08 MED-02 --jobs 1`：**3 features / 219 assertions passed / 0 failed**（BRW-07 63、BRW-08 58、MED-02 98）。
  - 其中新增：BRW-08 导航媒体点击 3 条断言；MED-02 导航媒体 15 条断言（目录页有/无媒体岛、文档页复用、源码页临时查看器、单条播放列表、换页清理、修饰键、`showModal` 缺失、Media 关闭回退等）。
- 全量 `bash tests/run-all.sh`：**ALL LOCAL CHECKS PASSED**
  - Rust **523 passed / 1 ignored / 0 failed**
  - 功能集成 **88 features / 8548 assertions / 0 failed**
  - 功能追踪 13 大类 / 21 小类 / 88 功能点 / **1373 分支行** / 88 集成场景
  - 源码契约 **391** 项；文档链接 **1482** 项（最终索引复跑）
  - 代码规模 生产 **145** 文件 / 测试 **254** 文件 / 生产函数 **1959**，超限 0
  - CSS/JS 基线、cargo audit/deny、release 构建、baseline-probe、源码性能、产物冒烟 7/7 通过
- 说明：首次运行 `run-all` 时，新证据 README 的相对链接层级写错且报告尚未创建，文档链接门禁报 4 missing（1477 checked）并失败；修正证据链接、补齐本报告与索引后重跑，全绿。这是本次文档改动被门禁拦下的真实失败与修复记录，不是偶发失败。

## 5. 证据

- 证据目录：[`docs/testing/evidence/2026-12-27/nav-media-preview/`](../evidence/2026-12-27/nav-media-preview/README.md)
  - `01-nav-file-icons-open.png`：`/assets/file-icons/` 打开全站导航，导航树列出 `audio.svg` 等媒体文件。
  - `02-nav-opened-audio-svg.png`：从导航点击 `audio.svg` 后打开媒体查看器（单条、URL 仍为 `/assets/file-icons/`、导航关闭）。
  - `03-nav-source-page-open.png`：源码页（无 `media` 岛）打开导航。
  - `04-nav-source-detached-viewer.png`：源码页从导航点击 `d-extreme.png`，由导航岛临时查看器打开，URL 不变。
- 复现：`node tests/run-feature.mjs BRW-07 BRW-08 MED-02 --jobs 1`；或启动演示服务后按证据 README 的路径手动点击。

## 6. 已知边界与未覆盖项

- 导航媒体查看器是**单条播放列表**：不读取当前目录媒体行组成列表，也没有上一项/下一项；目录行/文档图片的播放列表逻辑保持原样。
- 点击导航媒体会先关闭导航浮层，保持当前页面与 URL；`Esc` 关闭查看器后焦点回到 `#nav-toggle`；点击关闭按钮/背景不回焦（沿用查看器既有规则）。
- 没有媒体岛的页面（源码页、错误页、无媒体行的目录页）由导航岛临时挂载同一查看器；临时 host 在导航岛卸载/客户端换页时销毁。同一页面重复从导航点媒体会复用该临时查看器；整页刷新自然重建。
- 带 Ctrl/Cmd/Shift/Alt 的点击、中键/右键与不支持 `showModal` 的环境保持原链接导航；集成测试覆盖 Ctrl 点击与 `showModal` 缺失，中键/右键由浏览器默认行为处理、未单独自动化。
- Media 预览关闭时导航节点无 `media`，直接打开原文件；`loading_scene` 仍按既有规则输出 `preview`（本次未改）。
- 导航浮层 CSS/布局未改动；源码页 `data-islands` 仍不含 `media`（本次未改全局岛清单）。
- 未新增界面文案、布局或新组件：复用现有媒体查看器，因此未另做原型与文案清单审核。
- 未单独自动化键盘 Enter 激活导航媒体链接（与左键共用 click 事件路径）；未做真实触摸设备点按滚动/焦点测试。
