# 最终实现证据：标签页结果保留（流式 partial + 跨关闭/跳转两页保留）+ 可见「搜索」按钮 + 显式提交 + 无键盘选行 + 长文件名路径窗口 + 行级流式/窗口化/去限制/超限打开模式（2027-01-01 复核 4）

真实 `target/release/mirador`（2027-01-01 **04:29:56** 重建；含用户复核 4：**流式中切标签保留已收 partial**——先快照（含流式 partial，phase=interrupted）存入 `session.pages[previous]` 与模块级 `savedPages[previous]`，再 abort 当前流、切目标页；目标页仅当缓存 query === 当前 trim 输入时恢复（`已找到 N 条匹配/个结果`、无 loading、不自动续搜、无选中、scrollTop 保持），否则目标空态保留草稿；0 命中在途不缓存；切回原标签（同输入）恢复 partial 页，Enter/点搜索才从 0 重搜。**关闭/跳转/路由变化后两页保留**——`closeSearch → persistForReopen` 先快照当前活跃页（含流式 partial；settled 0 命中/失败也保存）进 `session.pages[scope]` 与 `savedPages[scope]`，另一页原样保留；`restoreScope` = 活跃页有页则活跃 scope，否则另一页，否则 null；`openSearch` 用 `savedPages` 初始化 `session.pages`，恢复 `restoreScope` 页（输入框填该页 query）；无任何页则默认名称空态。**新搜索/带查询重试只替换当前标签页**（`delete savedPages[session.scope]` + `delete session.pages[session.scope]`），另一页保留（跨关闭重开仍在）；**空查询重试只清当前页**；空页关闭无当前页时 **fallback 另一页**；模块级 `lastSnapshot/saveSnapshot` 删除，改为 `savedPages + restoreScope + persistForReopen`；草稿/输入仍不进入记录；共享输入框；切换永不自动搜索；整页刷新清空（仅内存，不写存储）。复核 3 的可见「搜索」按钮、新空态文案、显式提交、无键盘选行、长路径窗口 12/160、固定三列、行级流式、窗口化、去限制、`locate:false` 超限打开模式全部保留） + 真实 Chrome（`tests/support/harness.mjs`）；所有根均为 [build.mjs](build.mjs) 运行期生成的真实临时目录；**无 DOM 注入、无伪造事件**。探针见 [flow-probe.js](flow-probe.js)，原始检查数据见 [stream-check.json](stream-check.json)。

**结果：`85/85 checks passed; 74 screenshots`**（退出码 0；`generatedAt` 2027-01-01 04:49:56 +08，二进制 mtime 04:29:56 晚于最新源码 `web/src/global-search/index.ts` 04:28:38、`view.ts` 03:45:57、`search.css` 03:37:21）。74 张截图 = **桌面 1440×900 69 张 + 移动 390×844 5 张**（`24-name-long-path-mobile.png`、`25-name-long-query-mobile.png`、`48-fixed-columns-mobile.png`、`49-mobile-streaming.png`、`52-mobile-search-buttons.png`）。本轮实现**未发现真实缺陷**；脚本首跑（84 项版本）82/84，2 个失败为证据脚本断言口径问题；补齐“整块失败页跨关闭恢复”检查后首跑 84/85（失败页测试一度跑在默认的「名称」标签上），修正后最终复跑 85/85（详见“实现缺陷、断言修正与行为说明”）。

运行：

```bash
node docs/testing/evidence/2027-01-01/search-line-streaming/final/build.mjs
```

> 前置：`target/release/mirador` 必须不早于搜索相关源文件（`src/server/search.rs`、`src/server/search/*.rs`、`web/src/global-search/*.ts`、`web/src/styles/search.css`）且包含复核 4 的流式 partial 保留/两页跨关闭跳转保留；否则第 1 项构建检查失败（请先 `cargo build --release --locked`）。需要本机 Chrome/Chromium（`CHROME` 可指定）。脚本可重复运行；每轮覆盖 `stream-check.json` 与 74 张同名 png；临时根/配置/随机端口在 `finally` 清理。

## 目录与产物

| 文件 | 说明 |
|---|---|
| [build.mjs](build.mjs) | 真实服务 + 真实 Chrome 的 85 项检查与 74 张截图；失败退出非零 |
| [flow-probe.js](flow-probe.js) | 仅包装 `window.fetch` 对 `/_search` 的调用：真实请求、真实 NDJSON 字节，只控制交付节奏（命中 N 条后暂停 / `advanceTo` / `releaseAll` / `cutAfterHits` 在 `done` 前截断）；不改写事件、不伪造 `done`、不注入 DOM |
| [stream-check.json](stream-check.json) | 85 项检查（名称/通过/明细）、实测数据（`data`）、74 张截图尺寸与字节数 |
| `01..74-*.png` | 桌面 1440×900（69 张）+ 移动端 390×844（5 张：`24`、`25`、`48`、`49`、`52`）；见下截图清单 |
| `run-all-summary.txt` | lead 已覆盖的本轮全量摘要（04:29:56 二进制）：`ALL LOCAL CHECKS PASSED` **284s**（功能集成 228.3s）、Rust 670/0/1、96 features/**10,987** assertions、74 contracts、1703 分支行、doc links **3269**；定向 453/0、证据 85/85、74 张 |
| `perf-search.log` | lead 已覆盖的本轮压测日志（04:29:56 二进制）：小根 4ms/54ms；5,200 行 3ms/164ms；中断 3ms；RSS 191.6MB |

上级目录：[../README.md](../README.md)（批次索引）、[../copy-checklist.md](../copy-checklist.md)（确认后文案清单，含复核 3/4 行为规则）、[../prototype/](../prototype/README.md)（确认前原型归档）。

## 数据根与服务器

根与服务器由 `build.mjs` 生成并启动，运行后删除，仓库不提交大数据：

- **main-root**（**340** 个普通文件，`--max-preview` 默认 20M，server `line-main`）：
  - `a-01.txt`..`a-30.txt`：各 2 行 `needle`（60 行命中；walk 顺序、文件内行号升序；首命中 `/a-01.txt#L1C1-6`，末命中 `/a-30.txt#L2C1-6`）。
  - `bulk-lines.txt`：3000 行 `bulkmark`（窗口化大结果；href `#L<n>C1-8`）。
  - `many-lines.txt`：260 行 `manytoken`（> 旧 200 行上限；href `#L<n>C1-9`）。
  - `long-query.txt`：一行 `prefix {130 字符查询} suffix`（144 字符；href `#L1C8-137`）。
  - `large/big-above-2m.txt`：**2,240,740 字节**（> 2 MiB）；第 1 行 `bigtoken begins the large file`；第 2..28001 行为 80 字节填充行；第 **28002** 行为 `'p'×300 + bigtoken + 'q'×400` = **708 字符**（命中 span 0 基 300..308 → `#L28002C301-308`，`locate:true`）。查询 **`big`** 同时命中内容（行 1 + 行 28002 → **2 条 flat 行**）与名称（`large/big-above-2m.txt` → **1 条名称行**，父目录定位 `/large/`），用于验证同名查询下两页结果分离与“名称行点击跳转后两页保留”。
  - `a-short-name.txt`（1000 行；行 1/250/1000 为 `coltoken at line N`）与 `very-long-file-name-that-should-truncate-with-ellipsis-in-the-fixed-file-column.txt`（1 行 `coltoken long file name line`）：固定三列夹具；查询 `coltoken` 共 4 行命中。
  - **长路径窗口夹具（复核 2 新增）**：
    - `namewindow-` + `a`×89 + `namewindowtoken` + `b`×130 + `.txt` = **249 字符**（token 15 字符，位于索引 100..115；查询 `namewindowtoken` 命中 1 个文件；路径窗口 88..248 → 前后 `…`、命中前 12 字符）。
    - `name-long-` + `q`×170 + `.txt` = **184 字符**（查询 `q`×170（170 字符 > 160）命中索引 10..179；路径窗口从 0 开始、首命中完整保留并扩展到 180，末尾 `…`）。
  - `result-001.txt`..`result-300.txt` + `result/summary.txt` + `result-archive/log.txt` + 目录 `result/`、`result-archive/`：名称查询 `result` 共 **304** 条结果。
- **small-root**（2 文件：`docs/readme.md`、`notes.txt`，server `line-small`）：0 命中流式 / 0 命中在途切标签 / 无结果 / 整块失败 / 重试。
- **over-root**（`oversized.txt` 383 字节、`small.txt` 21 字节；server `line-over` 带 `--max-preview 300`；server `line-over0` 带 `--max-preview 0`）：超限 `locate:false` 与不限制对照。

## 采集方式、探针边界与断言说明

- **真实服务/数据**：真实 `mirador run` 实例、真实 HTTP、真实 `application/x-ndjson`；未探针 API 数据由 Node `fetch` 直接读取真实响应（检查 2–9）。
- **真实 Chrome 与显式提交**：CDP `Input.dispatchMouseEvent`（真实点击/滚轮）、`Input.dispatchKeyEvent`（ArrowDown/ArrowUp/**Enter**/Escape）、`Input.insertText`（输入查询）。**搜索只由真实的 Enter 键、对右侧 `.gs-submit-text`（可见「搜索」）或对左侧 `.gs-submit`（放大镜图标）的真实点击发起**；输入、全选+Backspace 清空、点击标签都是真实输入/点击，并断言**零请求**（空查询重试的「重试」点击除外，见检查 33）。Enter 的 `rawKeyDown` 携带 `text: "\r"`（真实按键字符；同时避免 Chrome 在缺少 `text` 的 Enter 后让后续 CDP `mouseMoved` 阻塞约 5s 的怪癖）。未用 `element.click()` 或 DOM 注入。
- **流控探针**：[flow-probe.js](flow-probe.js) 只包装 `window.fetch` 的 `/_search`：先调用真实接口拿到真实 NDJSON，再控制原始字节行交付时机；`pauseAtHits`/`advanceTo` 只暂停/放行，`cutAfterHits` 在读够 N 条命中后于下一条 `hit`/`done` 前关闭响应（**缺 `done`**，客户端按实现判失败）。不重写任何事件、不伪造 `done`/`error`、不注入 DOM。诊断镜像到 `sessionStorage['__mirador_line_search_flow_archive__']`（应用跳转是客户端路由，镜像用于跨页面读取），脚本读取后清除；应用本身不使用该 key。
- **标签页/结果页断言（复核 4）**：所有“页保留/恢复”均只通过真实 UI 行为验证（点击标签、点结果跳转、Esc、重开、真实输入与搜索按钮），不读取页面内部变量。
  - **流式中切标签**：内容流暂停于 5 条命中时切「名称」→ 旧请求 `aborted=true`、`deliveredAtAbort=5`、`readerCancelled=true`、`done=false`、`paused=false`；目标页无缓存 → 空态（草稿保留、0 行、无摘要/无 loading、foot 隐藏、无选中、无请求）；切回时若输入等于缓存 query `needle` → 恢复 `已找到 5 条匹配`、5 行、`moreHidden=true`（无 loading）、foot 可见、无选中、无新请求；输入不同（`result`）→ 内容空态 + 草稿。之后 Enter 从 0 发起新请求（旧请求保持 aborted；5 → 60）。再测部分页滚动保持（暂停在 40 条、`scrollTop 500`，切走再切回：窗口 5..29 共 25 行、`listHeight=1760px`、无 loading、无请求）与名称 partial（暂停 20 项，切走再切回：`已找到 20 个结果`、18→19 行窗口、无 loading、无请求；Enter → 第 5 个请求从 0 到 304）。
  - **两页跨关闭/跳转/路由**：内容页 settled + 名称页 settled（同 query `big`）→ 真实点击名称行（父目录定位，客户端路由跳到 `/large/`，出现 `.dir-row.is-return`）→ 重开恢复活跃的「名称」页（`找到 1 个结果`、input `big`、无请求、无选中）→ 切「内容」恢复内容页自己的 2 条 flat 行（`scrollTop 0`、无 loading、无选中、无混入、无请求）→ 再切「名称」恢复。另测：关闭/重开、关闭在空页（草稿不匹配）、空查询重试清当前页后关闭 fallback、整页刷新清空（`freshPage` 重新导航到服务器 URL，新文档 + 重新装探针）。
  - **“已找到 N” vs “找到 N”**：恢复的非空页按保存的 phase 渲染——`done` → `找到 N …`；`interrupted`（流式被切/关闭/跳转时的 partial）→ `已找到 N …`；无 loading 行；foot 可见；无选中。settled 0 命中恢复为 `没有找到匹配的内容。/没有找到匹配的文件或目录。`（DOM `data-state=no-results`）；整块失败恢复为 `搜索失败，请重试。` + 重试（`data-state=failure`）。
