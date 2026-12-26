---
id: SCH-04
fixture: tests/fixtures/search/query/SCH-04
unit: tests/unit_search.rs::query::sch_04_counts_truncation_empty_and_nojs
integration: tests/integration/search/query.mjs
---

# SCH-04 计数、截断、空态与无 JS

## 行为

**精确与部分**：`exact = !more && !truncated && !from_cursor`。页面头 `.page-meta` 写 `data-search-exact="1|0"`；非精确时三处标签都加前缀「已显示 」。`page-body` 写 `data-search-state="exact|partial"`，并按需写 `data-search-more="1"`、`data-search-truncated="1"`、`data-search-from-cursor="1"`；当 `more` 时 `.search-more-wrap` 也带 `data-search-more="1"`，若同时截断再加 `data-search-truncated="1"`。`data-search-state` 只看本批 `exact` 公式，不是“整个搜索终态”；`from_cursor` 页永远 partial。

**计数**：文件数=非 Folder 组数；文件夹数=Folder 组数（仅 >0 时输出文件夹徽标）；结果数=各组 `count()` 之和（内容命中行 + basename 命中，Folder 计 1）。因此 exact 页显示「N 个文件」「N 个文件夹」（有文件夹时）「M 条结果」；非精确页分别显示「已显示 N 个文件」「已显示 N 个文件夹」「已显示 M 条结果」。组内徽标每个组显示 `count 条结果`；单文件被截断时组 `data-truncated="1"` 且徽标显示 `count+ 条结果`（例如名称命中 + 5 行封顶 → `6+ 条结果`，仅内容 5 行 → `5+ 条结果`）。

**空态**：
- 空查询（缺失/空/全空白）：初始页，无 `page-meta`、无 `data-search-state`，空态「在上方输入关键词开始搜索。」，标题「搜索」。
- 非空查询、`groups` 为空且 `more=true`：「这一轮搜索了 N 个文件，暂未找到。请换一个更短的关键词。」（N 为本批 `scanned`；可与「已显示 0 个文件 / 已显示 0 条结果」并存），并有继续区域。
- 非空查询、`groups` 为空且 `more=false`（含 cursor 页）：「没有找到相关内容。请换一个更短的关键词。」，无继续区域；cursor 页仍显示「已显示 0 个文件 / 已显示 0 条结果」。

**继续搜索区域**：`more=true` 时输出居中容器 `.search-more-wrap`：说明“这一轮搜索了 N 个文件，还有更多文件未搜索。”（N=本批 scanned 文件数）在上，`a.search-more` 按钮“继续搜索”在下；链接文本含 `__mirador=search`、编码后的 `q`、可选 `dir`、`cursor`；HTML 中 `&` 转义。桌面与 390px 移动端都纵向堆叠、居中、无横向溢出；移动端按钮可见标签不被隐藏。`.search-head .head-inner` 在移动端 `align-items: stretch`，标题与搜索表单左对齐。

**单文件截断**：默认 `hits_per_file=5` 时，超过 5 行匹配的文件只输出 5 条 `.hit`、`data-truncated="1"`、`N+ 条结果`；全页 `truncated=true` → `exact=0`、`data-search-state="partial"`、`data-search-truncated="1"`、计数加“已显示”，但**不**输出继续链接（扫描已完成）。恰好 5 行不截断、保持 exact。

**无 JS**：服务端输出完整 HTML（`<!doctype html>…</html>`），不含 `.loading-overlay`、不含任何 `<mark>`；结果页的可点击元素都是真实链接/原生 GET 表单：`a.search-more` 是普通 cursor 链接（`__mirador=search`、q、cursor），搜索页 `.search-page-form` 与顶栏 `#search-form` 均带隐藏 `__mirador=search`，搜索页表单还带当前 `dir` 与 `q`。无 JS 下点击继续搜索是整页导航：每页只显示本批组（不追加），meta 为“已显示 …”，`from-cursor` 页 `exact=0`，最后一页无继续链接；无高亮、无 loading。`html.no-js` 保留，CSS 隐藏失效浮层与控件。

