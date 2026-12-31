# 最终实现证据：显式提交（Enter / 搜索按钮）+ 无键盘选行 + 长文件名路径窗口 + 行级流式/窗口化/去限制/超限打开模式（2027-01-01 复核 2）

真实 `target/release/mirador`（2027-01-01 **03:24:42** 重建；同源重跑，按钮 class 由 `gs-search-submit` 改名 `gs-submit`，行为不变；含用户复核 2：搜索只在**显式 Enter 或点击搜索按钮**时发起；输入/清空/切标签零请求、不中止流、不清旧结果、不改记录；下一次显式搜索才 abort 旧流并替换；**移除全部 ↑↓ 选中 / Enter 打开 / aria-activedescendant / 选中 CSS**；键盘提示改「Enter 搜索 · Esc 关闭」、空态改「输入关键词，按 Enter 或点击搜索图标，…」；名称行长路径窗口 12/160、长查询 >160 首命中完整保留；名称行 `title` 完整路径；内容行固定三列 220/56/16 与 104/40/8 保留；行级 NDJSON、两范围窗口化、数据快照恢复、去搜索限制、`locate:false` 超限打开模式、超限文案均保留） + 真实 Chrome（`tests/support/harness.mjs`）；所有根均为 [build.mjs](build.mjs) 运行期生成的真实临时目录；**无 DOM 注入、无伪造事件**。探针见 [flow-probe.js](flow-probe.js)，原始检查数据见 [stream-check.json](stream-check.json)。

**结果：`60/60 checks passed; 49 screenshots`**（退出码 0；`generatedAt` 2027-01-01 03:25:35 +08，二进制 mtime 03:24:42 晚于最新源码 `web/src/global-search/index.ts` 02:55:37、`view.ts` 03:23:30、`search.css` 03:23:30）。49 张截图 = **桌面 1440×900 45 张 + 移动 390×844 4 张**（`24-name-long-path-mobile.png`、`25-name-long-query-mobile.png`、`48-fixed-columns-mobile.png`、`49-mobile-streaming.png`）。本轮实现**未发现真实缺陷**；脚本首跑的 4 个失败均为证据脚本/夹具口径问题（见“实现缺陷、断言修正与行为说明”），修正后复跑 60/60。

运行：

```bash
node docs/testing/evidence/2027-01-01/search-line-streaming/final/build.mjs
```

> 前置：`target/release/mirador` 必须不早于搜索相关源文件（`src/server/search.rs`、`src/server/search/*.rs`、`web/src/global-search/*.ts`、`web/src/styles/search.css`）且包含复核 2 的显式提交/无键盘选行/长路径窗口；否则第 1 项构建检查失败（请先 `cargo build --release --locked`）。需要本机 Chrome/Chromium（`CHROME` 可指定）。脚本可重复运行；每轮覆盖 `stream-check.json` 与 49 张同名 png；临时根/配置/随机端口在 `finally` 清理。

## 目录与产物

| 文件 | 说明 |
|---|---|
| [build.mjs](build.mjs) | 真实服务 + 真实 Chrome 的 60 项检查与 49 张截图；失败退出非零 |
| [flow-probe.js](flow-probe.js) | 仅包装 `window.fetch` 对 `/_search` 的调用：真实请求、真实 NDJSON 字节，只控制交付节奏（命中 N 条后暂停 / `advanceTo` / `releaseAll` / `cutAfterHits` 在 `done` 前截断）；不改写事件、不伪造 `done`、不注入 DOM |
| [stream-check.json](stream-check.json) | 60 项检查（名称/通过/明细）、实测数据（`data`）、49 张截图尺寸与字节数 |
| `01..49-*.png` | 桌面 1440×900（45 张）+ 移动端 390×844（4 张：`24`、`25`、`48`、`49`）；见下截图清单 |
| `run-all-summary.txt` | lead 已覆盖的本轮全量验收摘要（03:24:42 二进制）：`ALL LOCAL CHECKS PASSED`、**274s**（功能集成 223.5s）、Rust 670/0/1、96 features/**10,943** assertions、**1703** 分支行、74 contracts、doc links 全量时刻 3210、最终 3211、最终 3211；定向 BRW 409/0、证据 60/60、49 张 |
| `perf-search.log` | lead 已覆盖的本轮压测日志（03:24 二进制）：小根首条 4ms/总 52ms；5,200 行首条 5ms/总 162ms；中断 4ms；RSS 191.8MB |

上级目录：[../README.md](../README.md)（批次索引）、[../copy-checklist.md](../copy-checklist.md)（确认后文案清单，含复核 2 文案对照）、[../prototype/](../prototype/README.md)（确认前原型归档）。

## 数据根与服务器

根与服务器由 `build.mjs` 生成并启动，运行后删除，仓库不提交大数据：

- **main-root**（**340** 个普通文件，`--max-preview` 默认 20M，server `line-main`）：
  - `a-01.txt`..`a-30.txt`：各 2 行 `needle`（60 行命中；walk 顺序、文件内行号升序；首命中 `/a-01.txt#L1C1-6`，末命中 `/a-30.txt#L2C1-6`）。
  - `bulk-lines.txt`：3000 行 `bulkmark`（窗口化大结果；href `#L<n>C1-8`）。
  - `many-lines.txt`：260 行 `manytoken`（> 旧 200 行上限；href `#L<n>C1-9`）。
  - `long-query.txt`：一行 `prefix {130 字符查询} suffix`（144 字符；href `#L1C8-137`）。
  - `large/big-above-2m.txt`：**2,240,740 字节**（> 2 MiB）；第 1 行 `bigtoken begins the large file`；第 2..28001 行为 80 字节填充行；第 **28002** 行为 `'p'×300 + bigtoken + 'q'×400` = **708 字符**（命中 span 0 基 300..308 → `#L28002C301-308`，`locate:true`）。
  - `a-short-name.txt`（1000 行；行 1/250/1000 为 `coltoken at line N`）与 `very-long-file-name-that-should-truncate-with-ellipsis-in-the-fixed-file-column.txt`（1 行 `coltoken long file name line`）：固定三列夹具；查询 `coltoken` 共 4 行命中。
  - **长路径窗口夹具（复核 2 新增）**：
    - `namewindow-` + `a`×89 + `namewindowtoken` + `b`×130 + `.txt` = **249 字符**（token 15 字符，位于索引 100..115；查询 `namewindowtoken` 命中 1 个文件；路径窗口 88..248 → 前后 `…`、命中前 12 字符）。
    - `name-long-` + `q`×170 + `.txt` = **184 字符**（查询 `q`×170（170 字符 > 160）命中索引 10..179；路径窗口从 0 开始、首命中完整保留并扩展到 180，末尾 `…`）。
  - `result-001.txt`..`result-300.txt` + `result/summary.txt` + `result-archive/log.txt` + 目录 `result/`、`result-archive/`：名称查询 `result` 共 **304** 条结果。
- **small-root**（2 文件：`docs/readme.md`、`notes.txt`，server `line-small`）：0 命中流式 / 无结果 / 整块失败 / 重试。
- **over-root**（`oversized.txt` 383 字节、`small.txt` 21 字节；server `line-over` 带 `--max-preview 300`；server `line-over0` 带 `--max-preview 0`）：超限 `locate:false` 与不限制对照。

## 采集方式、探针边界与断言说明

- **真实服务/数据**：真实 `mirador run` 实例、真实 HTTP、真实 `application/x-ndjson`；未探针 API 数据由 Node `fetch` 直接读取真实响应（检查 2–9）。
- **真实 Chrome 与显式提交**：CDP `Input.dispatchMouseEvent`（真实点击/滚轮）、`Input.dispatchKeyEvent`（ArrowDown/ArrowUp/**Enter**/Escape）、`Input.insertText`（输入查询）。**搜索只由真实的 Enter 键或对 `.gs-submit` 的真实点击发起**；输入、全选+Backspace 清空、点击标签都是真实输入/点击，并断言**零请求**。Enter 的 `rawKeyDown` 携带 `text: "\r"`（真实按键字符；同时避免 Chrome 在缺少 `text` 的 Enter 后让后续 CDP `mouseMoved` 阻塞约 5s 的怪癖）。未用 `element.click()` 或 DOM 注入。
- **流控探针**：[flow-probe.js](flow-probe.js) 只包装 `window.fetch` 的 `/_search`：先调用真实接口拿到真实 NDJSON，再控制原始字节行交付时机；`pauseAtHits`/`advanceTo` 只暂停/放行，`cutAfterHits` 在读够 N 条命中后于下一条 `hit`/`done` 前关闭响应（**缺 `done`**，客户端按实现判失败）。不重写任何事件、不伪造 `done`/`error`、不注入 DOM。诊断镜像到 `sessionStorage['__mirador_line_search_flow_archive__']`（应用跳转是客户端路由，镜像用于跨页面读取），脚本读取后清除；应用本身不使用该 key。
- **暂停/唤醒语义（脚本注意）**：`set()/advanceTo()/releaseAll()` 会唤醒暂停中的流并让它再交付一行后按新目标重新暂停；因此“草稿+切标签”阶段**不调用** `set`，保持 pause 目标不变，下一次显式 Enter 时旧流在恰好 5 条命中处被 abort（`deliveredAtAbort=5`），新流从 0 交付到 5 再暂停。
- **窗口断言**：按真实 `--gs-flat-row-h`（44/48）、`.gs-body.scrollTop/clientHeight` 计算期望窗口 `[floor(scrollTop/rowH)-6, min(total, ceil((scrollTop+clientHeight)/rowH)+6))`；**没有选中行**，窗口不追加任何额外行。断言实际渲染行索引集合与期望严格相等、`listHeight=total×44`、`style.top=index×44`、行高 44（移动 48）、DOM 只含窗口行。
- **无选中断言**：`selectedId=null`、`aria-activedescendant` 属性不存在、`[aria-selected="true"]` 行数为 0、`[aria-activedescendant]` 元素数为 0、所有行 `aria-selected=false`、行背景全部为透明（无选中高亮）；ArrowDown/ArrowUp 后窗口/滚动/背景/请求数都不变。
- **堆**：CDP `Runtime.getHeapUsage`（`usedSize`，单位 MB；含页面/背景目录列表与结果渲染的 V8 堆）。**时间**：未探针流用 Node `fetch` 计时；UI 流式用探针 `performance.now()` 时间戳（`startedAt/firstHitAt/doneAt`），受暂停/放行控制，不代表无探针全量耗时。
- **背景 DOM**：页面背后目录列表本身约 5,650–5,730 个节点，故 DOM 约束同时记录 `.gs-body *`（109–151）、`.gs-results *`（116–157）与全页总数（约 5,656–5,730）；窗口化结论以 `.gs-body`/`.gs-results` 与渲染行数为准。
- **app.js 文案解码**：当前产物中搜索文案是双层转义（反斜杠被再转义一层：`uXXXX` 与 `xB7`）；检查先按“一个或多个反斜杠 + u/x”解码再断言新文案存在、旧文案不存在（不依赖源码字符串）。