- **暂停/唤醒语义（脚本注意）**：`set()/advanceTo()/releaseAll()` 会唤醒暂停中的流并让它再交付一行后按新目标重新暂停；因此“草稿/切标签/关闭”阶段**不调用** `set`，保持 pause 目标不变：流式中切标签时旧流在恰好 5 条（或 40 条/20 项）命中处被 abort（`deliveredAtAbort` 与已收数一致）；恢复 partial 后按 Enter 才发起新流（探针 `pauseAtHits` 仍生效，用于观察“从 0 重新交付到同一数量”）。
- **窗口断言**：按真实 `--gs-flat-row-h`（44/48）、`.gs-body.scrollTop/clientHeight` 计算期望窗口 `[floor(scrollTop/rowH)-6, min(total, ceil((scrollTop+clientHeight)/rowH)+6))`；**没有选中行**，窗口不追加任何额外行。断言实际渲染行索引集合与期望严格相等、`listHeight=total×44`、`style.top=index×44`、行高 44（移动 48）、DOM 只含窗口行。
- **无选中断言**：`selectedId=null`、`aria-activedescendant` 属性不存在、`[aria-selected="true"]` 行数为 0、`[aria-activedescendant]` 元素数为 0、所有行 `aria-selected=false`、行背景全部为透明（无选中高亮）；ArrowDown/ArrowUp 后窗口/滚动/背景/请求数都不变。
- **堆**：CDP `Runtime.getHeapUsage`（`usedSize`，单位 MB；含页面/背景目录列表与结果渲染的 V8 堆）。**时间**：未探针流用 Node `fetch` 计时；UI 流式用探针 `performance.now()` 时间戳（`startedAt/firstHitAt/doneAt`），受暂停/放行控制，不代表无探针全量耗时。
- **背景 DOM**：页面背后目录列表本身约 5,650–5,730 个节点，故 DOM 约束同时记录 `.gs-body *`（109–151）、`.gs-results *`（116–157）与全页总数（约 5,656–5,730）；窗口化结论以 `.gs-body`/`.gs-results` 与渲染行数为准。
- **app.js 文案解码**：当前产物中搜索文案是双层转义（反斜杠被再转义一层：`uXXXX` 与 `xB7`）；检查先按“一个或多个反斜杠 + u/x”解码再断言新文案存在（`按 Enter 或点击搜索，`、`gs-submit-text`、`Enter 搜索 · Esc 关闭`、`gs-flat-row` 等）、旧文案不存在（`按 Enter 或点击搜索图标`、`↑↓`、`Enter 打开`、`Enter 定位`、`输入关键词，搜索`、`展开全部`、`仅显示前`、`已显示`、`正在加载更多`）。
- **复核 4 无新增/改写文案**：`view.ts` 与 `search.css` 未改（仍 03:45:57 / 03:37:21）；只有 `index.ts` 的标签页/结果页逻辑变化（04:28:38）。

## 截图清单（74 张；69 桌面 1440×900 + 5 移动 390×844：`24`、`25`、`48`、`49`、`52`）

