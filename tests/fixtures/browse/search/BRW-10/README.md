# BRW-10 全局搜索夹具

小型静态样例，`root/` 可直接作为 `--root` 启动：`_search` 真实文件（无标记时普通文件优先）、`docs/guide.md`、`page.html`、`plain/note.txt`、`scripts/example.rs`、隐藏文件 `.env`、隐藏目录 `.hidden/`、生成目录 `node_modules/` 与 `target/`、中文路径 `中文 目录/说明.md` 以及仅路径命中的 `星舟-笔记.txt`。

**搜索范围与目录页一致**：隐藏目录（`.hidden/`）与生成目录（`node_modules/`、`target/`）里的文件同样进入搜索，不按名字跳过任何目录；符号链接、FIFO/socket、归档容器、二进制/媒体/PDF 只按路径命中（不读内容、不进入归档内部）；非 UTF-8 名/含反斜杠或 NUL 的路径仍排除。目录名本身也会命中（见 BRW-11）。静态样例只保留小文件；大根（5,100 个全命中文件、5,200 文件行流）、多根临时根、真实 ZIP、**大文件与分块读取**（>2 MiB、命中在 2 MiB 之后、260 行多行文件、超长行）、`--max-preview`/`locate:false`（小阈值临时根）、GBK/UTF-16/UTF-32、符号链接/FIFO/socket 与 `--verbose` 日志都在集成/单元/压测的临时目录中现场生成，不提交大文件或生成物。

**单一 NDJSON 流与行级内容命中**：一次搜索请求返回一条 `application/x-ndjson` 流（`hit`/`progress`/`done`/`error`），无分页/页大小/偏移/游标/`hasMore`/`nextCursor`/`partial`、文件/时间预算或搜索侧限制（查询长度、文件大小、每文件行数、行文本长度均无上限；`query_too_long` 与 `2 MiB`/`200 行`/`240 字符`/`100 字符`限制均删除）。查询词 `星舟` 在 `root/` 中：

- **名称范围**（默认）：全树遍历后全局排名，仅 `星舟-笔记.txt` 一条 `hit`（`kind="file"`、`pathMatch=true`、`lineCount=0`、`lines=[]`、`href="/"`），摘要「找到 1 个结果」。
- **内容范围**（行级）：按 walk 发现顺序、文件内行号升序逐行发 `hit`，每条 item 为 `{kind:"line", path, line, text, href, locate}`：`.env` L1（`SAMPLE_SEARCH=星舟`，`/.env#L1C15-16`）、`.hidden/secret.md` L3（`星舟在隐藏目录里也能命中。`，`/.hidden/secret.md?raw=1#L3C1-2`）、`docs/guide.md` L5（`关键词：星舟。`，`/docs/guide.md?raw=1#L5C5-6`）、`node_modules/pkg/index.js` L1（`// 星舟在生成目录里也能命中`，`/node_modules/pkg/index.js#L1C4-5`）、`page.html` L2（完整 HTML 行文本，`/page.html?raw=1#L2C20-21`）、`plain/note.txt` L1（`第一行星舟`，`/plain/note.txt#L1C4-5`）、`plain/note.txt` L3（`第三行星舟再次出现`，`/plain/note.txt#L3C4-5`）、`scripts/example.rs` L2（`    println!("星舟");`，`/scripts/example.rs#L2C15-16`）、`target/build.txt` L1（`星舟在生成目录里也能命中`，`/target/build.txt#L1C1-2`）、`中文 目录/说明.md` L3（`星舟 中文路径`，空格编码后的 `/中文%20目录/说明.md?raw=1#L3C1-2`）；共 **10 条行级命中、分布在 9 个文件**，`scannedFiles=11`，摘要「找到 10 条匹配」。这 10 条都 `locate:true`（未配置小 `--max-preview`）。
- 两条流都以 `done`（`stop:"complete"`、`scannedFiles`、`tookMs`）结束；无文件头/文件组/展开/收起/200 行提示，无分页状态行或「加载更多」按钮，没有旧 `scope=all` 混合模式。

**本次取消的旧语义与替代覆盖**：`内容范围文件组 + lines[] + lineCount`、`展开全部/收起`、`仅显示前 200 行`、`2 MiB`/`200 行`/`240 片段`/`100 字符`限制与 `query_too_long` 均已删除；旧自动搜索/300ms 防抖/↑↓ 选行/Enter 打开/旧键盘提示/记录 `selected`/行选中样式也已移除。旧「≥3 行/205 行/懒创建/cap」浏览场景替换为：行级 flat 行、窗口化（视口 ±6 行、无选中行、DOM 恒定）、显式提交模型（Enter/搜索按钮/重试才搜索；输入/清空/切标签零请求零中止不清结果不改记录）、无键盘选行（行只点击/原生激活）、名称长路径窗口（12/160 + 完整 `title`）、25 命中名称窗口/40 文件名称完成态恢复/120 文件 × 20 行 = 2,400 行宽泛查询、`locate:false` 打开模式与记录恢复（无 `selected`）；大文件与无限长由单元/HTTP/压测覆盖。