## 截图清单（49 张；45 桌面 1440×900 + 4 移动 390×844：`24`、`25`、`48`、`49`）

| 文件 | 覆盖 |
|---|---|
| [01-empty-name.png](01-empty-name.png) | 空态（名称）：新文案「输入关键词，按 Enter 或点击搜索图标，搜索文件名或目录名。」、搜索按钮（左侧放大镜，可点击）、无结果/无行、foot 提示隐藏、无 ↑↓/Enter 打开 文案；无请求 |
| [02-empty-content.png](02-empty-content.png) | 空态（内容）：新文案「输入关键词，按 Enter 或点击搜索图标，搜索文件内容。」；切到内容标签不发起请求 |
| [03-search-button-submit.png](03-search-button-submit.png) | **搜索按钮提交**：输入 needle 后点击放大镜按钮 → 请求 1 开始、`已找到 2 条匹配` + loading、焦点仍在输入框、`Enter 搜索 · Esc 关闭`；无选中行 |
| [04-content-flat-streaming.png](04-content-flat-streaming.png) | 内容 flat 流式中 3 条：`已找到 3 条匹配`；左片段（`needle` 黄底 mark）/右 `a-01.txt  1`；44px 行 + 1px 分隔线；固定三列；无选中；底部 loading 行；新 foot 提示 |
| [05-content-flat-6.png](05-content-flat-6.png) | 流式 3 → 6 条匹配；行按 walk/行号追加；仍无选中 |
| [06-append-scrolled-40.png](06-append-scrolled-40.png) | 40 条时真实滚轮下滑（scrollTop 260，追加前）；渲染 24 行、无选中 |
| [07-append-after-50-same-scroll.png](07-append-after-50-same-scroll.png) | 追加到 50 条后仍停在 scrollTop 260：渲染 24 行 id/位置不变、无选中；仅摘要 40→50、listHeight 1760→2200、loading 行不动 |
| [08-append-scrolled-to-new.png](08-append-scrolled-to-new.png) | 滚到底（1688）看到新行：末行 gs-opt-50 = `a-25.txt` 第 2 行；窗口 32..49 共 18 行、无选中 |
| [09-content-done.png](09-content-done.png) | 自然结束：`找到 60 条匹配`、loading 行隐藏、无分页/展开/旧节点；滚动位置不跳（1688→1688）；顶部窗口 0..18（19 行）、无选中 |
| [10-broad-windowed-1200.png](10-broad-windowed-1200.png) | 宽泛流式 1200/3000 条：只渲染 0..17 共 18 行（无选中）；`.gs-body` 109 节点；listHeight 52800；loading 行可见 |
| [11-broad-windowed-done-3000.png](11-broad-windowed-done-3000.png) | 3000 条完成（滚到中部 26400）：`找到 3000 条匹配`；仅 594..618 共 25 行（无选中）；`.gs-body` 151 节点；listHeight 132000 |
| [12-broad-windowed-bottom.png](12-broad-windowed-bottom.png) | 3000 条滚到底：窗口 2981..2999 共 19 行、无选中；末行 gs-opt-3000 = `bulk-lines.txt` 第 3000 行；ArrowDown/ArrowUp 不改变该状态 |
| [13-big-file-long-line.png](13-big-file-long-line.png) | >2MiB 文件的 2 条命中：第 28002 行 708 字符完整文本的显示窗口（两侧 `…` + `bigtoken` mark，282 字符）；href `#L28002C301-308`、locate:true |
| [14-long-query-match.png](14-long-query-match.png) | 130 字符查询命中 `long-query.txt` 第 1 行：144 字符完整行、130 字符 mark、`#L1C8-137`；输入框无 maxlength |
| [15-name-streaming.png](15-name-streaming.png) | 名称范围流式 20 条：`已找到 20 个结果`；文件夹 `result/` 在前、文件 `result-001.txt`…；窗口 0..17（18 行）、无选中；无分组/右侧列；loading 行；新 foot 提示 |
| [16-name-windowed-done-304.png](16-name-windowed-done-304.png) | 名称完成 304 条：`找到 304 个结果`；DOM 仅 19 行（0..18）、无选中；listHeight 13376；`.gs-body` 77 节点 |
| [17-name-windowed-scrolled-304.png](17-name-windowed-scrolled-304.png) | 名称 304 条滚到 scrollTop 6600：仅 144..168 共 25 行（无选中）；行 150 = `result-150.txt`；`.gs-body` 101 节点 |
| [18-name-restored-done.png](18-name-restored-done.png) | 名称完成记录重开恢复：`找到 304 个结果`、scrollTop 6600、窗口 144..168 共 25 行、无选中、无 loading、无新请求 |
| [19-name-restored-interrupted.png](19-name-restored-interrupted.png) | 名称中断记录重开恢复：`已找到 30 个结果`、scrollTop 500、窗口 5..29 共 25 行（关闭前 24 行）、无选中、无 loading、无新请求 |
| [20-name-parent-locate.png](20-name-parent-locate.png) | 名称文件夹行点击后定位父目录并高亮 `result/`（`.dir-row.is-return`），浮层关闭 |
| [21-name-long-path-window.png](21-name-long-path-window.png) | **长路径窗口（桌面）**：`namewindowtoken` 命中 249 字符文件名 → `…` + 12 个 `a` + 高亮 `namewindowtoken` + 后续 + `…`（CSS 省略）；mark 完整可见；title/aria/href 为完整路径 |
| [22-name-long-query-window.png](22-name-long-query-window.png) | **长查询窗口（桌面）**：`q`×170 命中 `name-long-…` → `name-long-` + 170 字符高亮（首命中完整保留，窗口扩展到 180）+ `…`；mark 起点在可视区 |
| [23-name-long-parent-locate.png](23-name-long-parent-locate.png) | 点击长文件名行后回到父目录并高亮该文件行（`.dir-row.is-return` 完整 184 字符名、在视口内、记录被消费） |
| [24-name-long-path-mobile.png](24-name-long-path-mobile.png) | **长路径窗口（移动 390）**：`…` + 12 字符 + 高亮 `namewindowtoken` + `…`；mark 完整可见；无横向溢出；title 完整路径 |
| [25-name-long-query-mobile.png](25-name-long-query-mobile.png) | **长查询窗口（移动 390）**：`name-long-` + 170 字符高亮从左侧开始可见（首命中保持完整）+ `…`；无横向溢出 |
| [26-partial-failure.png](26-partial-failure.png) | 部分失败（4 命中后截断）：4 行保留（无选中）+ `已找到 4 条匹配` + 底部 error 图标 +「搜索失败，请重试。」+「重试」 |
| [27-retry-streaming.png](27-retry-streaming.png) | 点重试后从头开始：`已找到 0 条匹配`、0 行、listHeight 0、loading 行回归、新请求 id 2 |
| [28-retry-done.png](28-retry-done.png) | 重试完成：`找到 60 条匹配`、窗口 0..18 共 19 行、无选中、loading 隐藏 |
| [29-source-range-highlight.png](29-source-range-highlight.png) | 直接点击行 gs-opt-3（无键盘选中）→ `/a-02.txt#L1C1-6`：21px 命中盒（宽 47px）+ 21px 整行蓝带，与 `#L1` 行号锚点对齐；页面含被点击行文本 |
| [30-restored-after-click-jump.png](30-restored-after-click-jump.png) | 跳转后重开恢复：背景 a-02.txt；5 行、`已找到 5 条匹配`、无选中/无 aria-activedescendant、无 loading 行、无新请求；Enter 仍会重搜（见 45） |
| [31-restored-interrupted-scroll.png](31-restored-interrupted-scroll.png) | 内容中断恢复（35 行、scrollTop 300）：`已找到 35 条匹配`、无选中、窗口 0..25 共 26 行（关闭前 25 行：loading 行隐藏使 body 变高） |
| [32-restored-completed-scroll.png](32-restored-completed-scroll.png) | 内容完成恢复（60 行、scrollTop 500）：`找到 60 条匹配`、窗口 5..29 共 25 行、无选中、无 loading、无新请求 |
| [33-zero-streaming.png](33-zero-streaming.png) | 0 命中流式中：`已找到 0 条匹配` + loading 行；无无结果文案/无行/无整块状态 |
| [34-zero-no-results.png](34-zero-no-results.png) | 0 命中完成（内容）：`没有找到匹配的内容。`、foot 隐藏；切到名称标签不发起请求 |
| [35-name-no-results.png](35-name-no-results.png) | 0 命中完成（名称）：`没有找到匹配的文件或目录。`（切标签后按 Enter 才发起名称搜索） |
| [36-zero-failure.png](36-zero-failure.png) | 0 命中整块失败：`搜索失败，请重试。` + `重试`（`.gs-state-error`） |
| [37-zero-retry-streaming.png](37-zero-retry-streaming.png) | 0 命中重试：`已找到 0 条匹配` + loading 行（新请求 id 4，从头开始） |
| [38-zero-retry-done.png](38-zero-retry-done.png) | 0 命中重试完成：`没有找到匹配的内容。` |
| [39-locate-false-rows.png](39-locate-false-rows.png) | `--max-preview=300`：oversized.txt 两行（行 1/3）+ small.txt 行 1；超限行 href 为普通文件页（无 #L）；无选中 |
| [40-locate-false-lightweight-top.png](40-locate-false-lightweight-top.png) | 点击超限行打开 `/oversized.txt`（无 hash）：轻量源码页顶部、`data-source-lite=1`、轻量提示、无范围高亮/无 `#L` 锚点、scrollTop 0 |
| [41-locate-true-small-highlight.png](41-locate-true-small-highlight.png) | 点击未超限行打开 `/small.txt#L1C1-9`：21px 命中盒（宽 70px）+ 21px 整行蓝带对齐 `#L1` |
| [42-explicit-submit-draft-tab.png](42-explicit-submit-draft-tab.png) | **草稿+切标签不搜索**：内容流暂停在 5 条（`已找到 5 条匹配`、5 行内容结果）；草稿改为 `result`、清空再输入 `result`、切到「名称」——旧内容结果仍在、active tab=名称、旧流未 abort、请求数仍为 1 |
| [43-explicit-submit-next-search.png](43-explicit-submit-next-search.png) | **下一次显式 Enter 才替换**：按 Enter 后旧流在 5 命中处 abort、新请求 id2（query=result, scope=name）→ `已找到 5 个结果`、5 行名称结果、旧内容行消失、active tab=名称 |
| [44-restored-ignores-draft.png](44-restored-ignores-draft.png) | 完成后输入草稿 `draft-query` 并切到「内容」后关闭重开：恢复上次真实搜索（名称 / `result` / `找到 304 个结果` / 19 行），草稿与标签未覆盖记录、无新请求 |
| [45-enter-restored-researches.png](45-enter-restored-researches.png) | 恢复记录（304 名称结果）按 Enter：新请求 id3（result/name）→ `已找到 0 个结果` + loading、0 行、无导航、无选中 |
| [46-enter-always-searches.png](46-enter-always-searches.png) | 60 条内容结果完成后 ArrowDown/ArrowUp 无任何选中，再按 Enter 仍只发起搜索：`已找到 0 条匹配` + loading、0 行、无导航、无选中 |
| [47-fixed-columns-desktop.png](47-fixed-columns-desktop.png) | 固定三列（桌面 1440）：`coltoken` 4 行；三轨 `1fr / 220px / 56px`、gap 16px；长名截断、行号 1/250/1000 完整；无选中 |
| [48-fixed-columns-mobile.png](48-fixed-columns-mobile.png) | 固定三列（移动 390）：三轨 `1fr / 104px / 40px`、gap 8px、行高 48px；长名截断、行号 1/250/1000 完整；无选中；无横向溢出 |
| [49-mobile-streaming.png](49-mobile-streaming.png) | 移动端 390×844：`已找到 2 条匹配`；行高 48px；片段+文件名/行号；无选中；底部 loading 行；无横向溢出；foot 隐藏 |