| 文件 | 覆盖 |
|---|---|
| [01-empty-name.png](01-empty-name.png) | **空态（名称）**：新文案「输入关键词，按 Enter 或点击搜索，搜索文件名或目录名。」；左侧放大镜 `.gs-submit` + 右侧蓝色「搜索」`.gs-submit-text` 两个可见提交按钮；无结果/无行、foot 提示隐藏、无请求 |
| [02-empty-content.png](02-empty-content.png) | **空态（内容）**：新文案「输入关键词，按 Enter 或点击搜索，搜索文件内容。」；双按钮保留；切到内容标签不发起请求 |
| [03-search-button-submit.png](03-search-button-submit.png) | **可见「搜索」按钮提交**：输入 `needle` 后点击右侧 `.gs-submit-text` → 请求 1（needle/content）暂停 2 命中、`已找到 2 条匹配` + loading、2 行、listHeight 88px、焦点仍在输入框、foot `Enter 搜索 · Esc 关闭`；点击前输入 0 请求、空点击 0 请求；无选中行 |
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
| [30-restored-after-click-jump.png](30-restored-after-click-jump.png) | 跳转后重开恢复（内容 partial）：5 行、`已找到 5 条匹配`、无选中/无 aria-activedescendant、无 loading 行、无新请求；Enter 仍会重搜（见 46） |
| [31-restored-interrupted-scroll.png](31-restored-interrupted-scroll.png) | 内容中断恢复（35 行、scrollTop 300）：`已找到 35 条匹配`、无选中、窗口 0..25 共 26 行（关闭前 25 行：loading 行隐藏使 body 变高） |
| [32-restored-completed-scroll.png](32-restored-completed-scroll.png) | 内容完成恢复（60 行、scrollTop 500）：`找到 60 条匹配`、窗口 5..29 共 25 行、无选中、无 loading、无新请求 |
| [33-zero-streaming.png](33-zero-streaming.png) | 0 命中流式中：`已找到 0 条匹配` + loading 行；无无结果文案/无行/无整块状态 |
| [34-zero-no-results.png](34-zero-no-results.png) | 0 命中完成（内容）：`没有找到匹配的内容。`、foot 隐藏（此前 0 命中在途切标签见 73；切到名称显示名称空态、Enter 才跑名称搜索） |
| [35-name-no-results.png](35-name-no-results.png) | 0 命中完成（名称）：切到名称后按 Enter 才发起名称搜索（请求 3）→ `没有找到匹配的文件或目录。` |
| [36-zero-failure.png](36-zero-failure.png) | 0 命中整块失败：`搜索失败，请重试。` + `重试`（`.gs-state-error`） |
| [37-zero-retry-streaming.png](37-zero-retry-streaming.png) | 0 命中重试：`已找到 0 条匹配` + loading 行（新请求 id 5，从头开始） |
| [38-zero-retry-done.png](38-zero-retry-done.png) | 0 命中重试完成：`没有找到匹配的内容。` |
| [39-locate-false-rows.png](39-locate-false-rows.png) | `--max-preview=300`：oversized.txt 两行（行 1/3）+ small.txt 行 1；超限行 href 为普通文件页（无 #L）；无选中 |
| [40-locate-false-lightweight-top.png](40-locate-false-lightweight-top.png) | 点击超限行打开 `/oversized.txt`（无 hash）：轻量源码页顶部、`data-source-lite=1`、轻量提示、无范围高亮/无 `#L` 锚点、scrollTop 0 |
| [41-locate-true-small-highlight.png](41-locate-true-small-highlight.png) | 点击未超限行打开 `/small.txt#L1C1-9`：21px 命中盒（宽 70px）+ 21px 整行蓝带对齐 `#L1` |
| [42-streaming-tab-switch-aborts.png](42-streaming-tab-switch-aborts.png) | **流式中切标签：abort + 保留已收 partial（复核 4）**：内容流暂停在 5 条（`已找到 5 条匹配`、5 行）；草稿改为 `result`、清空再输入 `result` 后切到「名称」→ 旧请求 `aborted=true / deliveredAtAbort=5 / readerCancelled=true / done=false`；5 行 partial 存入内容页（不再丢弃）；名称页空态（草稿 `result`、0 行、无摘要、无 loading、foot 隐藏、无选中、无请求） |
| [43-partial-restored-on-return.png](43-partial-restored-on-return.png) | **切回同 query 恢复 partial 页（复核 4）**：输入改回 `needle`、切走再切回「内容」→ 恢复 `已找到 5 条匹配`、5 行、listHeight 220px、无 loading（`moreHidden=true`）、foot 可见、无选中、无新请求；旧请求仍 aborted |
| [44-partial-new-search-from-zero.png](44-partial-new-search-from-zero.png) | **恢复 partial 后 Enter 从 0 重搜（复核 4）**：按 Enter → 请求 2（needle/content）从 0 交付并暂停在 5 条 → `已找到 5 条匹配` + loading、5 行、220px；放行后 `找到 60 条匹配`、19 行；旧请求保持 aborted、partial 页被替换而非合并 |
| [45-settled-switch-name-empty.png](45-settled-switch-name-empty.png) | **settled 切标签缓存 + 目标空态**：内容 `needle` 完成 60 条（scrollTop 500、25 行）后切「名称」→ 内容页缓存；名称无缓存 → 名称空态 + 草稿 `needle`、0 行、无旧内容行、无请求、无选中 |
| [46-enter-always-searches.png](46-enter-always-searches.png) | 60 条内容结果完成后 ArrowDown/ArrowUp 无任何选中，再按 Enter 仍只发起搜索：`已找到 0 条匹配` + loading、0 行、无导航、无选中 |
| [47-fixed-columns-desktop.png](47-fixed-columns-desktop.png) | 固定三列（桌面 1440）：`coltoken` 4 行；三轨 `1fr / 220px / 56px`、gap 16px；长名截断、行号 1/250/1000 完整；无选中 |
| [48-fixed-columns-mobile.png](48-fixed-columns-mobile.png) | 固定三列（移动 390）：三轨 `1fr / 104px / 40px`、gap 8px、行高 48px；长名截断、行号 1/250/1000 完整；无选中；无横向溢出 |
| [49-mobile-streaming.png](49-mobile-streaming.png) | 移动端 390×844：`已找到 2 条匹配`；行高 48px；片段+文件名/行号；无选中；底部 loading 行；无横向溢出；foot 隐藏 |
| [50-settled-content-restored.png](50-settled-content-restored.png) | **切回同 query 页恢复（settled）**：切回「内容」→ 恢复自身缓存（`找到 60 条匹配`、scrollTop 500、窗口 5..29 共 25 行、listHeight 2640px、无 loading、无选中、无新请求、gs-opt-6 在/gs-opt-1 不在） |
| [51-search-icon-button.png](51-search-icon-button.png) | **左侧放大镜按钮仍可提交**：内容 60 条时清空输入（60 结果保持、0 请求）→ 重输 `needle` → 点击 `.gs-submit` → 请求 2 暂停 2 命中、`已找到 2 条匹配`、2 行、焦点在输入框；放行后 60 |
| [52-mobile-search-buttons.png](52-mobile-search-buttons.png) | **移动 390 按钮**：可见「搜索」按钮高 44px（padding 0 16）、左侧图标按钮 40px、两按钮位于 `.gs-field` 内并分居输入框两侧；新空态文案；无横向溢出 |
| [53-name-big-result.png](53-name-big-result.png) | **两页结果分离 —— 名称**：`big` 在名称范围 → `找到 1 个结果`、1 条名称行 `large/big-above-2m.txt`（draft 图标、父目录定位 `/large/`、title 完整路径）；此前输入 `big` 时内容页 60 条结果保持、0 请求 |
| [54-content-big-restored.png](54-content-big-restored.png) | **两页结果分离 —— 内容恢复**：切回「内容」→ 恢复内容页 `big` 的 2 条 flat 行（`找到 2 条匹配`、`#L1C1-3` 与 `#L28002C301-303`、listHeight 88px、无名称行、无请求） |
| [55-name-big-restored.png](55-name-big-restored.png) | **两页结果分离 —— 名称恢复**：再切「名称」→ 恢复名称页 `big` 的 1 条名称行（`找到 1 个结果`、44px、无内容行、无请求、`allSearchCalls=3`） |
| [56-query-mismatch-empty.png](56-query-mismatch-empty.png) | **草稿不匹配 → 目标页空态**：内容 60 条（scrollTop 500、25 行）→ 草稿改 `result`（当前结果保持、0 请求）→ 切名称（名称空态）→ 切回内容：缓存 query `needle` ≠ 草稿 `result` → 内容空态 + 草稿保留、0 行、无请求（缓存页仍留在内存，输入改回 needle 可恢复） |
| [57-content-result-no-results.png](57-content-result-no-results.png) | **新搜索替换当前页（内容）**：内容草稿 `result` + Enter → 新请求 2（result/content）从 0 完成 0 命中 → 内容无结果（`没有找到匹配的内容。`、0 行、无摘要、foot 隐藏） |
| [58-name-304-restored.png](58-name-304-restored.png) | **名称 `result` 304 结果**：切「名称」→ 空态（无缓存）→ Enter → 请求 3（result/name）→ `找到 304 个结果`、19 行、无选中；随后切回内容恢复缓存的无结果、再切名称恢复 304（均无新请求） |
| [59-draft-tab-before-close.png](59-draft-tab-before-close.png) | **草稿 + 切空页（关闭前）**：名称 304 恢复后草稿改 `draft-query`（304 结果/19 行保持、0 请求）→ 切「内容」→ 空态 + 草稿 `draft-query`、0 行、请求仍 3 |
| [60-reopened-active-page.png](60-reopened-active-page.png) | **空页关闭恢复活跃页自身缓存（复核 4）**：空页 + 草稿关闭后重开 → 恢复「内容 / `result` / `没有找到匹配的内容。`（0 命中 settled 页）/ 无摘要、foot 隐藏」；草稿与标签不覆盖记录、无新请求（不再默认名称空态） |
| [61-reopened-other-page.png](61-reopened-other-page.png) | **关闭后另一页也保留（复核 4）**：重开后切「名称」→ 恢复 `找到 304 个结果`、19 行、13376px、无选中、无请求（两页都在内存中） |
| [62-partial-restored-scroll.png](62-partial-restored-scroll.png) | **partial 页滚动/窗口保持（复核 4）**：内容暂停在 40 条、滚到 scrollTop 500 → 切「名称」（空态）→ 切回「内容」（输入 needle）→ `已找到 40 条匹配`、scrollTop 500、窗口 5..29 共 25 行、listHeight 1760px、无 loading、无选中、旧流 aborted at 40、无新请求 |
| [63-name-partial-restored.png](63-name-partial-restored.png) | **名称 partial 保留/恢复（复核 4）**：名称流暂停在 20 个结果 → 切「内容」（草稿 result 不匹配 → 空态）→ 切回「名称」→ `已找到 20 个结果`、窗口 0..18（19 行，无 loading 使窗口 +1）、listHeight 880px、无选中、无请求、旧流 aborted at 20 |
| [64-two-pages-after-jump-name.png](64-two-pages-after-jump-name.png) | **点击名称结果跳转 → 重开恢复活跃页（复核 4）**：点击 `big` 的名称行 → 父目录定位跳到 `/large/`（背景高亮 big-above-2m.txt、breadcrumb main-root › large）→ 重开恢复「名称 / `big` / `找到 1 个结果` / 1 行 / 44px / 无选中 / 无请求」 |
| [65-two-pages-after-jump-content.png](65-two-pages-after-jump-content.png) | **跳转后另一页仍保留（复核 4）**：重开后切「内容」→ 恢复内容页自己的 `big` 2 条 flat 行（`找到 2 条匹配`、`#L1C1-3` 与 `#L28002C301-303`、scrollTop 0、88px、无 loading、无名称行、无请求）；切回名称仍恢复 1 行 |
| [66-new-search-other-page-kept.png](66-new-search-other-page-kept.png) | **新搜索只替换当前页 + 另一页跨关闭重开仍在（复核 4）**：内容重新搜索 `needle`（60 条）后关闭再重开仍恢复内容 60；输入 `result` 切「名称」→ 名称页 `result` 304 结果仍在（`找到 304 个结果`、19 行、无请求、`allSearchCalls=4`） |
| [67-empty-query-retry-current-page.png](67-empty-query-retry-current-page.png) | **空查询重试只清当前页（复核 4）**：内容流截断为 4 行部分失败 → 清空输入 → 点「重试」→ 内容当前页被清除为空态（输入空、0 行、无摘要、foot 隐藏、无新请求、请求仍 5）；名称 304 页仍在内存中（下一步切名称可恢复） |
| [68-fallback-reopened-name.png](68-fallback-reopened-name.png) | **空页关闭 fallback 另一页（复核 4）**：内容页被空查询重试清空后停在空内容页关闭 → 重开 fallback 恢复另一页「名称 / `result` / `找到 304 个结果` / 19 行 / 无选中 / 无请求」（活跃 scope 无页 → 取另一页） |
| [69-fallback-content-empty.png](69-fallback-content-empty.png) | **被清除的页保持空态（复核 4）**：fallback 重开后切「内容」→ 空态 + 草稿 `result`、0 行、无旧结果、无请求（内容页已随空查询重试删除） |
| [70-no-pages-default-empty.png](70-no-pages-default-empty.png) | **无任何页 → 默认名称空态（复核 4）**：整页刷新（新文档清空内存中的两页）后打开搜索 → 默认「名称」空态、输入空、0 行、0 请求；关闭再开仍为空态 + 0 请求 |
| [71-partial-after-close-reopen.png](71-partial-after-close-reopen.png) | **内容 partial + 名称 settled 关闭重开两页保留（复核 4）**：内容 `needle` 暂停在 5 条 → 切名称（partial 存入内容页）→ 名称 `result` 完成 304 → 关闭重开恢复名称 304；输入改回 `needle` 切「内容」→ 恢复`已找到 5 条匹配`、5 行、220px、无 loading、无选中、无请求（旧流 aborted at 5） |
| [72-name-page-after-content-restart.png](72-name-page-after-content-restart.png) | **partial 重开后再重搜、另一页仍保留（复核 4）**：在恢复的内容 partial 上按 Enter → 第 3 个请求从 0（5 → 60 结果）；草稿改 `result` 切「名称」→ 名称页 304 仍在（`找到 304 个结果`、19 行、无请求、`allSearchCalls=3`） |
| [73-zero-inflight-switch-empty.png](73-zero-inflight-switch-empty.png) | **0 命中在途切标签：无内容可留（复核 4）**：内容流 paused at 0（`已找到 0 条匹配` + loading）时切「名称」→ 旧流 aborted at 0、内容页不缓存；名称空态 + 草稿 `zzz-no-match-zzz`、0 行、无请求；切回内容仍空态（无 loading、无行、无请求） |
| [74-failure-reopened.png](74-failure-reopened.png) | **整块失败页跨关闭恢复（复核 4）**：0 命中截断的整块失败页（`搜索失败，请重试。` + `重试`）关闭再重开 → 恢复 `data-state=failure`、input `zzz-fail`、0 行、foot 隐藏、无 loading、无新请求；请求仍 1（cut、done=false） |

