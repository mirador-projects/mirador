# 最终实现证据：搜索双范围（名称 / 内容，BRW-12）

真实 `target/release/mirador` + 真实 Chrome（`tests/support/harness.mjs`）；临时根由 BRW-12 夹具复制并加 `notes-many.md`（5 行 fixture）与 `docs/empty/`。**无 DOM 注入、无 fetch 探针**：全部通过真实点击/输入/滚动完成。

## 截图

| 文件 | 覆盖 |
|---|---|
| [desktop-01-name-empty.png](desktop-01-name-empty.png) | 名称 · 空态：`名称`/`内容` 标签、无范围提示行、占位符「搜索文件名或目录名」、空态文案、无键盘提示 |
| [desktop-02-name-results.png](desktop-02-name-results.png) | 名称 · 搜 `fixture`：文件夹 `fixture/` 第 1 条、`tests/fixtures/` 第 2 条，文件单行；摘要「找到 4 个结果」；键盘提示「Enter 定位」；无行内按钮 |
| [desktop-03-name-locate.png](desktop-03-name-locate.png) | 点 `fixture/` → `/` 列表，`fixture` 行滚动到视口并高亮（`mirador:dir-return` 消费） |
| [desktop-04-content-results.png](desktop-04-content-results.png) | 内容 · 搜 `fixture`：只列 `notes-many.md`、`notes.md`、`tests/fixtures/a.txt` 三个文件组（无文件夹行）；默认 3 行 + 展开全部；摘要「找到 3 个文件」；键盘提示「Enter 打开」 |
| [desktop-05-content-expanded.png](desktop-05-content-expanded.png) | 内容 · 展开后：5 行全部显示，「收起」在展开内容末尾 |
| [desktop-06-dark-name.png](desktop-06-dark-name.png) | 深色 · 名称结果（标签/高亮/选中沿用既有 token） |
| [mobile-390-01-name-results.png](mobile-390-01-name-results.png) | 390px · 名称结果：标签 44px、无横向溢出 |
| [mobile-320-01-content-results.png](mobile-320-01-content-results.png) | 320px · 内容结果：无横向溢出 |

## 检查（10/10）

1. 默认名称范围：标签 `名称,内容`、无 `.gs-scope` 提示行、名称占位符/空态、键盘提示隐藏。
2. 名称排序：`fixture` → `fixture/`、`tests/fixtures/`、`fixture/readme.md`、`tests/fixtures/a.txt`；摘要 4 个结果；无行内按钮/无内容行；首项选中。
3. 点名称范围文件夹 → 父目录 `/` 并居中高亮 `fixture`；记录消费；不打开文件。
4. 切到内容范围：保留查询/焦点；只列 3 个内容文件（无目录行）；默认 3 行 + 展开全部；摘要 3 个文件。
5. 展开全部：5 行显示、`收起` 在展开组末尾。
6. 仅内容词 `内容关键词`：名称范围无结果（文案「没有找到匹配的文件或目录。」、焦点留在输入框）；切内容可命中 `docs/guide.md`。
7. 内容无结果文案「没有找到匹配的内容。」。
8. 搜索结束后 URL 无标记、localStorage 为空、无残留 dir-return。
9. 390px 标签 44px、无横向溢出。
10. 320px 内容结果无横向溢出。


## 全量验收（2026-12-31）

- 命令：`MIRADOR_FEATURE_JOBS=3 bash tests/run-all.sh` → **`ALL LOCAL CHECKS PASSED`，total time 299s**（功能集成 178.0s）。
- Rust **661 passed / 0 failed / 1 ignored**；**96 features / 10,735 assertions**；分支行 **1686**；集成场景 **96**；源码契约 **69**；CSS 18 / 596；文档链接 **2993**（全量运行时刻 2991）；代码规模 生产 **205** / 测试 **302** / 生产函数 **2509**，超限 0。
- 首跑在 `rust clippy` 停在新增 `_search_scopes.rs` 的 2 个 lint（`needless_lifetimes`/`comparison_to_empty`）；修正后全量复跑全绿。
- 归档：本目录 [`run-all-summary.txt`](run-all-summary.txt)（全量门禁/计数摘录）、[`perf-search.log`](perf-search.log)（`perf-search.mjs` 真实输出：名称 2/1ms、内容 25/24ms；5,000 文件页 1 104ms/页 2 11ms；120 文件 all/name/content 各页 0–3ms）。

## 说明

- 名称数据为真实夹具路径（`fixture` 精确名、`tests/fixtures` 前缀名）；内容数据为真实文件内容（`notes-many.md` 5 行、`notes.md`、`tests/fixtures/a.txt`）。
- 名称范围的全树路径遍历性能/真实仓库根耗时见报告与 `perf-search.log`；内容范围分页/加载/失败重试/空页续取由 BRW-10 浏览器集成覆盖（含合成响应探针），本目录只截取核心交互。
- 移动端、深色、打印、减动效、键盘/焦点、失败重试等由 BRW-10/11/12 浏览器集成与证据覆盖；本目录不重复逐张截图。
