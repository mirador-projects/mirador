# 最终实现证据：可见「搜索」按钮 + 标签页分开/切换中止 + 显式提交 + 无键盘选行 + 长文件名路径窗口 + 行级流式/窗口化/去限制/超限打开模式（2027-01-01 复核 3）

真实 `target/release/mirador`（2027-01-01 **03:47:08** 重建；含用户复核 3：搜索框输入右侧新增**可见「搜索」按钮** `.gs-submit-text`（`action primary gs-submit-text`、`type=button`、`data-gs-submit-text`、文字「搜索」，桌面高 40、移动 44），与 Enter、左侧放大镜 `.gs-submit` 共用同一提交、空词零请求、点击后焦点回输入；空态文案改为「输入关键词，按 Enter 或点击搜索，搜索文件名或目录名。/ …搜索文件内容。」；**标签页分开 + 切换终止搜索**：流式中切标签立即 abort、丢弃 partial、不缓存；settled 页按标签缓存，切回同 query 恢复该页自身结果（无请求、无选中、scrollTop 保持），query 不匹配显示该页空态并保留草稿；输入/清空仍零请求、不中止当前流、不清当前结果；新搜索清当前页缓存并替换；关闭只保留最后真实 settled、其他页缓存不跨关闭。复核 2 的显式提交/无键盘选行/长路径窗口 12/160/固定三列/行级流式/窗口化/去限制/`locate:false` 超限打开模式保留） + 真实 Chrome（`tests/support/harness.mjs`）；所有根均为 [build.mjs](build.mjs) 运行期生成的真实临时目录；**无 DOM 注入、无伪造事件**。探针见 [flow-probe.js](flow-probe.js)，原始检查数据见 [stream-check.json](stream-check.json)。

**结果：`70/70 checks passed; 61 screenshots`**（退出码 0；`generatedAt` 2027-01-01 03:55:10 +08，二进制 mtime 03:47:08 晚于最新源码 `web/src/global-search/index.ts` 03:43:48、`view.ts` 03:45:57、`search.css` 03:37:21）。61 张截图 = **桌面 1440×900 56 张 + 移动 390×844 5 张**（`24-name-long-path-mobile.png`、`25-name-long-query-mobile.png`、`48-fixed-columns-mobile.png`、`49-mobile-streaming.png`、`52-mobile-search-buttons.png`）。本轮实现**未发现真实缺陷**；脚本前两次运行 64/70、68/70 的失败均为证据脚本断言口径问题（见“实现缺陷、断言修正与行为说明”），修正后 70/70。

运行：

```bash
node docs/testing/evidence/2027-01-01/search-line-streaming/final/build.mjs
```

> 前置：`target/release/mirador` 必须不早于搜索相关源文件（`src/server/search.rs`、`src/server/search/*.rs`、`web/src/global-search/*.ts`、`web/src/styles/search.css`）且包含复核 3 的可见「搜索」按钮/切标签中止/per-tab 缓存；否则第 1 项构建检查失败（请先 `cargo build --release --locked`）。需要本机 Chrome/Chromium（`CHROME` 可指定）。脚本可重复运行；每轮覆盖 `stream-check.json` 与 61 张同名 png；临时根/配置/随机端口在 `finally` 清理。

## 目录与产物