## 检查项（85/85）

1. build: release binary is newer than the search sources and serves the visible-搜索 + per-tab page frontend (.gs-submit-text, new copy) + NDJSON endpoint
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
17. switching tabs while a stream is running aborts it immediately and keeps the received partial rows as that tab page (target 名称 empty state with the draft kept, no request)
18. switching back with a changed draft shows the content empty state (the cached partial belongs to query needle, not the draft result); no request, no loading, no old rows
19. switching back to the tab whose cached query matches the draft restores its received partial rows: 已找到 5 条匹配, 5 rows, no loading row, no auto-resume, no selection, old request still aborted, no new request
20. after restoring a partial page, explicit Enter starts a brand-new stream from zero (old request stays aborted; 5 → 60) and replaces the partial page instead of merging
21. a restored partial page keeps its rows, scroll position and window: 已找到 40 条匹配 at scrollTop 500 (25 rows), no loading, no selection, old stream aborted at 40, no new request
22. a streaming name page is kept the same way: switching away aborts and caches the received 20 items, switching back restores 已找到 20 个结果 with no loading row, no selection, old stream aborted at 20 and no new request
23. Enter on a restored name partial also starts a brand-new request from zero (5th request paused at 20 → 304 results); the old partial request stays aborted
24. switching away from a settled content page caches it and shows the target tab empty state (draft kept, no request, no old content rows)
25. switching back to the same-query tab restores that tab own cached results without a request (content 60 rows at scrollTop 500, 25 rows, no loading, no selection)
26. each tab keeps its own results for the same query: content big (2 flat rows) and 名称 big (1 big-above-2m.txt name row) restore separately with no new request
27. clicking a name result (route change to /large/) closes the overlay and saves both pages; reopening restores the active 名称 page (找到 1 个结果, big-above-2m.txt, input big, no request, no selection)
28. after the jump the other tab is still its own cached data: switching to 内容 restores the 2 flat big rows (找到 2 条匹配, scrollTop 0, no loading, no selection, no name rows) and switching back restores the 名称 row — no new requests, no mixing
29. typing a new draft keeps the current results and never searches or aborts; switching tabs with a changed draft does not match the cached page — the target tab shows its empty state with the draft kept
30. a new search replaces only the current tab page; per-tab caches keep 内容 no-results and 名称 304 results apart (same query result, both restore on switching with no requests)
31. closing on an empty page with an unsubmitted draft restores the active tab own saved page (内容 result no-results, draft ignored) and the other tab page survives too (switching to 名称 restores its 304 results; no requests)
32. a new search replaces only the current tab page: content needle 60 replaces the content page; the 名称 304 page survives in-session AND across a close/reopen — after reopen content needle 60 is restored, and switching to 名称 with draft result restores the 名称 304 page (no request, allSearchCalls 4)
33. empty-query retry clears only the current tab page: a content partial failure (4 rows) + cleared input + 重试 → content empty state with no request and no rows kept; the 名称 304 page is still in memory and restores on switching (allSearchCalls stays 5)
34. closing on an empty tab whose scope has no saved page falls back to the other tab page on reopen (名称 304 restored, input result, no request); the cleared 内容 page is still empty after switching back (no old results)
35. no saved pages: after a full page load (which clears the in-memory pages) the search opens on the default 名称 empty state; closing and reopening without a search stays empty with zero requests
36. a settled whole-block failure page is kept like any settled page: closing and reopening restores 搜索失败，请重试。 + 重试 (data-state failure, input zzz-fail, no rows, foot hidden, no loading, no new request)
37. closing on the settled 名称 page keeps both pages: reopen restores the active 名称 304 page (input result, no request); typing needle and switching to 内容 restores the interrupted content partial (已找到 5 条匹配, 5 rows, no loading, no selection, old request aborted at 5, no new request)
38. Enter on the restored content partial starts a brand-new stream from zero (第 3 个请求 paused at 5 → 60 results; old partial request stays aborted); the 名称 304 page is still its own cached data and restores when switching with draft result (no request, allSearchCalls 3)
39. Enter always submits a search; there is no keyboard row selection or Enter-opens-row path
40. content flat stream: 已找到 3 条匹配, one row per matched line with left snippet (mark) + right file name/line number, 44px rows with 1px separator, fixed three columns, no groups/expand/stop/whole-block loading, no selected row, new foot hint
41. content stream: fixed bottom loading row (spinner + 正在搜索…) sits after .gs-body and before .gs-foot while counts rise; no retry/stop button visible
42. content stream grows 已找到 3 → 已找到 6 条匹配; rows append in walk/line order at scrollTop 0 and no hit is selected (no aria-activedescendant / aria-selected=true)
43. append (40 → 50 hits): scrollTop stays 260, rendered rows/ids/positions are untouched (no selected row), list height + summary grow, loading row does not move
44. append: scrolling down reveals the new rows at the end (gs-opt-50 = a-25.txt line 2); window is viewport ±6 only and no row is selected
45. natural end: 找到 60 条匹配, loading row hides, no pagination/expand copy or old nodes, list height = 60 × 44, scroll position did not jump on completion
46. windowed large result (streaming 1200/3000, no selected row): only viewport ±6 rows exist in DOM — rows 0..17, 18 options, small DOM, list height = 1200 × 44, selectedId/active empty
47. windowing follows scroll: at scrollTop 26400 only rows 594..617 render (24 rows, no selected row); gs-opt-601 is bulk-lines.txt line 601
48. append while scrolled (1200 → 2200 hits): scrollTop 26400 and rendered rows stay identical, list height 96800 and summary 已找到 2200 条匹配 grow, loading row stays fixed
49. windowed large result done (3000 matches, no selection): 找到 3000 条匹配, loading hides (body grows by one row), mid-scroll window stays 594..618 (25 rows), list height 132000, DOM remains bounded
50. windowing at the bottom (no selection): only rows 2981..2999 render; gs-opt-3000 is bulk-lines.txt line 3000 and nothing is selected
51. keyboard on a windowed list: ArrowDown/ArrowUp never select, never scroll and never start a request — 19 rows stay at the bottom (2981..2999) with no aria-activedescendant
52. big file UI: >2MiB file yields 2 rows; the line after 2 MiB shows a display window with … and the hit mark, while href/aria/title locate the full source line
53. long query UI: 130-char query accepted with no input maxlength; single row shows the complete 144-char line, a 130-char mark and href #L1C8-137
54. name stream: windowed folder/file rows (no .gs-group/.gs-section wrappers, no selected row) — 已找到 20 个结果, folder row first with folder icon + trailing slash, file rows with draft icon + highlighted path + full-path title, no right meta, loading row visible, new foot hint
55. name done windowed (304 results, no selection): 找到 304 个结果, list height 304 × 44, DOM stays ≤19/25/19 rows at top/mid/bottom, folder/file visuals unchanged, tail order result-archive → log → result/summary.txt
56. name restore (completed): reopened record rebuilds from data as a window (25 rows at scrollTop 6600), keeps 找到 304 个结果, scrollTop and focus, no selected row and no new _search request
57. name restore (interrupted): 已找到 30 个结果 without loading row; scrollTop 500, window grows from 24 to 25 rows when the loading row hides, no selected row, focus restored; no new request
58. name scope parent locate: clicking the folder row closes the overlay and locates/highlights result/ in the parent directory (unchanged)
59. name long path window (desktop): 12 chars before the first match, 160-char window with leading/trailing …, mark visible inside the path, full path in title/aria/href
60. name long query (>160) window (desktop): first match kept whole and the window extends past 160; mark starts inside the visible path, title/aria/href hold the full path
61. name long row parent locate: clicking the long-named file row closes the overlay and returns to the parent directory with that file row highlighted
62. name long path window (mobile 390): same 12/160 window, mark visible, full-path title, no horizontal overflow
63. name long query (>160) window (mobile 390): first match kept whole and visible at the left, full-path title, no horizontal overflow
64. partial failure (stream cut after 4 hits, no done): 4 rows kept as 已找到 4 条匹配 with bottom error icon + 搜索失败，请重试。 + 重试 (visible), no whole-block failure, no selected row
65. retry: rows/list clear, count returns to 已找到 0 条匹配, loading row returns and a new same-query/same-scope request starts from zero
66. retry completes: 找到 60 条匹配, windowed rows render from the same data order (row 60 = a-30.txt line 2), loading hides, new request done
67. zero-hit stream: 已找到 0 条匹配 + loading row; no no-results copy, no rows, no whole-block state
68. a 0-hit stream in flight has nothing to keep: switching away aborts it at 0 with no content page cached, the target 名称 is empty with the draft; switching back shows the content empty state (no loading, no rows, no new request)
69. zero-hit completion: content shows 没有找到匹配的内容。 and name shows 没有找到匹配的文件或目录。 with foot hidden and no summary/loading row (switching to 名称 shows its empty state; Enter runs the name search)
70. a settled 0-hit page is cached like any settled page: switching back to 内容 with the same query restores 没有找到匹配的内容。 (no summary, foot hidden, no request, no loading), while the 名称 no-results page stays cached too
71. zero-hit failure: whole-block 搜索失败，请重试。/重试; retry restarts from 已找到 0 条匹配 + loading row and completes to the content no-results copy
72. click interrupt: a real click on row gs-opt-3 (a-02.txt line 1) — with no keyboard selection — closes the overlay, navigates to /a-02.txt#L1C1-6, aborts the fetch signal, cancels the reader and delivers no further hits
73. jump target: source page shows the 21px match box and 21px row band for #L1C1-6, aligned with the #L1 line anchor; page text contains the clicked line
74. server health after abort: a subsequent unprobed stream still completes with 60 hits + done
75. restore after jump (content): reopened interrupted record has 5 rows, 已找到 5 条匹配, no loading row, no selected row and no aria-activedescendant, same scrollTop and focus; no new _search request
76. restore (interrupted content, scroll): no selected row before or after; 已找到 35 条匹配 with no loading row; scrollTop 300; window grows from 25 to 26 rows when the loading row hides; no new request
77. restore (completed content): reopened record shows 找到 60 条匹配, window at scrollTop 500 (25 rows), no selected row/aria-activedescendant, focus restored, no loading row and no new _search request
78. --max-preview=300 rows: oversized.txt rows carry locate:false aria/title copy (仅打开文件 / 文件过大，仅打开文件) and a plain file href without #L; small.txt row keeps #L1C1-9 with 第 1 行 copy
79. over --max-preview click: opens /oversized.txt with no hash, lightweight source page (data-source-lite=1 + notice) at the top, no range highlight and no #L anchors
80. under --max-preview row click: opens /small.txt#L1C1-9 with the 21px match box and 21px row band aligned to #L1
81. fixed columns (desktop 1440): 3 tracks 1fr / 220px / 56px with 16px gaps, .gs-meta display:contents, snippet in plain 13/20 ellipsis, file name right-aligned ellipsis, line number right-aligned tabular; same column edges for short/long names and lines 1/250/1000 (long name truncated, title = full path)
82. ArrowDown/ArrowUp never select a row and change no column geometry — no aria-activedescendant, no aria-selected=true, idle row backgrounds, identical file/line/snippet rects and grid tracks on desktop
83. fixed columns (mobile 390): 3 tracks 1fr / 104px / 40px with 8px gaps, 48px rows, no horizontal overflow; long name truncated with full-path title, lines 1/250/1000 fit the 40px column, no selected row and no geometry change after ArrowDown
84. mobile 390: content flat rows are 48px tall with snippet + file/line meta, bottom loading row visible, no horizontal overflow, no stop button, no selected row
85. screenshots: 74 PNGs — 69 desktop 1440×900, 5 mobile 390×844

