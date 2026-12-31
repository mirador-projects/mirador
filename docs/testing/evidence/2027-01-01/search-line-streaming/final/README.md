# 最终实现证据：行级流式 + flat 窗口化 + 去限制 + 超限打开模式 + 用户反馈修复（2027-01-01）

真实 `target/release/mirador`（2027-01-01 **02:15:51** 重建，含行级 NDJSON 内容流、两范围窗口化、数据快照恢复、去搜索限制、`locate:false` 超限打开模式，以及**用户反馈修复**：命中不再自动选中、Enter=搜索（显式 ↑/↓ 选中才打开）、↑/↓ 才显式选中、恢复记录选中行仅显示、内容行固定三列 220/56/16（移动 104/40/8）+ 文件名右对齐省略 + 行号右对齐 tabular） + 真实 Chrome（`tests/support/harness.mjs`）；所有根均为 [build.mjs](build.mjs) 运行期生成的真实临时目录；**无 DOM 注入、无伪造事件**。探针见 [flow-probe.js](flow-probe.js)，原始检查数据见 [stream-check.json](stream-check.json)。

**结果：`53/53 checks passed; 41 screenshots`**（退出码 0；`generatedAt` 2027-01-01 02:22:07 +08，二进制 mtime 02:15:51 晚于最新源码 `web/src/styles/search.css` 02:14:28、`web/src/global-search/index.ts` 02:14:25）。

运行：

```bash
node docs/testing/evidence/2027-01-01/search-line-streaming/final/build.mjs
```

> 前置：`target/release/mirador` 必须不早于搜索相关源文件（`src/server/search.rs`、`src/server/search/*.rs`、`web/src/global-search/*.ts`、`web/src/styles/search.css`）且包含 line/flat 前端、名称窗口化与用户反馈修复；否则第 1 项构建检查失败（请先 `cargo build --release --locked`）。需要本机 Chrome/Chromium（`CHROME` 可指定）。脚本可重复运行；每轮覆盖 `stream-check.json` 与 41 张同名 png；临时根/配置/随机端口在 `finally` 清理。

## 目录与产物

| 文件 | 说明 |
|---|---|
| [build.mjs](build.mjs) | 真实服务 + 真实 Chrome 的 53 项检查与 41 张截图；失败退出非零 |
| [flow-probe.js](flow-probe.js) | 仅包装 `window.fetch` 对 `/_search` 的调用：真实请求、真实 NDJSON 字节，只控制交付节奏（命中 N 条后暂停 / `advanceTo` / `releaseAll` / `cutAfterHits` 在 `done` 前截断）；不改写事件、不伪造 `done`、不注入 DOM |
| [stream-check.json](stream-check.json) | 53 项检查（名称/通过/明细）、实测数据（`data`）、41 张截图尺寸与字节数 |
| `01..41-*.png` | 桌面 1440×900（39 张）+ 移动端 390×844（2 张：`34-mobile-streaming.png`、`37-fixed-columns-mobile.png`）；见下截图清单 |
| `run-all-summary.txt` | lead 放入的本轮全量验收摘要（02:15:51 二进制 + 74 项源码契约）：`ALL LOCAL CHECKS PASSED`、**276s**、Rust 670/0/1、96 features/**10,887** assertions、**1702** 分支行、74 contracts；release 构建未改变二进制（02:15:51）；doc links 最终 3201（全量时刻 3201） |
| `perf-search.log` | lead 放入的本轮最终压测日志：小根首条 3ms/总 50ms、5,200 行首条 6ms/总 170ms、abort 3ms 后健康、RSS 191.4MB 等；与本目录 build.mjs 证据互补 |

上级目录：[../README.md](../README.md)（批次索引）、[../copy-checklist.md](../copy-checklist.md)（确认后文案清单，含本轮“无文案变化”说明）、[../prototype/](../prototype/README.md)（确认前原型归档）。

## 数据根与服务器

根与服务器由 `build.mjs` 生成并启动，运行后删除，仓库不提交大数据：

- **main-root**（**338** 个普通文件，`--max-preview` 默认 20M，server `line-main`）：
  - `a-01.txt`..`a-30.txt`：各 2 行 `needle`（60 行命中；walk 顺序、文件内行号升序；首命中 `/a-01.txt#L1C1-6`，末命中 `/a-30.txt#L2C1-6`）。
  - `bulk-lines.txt`：3000 行 `bulkmark`（窗口化大结果；href `#L<n>C1-8`）。
  - `many-lines.txt`：260 行 `manytoken`（> 旧 200 行上限；href `#L<n>C1-9`）。
  - `long-query.txt`：一行 `prefix {130 字符查询} suffix`（144 字符；href `#L1C8-137`）。
  - `large/big-above-2m.txt`：**2,240,740 字节**（> 2 MiB）；第 1 行 `bigtoken begins the large file`；第 2..28001 行为 80 字节填充行；第 **28002** 行为 `'p'×300 + bigtoken + 'q'×400` = **708 字符**（命中 span 0 基 300..308 → `#L28002C301-308`，`locate:true`）。
  - `result-001.txt`..`result-300.txt` + `result/summary.txt` + `result-archive/log.txt` + 目录 `result/`、`result-archive/`：名称查询 `result` 共 **304** 条结果。
  - **固定三列夹具**（本轮新增）：`a-short-name.txt`（1000 行；行 1/250/1000 为 `coltoken at line N`，其余为填充行；行号 1/250/1000 印证右对齐与 40/56px 列宽）与 `very-long-file-name-that-should-truncate-with-ellipsis-in-the-fixed-file-column.txt`（1 行 `coltoken long file name line`）；查询 `coltoken` 共 4 行命中（短名文件行 1/250/1000 + 长名文件行 1，walk 顺序）。两文件名/内容不与 needle/bulkmark/manytoken/bigtoken/longquery/result 冲突。
- **small-root**（2 文件：`docs/readme.md`、`notes.txt`，server `line-small`）：0 命中流式 / 无结果 / 整块失败 / 重试。
- **over-root**（`oversized.txt` 383 字节、`small.txt` 21 字节；server `line-over` 带 `--max-preview 300`；server `line-over0` 带 `--max-preview 0`）：超限 `locate:false` 与不限制对照。

## 采集方式、探针边界与断言说明

- **真实服务/数据**：真实 `mirador run` 实例、真实 HTTP、真实 `application/x-ndjson`；未探针 API 数据由 Node `fetch` 直接读取真实响应（检查 2–9）。
- **真实 Chrome**：CDP `Input.dispatchMouseEvent`（真实点击/滚轮）、`Input.dispatchKeyEvent`（ArrowDown/ArrowUp/**Enter**/Escape）、`Input.insertText`（输入查询，含 130 字符查询）；未用 `element.click()` 或 DOM 注入。大窗口跳转（如 scrollTop 26400 / 6600）通过设置 `.gs-body.scrollTop` 触发真实 scroll 事件；追加不顶的小幅滚动用真实鼠标滚轮（`scrollTop` 260）。所有滚动/截图前等双 rAF + 字体就绪 + DOM 轮询。Enter 防抖检查在页面内给输入框挂 `input`/`keydown` 监听记录 `performance.now()` 时间戳，再比探针请求时间。
- **流控探针**：[flow-probe.js](flow-probe.js) 只包装 `window.fetch` 的 `/_search`：先调用真实接口拿到真实 NDJSON，再控制原始字节行交付时机；`pauseAtHits`/`advanceTo` 只暂停/放行，`cutAfterHits` 在读够 N 条命中后于下一条 `hit`/`done` 前关闭响应（**缺 `done`**，客户端按实现判失败）。不重写任何事件、不伪造 `done`/`error`、不注入 DOM。诊断镜像到 `sessionStorage['__mirador_line_search_flow_archive__']`（应用跳转是客户端路由，镜像用于跨页面读取），脚本读取后清除；应用本身不使用该 key。
- **rAF 合并与默认无选中**：前端逐条 push 数据/total，摘要与窗口 DOM 每帧合并（选择/scroll/finish/恢复同步 flush）。命中**不再自动选中**：流式、追加、完成、失败、重试、恢复（无历史选中）后 `aria-activedescendant` 为空、所有行 `aria-selected=false`。等待以可观测摘要文本、行 id/行数、`aria-activedescendant` 为准，并在每次采样/截图前 double-rAF + 字体就绪。
- **窗口断言**：按真实 `--gs-flat-row-h`（44/48）、`.gs-body.scrollTop/clientHeight`、选中索引计算期望窗口：无选中时为 `[floor(scrollTop/rowH)-6, min(total, ceil((scrollTop+clientHeight)/rowH)+6))`（视口 ±6，无额外行）；显式 ↑/↓ 选中后若选中行在窗外则追加该行（如 594..618 + 2999 = 26 行）。断言实际渲染行索引集合与期望严格相等、`listHeight=total×44`、`style.top=index×44`、行高 44（移动 48）、DOM 只含窗口行。要验证“选中行常驻”，先 ArrowDown/ArrowUp 建立显式选中（并断言选中前无选中）。
- **堆**：CDP `Runtime.getHeapUsage`（`usedSize`，单位 MB；含页面/背景目录列表与结果渲染的 V8 堆）。**时间**：未探针流用 Node `fetch` 计时；UI 流式用探针 `performance.now()` 时间戳（`startedAt/firstHitAt/doneAt`），受暂停/放行控制，不代表无探针全量耗时。
- **背景 DOM**：页面背后目录列表本身约 5,600–5,700 个节点，故 DOM 约束同时记录 `.gs-body *`（109–157）、`.gs-results *`（116–163）与全页总数（约 5,623–5,703）；窗口化结论以 `.gs-body`/`.gs-results` 与渲染行数为准。