## 检查项（60/60）

1. build: release binary is newer than the search sources and serves the explicit-submit frontend (search button, new copy) + NDJSON endpoint
2. API content needle: 60 line hits in walk+line order, full text, #L<n>C1-6 hrefs, locate=true, no file-group fields
3. API name result: 304 ranked rows (folders first by tier/depth/path), unchanged name item shape, no line hits
4. API limits (per-file lines): bulkmark streams all 3000 matching lines of one file (old 200-line cap removed)
5. API limits (per-file lines): manytoken streams 260 lines (201..260 present; old 200-line cap removed)
6. API limits (big file + long line): >2MiB file is scanned, match after 2 MiB keeps the full 708-char line and #L28002C301-308, locate=true
7. API limits (query length): a 130-char query is accepted and matches long-query.txt line 1 with #L1C8-137 (old 100-char limit removed)
8. API --max-preview=300: oversized.txt rows get locate=false and plain file href (no #L), small.txt keeps #L1C1-9 locate=true
9. API --max-preview=0: no limit — oversized.txt rows keep locate=true and #L hrefs
10. empty state: name/content copy asks for Enter or the search icon; foot hint hidden but new copy; zero requests on empty tab switches; no ↑↓/Enter 打开 copy
11. client searches only on explicit Enter or search-button submit; typing and tab switches never search or abort
12. only the next explicit submit aborts the running stream and replaces the old results — active tab + draft are the next search parameters (old results stay lastScope/lastQuery)
13. closing with an unsubmitted draft and a switched tab restores the last explicit search (scope, query, results), not the draft or tab; no new request
14. Enter on a restored record always submits a new search (never opens a row): restored rows are replaced from 0, no navigation, selection stays empty
15. search button: .gs-submit wraps the magnifier, has 搜索 aria/title, submits the trimmed draft with focus kept in the input, and an empty draft/submit does nothing
16. Enter always submits a search; there is no keyboard row selection or Enter-opens-row path
17. content flat stream: 已找到 3 条匹配, one row per matched line with left snippet (mark) + right file name/line number, 44px rows with 1px separator, fixed three columns, no groups/expand/stop/whole-block loading, no selected row, new foot hint
18. content stream: fixed bottom loading row (spinner + 正在搜索…) sits after .gs-body and before .gs-foot while counts rise; no retry/stop button visible
19. content stream grows 已找到 3 → 已找到 6 条匹配; rows append in walk/line order at scrollTop 0 and no hit is selected (no aria-activedescendant / aria-selected=true)
20. append (40 → 50 hits): scrollTop stays 260, rendered rows/ids/positions are untouched (no selected row), list height + summary grow, loading row does not move
21. append: scrolling down reveals the new rows at the end (gs-opt-50 = a-25.txt line 2); window is viewport ±6 only and no row is selected
22. natural end: 找到 60 条匹配, loading row hides, no pagination/expand copy or old nodes, list height = 60 × 44, scroll position did not jump on completion
23. windowed large result (streaming 1200/3000, no selected row): only viewport ±6 rows exist in DOM — rows 0..17, 18 options, small DOM, list height = 1200 × 44, selectedId/active empty
24. windowing follows scroll: at scrollTop 26400 only rows 594..617 render (24 rows, no selected row); gs-opt-601 is bulk-lines.txt line 601
25. append while scrolled (1200 → 2200 hits): scrollTop 26400 and rendered rows stay identical, list height 96800 and summary 已找到 2200 条匹配 grow, loading row stays fixed
26. windowed large result done (3000 matches, no selection): 找到 3000 条匹配, loading hides (body grows by one row), mid-scroll window stays 594..618 (25 rows), list height 132000, DOM remains bounded
27. windowing at the bottom (no selection): only rows 2981..2999 render; gs-opt-3000 is bulk-lines.txt line 3000 and nothing is selected
28. keyboard on a windowed list: ArrowDown/ArrowUp never select, never scroll and never start a request — 19 rows stay at the bottom (2981..2999) with no aria-activedescendant
29. big file UI: >2MiB file yields 2 rows; the line after 2 MiB shows a display window with … and the hit mark, while href/aria/title locate the full source line
30. long query UI: 130-char query accepted with no input maxlength; single row shows the complete 144-char line, a 130-char mark and href #L1C8-137
31. name stream: windowed folder/file rows (no .gs-group/.gs-section wrappers, no selected row) — 已找到 20 个结果, folder row first with folder icon + trailing slash, file rows with draft icon + highlighted path + full-path title, no right meta, loading row visible, new foot hint
32. name done windowed (304 results, no selection): 找到 304 个结果, list height 304 × 44, DOM stays ≤19/25/19 rows at top/mid/bottom, folder/file visuals unchanged, tail order result-archive → log → result/summary.txt
33. name restore (completed): reopened record rebuilds from data as a window (25 rows at scrollTop 6600), keeps 找到 304 个结果, scrollTop and focus, no selected row and no new _search request
34. name restore (interrupted): 已找到 30 个结果 without loading row; scrollTop 500, window grows from 24 to 25 rows when the loading row hides, no selected row, focus restored; no new request
35. name scope parent locate: clicking the folder row closes the overlay and locates/highlights result/ in the parent directory (unchanged)
36. name long path window (desktop): 12 chars before the first match, 160-char window with leading/trailing …, mark visible inside the path, full path in title/aria/href
37. name long query (>160) window (desktop): first match kept whole and the window extends past 160; mark starts inside the visible path, title/aria/href hold the full path
38. name long row parent locate: clicking the long-named file row closes the overlay and returns to the parent directory with that file row highlighted
39. name long path window (mobile 390): same 12/160 window, mark visible, full-path title, no horizontal overflow
40. name long query (>160) window (mobile 390): first match kept whole and visible at the left, full-path title, no horizontal overflow
41. partial failure (stream cut after 4 hits, no done): 4 rows kept as 已找到 4 条匹配 with bottom error icon + 搜索失败，请重试。 + 重试 (visible), no whole-block failure, no selected row
42. retry: rows/list clear, count returns to 已找到 0 条匹配, loading row returns and a new same-query/same-scope request starts from zero
43. retry completes: 找到 60 条匹配, windowed rows render from the same data order (row 60 = a-30.txt line 2), loading hides, new request done
44. zero-hit stream: 已找到 0 条匹配 + loading row; no no-results copy, no rows, no whole-block state
45. zero-hit completion: content shows 没有找到匹配的内容。 and name shows 没有找到匹配的文件或目录。 with foot hidden and no summary/loading row (a tab switch alone starts nothing; Enter runs the name search)
46. zero-hit failure: whole-block 搜索失败，请重试。/重试; retry restarts from 已找到 0 条匹配 + loading row and completes to the content no-results copy
47. click interrupt: a real click on row gs-opt-3 (a-02.txt line 1) — with no keyboard selection — closes the overlay, navigates to /a-02.txt#L1C1-6, aborts the fetch signal, cancels the reader and delivers no further hits
48. jump target: source page shows the 21px match box and 21px row band for #L1C1-6, aligned with the #L1 line anchor; page text contains the clicked line
49. server health after abort: a subsequent unprobed stream still completes with 60 hits + done
50. restore after jump (content): reopened interrupted record has 5 rows, 已找到 5 条匹配, no loading row, no selected row and no aria-activedescendant, same scrollTop and focus; no new _search request
51. restore (interrupted content, scroll): no selected row before or after; 已找到 35 条匹配 with no loading row; scrollTop 300; window grows from 25 to 26 rows when the loading row hides; no new request
52. restore (completed content): reopened record shows 找到 60 条匹配, window at scrollTop 500 (25 rows), no selected row/aria-activedescendant, focus restored, no loading row and no new _search request
53. --max-preview=300 rows: oversized.txt rows carry locate:false aria/title copy (仅打开文件 / 文件过大，仅打开文件) and a plain file href without #L; small.txt row keeps #L1C1-9 with 第 1 行 copy
54. over --max-preview click: opens /oversized.txt with no hash, lightweight source page (data-source-lite=1 + notice) at the top, no range highlight and no #L anchors
55. under --max-preview row click: opens /small.txt#L1C1-9 with the 21px match box and 21px row band aligned to #L1
56. fixed columns (desktop 1440): 3 tracks 1fr / 220px / 56px with 16px gaps, .gs-meta display:contents, snippet in plain 13/20 ellipsis, file name right-aligned ellipsis, line number right-aligned tabular; same column edges for short/long names and lines 1/250/1000 (long name truncated, title = full path)
57. ArrowDown/ArrowUp never select a row and change no column geometry — no aria-activedescendant, no aria-selected=true, idle row backgrounds, identical file/line/snippet rects and grid tracks on desktop
58. fixed columns (mobile 390): 3 tracks 1fr / 104px / 40px with 8px gaps, 48px rows, no horizontal overflow; long name truncated with full-path title, lines 1/250/1000 fit the 40px column, no selected row and no geometry change after ArrowDown
59. mobile 390: content flat rows are 48px tall with snippet + file/line meta, bottom loading row visible, no horizontal overflow, no stop button, no selected row
60. screenshots: 49 PNGs — 45 desktop 1440×900, 4 mobile 390×844

## 用户复核 2：显式提交 / 无键盘选行 / 长路径窗口（行为与不变量）

- **只有显式提交才搜索**：Enter（输入框 keydown）与点击 `.gs-submit`（搜索按钮）共用同一提交路径；「重试」仍保留为重新开始当前查询/范围的入口。输入、清空（全选+Backspace）、点击/切换标签、关闭、重开都**不发起搜索**。证据：检查 11/15/42/46；截图 01/02/03/42/43/45/46。
- **输入/清空/切标签不中止、不清旧结果、不改记录**：内容流暂停在 5 条时，草稿改为 `result` → 清空 → 重输 `result` → 切到「名称」：请求数始终 1、旧请求 `paused=true/aborted=false/deliveredHits=5`、旧 5 行内容结果与「已找到 5 条匹配」保持、active tab 与旧结果可暂时不一致、`location.pathname` 仍 `/`。证据：检查 11；截图 42。
- **下一次显式提交才 abort 旧流并替换**：此时按 Enter → 旧请求 `aborted=true`、`deliveredAtAbort=5`、`readerCancelled=true`、`done=false`；新请求 id2 使用 **active tab（名称）+ 当前草稿（result）**，从 0 开始并暂停在 5 条 → `已找到 5 个结果`、5 行名称行、旧内容行消失；放行后 `找到 304 个结果`。证据：检查 12；截图 43。
- **旧结果属于 lastScope/lastQuery**：流式/完成/无结果时切标签只改变“下一次搜索参数”与空态/占位文案；已显示的结果保持上一次真实搜索的范围与查询（例如内容 0 命中完成后切到名称仍显示内容无结果文案，按 Enter 才跑名称搜索）。证据：检查 11/12/45；截图 42/43。
- **关闭未提交草稿/切标签后重开恢复上次真实搜索**：完成 304 名称结果后输入草稿 `draft-query`、切到「内容」——旧 304 结果仍在、请求数仍 2；Esc 关闭再打开 → 恢复「名称 / result / 找到 304 个结果 / 19 行 / scrollTop 0」，不是草稿或标签；无新请求。证据：检查 13；截图 44。
- **恢复记录按 Enter 仍搜索**：恢复的 304 结果按 Enter → 新请求 id3（result/name）从 0 开始、`已找到 0 个结果` + loading、0 行、不导航、无选中；放行后 304。证据：检查 14；截图 45。
- **无键盘选行 / Enter 永不打开行**：不存在 ↑↓ 选中、`aria-activedescendant`、`aria-selected=true` 或选中 CSS；ArrowDown/ArrowUp 不选行、不滚动、不发起/中止请求、不改变行背景；输入框 Enter 永远只提交搜索、不打开任何行（`location.pathname` 保持 `/`、浮层保持打开）；行只由真实点击（或原生链接激活）打开。证据：检查 15/16/28/47/50/51/52/57；截图 46。
- **搜索按钮**：`.gs-submit` 是 `button[type=button]`，包住左侧放大镜图标（`data-icon=search`，20×20），位于 `.gs-field` 内且在输入框左侧；热区 32×40；`aria-label=搜索`、`title=搜索`、`data-gs-search`；透明背景、无边框、`cursor:pointer`；点击提交 trim 后的草稿并把焦点留在输入框；空草稿点击/Enter 均零请求。证据：检查 15；截图 01/02/03。
- **文案（本轮实际变化）**：键盘提示改为 **「Enter 搜索 · Esc 关闭」**（名称/内容相同；空态与无结果时 foot 隐藏）；空态改为 **「输入关键词，按 Enter 或点击搜索图标，搜索文件名或目录名。」/「…搜索文件内容。」**；不再出现 ↑↓/Enter 打开/Enter 定位；搜索按钮复用标题文案「搜索」（无可见文字）。详见 [../copy-checklist.md](../copy-checklist.md)。
- **名称行长路径窗口**：首命中前保留 **12** 字符、窗口最多 **160** 字符；首命中完整保留（长查询 >160 时窗口向右扩展以容纳整个首命中）；前后用 `…` 标示省略；文件名 `title`/aria-label/`data-gs-path`/`href` 保留完整路径；内容片段仍为 **24/280**；长行点击父目录定位仍工作（`.dir-row.is-return` 命中完整文件名）。证据：检查 36/37/38/39/40；截图 21/22/23/24/25。
- **保留**：内容行 44px、1px 分隔线、固定三列、底部 loading 行、追加不顶、窗口化、数据快照恢复、点击中断 + 21px 源码高亮、失败/重试/0 命中、超限 `locate:false`/轻量页、移动端 48px；无 maxlength。

## 关键实测数据

| 项 | 实测（`stream-check.json` `data`） |
|---|---|
| 空态与搜索按钮 | 空态（名称）文本 = `输入关键词，按 Enter 或点击搜索图标，搜索文件名或目录名。`；切到内容 = `输入关键词，按 Enter 或点击搜索图标，搜索文件内容。`；空态 foot 隐藏但文案为 `Enter 搜索 · Esc 关闭`、focus=gs-input、0 请求；旧提示（↑↓/Enter 打开/Enter 定位）不存在。按钮：BUTTON/type=button、`aria-label=搜索`、`title=搜索`、`data-gs-search`、在 `.gs-field` 内且在输入框左侧（left 390.27 / right 422.25 / inputLeft 426.24；field 381.28–1058.72）、图标 20×20、热区 32×40、透明背景、0 边框、`cursor:pointer`、仅 1 个 SPAN 子节点；空草稿点击 + 空 Enter 均 0 请求、焦点回到 gs-input；输入 needle 后点击按钮 → 请求 id1（needle/content）暂停 2 命中、`已找到 2 条匹配`、2 行、listHeight 88px、focus=gs-input；放行后 60 匹配 |
| 显式提交（输入/清空/切标签零请求） | 输入 `needle` 后 0 请求；空态切内容标签 0 请求；Enter 提交（content/needle）暂停 5 命中 → `已找到 5 条匹配`、5 行、listHeight 220px、foot 可见 `Enter 搜索 · Esc 关闭`；草稿改 `result` 后请求仍 1、汇总/5 行不变；Backspace 清空后 input=``、请求仍 1、5 行不变；切「名称」后 activeTab=名称、input=``、请求仍 1、旧请求 paused=true/aborted=false/deliveredHits=5、5 行仍为内容行（flatRows=5）、path=`/`；再输入 `result` 后请求仍 1、allSearchCalls=1；无任何选中/aria-activedescendant |
| 下一次显式提交才 abort 并替换 | 上述状态下 Enter → 请求 1 `aborted=true`、`abortAt` 晚于 start、`deliveredAtAbort=5`、`readerCancelled=true`、`done=false`；请求 2 id2 query=`result` scope=`name`、paused=true、deliveredHits=5；UI：activeTab=名称、input=`result`、`已找到 5 个结果`、5 行名称行、listHeight 220px、无内容行残留；放行 → `找到 304 个结果`、19 行、listHeight 13376px、请求 2 done/completed |
| 草稿/标签不覆盖记录 + 恢复后 Enter | 304 完成后输入 `draft-query`、切「内容」：activeTab=内容、input=`draft-query`、`找到 304 个结果`、19 行仍为名称行、请求仍 2（未 abort/未新请求）；Esc 关闭再开：activeTab=名称、input=`result`、`找到 304 个结果`、19 行、listHeight 13376px、无选中/无 aria-activedescendant、focus=gs-input、请求仍 2；按 Enter（恢复记录）→ 请求 3 id3（result/name）从 0、`已找到 0 个结果`、0 行、listHeight 0px、loading 可见、不导航（path `/`、overlay 打开）、选中空；放行 → `找到 304 个结果`、19 行、请求 3 done/deliveredHits=304 |
| Enter 永远搜索 / 无键盘选行 | 内容 60 完成：19 行、`找到 60 条匹配`、foot `Enter 搜索 · Esc 关闭`、oldHintCopy=false；ArrowDown 后仍 19 行（id 0..18 不变）、scrollTop 0、行背景全透明、selectedId/active=null、hasActiveDescendant=false、selectedRowCount=0、activeDescendantCount=0、请求仍 1、path `/`；ArrowUp 后同上；再 Enter → 请求 2 id2（needle/content）从 0、`已找到 0 条匹配` + loading、0 行、listHeight 0px、不导航、无选中；放行 → 60 匹配、19 行；请求 2 done/60 |
| 内容 flat 布局与底部行 | 行高 44px、1px 底分隔线、`top=index×44`；`a-01.txt 1`（`/a-01.txt#L1C1-6`）、`a-01.txt 2`、`a-02.txt 1`…；无选中（selectedId/active/activeDescendant 空、选中行/属性 0）；无旧组/展开节点；输入框 maxlength=null；foot `Enter 搜索 · Esc 关闭`；3 条时 body 272–404 / more 404–440（36px）/ foot 440–479；40 条及以上 more 固定 784–820；`aria-busy=true` 仅 `.gs-body` |
| 流式计数/追加/自然结束 | `已找到 3 条匹配` → `已找到 6 条匹配` → 50 条 → `找到 60 条匹配`；真实滚轮后 scrollTop 0→260，追加 40→50 后仍 260、24 行 id/位置不变（无选中）、listHeight 1760→2200、loading rect 784–820 不变；滚到底 1688 → 窗口 32..49（18 行）、末行 gs-opt-50=`a-25.txt 第 2 行`；自然结束 scrollTop 1688→1688、listHeight 2640、顶部窗口 0..18（19 行，body 115/results 121 节点）、完成时底部窗口 32..56（25 行）；无选中 |
| 窗口化大结果（3000 行） | 流式 1200：窗口 0..17（18 行）、body 109/results 116 节点、listHeight 52800、堆 2.41MB；滚到 26400：窗口 594..617（24 行，无选中）、body 145/results 152；追加 2200：scrollTop 仍 26400、窗口不变、listHeight 96800、堆 2.71MB；完成 3000：窗口 594..618（25 行）、listHeight 132000、body 151/results 157、堆 3.47MB；滚到底 131452：窗口 2981..2999（19 行）、body 115/results 121、堆 3.63MB、末行 gs-opt-3000=`bulk-lines.txt 第 3000 行`；堆全程 1.36 → 2.41 → 2.61 → 2.71 → 3.47 → 3.63 MB；探针时间 started 479ms / 首命中 490ms（11ms）/ done 1556ms（受控交付 1077ms），pump 在 1200 命中暂停时 Node 耗时 124ms；事件 hit 3000 / done 1；ArrowDown/ArrowUp 后 scrollTop 仍 131452、19 行 2982..3000、无选中、请求仍 1、path `/` |
| 去限制：行数/大小/行文本/查询 | bulkmark 3000 命中（首条 2.35ms/总 46.14ms/took 32/scanned 340）；manytoken 260 命中（末条 `/many-lines.txt#L260C1-9`）；big-above-2m.txt 2,240,740B、2 命中（行 1 + 行 28002），行 28002 完整 708 字符、`#L28002C301-308`、locate=true；首条 3.01ms/总 26.72ms；UI 第 28002 行显示窗口 282 字符（两侧 `…` + mark）；130 字符查询 1 命中（144 字符、mark 130、`#L1C8-137`）；无 maxlength |
| 名称范围窗口化 | 304 结果（head：`dir:result`、`file:result-001.txt`…；tail：`dir:result-archive`、`file:result-archive/log.txt`、`file:result/summary.txt`）；API 首条 1.7ms/总 4.06ms；流式 20 条：18 行（0..17）、无选中、listHeight 880、行高 44、名称行带完整 title（目录 `result/`、文件 `result-001.txt`）、无右侧列；完成 304：顶部 19 行（0..18）、6600 → 144..168（25 行）、底部 285..303（19 行）、listHeight 13376、body 77/101/77、results 83/107/83；行 151=`result-150.txt`；点击目录行定位父目录 `.dir-row.is-return`=result（record 被消费为 null） |
| 名称长路径窗口（桌面） | 查询 `namewindowtoken` → 249 字符文件名：pathText 长 162 = `…`+12 个 a + `namewindowtoken`（15）+ 其余 + `…`；markIndex=13（前 12 字符）、beforeMark 长 13、afterMark 长 134；markRect 119.03×18 完全位于 pathRect（658×20）内；title/aria-label/data-gs-path 为完整 249 字符名、href=`/`；长查询 `q`×170：pathText 长 181 = `name-long-`（10）+ 170 字符 mark + `…`（首命中完整保留、窗口扩到 180）；mark 宽 1328.22，起点 481.02 落在 path 403–1061 内（右侧溢出被 CSS 裁剪）；title/aria/href 完整 184 字符名；长行点击 → `/` 且 `.dir-row.is-return` 为完整 184 字符名、inView、record=null |
| 名称长路径窗口（移动 390） | 同样 249 字符名：pathText 长 162、markIndex=13、markRect 119.03×18 完整位于 path（338×20，38–376）内、行 4–386（视口内）、doc/body/list scrollWidth=390、无横向溢出；长查询：pathText 长 181、mark 起点 116.02 落在 path 38–376 内、mark 宽 1328.22、docScrollWidth=390；title 完整路径 |
| 记录恢复（无选中） | 内容点击中断（5 条、scrollTop 0）：重开 5 行、`已找到 5 条匹配`、无选中/无 aria-activedescendant、无 loading、allSearchCalls 1→1；内容中断（35 条）：关闭前窗口 0..24（25 行）、恢复后 loading 隐藏 → 0..25（26 行）、scrollTop 300、无选中、无新请求（calls 1）；内容完成（60 条）：完成时 0..18（19 行）、滚 500 → 5..29（25 行），恢复仍 5..29（25 行）、无选中、无新请求；名称完成（304 条、6600）：恢复 25 行 144..168、无选中、无新请求；名称中断（30 条、500、无选中）：关闭前 5..28（24 行）→ 恢复 5..29（25 行）、无选中、无新请求 |
| 点击中断 + 源码高亮 | 内容流暂停 5 命中（无键盘选中）直接点击 gs-opt-3（a-02.txt 行 1）→ 浮层关闭、`/a-02.txt#L1C1-6`；`aborted=true`、`abortAt=709ms`（start 484ms）、`deliveredHits=deliveredAtAbort=5`、`readerCancelled=true`、`cut=false`、`done=false`、450ms+250ms 后仍 5、`allSearchCalls=1`；源码页 `.source-target-match` 1 个（21px 高、47px 宽、可见）、`.source-target-line` 1 个（21px），与 `#L1` 21px 锚点 top 对齐（±1px）；页面文本含 `needle first line of a-02.txt`；abort 后未探针流：200、60 hits、done scannedFiles=340、took 30ms、wall 31.68ms、首条 1.93ms |
| 部分失败 + 重试 | 4 命中后截断（读 5 行、cut=true、done=false、deliveredHits=4）：4 行保留（无选中）、`已找到 4 条匹配`、底部 error 图标 +「搜索失败，请重试。」+「重试」、foot 新提示，无整块失败；重试新请求 id2 暂停 0 → `已找到 0 条匹配`、0 行、listHeight 0px、loading 回归；放行 → `找到 60 条匹配`、窗口 0..18（19 行，无选中）、listHeight 2640 |
| 0 命中 | 流式 `已找到 0 条匹配` + loading（无无结果文案/无行）；完成 `没有找到匹配的内容。`；切到名称标签：0 新请求（仍 1）、仍显示内容无结果文案、activeTab=名称；按 Enter → 请求 2（zzz-no-match-zzz/name）→ `没有找到匹配的文件或目录。`；切回内容、输入 `qqq-zero-fail-qqq`、Enter 且 cutAfterHits=0 → 整块失败 `搜索失败，请重试。`+「重试」；重试请求 id4 暂停 0 → `已找到 0 条匹配` + loading → 完成 `没有找到匹配的内容。` |
| 超 --max-preview（300B） | API 3 命中：oversized.txt 行 1/3 `locate:false`、href=`/oversized.txt`；small.txt 行 1 `locate:true`、`/small.txt#L1C1-9`；UI：超限行 aria/title（`打开 oversized.txt（仅打开文件）`/`oversized.txt（文件过大，仅打开文件）`）；点击超限行 → `/oversized.txt` 无 hash、`data-source-lite=1`、轻量提示、无 `.source-target-match/.source-target-line`、无 `.gutter a`、cardScrollTop=0；点击 small.txt 行 → `/small.txt#L1C1-9`，21px 命中盒（宽 70px）+ 21px 蓝带对齐 `#L1`；`--max-preview=0` 时 3 行全部 locate=true |
| 固定三列 + 无选中 | 桌面：`grid-template-columns: 376px 220px 56px`、gap 16、file 宽均 220、line 宽均 56、snippet 宽均 376、spread 0、padding 18/16、`.gs-meta display:contents`、片段 Roboto 13/20 ellipsis、文件名右对齐省略（短名 220/220 不截断；长名 435/220 截断、title 完整）、行号右对齐 tabular（1/250/1000 均 56/56 fit）；ArrowDown/ArrowUp：selectedId/active=null、rowSelected 全 false、hasActiveDescendant=false、selectedRowCount=0、rowBgs 全透明、文件/行号/片段 rect 与 grid 轨完全不变、focus=gs-input；移动：`208px 104px 40px`、gap 8、file 104、line 40、snippet 208、行高 48、padding 12/10、短名 104/104、长名 398/104 截断、行号 40/40 fit、无横向溢出；ArrowDown 后无选中且几何不变 |
| 移动端 390×844 | `已找到 2 条匹配`、行高 48（top 0px/48px、listHeight 96px）、片段+文件名/行号、无选中、loading（moreRect 808–844，body 198–808）、doc/body/list scrollWidth=390、dialog 0–390×844、foot display none、无停止按钮 |
| 构建 | `target/release/mirador` mtime 03:24:42 ≥ 最新源码 index.ts 02:55:37 / view.ts 03:23:30 / search.css 03:23:30；`/_assets/app.js` 解码双层转义后含 `条匹配`、`gs-flat-row`、`gs-name-row`、`文件过大，仅打开文件`、`按 Enter 或点击搜索图标`、`Enter 搜索 · Esc 关闭`、`gs-submit`；不含 `↑↓`、`Enter 打开`、`Enter 定位`、`输入关键词，搜索`、`展开全部`、`仅显示前`、`已显示`、`正在加载更多`；HEAD `_search` 200、`application/x-ndjson`、`content-length: 0`；`/_search` GET `no-store`；API 内容 60 命中 scannedFiles=340、名称 304（scannedFiles=340） |

## 全量验收与压测（lead 放入）

`run-all-summary.txt` 与 `perf-search.log` 已由 lead 在本轮（03:24 二进制）集成通过后重跑并覆盖：全量 `ALL LOCAL CHECKS PASSED` **274s**（功能集成 223.5s）、Rust 670/0/1、96 features/**10,943** assertions、1703 分支行、74 源码契约、doc links 全量时刻 3210、最终 3211、冒烟 7/0；`perf-search` 小根首条 4ms/总 52ms、5,200 行首条 5ms/总 162ms、abort 4ms、RSS 191.8MB；定向 BRW 409/0、证据 60/60、49 张。本目录 60/60 证据使用同一 03:24:42 二进制（generatedAt 03:25:35）。

## 原型 → 最终实现差异

- **原型**（[../prototype/README.md](../prototype/README.md)）：真实 release 服务 + Chrome，但把**真实文件组流拆平成行**，并将原型 DOM/样式/虚拟列表 JS **注入**真实搜索浮层；仅演示内容行布局、窗口化、追加不顶、注入恢复、注入失败行与移动端；未改生产代码；不覆盖名称窗口化、数据快照恢复、去限制、超限打开模式。原型是**确认前**方向：**默认选中首行**、行高 40px、未固定列宽、键盘提示为「↑↓ 选择 · Enter 打开/定位 · Esc 关闭」。
- **最终实现（复核 2）**：服务端内容范围直接发**行级 hit**；名称范围 item 不变；两范围固定行高窗口化（44/48、视口 ±6，**无选中行**）；数据快照恢复；去限制；超限打开模式；**仅显式 Enter/搜索按钮发起搜索**（输入/清空/切标签零请求、不中止旧流、旧结果保持 lastScope/lastQuery，下一次显式提交才 abort 并替换；恢复记录 Enter 仍搜索）；**无 ↑↓ 选中 / Enter 打开 / aria-activedescendant / 选中 CSS**；搜索按钮包住左侧放大镜；名称行长路径窗口 12/160（长查询 >160 首命中完整保留可扩展）与完整路径 title；键盘提示「Enter 搜索 · Esc 关闭」、空态新文案；内容固定三列 220/56/16 与 104/40/8；行高 44/48。
- 原型截图（9 张）保留为确认前方向图；最终 49 张截图与 60 项检查为本实现证据。

## 实现缺陷、断言修正与行为说明

- **真实实现缺陷**：本批最终实现（二进制 03:24:42）**未发现缺陷**。脚本首跑 56/60，4 个失败均为证据脚本/夹具口径问题，修正后复跑 60/60：
  1. **构建检查的 app.js 文案解码**：当前产物的搜索文案是**双层转义**（反斜杠被再转义一层：`uXXXX` 与 `xB7`）；旧解码只去掉一层，得到带残留反斜杠的 `搜`/`索` 从而误报缺少文案。改为按“一个或多个反斜杠 + u/x”解码后，`条匹配`、`按 Enter 或点击搜索图标`、`Enter 搜索 · Esc 关闭` 等全部命中，旧文案全部不存在。
  2. **长路径夹具的 token 长度**：`namewindowtoken` 为 **15** 字符（不是 16），文件总长 249（不是 250），窗口为 88..248；期望的 afterMark 应以常量推导而非手写 `slice(116,248)`。已改为由 `NAME_PATH_PREFIX/NAME_PATH_TOKEN` 推导并断言 `pathText` 长 162、`markIndex=13`。
  3. **完成恢复的窗口期望**：旧版有“选中行常驻”，完成恢复窗口是 5..29+选中 0（26 行，含 gs-opt-1）；复核 2 无选中，窗口 5..29 为 25 行、**不含 gs-opt-1**。断言改为“gs-opt-6 在、gs-opt-1 与 gs-opt-5 不在”，与无选中语义一致。
  4. **Enter 键的 CDP 文本**：`rawKeyDown` 缺少 `text: "\r"` 时，Chrome 会在此后让每个 CDP `mouseMoved` 阻塞约 5s（首个版本因此卡在搜索按钮场景且超时）；`pressEnter` 补上 `text: "\r"` / `unmodifiedText: "\r"` 后恢复毫秒级。这是证据脚本的 CDP 细节（集成测试同样携带 text），**不是产品缺陷**。
- **行为说明（复核 2）**：
  - 流式/完成/无结果时切换标签只改“下一次搜索参数”和空态/占位文案；旧结果（摘要、行、列表高度）保持上次真实搜索的范围与查询；流式中 active tab 可与旧结果范围暂时不一致（截图 42）。
  - 关闭/重开：暂停中的流在关闭时被 abort 并保存已收数据；恢复记录无选中、无 loading、无新请求；完成记录恢复保留 scrollTop/焦点；草稿、输入和标签不进入记录（截图 44）。
  - 恢复记录按 Enter 从 0 发起新搜索（不是打开某行）；行只能点击/原生链接打开（截图 45/29）。
  - 0 命中完成后切到名称标签：显示仍是内容无结果文案（lastScope=content），按 Enter 才发起名称搜索并显示名称无结果（检查 45）。
  - 搜索按钮空草稿点击/空 Enter 均不发起请求；Enter 与按钮都使用当前 input 的 trim 值；重试仍用当前 input + active tab。
  - 名称路径窗口：前 12 字符 + 最多 160 字符，首命中完整保留（170 字符查询时窗口扩展到 180）；CSS 在行内省略，长查询的 mark 起点在可视区（完整 mark 1328px 被行裁剪，不产生横向溢出）；标题/无障碍标签/链接保留完整路径。
  - 无选中后窗口严格等于视口 ±6：完成 3000 为 25 行、到底 19 行；名称完成 19/25/19；恢复时 loading 行隐藏使 body 变高，窗口 +1 行（35 条中断恢复 25→26；30 条名称中断 24→25）；`scrollTop` 采用非贴底位置（300/500/6600）避免夹取。
- **证据脚本修正（非生产缺陷）**：源码高亮断言读取页面文本；等待以可观测摘要/行/DOM + double-rAF 为准；大窗口滚动用 `scrollTop` 赋值触发真实 scroll（追加不顶用真实滚轮）；暂停流期间不调用 `set()` 以免提前交付一行；空态/草稿用真实键盘 Backspace 清空。

## 已知边界与未覆盖项

- 本证据脚本未运行全量 `tests/run-all.sh`；`run-all-summary.txt` 与 `perf-search.log` 已由 lead 在本轮（03:24 二进制）重跑后覆盖（数字见上文与 final 文件）。
- **全量首轮失败/修复（lead）**：`unit_ui` 旧搜索 token 黑名单命中新按钮 class 中的 `search-submit`（`gs-search-submit`）；未放宽黑名单，class 改名 `gs-submit`（行为不变），同步测试/证据/文档后全量复跑全绿；证据在 03:24:42 二进制同源重跑 60/60。
- 本目录的性能/DOM/堆数据是 **340 文件**根、3000 行单文件、2.24MB 大文件与 304 名称结果的实测，不是仓库根级压测；仓库根级/5,200 文件流式、中断、RSS 数据见 lead 覆盖后的 `perf-search.log` 与报告。`Runtime.getHeapUsage` 是渲染进程 V8 堆，含背景目录页与结果渲染，不等于单结果集内存。
- 未直接测量“中断后服务端停止扫描的延迟/CPU”；仅记录客户端 abort、reader 取消、无后续命中渲染，以及 abort 后未探针流完整成功（服务端健康）。
- 无并行扫描（逐文件顺序流式）；未覆盖 IME（组合输入中的 Enter）、深色/多色板、屏幕阅读器树；轻量源码页按设计不支持 `#L` 定位（超限行只打开文件顶部/普通打开）。
- 固定三列仅在桌面 1440 与移动 390 两个视口断言（≤600px 走移动变量）；长路径窗口只在文件行验证（目录行使用同一 `appendNamePath`，未单独加长目录名夹具）；长查询 >160 只验证名称范围。
- 标签的键盘 `ArrowLeft/ArrowRight` 切换未单独用 CDP 验证（点击标签已覆盖）；搜索按钮的 hover 视觉与 focus-visible 仅以计算样式/既定 CSS/截图佐证；空态与无结果时 foot 提示隐藏（既有设计）。
- 应用内部跳转是客户端路由（同一 JS 上下文），探针状态跨页面保留；探针 `sessionStorage` 镜像在读取后清除，应用本身不使用该键。整页刷新不保留搜索记录（规范约定）。
- 本证据脚本可重复运行；每轮生成新的检查结果与 49 张截图（覆盖同名文件），使用随机端口与临时根，不写仓库其它位置。
