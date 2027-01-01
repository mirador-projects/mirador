# 2026-12-31 全局搜索分页（实现前原型与实现后证据）


> 注：本目录为 2026-12-31 分页批次证据存档；后续「搜索范围对齐 + 目录名命中」批次更新了范围说明/占位符/摘要文案（「个结果」），并新增目录结果行，最新 UI 证据见 [`../../global-search-scope/`](../global-search-scope/)。

本目录是全局搜索（BRW-10）**分页**改动的证据存档：每页 50 个命中文件，前端在结果列表滚到底部自动加载下一页，并提供可点击、键盘可达的固定 footer「加载更多」按钮；覆盖加载中、加载失败重试、到底结束等状态与摘要文案。

目录分两部分：

- **`prototype/` + `copy-checklist.md`**：实现前原型与逐项文案存档。分页方案已获用户批准并授权直接实现、不逐项审核；按 AGENTS.md 规则 2，这份原型与文案清单先于实现完成落地，不构成审核门禁。**不是实现后截图。**
- **`implementation/`**：实现后真实证据。当前 `target/release/mirador`（真实 cursor/hasMore 分页实现）与真实 Chrome，真实第二页、真实滚动自动加载、真实失败注入与重试；不注入原型层/CSS。
- **`final/`**：用户 2026-12-31 晚复核后的**最终 UI** 真实证据（无「加载更多」按钮、只滚到底加载；无「N 行」徽标；匹配行默认 3 行 +「展开全部/收起」（收起在展开末尾）；文件头→父目录页并滚动高亮文件行、内容行→源码页行）。`prototype/`、`copy-checklist.md` 与 `implementation/` 为分页首版存档，其按钮/徽标/3 行截断/文件头开文件等细节已被最终版取代；最终行为以 `final/`、报告 §7 与当前规范/测试为准。

上一轮全局搜索（2026-12-30）证据：[`../../2026-12-30/global-search/`](../../2026-12-30/global-search/)。本轮是其分页续作：保留「找到 N 个文件」/「重试」/「↑↓ 选择 · Enter 打开 · Esc 关闭」等文案，新增「已显示 N 个文件」「已显示全部 N 个文件」「加载更多」「正在加载更多…」「加载更多失败，请重试」，删除退休文案「显示 N 个文件，结果可能不完整」「搜索范围较大。请换一个更具体的关键词。」。

## 最终 UI（2026-12-31 晚复核调整）

用户复核后调整：① 去掉底部「加载更多」按钮/常驻加载区，只靠滚动到底自动加载；② 去掉每文件「N 行」徽标；③ 匹配行默认显示 3 行 +「展开全部/收起」显示全部（后端最多返回 200 行）；④ 文件头点击/Enter 打开该文件所在**目录页**（不打开文件），目录页把该文件行**滚动到视口居中并短暂高亮**（`.is-return` 约 2.2s，BRW-04 `mirador:dir-return` 记录消费即删）；只有点击具体内容行才进入源码页对应行；⑤ 展开后「收起」位于展开内容末尾（折叠时「展开全部」在前 3 行之后）。

| 文件 | 内容 |
|---|---|
| [`final/README.md`](final/README.md) | 最终 UI 行为、采集方式、截图逐张说明、15/15 项检查与未覆盖项。 |
| [`final/build.mjs`](final/build.mjs) | 最终实现证据脚本（真实二进制 + Chrome + 55 文件临时根；只对 cursor 请求做一次延迟/失败探针）。 |
| [`final/layout-check.json`](final/layout-check.json) | 最终 15 项检查与几何/aria/焦点/滚动记录。 |
| [`final/desktop-01-default-3-lines.png`](final/desktop-01-default-3-lines.png) … [`final/desktop-07-dark.png`](final/desktop-07-dark.png)、[`final/mobile-390-01-page1.png`](final/mobile-390-01-page1.png)、[`final/mobile-320-01-end.png`](final/mobile-320-01-end.png) | 最终 9 张真实 Chrome 截图（默认 3 行 + 展开全部、展开全部、加载中、到底、失败重试、文件头→目录页、深色、390/320）。 |

`copy-checklist.md` 末尾追加了「2026-12-31 复核调整（最终 UI）」：列出删除/改写的文案与控件（`加载更多`、`N 行`、`仅显示前 3 行`、文件头无障碍名），原 #1–#32 表保留为首版存档。`prototype/` 与 `implementation/` 的旧截图/脚本/检查仍保存在原处，仅作历史对照；**不要把它们当作最终 UI 证据**。

## 文件索引

### 文案与原型（实现前存档）

