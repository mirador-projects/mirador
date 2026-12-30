# 设置页字体层级重设计（方案 B：24 / 22 / 18 / 14 / 13 / 12）— 2026-12-30

## 1. 范围与用户需求

用户反馈设置页字体大小「有点乱，上面的两个信息字体又小，下边的字体看起来差不多」。经原型对比，用户选定方案 B：

- 顶部「实例信息」「运行状态」卡片与 6 个折叠组标题统一为 **18px / 600**（原卡片标题 14、分组标题 16）。
- 卡片行标签 11→14px、行值 14px、路径/单元名等代码 11→13px 等宽，行高 34→38px、标签列宽 96→120px（移动端 112px）。
- 表单主内容保持 14px；帮助正文与事实值 13→14px；分组说明/帮助触发/事实标签/备注/错误/列头/芯片等次要信息统一 12px。
- 去掉 11px 正文与 16px 标题；13px 只留给等宽代码；确认弹窗标题 22px 不变。
- 不改文案、HTML 结构、交互、校验或配置语义。

设计决策过程与对比截图见 [`docs/testing/evidence/2026-12-30/settings-typography/prototype/`](../evidence/2026-12-30/settings-typography/prototype/)。

## 2. 改动与测试映射

| 变更点 | 实现 | 规范/夹具/测试 |
|---|---|---|
| 卡片标题/行标签/路径/代码/布局 | `web/src/styles/settings.css`（`.settings-config-title` 18/600；`dt` 14/500；`inline` 14 等宽；`path`/`code` 13 等宽；badge/note/state/footnote 12；`subhead` 14；行/列布局） | SET-05 规范「字体层级」、夹具 README、SET-05 真实浏览器断言 |
| 折叠组标题与表单/根列表/插件/确认弹窗 | `web/src/styles/settings.css`（`.settings-summary-title` 18/600；帮助/错误/列头/芯片/根 chip/确认弹窗标签 12；弹窗定位按钮/错误摘要 14；插件 ID/工具 13 等宽；插件缺失标题 14 等） | SET-05 规范/夹具/集成 |
| 字段帮助弹层 | `web/src/styles/settings-help.css`（正文/事实值 14；范围/事实标签/备注 12；触发器 12，移动端 14/12；容器 14） | SET-05 规范/夹具/集成（`.field-help__*` 计算字号） |
| 格式化器卡片 | `web/src/styles/loading.css`（`.plugin-card.fmt-card .plugin-id` 13 等宽；`.fmt-card-alert-detail` 12） | SET-05 集成（`.plugin-id` 13）、实现后截图 07 |
| 自动化锁定 | `tests/integration/settings/_page-set05.mjs` 新增浏览器段：全页计算字号集合 + 标题/卡片行/表单/帮助/插件关键元素字号 | `tests/integration/settings/page.mjs` 的 SET-05（119 → 122 assertions） |

## 3. 环境

- macOS 27.2.1（arm64）；Rust 1.101.0 / Cargo 1.101.0；Node v22.22.3；Chrome for Testing（`.chrome-for-testing`，harness 自动发现）。
- 截图与字号审计使用真实 `target/release/mirador` 新构建与真实 Chrome；运行单元、设置链接与配置目录均在临时目录动态生成。

## 4. 命令与结果

### 4.1 构建与定向

- `npm --prefix web run typecheck` → 通过；`npm --prefix web run build:web` → 通过；`cargo build --release --locked` → 通过。
- `node tests/run-feature.mjs SET-05 --jobs 1` → **SET-05 PASS=122 FAIL=0**（新增 3 条字号断言）。
- `node tests/check-css-baseline.mjs` → `css baseline: ok (17 stylesheets, Chromium 111+; 594 cross-layer overrides within budget 594)`。
- `node tests/check-code-standards.mjs` → 生产 196 / 测试 289 / 生产函数 2390，超限 0；`node tests/check-source-contracts.mjs` → 67 checks OK。
- 全局设置页验证（真实 Chrome，所有 `details` 展开）：计算字号集合同样为 `24/22/18/14/13/12`；「全局设置」24px、「配置文件位置」卡片与「格式化器与工具」分组标题 18px/600、路径 13px 等宽、行标签/表单 14px、说明/帮助标签/提示 12px；全局页与运行单元页共用 CSS，已同步生效，未单独改动。

### 4.2 全量

- `bash tests/run-all.sh` → `ALL LOCAL CHECKS PASSED`。
- Rust **628 passed / 0 failed / 1 ignored**；**93 features / 10520 assertions**；分支行 **1629**；源码契约 **67**；文档链接 **2666**；代码规模 生产 **196** / 测试 **289** / 生产函数 **2390**，超限 0。
- 全量日志保留在 `.logs/run-all.log`（不入库）。

## 5. 证据索引

- 证据目录：[`docs/testing/evidence/2026-12-30/settings-typography/`](../evidence/2026-12-30/settings-typography/)。
- 实现前原型：[`prototype/README.md`](../evidence/2026-12-30/settings-typography/prototype/README.md)（方案 A / B 对比，B 已采用）。
- 实现后截图：`implementation/01-running-top-cards.png`、`02-form-service.png`、`03-help-popover.png`、`04-running-actions.png`、`05-stopped-top-cards.png`、`06-stopped-actions.png`、`07-plugins-group.png`、`08-mobile-top-cards.png`。
- DOM 事实输出：[`implementation/run.log`](../evidence/2026-12-30/settings-typography/implementation/run.log)（计算字号集合 `24px, 22px, 18px, 14px, 13px, 12px`）。
- 改动前对照：[`settings-offline-lifecycle/implementation/03-stopped-runtime-card.png`](../evidence/2026-12-30/settings-offline-lifecycle/implementation/03-stopped-runtime-card.png)（标题 14、标签/路径 11 的旧版顶部卡片）。
- 全局设置页验证截图与事实日志：`docs/testing/evidence/2026-12-30/settings-typography/global/`（`01-global-top.png`、`02-global-form.png`、`03-global-help.png`、`run.log`）。

## 6. 已知边界、未覆盖项与后续建议

- 18px 为设置页自定义字号（不修改全局 `title-medium` token），只作用于卡片标题与折叠组标题；不影响其他页面。
- 字号断言依赖真实 Chrome 计算样式；与仓库既有浏览器集成前置条件一致，Node-only/无 Chrome 环境不运行该段。
- 移动端仅验证了 390×844 顶部卡片截图，未逐一截图所有窄屏表单与帮助弹层。
- 图标字形尺寸（Material Symbols、帮助「?」圆形按钮外的图标）不属于文字层级，本轮未调整。
- 全局设置页与运行单元设置页共用 `settings.css` / `settings-help.css` / `loading.css`，因此同步采用同一字号层级；已用真实 Chrome 验证桌面 1440×900 的字号集合与截图（`global/`），未单独验证全局页窄屏。
