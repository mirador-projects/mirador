# 2026-12-27 Markdown 表格列宽规则与共享运行时

## 1. 范围与用户需求

用户要求改进 Markdown 表格预览：不能因为表格内容自然变宽就立刻出现整表横向滚动条；每列需要一个宽度规则，能放下的内容不换行、放不下的在列内换行；表格本身要占满正文区域；只有表格实际宽度超过正文时，才出现横向滚动条。同时要求同步检查并处理离线 HTML、离线包（压缩包）、PDF 和图片（PNG）导出，并尽量共用代码、避免在多个地方重复实现。

经原型多轮确认，最终落地规则：

- 列宽保底 96px；单行内容宽度（含左右单元格内边距）超过 320px 视为长列。
- 短列保持内容宽度、不换行；长列优先拿表格剩余宽度，分到的宽度仍放不下时才在列内换行，长网址/连续英文允许断行。
- 表格能放进正文时铺满正文；只有各列排完后的实际总宽度超过正文宽度时，`.table-scroll` 才出现横向滚动条，页面本身不横向滚动。
- PDF/打印：纸张不能滚动，仍按纸张宽度收拢、继续折行、不裁列，并重置屏幕列宽。
- PNG：表格比正文宽时加宽画布，完整显示整张表，正文文字宽度不变。
- 离线 HTML、离线包：与预览使用同一套表格样式和列宽运行时，`file://` 打开和缩放窗口都生效。
- 未执行 commit、push、开 PR、打 tag 或 Release；改动保留在工作树。

实施前原型与演示保存在 [`docs/testing/evidence/2026-12-27/table-width/prototype/`](../evidence/2026-12-27/table-width/prototype/)（含 `table-width-demo.gif` 与关键状态截图）；用户确认最终规则后开始落生产代码。

## 2. 功能点与测试映射

| 功能点 | 行为变化 | 规范 / 夹具 / 单元 / 集成 |
|---|---|---|
| MD-02 | 裸 HTML `<table>` 的补包从 `app.js` 迁到共享表格布局运行时；Markdown 表格包装不变 | [`MD-02.md`](../../features/markdown/render/MD-02.md)、[`MD-02` 夹具](../../../tests/fixtures/markdown/render/MD-02/README.md)、`md_02_extensions`、[`_render-02.mjs`](../../../tests/integration/markdown/_render-02.mjs) |
| MD-05 | 新增表格列宽/换行/横向滚动规则；新增 12 列宽表滚动用例；裸表格补包与列宽统一 | [`MD-05.md`](../../features/markdown/document/MD-05.md)、[`MD-05` 夹具](../../../tests/fixtures/markdown/document/MD-05/README.md)、[`md_05_document_page_code_bar_zoom.rs`](../../../tests/unit/markdown/document/md_05_document_page_code_bar_zoom.rs)、[`_document-05.mjs`](../../../tests/integration/markdown/_document-05.mjs) |
| EXP-02 | PNG 导出前重算列宽，宽表加宽画布；打印规则复用共享 `tables.css` 并重置屏幕列宽 | [`EXP-02.md`](../../features/export/web/EXP-02.md)、[`EXP-02` 夹具](../../../tests/fixtures/export/web/EXP-02/README.md)、[`exp_02_png_pdf_print_styles.rs`](../../../tests/unit/export/web/exp_02_png_pdf_print_styles.rs)、[`_web-02.mjs`](../../../tests/integration/export/_web-02.mjs) |
| EXP-03 | 单文件导出内嵌共享表格运行时；`@media print` 不再跳过而是整段复用；导出页缩放后重算列宽 | [`EXP-03.md`](../../features/export/web/EXP-03.md)、[`EXP-03` 夹具](../../../tests/fixtures/export/web/EXP-03/README.md)、[`exp_03_standalone_html_embedding.rs`](../../../tests/unit/export/web/exp_03_standalone_html_embedding.rs)、[`_web-03.mjs`](../../../tests/integration/export/_web-03.mjs) |
| EXP-05 | 离线页内联同一份表格运行时；离线 CSS 包含共享表格屏幕/打印规则；离线页打开后计算列宽 | [`EXP-05.md`](../../features/export/web/EXP-05.md)、[`EXP-05` 夹具](../../../tests/fixtures/export/web/EXP-05/README.md)、[`exp_05_offline_package_tokens_security.rs`](../../../tests/unit/export/web/exp_05_offline_package_tokens_security.rs)、[`_web-05.mjs`](../../../tests/integration/export/_web-05.mjs) |
| UI-09 | 打印表格规则集中到 `tables.css`；打印时重置 `col`/`th`/`td` 宽度 | [`UI-09.md`](../../features/ui/interaction/UI-09.md)、[`UI-09` 夹具](../../../tests/fixtures/ui/interaction/UI-09/README.md)、[`ui_09_a11y.rs`](../../../tests/unit/ui/interaction/ui_09_a11y.rs)、[`_interaction-09.mjs`](../../../tests/integration/ui/_interaction-09.mjs) |
| UI-10 | 新增 16 号资产 `tablelayout.js`（共享列宽运行时构建产物）及其 MIME/缓存/版本契约 | [`UI-10.md`](../../features/ui/interaction/UI-10.md)、[`UI-10` 夹具](../../../tests/fixtures/ui/interaction/UI-10/README.md)、[`ui_10_assets.rs`](../../../tests/unit/ui/interaction/ui_10_assets.rs)、[`_interaction-10.mjs`](../../../tests/integration/ui/_interaction-10.mjs) |
| DLV-01 | 构建产物 9 → 10，新增 `tablelayout.js` 独立入口 | [`DLV-01.md`](../../features/delivery/build/DLV-01.md)、[`build.rs` 测试](../../../tests/unit/delivery/build.rs) |
| DLV-04 | `tests/run-all.sh` 固定输出 `.logs/run-all.log`（`MIRADOR_RUN_ALL_LOG` 可覆盖）；`.logs/` 排除入库，证据目录不写日志 | [`DLV-04.md`](../../features/delivery/quality/DLV-04.md)、[`DLV-04` 夹具](../../../tests/fixtures/delivery/quality/DLV-04/README.md)、[`quality.rs`](../../../tests/unit/delivery/quality.rs)、[`quality.mjs`](../../../tests/integration/delivery/quality.mjs) |