## 截图清单（41 张；39 桌面 1440×900 + 2 移动 390×844：`34-mobile-streaming.png`、`37-fixed-columns-mobile.png`）

| 文件 | 覆盖 |
|---|---|
| [01-content-flat-streaming.png](01-content-flat-streaming.png) | 内容 flat 流式中 3 条：`已找到 3 条匹配`；左片段（`needle` 黄底 mark）/右 `a-01.txt  1`；44px 行 + 1px 分隔线；**无默认选中**（无蓝色行）；固定三列；底部固定 loading 行；无分组/展开/停止/遮罩；键盘提示「↑↓ 选择 · Enter 打开 · Esc 关闭」 |
| [02-content-flat-6.png](02-content-flat-6.png) | 流式 3 → 6 条匹配；行按 walk/行号追加（a-01 L1/L2、a-02 L1/L2、a-03 L1/L2）；仍无选中 |
| [03-append-scrolled-40.png](03-append-scrolled-40.png) | 40 条时真实滚轮下滑（scrollTop 260，追加前）；渲染 24 行、无选中 |
| [04-append-after-50-same-scroll.png](04-append-after-50-same-scroll.png) | 追加到 50 条后仍停在 scrollTop 260：渲染 24 行 id/位置不变、无选中；仅摘要 40→50、listHeight 1760→2200、loading 行不动 |
| [05-append-scrolled-to-new.png](05-append-scrolled-to-new.png) | 滚到底（1688）看到新行：末行 gs-opt-50 = `a-25.txt` 第 2 行；窗口 32..49 共 18 行、无选中 |
| [06-content-done.png](06-content-done.png) | 自然结束：`找到 60 条匹配`、loading 行隐藏、无分页/展开/旧节点；`找到` 后滚动位置不跳（1688→1688）；顶部窗口 0..18（19 行）、无选中 |
| [07-broad-windowed-1200.png](07-broad-windowed-1200.png) | 宽泛流式 1200/3000 条：只渲染 0..17 共 18 行（无选中）；`.gs-body` 109 节点；listHeight 52800；loading 行可见 |
| [08-broad-windowed-done-3000.png](08-broad-windowed-done-3000.png) | 3000 条完成（滚到中部 26400）：`找到 3000 条匹配`；仅 594..618 共 25 行（无选中）；`.gs-body` 151 节点；listHeight 132000 |
| [09-broad-windowed-last-selected.png](09-broad-windowed-last-selected.png) | **无选中时 ArrowUp** 直接选中末行 gs-opt-3000（bulk-lines.txt 第 3000 行），滚入视口并 active；渲染 2981..2999 共 19 行 |
| [10-big-file-long-line.png](10-big-file-long-line.png) | >2MiB 文件的 2 条命中：第 28002 行 708 字符完整文本的显示窗口（两侧 `…` + `bigtoken` mark，282 字符）；href `#L28002C301-308`、locate:true |
| [11-long-query-match.png](11-long-query-match.png) | 130 字符查询命中 `long-query.txt` 第 1 行：144 字符完整行、130 字符 mark、`#L1C8-137`；输入框无 maxlength |
| [12-name-streaming.png](12-name-streaming.png) | 名称范围流式 20 条：`已找到 20 个结果`；文件夹 `result/` 在前、文件 `result-001.txt`…；窗口 0..17（18 行）、无选中；无分组/右侧列；loading 行；键盘提示「↑↓ 选择 · Enter 定位 · Esc 关闭」 |
| [13-name-windowed-done-304.png](13-name-windowed-done-304.png) | 名称完成 304 条：`找到 304 个结果`；DOM 仅 19 行（0..18）、无选中；listHeight 13376；`.gs-body` 77 节点 |
| [14-name-windowed-scrolled-304.png](14-name-windowed-scrolled-304.png) | 名称 304 条滚到 scrollTop 6600：仅 144..168 共 25 行（无选中）；行 150 = `result-150.txt`；`.gs-body` 101 节点 |
| [15-name-restored-done.png](15-name-restored-done.png) | 名称完成记录重开恢复：`找到 304 个结果`、scrollTop 6600、窗口 144..168+历史选中 gs-opt-1（26 行）、无 loading、无新请求 |
| [16-name-restored-interrupted.png](16-name-restored-interrupted.png) | 名称中断记录重开恢复：`已找到 30 个结果`、scrollTop 500、选中 gs-opt-3 在窗外仍渲染/active、无 loading、无新请求 |
| [17-name-parent-locate.png](17-name-parent-locate.png) | 名称文件夹行点击后定位父目录并高亮 `result/`（`.dir-row.is-return`），浮层关闭 |
| [18-partial-failure.png](18-partial-failure.png) | 部分失败（4 命中后截断）：4 行保留（无选中）+ `已找到 4 条匹配` + 底部 error 图标 +「搜索失败，请重试。」+「重试」 |
| [19-retry-streaming.png](19-retry-streaming.png) | 点重试后从头开始：`已找到 0 条匹配`、0 行、listHeight 0、loading 行回归、新请求 id 2 |
| [20-retry-done.png](20-retry-done.png) | 重试完成：`找到 60 条匹配`、窗口 0..18 共 19 行、无选中、loading 隐藏 |
| [21-source-range-highlight.png](21-source-range-highlight.png) | 无选中起步、ArrowDown 三次选中 gs-opt-3 后点击 → `/a-02.txt#L1C1-6`：21px 命中盒（宽 47px）+ 21px 整行蓝带，与 `#L1` 行号锚点对齐；页面含被点击行文本 |
| [22-restored-after-click-jump.png](22-restored-after-click-jump.png) | 跳转后重开恢复：背景 a-02.txt；5 行、`已找到 5 条匹配`、历史选中 gs-opt-3（a-02 行 1）高亮、无 loading 行、无新请求（历史选中仅显示，Enter 仍搜索，见 38） |
| [23-restored-interrupted-scroll.png](23-restored-interrupted-scroll.png) | 内容中断恢复（35 行、scrollTop 300、选中 gs-opt-31 在窗外仍渲染）：`已找到 35 条匹配`、窗口 0..25+30 共 27 行（loading 行隐藏使窗口比关闭前多 1 行） |
| [24-restored-completed-scroll.png](24-restored-completed-scroll.png) | 内容完成恢复（60 行、scrollTop 500）：完成时无选中 → ArrowDown 选 gs-opt-1 → 滚 500 后窗口 5..29+选中 0 共 26 行；重开 `找到 60 条匹配`、保持选中/滚动、无 loading、无新请求 |
| [25-zero-streaming.png](25-zero-streaming.png) | 0 命中流式中：`已找到 0 条匹配` + loading 行；无无结果文案/无行/无整块状态 |
| [26-zero-no-results.png](26-zero-no-results.png) | 0 命中完成（内容）：`没有找到匹配的内容。`、foot 隐藏 |
| [27-name-no-results.png](27-name-no-results.png) | 0 命中完成（名称）：`没有找到匹配的文件或目录。` |
| [28-zero-failure.png](28-zero-failure.png) | 0 命中整块失败：`搜索失败，请重试。` + `重试`（`.gs-state-error`） |
| [29-zero-retry-streaming.png](29-zero-retry-streaming.png) | 0 命中重试：`已找到 0 条匹配` + loading 行（新请求 id 5，从头开始） |
| [30-zero-retry-done.png](30-zero-retry-done.png) | 0 命中重试完成：`没有找到匹配的内容。` |
| [31-locate-false-rows.png](31-locate-false-rows.png) | `--max-preview=300`：oversized.txt 两行（行 1/3）+ small.txt 行 1；超限行 href 为普通文件页（无 #L）；无选中 |
| [32-locate-false-lightweight-top.png](32-locate-false-lightweight-top.png) | 点击超限行打开 `/oversized.txt`（无 hash）：轻量源码页顶部、`data-source-lite=1`、轻量提示、无范围高亮/无 `#L` 锚点、scrollTop 0 |
| [33-locate-true-small-highlight.png](33-locate-true-small-highlight.png) | 点击未超限行打开 `/small.txt#L1C1-9`：21px 命中盒（宽 70px）+ 21px 整行蓝带对齐 `#L1` |
| [34-mobile-streaming.png](34-mobile-streaming.png) | 移动端 390×844：`已找到 2 条匹配`；行高 48px；片段+文件名/行号；无选中；底部 loading 行；无横向溢出（所有 scrollWidth=390）；无停止按钮 |
| [35-fixed-columns-desktop.png](35-fixed-columns-desktop.png) | **固定三列（桌面 1440）**：`coltoken` 4 行（短名文件行 1/250/1000 + 长名文件行 1）；三轨 `1fr / 220px / 56px`、列间隙 16px；长名截断为 `very-long-file-name-that-should-trunc…`、行号 1/250/1000 右对齐完整；无默认选中 |
| [36-fixed-columns-desktop-selected.png](36-fixed-columns-desktop-selected.png) | ArrowDown 选中 gs-opt-1（蓝色选中行）：文件/行号/片段 rect 与三轨列宽完全不变（选中不改列宽几何） |
| [37-fixed-columns-mobile.png](37-fixed-columns-mobile.png) | **固定三列（移动 390）**：三轨 `1fr / 104px / 40px`、间隙 8px、行高 48px；长名截断（`very-long-file-name…`）、行号 1/250/1000 完整；无横向溢出；无默认选中 |
| [38-restored-enter-researches.png](38-restored-enter-researches.png) | 恢复记录（背景 `/a-02.txt`、历史选中 gs-opt-3）按 Enter：**不打开历史选中行**，从 0 重新搜索（新请求 id 2 暂停 0 命中）→ `已找到 0 条匹配` + loading、选中清空、不导航、浮层保持打开 |
| [39-enter-debounce-search.png](39-enter-debounce-search.png) | **防抖期间 Enter=立即搜索**：输入 `needle` 后立刻 Enter（输入→Enter 1.0ms、Enter→请求 1.4ms，300ms 防抖尚未到）→ 仅 1 个请求、`已找到 0 条匹配` + loading、无导航、无选中；放行后 `找到 60 条匹配` |
| [40-enter-no-selection-research.png](40-enter-no-selection-research.png) | **无选中 Enter 重搜**：完成 60 条后（无选中）按 Enter → 新请求 id 2 暂停 0 命中、0 行、`已找到 0 条匹配` + loading、不导航、选中仍空；放行后回到 `找到 60 条匹配` |
| [41-enter-opens-selected-row.png](41-enter-opens-selected-row.png) | **ArrowDown+Enter 打开选中行**：无选中 → ArrowDown 两次选中 gs-opt-2（`a-01.txt 第 2 行`）→ Enter 打开 `/a-01.txt#L2C1-6`、浮层关闭、abort 流（已交付 5 命中）、落到 21px 范围高亮（mark 47px 宽/21px 高、蓝带 21px 对齐 `#L2`） |

