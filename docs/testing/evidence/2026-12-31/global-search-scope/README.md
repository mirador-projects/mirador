# 搜索范围对齐 + 目录名命中（BRW-10 / BRW-11）证据

> 注：2026-12-31 后续批次将搜索 UI 改为「名称 / 内容」双范围（BRW-12），默认不再显示混合列表、无范围提示行、摘要内容范围用「个文件」；本目录保留为范围对齐/目录命中批次的实现证据，最新 UI 证据见 [`../global-search-scopes/`](../global-search-scopes/)。

本目录记录 2026-12-31 晚第二批搜索调整的真实实现证据：**搜索范围/匹配规则与目录页显示一致（BRW-10）**，以及**目录名本身可被搜索命中并定位到父目录（BRW-11，新功能点）**。

## 本批最终行为

- **范围与目录页一致**：递归当前根下全部真实目录（隐藏目录 `.hidden`/`.git`、生成目录 `node_modules`/`target`/`dist`/`build`/`__pycache__`/`venv` 都纳入）；符号链接（文件/目录链接，不跟随）、归档容器（不进入内部）、二进制/媒体/PDF/超大文件、FIFO/socket/设备等按文件行**仅路径命中**；文本内容搜索仍只覆盖文本候选且 2 MiB 上限不变；排序不变；非 UTF-8 名/含 `\`/NUL 的路径继续排除。
- **目录名命中（新功能点 BRW-11）**：目录按相对路径（小写子串）命中，作为单独一行目录结果出现（文件夹图标、路径带尾 `/`、无内容行/无展开）；空目录也能搜到；根目录本身不是命中；真实目录名以 `.zip` 结尾仍是目录命中；符号链接目录/归档内部不产生目录命中。
- **点击/Enter 目录行 = 定位该文件夹**：进入其**父目录页**（不进入目录本身），复用 BRW-04 `mirador:dir-return` 记录，把该目录行滚动到视口居中并短暂高亮（`.is-return` 约 2.2s 后清除，记录消费即删）；文件头仍进入父目录并高亮文件行，内容行仍进入源码页物理行。
- **文案**：输入框/范围说明/空态/无结果包含目录名；摘要改为「找到 N 个结果」/「已显示 N 个结果」/「已显示全部 N 个结果」（文件+目录合计）；目录行无障碍名「打开 `<path>` 的上级目录」。逐项对照见 [`copy-checklist.md`](copy-checklist.md)。

## 采集方式

- 真实 `target/release/mirador`（含本批前端构建）+ 真实 Chrome（`tests/support/harness.mjs`）；临时根含：
  - `docs/guide.md`、`docs/features/a.txt`、空目录 `docs/empty/`、`top.md`、`中文 目录/说明.md`；
  - `.hidden/secret.md` 与 `node_modules/pkg/index.js`（内容含 `needle`）；
  - 二进制 `image.png`（含 `needle` 字节）、根外 `secret.md` 及其符号链接 `link-out.md`、符号链接目录 `linkdir`。
- 1440×900 桌面与 390×844 移动端；真实点击“`docs/features`”目录行进入 `/docs/` 并截图高亮；无 DOM/CSS 注入、无网络探针。
- 复现：`node docs/testing/evidence/2026-12-31/global-search-scope/build.mjs`（输出本目录 PNG 与 [`layout-check.json`](layout-check.json)；结果 **11/11** 项检查通过）。

## 截图

| 文件 | 视口/主题 | 覆盖 |
|---|---|---|
| [`desktop-01-dir-hit.png`](desktop-01-dir-hit.png) | 1440×900 浅色 | `docs` 查询：3 个目录行（`docs/`、`docs/empty/`、`docs/features/`）+ 2 个文件组；摘要「找到 5 个结果」；新范围说明/占位符；目录名 `<mark>` 高亮；首项选中 |
| [`desktop-02-dir-highlight.png`](desktop-02-dir-highlight.png) | 1440×900 浅色 | 点击 `docs/features` 目录行 → `/docs/` 列表，`features` 行居中高亮（未进入 `/docs/features/`；浮层关闭；记录已消费） |
| [`desktop-03-scope-hidden-generated.png`](desktop-03-scope-hidden-generated.png) | 1440×900 浅色 | `needle` 查询命中 `.hidden/secret.md` 与 `node_modules/pkg/index.js`（隐藏/生成目录纳入；符号链接目标与二进制内容不读）；摘要「找到 2 个结果」 |
| [`desktop-04-path-only.png`](desktop-04-path-only.png) | 1440×900 浅色 | `link` 查询：符号链接文件 `link-out.md` 与符号链接目录 `linkdir` 都是文件行（无内容行、无展开、不是目录行），摘要「找到 2 个结果」 |
| [`desktop-05-dark.png`](desktop-05-dark.png) | 1440×900 深色 | 目录结果行与高亮在深色主题下使用既有 token |
| [`mobile-390-01-dir-hit.png`](mobile-390-01-dir-hit.png) | 390×844 浅色 | 移动端全屏 sheet 内目录行不溢出 |

## 检查（11/11）

1. 文案：占位符/无障碍名「搜索文件名、目录名和内容」、范围说明、空态文案含目录。
2. `docs` 查询：3 目录行 + 2 文件组、5 个结果、无内容行、摘要不含「个文件」。
3. 目录行：无障碍名/父目录 `href`/相对路径文本带 `/`/folder 图标/`<mark>` 高亮/首项选中。
4. 点击嵌套目录行 `docs/features` → `/docs/`、`features` 行居中高亮、记录消费、不打开文件/目录、浮层关闭。
5. 高亮约 2.2s 后清除。
6. 空目录 `docs/empty` 可搜到，点击后 `empty` 行在父目录 `/docs/` 中高亮。
7. 隐藏/生成目录内容可命中（`needle` → 2 条）。
8. 二进制文件仅路径命中：1 个文件行、无内容行、无展开按钮、父目录 `/`。
9. 符号链接文件/目录仅路径命中：2 个文件行、0 个目录行、无内容行（目标内容未读）。
10. 无结果文案「没有找到匹配的文件、目录或内容。」。
11. 390px 目录行在 sheet 内、无横向溢出。

## 未在本目录逐张截图 / 由自动化覆盖

- 远端目录行滚动居中（如长列表 `m-35` / 文件 `m-50.txt`）、空目录/中文目录/根级目录的点击定位、键盘 Enter、文件头仍高亮文件行：由 BRW-11 浏览器集成（`_search-11-ui.mjs`）与 BRW-10 浏览器集成覆盖。
- 55 个目录的 50+5 游标分页、多根前缀父目录 href、真实 `.zip` 目录、符号链接目录不遍历、归档内部不搜索：BRW-11 单元/HTTP 集成（`_search_dir_hits.rs`、`_search-11-http.mjs`）覆盖。
- 大根（真实仓库根约 5.1 万文件）的页预算/空页续取耗时、120 文件分页与 5,000 文件预算：`tests/perf-search.mjs` 与报告；全量验收摘要见本目录 `run-all-summary.txt`（全量运行后归档）。

## 全量验收与归档

- `MIRADOR_FEATURE_JOBS=3 bash tests/run-all.sh` → **`ALL LOCAL CHECKS PASSED`**，**294s**（功能集成 174.0s）；Rust **655 passed / 0 failed / 1 ignored**；**95 features / 10,700 assertions**（BRW-10 134、BRW-11 39、BRW-04 52、RUN-09 103）；分支行 1673；集成场景 95；源码契约 69；CSS 18 / 596；代码规模 205 / 298 / 2491，超限 0；文档链接全量时刻 2942（最终登记后 2944）。
- 归档：[`run-all-summary.txt`](run-all-summary.txt)、[`perf-search.log`](perf-search.log)（small 1,004 文件、目录命中；5,000 文件页 1 105ms/页 2 7ms；120 文件 50/50/20 各 2/3/2ms）。
## 与分页批次证据的关系

[`../global-search-pagination/final/`](../global-search-pagination/final/) 是前一批（分页交互）的证据存档；其截图中的范围说明/占位符/摘要「个文件」已被本批更新为「个结果」等，**最新 UI 证据以本目录为准**。分页行为（滚动自动加载、展开/收起、加载中/失败重试）未变，仍由该批证据与 BRW-10 集成覆盖。
