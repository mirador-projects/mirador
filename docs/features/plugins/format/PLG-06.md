---
id: PLG-06
fixture: tests/fixtures/plugins/format/PLG-06
unit: tests/unit_plugins.rs::format::plg_06_source_format_entry_contract
integration: tests/integration/plugins/format.mjs
---

# PLG-06 源码页格式化入口与临时格式化 UI

## 行为

源码页（非轻量）若 `format_providers(path)` 中至少有一个候选的 `family` 可判定（见 PLG-05），就在 `.source-wrap` 上输出 `data-format-provider/engine/worker/language/family/filename/candidates`（候选 JSON 每项含 `{provider, engine, worker, language, family, filename}`），并由页头区渲染「格式化」按钮（`#format-toggle`，图标 + 文本「格式化」）。候选按 PLG-05 的外部优先顺序输出：系统工具/外部 manifest 在前，内置 Prettier 在后。未知/缺失家族的候选不输出、不触发入口；没有可用候选时页面既无按钮也无「缺少格式化器」提示。轻量源码（`max_preview > 0` 且文件大小 > `max_preview`）不输出任何 `data-format-*`、不渲染按钮、不挂 source/minimap 岛、不加载高亮、不提供查找/行锚点；`body` 与 `.source-wrap` 都带 `data-source-lite="1"`。

点击「格式化」后：按钮立即进入 busy（`aria-disabled="true"`、标签/提示「格式化中…」），并按候选链顺序逐个尝试（System 候选走 `POST /_format?__mirador=format`，Prettier 候选走 `formatworker-<worker>.js` 模块 Worker）。前端只使用服务端给出的候选 `family`（不按 parser/扩展名推断）。每个候选的格式化结果直接采用，不做二次内容校验：Prettier 或外部工具正常返回的文本就是格式化视图内容（标准改写如 Markdown 标记整理、properties 冒号→等号、CSS 补末条分号、JS 改引号/补分号都直接展示）。一个候选失败（解析失败、工具非零退出、超时等）时记录首个失败 `firstFailure` 并继续下一个候选；候选全部失败时用 `firstFailure`（无则通用 unknown）打开已有的简短失败弹窗并保留原文。**不存在任何二次排版/自动重排兜底**。成功结果缓存在控制器里：再次点击在原文/格式化视图间切换，已成功过的结果不重复请求（失败不缓存，可重试）。用户可在遮罩显示后点击「取消」（或 Esc）：中止当前候选（终止 Prettier Worker / abort 服务端请求并由服务端结束外部格式化进程）且不再尝试后续候选，移除遮罩、按钮恢复「格式化」与可点击态、原文保持可见、不弹失败弹窗、不缓存、不显示 toast；之后再次点击可重新开始。

格式化视图插在原文之后并隐藏原文：小结果创建 `.source-wrap.source-format-view`（带 `dataset.sourceFormatView="1"`、逐行 `#L<n>` 锚点、尝试高亮）；大结果（`formatted.length > 256*1024` 或行数 > 5000）创建 `.source-wrap.source-format-view.source-chunked`，每 500 行一个 `.source-chunk`（`data-start`/`data-rows`），通过 `lazyHighlightChunks` 按视口空闲高亮。大格式化视图在构建时**为每一行预生成 gutter 锚点**（`<a id="L<n>" href="#L<n>">n</a>`，`data-gutter-ready="1"`、`data-source-lines`/`data-chunk-lines`），由共享 `mountChunkedLineTarget` 解析 `#L<n>`/`#L<n>C<start>-<end>` hash、绘制 `.source-target-line` 并滚动，不依赖懒加载（`mountChunkedLineTarget` 与原文分块共用 `createChunkLineTarget`；范围目标是搜索内容命中的一次性目标：落地去 hash、2.4 秒后清高亮、刷新不重播）。显示时给原文 `#L` 锚点暂存 id，恢复原文时还原；`document.body.dataset.sourceFormatted = '1'`；按钮切换为「原文」/`aria-pressed="true"`/tip「原文」。**行号反选（2027-01-02）**：在小/大格式化视图中再次点击/Enter 当前普通行目标的行号时，按 SRC-01/SRC-02 规则清 hash 与高亮（`replaceState`，不刷新/不新增历史/不调用 `history.back`，滚动与焦点保持，`.target`/`.target-start`/`.source-target-line`/`.source-target-match`/`a:target` 全清）；格式化视图保持激活、查找标记保留；反选后切回原文无遗留目标，重设 `#L<n>` 后切回原文恢复定位；范围目标一次性与 `source-format-change` 重放不变。

