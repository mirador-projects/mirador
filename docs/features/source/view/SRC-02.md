---
id: SRC-02
fixture: tests/fixtures/source/view/SRC-02
unit: tests/unit_source.rs::view::src_02_chunked_source_worker_soft_wrap
integration: tests/integration/source/view.mjs
---

# SRC-02 大文件分块、Worker 高亮与软换行

## 行为

- **分块条件**：`size > 256 KiB` 且物理行数 > 500。物理行数按 `physical_line_count`（去掉一个结尾换行后 `split('\n')` 的段数；结尾换行不额外算一行；空文件为 1 行）计算，阈值判断、`data-source-lines`、head 行数、gutter 与锚点共用同一口径。满足时服务端把完整文本按每 500 行切为 `<section class="source-chunk" data-start="…" data-rows="…" style="--rows:…">`，每块包含 `<pre class="gutter">纯数字</pre>`（无 `<a id>`）与 `<pre class="code">`；`source-wrap` 增加 `source-chunked` 与 `data-source-lines`、`data-chunk-lines="500"`、`--gutter-width: calc(26px + Nch)`；正文末尾追加 `文件较大（<size> · <N> 行），已分块加载完整内容。`。服务端不截断任何行，也不输出行锚点或高亮 HTML；块数、`data-start/data-rows` 与行数属性均由同一物理行序列生成，gutter/锚点无末尾空行。
- **阈值与边界**：大小与行数都严格大于；恰好 256 KiB 不分块，多 1 字节且 >500 行才分块；>256 KiB 但 ≤500 行、>500 行但 ≤256 KiB 均不分块。500 行且带尾换行按 500 物理行计（结尾换行不额外算一行），因此不分块；499 行带尾换行或 500 行无尾换行同样为 499/500 行、不分块。
- **客户端分块增强**：`source.ts`（入口）挂载后把分块源码交给 `source/chunked.ts` 的 `mountChunkedSource`（入口 `source-highlight.ts`），按“距视口（或桌面 `.content-card`）±1500px”的邻近判定懒生成某块的 gutter 锚点并加入高亮队列；高亮队列经 `requestIdleCallback`（不可用时 16ms 定时器）每次只取一块处理，滚动/缩放后重新扫描。快速跳到远处时中间块不会被高亮，滚回时才补齐。高亮成功后块标记 `data-highlight-ready="1"`。分块锚点只在客户端生成。
- **Markdown 按行高亮**：`highlightMarkdownLines` 把代码文本按 `\n` 拆开逐行交给 highlight.js，避免 `_` 等强调标记跨行配对并吞掉后续 `**加粗**`；结果中不存在跨换行的 `<span>`。
- **Worker 路径**：单块代码文本超过 `256 * 1024` 字符时交给 `worker-highlight.ts`；普通小源码超过同一字符阈值也走 Worker。请求串行化；成功时写回 `innerHTML` 并加 `hljs` 类；**不设固定超时**：Worker 不回复时该块与队列保持等待（页面仍可滚动阅读纯文本，离开/刷新页面会终止 Worker），Worker 报错时解析为 `null`，代码块保留纯文本并标记 `data-highlight-skipped="1"`；块本身仍为 `data-highlight-ready="1"`。导出内的同源高亮复用该队列，但会传入导出的 `AbortSignal`；取消导出会终止当前 Worker 并让该任务以 `null` 结束。
- **软换行**：任一行 `chars().count() > 4096` 且非轻量时 `source-wrap` 增加 `data-soft-wrap="1"`。`source-softwrap.ts` 在每次高亮/布局变化后把 `.code` 内的 HTML 按真实换行拆分，跨行 highlight.js span 在断点处闭合、下一行重新打开，并用 `.source-text-line` 块元素承载；服务端每行末尾的 `\n` 终止符产生的末尾空段会被丢弃，使 `.source-text-line` 数量与 gutter 锚点数一致（`soft.rs` 为 6/6，无末尾空包装）。gutter 锚点高度同步为对应换行行高，`#L` 目标覆盖层在高度变化后重算。视口宽度变化会重新换行并同步锚点与覆盖层。
- **行定位（2027-01-01 起含命中范围）**：`#L<n>` 目标在小源码上由 `.gutter a[id]` 直接提供，普通行用 `scrollIntoView({block:"center"})` 居中；软换行后高度超过视口的高行改用 `block:"start"` 对齐到开始。**折行后高度 > 2 个视口**的超高行，直接 `#L<n>` 不再画整行覆盖层，只加 `a.target-start`（行号背景 100% 21px）并滚到行首；高度 ≤ 2 视口的行保持整行覆盖层与 `a.target`。**带命中范围** `#L<n>C<start>-<end>`：用 Range 求命中与 240 字符窗口的行矩形，画 `.source-target-line`（窗口蓝带，按 21px 行盒对齐，短行即 21px 整行）+ `.source-target-match`（命中黄底，21px 行盒，可跨折行），滚到首个命中行；带范围时不加 `a.target`（蓝带覆盖行号列）；非法/越界范围回退无范围行定位。分块源码由客户端按 `(n-1)/500` 定位到块、懒生成该块 gutter，再按同一规则画覆盖层并滚到命中/锚点；`hashchange` 重建唯一目标，越界/非数字 hash 清除目标与覆盖层；软换行/resize 重排后重算范围矩形与滚动位置。**大格式化视图例外**：`buildLargeFormattedView` 为所有格式化行预生成 gutter 锚点（`<a id="L<n>" href="#L<n>">`、`data-gutter-ready="1"`），由 `mountChunkedLineTarget` 直接解析 `#L`/范围 hash 并绘制覆盖层，不依赖懒生成（见 PLG-06）。**范围目标一次性（2027-01-02）**：`#L<n>C<start>-<end>` 落地后由共享 `resolveLineTarget` 立即 `replaceState` 去掉 hash（保留 pathname/search/`history.state`，不刷新、不重跳、不新增历史、不改滚动），由 `TARGET_HIGHLIGHT_MS=2400` 计时，2.4 秒后仅移除蓝带/黄底且滚动不变；刷新（地址栏已净）不定位/不高亮；2.4 秒内软换行/resize/格式化重排按内存活跃目标重算并继续，同页新范围 `hashchange` 重置计时；新标签/粘贴带范围 hash 首次仍一次性生效。普通 `#L<n>` 保持 hash、持久定位与刷新重定位；再次点击/键盘 Enter 当前行号（普通、分块、小/大格式化视图）可反选清 hash 并清高亮（见下）。`source-softwrap` 的布局同步不再以 `location.hash` 为前提（无 hash 也同步活跃范围目标）；普通源码页与分块/大格式化视图共用 `resolveLineTarget`，分块与原文大视图共用 `createChunkLineTarget`。
- **行号反选（2027-01-02）**：仅当无修饰左键或键盘 Enter 激活当前可见源码视图（`.source-wrap:not([hidden])`）`.gutter` 内的行号锚点（`id="L<n>"`），且当前 `location.hash` 经 `parseTargetHash` 解析为无范围普通目标（`match===null`）且行号相同时：`preventDefault` → 清范围状态 → `history.replaceState(history.state,"",pathname+search)` 去掉 hash（保留 `?raw=1` 等查询与 `history.state`；不刷新、不新增历史、不调用 `history.back`）→ `syncSourceLineTargets()` 清除 `.target`/`.target-start`/`.source-target-line`/`.source-target-match`、行号 `a:target` 高亮、范围计时与滚动 rAF；滚动位置与焦点保持（不 `scrollIntoView`、不把焦点移出被点击行号），地址栏为干净链接。再次点击该行号仍按原生重新选中；点另一行照常切换并新增一条历史；back/forward 不复活已清目标，带 hash 的历史项仍恢复持久目标。覆盖普通小源码、软换行（`tall.txt#L1` 的 `a.target-start`、`soft.rs#L3`）、分块源码（`chunk.txt#L750`，懒生成的 gutter 锚点保留、其余块不生成）、小/大格式化视图（`format.json` 小视图、大视图 `#L2700`；反选后格式化视图保持激活，`source-format-change` 切回原文无遗留目标）、Markdown/HTML `?raw=1`（保留查询）、归档与多根；行号 `:target` 高亮也会清除（`replaceState` 不刷新 `:target`，客户端同位置替换当前行号节点，行号 `id`/`href`/样式不变，再次点击可原生选中）。未命中的点击一律放行原生行为：点另一行、修饰键（Ctrl/Meta/Shift/Alt）、中键/右键、新标签、非法/越界 hash（如 `#L99999`/`#Lfoo`）、非当前行与范围目标。范围目标 `#L<n>C<a>-<b>` 保持一次性（落地去 hash、2.4 秒清高亮、刷新不重播），范围高亮期间点行号按原生转为普通持久 `#L`（之后再点可反选）；非法范围回退且保留 hash 的普通目标（`#L4C0-5`/`#L4C5-2`）可点击反选清 hash。Markdown 渲染页与轻量源码不参与（见 MD-06/SRC-03）。
- **布局**：`#L<n>` 目标在小源码上由 `.gutter a[id]` 直接提供，普通行用 `scrollIntoView({block:"center"})` 居中；软换行后高度超过视口的高行改用 `block:"start"` 对齐到开始。分块源码由客户端按 `(n-1)/500` 定位到块、懒生成该块 gutter 并滚动到锚点；`hashchange` 重建唯一覆盖层，越界/非数字 hash 清除目标与覆盖层。
- **布局**：`@supports (contain-intrinsic-width: none) and (contain-intrinsic-height: 1px)` 内启用 `.source-chunk { content-visibility: auto; contain-intrinsic-width: none; contain-intrinsic-height: calc(var(--rows) * 21px + 28px); }`；不支持长属性的浏览器由外层规则保持普通可见布局。打印媒体下 `.source-chunk { content-visibility: visible; }`。开软换行时 `.code code` 为 `white-space: normal`，`.source-text-line` 为块级、`min-height:21px`、`pre-wrap`、`overflow-wrap:anywhere`。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 大文件分块 | >256 KiB 且 >500 行（1200 行） | 3 块 500/500/200；`data-source-lines=1200`；完整文本与提示 | 单元 + 集成 |
| 500 行 + 尾换行 | >256 KiB、500 行带尾换行 | 按 500 物理行计：不分块，保留行锚点与完整文本；无 `L501`、无末尾空锚点 | 单元 + 集成 |
| 499 行 + 尾换行 / 500 行无尾换行 | >256 KiB | 均不分块，保留服务端锚点 | 单元 + 集成 |
| 大但 ≤500 行 | 450 行长行（>256 KiB） | 不分块、无大文件提示 | 单元 + 集成 |
| 多行但 ≤256 KiB | 2000 短行 | 不分块 | 单元 + 集成 |
| 恰好 256 KiB | 512 行、262144 字节 | 不分块；多 1 字节（仍 512 行）才分块为 500/12 | 单元 + 集成 |
| 分块语言类 | `big.rs` 分块 | 每块保留 `code.language-rust`，无服务端 hljs | 单元 |
| 懒生成 gutter | 初始首屏 | 仅首块有 500 锚点；其余块 0 锚点 | 集成 |
| 每轮空闲一块 | 多处块进入视口 | 每个空闲回调最多置 ready 一块；`worst=1` | 集成 |
| 快速跳过 | 从首块跳到底部 | 中间块保持未高亮，滚回后再补齐 | 集成 |
| Worker 成功 | 单块 >256K 字符 | 真实 Worker 高亮、hljs/span 存在、文本精确不变 | 集成 |
| Worker 静默不超时 | 注入不回复的 Worker，等待超过 3 秒 | 不设置 `data-highlight-skipped`、不写 `hljs`/span；`data-highlight-ready=1`、纯文本保留；无 3000ms 超时 | 集成 |
| Worker 错误 | Worker 触发 onerror | 立即回落纯文本、无 hljs/span、文本保留 | 集成 |
| Markdown 按行 | `emphasis.md` 代码块与 `_` 强调 | 实际 span 不含换行；对照整文件高亮会跨行 | 集成 |
| 软换行阈值 | 4096/4097 字符、Unicode 字符计数 | 仅 4097 字符行触发；`é` 按字符而非字节 | 单元 |
| 软换行 + 轻量/分块 | 轻量超限、分块含超长行 | 轻量抑制 `data-soft-wrap`；分块与软换行可同时存在 | 单元 |
| span 闭合重开 | 跨行块注释高亮 | 每行 `.source-text-line` 标签平衡，注释 span 在下一行重开 | 集成 |
| gutter 等高 | 软换行 + resize | 锚点高度/位置与对应行一致；resize 后重排 | 集成 |
| `#L` 覆盖层 | 软换行 `#L3`、hashchange `#L4`；超高行 `#L1` | 普通/包裹行：覆盖层与锚点 top/height 对齐，仅一个覆盖层；超高行（>2 视口）：无整行覆盖层，仅 `a.target-start`（21px）+ 滚到行首 | 集成 |
| 行目标范围（2027-01-01） | 短行/包裹行/超高行/分块 `#L<n>C<a>-<b>`；非法/越界范围；resize | 240 字符蓝带 + 命中黄底（均为 21px 行盒）+ 滚到命中；短行 21px 整行带（覆盖行号列、无 `a.target`）；超高行不加高 gutter 目标；分块在目标块内；resize 重排后仍与命中对齐；非法/越界回退整行定位 | 集成 |
| 范围目标一次性（2027-01-02） | 搜索内容命中 `#L<n>C<a>-<b>`（短行/包裹行/分块/大格式化视图）；2.4 秒内 resize/软换行/格式化；同页新范围；刷新/重开；新标签/粘贴；普通 `#L` 回归 | 落地定位 + 蓝带/黄底，地址栏去 hash（不刷新/不跳滚动/不新增历史）；2.4 秒后高亮瞬间移除且滚动不变；刷新不再定位/高亮；2.4 秒内重排按活跃目标重算、新范围重置计时；新标签/粘贴首次仍一次性生效；普通 `#L<n>` 保持 hash、高亮持久、刷新重定位 | 集成（`_view-src02.mjs`）+ 浏览器（BRW-10/12、PLG-06） |
| 行号反选（2027-01-02） | `long.rs` 深链/点击 `#L350`；`tall.txt#L1`（`a.target-start`）；`soft.rs#L3`；`chunk.txt#L750`；`#L350C1-2` 范围期间点 `#L350`；`#L4C0-5`/`#L4C5-2`；`#L99999`/`#Lfoo`；修饰键/中键/右键；键盘 Enter；选择→反选→back/forward；`?raw=1`/归档/多根；小/大格式化视图 `#L1`/`#L2700` | 命中：hash 空、`.target`/`.target-start`/`.source-target-line`/`.source-target-match`/`a:target` 全清、滚动与焦点保持、无刷新标记、`history.length` 不增长、路径/查询保留；点另一行切换并新增 1 条历史；范围保持一次性且范围期间点行号转普通持久 `#L`；非法范围保留 hash 可反选；越界/非法 hash 与修饰键/中键/右键不拦截；Enter 选择/反选且焦点留在行号；back/forward 不复活已清目标、恢复 hash 目标；分块 gutter 锚点保留；格式化视图保持激活且切回原文无遗留目标 | 集成（`_view-src02.mjs`、`_view-src04.mjs`）+ 浏览器（PLG-06 `_format-06-large.mjs`） |
| 普通行/高行定位 | `long.rs#L350`、`tall.txt#L1` | 普通行居中（实测中心偏 +40px）；高行顶部对齐（偏移约 74px） | 集成 |
| 分块目标 | `chunk.txt#L750` | 懒生成第 2 块锚点与覆盖层、滚动到可见；其余块不生成 | 集成（目标行为）+ 单元（分块标记） |
| 越界/非数字 hash | `#L99999`、`#Lfoo` | 清除目标与覆盖层 | 集成 |
| 大格式化视图 `#L` | 真实大文件格式化后 `#L2700`；再次点击 `L2700` 反选；重设 `#L2700`；范围 `#L2700C1-2`；再切回原文 | 预生成锚点 `L2700` 获得 `.target`、目标分块出现 `.source-target-line`；再次点击行号反选清 hash/`target`/覆盖层并保持滚动与格式化视图（见行号反选行）；范围目标一次性（去 hash、蓝带+命中黄底、2.4 秒后自动清除）；重设 `#L2700` 后切回原文，target 与覆盖层回到原分块视图 | 集成（PLG-06 `_format-06-large.mjs`） |
| `@supports` 回退 | CSS 契约脚本 + 当前 Chrome | 仅支持长属性时启用 content-visibility；打印恢复 visible | 跨层契约脚本 + 集成 |

