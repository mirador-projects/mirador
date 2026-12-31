# 最终 UI 证据：全局搜索分页（BRW-10，2026-12-31 复核调整后）


> 注：本目录为 2026-12-31 分页批次证据存档；后续「搜索范围对齐 + 目录名命中」批次更新了范围说明/占位符/摘要文案（「个结果」），并新增目录结果行，最新 UI 证据见 [`../../global-search-scope/`](../../global-search-scope/)。

本目录记录用户 2026-12-31 晚复核后**最终交互**的真实实现证据，替代 `../prototype/` 与 `../implementation/` 中已过时的分页首版 UI（那两目录保留为首版存档）。

## 复核后的最终行为

- **只靠滚动加载**：不再有「加载更多」按钮或常驻加载区；滚动结果列表到底（≤120px）自动请求下一页。
- **瞬时状态行**：仅加载中显示 spinner +「正在加载更多…」；失败显示「加载更多失败，请重试」+「重试」（唯一按钮，滚动不自动重试）；正常/到底态整行隐藏。
- **无行数徽标**：每文件不显示「N 行」；「仅显示前 3 行」改为可展开。
- **匹配行默认 3 行 + 展开全部**：超过 3 条匹配时在第 3 行后显示「展开全部」；点击后显示全部返回匹配行（后端最多 200 条），**「收起」位于展开内容末尾**；仅 >200 条时在「收起」前提示「仅显示前 200 行」。
- **文件头 → 父目录页并定位高亮**：点击/Enter 文件头进入该文件所在目录列表（如 `m-00.txt` → `/`，`docs/guide.md` → `/docs/`），不打开文件；同时写 BRW-04 `mirador:dir-return` 记录，目录页把该文件行**滚动到视口居中并短暂高亮**（`.is-return` 约 2.2s 后清除，记录消费即删）；只有点击具体内容行才打开源码页并定位物理行（Markdown/HTML/XHTML `?raw=1#L<n>`，其余 `#L<n>`）。
- 摘要三态仍为「找到 N 个文件」/「已显示 N 个文件」/「已显示全部 N 个文件」；分页 50 条/页与游标逻辑不变。

## 采集方式

- 真实 `target/release/mirador`（含最终前端构建）+ 真实 Chrome（`tests/support/harness.mjs`），临时根 55 个真实文件：`m-00.txt` 含 6 行 `pagehitneedle`，`m-01..m-54.txt` 各 1 行；查询 `pagehitneedle`。
- 第一页真实返回 50 条（`已显示 50 个文件`）；滚动到底真实请求 `cursor` 第二页并追加到 55 条（`已显示全部 55 个文件`）；文件头点击真实导航到 `/` 目录列表。
- 探针仅用于网络边界：`window.fetch` 对带 `cursor` 的请求延迟一次（抓加载中）、失败一次（抓失败态），随后点击真实「重试」恢复；不注入 DOM/CSS。
- 复现：`node docs/testing/evidence/2026-12-31/global-search-pagination/final/build.mjs`（输出本目录 PNG 与 [`layout-check.json`](layout-check.json)；结果 15/15 项检查通过）。

## 截图

| 文件 | 视口/主题 | 覆盖 |
|---|---|---|
| [`desktop-01-default-3-lines.png`](desktop-01-default-3-lines.png) | 1440 浅色 | 第一页 50 文件、`已显示 50 个文件`、无加载更多按钮、无「N 行」徽标、`m-00.txt` 默认 3 行 +「展开全部」。 |
| [`desktop-02-expanded-all.png`](desktop-02-expanded-all.png) | 1440 浅色 | 点击「展开全部」后显示全部 6 条匹配行，「收起」位于展开内容末尾（第 6 行之后）。 |
| [`desktop-03-loading.png`](desktop-03-loading.png) | 1440 浅色 | 滚动到底触发加载中：spinner +「正在加载更多…」、`aria-busy`，无按钮；50 条结果保留。 |
| [`desktop-04-end.png`](desktop-04-end.png) | 1440 浅色 | 滚动自动加载到底：55 文件、`已显示全部 55 个文件`、状态行隐藏、无按钮。 |
| [`desktop-05-error-retry.png`](desktop-05-error-retry.png) | 1440 浅色 | cursor 请求失败一次：`加载更多失败，请重试` +「重试」、保留 50 条、焦点留在输入框。 |
| [`desktop-06-directory-listing.png`](desktop-06-directory-listing.png) | 1440 浅色 | 点击第二页远端文件 `m-50.txt` 的文件头进入父目录列表 `/`：列表滚动到 `m-50.txt` 并把该行居中高亮（`.is-return`，约 2.2s 后清除）；未打开文件；内容行才进源码页（集成测试断言）。 |
| [`desktop-07-dark.png`](desktop-07-dark.png) | 1440 深色 | 第一页 + 展开全部（深色 token）。 |
| [`mobile-390-01-page1.png`](mobile-390-01-page1.png) | 390×844 | 第一页、无加载按钮、44px「展开全部」。 |
| [`mobile-320-01-end.png`](mobile-320-01-end.png) | 320×720 | 滚到底自动加载到 55、状态行隐藏、无按钮、无横向溢出。 |

## 检查结果（layout-check.json）

15/15 通过：第一页 50 条/摘要、无加载更多按钮/无常驻状态行、无行数徽标、默认 3 行 + 组末展开全部 + 3 条折叠、文件头 label/href（`打开 m-00.txt 所在目录` / `/`）与内容行 `#L1`、选项计数（105 DOM / 102 可选 / 3 隐藏）、展开后全部 6 行且「收起」位于组末（第 6 行之后）、可选 105 且 `aria-activedescendant` 保持、加载中状态与无按钮、滚到底 55 条与状态行隐藏、失败保留 50 条 + 重试 + 焦点不抢、重试恢复、**文件头→目录页并把远端 `m-50.txt` 行滚入视野居中高亮（约 2.2s 后清除、记录消费）**、移动 390=44px 展开/无按钮/无溢出、移动 320 自动加载 55/隐藏/无溢出。

## 日志与未覆盖

- 运行日志：`.logs/pagination-final-evidence.log`（本地忽略目录）；归档 [`run-all-summary.txt`](run-all-summary.txt)（192s、`ALL LOCAL CHECKS PASSED`、94 features / 10,660 assertions、Rust 651/0/1、[RUN-09] 103/0、1663 分支行、契约 69）与 [`perf-search.log`](perf-search.log)（5,000 文件页 1 104ms/页 2 7ms；120 文件 50/50/20 各 2/2/1ms）。
- 未在本目录逐张截图：>200 条命中的「仅显示前 200 行」、嵌套目录文件头（`/docs/`）、中文根多根目录页、移动端加载中/失败、真实断网/竞态；这些由 BRW-10 单元/HTTP/浏览器集成覆盖（见 [`../../../../reports/2026-12-31-global-search-pagination.md`](../../../../reports/2026-12-31-global-search-pagination.md) §7）。