实现共用点：

- 表格样式集中在 [`web/src/styles/tables.css`](../../../web/src/styles/tables.css)，移除 `base.css`、`m3.css`、`m3-components.css` 中的旧表格定义，打印规则也不再在 `export.ts` 手写副本。
- 列宽算法集中在 [`web/src/table-layout.ts`](../../../web/src/table-layout.ts)：预览由 `app.ts` 引用；离线 HTML、离线包和单文件导出使用由同一源模块构建的 `tablelayout.js`。
- 单文件导出读取 `/_assets/tablelayout.js` 并内嵌；离线包由 Rust 内嵌同一构建产物；PNG 复用 `layoutMarkdownTables` 与 `expandTablesForImage`。

测试数量变化：功能断言 **9146 → 9159**（+13），分支矩阵 **1468 → 1473**（+5），Rust 测试 **578 → 579**（+1），文档链接 **1420 → 1483**（+63）。功能点仍为 93。

## 3. 环境

- OS：macOS 27.2.1
- Rust：1.101.0（`rustc 1.101.0 (4fe83d837 2026-12-22)`，`cargo 1.101.0`）
- Node：v22.22.3（仓库 `.node-version` 为 22.23.5）
- 浏览器：Chrome for Testing 159.0.8154.112（headless，CDP）
- 构建目标：`chrome111`

## 4. 命令与结果

### 通过项

- `bash tests/run-all.sh`：**ALL LOCAL CHECKS PASSED**（完整本地验收；运行输出同时写入 `.logs/run-all.log`，该目录已被 `.gitignore` 排除）
- `npm --prefix web run typecheck`：通过
- `cargo fmt --all --check`：通过
- `cargo clippy --all-targets --locked -- -D warnings`：通过
- `cargo test --locked`：**579 passed / 9 ignored**
- `node tests/check-feature-map.mjs`：93 features / 22 subcategories / 14 categories / 1473 branch rows / 93 integration scenarios
- `node tests/check-doc-links.mjs`：1483 checked
- `node tests/check-css-baseline.mjs`、`node tests/check-js-baseline.mjs`：通过
- `node tests/check-code-standards.mjs`：生产文件 138、测试文件 266、生产函数 1852，超限 0
- 针对本次改动的功能集成：MD-02 119、MD-05 123、EXP-02 45、EXP-03 45、EXP-05 93、UI-09 44、UI-10 60，全部通过
- `node tests/baseline-probe.mjs --profile=111`：PASS
- `node tests/perf-source.mjs`：通过
- `bash tests/smoke-artifact.sh target/release/mirador`：PASS=7 FAIL=0
- `cargo build --release --locked`：通过
- 依赖审计：`cargo audit` 与 `cargo deny` 在完整 `run-all.sh` 中通过（`advisories ok, bans ok, licenses ok, sources ok`）
- 全量功能集成：**93 个场景 / 9159 条断言全部通过**（0 failed）
- 并行偶发修复：`EXP-01` 在 `setViewport` 后立即重开导出菜单时可能与 `resize` 关闭事件竞态；现先等待 `resize` 事件落定再打开，完整 `run-all.sh` 复跑通过。