大结果用例不使用仓库内假大文件或空行填充：PLG-06 的集成场景（`tests/integration/plugins/_format-06-large.mjs`）在运行时于临时 root 生成真实大 Rust 源（5403 行非空代码、421,361 字节，约 411 KiB；5400 条故意写成 `pub   const   ITEM_xxxx : &str ="…" ;` 的真实代码行、未格式化头部函数与末尾唯一标记 `// LARGE_FORMAT_END_MARKER`），用本机/CI Rust 工具链的真实 `rustfmt`（默认配置、无 `rustfmt.toml`；`system-rustfmt` 以 `--emit stdout --edition 2024` 调用，失败回退 2021）格式化。真实输出为 5408 行、394,409 字节（约 385 KiB）、无空行；头部被重排，全部 5400 条 `ITEM_*` 均被规范化（不再含 `pub   const` 原样），与输入完全不同的输出行超过 5000；自然同时越过 `> 256*1024` 字符与 `> 5000` 行两个分块阈值；测试不压低阈值。找不到真实 `rustfmt` 时用例显式失败，不静默跳过。

视图切换派发 `mirador:source-format-change`：行定位岛把目标移到当前活动视图（小格式化视图与大格式化视图都支持 `#L<n>`；大视图的 `#L` 目标切回原文后由原文分块行定位逻辑重新解析），查找岛清除旧标记并在当前活动视图重跑查询，minimap 切换 `activeWrap` 并重建行模型/重绘。**范围目标一次性**：搜索内容命中范围 `#L<n>C<start>-<end>` 落地后立即去地址栏 hash，蓝带+命中黄底在 2.4 秒内保留、到点自动清除（滚动不变），刷新不重播；2.4 秒内切换格式化时，小格式化视图与原文/大格式化视图之间按内存活跃目标继承并继续计时（hash 保持为空）；普通 `#L<n>` 保持 hash、切换视图后仍定位，刷新仍生效；再次点击/Enter 当前普通行号可反选清 hash 与高亮（格式化视图内点击保持该视图激活，切回原文不复活目标），见 SRC-01/SRC-02。

加载层由 `showLoading({scene:'format', message:'正在格式化…', delay:180, cancelLabel:'取消', onCancel})` 延迟 180ms 显示；若格式化在延迟内完成则不闪现遮罩。前端不再设总超时；遮罩取消按钮默认不聚焦，取消后静默恢复。服务端系统工具仍保留 8–30 秒预算（见 PLG-07），可由取消提前终止；外部 manifest 的 `timeout_ms` 仍可配。失败弹窗显示「格式化未完成」与分类后的产品文案（不显示原始 stderr、不显示设置命令或长提示）；**只保留「确定」按钮**（`data-format-failure="keep"`，无「简单格式化」/二次排版动作），焦点落在「确定」上，关闭后回到格式化按钮；「确定」保留原文。失败仅来自解析失败/外部工具失败/超时等服务端或 Worker 失败，不存在内容校验类失败。

