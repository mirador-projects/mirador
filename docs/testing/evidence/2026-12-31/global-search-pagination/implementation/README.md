# 实现后证据：全局搜索分页（BRW-10，2026-12-31）

本目录是全局搜索分页（每页 50 个命中文件，滚到底自动加载 + 固定 footer「加载更多」按钮）的**真实实现后证据**：使用当前 `target/release/mirador`（含 cursor/hasMore 分页后端与分页前端，20:26 重建）与真实 Chrome，经 `tests/support/harness.mjs` 启动真实服务与浏览器，在系统临时目录生成 55 个真实文件复现真实分页。

> 与 [`../prototype/`](../prototype/) 的区别：`prototype/` 是**实现前原型存档**（在真实首屏上注入拟议分页层，第 2 页由第二个真实查询模拟，加载/失败/到底由原型层驱动）；本目录是**真实实现**——第 2 页是真实 `cursor` 请求，滚动到底自动加载与点击「重试」都走真实实现，不注入原型层或原型 CSS。两份证据使用同一套文案与布局；差异见下文「与 prototype 的关系」。

文案依据：[`../copy-checklist.md`](../copy-checklist.md)。目录索引：[`../README.md`](../README.md)。

## 复现方式

```bash
node docs/testing/evidence/2026-12-31/global-search-pagination/implementation/build.mjs
```

- **演示根**（系统临时目录，结束清理）：55 个真实文本文件 `m-00.txt` … `m-54.txt`；`m-00.txt` 有 5 行命中，`m-01…m-54` 各 1 行命中；查询 `pagehitneedle`。
- **真实数据**：真实 `GET /_search?__mirador=search&q=pagehitneedle` 返回 50 条（`stop=results`、`partial=false`、`hasMore=true`、`nextCursor` 非空、`scannedFiles=51`、`m-00..m-49`）；用真实 `nextCursor` 再请求返回 5 条（`m-50..m-54`、`hasMore=false`、`nextCursor=null`）。脚本首部用 Node `fetch` 先断言这两页真实响应。
- **真实触发路径**：
  1. 打开 `m-00.txt` → 顶栏放大镜 → 输入 `pagehitneedle` → 第一页 `已显示 50 个文件` + 固定 footer「加载更多」。
  2. 桌面：点击「加载更多」，页面内 `window.fetch` 探针只对 `cursor` 请求延迟一次（1600ms）以抓取真实「正在加载更多…」状态；延迟后真实第二页追加到 55 个文件、摘要 `已显示全部 55 个文件`、footer 隐藏。
  3. 桌面：键盘聚焦「加载更多」后 Enter，探针只让 `cursor` 请求失败一次 → 真实失败态（`加载更多失败，请重试` + 「重试」获得焦点）；点击「重试」→ 真实 cursor 请求成功 → 到底。
  4. 桌面：另起一页，把 `gs-body` 滚到底触发真实滚动自动加载 → 追加时保持滚动位置 → 到底。
  5. 深色桌面：第一页（有更多）；移动 390：第一页（有更多）；移动 320：滚动到底自动加载到 55 个文件（到底）。
- **探针边界**：`window.fetch` 探针只对带 `cursor` 的 `_search` 请求做一次延迟或一次失败注入（与集成测试一致），不改变业务逻辑、不拦截首屏请求、不注入 DOM/CSS。加载中/失败状态由真实实现渲染；重试、自动加载、到底均为真实请求结果。
- **输出**：本目录 8 张 PNG 与 [`layout-check.json`](layout-check.json)（230 项检查全部通过；生成时间见其 `generatedAt`）；运行日志在 `.logs/pagination-impl-run2.log`（本地忽略目录，不入库）。临时演示根、配置目录与浏览器 profile 结束清理，不写仓库其他路径。

## 截图与状态

所有截图由真实 Chrome 采集；桌面 1440×900、移动 390×844 / 320×720；查询词 `pagehitneedle`。