| 文件 | 说明 |
|---|---|
| [build.mjs](build.mjs) | 真实服务 + 真实 Chrome 的 70 项检查与 61 张截图；失败退出非零 |
| [flow-probe.js](flow-probe.js) | 仅包装 `window.fetch` 对 `/_search` 的调用：真实请求、真实 NDJSON 字节，只控制交付节奏（命中 N 条后暂停 / `advanceTo` / `releaseAll` / `cutAfterHits` 在 `done` 前截断）；不改写事件、不伪造 `done`、不注入 DOM |
| [stream-check.json](stream-check.json) | 70 项检查（名称/通过/明细）、实测数据（`data`）、61 张截图尺寸与字节数 |
| `01..61-*.png` | 桌面 1440×900（56 张）+ 移动端 390×844（5 张：`24`、`25`、`48`、`49`、`52`）；见下截图清单 |
| `run-all-summary.txt` | lead 已覆盖的本轮全量验收摘要（03:47:08 二进制）：`ALL LOCAL CHECKS PASSED`、**277s**（功能集成 223.1s）、Rust 670/0/1、96 features/**10,967** assertions、**1703** 分支行、74 contracts、doc links 全量时刻 3236；定向 BRW 433/0、证据 70/70、61 张 |
| `perf-search.log` | lead 已覆盖的本轮压测日志（03:47 二进制）：小根首条 4ms/总 50ms；5,200 行首条 3ms/总 159ms；中断 3ms；RSS 191.4MB |

上级目录：[../README.md](../README.md)（批次索引）、[../copy-checklist.md](../copy-checklist.md)（确认后文案清单，含复核 3 文案对照）、[../prototype/](../prototype/README.md)（确认前原型归档）。

## 数据根与服务器

根与服务器由 `build.mjs` 生成并启动，运行后删除，仓库不提交大数据：

- **main-root**（**340** 个普通文件，`--max-preview` 默认 20M，server `line-main`）：
  - `a-01.txt`..`a-30.txt`：各 2 行 `needle`（60 行命中；walk 顺序、文件内行号升序；首命中 `/a-01.txt#L1C1-6`，末命中 `/a-30.txt#L2C1-6`）。
  - `bulk-lines.txt`：3000 行 `bulkmark`（窗口化大结果；href `#L<n>C1-8`）。
  - `many-lines.txt`：260 行 `manytoken`（> 旧 200 行上限；href `#L<n>C1-9`）。
  - `long-query.txt`：一行 `prefix {130 字符查询} suffix`（144 字符；href `#L1C8-137`）。
  - `large/big-above-2m.txt`：**2,240,740 字节**（> 2 MiB）；第 1 行 `bigtoken begins the large file`；第 2..28001 行为 80 字节填充行；第 **28002** 行为 `'p'×300 + bigtoken + 'q'×400` = **708 字符**（命中 span 0 基 300..308 → `#L28002C301-308`，`locate:true`）。查询 **`big`** 同时命中内容（行 1 + 行 28002 → **2 条 flat 行**）与名称（`large/big-above-2m.txt` → **1 条名称行**），用于验证同名查询下两页结果分离。
  - `a-short-name.txt`（1000 行；行 1/250/1000 为 `coltoken at line N`）与 `very-long-file-name-that-should-truncate-with-ellipsis-in-the-fixed-file-column.txt`（1 行 `coltoken long file name line`）：固定三列夹具；查询 `coltoken` 共 4 行命中。
  - **长路径窗口夹具（复核 2 新增）**：
    - `namewindow-` + `a`×89 + `namewindowtoken` + `b`×130 + `.txt` = **249 字符**（token 15 字符，位于索引 100..115；查询 `namewindowtoken` 命中 1 个文件；路径窗口 88..248 → 前后 `…`、命中前 12 字符）。
    - `name-long-` + `q`×170 + `.txt` = **184 字符**（查询 `q`×170（170 字符 > 160）命中索引 10..179；路径窗口从 0 开始、首命中完整保留并扩展到 180，末尾 `…`）。
  - `result-001.txt`..`result-300.txt` + `result/summary.txt` + `result-archive/log.txt` + 目录 `result/`、`result-archive/`：名称查询 `result` 共 **304** 条结果。
- **small-root**（2 文件：`docs/readme.md`、`notes.txt`，server `line-small`）：0 命中流式 / 无结果 / 整块失败 / 重试。
- **over-root**（`oversized.txt` 383 字节、`small.txt` 21 字节；server `line-over` 带 `--max-preview 300`；server `line-over0` 带 `--max-preview 0`）：超限 `locate:false` 与不限制对照。

## 采集方式、探针边界与断言说明

- **真实服务/数据**：真实 `mirador run` 实例、真实 HTTP、真实 `application/x-ndjson`；未探针 API 数据由 Node `fetch` 直接读取真实响应（检查 2–9）。
- **真实 Chrome 与显式提交**：CDP `Input.dispatchMouseEvent`（真实点击/滚轮）、`Input.dispatchKeyEvent`（ArrowDown/ArrowUp/**Enter**/Escape）、`Input.insertText`（输入查询）。**搜索只由真实的 Enter 键、对右侧 `.gs-submit-text`（可见「搜索」）或对左侧 `.gs-submit`（放大镜图标）的真实点击发起**；输入、全选+Backspace 清空、点击标签都是真实输入/点击，并断言**零请求**。Enter 的 `rawKeyDown` 携带 `text: "\r"`（真实按键字符；同时避免 Chrome 在缺少 `text` 的 Enter 后让后续 CDP `mouseMoved` 阻塞约 5s 的怪癖）。未用 `element.click()` 或 DOM 注入。
- **流控探针**：[flow-probe.js](flow-probe.js) 只包装 `window.fetch` 的 `/_search`：先调用真实接口拿到真实 NDJSON，再控制原始字节行交付时机；`pauseAtHits`/`advanceTo` 只暂停/放行，`cutAfterHits` 在读够 N 条命中后于下一条 `hit`/`done` 前关闭响应（**缺 `done`**，客户端按实现判失败）。不重写任何事件、不伪造 `done`/`error`、不注入 DOM。诊断镜像到 `sessionStorage['__mirador_line_search_flow_archive__']`（应用跳转是客户端路由，镜像用于跨页面读取），脚本读取后清除；应用本身不使用该 key。
- **标签页断言（复核 3）**：内容流在探针暂停于 5 条命中时切换标签 → 旧请求 `aborted=true`、`deliveredAtAbort=5`、`readerCancelled=true`、`done=false`、`paused=false`；目标页空态（草稿保留、0 行、无摘要/无 loading、无选中、无请求）；切回不复活（旧 partial 不渲染、无 loading、请求仍 1）。已 settled 页切走 → 缓存（无新请求）；切回且缓存 query 与当前 trim 草稿相等 → 恢复该页自身数据与 `scrollTop`（无请求、无选中、无 loading）；不相等 → 该页空态并保留草稿。`big` 同 query 下内容 2 条 flat 行 / 名称 1 条名称行分别恢复；草稿 + 切空页关闭后重开只恢复最后真实 settled（名称 `result` 304），其他页缓存不跨关闭。
- **暂停/唤醒语义（脚本注意）**：`set()/advanceTo()/releaseAll()` 会唤醒暂停中的流并让它再交付一行后按新目标重新暂停；因此“草稿/切标签”阶段**不调用** `set`，保持 pause 目标不变：流式中切标签时旧流在恰好 5 条命中处被 abort（`deliveredAtAbort=5`），下一次显式 Enter 从 0 发起新流。
- **窗口断言**：按真实 `--gs-flat-row-h`（44/48）、`.gs-body.scrollTop/clientHeight` 计算期望窗口 `[floor(scrollTop/rowH)-6, min(total, ceil((scrollTop+clientHeight)/rowH)+6))`；**没有选中行**，窗口不追加任何额外行。断言实际渲染行索引集合与期望严格相等、`listHeight=total×44`、`style.top=index×44`、行高 44（移动 48）、DOM 只含窗口行。
- **无选中断言**：`selectedId=null`、`aria-activedescendant` 属性不存在、`[aria-selected="true"]` 行数为 0、`[aria-activedescendant]` 元素数为 0、所有行 `aria-selected=false`、行背景全部为透明（无选中高亮）；ArrowDown/ArrowUp 后窗口/滚动/背景/请求数都不变。
- **堆**：CDP `Runtime.getHeapUsage`（`usedSize`，单位 MB；含页面/背景目录列表与结果渲染的 V8 堆）。**时间**：未探针流用 Node `fetch` 计时；UI 流式用探针 `performance.now()` 时间戳（`startedAt/firstHitAt/doneAt`），受暂停/放行控制，不代表无探针全量耗时。
- **背景 DOM**：页面背后目录列表本身约 5,650–5,730 个节点，故 DOM 约束同时记录 `.gs-body *`（109–151）、`.gs-results *`（116–157）与全页总数（约 5,656–5,730）；窗口化结论以 `.gs-body`/`.gs-results` 与渲染行数为准。
- **app.js 文案解码**：当前产物中搜索文案是双层转义（反斜杠被再转义一层：`uXXXX` 与 `xB7`）；检查先按“一个或多个反斜杠 + u/x”解码再断言新文案存在（`按 Enter 或点击搜索，`、`gs-submit-text`、`Enter 搜索 · Esc 关闭`、`gs-flat-row` 等）、旧文案不存在（`按 Enter 或点击搜索图标`、`↑↓`、`Enter 打开`、`Enter 定位`、`输入关键词，搜索`、`展开全部`、`仅显示前`、`已显示`、`正在加载更多`）。

## 截图清单（61 张；56 桌面 1440×900 + 5 移动 390×844：`24`、`25`、`48`、`49`、`52`）