| 文件 | 内容 |
|---|---|
| [`copy-checklist.md`](copy-checklist.md) | 逐项文案清单（# / 位置 / 原文 / 新文或删除项 / 说明）：摘要三态、退休文案、底部加载区、无障碍名称、焦点/`aria-busy` 规则、0 条 + `hasMore`、与上一轮文案的保留/新增/删除关系、语言取舍与状态—文案对照。 |
| [`prototype/README.md`](prototype/README.md) | 实现前原型说明：真实/模拟边界、演示数据与第 2 页模拟方式、复用的真实样式与 token、固定 footer 布局与无障碍设计决定、与滚动容器/dialog/移动端 sheet 的关系、截图逐张说明、覆盖状态、复现与已知边界。 |
| [`prototype/build.mjs`](prototype/build.mjs) | 原型构建脚本：55 个真实演示文件，真实 mirador/Chrome，真实第 1 页搜索（`分页`），注入拟议分页层，14 张 PNG 与 `layout-check.json`。 |
| [`prototype/pagination-layer.js`](prototype/pagination-layer.js) | 拟议分页层（实现前原型）：在真实搜索浮层 DOM 上切换 `more / loading / error / end`，模拟追加第 2 页真实文件数据。 |
| [`prototype/pagination.css`](prototype/pagination.css) | 拟议 `gs-more-*` 样式（实现前原型）：固定 footer、状态行、错误图标色、加载中禁用按钮降级、移动端 44px 与安全区。 |
| [`prototype/layout-check.json`](prototype/layout-check.json) | 原型自动检查与几何记录：14 张截图、327 项检查、真实第 1 页/第 2 页数据、逐张几何/aria/焦点/滚动/文本。 |
| `prototype/desktop-01-more.png`、`desktop-02-loading-more.png`、`desktop-03-load-error.png`、`desktop-04-end.png`、`desktop-05-more-dark.png`、`desktop-06-load-error-dark.png` | 桌面 1440 浅色四状态 + 深色有更多/失败（见 [`prototype/README.md`](prototype/README.md)）。 |
| `prototype/mobile-390-01-more.png` … `-04-end.png`、`prototype/mobile-320-01-more.png` … `-04-end.png` | 移动 390/320 各有更多、加载中、加载失败、到底四状态。 |

### 真实实现证据（实现后）

| 文件 | 内容 |
|---|---|
| [`implementation/README.md`](implementation/README.md) | 实现后证据说明：真实实现与触发路径、探针边界、与 prototype 的区别、截图逐张说明、230 项检查、过程中发现并修复的两处问题（禁用按钮样式、第 2 页重复分隔线）、未覆盖边界与复现。 |
| [`implementation/build.mjs`](implementation/build.mjs) | 实现后证据构建脚本：55 个真实文本文件（`m-00..m-54.txt`，`m-00` 5 行），查询 `pagehitneedle`；真实 cursor 第二页、真实滚动自动加载、延迟/失败一次 cursor 请求的 fetch 探针；8 张 PNG 与 `layout-check.json`。 |
| [`implementation/layout-check.json`](implementation/layout-check.json) | 实现后检查：230 项检查、真实 API 两页数据、几何摘要、逐张视口/对话框/列表/加载区/按钮/aria/焦点/滚动/文本。 |
| [`implementation/desktop-01-more.png`](implementation/desktop-01-more.png) | 桌面 1440 浅色：真实第一页 50 文件、`已显示 50 个文件`、固定 footer「加载更多」。 |
| [`implementation/desktop-02-loading-more.png`](implementation/desktop-02-loading-more.png) | 桌面 1440 浅色：真实加载中（cursor 请求延迟）——spinner + `正在加载更多…`，按钮可见且原生 disabled（视觉降级），`gs-body[aria-busy=true]`，焦点在输入框。 |
| [`implementation/desktop-03-load-error.png`](implementation/desktop-03-load-error.png) | 桌面 1440 浅色：真实失败（cursor 请求失败一次）——`error` 图标 + `加载更多失败，请重试` + 「重试」获焦。 |
| [`implementation/desktop-04-end.png`](implementation/desktop-04-end.png) | 桌面 1440 浅色：点击「重试」真实恢复后到底——`已显示全部 55 个文件`、追加 `m-50..m-54`、加载区隐藏。 |
| [`implementation/desktop-05-end-auto.png`](implementation/desktop-05-end-auto.png) | 桌面 1440 浅色：滚动到底真实自动加载后到底（保持滚动位置、无重复分隔线）。 |
| [`implementation/desktop-06-more-dark.png`](implementation/desktop-06-more-dark.png) | 桌面 1440 深色：真实第一页（有更多）。 |
| [`implementation/mobile-390-01-more.png`](implementation/mobile-390-01-more.png) | 移动 390：真实第一页 + 44px「加载更多」固定 footer，无键盘提示、无溢出。 |
| [`implementation/mobile-320-01-end.png`](implementation/mobile-320-01-end.png) | 移动 320：滚动自动加载到 55 个文件后到底，`scrollWidth=320`、加载区隐藏。 || [`run-all-summary.txt`](run-all-summary.txt) | 全量验收关键行（200s、`ALL LOCAL CHECKS PASSED`、94 features / 10,656 assertions、Rust 650/0/1、1663 分支行、契约 69、文档链接 2856、205/295/2484）与 runner 截断/慢退出/最终修复的阶段说明。 |
| [`perf-search.log`](perf-search.log) | 分页性能基准：5,000 文件预算页 1 127ms、页 2 9ms（跳过 5,001 条目只扫 200 文件）；120 文件 50/50/20 各 3/2/2ms；错查询游标 400。 |
| [`stability-trials.txt`](stability-trials.txt) | 3 轮并行稳定性复跑（BRW-10 + UI-01/02/09/13 + DLV-05，`--jobs 3`）：3/3 通过，BRW-10 129/0，6 features / 403 assertions。 |