## 5. 证据

原型（实施前）：

- [`prototype/`](../evidence/2026-12-27/table-width/prototype/)：`prototype-01`..`06` 关键状态；`table-width-demo.gif` 约 13 秒演示（短列 → 长说明 → 长网址 → 多列横向滚动 → 窄窗口）。

实现后（真实二进制 + 真实 Chrome）：

- 截图与手工核对使用 MD-05 夹具中的合并演示页 `tables.md`（与原型同内容，已纳入夹具）；单页宽表/多列断言仍分别使用 `wide-table.md` 与 `many-columns.md`。
- [`implementation/preview-03-long-url.png`](../evidence/2026-12-27/table-width/implementation/preview-03-long-url.png)：1440 视口下类型列 96px、地址列 1033px，长网址列内换行，表格总宽 1129px 铺满正文、不滚动。
- [`implementation/preview-02-long-text.png`](../evidence/2026-12-27/table-width/implementation/preview-02-long-text.png)：长说明列拿剩余宽度，短列保持窄。
- [`implementation/preview-04-many-columns-scrolled.png`](../evidence/2026-12-27/table-width/implementation/preview-04-many-columns-scrolled.png)：12 列，实际表格宽 1302px > 正文 1129px，仅表格区域出现横向滚动条。
- [`implementation/preview-05-narrow-760.png`](../evidence/2026-12-27/table-width/implementation/preview-05-narrow-760.png)：窗口缩至 760px，正文 704px，长网址继续在列内换行，表格仍铺满、不滚动。
- [`implementation/export-wide-tables.png`](../evidence/2026-12-27/table-width/implementation/export-wide-tables.png)：真实 PNG 导出（2724×2290，2x），宽表加宽画布完整进入图片。
- [`implementation/offline-single-html.png`](../evidence/2026-12-27/table-width/implementation/offline-single-html.png)：真实单文件 HTML 导出经 `file://` 打开，列宽运行时生效。
- [`implementation/offline-package-open.png`](../evidence/2026-12-27/table-width/implementation/offline-package-open.png) 与 [`export-offline-package.zip`](../evidence/2026-12-27/table-width/implementation/export-offline-package.zip)：真实离线包解压后经 `file://` 打开，表格列宽与预览一致。
- 本机验收日志不再写入证据目录：`bash tests/run-all.sh` 默认把完整输出写到 `.logs/run-all.log`（`.logs/` 已由 `.gitignore` 排除）；验收结果以本报告第 4 节为准。

## 6. 已知边界与未覆盖项

- **复杂裸 HTML 表格**：含 `colspan`/`rowspan`、已有自定义 `<colgroup>` 或行列数不一致的表格跳过自动列宽，退回内容宽度 + `.table-scroll` 横向滚动；不保证这类表格的列宽规则。
- **禁用 JS**：不执行列宽计算，退回 `.table-scroll` 内容宽度横向滚动和表格原有样式；裸 HTML 表格也不会补包装。
- **单文件导出读取运行时失败**：导出时会从同源 `/_assets/tablelayout.js` 读取并内嵌；若该请求失败，导出文件仍可读，但没有离线列宽重算（只保留导出那一刻的列宽和 CSS 兜底），该失败路径未单独做浏览器断言。
- **列宽计算时机**：以 `document.fonts.ready`、窗口 resize、`ResizeObserver`、图片加载与导出导航为触发点；极端字体延迟或表格内异步替换内容不在自动化覆盖范围。
- **PNG 像素级验证**：宽表 PNG 已断言画布尺寸与右侧扩展区域存在内容像素，但不逐列比对每个字符的像素位置；仍受 `MAX_SIDE`/`MAX_AREA` 与缩放降级约束。
- **PDF**：沿用既有验证方式（计算样式 + `Page.printToPDF` 字节头/大小），不做逐页视觉或分页位置比对。