## 验证映射

- 夹具：[`tests/fixtures/source/view/SRC-02/README.md`](../../../../tests/fixtures/source/view/SRC-02/README.md)（`soft.rs`、`emphasis.md`；普通源码/超长行、大文件与分块/Worker/高行由测试在临时副本生成）。
- 单元测试：[`tests/unit/source/view/src_02_chunked_source_worker_soft_wrap.rs`](../../../../tests/unit/source/view/src_02_chunked_source_worker_soft_wrap.rs)（`cargo test --test unit_source --locked --features test-support view::src_02`），覆盖阈值矩阵与 off-by-one、分块 markup 与软换行边界。
- 跨层契约：[`tests/check-source-contracts.mjs`](../../../../tests/check-source-contracts.mjs) 固定 `CHUNK_MARGIN = 1500`、`MAX_HIGHLIGHT_CHARS = HIGHLIGHT_SKIP_CHARS`（共享 256K 阈值复用），校验 `content-visibility: auto` 与 `contain-intrinsic-*` 位于 `@supports` 块内、打印恢复 `visible`；分块/Worker 静默等待与错误回落/软换行/目标行行为由本页集成覆盖（集成直接观测无 3s 超时、content-visibility 启用路径、软换行无溢出与行对齐）。
- 集成测试：[`tests/integration/source/view.mjs`](../../../../tests/integration/source/view.mjs) 的 `SRC-02`（`node tests/run-feature.mjs SRC-02`），真实 Chrome 验证分块懒加载、逐空闲块高亮、快速跳过/补齐、真实 Worker 成功/超时/错误、Markdown 按行高亮、软换行 span 重开与 resize、行号对齐与 `#L` 定位。
- 行目标范围/超高行降级（2027-01-01）：`_view-src02.mjs` 覆盖超高行直接 `#L` 降级（`a.target-start`、无整行覆盖层、背景 100% 21px）、超高行范围跳转（蓝带 ≤ 4 行、命中可见、无高 gutter 目标）、短行范围（21px 整行带 + 命中盒、无 gutter 目标）、包裹行范围（有界整行盒带、无整高 gutter 目标）、分块普通/超高行范围与降级、resize 后重排对齐；**范围目标一次性**由 `_view-src02.mjs` 覆盖：落地去 hash、2.4 秒后蓝带/黄底自动清除且滚动稳定、刷新后无高亮/不跳行、2.4 秒内 resize 重排继续对齐、新范围 hashchange 重置计时，以及普通 `#L750` 回归（hash 保留、持续高亮、刷新仍定位）；**行号反选**由 `_view-src02.mjs` 覆盖普通小源码（深链/点击选中→反选、另一行切换与历史、焦点/滚动/无刷新标记）、`tall.txt#L1`（`a.target-start`）、`soft.rs#L3`、`chunk.txt#L750`（分块与懒 gutter）、`#L350C1-2` 范围期间点行号转普通持久再反选、`#L4C0-5`/`#L4C5-2` 非法范围、`#L99999`/`#Lfoo` 不拦截、Ctrl/Meta/Shift/Alt 与中键/右键、Enter 选择/反选、选择→反选→back/forward、Markdown/HTML `?raw=1` 保留查询、归档与多根；`_view-src04.mjs` 覆盖分块 `#L750` 与小格式化视图 `#L1` 反选后重设 `#L1` 切回原文；`_format-06-large.mjs` 覆盖大格式化视图 `#L2700` 反选后重设 `#L2700` 切回原文；`format.mjs`/`_format-06-large.mjs` 覆盖 2.4 秒内切格式化与大格式化视图一次性范围；BRW-10/12 覆盖搜索内容行（行级 flat 行）的 href 与点击跳转：未超 `--max-preview` 精确跳转与范围高亮，超过 `--max-preview` 打开普通文件页不定位（`locate:false`，见 SRC-03），以及 flat 行窗口化与记录恢复。
- 实现入口：[`src/http/source.rs`](../../../../src/http/source.rs)（`source_chunked`、`source_lines`、`CHUNKED_SOURCE_THRESHOLD`、`SOURCE_CHUNK_LINES`、`SOFT_WRAP_LINE_CHARS`）、[`web/src/islands/source.ts`](../../../../web/src/islands/source.ts)、[`web/src/islands/source-highlight.ts`](../../../../web/src/islands/source-highlight.ts)（公开入口；`mountChunkedSource`/`mountChunkedLineTarget`/`ensureChunkGutter`/`createChunkLineTarget` 在 [`source/chunked.ts`](../../../../web/src/islands/source/chunked.ts)，`resolveLineTarget`/`TARGET_HIGHLIGHT_MS` 在 [`source/target-range.ts`](../../../../web/src/islands/source/target-range.ts)，`lazyHighlightChunks` 在 [`source/lazy-highlight.ts`](../../../../web/src/islands/source/lazy-highlight.ts)，`syncSourceLineTargets` 在 [`source/line-target.ts`](../../../../web/src/islands/source/line-target.ts)，`installSourceLineToggle` 在 [`source/line-toggle.ts`](../../../../web/src/islands/source/line-toggle.ts)，`clearPlainLineTargetHash` 在 [`source/target-range.ts`](../../../../web/src/islands/source/target-range.ts)）、[`web/src/islands/source-softwrap.ts`](../../../../web/src/islands/source-softwrap.ts)（重排后显式 `syncSourceLineTargets()` 同步、不依赖 `location.hash`，不再伪造 hashchange）、[`web/src/worker-highlight.ts`](../../../../web/src/worker-highlight.ts)、[`web/src/styles/base.css`](../../../../web/src/styles/base.css)、[`web/src/styles/shell.css`](../../../../web/src/styles/shell.css)。

