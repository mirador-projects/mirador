# 证据：全局搜索（Issue #284）实现前原型、文案清单与实现后验证

日期：2026-12-30（提交原型/文案审核）；2026-12-31 审核确认、实现并验证

状态：**原型与文案已审核通过，实现与验证完成**。按 AGENTS.md「界面与文案审核」，先提交原型图与逐项文案清单；用户确认「效果我觉得可以接受」后完成正式实现。本目录同时保留 `prototype/`（实现前原型，不用实现截图替代）与 `implementation/`（实现后真实浏览器证据），以及文案清单、确认结论与自动检查记录。

## 文件清单

- [`implementation/README.md`](implementation/README.md)：实现后证据说明（25 张真实 Chrome 截图、195 项检查、复现方式、与原型/文案对应、已知边界）。
- `implementation/*.png`：真实二进制 + 真实 Chrome + 真实 `/_search` 的实现后截图 25 张（桌面 9、移动 390 9、移动 320 7），不注入原型 CSS/JS。
- `implementation/build.mjs`：实现后证据可复现脚本（多根 demo/many 临时目录；`fetch` 延迟/拒绝探针仅用于截取 loading/failure 并随后恢复）。
- [`implementation/layout-check.json`](implementation/layout-check.json)：195 项检查（全部通过）与 28 条实测记录。
- [`implementation/run-all-summary.txt`](implementation/run-all-summary.txt)：2026-12-31 全量验收关键行摘要（最终复跑 191s / 3 jobs / 94 features / 10,621 assertions）。
- [`implementation/perf-search.log`](implementation/perf-search.log)：`tests/perf-search.mjs` 基准输出（1,002 文件 28ms/20ms；5,000 文件预算 96ms）。
- [`architecture-index/README.md`](architecture-index/README.md)：架构影响分析、开发流程耗时分析、索引刷新记录、查询输出、健康快照与 2026-12-31 晚索引工作流复核修正（`arch-impact-284.md`、`workflow-analysis.md`、`health-snapshot.md`、`feature-brw10.txt`、`impact-*.txt`、`code-search-pilot.txt`）。

### 原型与文案文件

- [`prototype/README.md`](prototype/README.md)：实现前原型说明（设计依据、与现有 M3/顶栏/模态层关系、关键设计决定、21 张截图说明、交互假设、待用户决定的问题）。
- `prototype/*.png`：真实 Chrome 原型截图 21 张：
  - 桌面 1440×900（8 张）：`desktop-01-entry-tooltip`、`desktop-02-empty-input`、`desktop-03-loading`、`desktop-04-results`、`desktop-05-no-results`、`desktop-06-partial-results`、`desktop-07-failure`、`desktop-08-results-dark`。
  - 移动 390×844（7 张）：`mobile-390-01-topbar-entry`、`-02-empty`、`-03-loading`、`-04-results`、`-05-no-results`、`-06-partial`、`-07-failure`。
  - 移动 320×720（6 张）：`mobile-320-01-topbar-entry`、`-02-empty`、`-03-results`、`-04-no-results`、`-05-partial`、`-06-failure`。
- [`copy-checklist.md`](copy-checklist.md)：20 项逐项文案清单（位置、原文、新文/删除项、说明），含无障碍语义、与 Issue 草案差异、未改动项与无新增项。
- `prototype/search.css`：拟议浮层样式（仅使用现有 M3 token；未上线）。
- `prototype/search-overlay.js`：原型状态渲染器（文本节点 + `<mark>`、真实链接、combobox/listbox 语义；未上线）。
- `prototype/build.mjs`：可复现生成脚本（真实 `target/release/mirador` + 真实 Chrome + 临时演示根；不写仓库数据）。
- [`prototype/layout-check.json`](prototype/layout-check.json)：128 项检查与页面/对话框/关闭按钮/字号/选中项等实测记录。

## 实现后证据（2026-12-31）

- 命令：`node docs/testing/evidence/2026-12-30/global-search/implementation/build.mjs` → **25 张 PNG、195 项检查全部通过**（`implementation/layout-check.json`）。
- 全量验收：`MIRADOR_FEATURE_JOBS=3 bash tests/run-all.sh` → `ALL LOCAL CHECKS PASSED`（最终复跑 191s）；Rust 645 passed / 1 ignored；94 features / 10,621 assertions；契约 69；分支行 1659（当时；后续 Markdown 内容行定位调整后 1660）；文档链接 2776（全量时刻；索引工作流复盘后 2782）；实现后证据与报告见 [`implementation/README.md`](implementation/README.md) 与 [`reports/2026-12-31-global-search.md`](../../../reports/2026-12-31-global-search.md)。后续 Markdown 内容行定位调整（源码页 `?raw=1#L<n>`）后最终全量 198s（分支行 1660），见报告第 8 节。
- 覆盖状态：桌面入口 tooltip/空/加载/结果/键盘选择/无结果/失败+重试/深色/部分结果；移动 390 入口/空/加载/结果/键盘选择/无结果/失败/深色/部分结果；移动 320 入口/空/加载/结果/无结果/失败/部分结果。
- 实测布局：桌面对话框 720px 宽、顶 80px、最大高 780px；移动全屏；关闭按钮桌面 40×40、移动 44×44；移动输入框 16px；无横向溢出；`Esc`/关闭按钮恢复焦点到触发按钮；部分结果 50 文件（55 命中）且无重试。
- 实现与原型差异仅在类名 `search-*`→`gs-*` 与范围说明按审核保留「当前目录」；视觉、DOM 语义与文案一致。
- 完整交互契约（Enter 导航、行号跳转、HTML 纯文本、快捷键守卫、路由变化、多根端点、无 URL/存储持久化等）由 `tests/integration/browse/_search-10-ui.mjs` 真实浏览器测试覆盖，见验收报告 [`reports/2026-12-31-global-search.md`](../../../reports/2026-12-31-global-search.md)。