**大根、无限制与流式场景**：单元/HTTP 动态生成 5,100 个全命中文件（`done.scannedFiles=5100`、命中不截断、每 500 个普通文件一次 `progress`）、>2 MiB 文本命中与命中在 2 MiB 之后、260 行多行文件全部命中、超长行/跨块多字节/UTF-16/GBK/CRLF/UTF-32 跳过/二进制 sniff、>100 字符查询可搜、`scope=all`/空/未知→400 `invalid_scope`、`cursor` 被忽略且响应无分页字段、客户端断开后服务端仍健康、`--max-preview` 小阈值下 `locate:false` + 普通文件页 URL 与 `--max-preview=0` 仍 `locate:true`、错误信封（`empty_query`/`invalid_query`/`invalid_scope`，无 `query_too_long`）/HEAD/方法矩阵、多根前缀与日志脱敏。`tests/perf-search.mjs` 用 `small`（1,006 普通文件、268 条内容行命中、`progress` 500/1000：隐藏/生成目录、>2 MiB 命中与 2 MiB 之后命中、260 行不截断、`node_modules` 目录命中）与 `many`（5,200 文件全量行级流：5,200 行 hit + 10 progress + done）压测：首条命中延迟、总耗时、`progress` 到达耗时曲线、`done.scannedFiles`、客户端中止后的中断响应与服务端恢复、内存/RSS；不接入全量门禁。

**浏览器流式 UI**：真实 Chrome 在临时根上用页面内 `fetch` 流控探针（只延迟/放行真实响应字节的交付时机、不重写事件；失败用拒绝请求或在真实命中后断流/追加协议 `error` 事件/网络错误触发；0 命中流式用放行前暂停制造中间态）验证：初始空态文案（含「按 Enter 或点击搜索图标」）、搜索按钮 `.gs-submit`（`button`/`aria-label`/`title`「搜索」/图标/32×40 热区/点击焦点回输入框）、键盘提示「Enter 搜索 · Esc 关闭」；**显式提交模型**（只打字不发请求仍空态；点击搜索按钮/输入框 Enter 才搜索；输入/清空/切标签不发请求、不中止在途流、不清旧结果/摘要/`data-state`、不改记录；流式中切标签仍继续追加旧 `lastScope` 结果；下一次显式提交才 abort 旧流、清空列表并以当前草稿+活动标签替换；空输入 Enter/搜索按钮无动作；标签与旧结果可暂时不一致）；**无键盘选行**（`↓`/`↑` 不改 `aria-activedescendant`、无选中行/无活动项、所有行 `aria-selected="false"`；Enter 永远搜索、不打开行/不跳页；行只点击或原生链接激活打开）；**名称长路径窗口**（首可见命中前 12 起最多约 160、首命中完整保留、前后 `…`、`<mark>` 可见、`title` 完整路径、点击省略行仍定位父目录并高亮、390 无横向溢出）；内容范围 flat 行（左 `.gs-snippet` 高亮/`.gs-meta` `display:contents` 文件名+行号、固定三列 220/56/16 桌面与 104/40/8 移动、文件名右对齐 ellipsis/`title` 完整路径、行号右对齐 tabular、整行点击/原生激活、`locate:false` 的 aria-label「打开 {path}（仅打开文件）」与 title「{path}（文件过大，仅打开文件）」、行高 44/48、1px 分隔线、无文件头/展开/收起/200 行提示、无选中样式）；窗口化（**名称与内容两个范围**：只渲染视口 ±6 行、无选中行、DOM 恒定、列表高度 = 总数 × 行高、`overflow-anchor:none`、追加只增末尾不重建/不滚底/不改 `scrollTop`、视口切 390 后行高 48px、2,400 行宽泛查询与 120 名称行）；摘要「已找到 N 条匹配」递增、流式中「已找到 N 个结果」（名称）/「已找到 N 条匹配」（内容）、底部固定 `.gs-more-wrap`（`.gs-body` 后、`.gs-foot` 前）spinner +「正在搜索…」、无遮罩/无整块加载/无停止按钮；点击结果（或原生激活）中断当前流并导航（内容行未超 `--max-preview` 打开源码页行 + 蓝带/命中黄底；超限打开普通文件页顶部不定位）；关闭/Esc/遮罩/路由变化中断并保留记录；重开按数据快照恢复（名称 `items`/内容 `rows` + `scrollTop` + 阶段，无 `selected`；中断「已找到 N 条匹配」无 loading、完成「找到 N 条匹配」、部分失败保留行 + 底部失败行 + 重试），不自动重搜；未提交草稿/清空/切标签后关闭重开仍恢复上次真实搜索、整页刷新不保留；0 命中流式与完成后无结果（完成后按 `lastScope`）、0 命中失败整块失败态、重试整体重来（用当前输入+活动标签，清空计数回「已找到 0 条匹配」、不续传不合并）、空查询重试清记录回空态；移动端 390/320、深色/打印/减动效、输入框无 `maxlength` 且无长度限制；摘要与窗口 DOM 由 `requestAnimationFrame` 合并（测试轮询可观测 DOM/摘要，不假设每个 hit 后立即更新）。名称范围 `a.gs-item.gs-name-row.gs-file`/`gs-dir` 点击打开父目录列表并定位高亮（无 `.gs-group`/`.gs-section` 包装）；无「N 行」徽标；名称计数「个结果」（文件与目录都计入）。

运行：

```bash
cargo test --test unit_browse --locked search::brw_10
node tests/run-feature.mjs BRW-10 --jobs 1
node tests/perf-search.mjs   # 行级完整流/大文件/无限制/5,200 行流/中断恢复/内存（独立脚本）
```

规范见 [`docs/features/browse/search/BRW-10.md`](../../../../../docs/features/browse/search/BRW-10.md)。

内容行链接（未超 `--max-preview`）带首次命中字符范围 `#L<n>C<start>-<end>`（1 基含首尾、按完整显示物理行计、含前导空白）；完整行 `text` 不截断；超过 `--max-preview` 的行由搜索端给普通文件页（无 `?raw=1/#L`）并 `locate:false`，点击打开文件不定位（Markdown/文本/源码为轻量源码页顶部、不渲染 `.markdown-body`；HTML/XHTML 为原始文档）；轻量源码页保持现状。行只点击或原生激活打开；输入框 Enter 永远只搜索。