| 文件 | 视口/主题 | 状态与覆盖 |
|---|---|---|
| [`desktop-01-more.png`](desktop-01-more.png) | 1440×900 浅色 | **第一页（有更多）**：50 个文件（`m-00..m-49`），摘要 `已显示 50 个文件`；`m-00.txt` 显示 `5 行`、3 条内容行与「仅显示前 3 行」；固定 footer 显示「加载更多」（98×40）；桌面键盘提示可见；选中第一项、输入框聚焦。 |
| [`desktop-02-loading-more.png`](desktop-02-loading-more.png) | 1440×900 浅色 | **加载中**（点击「加载更多」，真实 cursor 请求延迟 1600ms）：状态行 spinner + `正在加载更多…`；按钮保留可见、文案仍为「加载更多」并置原生 disabled（视觉降级 opacity .64）；`gs-body[aria-busy=true]`；焦点已移到输入框；50 个文件、选中项与滚动位置保留。 |
| [`desktop-03-load-error.png`](desktop-03-load-error.png) | 1440×900 浅色 | **加载失败**（键盘触发，真实 cursor 请求失败一次）：`error` 图标 + `加载更多失败，请重试` + 「重试」按钮；焦点在「重试」；`aria-busy` 清除；50 个文件与摘要保留；无旧提示条。 |
| [`desktop-04-end.png`](desktop-04-end.png) | 1440×900 浅色 | **到底（失败→重试恢复）**：点击「重试」后真实 cursor 第二页追加 `m-50..m-54`，共 55 个文件；摘要 `已显示全部 55 个文件`；加载区整体隐藏（无按钮/无结束文案）；无重复分隔线；焦点回输入框；选中项与选项 ID 保留。 |
| [`desktop-05-end-auto.png`](desktop-05-end-auto.png) | 1440×900 浅色 | **到底（滚动自动加载）**：把列表滚到底触发真实自动加载（请求记录：首屏无 cursor、第二页带 `v1.*` cursor，无 abort）；追加保持滚动位置（未跳顶）、选项 ID 顺序 `gs-opt-1…gs-opt-112` 唯一；滚动到底展示 `m-50..m-54`；摘要 `已显示全部 55 个文件`；footer 隐藏。 |
| [`desktop-06-more-dark.png`](desktop-06-more-dark.png) | 1440×900 深色 | **深色 · 第一页（有更多）**：同一套 token 自动切换；摘要、footer、按钮、列表、高亮、焦点环均随深色；50 个文件与选中态正常。 |
| [`mobile-390-01-more.png`](mobile-390-01-more.png) | 390×844 浅色 | **移动 390 · 第一页（有更多）**：全屏 sheet；固定 footer 贴底、「加载更多」44px 高；无桌面键盘提示；列表可滚动；无横向溢出。 |
| [`mobile-320-01-end.png`](mobile-320-01-end.png) | 320×720 浅色 | **移动 320 · 到底**：滚动到底触发真实自动加载到 55 个文件；摘要 `已显示全部 55 个文件`；加载区隐藏；页面 `scrollWidth=320`、列表/列表容器无横向溢出；选项 ID 唯一（112）、选中项与输入框焦点保留。 |

### 实际几何（layout-check.json）

- 桌面对话框 720×780；固定 footer 718×63；「加载更多」98×40、「重试」96×40；输入框 16px（移动）、关闭按钮 44×44；桌面键盘提示在 footer 下方可见。
- 移动 390：对话框 390×844；footer 390×63；按钮 98×44；无键盘提示；无横向溢出。
- 移动 320：对话框 320×720；到底时 footer 隐藏；页面宽度 320、无横向溢出。
- 所有截图 `pageOverflowX=false`、`dialogOverflowX=false`、`body/list/loadArea` 无横向溢出；到底截图 footer 与 button 均 `hidden=true`。

## 断言与状态清单（230 项检查）

- **真实 API**：首屏 50 条 / `hasMore=true` / `nextCursor` 非空 / `stop=results` / `partial=false`；cursor 第二页 5 条 / `hasMore=false` / `nextCursor=null`；两页覆盖 `m-00..m-54` 恰好一次；`m-00` 5 行命中只展示 3 行。
- **第一页（各视口）**：摘要 `已显示 50 个文件`（`role=status` + `aria-live=polite`）；50 个文件、102 个选项 ID 连续唯一；`m-00` 的 `5 行`/3 行/`仅显示前 3 行`；footer 在 `gs-results` 内、`gs-body` 之后、listbox 外，不随列表滚动；状态区 `role=status` + `aria-live=polite` 空闲时隐藏；按钮「加载更多」是真实 `<button>`、可 Tab、不在 listbox/live region 内，高度桌面 40 / 移动 44；listbox `id=gs-results`、`role=listbox`、`aria-labelledby=gs-title`、只含选项与分组；输入框聚焦、`aria-activedescendant=gs-opt-1`；旧部分结果文案/`gs-notice` 不存在；桌面键盘提示可见/移动隐藏；无横向溢出。
- **加载中**：摘要不变；状态 spinner（`aria-hidden`）+ `正在加载更多…`；按钮可见、文案「加载更多」、原生 `disabled`、视觉降级（opacity < 0.8、默认光标）；焦点移到输入框；`gs-body[aria-busy=true]`；50 个文件与选中项保留；footer 位置不变。
- **失败与重试**：失败状态 `role=status` + `aria-live=polite`、`error` 图标使用 error token 色、文案 `加载更多失败，请重试`；按钮「重试」可用且获得焦点；`aria-busy` 清除；50 个文件保留；仅失败一次请求；点击「重试」真实发出第二次 cursor 请求并恢复；到底后 55 个文件、footer 隐藏、无「没有更多了」等结束文案、无重复分隔线、ID 唯一（112）、焦点回输入框。
- **滚动自动加载**：真实 scroll 触发；请求仅 2 次（无 cursor → 带 cursor），无 abort；追加后滚动位置保持在原处（未跳顶、未跳到新底部）；选中项/`aria-activedescendant` 保留；选项 ID 连续唯一（102 → 112）；section 不重复画同类型分隔线；到底后滚动到底展示 `m-50..m-54`。
- **深色**：对话框背景与浅色不同；摘要、按钮、列表、高亮、footer 正常；50 个文件与选中态保留。
- **移动**：390 全屏 sheet、footer 固定、按钮 44px、无键盘提示、无溢出；320 自动加载到底、footer 隐藏、`scrollWidth=320`、无 list/body 横向溢出、ID 唯一、焦点/选中保留。