## 行为边界

- **物理行数口径**：分块/行数统一基于 `physical_line_count`（去掉一个结尾换行后分段；空文件 1 行；结尾换行不额外算一行）。500 行带尾换行按 500 行计、不分块；`data-source-lines`/head 行数/gutter/锚点一致，无末尾空段。
- **原文分块服务端没有 `#L` 锚点**：原文分块 gutter 只有纯数字，`#L` 依赖客户端 `ensureChunkGutter`（`web/src/islands/source/chunked.ts`）；脚本失败时原文 `#L` 不可用。**大格式化视图**（`.source-format-view.source-chunked`）由 `buildLargeFormattedView` 预生成全部格式化行锚点并用 `mountChunkedLineTarget` 处理 hash（见 PLG-06）；两者不要混淆。
- **“IntersectionObserver 以 `.content-card` 为 root”不是当前实现**：每块高亮/gutter 的邻近判定由 `source.ts` 的 `nearViewport()` 通过 `getBoundingClientRect()` 与 `.content-card`（桌面 `overflowY:auto` 时）或窗口视口比较、再由 scroll/resize 监听触发；`app.ts` 的 `IntersectionObserver` 只用于首次挂载 source 岛（视口 root，`rootMargin: 1200px`），不负责逐块观察。测试按当前行为断言“邻近块懒增强”，未依赖不存在的 IntersectionObserver。
- **超高行直接 `#L` 降级**：折行后高于 2 个视口的行，`#L<n>`（无范围）不整行高亮，只亮 21px 行号小条并滚到行首；带范围仍按 240 字符窗口 + 命中黄底滚到命中。命中在折行深处时左侧行号只在该物理行首行显示（不新增浮动标签）。普通 `#L<n>` 行号链接（含分块/格式化行号）保持 hash、刷新仍定位/高亮，并支持再次点击/Enter 当前行号反选清 hash 与高亮（见上；反选清 `a:target` 依赖同位置替换当前行号节点，行号 `id`/`href`/样式不变，再次点击可原生选中）；Markdown 文档行锚点保持 hash、保留刷新定位且不参与行号反选；仅搜索范围目标 `#L<n>C<a>-<b>` 一次性（落地去 hash、2.4 秒清高亮、刷新不重播、2.4 秒内重排继续、新范围重置计时）。非法/越界范围沿用原回退/忽略：`#L4C0-5`/`#L4C5-2` 等无效范围按无范围持久定位并保留 hash；越出该行的合法范围回退整行定位，仍按一次性清理；越出行号的范围忽略目标且 hash 已清理。
- **软换行包装与锚点一一对应**：服务端每行以 `\n` 终止，前端拆分后丢弃末尾空段，`.source-text-line` 数量等于 gutter 锚点数（`soft.rs` 为 6 个包装/6 个锚点，无末尾空行）；各锚点与对应行的高度/位置一致，`#L` 覆盖层跟随锚点。
- **普通行居中偏移**：`scrollIntoView({block:"center"})` 与 `.gutter a[id] { scroll-margin-top: 74px }` 叠加后，实测目标行中心比卡片中心低约 40px；测试断言“目标可见且中心偏差 ≤90px”，高行顶端偏移约 74px。不要据此推断精确居中公式。
- **Worker 检测阈值按字符数**：`MAX_HIGHLIGHT_CHARS = HIGHLIGHT_SKIP_CHARS`（`256 * 1024`）比较 `textContent.length`（UTF-16 码元），不是 UTF-8 字节；Worker 不设固定超时、串行执行；静默时保持等待，错误后只标记 `data-highlight-skipped="1"`，不会回退到主线程重试；离开/刷新页面会销毁 Worker，取消导出会中止当前 Worker 任务。
- **测试注入 Worker**：超时/错误场景用页面初始化脚本替换 `window.Worker` 以稳定触发回落；成功场景使用真实 `hlworker.js`。这是对浏览器边界的探针，不修改生产实现。
- **`content-visibility` 回退只做静态契约**：当前 Chromium 支持 `contain-intrinsic-*`，运行时只能验证启用路径；不支持长属性的浏览器回退由 `tests/check-source-contracts.mjs` 对 `@supports` 包裹的 authored CSS 块断言保证（脚本同时校验所有 `web/src/styles/*.css` 都被 `app.ts` 导入，规则会进入构建产物）。
- **客户端内部实现不作为契约**：`source.ts`/`source-highlight.ts` 及其 `source/*` 子模块/`source-softwrap.ts`/`worker-highlight.ts` 的内部函数名（如 `ensureChunkGutter`/`createChunkLineTarget`/`splitHighlightedLines`）、队列变量与 DOM 写入语句不再逐字断言；Worker 成功/超时/错误回落、懒高亮、软换行 span 重开与行定位均由集成行为覆盖，真实阈值/超时常量由脚本固定。
- **打印分块**：打印只把 `content-visibility` 恢复为 `visible`，仍分页；不负责分页/导出排版（见 SRC-04/EXP）。