## 用户复核 4：流式 partial 保留 + 两页跨关闭/跳转保留 + 新搜索只替换当前页（行为与不变量）

- **流式中切标签：先保留已收 partial 再 abort**：内容流暂停在 5 条命中（`已找到 5 条匹配`、5 行）时切「名称」→ 旧请求 `aborted=true`、`deliveredAtAbort=5`、`readerCancelled=true`、`done=false`、`paused=false`；5 行 partial 存入内容页（`session.pages` 与模块级 `savedPages`，phase=interrupted）；目标「名称」无缓存 → 空态（草稿 `result` 保留、0 行、无摘要/无 loading、foot 隐藏、无选中、无请求）。证据：检查 17；截图 42。
- **切回同 query 恢复 partial 页**：输入改回 `needle`（等于缓存 query）、切走再切回「内容」→ 恢复 `已找到 5 条匹配`、5 行、listHeight 220px、`moreHidden=true`（无 loading 行）、foot 可见、无选中、焦点输入、无新请求；旧请求仍 aborted、`allSearchCalls=1`。输入不同（`result`）时切回 → 内容空态 + 草稿保留，不显示缓存 partial（缓存页仍在内存，改回 query 后可恢复）。证据：检查 18/19；截图 43/56。
- **partial 页保持滚动/窗口**：内容暂停在 40 条、滚到 `scrollTop 500` → 切「名称」（空态）→ 切回「内容」（输入 needle）→ `已找到 40 条匹配`、`scrollTop 500`、窗口 5..29 共 25 行、`listHeight=1760px`、无 loading、无选中、旧流 aborted at 40、无新请求。证据：检查 21；截图 62。
- **名称 partial 同样保留/恢复**：名称流暂停在 20 项 → 切「内容」（草稿 result 不匹配 → 空态）→ 切回「名称」→ `已找到 20 个结果`、窗口 0..18（19 行；去 loading 后比流式时多 1 行）、`listHeight=880px`、无 loading、无选中、旧流 aborted at 20、无请求。证据：检查 22；截图 63。
- **恢复 partial 后 Enter 从 0 重搜**：内容恢复 5 条后按 Enter → 新请求 2（needle/content）从 0 暂停在 5 → `已找到 5 条匹配` + loading、5 行、220px；放行后 `找到 60 条匹配`、19 行；旧请求保持 aborted，partial 页被替换而非合并。名称恢复 20 后按 Enter → 第 5 个请求从 0 到 `找到 304 个结果`；旧请求保持 aborted。证据：检查 20/23；截图 44。
- **0 命中在途：无内容可留**：0 命中流（`已找到 0 条匹配` + loading）时切「名称」→ 旧流 aborted at 0、内容页**不缓存**（phase=interrupted 且 0 行 → 不保存）；切回内容仍空态（无 loading、无行、无请求、草稿保留）。而 settled 0 命中页（`没有找到匹配的内容。`）会缓存：切走再切回同 query → 恢复该页（无请求）。证据：检查 67/69；截图 73/34。
- **settled 切页缓存 + 同 query 恢复**（复核 3 保留）：内容 60 完成（scrollTop 500、25 行）→ 切名称（名称空态）→ 切回内容 → 恢复 60/25 行/scrollTop 500/2640px/无 loading/无选中/无请求。证据：检查 24/25；截图 45/50。
- **名称/内容两页分离（同 query `big`）**：内容 `big` → 2 条 flat 行（`#L1C1-3`/`#L28002C301-303`、88px）；名称 `big` → 1 条名称行 `large/big-above-2m.txt`（父目录定位 `/large/`、44px）；切回各自恢复自身数据、无混入、无新请求。证据：检查 26；截图 53/54/55。
- **点击名称结果跳转（路由变化）后两页保留**：在内容页 2 条 + 名称页 1 条（同 query `big`）状态下真实点击名称行 → 父目录定位跳到 `/large/`（出现 `.dir-row.is-return` = `big-above-2m.txt`、浮层关闭）→ 重开恢复活跃的「名称」页（`找到 1 个结果`、1 行、input `big`、无请求、无选中）→ 切「内容」恢复内容页自己的 2 条 flat 行（`scrollTop 0`、88px、无 loading、无选中、无名称行、无请求）→ 再切「名称」仍恢复 1 行；`allSearchCalls=3`。证据：检查 27/28；截图 64/65。
- **关闭/重开保留两页；空页关闭恢复活跃页自身缓存**：名称 304 + 内容 result no-results 都缓存时，在名称页输入草稿 `draft-query` 并切到空内容页（缓存 query result ≠ 草稿 → 空态）→ Esc 关闭 → 重开恢复**活跃 scope（内容）自己的缓存页** `没有找到匹配的内容。`（input `result`、无摘要、foot 隐藏、无请求；草稿与标签不覆盖记录），切「名称」恢复 304（无请求）。证据：检查 31；截图 59/60/61。
- **空页关闭 fallback 另一页**：当活跃 scope 没有已保存页时（内容页被空查询重试清除、名称 304 仍在），停在空内容页关闭 → 重开 **fallback 恢复另一页**「名称 / result / 304 / 19 行」；切回内容仍为空态（被清除的页保持空态、无旧结果）。证据：检查 34；截图 68/69。
- **内容 partial + 名称 settled 关闭重开两页保留**：内容 `needle` 暂停 5 条 → 切名称（partial 存入内容页）→ 名称 `result` 304 完成 → Esc 关闭 → 重开恢复名称 304；输入改回 `needle` 切内容 → 恢复 partial `已找到 5 条匹配`、5 行、220px、无 loading、无选中、无请求（旧流 aborted at 5）；在恢复的 partial 上按 Enter → 第 3 个请求从 0（5 → 60）；草稿改 `result` 切名称 → 名称 304 仍可恢复（无请求）。证据：检查 37/38；截图 71/72。
- **新搜索/带查询重试只替换当前页**：内容重新搜索 `needle`（60 条）替换内容页；名称 304 页保留（会话内与跨关闭重开都在）——关闭重开恢复内容 60，输入 `result` 切名称 → 恢复名称 304（无请求，`allSearchCalls=4`）。证据：检查 32；截图 66。
- **空查询重试只清当前页**：内容部分失败（截断 4 行、`已找到 4 条匹配` + 重试）→ 清空输入 → 点「重试」→ 内容页被清除为空态（input 空、0 行、无摘要、foot 隐藏、无新请求、请求仍 5）；名称 304 仍在内存，输入 `result` 切名称 → 恢复 304（无请求）。证据：检查 33；截图 67。
- **整块失败页也保留**：0 命中截断的整块失败页（`搜索失败，请重试。` + `重试`，`data-state=failure`）关闭重开 → 恢复失败块与重试按钮（input `zzz-fail`、0 行、foot 隐藏、无 loading、无新请求、请求仍 1）。证据：检查 36；截图 74。
- **无任何页 → 默认名称空态**：整页刷新（新文档，清空内存中的两页；不写 localStorage/存储）后打开搜索 → 默认「名称」空态、输入空、0 行、0 请求；关闭再开仍为空态 + 0 请求。证据：检查 35；截图 70。
- **共享输入框 / 草稿**：恢复某页时输入框填该页 query（不做每页独立输入）；输入/清空/重输零请求、不中止当前流、不清当前结果（检查 16/29）；草稿不进入记录；恢复页后输入变化不会自动恢复其他页，必须 query 匹配且再次切到该页（检查 18/56）。证据：检查 16/18/29；截图 42/56。
- **保留（复核 1/2/3 回归）**：可见「搜索」按钮 + 左侧放大镜 + Enter 三入口、空态新文案（10–15）；Enter 永远只搜索、无键盘选行/无 `aria-activedescendant`/无 `aria-selected=true`（39、72–75）；名称长路径窗口 12/160 + 完整 title（59–63）；内容固定三列 220/56/16 与 104/40/8（81–83）；行高 44/48；窗口视口 ±6；追加不顶；点击行中断 + 21px 源码高亮；失败/重试；0 命中；超限 `locate:false`/轻量页；移动端 48px/无溢出（39–84）。