Python 经 `demo.py`/`dedent.py` + 假 `ruff` 验证：没有缩进敏感的二次校验。`demo.py` 的假 ruff 保持缩进并原样返回 → 走系统候选成功显示格式化视图且保留缩进；`dedent.py` 的假 ruff 去掉行首缩进并成功退出 → 其输出被直接采用，显示去掉缩进的格式化视图、无失败弹窗；切回原文后仍保留带缩进的原文。该场景依赖服务端 `source.rs` 输出 `family=python` 与 `system-ruff` provider（见 PLG-05）。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 无 provider | `plain.txt`、未知家族 manifest 的 `script.bat` | 页面无 `data-format-*`、无 `#format-toggle`、无 `source-format-note`/「无内置格式化器」提示 | 单元 + 集成 |
| 轻量源码 | `--max-preview 20` 打开 `demo.rs`/超限 `notes.md` | `data-source-lite="1"`、无格式化/查找入口与属性、无 source/minimap 岛、无 minimap/高亮、Markdown 也走轻量源码 | 集成 |
| 入口与候选 | `demo.rs`，PATH 有假 rustfmt；`notes.md` 有假 biome 与 markdown manifest | `demo.rs`：`data-format-provider="system-rustfmt"`、engine=system、`data-format-family="rust"`、候选仅 system-rustfmt 且 `family=rust`；`notes.md` 候选链 `system-biome` → `plugin-markdown` → `prettier-markdown`（unit 另断言 `plugin-xhtml` → `prettier-html` 与无外部时仅 `prettier-json`）；点击请求 `/_format?__mirador=format`，body 含 provider/filename | 单元 + 集成 |
| 切换与缓存 | 首次成功后反复点击 | 原文隐藏、格式化视图显示、按钮变「原文」、body formatted=1；点回恢复原文与锚点；再次打开用缓存且 fetch 计数仍为 1 | 集成 |
| 锚点联动 | 打开 `/demo.rs#L2` 后格式化 | 原文 `#L2` 获 target/高亮线；格式化后 `#L2` 与 target/overlay 出现在格式化视图；切回恢复原文锚点 | 集成 |
| 刷新与格式化临时性（2027-01-02） | `format.json`（SRC-04）格式化后点击格式化行 `#L4` 整页刷新、刷新后再设 `#L1`；`demo.rs`（PLG-06）格式化后点击格式化行 `#L3` 整页刷新 | 格式化是临时视图、不写盘：刷新回到原文视图（无 `.source-format-view`、无 `data-source-formatted`）；格式化行号按格式化文本计数，原文不存在该行时刷新后 `#L4` 不产生 target/覆盖层；原文存在的行号（`format.json` `#L1`、`demo.rs` `#L3`）刷新后照常定位 | 集成（SRC-04 `_view-src04.mjs`、PLG-06 `format.mjs`） |
| 查找联动 | 查找面板搜索 `println` 后格式化再切回 | 格式化视图获 `mark.find-hit`；切回后原视图重跑标记 | 集成 |
| 加载层防闪 | 预热后快速格式化 / 0.7s 慢格式化 | 快速路径 0 个 overlay 事件；慢路径先显示「正在格式化…」+ `scene sc-format`、`取消` 按钮可见且默认未聚焦、按钮 busy、重复点击不发新请求，完成后 overlay 关闭、事件 show 1/hide 1 | 集成 + 跨层契约脚本 |
| 取消（Worker） | 挂起 Prettier Worker 脚本使格式化等待 | 遮罩出现后可取消；取消关闭遮罩、原文保留、按钮回「格式化」、无失败弹窗；释放挂起后重试成功 | 集成 |
| 取消（系统工具） | 假 rustfmt 延迟 1 秒并写完成标记 | 遮罩出现后取消：overlay 关闭、无格式化视图/失败弹窗、按钮恢复；服务端外部进程被结束（完成标记不出现）；重新点击格式化成功 | 集成 |
| 大结果分块（真实数据与真实 rustfmt） | 运行时临时 root 生成真实大 Rust 源（5403 行非空代码、421,361 字节，约 411 KiB；5400 条恶意宽松空格的真实 `pub const` 行 + 未格式化头部），真实 `rustfmt` 输出 5408 行、394,409 字节（约 385 KiB），全部 5400 条 `ITEM_*` 被规范化、与输入不同的输出行 >5000，同时 >256KiB 且 >5000 行；PATH 指向真实 rustfmt（`--emit stdout --edition 2024`，默认配置），`.rs` 只匹配 `system-rustfmt` | 源码页暴露 `system-rustfmt`、`data-format-family="rust"` 与「格式化」按钮；点击后出现 `.source-format-view.source-chunked`，500 行/块、`data-start` 为 1、501…、末块记录起始行与行数、首块 gutter 含 500 个锚点（`L1`/`1`/`#L1` … `L500`/`500`）、全部格式化行都有锚点且 `data-gutter-ready="1"`、`data-source-formatted="1"`、完整结束标记与真实内容、无加载遮罩闪现、可见块懒高亮、minimap 随事件重绘；切回原文恢复分块原文且不发新请求；`/_format` 直调与 DOM 均断言真实输出字符数 >256*1024 且行数 >5000，验证中间条目 `ITEM_2700` 与尾部均已重排、不是只改首行；原文与切回后保留 `pub   const` 原文 | 集成 |
| 大视图 `#L` 定位 | 格式化后 `location.hash='#L2700'`，再次点击 `L2700` 反选，重设 `#L2700`，再切回原文 | 格式化视图 gutter 锚点 `L2700` 获得 `.target`、所在分块（`data-start=2501`）出现 `.source-target-line`；原文视图无 target；再次点击反选清 hash/`target`/覆盖层并保持滚动与格式化视图；重设 `#L2700` 后切回原文，`L2700` target 与 `.source-target-line` 回到原文分块视图 | 集成 |
| 行号反选（2027-01-02） | 小格式化视图（`format.json`，SRC-04 覆盖）；大格式化视图 `#L2700` 选中后再次真实点击 `#L2700`；重设 `#L2700` 切回原文；反选后切回原文/重设后切回原文 | 格式化视图内再次点击当前行号：hash 空、无 `.target`/`.target-start`/`.source-target-line`/`.source-target-match`/`a:target`，滚动/历史/焦点不变、无刷新标记，格式化视图保持激活且原文隐藏；重设 `#L2700` 后切回原文目标/覆盖层回到原文分块视图；范围目标一次性不受影响 | 集成（`_format-06-large.mjs`、SRC-04 `_view-src04.mjs`） |
| 一次性范围目标（2027-01-02） | `demo.rs` 原文设 `#L2C5-9` 后 2.4 秒内格式化；真实大文件格式化视图设 `#L2700C1-2` 后 2.4 秒内切回原文；普通 `#L2`/`#L2700` | 落地去 hash（不刷新/不跳滚动/不新增历史）、蓝带+命中黄底、无 gutter target；格式化切换在新活动视图继承范围高亮并继续计时（hash 保持空）；2.4 秒后高亮自动清除且切回原文后不重播；普通 `#L` 保留 hash、切回原文仍定位 | 集成（`format.mjs`、`_format-06-large.mjs`） |
| Python 无缩进校验 | `demo.py`（假 ruff 保持缩进）与 `dedent.py`（假 ruff 去掉缩进并成功退出） | `demo.py` 成功显示格式化视图且输出保留缩进、无失败弹窗；`dedent.py` 的去掉缩进输出被直接采用并显示在格式化视图、无失败弹窗与内容校验失败提示、原文带缩进保持不变、切回后恢复原文 | 集成 |
| 失败弹窗 | 假 rustfmt 失败、stderr 含敏感串 | 弹窗标题/文案为产品语言、无 stderr、无设置提示；原文未被隐藏；只提供「确定」/`keep`（无 conservative 动作）；焦点在 keep；关闭后焦点回按钮；可重试 | 集成（浏览器） |
| 重试 | 点击确定后再点格式化 | 重新发起请求（fetch 计数递增），弹窗再次出现；不会把失败结果缓存为格式化视图 | 集成 |
| 系统与 Prettier 候选并存 | PATH 有 `biome` 时 `notes.md?raw=1` | 候选链为 `system-biome` → `prettier-markdown`（family 均为 `markdown`）；有 manifest 时 manifest 位于系统工具之后、Prettier 之前（unit 断言 `system-biome` → `plugin-markdown` → `prettier-markdown`） | 单元 + 集成 |