**有 JS 追加**（`web/src/islands/search.ts`）：点击 `a.search-more` 后 `fetch(link.href, {Accept:'text/html', signal: AbortSignal.timeout(8000)})`，解析返回 HTML，把 `.result-group` 插入到当前 `.search-more-wrap` 之前；若当前页有空态且新批有组则移除空态，若新批仍无结果则替换成新批空态。随后重算 meta：仍有下一批时保持“已显示 …”；没有下一批时只有「首屏不是 from-cursor 且本批与之前都未截断」才把计数提升为精确并置 `data-search-exact="1"`、`data-search-state="exact"`，否则保留“已显示”/partial。首屏是 cursor 页时永远不会恢复 exact。追加不修改地址栏 URL；刷新回到首屏（首批）。`pageshow` 时清理 `a.search-more.is-loading`、`aria-disabled` 与（见已知边界）error/loading 文案。

**`--no-search`**：带标记搜索 404「页面不存在 / 搜索功能未开启」；根、目录、文档与错误页均不出现 `.search-wrap`、`#search-open`、`#search-pop`、顶栏/页面搜索表单与 `search` 岛。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 精确计数 | `q=countneedle` | `3 个文件 / 1 个文件夹 / 7 条结果`；body 仅 `data-search-state="exact"`；无“已显示” | 单元 + 集成 |
| 文件夹组 | `q=countneedle-folder` | `0 个文件 / 1 个文件夹 / 1 条结果`；无 hit 行 | 单元 + 集成 |
| 单文件截断 | `q=truncneedle`（7 行；名称+7 行） | `已显示 2 个文件 / 已显示 11 条结果`；`6+`/`5+`；`data-truncated`；无继续链接；仍 partial | 单元 + 集成 |
| 空查询 | 缺失/空/空白 | 初始页、无 meta/state、提示文案 | 单元 + 集成 |
| 最终无结果 | `q=zzz`；cursor 页 | exact 页「没有找到相关内容」；cursor 页显示已显示 0/0 + 同文案 | 单元 + 集成 |
| 空首轮有更多 | `--search-scan-files 1`，`q=truncneedle` | 「这一轮搜索了 1 个文件，暂未找到…」+ 已显示 0/0 + 继续；说明文案 scanned=1 | 单元 + 集成 |
| 逐页空态到终态 | `q=nonexistentword` 跟 cursor | 6 次续页后从“这一轮…”切换为「没有找到相关内容」，无更多 | 单元 + 集成 |
| `--no-search` | 各页面与带标记 404 | 无搜索入口/岛；404 错误页含「搜索功能未开启」且无表单 | 单元 + 集成 |
| 特殊字符 | `A&B #tag.md`、`q=a&b`、`q=" <b>&'` | 名称/href/aria/片段转义；h1/input/title 转义；无注入 | 单元 + 集成 |
| 续页链接编码 | q 含 `&`、dir 含 `-` | `q=a%26b`、`dir=needle%2Ddir`、HTML 中 `&amp;` | 单元 |
| 继续区布局 | 桌面 1280 / 移动 390 | 居中、说明在上按钮在下、无溢出、移动标签可见 | 集成（浏览器） |
| JS 空态移除+exact 恢复 | 3 非命中 + 2 命中，`scan-files=3` | 点击后 2 组、空态移除、`2 个文件/2 条结果`、exact=1、state=exact、URL 不变 | 集成（浏览器） |
| JS 空态替换 | 两个空批、`scan-files=2` | 点击后空态替换为「没有找到相关内容…」、`0 个文件 / 0 条结果`、exact=1、state=exact、URL 不变；body 仍带旧 more 属性 | 集成（浏览器） |
| JS 截断跨批保留 | 后批含 3 行文件、`hits-per-file=2` | 组 `2+`/`data-truncated`；`已显示 2 个文件/3 条结果`；state partial；exact=0；body 无 truncated 属性 | 集成（浏览器） |
| JS cursor 首屏追加 | 直接打开 cursor 页再继续 | 3 组；`已显示 3 个文件/3 条结果`；exact=0；from-cursor 保留；URL 不变 | 集成（浏览器） |
| JS 多批计数 | 12 文件、`max-groups=5` | 5→10 组（已显示）→12 组（精确 12/12，state exact）；URL 不变 | 集成（浏览器） |
| 无 JS 三页 | 12 文件、`max-groups=5`，禁用脚本 | 首屏/续页/末页分别 5/5/2 组、无 mark/无 overlay、原生链接、marker、已显示计数、无 exact | 集成（浏览器） |