## 检查项（53/53）

1. build: release binary is newer than the line-search sources and serves the flat/windowed frontend + NDJSON endpoint
2. API content needle: 60 line hits in walk+line order, full text, #L<n>C1-6 hrefs, locate=true, no file-group fields
3. API name result: 304 ranked rows (folders first by tier/depth/path), unchanged name item shape, no line hits
4. API limits (per-file lines): bulkmark streams all 3000 matching lines of one file (old 200-line cap removed)
5. API limits (per-file lines): manytoken streams 260 lines (201..260 present; old 200-line cap removed)
6. API limits (big file + long line): >2MiB file is scanned, match after 2 MiB keeps the full 708-char line and #L28002C301-308, locate=true
7. API limits (query length): a 130-char query is accepted and matches long-query.txt line 1 with #L1C8-137 (old 100-char limit removed)
8. API --max-preview=300: oversized.txt rows get locate=false and plain file href (no #L), small.txt keeps #L1C1-9 locate=true
9. API --max-preview=0: no limit — oversized.txt rows keep locate=true and #L hrefs
10. content flat stream: 已找到 3 条匹配, one row per matched line with left snippet (mark) + right file name/line number, 44px rows with 1px separator, no groups/expand/stop/whole-block loading, and no default selection
11. content stream: fixed bottom loading row (spinner + 正在搜索…) sits after .gs-body and before .gs-foot while counts rise; no retry/stop button visible
12. content stream grows 已找到 3 → 已找到 6 条匹配; rows append in walk/line order at scrollTop 0 and no hit auto-selects (selectedId/aria-activedescendant stay empty)
13. append (40 → 50 hits): scrollTop stays 260, rendered rows/ids/positions and selection are untouched, list height + summary grow, loading row does not move
14. append: scrolling down reveals the new rows at the end (gs-opt-50 = a-25.txt line 2); window is viewport ±6 only and no row is selected by default
15. natural end: 找到 60 条匹配, loading row hides, no pagination/expand copy or old nodes, list height = 60 × 44, scroll position did not jump on completion
16. windowed large result (streaming 1200/3000, no default selection): only viewport ±6 rows exist in DOM — rows 0..17, 18 options, small DOM, list height = 1200 × 44, selectedId/active empty
17. windowing follows scroll: at scrollTop 26400 only rows 594..617 render (24 rows, no selected row); gs-opt-601 is bulk-lines.txt line 601
18. append while scrolled (1200 → 2200 hits): scrollTop 26400 and rendered rows stay identical, list height 96800 and summary 已找到 2200 条匹配 grow, loading row stays fixed
19. windowed large result done (3000 matches, no selection): 找到 3000 条匹配, loading hides (body grows by one row), mid-scroll window stays 594..618 (25 rows), list height 132000, DOM remains bounded
20. windowing at the bottom (no selection): only rows 2981..2999 render; gs-opt-3000 is bulk-lines.txt line 3000 and nothing is selected
21. keyboard in a windowed list: ArrowUp from no selection selects the last row (gs-opt-3000), scrolls it into view and keeps the selected row rendered and active
22. selected-row persistence: after an explicit ArrowUp selection, scrolling back to 26400 keeps gs-opt-3000 rendered/aria-selected/active outside the viewport while the window stays viewport ±6 + selected (594..618 + 2999 = 26 rows)
23. big file UI: >2MiB file yields 2 rows; the line after 2 MiB shows a display window with … and the hit mark, while href/aria/title locate the full source line
24. long query UI: 130-char query accepted with no input maxlength; single row shows the complete 144-char line, a 130-char mark and href #L1C8-137
25. name stream: windowed folder/file rows (no .gs-group/.gs-section wrappers, no default selection) — 已找到 20 个结果, folder row first with folder icon + trailing slash, file rows with draft icon + highlighted path, no right meta, loading row visible
26. name done windowed (304 results, no selection): 找到 304 个结果, list height 304 × 44, DOM stays ≤19/25/19 rows at top/mid/bottom, folder/file visuals unchanged, tail order result-archive → log → result/summary.txt
27. name restore (completed): reopened record rebuilds from data as a window (26 rows at scrollTop 6600), keeps 找到 304 个结果, scrollTop, selected row and focus with no new _search request
28. name restore (interrupted): 已找到 30 个结果 without loading row; scrollTop 500, selected gs-opt-3 (rendered even outside the window), aria-activedescendant and focus restored; no new request
29. name scope parent locate: clicking the folder row closes the overlay and locates/highlights result/ in the parent directory (unchanged)
30. partial failure (stream cut after 4 hits, no done): 4 rows kept as 已找到 4 条匹配 with bottom error icon + 搜索失败，请重试。 + 重试 (visible), no whole-block failure
31. retry: rows/list clear, count returns to 已找到 0 条匹配, loading row returns and a new same-query/same-scope request starts from zero
32. retry completes: 找到 60 条匹配, windowed rows render from the same data order (row 60 = a-30.txt line 2), loading hides, new request done
33. zero-hit stream: 已找到 0 条匹配 + loading row; no no-results copy, no rows, no whole-block state
34. zero-hit completion: content shows 没有找到匹配的内容。 and name shows 没有找到匹配的文件或目录。 with foot hidden and no summary/loading row
35. zero-hit failure: whole-block 搜索失败，请重试。/重试; retry restarts from 已找到 0 条匹配 + loading row and completes to the content no-results copy
36. click interrupt: real click on selected row gs-opt-3 (a-02.txt line 1) closes the overlay, navigates to /a-02.txt#L1C1-6, aborts the fetch signal, cancels the reader and delivers no further hits
37. jump target: source page shows the 21px match box and 21px row band for #L1C1-6, aligned with the #L1 line anchor; page text contains the clicked line
38. server health after abort: a subsequent unprobed stream still completes with 60 hits + done
39. restore after jump (content): reopened interrupted record has 5 rows, 已找到 5 条匹配, no loading row, selected gs-opt-3 and aria-activedescendant, same scrollTop and focus; no new _search request
40. restore + Enter: Enter on a restored record (highlighted row from history) starts a fresh search from 0 instead of opening the row — no navigation, selection cleared, 已找到 0 条匹配 + loading row
41. restore (interrupted content, scroll + off-screen selection): no default selection before ArrowUp (window = viewport ±6); after 5×ArrowUp from none, 已找到 35 条匹配 with no loading row, scrollTop 300, selected gs-opt-31 (a-16.txt line 1) rendered outside the window and active, window = viewport ±6 + selected; no new request
42. restore (completed content): no default selection at done; ArrowDown selects gs-opt-1, scroll to 500 keeps it rendered outside the window (viewport ±6 + selected = 26 rows); reopened record shows 找到 60 条匹配, keeps scrollTop/selection/focus, no loading and no new _search request
43. --max-preview=300 rows: oversized.txt rows carry locate:false aria/title copy (仅打开文件 / 文件过大，仅打开文件) and a plain file href without #L; small.txt row keeps #L1C1-9 with 第 1 行 copy
44. over --max-preview click: opens /oversized.txt with no hash, lightweight source page (data-source-lite=1 + notice) at the top, no range highlight and no #L anchors
45. under --max-preview row click: opens /small.txt#L1C1-9 with the 21px match box and 21px row band aligned to #L1
46. Enter during the 300ms debounce: Enter starts the search immediately (<150ms after keydown, while the debounce is still pending) with one request only, no navigation and no selection; results then complete to 找到 60 条匹配
47. Enter with no explicit selection (completed results): re-runs the same query/scope from zero as a new request (0 rows, 已找到 0 条匹配 + loading → 找到 60 条匹配), never navigates and leaves the selection empty
48. Enter with ArrowDown selection: ArrowDown from no selection selects gs-opt-1 then gs-opt-2 (a-01.txt line 2); Enter opens it at /a-01.txt#L2C1-6, closes the overlay, aborts the stream (5 hits delivered) and lands on the 21px range highlight
49. fixed columns (desktop 1440): 3 tracks 1fr / 220px / 56px with 16px gaps, .gs-meta display:contents, snippet in plain 13/20 ellipsis, file name right-aligned ellipsis, line number right-aligned tabular; same column edges for short/long names and lines 1/250/1000 (long name truncated, title = full path)
50. fixed columns: selecting gs-opt-1 (ArrowDown, selected secondary-container) changes no column geometry — file/line/snippet rects and grid tracks stay identical on desktop
51. fixed columns (mobile 390): 3 tracks 1fr / 104px / 40px with 8px gaps, 48px rows, no horizontal overflow; long name truncated with full-path title, lines 1/250/1000 fit the 40px column, column geometry unchanged after ArrowDown selection
52. mobile 390: content flat rows are 48px tall with snippet + file/line meta, bottom loading row visible, no horizontal overflow, no stop button
53. screenshots: 41 PNGs — desktop 1440×900, mobile 390×844

## 用户反馈修复（本轮）：无默认选中 / Enter=搜索 / 固定三列

- **命中不再自动选中**：服务端 hit 到达、追加、完成、失败、重试、恢复（无历史选中）后都不默认选中；`session.selected=-1`、`aria-activedescendant` 移除、所有行 `aria-selected=false`；窗口严格为视口 ±6（不再额外保留首行）。证据：检查 10/12/14/16/17/19/20/25/26/30/32/33/47；截图 01/02/04/05/06/07/08/12/13/14/34/35/37。
- **Enter = 搜索**：只有用户显式按过 ↑/↓（`explicitSelection=true` 且 `selected>=0`）后，Enter 才打开选中行；否则 Enter 立即发起同查询/同范围的搜索——包括 **300ms 防抖期间**（输入后 1.0ms 按 Enter、1.4ms 后新请求启动、仅 1 个请求、无导航）、**完成/无选中时**（重搜从 0 开始：`已找到 0 条匹配`+loading → `找到 60 条匹配`，不跳页）、**恢复记录**（历史选中行只显示、`aria-activedescendant` 指向它，但 Enter 仍重搜、不打开）。证据：检查 40/46/47/48；截图 38/39/40/41。
- **↑/↓ 才显式选中**：从无选中 ArrowDown → 第 1 行（gs-opt-1），ArrowUp → 末行（gs-opt-3000 并滚入视口）；选中行始终渲染在 DOM（`aria-activedescendant` 指向它、`aria-selected=true`）；滚回 26400 时窗口 = 594..618 + 2999 共 26 行。选中 gs-opt-2 后 Enter 打开 `/a-01.txt#L2C1-6`。证据：检查 21/22/36/48；截图 09/21/41。
- **固定三列**：内容行 grid 为 `1fr / 文件列 / 行号列`，列间隙固定；`.gs-meta { display: contents }` 使文件名与行号直接进入 grid 列。桌面 `220px / 56px / 16px`（padding 左 18 右 16），移动（≤600px）`104px / 40px / 8px`（padding 左 12 右 10）；行高仍 44/48；片段仍应用正文字体（Roboto 栈）13px/20px、单行省略；**文件名右对齐省略**（长名截断，`title` 保留完整相对路径）、**行号右对齐 `tabular-nums`**（1/250/1000 均完整显示）；短名与长名、不同行号跨行的三列左右边完全一致；ArrowDown 选中后文件/行号/片段 rect 与 grid 轨完全不变。证据：检查 49/50/51；截图 35/36/37。
- **文案无变化**：本轮未新增/改写/删除任何界面文案；内容范围键盘提示仍为「↑↓ 选择 · Enter 打开 · Esc 关闭」，名称范围仍为「↑↓ 选择 · Enter 定位 · Esc 关闭」；摘要、aria-label、`title`、超限文案、loading/失败/无结果/重试文案均不变。详见 [../copy-checklist.md](../copy-checklist.md) 的“用户反馈修复批次：无文案变化”小节。

## 关键实测数据

| 项 | 实测（`stream-check.json` `data`） |
|---|---|
| 内容 flat 布局 | 行高 44px、每行 1px 底分隔线、`top=index×44`；`a-01.txt 1`（`/a-01.txt#L1C1-6`）、`a-01.txt 2`、`a-02.txt 1`…；`aria-label=打开 a-01.txt 第 1 行`、`title=a-01.txt`；**无默认选中**：`selectedId=null`、`aria-activedescendant` 空、所有行 `aria-selected=false`；无 `.gs-group/.gs-section/.gs-line/[data-gs-expand]/[data-gs-cap]`；无展开/收起/仅显示前/已显示/正在加载更多文案；输入框 `maxlength` 属性为 null |
| 流式计数与底部行 | `已找到 3 条匹配`（3 行）→ `已找到 6 条匹配`（6 行）→ 50 条 → `找到 60 条匹配`；loading 行含 spinner+「正在搜索…」、位于 `.gs-body` 之后 `.gs-foot` 之前（DOM 顺序与 rect 均验证）；3 条时 body 272–404 / more 404–440（36px）/ foot 440–479；40 条及以上时 more 固定 784–820；`aria-busy=true` 仅在 `.gs-body` |
| 追加不顶（40 → 50 命中） | 真实滚轮后 `scrollTop` 0→260；追加后仍 260；渲染 24 行（0..23）id/位置/未选中状态完全一致；`listHeight` 1760→2200；loading rect 784–820 不变；摘要 40→50；不自动滚底；滚到底（1688）窗口 32..49 共 18 行，末行 gs-opt-50 = `a-25.txt 第 2 行`，无选中 |
| 自然结束（60） | `找到 60 条匹配`、loading 行隐藏、无分页/展开旧节点/停止按钮；完成瞬间 `scrollTop` 1688→1688 不变；listHeight 2640；滚到顶窗口 0..18（19 行）、`.gs-body` 115 / `.gs-results` 121 节点；完成时底部窗口 32..56（25 行）；滚到底窗口 32..49（18 行）；末行 gs-opt-60 = `a-30.txt 第 2 行` |
| 窗口化大结果（3000 行，无默认选中） | 流式 1200：窗口 0..17（18 行）、`.gs-body` 109 / `.gs-results` 116 节点、listHeight 52800、堆 2.42MB；滚到 26400：窗口 594..617（**24 行**，无选中）、body 145 / results 152 节点、堆 2.07MB；追加到 2200（已找到 2200 条匹配）：scrollTop 仍 26400、窗口/行/位置不变、listHeight 96800、堆 3.14MB；完成 3000（找到 3000 条匹配）：loading 行隐藏使 body 高 +1 行，窗口 594..618（**25 行**，前 24 行保持）、listHeight 132000、body 151 / results 157 节点、堆 2.72MB；滚到底 scrollTop 131452：窗口 2981..2999（**19 行**）、body 115 / results 121、末行 gs-opt-3000 = `bulk-lines.txt 第 3000 行`、堆 2.88MB；ArrowUp 从无选中：选中 gs-opt-3000、滚动到底、窗口 2981..2999（19 行）；再滚回 26400：窗口 594..618 + 2999 共 **26 行**（保持渲染/aria-selected/active，body 157 / results 163）、堆 3.13MB；堆全程 1.35 → 2.42 → 2.07 → 3.14 → 2.72 → 2.88 → 3.13 MB；UI 探针时间：started 827ms、首命中 834ms（7ms）、done 1869ms（受控交付 1042ms）；事件 hit 3000 / done 1 |
| 去限制：行数/大小/行文本/查询 | bulkmark：3000 命中（首条 4.2ms / 总 41.39ms / done tookMs 38 / scannedFiles 338）；manytoken：260 命中，201..260 均在，末条 `/many-lines.txt#L260C1-9`；big-above-2m.txt：2,240,740 字节，2 命中（行 1 + 行 28002），行 28002 完整 708 字符、`/large/big-above-2m.txt#L28002C301-308`、locate:true；首条 7ms / 总 39.01ms；UI 第 28002 行显示窗口 282 字符（首尾 `…`、mark `bigtoken`）；130 字符查询：1 命中 `long-query.txt` 行 1，144 字符完整行、mark 长 130、`#L1C8-137`；输入框无 maxlength |
| 名称范围窗口化 | 304 结果（head：`dir:result`、`file:result-001.txt`…；tail：`dir:result-archive`、`file:result-archive/log.txt`、`file:result/summary.txt`），API 首条 4.11ms / 总 6.82ms；流式 20 条：窗口 0..17（18 行，无选中）、listHeight 880、行高 44、无右侧列、无 border-bottom、图标 folder/draft、路径 mark `result`、aria/data-gs-path 正确；完成 304：顶部 19 行（window 0..18）、滚到 6600 → 窗口 144..168（25 行，无选中）、滚到底 → 窗口 285..303（19 行，无选中）；listHeight 13376；`.gs-body` 77 / 101 / 77 节点、`.gs-results` 83 / 107 / 83；行 151 = `result-150.txt`；末行 gs-opt-304 = `result/summary.txt`、gs-opt-302 = 目录 `result-archive/`；点击目录行定位父目录 `.dir-row.is-return` = result（`mirador:dir-return` 已被目标页消费清空） |
| 记录恢复（数据快照） | 内容点击中断（5 条、选中 gs-opt-3、scrollTop 0）：重开 5 行、`已找到 5 条匹配`、历史选中/active gs-opt-3、scrollTop 0、无 loading、`allSearchCalls` 1→1；内容中断（35 条）：先断言无默认选中（窗口 0..17）、5×ArrowUp 选中 gs-opt-31、滚 300，关闭前窗口 0..24+30（26 行），恢复后 loading 行隐藏 → 0..25+30（**27 行**），gs-opt-31 仍在 DOM 且 aria-selected/active，scrollTop 300，无 loading，无新请求；内容完成（60 条）：完成时无选中（窗口 0..18），ArrowDown 选 gs-opt-1 后滚 500 → 窗口 5..29+0（26 行），恢复 `找到 60 条匹配`、窗口 5..29+0（26 行）、选中 gs-opt-1、无新请求；名称完成（304 条、6600）：恢复 26 行 144..168+选中 gs-opt-1，scrollTop 6600；名称中断（30 条、500、选中 gs-opt-3）：恢复 26 行（5..29+2）且选中 gs-opt-3 在窗外仍渲染/active、无 loading、无新请求 |
| 点击中断 + 源码高亮 | 无选中起步 → ArrowDown×3 选中 gs-opt-3（a-02.txt 行 1）→ 真实点击 → 浮层关闭、`/a-02.txt#L1C1-6`；`aborted=true`、`abortAt=1207ms`（start 814ms）、`deliveredHits=deliveredAtAbort=5`、`readerCancelled=true`、`cut=false`、`done=false`、450ms + 250ms 后仍 5、`allSearchCalls=1`；源码页 `.source-target-match` 1 个（21px 高、47px 宽、可见）、`.source-target-line` 1 个（21px），与 `#L1` 行高 21px 锚点 top 对齐（±1px）；页面文本含 `needle first line of a-02.txt`；abort 后未探针流：200、60 hits、done scannedFiles 338、wall 32.95ms、首条 1.28ms |
| 恢复 + Enter / 防抖 Enter / 无选中 Enter / ArrowDown+Enter | 恢复记录（5 行、历史选中 gs-opt-3、背景 /a-02.txt）Enter：新请求 id 2 暂停 0 命中、0 行、`已找到 0 条匹配` + loading、选中清空、不导航（pathname 仍 /a-02.txt）、浮层保持打开、旧请求 aborted；防抖：typedAt 501.6ms → enterAt 502.6ms（+1.0ms）→ startedAt 504ms（+1.4ms），300ms 防抖仍 pending（1ms 时 Enter），仅 1 请求，0 匹配 + loading，无导航，放行后 60 匹配、无选中；无选中重搜：完成 60 后 Enter → 请求 id 2（needle/content）暂停 0、0 行、`已找到 0 条匹配` + loading、无导航、选中空，放行后 60 匹配；ArrowDown×2 从无选中选 gs-opt-2（`a-01.txt 第 2 行`），Enter → `/a-01.txt#L2C1-6`、浮层关闭、abort（deliveredAtAbort 5、readerCancelled、done=false）、mark 21px 高/47px 宽、蓝带 21px 对齐 `#L2`、页面含 `needle second line of a-01.txt`、Enter 前无选中 |
| 固定三列（桌面 1440） | `coltoken` 4 行 → `找到 4 条匹配`；CSS 变量 `--gs-flat-row-h:44px`、`--gs-flat-file-col:220px`、`--gs-flat-line-col:56px`、`--gs-flat-col-gap:16px`；实际 `grid-template-columns: 376px 220px 56px`、`column-gap:16px`；4 行 file 宽均 220、line 宽均 56、snippet 宽均 376、spread 全 0；片段→文件与文件→行号间隙均 16；padding 左 18 / 右 16；`.gs-meta` `display:contents`；片段文字样式 `Roboto,…`（与 body 字体相同、非等宽）、13px/20px、ellipsis/nowrap/hidden；文件名 `text-align:right`+ellipsis+nowrap；行号 `text-align:right`+`tabular-nums`；短名 `a-short-name.txt` 不截断（scrollWidth=clientWidth=220）、长名 scrollWidth 435/clientWidth 220 截断且 `title` 为完整相对路径；行号 1/250/1000 全部 fit（56/56）；labels/hrefs 严格匹配（`/a-short-name.txt#L1C1-8|#L250C1-8|#L1000C1-8`、长名 `#L1C1-8`）；行高 44；无选中；ArrowDown 选中 gs-opt-1 后 file/line/snippet rect 与 grid 轨逐字节相同（geometrySame=true） |
| 固定三列（移动 390） | `grid-template-columns: 208px 104px 40px`、`column-gap:8px`；--gs-flat-file-col 104 / line 40 / gap 8；file 宽均 104、line 宽均 40、snippet 宽均 208、spread 全 0；间隙均 8；padding 左 12 / 右 10；行高 48；长名 scrollWidth 398/clientWidth 104 截断、`title` 完整；行号 1/250/1000 全部 fit（40/40）；无横向溢出；无选中；ArrowDown 选中 gs-opt-1 后几何不变（geometrySame=true） |
| 部分失败 + 重试 | 4 命中后截断（读 5 行、cut=true、done=false、deliveredHits=4）：4 行保留（无选中）、`已找到 4 条匹配`、底部可见 error 图标 +「搜索失败，请重试。」+「重试」，无整块失败；重试新请求 id 2（同 needle/content）暂停在 0 命中：`已找到 0 条匹配`、0 行、`listHeight=0px`、loading 行回归；放行后 `找到 60 条匹配`、窗口 0..18（19 行，无选中）、listHeight 2640、新请求 done |
| 0 命中 | 流式中 `已找到 0 条匹配` + loading 行、无无结果文案/无行；完成 `没有找到匹配的内容。`；名称完成 `没有找到匹配的文件或目录。`；0 命中截断（缺 done）→ 整块失败 `搜索失败，请重试。`+「重试」；重试新请求 id 5 暂停 0 命中 → `已找到 0 条匹配`+loading → 完成 `没有找到匹配的内容。` |
| 超 --max-preview（300B） | API 3 命中：oversized.txt 行 1/3 `locate:false`、`href=/oversized.txt`（无 #L/?raw）；small.txt 行 1 `locate:true`、`/small.txt#L1C1-9`；UI：超限行 `aria-label=打开 oversized.txt（仅打开文件）`、`title=oversized.txt（文件过大，仅打开文件）`；点击超限行 → `/oversized.txt` 无 hash、`data-source-lite=1`、轻量提示「文件超过预览上限（<1 KB），已改用轻量源码模式：关闭语法高亮、缩略图、页内搜索和行锚点。」、无 `.source-target-match/.source-target-line`、`.gutter a` 0、`cardScrollTop=0`、overlay 关闭；点击 small.txt 行 → `/small.txt#L1C1-9`，21px 命中盒（宽 70px）+ 21px 蓝带对齐 `#L1`；`--max-preview=0` 时 3 行全部 `locate:true`（`/oversized.txt#L1C1-9`、`#L3C1-9`） |
| 移动端 390×844 | `已找到 2 条匹配`、行高 48px（`top 0px/48px`、listHeight 96）、片段 + 文件名/行号、无选中、底部 loading 行（`moreRect` 808–844，body 198–808）、`doc/body/list scrollWidth` 均 390、dialog 0–390×844、`.gs-foot` display none、无停止按钮 |
| 构建 | `target/release/mirador` mtime 02:15:51 ≥ 最新源码 `web/src/styles/search.css` 02:14:28、`web/src/global-search/index.ts` 02:14:25、`web/src/global-search/view.ts` 01:50:23；`/_assets/app.js` 解码 `\uXXXX` 后含 `条匹配`、`gs-flat-row`、`gs-name-row`、`文件过大，仅打开文件`，不含 `展开全部`/`仅显示前`/`已显示`/`正在加载更多`；HEAD `_search` 200、`application/x-ndjson`、`content-length: 0`；`/_search` GET `no-store`；API 内容 60 命中 scannedFiles=338、名称 304（scannedFiles=338） |

## 全量验收与压测（lead 放入）

以下为 lead 在本轮（02:15:51 二进制、74 项源码契约）集成通过后重跑并覆盖的 `run-all-summary.txt` 与 `perf-search.log` 摘要（真实命令输出；本证据脚本不运行全量验收）：

- **全量**：`MIRADOR_FEATURE_JOBS=3 bash tests/run-all.sh` → `ALL LOCAL CHECKS PASSED`，total time **276s**（2027-01-01 02:28 左右启动、02:33 左右完成）；release 构建未改变源码/二进制，mtime 仍 **02:15:51**。
- **Rust 测试**：`cargo test --locked` **670 passed / 0 failed / 1 ignored**；unit_browse 98/0、unit_security 32/0。
- **门禁**：feature map 13 categories / 22 subcategories / 96 features / **1702** branch rows / 96 integration scenarios；source contracts OK（**74 checks**）；doc links 全量运行时刻 **3201**、最终 **3201**（报告/CHANGELOG/AGENTS/证据索引落地后复跑 check-doc-links）；css baseline 18 stylesheets、Chromium 111+；js baseline OK；code standards（生产 204 文件 / 测试 305 文件 / 生产函数 2527，超限 0）；baseline-probe PASS（profile 111）；performance budgets passed。
- **功能集成**：96 features / **10,887** assertions passed / 0 failed / 0 zero assertions；Elapsed **219.0s**。
- **源码性能（run-all 内）**：100 KB text 161ms / 1 MB text 135ms / 10 MB text 199ms / 1 MB Rust 131ms（均低于预算）；产物冒烟 PASS=7 FAIL=0。
- **定向**：`node tests/run-feature.mjs BRW-10 BRW-11 BRW-12 --jobs 1` → BRW-10 **248/0**、BRW-11 **56/0**、BRW-12 **49/0**（353 assertions，160.6s）；`node tests/perf-search.mjs`（MIRADOR_PERF_NO_BUILD=1）→ 通过；`final/build.mjs` → **53/53 checks passed; 41 screenshots（桌面 39 + 移动 2）**。
- **perf-search.log 关键实测**：小根内容 268 hits / scanned 1006 / 首条 **3ms** / 总 **50ms**（tookMs 44）；5,200 行流 5200 hits / scanned 5200 / 首条 **6ms** / 总 **170ms**（tookMs 168）、progressMs [33,44,64,78,91,102,124,138,149,163]；5,200 名称 首条 5ms / 总 32ms；客户端 abort 5 命中后 **3ms** 断开（无 done），随后未探针流 268 命中完整；RSS 18.5→**191.4MB**（≤2048MB）、nodeRss 100MB；空查询 400 `empty_query`、`scope=all` 400 `invalid_scope`、>100 字符查询 200 正常流；>2MiB / 晚于 2MiB / 260 行 / 长行均通过。

## 原型 → 最终实现差异

- **原型**（[../prototype/README.md](../prototype/README.md)）：真实 release 服务 + Chrome，但把**真实文件组流拆平成行**，并将原型 DOM/样式/虚拟列表 JS **注入**真实搜索浮层；仅演示内容行布局、窗口化、追加不顶、注入恢复、注入失败行与移动端；未改生产代码；不覆盖名称窗口化、数据快照恢复、去限制、超限打开模式。原型是**确认前**方向：**默认选中首行**、行高 40px、未固定列宽。
- **最终实现**（本目录）：服务端内容范围直接发**行级 hit**（`kind:line,path,line,text 完整,href,locate`，无文件组/`lines`/`lineCount`/`pathMatch`）；名称范围 item 不变；前端内容与名称**都**用固定行高窗口化（44/48、视口 ±6 + 显式选中行、`listHeight=total×44`、绝对定位行、`overflow-anchor:none`）；两范围都改为**数据快照**（rows/items + total + selected + scrollTop + phase）恢复，不再 innerHTML；摘要/窗口用 rAF 合并；去限制（>2MiB、>200 行、>100 字符查询、>240 片段）；超 `--max-preview` 行 `locate:false` + 普通文件页 href + 新 aria/title 文案 + 轻量页顶部打开；行级失败/0 命中/重试/记录恢复/点行中断/源码范围高亮/移动端全部真实交互验证。
- **用户反馈修复后的最终语义**：命中**不再默认选中**（窗口 = 视口 ±6）；**Enter=搜索**（仅显式 ↑/↓ 选中后 Enter 打开）；↑/↓ 才显式选中（ArrowUp 从无选中直接到末行）；恢复记录的历史选中行仅显示、Enter 仍搜索；内容行**固定三列**（桌面 220/56/16、移动 104/40/8；文件名右对齐省略、行号右对齐 tabular；选中不改列宽；行高 44/48 不变）；**文案无变化**、键盘提示保留。
- 原型截图（9 张）保留为确认前方向图；最终 41 张截图与 53 项检查为本实现证据。

## 实现缺陷、断言修正与行为说明

- **本轮（用户反馈修复）**：更新后的 53 项检查首跑即 **53/53**，**未发现真实缺陷**，也无断言失败。无默认选中、Enter=搜索、恢复记录 Enter 重搜、固定三列几何等均由真实交互与 rect 断言严格验证。
- **上一轮历史（供追溯）**：首轮 dry-run 35/45 的 10 个失败全部是证据脚本断言问题，已修正并复跑 45/45：
  1. `hasOldExpandCopy` 误把 TOC 的「收起本页目录」当作旧搜索文案；改为只查「展开全部/仅显示前」+ 旧分页文案（解码 `app.js` 后均 0 命中）。
  2. `bigtoken` 为 8 字符（非 9）：正确范围 `C1-8` / `C301-308`；长行扩为 708 字符以同时出现左右 `…`。
  3. 背景目录页约 5,600 节点：DOM 阈值改为 `.gs-body *` / `.gs-results *` 有界（109–163 / 116–163）且全页 <9000；窗口/行高/listHeight/±6 等真实约束未放宽。
  4. 记录恢复/完成时 loading 行隐藏使 `.gs-body` 变高：窗口 end 可能 +1 行（如内容 35 条恢复 26→27 行、3000 条完成 24→25 行），贴近底部保存的 `scrollTop` 会被浏览器夹到新的最大值（368→311、12828→12807 属正常）；证据选择非贴底位置（6600 / 500 / 300）并断言窗口严格等于公式 + 选中行常驻，不要求 `scrollTop` 超过新最大值。
  5. 名称父目录 `mirador:dir-return` 被目标目录页消费后为 null 属正常；断言 `.dir-row.is-return` 为 `result` 且在视口内、overlay 关闭。
- **本轮行为说明**：
  - 无默认选中时窗口不再含“选中首行”，故同一滚动位置比旧版少 1 行（如 3000 条：中点 24、完成 25、底部 19；名称 304：顶部 19、中点 25、底部 19）；要验证“选中行常驻”必须先 ArrowDown/ArrowUp。
  - 恢复记录保留历史选中行（仍渲染、`aria-selected=true`、`aria-activedescendant` 指向它、蓝色高亮），但 `explicitSelection=false`：它只是“上次看到哪”的显示状态，Enter 视为搜索而非打开；只有重新 ↑/↓ 才让 Enter 打开。
  - ArrowUp 从“无选中”直接选末行（index total-1），不再有“从行 0 回绕”的前提；ArrowDown 从无选中选第 1 行。
  - 新请求（Enter、重试、输入变化）会清空选中（恢复记录按 Enter 重搜后历史选中被清空）；追加/完成场景断言无选中状态在追加前后保持不变（本证据未单独覆盖“已有显式选中时追加”的组合）。
- **证据脚本修正（非生产缺陷）**：源码高亮断言读取页面文本（`#L1` 是行号锚点，命中盒为空文本 21px 覆盖层）；等待改为轮询摘要/行/DOM + double-rAF；大窗口滚动用 `scrollTop` 赋值触发真实 scroll 事件（追加不顶用真实滚轮）；防抖 Enter 用页面内 `performance.now()` 时间戳比探针请求启动时间，避免 CDP 往返误差。

## 已知边界与未覆盖项

- 本证据脚本未运行全量 `tests/run-all.sh`；全量摘要与压测日志由 lead 放入 `run-all-summary.txt` 与 `perf-search.log`（本轮 02:15:51 二进制重跑后覆盖，数字见上文“全量验收与压测（lead 放入）”）。
- 本目录的性能/DOM/堆数据是 **338 文件**根、3000 行单文件、2.24MB 大文件与 304 名称结果的实测，不是仓库根级压测；仓库根级/5,200 文件流式、中断、RSS 数据见 `perf-search.log`（lead 放入）与报告。`Runtime.getHeapUsage` 是渲染进程 V8 堆，含背景目录页与结果渲染，不等于单结果集内存。
- 未直接测量“中断后服务端停止扫描的延迟/CPU”；仅记录客户端 abort、reader 取消、无后续命中渲染，以及 abort 后未探针流完整成功（服务端健康）。服务端断开即停扫描由 `is_closed()` 机制与单测/压测覆盖。
- 无并行扫描（当前为逐文件顺序流式，同一文件命中行连续）；未覆盖 IME、深色/多色板、屏幕阅读器树；轻量源码页按设计不支持 `#L` 定位（超限行只打开文件顶部/普通打开）。
- 固定三列仅在桌面 1440 与移动 390 两个视口断言；中间宽度（601–1439px）沿用桌面列宽与 44px 行高，未逐档截图；列宽适配由 CSS 媒体查询（≤600px）定义。长文件名在 220px/104px 列内省略，完整路径始终在 `title` 与无障碍标签。
- Enter 防抖语义仅在 Content 范围验证；名称范围 Enter=搜索由同一输入处理逻辑覆盖（未单独加检查）；IME 组合输入中的 Enter 未覆盖。
- 应用内部跳转是客户端路由（同一 JS 上下文），探针状态跨页面保留；探针 `sessionStorage` 镜像在读取后清除，应用本身不使用该键。整页刷新不保留搜索记录（规范约定）。
- 本证据脚本可重复运行；每轮生成新的检查结果与 41 张截图（覆盖同名文件），使用随机端口与临时根，不写仓库其它位置。