## 关键实测数据

| 项 | 实测（`stream-check.json` `data`） |
|---|---|
| 构建 | `target/release/mirador` mtime **04:29:56** ≥ 最新源码 `index.ts` **04:28:38** / `view.ts` 03:45:57 / `search.css` 03:37:21；`/_assets/app.js` 解码双层转义后 `hasLineCopy/hasFlatRow/hasNameRow/hasLocateFalseCopy/hasExplicitSubmitCopy/hasFootCopy/hasSearchButton/hasSubmitTextButton` 全为 true，`hasOldIconEmptyCopy/hasOldSelectionCopy/hasOldEmptyCopy/hasOldExpandCopy/hasOldPagingCopy` 全为 false；HEAD `_search` 200、`application/x-ndjson`、`content-length: 0`；主根 340 文件 |
| 空态与按钮 | 名称空态 = `输入关键词，按 Enter 或点击搜索，搜索文件名或目录名。`；内容空态 = `输入关键词，按 Enter 或点击搜索，搜索文件内容。`；空态 foot 隐藏但文案 `Enter 搜索 · Esc 关闭`、focus=gs-input、0 请求；切内容标签 0 请求。左侧 `.gs-submit`：BUTTON/type=button、aria/title=搜索、`data-gs-search`、`31.95×39.93`（32×40）、图标 `19.97×19.97`（20×20）、left 390.54/right 422.49、输入框 426.48–967.59、在 `.gs-field`（381.56–1058.44）内且在输入框左侧、透明背景、`cursor:pointer`、1 个 SPAN 子节点。右侧 `.gs-submit-text`：BUTTON/type=button、class `action primary gs-submit-text`、text=搜索、`data-gs-submit-text`、无 aria-label/title、`65.89×39.93`、padding 0 18、left 977.58/right 1043.47、bg `rgb(35,100,136)`、白字、`fontWeight 500`、radius 9999px、0 子节点、在 `.gs-field` 内且位于输入框右侧 |
| 空词与三入口提交 | 空草稿：点左侧图标、点可见「搜索」、Enter 均 0 请求、焦点回 gs-input；输入 `needle` 后 0 请求；点「搜索」→ 请求 1（needle/content）暂停 2 命中 → `已找到 2 条匹配`、2 行、listHeight 88px、loading 可见、foot `Enter 搜索 · Esc 关闭`、focus=gs-input、无选中；放行 → `找到 60 条匹配`、19 行；清空输入后 60 结果保持、请求仍 1；重输 `needle` 后点左侧图标 → 请求 2 暂停 2 命中、`已找到 2 条匹配`、2 行、焦点输入 → 放行 60 |
| 流式中切标签 → 保留 partial | 内容暂停 5 条；草稿 `result`/清空/重输 `result`：请求仍 1、旧 `paused=true/aborted=false/deliveredHits=5`、5 行保持；切「名称」→ 旧 `aborted=true/deliveredAtAbort=5/readerCancelled=true/done=false/paused=false`；名称空态（草稿 `result`、0 行、无摘要、foot 隐藏、无选中、焦点输入）、请求仍 1；切回内容（草稿 `result`）→ 空态 + 草稿，请求仍 1；改回 `needle`、切走再切回 → `已找到 5 条匹配`、5 行、220px、`moreHidden=true`、foot 可见、无选中、焦点输入、请求仍 1、旧请求 aborted/`deliveredHits=5`、`allSearchCalls=1`；Enter → 请求 2 从 0 paused 5 → `已找到 5 条匹配`、5 行、220px → 放行 `找到 60 条匹配`、19 行；请求 2 done/60、请求 1 仍 aborted |
| partial 滚动保持 + 名称 partial | 内容 paused 40、scrollTop 500 → 切名称（空态、草稿 needle）→ 切回内容 → `已找到 40 条匹配`、scrollTop 500、窗口 5..29（25 行）、`listHeight=1760px`、`moreHidden=true`、无选中、旧请求 aborted/`deliveredAtAbort=40`、无新请求。名称 paused 20（流式 18 行）→ 切内容（草稿 result → 空态）→ 切回名称 → `已找到 20 个结果`、窗口 0..18（19 行）、`listHeight=880px`、`moreHidden=true`、无选中、旧请求 aborted/`deliveredAtAbort=20`、请求仍 4；Enter → 请求 5 从 0 paused 20 → 放行 `找到 304 个结果`、19 行、请求 5 done/304、请求 4 仍 aborted |
| settled 切页与恢复（复核 3 保留） | 内容 `needle` 完成 60：scrollTop 500、窗口 5..29（25 行）、listHeight 2640px；切「名称」→ 空态（草稿 needle、0 行、无请求、无内容行）；切回「内容」→ 恢复 `找到 60 条匹配`、scrollTop 500、窗口 5..29（25 行）、2640px、foot 可见、无 loading、无选中、gs-opt-6 在/gs-opt-1 不在、请求仍 1、`allSearchCalls=1` |
| 两页分离 + 名称行跳转（复核 4） | 内容 `big` → 2 flat 行（`#L1C1-3`、`#L28002C301-303`、88px）；名称 `big` → 1 名称行（`large/big-above-2m.txt`、`/large/`、44px）；各自恢复无混入。点击名称行 → `location.pathname=/large/`、浮层关闭、`.dir-row.is-return` = `big-above-2m.txt`；重开 → 恢复名称（`找到 1 个结果`、1 行、input `big`、44px、无选中、焦点输入、请求仍 3、`allSearchCalls=3`）；切内容 → 恢复 2 flat 行（`找到 2 条匹配`、scrollTop 0、窗口 0..2、88px、无 loading、无选中、无名称行、请求仍 3）；再切名称 → 1 行（请求仍 3） |
| 关闭/重开两页 + 空页恢复活跃页 | 名称 304（19 行）+ 内容 result no-results 都缓存；名称草稿 `draft-query` → 切内容（缓存 query result ≠ 草稿 → 空态、0 行、草稿保留、请求仍 3）；Esc 关闭（请求 3 done/未 abort）；重开 → 恢复**内容**页 `没有找到匹配的内容。`（input `result`、0 行、无摘要、foot 隐藏、焦点输入、a11y 无选中、请求仍 3）；切名称 → 恢复 `找到 304 个结果`、19 行、13376px、无选中、请求仍 3、`allSearchCalls=3` |
| 新搜索只替换当前页（跨关闭） | 内容重新搜索 `needle` → 请求 4（needle/content）done 60 → 内容页 60/19 行（请求 4）；名称 304 保留；Esc 关闭重开 → 恢复内容 `needle` 60（input needle、19 行、无选中、焦点输入、请求仍 4、`allSearchCalls=4`）；输入 `result` 切名称 → 恢复名称 `result` 304（19 行、13376px、无内容行、无选中、请求仍 4、`allSearchCalls=4`） |
| 空查询重试 + fallback | 内容流截断 4 行部分失败（`已找到 4 条匹配`、重试可见、请求 5 cut、done=false、deliveredHits=4）→ 清空输入（4 行保持、input 空）→ 点「重试」→ 内容空态（`输入关键词，按 Enter 或点击搜索，搜索文件内容。`、input 空、0 行、无摘要、foot 隐藏、`listHeight=null`、无选中、无新请求、请求仍 5、`allSearchCalls=5`）；输入 `result` 切名称 → 恢复 304（19 行、请求仍 5）；再切内容（空态、草稿 result）→ Esc 关闭 → 重开 **fallback** 恢复名称 304（input result、19 行、13376px、无选中、无请求、`allSearchCalls=5`）；切内容 → 空态 + 草稿 result、0 行（被清除的页保持空） |
| 整块失败页 / 无页默认 | 内容 `zzz-fail` 截断 0 命中 → 整块失败（`搜索失败，请重试。`+重试、`state=failure`、请求 1 cut/done=false）→ Esc 关闭 → 重开 → 恢复失败块（`data-state=failure`、input `zzz-fail`、0 行、无摘要、foot 隐藏、`stateBlocks=1`、重试可见、焦点输入、无选中、请求仍 1、`allSearchCalls=1`）。整页刷新后打开搜索 → 名称空态、input 空、0 行、0 请求；关闭再开仍空态 + 0 请求 |
| 0 命中（复核 4） | 流式 `已找到 0 条匹配` + loading（33）；在途切名称 → 旧流 aborted/`deliveredAtAbort=0`/done=false、内容页不缓存、名称空态（草稿 `zzz-no-match-zzz`、0 行、foot 隐藏）→ 切回内容空态（0 行、无摘要、foot 隐藏、无 loading、无请求）；Enter → 请求 2 从 0 放行 → 内容 `没有找到匹配的内容。`（请求 2 done）；切名称 → 空态（无缓存）→ Enter → 请求 3 → 名称 `没有找到匹配的文件或目录。`；切回内容（同 query）→ 恢复内容无结果（无请求、请求仍 3）；输入 `qqq-zero-fail-qqq`、cut 0 → 整块失败（请求 4 cut/done=false/0）；重试请求 5 paused 0 → 放行 → 内容无结果（请求 5 done） |
| Enter 永远搜索 / 无键盘选行 | 内容 60 完成：19 行、`找到 60 条匹配`、foot `Enter 搜索 · Esc 关闭`；ArrowDown 后仍 19 行（id 0..18 不变）、scrollTop 0、行背景全透明、selectedId/active=null、hasActiveDescendant=false、selectedRowCount=0、请求仍 1、path `/`；ArrowUp 后同上；再 Enter → 请求 2 从 0、`已找到 0 条匹配` + loading、0 行、listHeight 0px、不导航、无选中；放行 → 60/19 行 |
| 内容 flat 流式与追加 | 摘要样本 `已找到 3/6/50 条匹配` → `找到 60 条匹配`；行高 44、1px 分隔线、固定三列、无选中；3 条时 body 272–404 / more 404–440（36px）/ foot 440–479；真实滚轮后 scrollTop 0→260，追加 40→50 后仍 260、24 行 id/位置不变、loading 784–820 不变；滚到底 1688 → 窗口 32..49（18 行）；自然结束 scrollTop 保持 1688、窗口 0..18（19 行）、底部窗口 32..56（25 行）、listHeight 2640、`.gs-body` 115 节点、总 5,695；输入框 maxlength=null |
| 窗口化大结果（3000 行） | 流式 1200：窗口 0..17（18 行）、listHeight 52800、堆 2.41MB；滚到 26400：窗口 594..617（24 行，无选中）；追加 2200：scrollTop 仍 26400、窗口不变、listHeight 96800、堆 2.77MB；完成 3000：窗口 594..618（25 行）、listHeight 132000、堆 3.48MB；滚到底 131452：窗口 2981..2999（19 行）、堆 3.64MB；堆全程 1.36 → 2.41 → 2.61 → 2.77 → 3.48 → 3.64 MB；探针 started 482ms / 首命中 494ms（12ms）/ done 1569ms（受控 1087ms）；ArrowDown/ArrowUp 后 scrollTop 仍 131452、19 行、无选中、请求仍 1、path `/` |
| 去限制：行数/大小/行文本/查询 | bulkmark 3000 命中；manytoken 260 命中（末条 `/many-lines.txt#L260C1-9`）；`big-above-2m.txt` 2,240,740B、2 命中（行 1 + 行 28002），行 28002 完整 708 字符、`#L28002C301-308`、locate=true、显示窗口 282 字符；130 字符查询 1 命中（144 字符、mark 130、`#L1C8-137`）；无 maxlength |
| 名称范围窗口化 | 304 结果（head：`dir:result`、`file:result-001.txt`…；tail：`dir:result-archive`、`file:result-archive/log.txt`、`file:result/summary.txt`）；流式 20 条：18 行（0..17）、无选中、listHeight 880；完成 304：顶部 19 行（0..18）、6600 → 144..168（25 行）、底部 285..303（19 行）、listHeight 13376；行 151=`result-150.txt`；点击目录行定位父目录 `result/` |
| 名称长路径窗口（桌面/移动） | 查询 `namewindowtoken` → 249 字符文件名：pathText 长 162 = `…`+12 个 a+`namewindowtoken`（15）+其余+`…`；markIndex=13；mark 完整位于 path 内；title/aria-label/data-gs-path 为完整 249 字符名、href `/`；长查询 `q`×170：pathText 长 181 = `name-long-`（10）+170 字符 mark+`…`（首命中完整保留、窗口扩到 180）；markIndex=10；title 完整 184 字符名；移动无横向溢出（doc/body/list scrollWidth=390）；长行点击父目录定位完整文件名 |
| 记录恢复（无选中，复核 2/3 保留） | 内容点击中断（5 条）：重开 5 行、`已找到 5 条匹配`、无选中、无 loading、无新请求；内容中断（35 条、scrollTop 300）：关闭前窗口 0..24（25 行）→ 恢复 0..25（26 行）、无选中、无新请求；内容完成（60 条、scrollTop 500）：恢复 5..29（25 行）、无选中、无新请求；名称完成（304 条、6600）：恢复 25 行 144..168、无选中、无新请求；名称中断（30 条、500）：恢复 5..29（25 行，关闭前 24 行）、无选中、无新请求 |
| 点击中断 + 源码高亮 | 内容流暂停 5 命中（无键盘选中）直接点击 gs-opt-3（a-02.txt 行 1）→ 浮层关闭、`/a-02.txt#L1C1-6`；`aborted=true`、`abortAt=738ms`（start 500ms）、`deliveredHits=deliveredAtAbort=5`、`readerCancelled=true`、`done=false`、`allSearchCalls=1`；源码页 21px 命中盒 + 21px 整行蓝带对齐 `#L1`；页面含被点击行文本；abort 后未探针流：200、60 hits、done scannedFiles=340、took 35ms、wall 38.96ms、首条 2.65ms |
| 部分失败 + 重试 | 4 命中后截断（cut=true、done=false、deliveredHits=4、linesSeen=5）：4 行保留、`已找到 4 条匹配` + 底部 error 图标 +「搜索失败，请重试。」+「重试」、foot 新提示；重试新请求 id2 暂停 0 → `已找到 0 条匹配`、0 行、listHeight 0px、loading 回归；放行 → `找到 60 条匹配`、0..18（19 行）、listHeight 2640 |
| 超 --max-preview（300B） | API 3 命中：oversized.txt 行 1/3 `locate:false`、href `/oversized.txt`；small.txt 行 1 `locate:true`、`/small.txt#L1C1-9`；UI：超限行 aria/title（`打开 oversized.txt（仅打开文件）`/`oversized.txt（文件过大，仅打开文件）`）；点击超限行 → `/oversized.txt` 无 hash、`data-source-lite=1`、轻量提示、无高亮/无 `#L` 锚点、scrollTop 0；点击 small.txt 行 → `/small.txt#L1C1-9`，21px 命中盒（宽 70px）+ 21px 蓝带对齐 `#L1`；`--max-preview=0` 时 3 行全部 locate=true |
| 固定三列 + 无选中 | 桌面：`grid-template-columns: 376px 220px 56px`、gap 16、file 宽均 220、line 宽均 56、snippet 宽均 376、spread 0、padding 18/16、`.gs-meta display:contents`、片段 13/20 ellipsis、文件名右对齐省略（短名 220/220 不截断；长名 435/220 截断、title 完整）、行号右对齐 tabular（1/250/1000 均 56/56 fit）；ArrowDown/ArrowUp：selectedId/active=null、rowSelected 全 false、hasActiveDescendant=false、selectedRowCount=0、rowBgs 全透明、几何与网格完全不变、focus=gs-input；移动：`208px 104px 40px`、gap 8、file 104、line 40、行高 48、padding 12/10、无横向溢出；ArrowDown 后无选中且几何不变 |
| 移动端 390×844 | `已找到 2 条匹配`、行高 48（top 0px/48px、listHeight 96px）、片段+文件名/行号、无选中、loading（moreRect 808–844，body 198–808）、doc/body/list scrollWidth=390、dialog 0–390×844、foot display none、无停止按钮 |