## 验证映射

- 夹具：[`tests/fixtures/search/query/SCH-04/README.md`](../../../../tests/fixtures/search/query/SCH-04/README.md)。静态 root 覆盖精确计数、截断、特殊字符；12 文件/空首轮/后批截断/cursor 小目录在集成临时目录生成。
- 单元：`tests/unit_search.rs::query::sch_04_counts_truncation_empty_and_nojs`（`tests/unit/search/query/sch_04_counts_truncation_empty_and_nojs.rs`）覆盖计数/属性矩阵、截断、空态、转义、续页链接编码、无服务端 mark/overlay。
- 集成：`tests/integration/search/query.mjs` 的 `SCH-04`（实现于 `_query-04.mjs`）以真实二进制/HTTP/Chrome 覆盖精确/部分计数、无 JS 逐页、JS 追加（空态/计数/exact/截断/from-cursor/URL/刷新）、桌面与 390 布局、`--no-search`。
- 实现入口：[`src/server/search.rs`](../../../../src/server/search.rs)（`SearchResults`、`search_result_head`、`render_search`、`search_group_html`）、[`web/src/islands/search.ts`](../../../../web/src/islands/search.ts)（`summarizeSearch`、`setSearchMeta`、`syncEmptyState`、点击追加）、[`web/src/styles/m3-components.css`](../../../../web/src/styles/m3-components.css)（`.search-more-wrap`、移动 `.search-head`）、[`src/server/page.rs`](../../../../src/server/page.rs)（`html_page`、`search` 岛/表单开关）。

## 已知边界

- **JS 追加后 body 上的 `data-search-more` 不会移除**：首屏带 `data-search-more="1"`，追加完最后一页并移除 `.search-more-wrap` 后 body 属性仍保留 `data-search-more="1"`；`data-search-state`、`data-search-exact` 与 meta 会正确更新。本套件按实测断言。
- **JS 不把 `data-search-truncated` 复制到 body**：后批截断时，`truncatedSoFar` 使 meta 保持“已显示”、state 保持 partial、组保留 `data-truncated="1"`，但 `page-body` 不会新增 `data-search-truncated="1"`。本套件按实测断言。
- **cursor 页的空态用终态文案**：`from_cursor=true` 且无结果时显示「没有找到相关内容…」而不是“这一轮搜索了 N 个文件…”，同时计数仍为“已显示 0 个文件 / 已显示 0 条结果”。
- **`data-search-state` 是批级**：cursor 页即使结果完整也永远 partial（`from_cursor` 参与 exact 公式）；`hits_per_file` 截断即使扫描完成也 partial。
- **空首轮的必要条件是更多**：`groups` 为空且 `more=false` 直接显示终态空文案，不会出现“这一轮搜索了 N 个文件”。
- **`--no-search` 仅移除搜索入口**：页面不渲染搜索浮层/搜索岛，但无标记的真实 `search` 文件仍可读取（见 SCH-01）。
- **`:has`**：搜索结果相关样式不使用 `:has` 选择器（全站唯一 `:has` 规则是目录行焦点环，属 BRW 类）；移动布局通过计算样式断言，不依赖 `:has`。