## 如何重跑

**原型（实现前存档）**：

```bash
node docs/testing/evidence/2026-12-31/global-search-pagination/prototype/build.mjs
```

- 前置：仓库有可运行的 `target/release/mirador`（当前 BRW-10 分页实现；经 `tests/support/harness.mjs` 的 `findBinary` 发现）和 Chrome/Chromium（`CHROME` 可指定路径）。
- 脚本在系统临时目录生成 55 个真实 Markdown 文件（`产品/全局搜索方案.md`、`docs/notes/记录-01…49.md`、`产品/续页-01…05.md`），查询「分页」；真实第 1 页 50 条 + 用真实 `/_search?q=续页` 数据模拟第 2 页；注入 `pagination.css` 与 `pagination-layer.js` 后截取 14 张 PNG；写出 `prototype/layout-check.json`（327 项检查）。临时目录结束清理。
- 原型层会克隆 `gs-body` 以移除真实实现的滚动监听，避免截图滚动触发真实第二页请求；截图是固定设计状态的快照，不是实现后验收证据。

**实现后证据**：

```bash
node docs/testing/evidence/2026-12-31/global-search-pagination/implementation/build.mjs
```

- 脚本在系统临时目录生成 55 个真实文本文件（`m-00..m-54.txt`，`m-00` 5 行命中），查询 `pagehitneedle`；真实服务/Chrome；真实首屏 50 条、真实 cursor 第二页 5 条、真实滚动自动加载、真实失败一次后点击「重试」恢复；页面内 fetch 探针只延迟/失败一次 cursor 请求。
- 输出 `implementation/` 下 8 张 PNG 与 `implementation/layout-check.json`（230 项检查）；临时目录结束清理。本次运行日志在 `.logs/pagination-impl-run2.log`（本地忽略目录，不入库）。

## prototype 与 implementation 的关系

- `prototype/` 是**实现前存档**：用真实应用首屏 + 注入拟议分页层演示设计；第 2 页用真实第二查询数据模拟；加载/失败/到底由原型层驱动。
- `implementation/` 是**真实实现证据**：真实 cursor 第二页、真实滚动自动加载、真实重试恢复；不注入原型层/CSS。
- 两者最终一致：加载中按钮可见 + 原生 disabled（禁用样式 opacity .64、中性描边/文字、无 hover）、失败聚焦「重试」、固定 footer 在 `gs-body` 外/listbox 后/`gs-foot` 前、到底整块隐藏、无重复分隔线、文案三态与旧文案退休。

## 范围与流程记录

- 写入范围仅限本目录（`docs/testing/evidence/2026-12-31/global-search-pagination/`）；未修改 `web/src`、`src`、测试、规范、CHANGELOG、AGENTS；未 git add/commit/push；未运行全量验收。
- 开工预检：`node tools/graph/arch-index/preflight.mjs --feature BRW-10 --query 'search pagination load more button prototype'`（记录于 `.logs/workflow-usage.log`）；使用仓库既有 harness 与真实二进制/Chrome。
- 实现期间发现并反馈了两处问题（已由主代理修复并重建二进制）：(1) 加载中按钮缺少禁用视觉样式；(2) 第 2 页追加为内容命中新建 section 时在 `m-49`/`m-50` 之间多出分隔线。修复后 implementation 检查 230/230 通过，截图已重拍。
- 分页的自动加载阈值、请求取消/竞态、0 条 + `hasMore` 自动续载、单页已到底「找到 N 个文件」、真实网络断连等由功能集成测试（`tests/integration/browse/_search-10-ui.mjs`）与全量验收覆盖，不在本目录截图中。