| 文件 | 覆盖 |
|---|---|
| [01-empty-name.png](01-empty-name.png) | **空态（名称，复核 3）**：新文案「输入关键词，按 Enter 或点击搜索，搜索文件名或目录名。」；左侧放大镜 `.gs-submit` + 右侧蓝色「搜索」`.gs-submit-text` 两个可见提交按钮；无结果/无行、foot 提示隐藏、无请求 |
| [02-empty-content.png](02-empty-content.png) | **空态（内容，复核 3）**：新文案「输入关键词，按 Enter 或点击搜索，搜索文件内容。」；双按钮保留；切到内容标签不发起请求 |
| [03-search-button-submit.png](03-search-button-submit.png) | **可见「搜索」按钮提交（复核 3）**：输入 `needle` 后点击右侧 `.gs-submit-text` → 请求 1（needle/content）暂停 2 命中、`已找到 2 条匹配` + loading、2 行、listHeight 88px、焦点仍在输入框、foot `Enter 搜索 · Esc 关闭`；点击前输入 0 请求、空点击 0 请求；无选中行 |
| [04-content-flat-streaming.png](04-content-flat-streaming.png) | 内容 flat 流式中 3 条：`已找到 3 条匹配`；左片段（`needle` 黄底 mark）/右 `a-01.txt  1`；44px 行 + 1px 分隔线；固定三列；无选中；底部 loading 行；foot 提示 |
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
| [15-name-streaming.png](15-name-streaming.png) | 名称范围流式 20 条：`已找到 20 个结果`；文件夹 `result/` 在前、文件 `result-001.txt`…；窗口 0..17（18 行）、无选中；无分组/右侧列；loading 行；foot 提示 |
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
| [30-restored-after-click-jump.png](30-restored-after-click-jump.png) | 跳转后重开恢复：背景 a-02.txt；5 行、`已找到 5 条匹配`、无选中/无 aria-activedescendant、无 loading 行、无新请求；Enter 仍会重搜（见 46） |
| [31-restored-interrupted-scroll.png](31-restored-interrupted-scroll.png) | 内容中断恢复（35 行、scrollTop 300）：`已找到 35 条匹配`、无选中、窗口 0..25 共 26 行（关闭前 25 行：loading 行隐藏使 body 变高） |
| [32-restored-completed-scroll.png](32-restored-completed-scroll.png) | 内容完成恢复（60 行、scrollTop 500）：`找到 60 条匹配`、窗口 5..29 共 25 行、无选中、无 loading、无新请求 |
| [33-zero-streaming.png](33-zero-streaming.png) | 0 命中流式中：`已找到 0 条匹配` + loading 行；无无结果文案/无行/无整块状态 |
| [34-zero-no-results.png](34-zero-no-results.png) | 0 命中完成（内容）：`没有找到匹配的内容。`、foot 隐藏；切到名称标签**不发起请求、显示名称空态**（草稿保留，见 35 前一步） |
| [35-name-no-results.png](35-name-no-results.png) | 0 命中完成（名称）：切到名称后按 Enter 才发起名称搜索（请求 2）→ `没有找到匹配的文件或目录。` |
| [36-zero-failure.png](36-zero-failure.png) | 0 命中整块失败：`搜索失败，请重试。` + `重试`（`.gs-state-error`） |
| [37-zero-retry-streaming.png](37-zero-retry-streaming.png) | 0 命中重试：`已找到 0 条匹配` + loading 行（新请求 id 4，从头开始） |
| [38-zero-retry-done.png](38-zero-retry-done.png) | 0 命中重试完成：`没有找到匹配的内容。` |
| [39-locate-false-rows.png](39-locate-false-rows.png) | `--max-preview=300`：oversized.txt 两行（行 1/3）+ small.txt 行 1；超限行 href 为普通文件页（无 #L）；无选中 |
| [40-locate-false-lightweight-top.png](40-locate-false-lightweight-top.png) | 点击超限行打开 `/oversized.txt`（无 hash）：轻量源码页顶部、`data-source-lite=1`、轻量提示、无范围高亮/无 `#L` 锚点、scrollTop 0 |
| [41-locate-true-small-highlight.png](41-locate-true-small-highlight.png) | 点击未超限行打开 `/small.txt#L1C1-9`：21px 命中盒（宽 70px）+ 21px 整行蓝带对齐 `#L1` |
| [42-streaming-tab-switch-aborts.png](42-streaming-tab-switch-aborts.png) | **流式中切标签立即中止（复核 3）**：内容流暂停在 5 条（`已找到 5 条匹配`、5 行）；草稿改为 `result`、清空再输入 `result` 后切到「名称」→ 旧请求 `aborted=true / deliveredAtAbort=5 / readerCancelled=true / done=false`；5 行 partial 被丢弃；名称页空态（草稿 `result`、0 行、无摘要、无 loading、foot 隐藏、无选中、无请求） |
| [43-tab-switch-back-no-revive.png](43-tab-switch-back-no-revive.png) | **切回不复活（复核 3）**：切回「内容」→ 空态（内容新文案）、草稿 `result` 保留、0 行、无 loading、旧请求仍 aborted/`deliveredHits=5`、`allSearchCalls=1`、无新请求 |
| [44-after-abort-new-search.png](44-after-abort-new-search.png) | **中止后下一次显式搜索从头开始（复核 3）**：输入 `needle` + Enter → 请求 2（needle/content）从 0 暂停 5 → `已找到 5 条匹配`、5 行、listHeight 220px；放行后 `找到 60 条匹配`、19 行；旧请求保持 aborted |
| [45-settled-switch-name-empty.png](45-settled-switch-name-empty.png) | **settled 切标签缓存 + 目标空态（复核 3）**：内容 `needle` 完成 60 条（scrollTop 500、25 行）后切「名称」→ 内容页缓存；名称无缓存 → 名称空态 + 草稿 `needle`、0 行、无旧内容行、无请求、无选中 |
| [46-enter-always-searches.png](46-enter-always-searches.png) | 60 条内容结果完成后 ArrowDown/ArrowUp 无任何选中，再按 Enter 仍只发起搜索：`已找到 0 条匹配` + loading、0 行、无导航、无选中 |
| [47-fixed-columns-desktop.png](47-fixed-columns-desktop.png) | 固定三列（桌面 1440）：`coltoken` 4 行；三轨 `1fr / 220px / 56px`、gap 16px；长名截断、行号 1/250/1000 完整；无选中 |
| [48-fixed-columns-mobile.png](48-fixed-columns-mobile.png) | 固定三列（移动 390）：三轨 `1fr / 104px / 40px`、gap 8px、行高 48px；长名截断、行号 1/250/1000 完整；无选中；无横向溢出 |
| [49-mobile-streaming.png](49-mobile-streaming.png) | 移动端 390×844：`已找到 2 条匹配`；行高 48px；片段+文件名/行号；无选中；底部 loading 行；无横向溢出；foot 隐藏 |
| [50-settled-content-restored.png](50-settled-content-restored.png) | **切回同 query 页恢复（复核 3）**：切回「内容」→ 恢复自身缓存（`找到 60 条匹配`、scrollTop 500、窗口 5..29 共 25 行、listHeight 2640px、无 loading、无选中、无新请求、gs-opt-6 在/gs-opt-1 不在） |
| [51-search-icon-button.png](51-search-icon-button.png) | **左侧放大镜按钮仍可提交（复核 3）**：内容 60 条时清空输入（60 结果保持、0 请求）→ 重输 `needle` → 点击 `.gs-submit` → 请求 2 暂停 2 命中、`已找到 2 条匹配`、2 行、焦点在输入框；放行后 60 |
| [52-mobile-search-buttons.png](52-mobile-search-buttons.png) | **移动 390 按钮（复核 3）**：可见「搜索」按钮高 44px（padding 0 16）、左侧图标按钮 40px、两按钮位于 `.gs-field` 内并分居输入框两侧；新空态文案；无横向溢出 |
| [53-name-big-result.png](53-name-big-result.png) | **两页结果分离 —— 名称（复核 3）**：`big` 在名称范围 → `找到 1 个结果`、1 条名称行 `large/big-above-2m.txt`（draft 图标、父目录定位 `/large/`、title 完整路径）；此前输入 `big` 时内容页 60 条结果保持、0 请求 |
| [54-content-big-restored.png](54-content-big-restored.png) | **两页结果分离 —— 内容恢复（复核 3）**：切回「内容」→ 恢复内容页 `big` 的 2 条 flat 行（`找到 2 条匹配`、`#L1C1-3` 与 `#L28002C301-303`、listHeight 88px、无名称行、无请求） |
| [55-name-big-restored.png](55-name-big-restored.png) | **两页结果分离 —— 名称恢复（复核 3）**：再切「名称」→ 恢复名称页 `big` 的 1 条名称行（`找到 1 个结果`、44px、无内容行、无请求、`allSearchCalls=3`） |
| [56-query-mismatch-empty.png](56-query-mismatch-empty.png) | **草稿不匹配 → 目标页空态（复核 3）**：内容 60 条（scrollTop 500、25 行）→ 草稿改 `result`（当前结果保持、0 请求）→ 切名称（名称空态）→ 切回内容：缓存 query `needle` ≠ 草稿 `result` → 内容空态 + 草稿保留、0 行、无请求 |
| [57-content-result-no-results.png](57-content-result-no-results.png) | **新搜索清当前页缓存（复核 3）**：内容草稿 `result` + Enter → 新请求 2（result/content）从 0 完成 0 命中 → 内容无结果（`没有找到匹配的内容。`、0 行、无摘要、foot 隐藏） |
| [58-name-304-restored.png](58-name-304-restored.png) | **名称 `result` 304 结果（复核 3）**：切「名称」→ 空态（无缓存）→ Enter → 请求 3（result/name）→ `找到 304 个结果`、19 行、无选中；随后切回内容恢复缓存的无结果、再切名称恢复 304（均无新请求） |
| [59-draft-tab-before-close.png](59-draft-tab-before-close.png) | **草稿 + 切空页（关闭前，复核 3）**：名称 304 恢复后草稿改 `draft-query`（304 结果/19 行保持、0 请求）→ 切「内容」→ 空态 + 草稿 `draft-query`、0 行、请求仍 3 |
| [60-reopened-last-settled.png](60-reopened-last-settled.png) | **关闭重开只恢复最后真实 settled（复核 3）**：空页 + 草稿关闭后重开 → 恢复「名称 / `result` / `找到 304 个结果` / 19 行 / 13376px / 无选中 / 焦点输入」；草稿与标签未覆盖记录、无新请求 |
| [61-after-reopen-content-empty.png](61-after-reopen-content-empty.png) | **其他页缓存不跨关闭（复核 3）**：重开后切「内容」→ 空态 + 草稿 `result`、0 行（关闭前的缓存页不恢复），仅最后真实 settled 的名称页恢复；无新请求 |

