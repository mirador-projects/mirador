# 全量审计整改 Wave 4 证据（2026-12-29）

对应报告：[`2026-12-29-remediation-wave4.md`](../../../reports/2026-12-29-remediation-wave4.md)。

## A. 全量/定向/工作流日志

- [`run-all-1-summary.txt`](run-all-1-summary.txt)：`bash tests/run-all.sh` 合流全绿摘要（`ALL LOCAL CHECKS PASSED`；Rust 620 passed / 0 failed / 1 ignored；93 features / 10370 assertions；源码契约 64；分支行 1604；代码规模 194 生产 / 289 测试 / 2373 函数）。
- [`targeted-summary.txt`](targeted-summary.txt)：Wave 4 定向 36 功能点（3253 assertions）与 DLV-05/PLG-10 修复复跑（87 assertions）摘要。
- [`logs/`](logs/)：12 份工作流执行日志（`wave4-backend/frontend/ui/settings/test-contracts`、`wave4b-backend/plugins/settings-process/validation/harness`、`arch-a3b`、`wave5-runtime`），含逐项改动、测试、接受边界与验证；原 `.logs/audit/*.md` 原样复制为 `.txt`，避免证据目录内嵌相对链接被文档链接门禁误判。
- 备注：首轮全量发现的 DLV-05 runner-probe 缺 `mkdir` 与 PLG-10 旧 `field:null` 期望属于本次测试适配，修复后复跑并全量通过；非 flaky。

## B. UI 重构视觉证据（task-26）

范围：task-26（F4 媒体 opener 协议、F8 CSS 分层/死规则清理、UI-A2 滚动轨道共享、UI-A3 菜单显式协议、UI-A5 样式顺序、F11/F13/F15 共享辅助）在行为保持前提下的真实浏览器对照。

## 方法

- 真实二进制（按当前 `target/release/mirador` 或 `MIRADOR_BIN`）+ 真实 headless Chrome + 临时 root/配置/随机空闲端口，确定性固定文件 mtime。
- 采集脚本：[`visual-capture.mjs`](visual-capture.mjs)（自包含相对路径与临时目录：`node visual-capture.mjs <outDir>`；基线在改动前运行，after 在全部改动后运行）。
- 固定 `prefers-reduced-motion: reduce`、固定视口、鼠标停在 (1,1)、等待字体/岛屿就绪，逐页截图；同一套脚本连续两次基线运行 15/15 像素一致（确定性自检）。
- 像素对比：Pillow `ImageChops.difference().getbbox()` 与 SHA-256 双校验（见 `visual-diff.txt`、`sha256.txt`）。

## 覆盖页面（15 张 × before/after）

| 截图 | 覆盖的改动 |
|---|---|
| `dir-1440.png`、`dir-390.png` | 行操作/媒体行标记（F4）、菜单协议（UI-A3）、ripple（F15）、样式归位（F8） |
| `media-viewer-1440.png`、`media-viewer-390.png` | `media.css`（由 settings.css 迁出的 `.media-nav/.media-count/.media-btn:disabled`） |
| `doc-1440.png`、`doc-390.png` | 通用滚动条轨道（UI-A2）、TOC 与 find/totop 避让 |
| `source-1440.png`、`source-find-1440.png`、`source-format-active-1440.png` | minimap/滚动条共享几何、`--minimap-reserve`、find/totop 偏移、`format.css` 的 `.action.is-active` |
| `settings-run-1440.png`、`settings-global-1440.png` | `settings.css` 移除 format/media/archive 段后的设置页 |
| `archive-lock-1440.png` | `archive.css`（由 settings.css 迁出的 `.archive-lock-*`） |
| `error-404.png` | 通用外壳/滚动条 |
| `roots-1440.png`、`roots-390.png` | 多根选择页（`roots.css` 顺序、外观浮层） |

## 结果

`visual-diff.txt`：**15/15 identical**，`sha256.txt`：before/after 15 对 SHA-256 全部相同。即：容器、媒体查看器、文档、源码（含 find 与格式激活态）、设置、归档锁、错误页、多根选择页在改动前后**逐像素一致**（历史基线采集时 root/配置目录/端口固定）。

**当前脚本复跑说明**：`visual-capture.mjs` 现为自包含随机临时 root/配置/端口；用当前 release 复跑两次，13/15 张与存档 `after/` SHA-256 一致，`settings-run-1440.png` 与 `settings-global-1440.png` 因设置页展示随机临时路径/端口/根路径而每次像素不同（布局结构一致）；其余页面与历史 15/15 证据仍为逐像素一致。设置页的视觉一致性由 CSS 分层/覆盖预算门禁与 UI/SET 浏览器行为断言保证。

## CSS 统计（同一计数脚本，见 `css-stats-after.json` 与 `.logs/audit/wave4-ui-log.md`）

| 指标 | 改动前 | 改动后 |
|---|---|---|
| 样式文件 | 13 | 15（新增 `media.css` 9 行、`archive.css` 54 行） |
| 样式源码总行数（含注释/空行） | 6145 | 5650（-495） |
| 声明数（按选择器拆分） | 7956 | 7282 |
| 出现在多个文件的选择器数 | 292 | 180 |
| 被后续同选择器/同属性覆盖的声明数 | 1268 | 594（-53%） |
| 同文件内被后续声明覆盖数 | 32 | 27 |
| 跨层覆盖门禁预算（`check-css-baseline.mjs`） | — | 594（超出即失败） |

清理动作：删除 222 个“所有声明均被后续同上下文覆盖”的死规则块（666 个选择器-声明）、40 个清空后的空 `@media (hover: hover)` 块、`tokens.css` 中 3 条被后续层完整覆盖的元素默认规则；`settings.css` 中 format（1 条）→ `format.css`、media（3 条）→ `media.css`、archive（21 条）→ `archive.css`。未改动任何有效视觉声明。