## 验证映射

- 夹具：[`tests/fixtures/plugins/format/PLG-06/README.md`](../../../../tests/fixtures/plugins/format/PLG-06/README.md)（`demo.rs`、`slow.rs`、`fail.rs`、`demo.py`、`dedent.py`、`notes.md`、`plain.txt`；大 Rust 源由集成场景在运行时于临时 root 生成，不进仓库；假工具与配置只在临时目录生成并仅用于 `SLOW`/`FAIL`/`demo`/`dedent`/`notes` 等小文件场景）。
- 单元测试：`tests/unit_plugins.rs::format::plg_06_source_format_entry_contract`（`tests/unit/plugins/format/plg_06_source_format_entry_contract.rs`）：系统/外部 manifest/Prettier 候选链按外部优先排序（`system-biome` → `plugin-markdown` → `prettier-markdown`、`plugin-xhtml` → `prettier-html`、无外部时仅 `prettier-json`），以及 `demo.rs` 的 `system-rustfmt` 候选（优先级 300、仅此一个候选）。源码页属性/lite 分支/切换/缓存/事件/分块/弹窗行为由集成覆盖；其中仅 180ms 浮层延迟由跨层契约脚本固定。
- 集成测试：`tests/integration/plugins/format.mjs` 的 `PLG-06`：真实二进制 + 真实 Chrome 验证无 provider 静默、点击切换/缓存/锚点/查找、180ms 防闪、慢任务遮罩/busy、Worker/系统工具取消（含服务端子进程结束与取消后重试）、失败弹窗与重试、Python `demo.py` 成功与 `dedent.py` 去掉缩进输出被直接采用、轻量源码无格式化/查找入口；大结果子场景由 `_format-06-large.mjs` 提供（下划线前缀，runner/feature-map 跳过），由运行时生成的约 411 KiB / 5403 行真实 Rust 源（5400 条未规范化代码行）经真实 `rustfmt` 输出约 385 KiB / 5408 行，经 `/_format` 直调与真实 Chrome 源码页 UI 验证两个分块阈值、500 行/块、完整内容/结束标记、整份文件重排（>5000 行变化，非只改首行）、gutter 锚点、`#L2700` 目标、无遮罩闪现、minimap 刷新与切回原文；一次性范围目标由 `format.mjs`（`demo.rs#L2C5-9` 2.4 秒内切格式化、切回原文后自动清除）与 `_format-06-large.mjs`（大格式化视图 `#L2700C1-2` 去 hash、蓝带+命中黄底、2.4 秒自动清除，随后 plain `#L2700` 切回原文仍定位）覆盖；行号反选由 `_format-06-large.mjs` 覆盖大格式化视图 `#L2700`（反选清 hash/高亮、滚动与格式化视图保持、重设 `#L2700` 后切回原文恢复目标），小格式化视图反选由 SRC-04 `_view-src04.mjs` 的 `format.json` 覆盖（`format.mjs` 保留锚点/查找/缓存/一次性范围回归）；格式化临时性与刷新锚点由 SRC-04 `_view-src04.mjs` 的 `format.json` 与 `format.mjs` 的 `demo.rs` 覆盖（整页刷新回原文；格式化行号 `demo.rs #L3`/`format.json #L1` 对应的原文行仍定位，格式化后新增行号 `format.json #L4` 越界不定位）。
- 跨层契约：[`tests/check-source-contracts.mjs`](../../../../tests/check-source-contracts.mjs) 的 PLG-06 组（A7 收敛后 1 项）只固定集成只能近似观测的 `FORMAT_OVERLAY_DELAY = 180`。服务端 `data-format-provider/engine/worker/language/family/filename/candidates` 属性与候选字段、`format-toggle`、`data-source-lite`、格式化视图 class、格式化事件派发与 minimap/查找重跑、`FORMAT_CHUNK_LINES = 500`/`256 KiB`/`5000 行` 分块阈值均由 PLG-06 集成（含真实大文件 `_format-06-large.mjs`）与 `sourceFormatAttrs` 实际 HTML 读取断言覆盖。
- 实现入口：[`web/src/islands/source.ts`](../../../../web/src/islands/source.ts)（入口；`setupFormat`/`FormatController`/`showFailure` 在 [`source/format-controller.ts`](../../../../web/src/islands/source/format-controller.ts)，`buildFormattedView`/`buildLargeFormattedView` 在 [`source/format-view.ts`](../../../../web/src/islands/source/format-view.ts)）、[`web/src/islands/source-highlight.ts`](../../../../web/src/islands/source-highlight.ts)（公开入口；`lazyHighlightChunks` 在 [`source/lazy-highlight.ts`](../../../../web/src/islands/source/lazy-highlight.ts)，`mountChunkedLineTarget`/`mountChunkedSource` 在 [`source/chunked.ts`](../../../../web/src/islands/source/chunked.ts)，`installSourceLineToggle` 在 [`source/line-toggle.ts`](../../../../web/src/islands/source/line-toggle.ts)）、[`web/src/contracts/island-events.ts`](../../../../web/src/contracts/island-events.ts)（事件名/能力判断单一来源）、[`web/src/format/families.ts`](../../../../web/src/format/families.ts)（家族校验）、[`src/http/source.rs`](../../../../src/http/source.rs)（`format_attrs`、`source_page`）、[`web/src/islands/minimap.ts`](../../../../web/src/islands/minimap.ts)（入口；实现于 [`minimap/view.ts`](../../../../web/src/islands/minimap/view.ts)、[`minimap/model.ts`](../../../../web/src/islands/minimap/model.ts)、[`minimap/painter.ts`](../../../../web/src/islands/minimap/painter.ts)）、[`web/src/islands/filetools.ts`](../../../../web/src/islands/filetools.ts)。