## 全量验收与压测（由 lead 最后覆盖）

`run-all-summary.txt` 与 `perf-search.log` 已由 lead 在本轮（04:29 二进制）全量/压测后覆盖：`ALL LOCAL CHECKS PASSED` **284s**（功能集成 228.3s）、Rust 670/0/1、96 features/**10,987** assertions、74 contracts、1703 分支行、doc links **3269**、冒烟 7/0；`perf-search` 小根首条 4ms/总 54ms、5,200 行首条 3ms/总 164ms、abort 3ms、RSS 191.6MB。本目录 `final/build.mjs` 的 85/85 检查与 74 张截图使用 04:29:56 二进制（`generatedAt` 04:49:56）。

## 原型 → 最终实现差异

- **原型**（[../prototype/README.md](../prototype/README.md)）：真实 release 服务 + Chrome，但把**真实文件组流拆平成行**，并将原型 DOM/样式/虚拟列表 JS **注入**真实搜索浮层；仅演示内容行布局、窗口化、追加不顶、注入恢复、注入失败行与移动端；未改生产代码；不覆盖名称窗口化、数据快照恢复、去限制、超限打开模式、per-tab 缓存、可见「搜索」按钮、两页跨关闭保留。原型是**确认前**方向：**默认选中首行**、行高 40px、未固定列宽、键盘提示为「↑↓ 选择 · Enter 打开/定位 · Esc 关闭」、空态「输入关键词，搜索…」、无可见「搜索」按钮。
- **最终实现（复核 4）**：服务端内容范围直接发**行级 hit**；名称范围 item 不变；两范围固定行高窗口化（44/48、视口 ±6，**无选中行**）；数据快照恢复；去限制；超限打开模式；**仅显式 Enter/可见「搜索」按钮/左侧放大镜按钮发起搜索**（输入/清空零请求、不中止、不清当前结果）；**「名称 / 内容」是独立结果页**：流式中切标签先缓存已收 partial 再 abort、切回同 query 恢复「已找到 N…」无 loading 不自动续搜；settled 页缓存；仅当缓存 query===当前 trim 输入才恢复，否则空态保草稿；**两页结果页跨关闭/点击结果跳转/路由变化保留**（模块级 `savedPages` + `restoreScope` + `persistForReopen`；重开恢复离开时活跃页，活跃页无页则回退另一页，都无则默认名称空态；整页刷新清空）；新搜索/带查询重试只清当前页 `savedPages`/`session.pages` 并替换，另一页跨关闭保留；空查询重试只清当前页；无 `lastSnapshot`/`saveSnapshot`；**无 ↑↓ 选中 / Enter 打开 / aria-activedescendant / 选中 CSS**；名称行长路径窗口 12/160（长查询 >160 首命中完整保留可扩展）与完整路径 title；键盘提示「Enter 搜索 · Esc 关闭」、空态文案（「按 Enter 或点击搜索」）；内容固定三列 220/56/16 与 104/40/8；行高 44/48。
- 原型截图（9 张）保留为确认前方向图；最终 74 张截图与 85 项检查为本实现证据。

## 实现缺陷、断言修正与行为说明

- **真实实现缺陷**：本批最终实现（二进制 04:29:56）**未发现缺陷**。脚本首跑（84 项版本）82/84；补齐整块失败页恢复后首跑 84/85；失败均为证据脚本断言口径问题，修正后复跑 85/85：
  1. **partial + settled 场景切标签后的草稿期望**：脚本把切到「名称」后的 input 期望写成 `result`，实际此时草稿仍为 `needle`（草稿改成 `result` 是在切到名称、准备发起名称搜索之前才做）；实际行为正确，期望改为 `needle`。
  2. **空查询重试后的焦点**：脚本断言点「重试」（输入为空）后焦点仍在 `gs-input`；源码 `retrySearch` 的空查询分支只清当前页并渲染空态、不主动 focus（非任务要求）。删除该焦点断言并把 `focus` 记录进 detail；带查询的重试仍保持输入框焦点（既有失败/重试与空查询重试完成路径已覆盖，检查 64–65、70）。
  3. **整块失败页测试跑在默认标签**：补齐的失败页关闭/重开检查最初未先点「内容」标签，搜索在默认「名称」上执行、恢复后 activeTab=名称；检查前先真实点击「内容」标签，恢复为内容失败页（`data-state=failure`）。产品行为正确（失败页按 scope 保存/恢复）。
- **行为说明（复核 4）**：
  - 流式中切标签：**先** `snapshotResults`（含 streaming partial，phase=interrupted）写入 `session.pages[previous]` 与 `savedPages[previous]`，**再** `cancelRequest`（abort）并切换；切回同 query 恢复为 `已找到 N …` 无 loading；0 命中在途（interrupted 且 0 行/项）不保存；settled 0 命中保存为 `no-results`、整块失败保存为 `failure`、partial failure 保存为 `failed`（部分失败页跨关闭恢复未单独断言，见边界）。
  - 恢复目标页的条件：`cached.query === 当前 input.trim()`；不匹配时显示该页空态并保留草稿，**不删除缓存页**（把输入改回缓存 query 并再次切到该页即可恢复，检查 19/36/37 的路径）；切换本身永不搜索。
  - 输入框是共享的：`restoreSearch` 会把输入设为恢复页的 query；不做每页独立输入/不自动切换输入词。
  - 关闭：`closeSearch → persistForReopen` 快照当前活跃页（settled 或流式 partial；settled 0 命中/失败也保存；空查询/无视图不产生页）写入两处 pages 并保留另一页；`restoreScope` = 活跃 scope 有页则活跃，否则另一 scope 有页则另一，否则 null；重开用 `savedPages` 初始化 `session.pages`（两页都可切回），恢复 `restoreScope` 页；无任何页 → 默认名称空态。`lastSnapshot`/`saveSnapshot` 已删除；仅内存，整页刷新清空。
  - 新搜索（Enter/搜索按钮/带查询重试）经 `startRequest` **只** `delete savedPages[session.scope]` + `delete session.pages[session.scope]` 并替换当前页，另一页（含其跨关闭保留）不受影响；空查询重试同样只清当前页 `savedPages/pages` 并渲染空态。
  - 恢复的非空页无加载行、无选中、焦点在输入框；`scrollTop` 保持；名称行/内容行数据不混用；切换/恢复后输入框草稿可为空/不匹配，但不影响已恢复页的显示，直到下一次切换或新搜索。
  - 恢复记录按 Enter 仍从 0 发起新搜索（不是打开某行）；行只能点击/原生链接打开。
  - 名称路径窗口：前 12 字符 + 最多 160 字符，首命中完整保留（170 字符查询时窗口扩展到 180）；标题/无障碍标签/链接保留完整路径；长查询的 mark 起点在可视区（完整 mark 1328px 被行裁剪，不产生横向溢出）。
  - 无选中后窗口严格等于视口 ±6：完成 3000 为 25 行、到底 19 行；名称完成 19/25/19；恢复时 loading 行隐藏使 body 变高，窗口 +1 行（35 条中断恢复 25→26；30 条名称中断 24→25；20 项名称 partial 恢复 18→19）。
- **证据脚本修正（非生产缺陷）**：源码高亮断言读取页面文本；等待以可观测摘要/行/DOM + double-rAF 为准；大窗口滚动用 `scrollTop` 赋值触发真实 scroll（追加不顶用真实滚轮）；暂停流期间不调用 `set()` 以免提前交付一行；空态/草稿/清空用真实键盘 Backspace 清空；名称/内容切换、重试、标签点击用真实鼠标点击；整页刷新用 `page.goto`（真实新文档，探针随之重装）。

## 已知边界与未覆盖项

- 本证据脚本未运行全量 `tests/run-all.sh`；`run-all-summary.txt` 与 `perf-search.log` 已由 lead 在本轮（04:29 二进制）重跑后覆盖（数字见上文与 final 文件）。
- 本目录的性能/DOM/堆数据是 **340 文件**根、3000 行单文件、2.24MB 大文件与 304 名称结果的实测，不是仓库根级压测；仓库根级/5,200 文件流式、中断、RSS 数据见 lead 覆盖后的 `perf-search.log` 与报告。`Runtime.getHeapUsage` 是渲染进程 V8 堆，含背景目录页与结果渲染，不等于单结果集内存。
- 未直接测量“中断后服务端停止扫描的延迟/CPU”；仅记录客户端 abort、reader 取消、无后续命中渲染，以及 abort 后未探针流完整成功（服务端健康）。
- **两页保留的路径覆盖**：名称行点击跳转（客户端路由 `/large/`）验证了两页同时保留（检查 27/28）；内容行点击跳转验证了当前内容 partial 页恢复（检查 74）；Esc 关闭/整页刷新验证；关闭按钮（X）与遮罩点击、浏览器前进/后退未单独组合验证（与 Esc/行点击共用 `closeSearch → persistForReopen` 路径）。**整块失败页**跨关闭恢复已验证（检查 36）；**部分失败（4 行 + 底部失败行）页**的跨关闭/跨标签恢复未单独断言（快照按 phase=failed 保存，恢复逻辑同整块失败/partial）。
- 0 命中在途切回空态已验证；0 命中在途关闭重开同理不产生页（未单独再测）。输入为空的「重试」路径已验证清当前页（检查 33）；非空「重试」仍走新搜索并只替换当前页（既有检查 64–65 覆盖内容重试；名称/内容跨页组合未单独再测）。
- 无并行扫描（逐文件顺序流式）；未覆盖 IME（组合输入中的 Enter）、深色/多色板、屏幕阅读器树；轻量源码页按设计不支持 `#L` 定位（超限行只打开文件顶部/普通打开）。
- 固定三列仅在桌面 1440 与移动 390 两个视口断言（≤600px 走移动变量）；长路径窗口只在文件行验证（目录行使用同一 `appendNamePath`，未单独加长目录名夹具）；长查询 >160 只验证名称范围。
- 标签的键盘 `ArrowLeft/ArrowRight` 切换未单独用 CDP 验证（点击标签已覆盖）；可见「搜索」按钮与左侧图标的 hover 视觉与 focus-visible 仅以计算样式/既定 CSS/截图佐证；空态与无结果时 foot 提示隐藏（既有设计）。
- 两页结果页仅当前打开会话内存有效（`savedPages`，不落 `localStorage`/`sessionStorage`/URL；整页刷新清空；关闭浏览器/标签页即丢失）；流式 partial 在关闭/切标签时被 abort，只保留已收行/项（不续搜）。
- 应用内部跳转是客户端路由（同一 JS 上下文），探针状态跨页面保留；探针 `sessionStorage` 镜像在读取后清除，应用本身不使用该键。
- 本证据脚本可重复运行；每轮生成新的检查结果与 74 张截图（覆盖同名文件），使用随机端口与临时根，不写仓库其它位置。