## 原型覆盖

| 视口 | 入口 | 空输入 | 加载 | 有结果 | 无结果 | 部分结果 | 失败 | 深色 |
|---|---|---|---|---|---|---|---|---|
| 桌面 1440×900 | ✅（含 tooltip） | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| 移动 390×844 | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | — |
| 移动 320×720 | ✅ | ✅ | — | ✅ | ✅ | ✅ | ✅ | — |

- 有结果状态：路径命中分组（3 个文件，路径内高亮）+ 内容命中分组（2 个文件）；内容行、`N 行` 徽标、`仅显示前 3 行`、`<mark>` 高亮与选中态齐全（`desktop-04-results.png`、`mobile-390-04-results.png`、`mobile-320-03-results.png`）。
- 顶栏入口：放大镜位于外观按钮之前；桌面 tooltip 为 `搜索（⌘K）`；390/320 关闭态截图可见入口；打开态为全屏 sheet，关闭按钮 44×44。
- 所有截图由真实 `target/release/mirador` 文档页 + 真实 Chrome 渲染，在此之上注入拟议顶栏按钮、浮层 CSS 与状态模拟；不是实现后截图。

## 自动检查结果（本次运行）

- 命令：`node docs/testing/evidence/2026-12-30/global-search/prototype/build.mjs` → 21 张 PNG、**128 项检查全部通过**（明细见 `prototype/layout-check.json`）。
- 无横向溢出：桌面 1440、移动 390、移动 320 的页面 `scrollWidth` 均等于视口宽度；对话框/结果区/列表 `scrollWidth` 未超出；320px 下 `documentElement.scrollWidth = 320`。
- 布局：桌面对话框宽 720px、顶 80px、最大高 780px（有结果/部分结果封顶）；移动 390/320 对话框等于视口（全屏 sheet）。关闭按钮桌面 40×40、移动 44×44；输入框字号 16px；≤900px 不显示键盘提示；桌面只在有结果/部分结果时显示。
- 文案与语义：新文案、链接无障碍名、combobox/listbox/status、`aria-activedescendant` 与选中项一致、`<mark>` 只含查询字面量、图标仅使用现有子集（`search`/`close`/`draft`/`info`/`error`/`refresh`）全部断言通过。

## 关键设计决定（详见 [`prototype/README.md`](prototype/README.md)）

- 桌面：顶栏下方 80px 居中的 720px 模态浮层，遮罩覆盖整页；移动 ≤900px 全屏 sheet；只使用现有 900px 断点，不新增断点。
- 结构：标题 + 关闭按钮 → 输入框 → 范围说明 → 结果区（摘要/说明固定，列表滚动）→ 桌面键盘提示；空/加载/无结果/失败用居中的状态块或加载行。
- 结果：路径命中在前、内容命中在后，细分隔线；不新增可见分组标题；`lineCount=0` 不显示「0 行」；`lineCount > 3` 在第 3 行后显示「仅显示前 3 行」。
- 选中：结果到达默认选中第一项（文件 header），输入框保持焦点；部分结果截图选中第一条内容行以展示内容行选中态。
- 样式：全部使用现有 M3 token（六套色板/深浅色自动切换）；`<mark>` 复用 `warning-container` 色对；重试复用 `.action.primary`；仅用现有图标子集；支持减动效与打印隐藏。
- 文案：部分结果说明去掉与摘要重复的「结果可能不完整」；tooltip 初始 `搜索`、挂载后按平台补 `⌘K`/`Ctrl K`；placeholder 不带省略号。

## 审核确认结果（2026-12-31）

用户审核后确认「效果我觉得可以接受」，并指示后续需要确认的决策按推荐方案实现。逐项结论：

1. 范围说明保持「当前目录 · 跳过隐藏/生成目录、二进制、超大文件与压缩包内部」；不改「当前根目录」、不显示根名。
2. 部分结果说明去重为「搜索范围较大。请换一个更具体的关键词。」；部分结果不加「重试」按钮。
3. 不加可见分组标题；结果按路径命中在前、内容命中在后排序分段，用分隔线与高亮区分。
4. 键盘提示只在有结果（含部分结果）时显示；空/加载/无结果/失败不显示。
5. 纯路径命中不显示「0 行」；「仅显示前 3 行」放在第 3 条内容行之后。
6. 关闭按钮只给 `aria-label="关闭搜索"`、不加可见 tooltip；遮罩覆盖顶栏。

## 复现

```bash
node docs/testing/evidence/2026-12-30/global-search/prototype/build.mjs
```

需要仓库已有 `target/release/mirador` 与本机 Chrome（或设置 `CHROME`）；脚本在系统临时目录生成演示根与配置目录，结束后清理。

## 实现记录

原型/文案审核通过后已按 Issue #284 完成 `BRW-10`：服务端 `/_search`（单根/多根、预算、片段、href、方法/HEAD、日志脱敏、`_search` 保留名）、顶栏触发按钮与文档级搜索服务/浮层/`search.css`、旧 UI 断言同步、浏览器级集成、跨层契约、性能基准、实现后证据与验收报告；规范见 [`docs/features/browse/search/BRW-10.md`](../../../../features/browse/search/BRW-10.md)。后续若再调整文案或交互，应同步更新原型、清单、实现证据与规范。