## 实现入口

- 服务端：`format_attrs` 生成 `data-format-*`（含 `family`，仅可判定家族候选参与）；`source_lite` 判定跳过 provider 查询与按钮；`source_page_head` 仅在 `format_provider` 存在时加 `format-toggle`。
- 客户端：`mountSource`（lite 早退）→ `setupFormat`（读 `data-format-family`，只用候选 family）→ `FormatController`（外部优先候选链/首个成功结果直接采用/缓存/toggle/失败弹窗/overlay，`requestFormat` 记录 `firstFailure`）→ `buildFormattedView`/`buildLargeFormattedView`。
- 事件：`mirador:source-format-change` 由 `source/chunked.ts`/`source/line-target.ts`（行定位）、`minimap/view.ts` 与 `filetools.ts`（查找）监听；`mirador:highlighted` 由查找面板监听；大视图 `#L` hash 由 `source/chunked.ts::mountChunkedLineTarget`（入口 `source-highlight.ts`）处理；`mountChunkedLineTarget` 与 `mountChunkedSource` 共用 `createChunkLineTarget`，范围目标的一次性状态/去 hash/解析由 `source/target-range.ts` 的 `resolveLineTarget`/`TARGET_HIGHLIGHT_MS` 提供（普通源码页同样复用）。
- 加载层：`web/src/ui/loading.ts` 与 `loading-scenes.ts` 的 `format` 场景。

