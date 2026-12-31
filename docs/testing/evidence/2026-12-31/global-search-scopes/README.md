# 搜索双范围（JetBrains 式「名称 / 内容」）证据（2026-12-31）

本目录记录 BRW-12 搜索范围（名称 / 内容）批次：用户选择 JetBrains 式双车道模式，经设计 → 原型（含删范围提示行）→ 实现 → 全量验收。上一批（搜索范围对齐目录页 + BRW-11 目录名命中）见 [`../global-search-scope/`](../global-search-scope/)；其单列表混合 UI 已被本批默认名称/内容范围取代，规范/测试仍保留 `scope=all` 兼容行为。

## 目录

- [`prototype/`](prototype/)：**已批准的设计原型**（9 张关键状态截图、原型说明、文案清单；用户反馈已去掉名称/内容标签下方的范围提示行并据此重拍）。原型为真实页面 + 注入原型 DOM 的示意，不是实现截图。
- [`final/`](final/)：**实现后真实证据**——真实 `target/release/mirador` + 真实 Chrome，在干净夹具根上真实打开/点击/输入（无 DOM 注入、无网络探针）：10/10 项检查、8 张截图。
- [`prototype/copy-checklist.md`](prototype/copy-checklist.md)：逐项文案清单（已确认；范围提示行 #3 为删除）。

## 实现后的最终交互（摘要）

- 搜索框下方两个标签：**`名称`（默认）｜`内容`**；**无范围提示行**（原 `.gs-scope` 删除）；标签下方直接是结果区。
- **名称**：只找文件/目录名；文件夹按名称层级（完全 > 前缀 > 子串 > 仅路径）→ 深度 → 路径全局排序并靠前（`fixture` 第一条是 `fixture/`，其后 `tests/fixtures/`）；文件和文件夹都只有**定位**动作：点击/Enter 回父目录并高亮该行（复用 `mirador:dir-return`，约 2.2s 后清除）；无内容行、无展开、无行内按钮。
- **内容**：只搜文件内容；只列带匹配行的文件（无目录行、无仅路径命中）；默认 3 行 + 展开全部/收起（收起在末尾）、文件头定位、内容行进源码页行，沿用既有行为。
- 切换标签保留关键词、立即请求、取消在途、重置选中/滚动/展开并回焦点输入框；标签上 `←`/`→` 可切换；空查询切换只换占位符/空态文案；每次打开默认名称；不写 URL/存储。
- `scope=all` 仅保留为 API 兼容/诊断（旧混合结果 + `v2.all` 游标），UI 不再暴露；游标 `v2.<scope>.<n>.<checksum>`（旧 `v1` 失效）。

## 运行与归档

- 实现证据复现：`node docs/testing/evidence/2026-12-31/global-search-scopes/final/build.mjs`（输出本目录 PNG 与 `layout-check.json`；10/10 项检查通过）。
- 全量验收（299s 全绿，Rust 661/0/1，96 features / 10,735 assertions）摘要与性能日志已归档：`final/run-all-summary.txt`、`final/perf-search.log`。