## 检查项（70/70）

1. build: release binary is newer than the search sources and serves the visible-搜索 + per-tab frontend (.gs-submit-text, new copy) + NDJSON endpoint
2. API content needle: 60 line hits in walk+line order, full text, #L<n>C1-6 hrefs, locate=true, no file-group fields
3. API name result: 304 ranked rows (folders first by tier/depth/path), unchanged name item shape, no line hits
4. API limits (per-file lines): bulkmark streams all 3000 matching lines of one file (old 200-line cap removed)
5. API limits (per-file lines): manytoken streams 260 lines (201..260 present; old 200-line cap removed)
6. API limits (big file + long line): >2MiB file is scanned, match after 2 MiB keeps the full 708-char line and #L28002C301-308, locate=true
7. API limits (query length): a 130-char query is accepted and matches long-query.txt line 1 with #L1C8-137 (old 100-char limit removed)
8. API --max-preview=300: oversized.txt rows get locate=false and plain file href (no #L), small.txt keeps #L1C1-9 locate=true
9. API --max-preview=0: no limit — oversized.txt rows keep locate=true and #L hrefs
10. empty state: copy asks for Enter or clicking 搜索; foot hint hidden; both submit buttons present (left .gs-submit icon + right .gs-submit-text 搜索); empty tab switch starts nothing; no old copy
11. visible 搜索 button: .gs-submit-text is action primary, type=button, data-gs-submit-text, text 搜索, right of the input, 40px tall (padding 0 18), inside .gs-field; left .gs-submit icon button stays 32×40 with search icon/aria/title
12. empty draft: clicking the left icon, clicking the visible 搜索 button and pressing Enter all start zero requests and keep focus in the input
13. clicking the visible 搜索 button submits the trimmed draft (needle/content paused at 2) with focus kept in the input; typing alone sent no request; empty click sent none
14. the left magnifier .gs-submit still submits (request 2, needle/content paused at 2); clearing the input while 60 results are shown starts no request and keeps the current 60 results
15. mobile 390: the visible 搜索 button is 44px tall (padding 0 16), the left icon button stays 40px, both sit inside the field around the input, empty copy is the new one, no horizontal overflow
16. typing, clearing and re-typing never search, abort the running stream or clear the current results
17. switching tabs while a stream is running aborts it immediately, discards the partial rows and shows the target tab empty state (draft kept, no request)
18. switching back after an aborted stream does not revive the partial rows: the content tab is empty with the draft kept, no request and no loading
19. after an aborted stream the next explicit Enter starts a brand-new request from zero (old request stays aborted; 5 → 60 results)
20. switching away from a settled content page caches it and shows the target tab empty state (draft kept, no request, no old content rows)
21. switching back to the same-query tab restores that tab own cached results without a request (content 60 rows at scrollTop 500, 25 rows, no loading, no selection)
22. each tab keeps its own results for the same query: content big (2 flat rows) and 名称 big (1 big-above-2m.txt name row) restore separately with no new request
23. typing a new draft keeps the current results and never searches or aborts; switching tabs with a changed draft does not match the cached page — the target tab shows its empty state with the draft kept
24. a new search clears the current page cache and replaces it; per-tab caches keep 内容 no-results and 名称 304 results apart (same query result, no requests on switching)
25. closing on an empty page with an unsubmitted draft restores the last real settled search; other tab caches do not survive close
26. Enter always submits a search; there is no keyboard row selection or Enter-opens-row path
27. content flat stream: 已找到 3 条匹配, one row per matched line with left snippet (mark) + right file name/line number, 44px rows with 1px separator, fixed three columns, no groups/expand/stop/whole-block loading, no selected row, new foot hint
28. content stream: fixed bottom loading row (spinner + 正在搜索…) sits after .gs-body and before .gs-foot while counts rise; no retry/stop button visible
29. content stream grows 已找到 3 → 已找到 6 条匹配; rows append in walk/line order at scrollTop 0 and no hit is selected (no aria-activedescendant / aria-selected=true)
30. append (40 → 50 hits): scrollTop stays 260, rendered rows/ids/positions are untouched (no selected row), list height + summary grow, loading row does not move
31. append: scrolling down reveals the new rows at the end (gs-opt-50 = a-25.txt line 2); window is viewport ±6 only and no row is selected
32. natural end: 找到 60 条匹配, loading row hides, no pagination/expand copy or old nodes, list height = 60 × 44, scroll position did not jump on completion
33. windowed large result (streaming 1200/3000, no selected row): only viewport ±6 rows exist in DOM — rows 0..17, 18 options, small DOM, list height = 1200 × 44, selectedId/active empty
34. windowing follows scroll: at scrollTop 26400 only rows 594..617 render (24 rows, no selected row); gs-opt-601 is bulk-lines.txt line 601
35. append while scrolled (1200 → 2200 hits): scrollTop 26400 and rendered rows stay identical, list height 96800 and summary 已找到 2200 条匹配 grow, loading row stays fixed
36. windowed large result done (3000 matches, no selection): 找到 3000 条匹配, loading hides (body grows by one row), mid-scroll window stays 594..618 (25 rows), list height 132000, DOM remains bounded
37. windowing at the bottom (no selection): only rows 2981..2999 render; gs-opt-3000 is bulk-lines.txt line 3000 and nothing is selected
38. keyboard on a windowed list: ArrowDown/ArrowUp never select, never scroll and never start a request — 19 rows stay at the bottom (2981..2999) with no aria-activedescendant
39. big file UI: >2MiB file yields 2 rows; the line after 2 MiB shows a display window with … and the hit mark, while href/aria/title locate the full source line
40. long query UI: 130-char query accepted with no input maxlength; single row shows the complete 144-char line, a 130-char mark and href #L1C8-137
41. name stream: windowed folder/file rows (no .gs-group/.gs-section wrappers, no selected row) — 已找到 20 个结果, folder row first with folder icon + trailing slash, file rows with draft icon + highlighted path + full-path title, no right meta, loading row visible, new foot hint
42. name done windowed (304 results, no selection): 找到 304 个结果, list height 304 × 44, DOM stays ≤19/25/19 rows at top/mid/bottom, folder/file visuals unchanged, tail order result-archive → log → result/summary.txt
43. name restore (completed): reopened record rebuilds from data as a window (25 rows at scrollTop 6600), keeps 找到 304 个结果, scrollTop and focus, no selected row and no new _search request
44. name restore (interrupted): 已找到 30 个结果 without loading row; scrollTop 500, window grows from 24 to 25 rows when the loading row hides, no selected row, focus restored; no new request
45. name scope parent locate: clicking the folder row closes the overlay and locates/highlights result/ in the parent directory (unchanged)
46. name long path window (desktop): 12 chars before the first match, 160-char window with leading/trailing …, mark visible inside the path, full path in title/aria/href
47. name long query (>160) window (desktop): first match kept whole and the window extends past 160; mark starts inside the visible path, title/aria/href hold the full path
48. name long row parent locate: clicking the long-named file row closes the overlay and returns to the parent directory with that file row highlighted
49. name long path window (mobile 390): same 12/160 window, mark visible, full-path title, no horizontal overflow
50. name long query (>160) window (mobile 390): first match kept whole and visible at the left, full-path title, no horizontal overflow
51. partial failure (stream cut after 4 hits, no done): 4 rows kept as 已找到 4 条匹配 with bottom error icon + 搜索失败，请重试。 + 重试 (visible), no whole-block failure, no selected row
52. retry: rows/list clear, count returns to 已找到 0 条匹配, loading row returns and a new same-query/same-scope request starts from zero
53. retry completes: 找到 60 条匹配, windowed rows render from the same data order (row 60 = a-30.txt line 2), loading hides, new request done
54. zero-hit stream: 已找到 0 条匹配 + loading row; no no-results copy, no rows, no whole-block state
55. zero-hit completion: content shows 没有找到匹配的内容。 and name shows 没有找到匹配的文件或目录。 with foot hidden and no summary/loading row (switching to 名称 shows its empty state; Enter runs the name search)
56. zero-hit failure: whole-block 搜索失败，请重试。/重试; retry restarts from 已找到 0 条匹配 + loading row and completes to the content no-results copy
57. click interrupt: a real click on row gs-opt-3 (a-02.txt line 1) — with no keyboard selection — closes the overlay, navigates to /a-02.txt#L1C1-6, aborts the fetch signal, cancels the reader and delivers no further hits
58. jump target: source page shows the 21px match box and 21px row band for #L1C1-6, aligned with the #L1 line anchor; page text contains the clicked line
59. server health after abort: a subsequent unprobed stream still completes with 60 hits + done
60. restore after jump (content): reopened interrupted record has 5 rows, 已找到 5 条匹配, no loading row, no selected row and no aria-activedescendant, same scrollTop and focus; no new _search request
61. restore (interrupted content, scroll): no selected row before or after; 已找到 35 条匹配 with no loading row; scrollTop 300; window grows from 25 to 26 rows when the loading row hides; no new request
62. restore (completed content): reopened record shows 找到 60 条匹配, window at scrollTop 500 (25 rows), no selected row/aria-activedescendant, focus restored, no loading row and no new _search request
63. --max-preview=300 rows: oversized.txt rows carry locate:false aria/title copy (仅打开文件 / 文件过大，仅打开文件) and a plain file href without #L; small.txt row keeps #L1C1-9 with 第 1 行 copy
64. over --max-preview click: opens /oversized.txt with no hash, lightweight source page (data-source-lite=1 + notice) at the top, no range highlight and no #L anchors
65. under --max-preview row click: opens /small.txt#L1C1-9 with the 21px match box and 21px row band aligned to #L1
66. fixed columns (desktop 1440): 3 tracks 1fr / 220px / 56px with 16px gaps, .gs-meta display:contents, snippet in plain 13/20 ellipsis, file name right-aligned ellipsis, line number right-aligned tabular; same column edges for short/long names and lines 1/250/1000 (long name truncated, title = full path)
67. ArrowDown/ArrowUp never select a row and change no column geometry — no aria-activedescendant, no aria-selected=true, idle row backgrounds, identical file/line/snippet rects and grid tracks on desktop
68. fixed columns (mobile 390): 3 tracks 1fr / 104px / 40px with 8px gaps, 48px rows, no horizontal overflow; long name truncated with full-path title, lines 1/250/1000 fit the 40px column, no selected row and no geometry change after ArrowDown
69. mobile 390: content flat rows are 48px tall with snippet + file/line meta, bottom loading row visible, no horizontal overflow, no stop button, no selected row
70. screenshots: 61 PNGs — 56 desktop 1440×900, 5 mobile 390×844

## 用户复核 3：可见「搜索」按钮 + 标签页分开/切换中止（行为与不变量）

- **可见「搜索」按钮（新增）**：`.gs-submit-text` 位于输入框右侧、`.gs-field` 内，是 `button[type=button]`，class `action primary gs-submit-text`、`data-gs-submit-text`、文字「搜索」、无 `aria-label`/`title`；桌面 `65.89×39.93`（高 40、padding 0 18）、移动 `62×44`（高 44、padding 0 16）；背景主色 `rgb(35,100,136)`、白字、`fontWeight 500`、圆角 9999px、无子节点。左侧放大镜 `.gs-submit` 保留：`button[type=button]`、`aria-label/title=搜索`、`data-gs-search`、热区 `31.95×39.93`（32×40）、图标 `19.97×19.97`（20×20）、输入框左侧、透明背景、`cursor:pointer`、1 个 SPAN 子节点。证据：检查 11/15；截图 01/02/52。
- **三个提交入口共用同一路径**：Enter、可见「搜索」按钮、左侧放大镜图标都走 `submitSearch`：使用 trim 后的草稿与当前标签；**空草稿三者均零请求**，且点击后焦点回到输入框；输入本身不发起请求；「重试」仍保留为从头重来当前查询/范围。证据：检查 12/13/14；截图 01/02/03/51。
- **空态文案改写**：名称「输入关键词，按 Enter 或点击搜索，搜索文件名或目录名。」、内容「输入关键词，按 Enter 或点击搜索，搜索文件内容。」；旧句「按 Enter 或点击搜索图标」不再出现；空态/无结果时 foot 仍隐藏但文案为「Enter 搜索 · Esc 关闭」；空态切标签零请求。证据：检查 10；截图 01/02/34/45/56/61。
- **输入/清空不中止、不清当前结果**：内容流暂停在 5 条（`已找到 5 条匹配`、5 行、220px）时，草稿改为 `result` → 清空 → 重输 `result`：请求数仍 1、旧请求 `paused=true/aborted=false/deliveredHits=5`、5 行保持、activeTab 仍内容、路径仍 `/`；无任何选中。证据：检查 16；截图 42（切标签前）。
- **流式中切标签立即 abort 并丢弃 partial**：同一暂停状态下切「名称」→ 旧请求 `aborted=true`、`deliveredAtAbort=5`、`readerCancelled=true`、`done=false`、`paused=false`；5 行 partial 被丢弃；名称页空态（新文案、草稿 `result` 保留、0 行、无摘要/无 loading、foot 隐藏、无选中、焦点输入）、不发请求、请求数仍 1。证据：检查 17；截图 42。
- **切回不复活、下一次显式搜索从头**：切回「内容」→ 同样空态（内容新文案）、0 行、无 loading、旧请求仍 aborted/`deliveredHits=5`、`allSearchCalls=1`；再输入 `needle` + Enter → 请求 2（needle/content）从 0 暂停 5 → `已找到 5 条匹配`、5 行、listHeight 220px；放行 → `找到 60 条匹配`、19 行；请求 1 保持 aborted、请求 2 done/60。证据：检查 18/19；截图 43/44。
- **settled 切标签缓存、同 query 才恢复**：内容 `needle` 完成 60 条（scrollTop 500、窗口 5..29 共 25 行、listHeight 2640px）→ 切「名称」：内容页缓存、名称无缓存 → 名称空态 + 草稿 `needle`、0 行、无旧内容行、无请求；切回「内容」且草稿仍为 `needle`（等于缓存 query）→ 恢复自身结果：`找到 60 条匹配`、scrollTop 500、窗口 5..29（25 行）、无 loading、无选中、gs-opt-6 在/gs-opt-1 不在、请求仍 1。证据：检查 20/21；截图 45/50。
- **名称/内容两页结果分离（同 query `big`）**：内容 `big` → 2 条 flat 行（`#L1C1-3` 与 `#L28002C301-303`、listHeight 88px）；名称 `big` → 1 条名称行 `large/big-above-2m.txt`（父目录定位 `/large/`、listHeight 44px）；切回各自恢复自身数据，无内容/名称混入、无新请求。证据：检查 22；截图 53/54/55。
- **缓存 query 必须等于当前 trim 草稿**：内容 60 条（缓存 query `needle`、scrollTop 500、25 行）→ 草稿改 `result`（当前结果保持、0 请求）→ 切名称（名称空态）→ 切回内容：缓存 query `needle` ≠ `result` → 内容空态 + 草稿 `result` 保留、0 行、无请求、无 abort、`allSearchCalls=1`。证据：检查 23；截图 56。
- **新搜索清当前页缓存并替换**：内容草稿 `result` + Enter → 新请求 2（result/content）从 0 完成 0 命中 → 内容无结果（`没有找到匹配的内容。`、0 行、无摘要、foot 隐藏）；切名称 → 空态（无缓存）→ Enter → 请求 3（result/name）→ `找到 304 个结果`、19 行；切回内容 → 恢复内容无结果（无请求）；切名称 → 恢复 304/19 行（无请求、`allSearchCalls=3`）。证据：检查 24；截图 57/58。
- **关闭只保留最后真实 settled；其他页缓存不跨关闭**：名称 304 恢复后草稿改 `draft-query`（304/19 行保持、0 请求）→ 切「内容」→ 空态 + 草稿 `draft-query`、0 行、请求仍 3 → Esc 关闭（无 abort）；重开 → 恢复「名称 / `result` / `找到 304 个结果` / 19 行 / 13376px / 无选中 / 焦点输入」、请求仍 3、`allSearchCalls=3`；草稿与标签未覆盖记录；重开后切内容 → 空态 + 草稿 `result`、0 行（关闭前的缓存页不恢复），即仅最后真实 settled 被保留。证据：检查 25；截图 59/60/61。
- **保留（复核 2 回归）**：Enter 永远只搜索、无键盘选行/无 `aria-activedescendant`/无 `aria-selected=true`；行只点击/原生链接打开；名称长路径窗口 12/160 + 完整 title；内容固定三列 220/56/16 与 104/40/8；行高 44/48；窗口视口 ±6；追加不顶；数据快照恢复（无选中、无新请求）；点击行中断 + 21px 源码高亮；失败/重试；0 命中；超限 `locate:false`/轻量页；移动端 48px/无溢出。证据：检查 26–69；截图 04–41、46–49。

## 关键实测数据

| 项 | 实测（`stream-check.json` `data`） |
|---|---|
| 构建 | `target/release/mirador` mtime 03:47:08 ≥ 最新源码 `index.ts` 03:43:48 / `view.ts` 03:45:57 / `search.css` 03:37:21；`/_assets/app.js` 解码双层转义后 `hasLineCopy/hasFlatRow/hasNameRow/hasLocateFalseCopy/hasExplicitSubmitCopy/hasFootCopy/hasSearchButton/hasSubmitTextButton` 全为 true，`hasOldIconEmptyCopy/hasOldSelectionCopy/hasOldEmptyCopy/hasOldExpandCopy/hasOldPagingCopy` 全为 false；HEAD `_search` 200、`application/x-ndjson`、`content-length: 0`；主根 340 文件 |
| 空态与按钮 | 名称空态 = `输入关键词，按 Enter 或点击搜索，搜索文件名或目录名。`；内容空态 = `输入关键词，按 Enter 或点击搜索，搜索文件内容。`；空态 foot 隐藏但文案 `Enter 搜索 · Esc 关闭`、focus=gs-input、0 请求；切内容标签 0 请求；无 `↑↓`/旧文案。左侧 `.gs-submit`：BUTTON/type=button、aria/title=搜索、`data-gs-search`、`31.95×39.93`（32×40）、图标 `19.97×19.97`（20×20）、left 390.54/right 422.49、输入框 426.48–967.59、在 `.gs-field`（381.56–1058.44）内且在输入框左侧、透明背景、`cursor:pointer`、1 个 SPAN 子节点。右侧 `.gs-submit-text`：BUTTON/type=button、class `action primary gs-submit-text`、text=搜索、`data-gs-submit-text`、无 aria-label/title、`65.89×39.93`、padding 0 18、left 977.58/right 1043.47、bg `rgb(35,100,136)`、白字、`fontWeight 500`、radius 9999px、0 子节点、在 `.gs-field` 内且位于输入框右侧 |
| 空词与三入口提交 | 空草稿：点左侧图标、点可见「搜索」、Enter 均 0 请求，状态仍 empty、焦点回 gs-input；输入 `needle` 后 0 请求；点「搜索」→ 请求 1（needle/content）暂停 2 命中 → `已找到 2 条匹配`、2 行、listHeight 88px、loading 可见、foot `Enter 搜索 · Esc 关闭`、focus=gs-input、无选中；放行 → `找到 60 条匹配`、19 行；清空输入后 60 结果保持、请求仍 1；重输 `needle` 后点左侧图标 → 请求 2 暂停 2 命中、`已找到 2 条匹配`、2 行、焦点输入 → 放行 60 |
| 流式中切标签 | 内容流暂停 5 条（`已找到 5 条匹配`、5 行、220px）；草稿 `result`/清空/重输 `result`：请求仍 1、旧 `paused=true/aborted=false/deliveredHits=5`、5 行保持、activeTab=内容、path `/`；切「名称」→ 旧请求 `aborted=true/deliveredAtAbort=5/readerCancelled=true/done=false/paused=false`；名称空态（草稿 `result`、0 行、summary null、foot 隐藏、无选中、focus=gs-input）、请求仍 1；切回「内容」→ 空态（内容新文案）、0 行、无 loading、旧请求仍 aborted/`deliveredHits=5`、`allSearchCalls=1`；之后输入 `needle` + Enter → 请求 2 paused 5 → `已找到 5 条匹配`、5 行、220px → 放行 `找到 60 条匹配`、19 行；请求 2 done/60、请求 1 仍 aborted |
| settled 切页与恢复 | 内容 `needle` 完成 60：scrollTop 500、窗口 5..29（25 行）、listHeight 2640px；切「名称」→ 空态（草稿 `needle`、0 行、无请求、无内容行）；切回「内容」→ 恢复 `找到 60 条匹配`、scrollTop 500、窗口 5..29（25 行）、listHeight 2640px、foot 可见、无 loading、无选中、gs-opt-6 在/gs-opt-1 不在、请求仍 1、`allSearchCalls=1` |
| 两页结果分离（`big`） | 内容 `big` → 请求 2 done 2 命中：`找到 2 条匹配`、2 条 flat 行（`打开 large/big-above-2m.txt 第 1 行`/`…第 28002 行`、href `#L1C1-3` 与 `#L28002C301-303`、88px）；切名称 → 空态（草稿 `big`、0 行、请求仍 2）；Enter → 请求 3 done 1 命中：`找到 1 个结果`、1 条名称行（`large/big-above-2m.txt`、`打开 large/big-above-2m.txt 所在目录`、href `/large/`、draft 图标、44px）；切回内容 → 恢复 2 flat 行（无名称行、请求仍 3）；切名称 → 恢复 1 名称行（无内容行、请求仍 3、`allSearchCalls=3`） |
| 草稿不匹配 + 新搜索清缓存 | 内容 60（scrollTop 500、25 行）草稿改 `result` → 当前结果保持（25 行、0 请求、无 abort）；切名称 → 空态 + 草稿 `result`；切回内容 → 缓存 query `needle` ≠ `result` → 内容空态 + 草稿 `result`、0 行、无请求（`allSearchCalls=1`）；Enter → 请求 2（result/content）从 0 完成 0 命中 → 内容无结果 `没有找到匹配的内容。`、0 行、foot 隐藏；切名称 → 空态（无缓存）→ Enter → 请求 3（result/name）→ `找到 304 个结果`、19 行；切内容 → 恢复内容无结果、切名称 → 恢复 304/19 行（均无请求、`allSearchCalls=3`） |
| 草稿 + 空页关闭重开 | 名称 304 后草稿 `draft-query`（304/19 行保持、0 请求）→ 切内容 → 空态 + 草稿 `draft-query`、0 行、请求仍 3；Esc 关闭（无 abort、请求 3 仍 done）；重开 → 恢复「名称 / `result` / `找到 304 个结果` / 19 行 / 13376px / 无选中 / focus=gs-input」、请求仍 3、`allSearchCalls=3`；切内容 → 空态 + 草稿 `result`、0 行（关闭前的缓存页未恢复）；即关闭只保留最后真实 settled |
| Enter 永远搜索 / 无键盘选行 | 内容 60 完成：19 行、`找到 60 条匹配`、foot `Enter 搜索 · Esc 关闭`；ArrowDown 后仍 19 行（id 0..18 不变）、scrollTop 0、行背景全透明、selectedId/active=null、hasActiveDescendant=false、selectedRowCount=0、请求仍 1、path `/`；ArrowUp 后同上；再 Enter → 请求 2 从 0、`已找到 0 条匹配` + loading、0 行、listHeight 0px、不导航、无选中；放行 → 60/19 行 |
| 内容 flat 流式与追加 | 摘要样本 `已找到 3/6/50 条匹配` → `找到 60 条匹配`；行高 44、1px 分隔线、固定三列、无选中；3 条时 body 272–404 / more 404–440（36px）/ foot 440–479；真实滚轮后 scrollTop 0→260，追加 40→50 后仍 260、24 行 id/位置不变、loading 784–820 不变；滚到底 1688 → 窗口 32..49（18 行）；自然结束 scrollTop 保持 1688、窗口 0..18（19 行）、底部窗口 32..56（25 行）、listHeight 2640、`.gs-body` 114 节点、总 5,694；输入框 maxlength=null |
| 窗口化大结果（3000 行） | 流式 1200：窗口 0..17（18 行）、listHeight 52800、堆 2.41MB；滚到 26400：窗口 594..617（24 行，无选中）；追加 2200：scrollTop 仍 26400、窗口不变、listHeight 96800、堆 2.71MB；完成 3000：窗口 594..618（25 行）、listHeight 132000、堆 3.47MB；滚到底 131452：窗口 2981..2999（19 行）、堆 3.63MB；堆全程 1.36 → 2.41 → 2.61 → 2.71 → 3.47 → 3.63 MB；探针 started 479ms / 首命中 490ms（11ms）/ done 1556ms（受控 1077ms）；ArrowDown/ArrowUp 后 scrollTop 仍 131452、19 行、无选中、请求仍 1、path `/` |
| 去限制：行数/大小/行文本/查询 | bulkmark 3000 命中；manytoken 260 命中（末条 `/many-lines.txt#L260C1-9`）；`big-above-2m.txt` 2,240,740B、2 命中（行 1 + 行 28002），行 28002 完整 708 字符、`#L28002C301-308`、locate=true；130 字符查询 1 命中（144 字符、mark 130、`#L1C8-137`）；无 maxlength |
| 名称范围窗口化 | 304 结果（head：`dir:result`、`file:result-001.txt`…；tail：`dir:result-archive`、`file:result-archive/log.txt`、`file:result/summary.txt`）；流式 20 条：18 行（0..17）、无选中、listHeight 880、行高 44；完成 304：顶部 19 行（0..18）、6600 → 144..168（25 行）、底部 285..303（19 行）、listHeight 13376；行 151=`result-150.txt`；点击目录行定位父目录 `result/` |
| 名称长路径窗口（桌面/移动） | 查询 `namewindowtoken` → 249 字符文件名：pathText 长 162 = `…`+12 个 a+`namewindowtoken`（15）+其余+`…`；markIndex=13；markRect 119.03×18 完整位于 path（桌面 658×20 / 移动 338×20）内；title/aria-label/data-gs-path 为完整 249 字符名、href `/`；长查询 `q`×170：pathText 长 181 = `name-long-`（10）+170 字符 mark+`…`（首命中完整保留、窗口扩到 180）；mark 宽 1328.22、起点在可视 path 内；title 完整 184 字符名；移动无横向溢出（doc/body/list scrollWidth=390）；长行点击父目录定位完整文件名 |
| 记录恢复（无选中） | 内容点击中断（5 条）：重开 5 行、`已找到 5 条匹配`、无选中、无 loading、无新请求；内容中断（35 条、scrollTop 300）：关闭前窗口 0..24（25 行）→ 恢复 0..25（26 行）、无选中、无新请求；内容完成（60 条、scrollTop 500）：恢复 5..29（25 行）、无选中、无新请求；名称完成（304 条、6600）：恢复 25 行 144..168、无选中、无新请求；名称中断（30 条、500）：恢复 5..29（25 行，关闭前 24 行）、无选中、无新请求 |
| 点击中断 + 源码高亮 | 内容流暂停 5 命中（无键盘选中）直接点击 gs-opt-3（a-02.txt 行 1）→ 浮层关闭、`/a-02.txt#L1C1-6`；`aborted=true`、`abortAt=709ms`、`deliveredHits=deliveredAtAbort=5`、`readerCancelled=true`、`done=false`、`allSearchCalls=1`；源码页 21px 命中盒 + 21px 整行蓝带对齐 `#L1`；页面含被点击行文本；abort 后未探针流：200、60 hits、done scannedFiles=340、took 30ms、wall 31.68ms、首条 1.93ms |
| 部分失败 + 重试 | 4 命中后截断（cut=true、done=false、deliveredHits=4）：4 行保留、`已找到 4 条匹配` + 底部 error 图标 +「搜索失败，请重试。」+「重试」、foot 新提示；重试新请求 id2 暂停 0 → `已找到 0 条匹配`、0 行、listHeight 0px、loading 回归；放行 → `找到 60 条匹配`、0..18（19 行）、listHeight 2640 |
| 0 命中（新语义） | 流式 `已找到 0 条匹配` + loading；完成后内容 `没有找到匹配的内容。`（foot 隐藏）；切到名称标签：0 新请求（仍 1）、显示**名称空态**（草稿保留、0 行）——不再保留内容无结果；按 Enter → 请求 2 → `没有找到匹配的文件或目录。`；切回内容、输入 `qqq-zero-fail-qqq`、Enter 且 cutAfterHits=0 → 整块失败 `搜索失败，请重试。`+「重试」；重试请求 id4 暂停 0 → `已找到 0 条匹配` + loading → 完成 `没有找到匹配的内容。` |
| 超 --max-preview（300B） | API 3 命中：oversized.txt 行 1/3 `locate:false`、href `/oversized.txt`；small.txt 行 1 `locate:true`、`/small.txt#L1C1-9`；UI：超限行 aria/title（`打开 oversized.txt（仅打开文件）`/`oversized.txt（文件过大，仅打开文件）`）；点击超限行 → `/oversized.txt` 无 hash、`data-source-lite=1`、轻量提示、无高亮/无 `#L` 锚点、scrollTop 0；点击 small.txt 行 → `/small.txt#L1C1-9`，21px 命中盒（宽 70px）+ 21px 蓝带对齐 `#L1`；`--max-preview=0` 时 3 行全部 locate=true |
| 固定三列 + 无选中 | 桌面：`grid-template-columns: 376px 220px 56px`、gap 16、file 宽均 220、line 宽均 56、snippet 宽均 376、spread 0、padding 18/16、`.gs-meta display:contents`、片段 13/20 ellipsis、文件名右对齐省略（短名 220/220 不截断；长名 435/220 截断、title 完整）、行号右对齐 tabular（1/250/1000 均 56/56 fit）；ArrowDown/ArrowUp：selectedId/active=null、rowSelected 全 false、hasActiveDescendant=false、selectedRowCount=0、rowBgs 全透明、几何与网格完全不变、focus=gs-input；移动：`208px 104px 40px`、gap 8、file 104、line 40、行高 48、padding 12/10、无横向溢出；ArrowDown 后无选中且几何不变 |
| 移动端 390×844 | `已找到 2 条匹配`、行高 48（top 0px/48px、listHeight 96px）、片段+文件名/行号、无选中、loading（moreRect 808–844，body 198–808）、doc/body/list scrollWidth=390、dialog 0–390×844、foot display none、无停止按钮 |

## 全量验收与压测（由 lead 最后覆盖）

`run-all-summary.txt` 与 `perf-search.log` 已由 lead 在本轮（03:47 二进制）集成通过后重跑并覆盖：`ALL LOCAL CHECKS PASSED` **277s**（功能集成 223.1s）、Rust 670/0/1、96 features/**10,967** assertions、1703 分支行、74 源码契约、doc links 全量时刻 3236、冒烟 7/0；`perf-search` 小根首条 4ms/总 50ms、5,200 行首条 3ms/总 159ms、abort 3ms、RSS 191.4MB；定向 BRW 433/0、证据 70/70、61 张（桌面 56+移动 5）。本目录 70/70 证据使用同一 03:47:08 二进制（generatedAt 03:55:10）。

## 原型 → 最终实现差异

- **原型**（[../prototype/README.md](../prototype/README.md)）：真实 release 服务 + Chrome，但把**真实文件组流拆平成行**，并将原型 DOM/样式/虚拟列表 JS **注入**真实搜索浮层；仅演示内容行布局、窗口化、追加不顶、注入恢复、注入失败行与移动端；未改生产代码；不覆盖名称窗口化、数据快照恢复、去限制、超限打开模式、per-tab 缓存与可见「搜索」按钮。原型是**确认前**方向：**默认选中首行**、行高 40px、未固定列宽、键盘提示为「↑↓ 选择 · Enter 打开/定位 · Esc 关闭」、空态「输入关键词，搜索…」、无可见「搜索」按钮。
- **最终实现（复核 3）**：服务端内容范围直接发**行级 hit**；名称范围 item 不变；两范围固定行高窗口化（44/48、视口 ±6，**无选中行**）；数据快照恢复；去限制；超限打开模式；**仅显式 Enter/可见「搜索」按钮/左侧放大镜按钮发起搜索**（输入/清空零请求、不中止、不清当前结果）；**流式中切标签立即 abort 并丢弃 partial**；**settled 页按标签缓存、同 query 恢复、不匹配空态；新搜索清当前页缓存；关闭只保留最后真实 settled、其他页缓存不跨关闭**；**无 ↑↓ 选中 / Enter 打开 / aria-activedescendant / 选中 CSS**；名称行长路径窗口 12/160（长查询 >160 首命中完整保留可扩展）与完整路径 title；键盘提示「Enter 搜索 · Esc 关闭」、空态新文案（「按 Enter 或点击搜索」）；内容固定三列 220/56/16 与 104/40/8；行高 44/48。
- 原型截图（9 张）保留为确认前方向图；最终 61 张截图与 70 项检查为本实现证据。

## 实现缺陷、断言修正与行为说明

- **真实实现缺陷**：本批最终实现（二进制 03:47:08）**未发现缺陷**。脚本首跑 64/70、第二次 68/70，失败均为证据脚本断言口径问题，修正后复跑 70/70：
  1. **按钮亚像素**：图标实测 `19.97×19.97`、热区 `31.95×39.93`、可见「搜索」按钮高 `39.93`；把整数等值断言改为容差（icon 20±0.5、高 40±0.7、宽 32±0.5）。CSS 像素取整造成，**不是布局缺陷**（设计值 icon 20、icon 按钮 32×40、文字按钮高 40）。
  2. **恢复后 DOM `data-state`**：恢复有行时是 `results`、0 行时是 `no-results`（`restored` 是内部阶段，不是 DOM 状态）；断言改为对应 `results`/`no-results`。恢复行为本身正确（无 loading、无选中、无新请求）。
  3. **`big` 3 字符查询的 href**：高亮范围是命中本身，`#L1C1-3` 与 `#L28002C301-303`（不是 `bigtoken` 的 `C1-8`/`C301-308`）；期望值已按查询长度修正。
  4. **`beforeInput`/`afterInput` 字段位置**：它们是 `buttonInfo()` 的**顶层**字段（由右侧按钮在输入框后、左侧按钮在输入框前得出），不是 `btn.icon.beforeInput`/`btn.text.afterInput`；修正引用后桌面/移动按钮检查均通过。
- **行为说明（复核 3）**：
  - 切标签的语义取决于当前状态：**流式中**（`state==='streaming'` 且 controller 存在）→ 立即 abort、丢弃已收 partial、不缓存、目标页空态；**settled**（done/failed/no-results/restored）→ 当前页快照进 `session.pages[scope]` 并更新 `lastSnapshot`，再切目标；目标页仅当缓存 query === 当前 trim 草稿时恢复（无请求、无选中、scrollTop 保持），否则显示该页空态并保留草稿。**切换永不自动搜索**。
  - 输入/清空/重输只改“下一次搜索参数”，不中止当前流、不清当前结果、不写记录；流式中 activeTab 可与当前流范围暂时不一致（切走时旧流被 abort，故不会再出现旧结果与标签不一致的残留）。
  - 名称页与内容页各存各的快照：同名 query `big` 下内容 2 条 flat 行与名称 1 条名称行互不混用；切回各自恢复自身数据（无请求）。
  - 新搜索（Enter/两个按钮/重试）清当前页缓存并替换；另一页缓存保留到关闭。关闭时仅在有当前真实快照（settled）时更新 `lastSnapshot`，其他页缓存不跨关闭；草稿/输入不进入记录。
  - 恢复记录按 Enter 仍从 0 发起新搜索（不是打开某行）；行只能点击/原生链接打开。
  - 0 命中完成后切到名称标签：不再保留内容无结果；显示名称空态（草稿保留），按 Enter 才发起名称搜索并显示名称无结果。
  - 名称路径窗口：前 12 字符 + 最多 160 字符，首命中完整保留（170 字符查询时窗口扩展到 180）；标题/无障碍标签/链接保留完整路径；长查询的 mark 起点在可视区（完整 mark 1328px 被行裁剪，不产生横向溢出）。
  - 无选中后窗口严格等于视口 ±6：完成 3000 为 25 行、到底 19 行；名称完成 19/25/19；恢复时 loading 行隐藏使 body 变高，窗口 +1 行（35 条中断恢复 25→26；30 条名称中断 24→25）。
- **证据脚本修正（非生产缺陷）**：源码高亮断言读取页面文本；等待以可观测摘要/行/DOM + double-rAF 为准；大窗口滚动用 `scrollTop` 赋值触发真实 scroll（追加不顶用真实滚轮）；暂停流期间不调用 `set()` 以免提前交付一行；空态/草稿/清空用真实键盘 Backspace 清空；名称/内容切换用真实鼠标点击标签。

## 已知边界与未覆盖项

- 本证据脚本未运行全量 `tests/run-all.sh`；`run-all-summary.txt` 与 `perf-search.log` 已由 lead 在本轮（03:47 二进制）重跑后覆盖（数字见上文与 final 文件）。
- 本目录的性能/DOM/堆数据是 **340 文件**根、3000 行单文件、2.24MB 大文件与 304 名称结果的实测，不是仓库根级压测；仓库根级/5,200 文件流式、中断、RSS 数据见 lead 覆盖后的 `perf-search.log` 与报告。`Runtime.getHeapUsage` 是渲染进程 V8 堆，含背景目录页与结果渲染，不等于单结果集内存。
- 未直接测量“中断后服务端停止扫描的延迟/CPU”；仅记录客户端 abort、reader 取消、无后续命中渲染，以及 abort 后未探针流完整成功（服务端健康）。
- 无并行扫描（逐文件顺序流式）；未覆盖 IME（组合输入中的 Enter）、深色/多色板、屏幕阅读器树；轻量源码页按设计不支持 `#L` 定位（超限行只打开文件顶部/普通打开）。
- 固定三列仅在桌面 1440 与移动 390 两个视口断言（≤600px 走移动变量）；长路径窗口只在文件行验证（目录行使用同一 `appendNamePath`，未单独加长目录名夹具）；长查询 >160 只验证名称范围。
- 标签的键盘 `ArrowLeft/ArrowRight` 切换未单独用 CDP 验证（点击标签已覆盖）；可见「搜索」按钮与左侧图标的 hover 视觉与 focus-visible 仅以计算样式/既定 CSS/截图佐证；空态与无结果时 foot 提示隐藏（既有设计）。
- per-tab 缓存仅在当前打开会话内有效（内存，不落 `localStorage`/URL）：整页刷新不保留；关闭后只有最后一次真实 settled 搜索可恢复，其他页缓存丢弃；流式中切标签会丢弃已收 partial（按设计不缓存流式页）；输入变化后缓存 query 不匹配则显示空态（切回原 query 需重新搜索）。
- 应用内部跳转是客户端路由（同一 JS 上下文），探针状态跨页面保留；探针 `sessionStorage` 镜像在读取后清除，应用本身不使用该键。整页刷新不保留搜索记录（规范约定）。
- 本证据脚本可重复运行；每轮生成新的检查结果与 61 张截图（覆盖同名文件），使用随机端口与临时根，不写仓库其它位置。