## 行为边界

- **首轮冷启动可能超过 180ms**：防闪测试会先用一次直接 `/_format` 预热格式化进程；未预热时首次系统格式化（进程冷启动）在实测中可达约 300ms，会显示遮罩。这是运行环境/预热相关现象，不是固定延迟保证；快速判定取决于实际响应时间 < 180ms。
- **大格式化视图的锚点预生成**：`buildLargeFormattedView` 在构建时为全部格式化行生成 gutter `<a id="L<n>" href="#L<n>">` 锚点（真实大文件用例约 5408 个），因此 hash `#L<n>`/`#L<n>C<start>-<end>` 在大格式化视图上可定位；这比懒生成 gutter 多一点初始 DOM，但避免 hash/行定位失效。原文大文件分块页的 gutter 仍按视口懒生成，其行定位在切回原文时按需生成目标分块锚点。范围目标 `#L<n>C<start>-<end>` 为一次性（落地去 hash、2.4 秒后清高亮、刷新不重播），普通 `#L<n>` 保持 hash 与刷新定位，并支持再次点击/Enter 当前行号反选清 hash/高亮（格式化视图内保持激活，切回原文无遗留目标；行号 `:target` 一并清除，再次点击仍可原生选中）。
- **格式化是临时视图，刷新回到原文**：格式化结果只保存在当前页面内存（不写盘、不改 URL、不持久化格式状态）；整页刷新/重新打开后恢复原文视图。格式化视图的 `#L<n>` 行号按格式化后的文本计数，不是原文件行号；刷新回到原文后，若该行号在原文中存在则照常定位（如 `demo.rs` 的 `#L3`、`format.json` 的 `#L1`），若原文不存在该行（如单行 `format.json` 格式化后第 4 行）则按越界处理不显示 target/覆盖层。
- **大文件原文页本身也分块**：真实大文件用例的输入同时 >256KiB 且 >500 行，源码页原文因此本身就是 `.source-wrap.source-chunked`；格式化视图与切回后的原文都用 500 行分块展示，完整性以所有分块文本拼接后的总内容与结束标记断言。切回原文时 `#L` 目标由 `mountChunkedSource` 重新解析并生成目标分块锚点；2.4 秒内的范围目标切回原文时也按活跃目标在新视图继承并继续计时。
- 大结果分块的 gutter 行号在构建时一次性写入锚点，只有语法高亮按 `requestIdleCallback`/视口懒执行；分块高亮仍遵循单块 >256KiB 字符走高亮 Worker、静默等待或报错回落纯文本（无固定超时，见 SRC-02）。
- **失败弹窗只有「确定」**：无论失败类型（外部工具失败/超时、Worker 解析失败、服务端分类失败），弹窗都只渲染 `data-format-failure="keep"` 按钮并聚焦它；不存在「简单格式化」/二次排版动作，也没有内容校验失败类文案。弹窗只显示 `failure.message`，不显示 hint、设置命令、工具名或原始 stderr。弹窗关闭后焦点回到按钮；格式化视图存在时再点按钮是切回原文而不是重新请求。
- **候选失败与首个失败**：外部候选失败（非零退出/超时/解析失败等）会记录 `firstFailure` 并继续下一个候选；内置 Prettier 候选解析失败同样计入并继续。全部候选失败时弹窗显示**第一个**失败；没有任何内容校验，因此不存在「产出但被拒」的候选或内容校验失败优先级。成功候选的结果直接展示，不再做二次校验。
- **静态源码契约边界**：`format_attrs`/`setupFormat`/`FormatController`/`buildLargeFormattedView`/`lazyHighlightChunks`/`showFailure` 等函数名与分支实现、`dataset.format*` 读取、事件常量与 class 字面量均不再逐字断言；页面/属性/阈值/事件/弹窗/取消行为由集成覆盖，源码契约只固定 180ms 浮层延迟（PLG-06 组）；前端 5/8/30 秒超时公式已移除，系统工具 8–30 秒预算由 PLG-07 单元固定。
- `sourceText()` 会去掉服务端渲染 DOM 末尾的一个换行；格式化视图展示时也会去掉结果末尾的一个 `\r?\n`，避免行号多出一行。原文本身的末尾空行语义以该处理为准。
- 轻量源码页不挂 `source`/`minimap` 岛，也没有页内查找入口（无 `find-open`/`find-panel`），因此没有任何格式化入口；即使文件类型有 provider 也不会输出 `data-format-*`。`--max-preview` 只影响源码页/文档预览阈值，不限制 `/_format` 的独立内容上限（后者见 PLG-07）。
- Python 场景依赖服务端按扩展名输出 `family=python` 与 `system-ruff` provider；后端未提供该候选时页面保持无入口（不会由前端推断家族或伪造候选）。Python 无内置 Prettier 实现，没有系统 ruff/manifest 时页面没有格式化按钮。
- 外部工具的成功输出被直接采用，即使它改写了缩进、引号、分号、注释或 token（如 `dedent.py` 的假 ruff 去掉缩进）；若需要内容保护，应由外部工具自身保证，而不是由本页拒绝或重排。
- 无外部提供者时内置 Prettier 兜底；`format-prettier` 与 `format-prettier-java` 可独立禁用（候选链变化见 PLG-05），两者与外部都缺失/禁用时页面不显示入口。