## 与 prototype 的关系

| 维度 | prototype（实现前存档） | implementation（本目录，实现后） |
|---|---|---|
| 性质 | 实现前原型，不是实现后截图；注入拟议分页层与 CSS | 真实实现证据；不注入原型层/CSS，仅用 fetch 探针延迟/失败一次 cursor 请求 |
| 演示根与查询 | 55 个真实 Markdown 文件（`产品/全局搜索方案.md` + 49 笔记 + 5 续页），查询「分页」 | 55 个真实文本文件 `m-00..m-54.txt`（`m-00` 5 行），查询 `pagehitneedle` |
| 第 2 页 | 用真实 `/_search?q=续页` 数据模拟并渲染，追加到已有内容 section | 真实 `cursor` 请求返回 `m-50..m-54`；每页整页追加为带 `data-gs-section` 的 section，同类型相邻段不画重复分隔线 |
| 加载中/失败 | 原型层切换 footer 状态 | 真实实现状态；fetch 探针延迟/失败一次 cursor 请求触发 |
| 到底 | 原型层追加并隐藏 footer | 真实重试恢复/真实滚动自动加载后，footer 隐藏 |
| 截图与检查 | 14 张 PNG / 327 项检查（含深色 2 张、390/320 各 4 状态） | 8 张 PNG / 230 项检查（桌面 more/loading/error/end/auto-end/深色 more、390 more、320 end） |
| 文案/布局 | 与最终定稿一致：加载中按钮可见 + 原生 disabled、失败聚焦「重试」、固定 footer、到底隐藏 | 与原型一致；加载中按钮禁用样式、同类型 section 无重复分隔线已落入最终 CSS/实现 |

## 证据生成过程中发现并已修复的实现问题

1. **加载中按钮缺少禁用视觉**：首轮真实截图（20:23）里按钮虽是原生 disabled，但无 `.gs-more-btn:disabled` 样式，仍显示 primary 描边/文字，看起来像可用。已反馈并在 `web/src/styles/search.css` 补齐（`opacity: .64`、`outline-variant` 描边、`on-surface-variant` 文字、默认光标、无 hover），并补 `min-width: 96px; padding: 0 20px`；重建二进制后本目录检查 `disabled button is visually dimmed` 通过。
2. **第 2 页追加多出分隔线**：首轮真实截图里 `m-49` 与 `m-50` 之间出现一条分隔线（`appendResults` 为第 2 页新建 `gs-section` 触发 `gs-section + gs-section` 的 border）。已反馈并修复：每页仍整页追加，section 标记 `data-gs-section=path|content`，同类型相邻段 `margin/padding/border` 归零，仅路径段↔内容段保留分隔线；重建后本目录检查 `no duplicate divider between page-1/page-2 content sections` 通过，截图已重拍。
3. 修复后重跑：**230/230 通过**，无已知遗留问题（在本次覆盖范围内）。

## 未覆盖 / 已知边界

- 本目录只覆盖：桌面浅色第一页/加载中/失败/重试恢复/滚动自动加载/到底、深色第一页、390 第一页、320 到底；未单独截 390 加载中/失败、320 第一页/加载中、深色失败/到底、六套色板其余四套、打印/减动效/缩放。
- 真实网络断连/DNS/代理故障、多请求并发、快速重复点击、输入新查询中断在途分页、路由变化关闭并中止分页、0 条 + `hasMore` 空页续载、单页已到底「找到 N 个文件」等由 `tests/integration/browse/_search-10-ui.mjs` 与验收覆盖，不在本目录截图中。
- 探针只延迟/失败一次带 `cursor` 的请求；不影响首屏、重试与自动加载的真实行为。重试/自动加载/到底的请求 URL 与 cursor 形状已在检查中记录（`window.__implProbe`）。

## 文件索引

| 文件 | 内容 |
|---|---|
| [`build.mjs`](build.mjs) | 实现后证据构建脚本：真实服务/Chrome、55 文件演示根、真实 cursor 分页、延迟/失败探针、8 张 PNG 与 `layout-check.json`。 |
| [`layout-check.json`](layout-check.json) | 230 项检查、几何摘要、逐张快照记录与真实 API 数据。 |
| 8 张 PNG | 见上表（desktop 6、mobile-390 1、mobile-320 1）。 |
