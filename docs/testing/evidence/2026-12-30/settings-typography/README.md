# 证据：设置页字体层级重设计（方案 B：24 / 22 / 18 / 14 / 13 / 12）

日期：2026-12-30

## 文件

- [`prototype/README.md`](prototype/README.md)：实现前原型（方案 A / 方案 B 对比，用户选定方案 B）与两套临时 CSS（`option-a-overrides.css`、`option-b-overrides.css`）。
- `prototype/01-top-cards.png`、`02-form-service.png`、`03-help-popover.png`：方案 A（卡片/分组标题 16px）原型截图。
- `prototype/option-b-01-top-cards.png`、`option-b-02-form-service.png`：方案 B（卡片/分组标题 18px，**已采用**）原型截图。
- `implementation/01-running-top-cards.png`：实现后运行态顶部两张卡（标题 18/600、行标签 14、单元名 14 等宽、路径 13 等宽、无监听端口行）。
- `implementation/02-form-service.png`：实现后「服务」表单（分组标题 18/600、字段标签/输入 14、根列表列头 12）。
- `implementation/03-help-popover.png`：实现后字段帮助弹层（标题/正文/事实值 14、事实标签/备注 12）。
- `implementation/04-running-actions.png`：实现后运行态操作按钮（保存 / 保存并重启）。
- `implementation/05-stopped-top-cards.png`：实现后停止态顶部两张卡（红点未运行、文件根目录）。
- `implementation/06-stopped-actions.png`：实现后停止态只有「保存」。
- `implementation/07-plugins-group.png`：实现后插件卡片（插件名 14、芯片/状态 12、插件 ID 13 等宽、格式化器卡片告警 12）。
- `implementation/08-mobile-top-cards.png`：390×844 移动端顶部卡片（14px 标签不折行）。
- `implementation/run.log`：真实发布二进制 + 真实 Chrome 的 DOM 事实输出：运行中/停止态、计算字号集合 `24px, 22px, 18px, 14px, 13px, 12px` 及各字号字重与示例。
- `global/01-global-top.png`、`global/02-global-form.png`、`global/03-global-help.png`、`global/run.log`：全局设置页实现后验证（真实 Chrome 计算字号与截图），见下方「全局设置页」。

## 结果

- 计算字号（`getComputedStyle`，含折叠组、帮助弹层、确认弹窗、插件卡片）：**24 / 22(仅弹窗) / 18 / 14 / 13(等宽) / 12**；11px 与 16px 文字清零；13px 只出现在等宽代码（卡片路径、单元名、插件 ID、插件工具名、格式化器卡片 ID）。
- 18px/600 共 8 处：2 张卡片标题 + 6 个折叠组标题；14px 承担卡片行标签/值、表单、帮助正文；12px 承担说明/标签/提示/芯片/列头/错误；22px 仅确认弹窗标题；24px 仅页面 `h1`。
- 新增 SET-05 真实浏览器断言 3 条（全页字号集合、标题/卡片行字号、表单/帮助/插件字号），SET-05 由 119 → **122** assertions。
- 全量：`bash tests/run-all.sh` → `ALL LOCAL CHECKS PASSED`；Rust **628 passed / 0 failed / 1 ignored**；**93 features / 10520 assertions**；分支行 **1629**；源码契约 **67**；文档链接 **2666**；代码规模 生产 **196** / 测试 **289** / 生产函数 **2390**，超限 0。
- 定向：SET-05 122/0；`node tests/check-css-baseline.mjs` → 17 stylesheets，594 cross-layer overrides within budget；`node tests/check-source-contracts.mjs` → 67；`npm --prefix web run typecheck` 通过。
- 全量日志保留在 `.logs/run-all.log`（不入库）。

## 全局设置页

全局设置页（`mirador settings-link --global`）与运行单元设置页共用 `settings.css` / `settings-help.css` / `loading.css`，因此已随本批同步采用同一字号层级，无需单独改动。真实 Chrome 测量（所有 `details` 展开）：

- 计算字号集合同样是 **24 / 22 / 18 / 14 / 13 / 12**，无 11/16 文字。
- 页面标题「全局设置」24px；「配置文件位置」卡片标题与「格式化器与工具」分组标题 18px/600；路径 13px 等宽；行标签与表单控件 14px；分组说明、帮助触发、帮助标签/提示、确认弹窗提示 12px；确认弹窗标题 22px。
- 截图：`global/01-global-top.png`（顶部卡片 + 格式化器列表）、`global/02-global-form.png`（表单）、`global/03-global-help.png`（字段帮助弹层）；事实日志：`global/run.log`。

## 覆盖要点

- 顶部两张卡：标题 14→18/600，行标签 11→14/500（次要色），值/状态 14，单元名 11→14 等宽，路径 11→13 等宽，行高 34→38，标签列 96→120（≤640 视口 112），「插件与格式化器」不再折行。
- 表单：分组标题 16/500→18/600；字段标签/输入/单选/按钮保持 14；分组说明/帮助触发/根列头 12；共享配置小标题 13→14/600。
- 帮助弹层：正文 13→14、事实值 13→14、事实标签 11→12、范围说明 11→12、备注 12；触发器「?」12（≤720 视口 14，插件卡片内 12）。
- 确认弹窗：标题 22 不变；字段标签 11→12、分组计数 11→12、内联代码 11→12、定位按钮 13→14、错误摘要 13→14、提示 11→12；字段值保持 14。
- 插件与格式化器：插件状态/芯片/锁定/分组计数/告警 11/13→12；插件 ID/工具名 11→13 等宽；缺失插件标题 13→14；插件名保持 14。
- 根列表：列头与根名 chip 11→12；输入保持 14。
- 未改：文案、HTML 结构、交互、校验、`settings.toml` 行为；全局设置页共用同一套 CSS，随之采用同一层级。

## 已知边界

- 18px 是设置页自定义字号（未修改全局 `title-medium` token），只用于卡片标题与 6 个折叠组标题；其他页面不受影响。
- 字号断言依赖真实 Chrome 与 `getComputedStyle`，在 SET-05 浏览器段执行（SET-05 本身未设 `browser: false`）；Node-only/无 Chrome 的环境无法运行该集成段（沿用仓库既有 Chrome 前置条件）。
- 移动端断点（≤640 / ≤720）只验证了运行单元设置页 390×844 顶部卡片截图；未逐一截图所有窄屏表单/帮助弹层。
- 全局设置页只验证了桌面 1440×900 的字号集合与截图（共用同一套 CSS），未单独验证全局页窄屏。
- 图标字形（Material Symbols）与图标按钮尺寸不属于文字层级；本轮未调整。
