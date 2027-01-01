---
id: PLG-06
fixture: tests/fixtures/plugins/format/PLG-06
unit: tests/unit_plugins.rs::format::plg_06_source_format_entry_contract
integration: tests/integration/plugins/format.mjs
---

# PLG-06 源码页格式化入口与临时格式化 UI

## 行为

源码页（非轻量）若 `format_providers(path)` 至少有一个匹配项，就在 `.source-wrap` 上输出 `data-format-provider/engine/worker/language/filename/candidates`，并由 `PAGE` 头部区渲染「格式化」按钮（`#format-toggle`，图标 + 文本「格式化」）。轻量源码（`max_preview > 0` 且文件大小 > `max_preview`）不输出任何 `data-format-*`、不渲染按钮、不挂 source/minimap 岛、不加载高亮、不提供查找/行锚点；`body` 与 `.source-wrap` 都带 `data-source-lite="1"`。没有匹配 provider 时页面既无按钮也无「缺少格式化器」提示。

点击「格式化」后：按钮立即进入 busy（`aria-disabled="true"`、标签/提示「格式化中…」），并按候选链顺序逐个尝试（System 候选走 `POST /_format?__mirador=format`，Prettier 候选走 `formatworker-<worker>.js` 模块 Worker）。每个候选结果都过共享内容保持门 `preservesContent(source, result, candidate.language)`（仅按语言家族显式声明的格式等价规则放行，当前为 JS/TS 闭合符前的尾逗号，见 PLG-09）；通过则展示，未通过则记录 `contentRejected` 并继续下一个候选；全部候选改写内容时用 `conservativeFormat(source, language)` 作为结果；候选全部失败则弹失败弹窗。成功结果缓存在控制器里：再次点击在原文/格式化视图间切换，已成功过的结果不重复请求（失败不缓存，可重试）。用户可在遮罩显示后点击「取消」（或 Esc）：中止当前候选（终止 Prettier Worker / abort 服务端请求并由服务端结束外部格式化进程）且不再尝试后续候选，移除遮罩、按钮恢复「格式化」与可点击态、原文保持可见、不弹失败弹窗、不缓存、不显示 toast；之后再次点击可重新开始。

格式化视图插在原文之后并隐藏原文：小结果创建 `.source-wrap.source-format-view`（带 `dataset.sourceFormatView="1"`、逐行 `#L<n>` 锚点、尝试高亮）；大结果（`formatted.length > 256*1024` 或行数 > 5000）创建 `.source-wrap.source-format-view.source-chunked`，每 500 行一个 `.source-chunk`（`data-start`/`data-rows`），通过 `lazyHighlightChunks` 按视口空闲高亮。显示时给原文 `#L` 锚点暂存 id，恢复原文时还原；`document.body.dataset.sourceFormatted = '1'`；按钮切换为「原文」/`aria-pressed="true"`/tip「原文」。

大结果用例不使用仓库内假大文件或空行填充：PLG-06 集成场景（`tests/integration/plugins/_format-06-large.mjs`）在运行时于临时 root 生成真实大 Rust 源（5403 行非空代码、421,361 字节，约 411 KiB；5400 条故意写成 `pub   const   ITEM_xxxx : &str ="…" ;` 的真实代码行、未格式化头部函数与末尾唯一标记 `// LARGE_FORMAT_END_MARKER`），用本机/CI Rust 工具链的真实 `rustfmt`（默认配置、无 `rustfmt.toml`；`system-rustfmt` 以 `--emit stdout --edition 2024` 调用，失败回退 2021）格式化。真实输出为 5408 行、394,409 字节（约 385 KiB）、无空行；头部被重排，全部 5400 条 `ITEM_*` 均被规范化（不再含 `pub   const` 原样），与输入完全不同的输出行超过 5000；自然同时越过 `> 256*1024` 字符与 `> 5000` 行两个分块阈值；测试不压低阈值。找不到真实 `rustfmt` 时用例显式失败，不静默跳过。

视图切换派发 `mirador:source-format-change`：行定位岛把目标移到当前活动视图（小格式化视图支持 `#L<n>`），查找岛清除旧标记并在当前活动视图重跑查询，minimap 切换 `activeWrap` 并重建行模型/重绘。大结果分块视图的行号是普通文本，没有 `#L` 锚点（见已知边界）。

加载层由 `showLoading({scene:'format', message:'正在格式化…', delay:180, cancelLabel:'取消', onCancel})` 延迟 180ms 显示；若格式化在延迟内完成则不闪现遮罩。前端不再设总超时；遮罩取消按钮默认不聚焦，取消后静默恢复。服务端系统工具仍保留 8–30 秒预算（见 PLG-07），可由取消提前终止；外部 manifest 的 `timeout_ms` 仍可配。失败弹窗显示「格式化未完成」与分类后的产品文案（不显示原始 stderr、不显示设置命令或长提示）；「确定」保留原文；仅当 `conservativeFormat(source)` 与原文不同才显示「简单格式化」；焦点落在可用主操作上，关闭后回到格式化按钮。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 无 provider | `plain.txt`（无匹配 provider） | 页面无 `data-format-*`、无 `#format-toggle`、无 `source-format-note`/「无内置格式化器」提示 | 单元 + 集成 |
| 轻量源码 | `--max-preview 20` 打开 `demo.rs`/超限 `notes.md` | `data-source-lite="1"`、无格式化/查找入口与属性、无 source/minimap 岛、无 minimap/高亮、Markdown 也走轻量源码 | 集成 |
| 入口与候选 | `demo.rs`，PATH 有假 rustfmt | `data-format-provider="system-rustfmt"`、engine=system、候选仅 system-rustfmt；点击请求 `/_format?__mirador=format`，body 含 provider/filename | 单元 + 集成 |
| 切换与缓存 | 首次成功后反复点击 | 原文隐藏、格式化视图显示、按钮变「原文」、body formatted=1；点回恢复原文与锚点；再次打开用缓存且 fetch 计数仍为 1 | 集成 |
| 锚点联动 | 打开 `/demo.rs#L2` 后格式化 | 原文 `#L2` 获 target/高亮线；格式化后 `#L2` 与 target/overlay 出现在格式化视图；切回恢复原文锚点 | 集成 |
| 查找联动 | 查找面板搜索 `println` 后格式化再切回 | 格式化视图获 `mark.find-hit`；切回后原视图重跑标记 | 集成 |
| 加载层防闪 | 预热后快速格式化 / 0.7s 慢格式化 | 快速路径 0 个 overlay 事件；慢路径先显示「正在格式化…」+ `scene sc-format`、`取消` 按钮可见且默认未聚焦、按钮 busy、重复点击不发新请求，完成后 overlay 关闭、事件 show 1/hide 1 | 集成 + 跨层契约脚本 |
| 取消（Worker） | 挂起 Prettier Worker 脚本使格式化等待 | 遮罩出现后可取消；取消关闭遮罩、原文保留、按钮回「格式化」、无失败弹窗；释放挂起后重试成功 | 集成 |
| 取消（系统工具） | 假 rustfmt 延迟 1 秒并写完成标记 | 遮罩出现后取消：overlay 关闭、无格式化视图/失败弹窗、按钮恢复；服务端外部进程被结束（完成标记不出现）；重新点击格式化成功 | 集成 |
| 大结果分块（真实数据与真实 rustfmt） | 运行时临时 root 生成真实大 Rust 源（5403 行非空代码、421,361 字节，约 411 KiB；5400 条恶意宽松空格的真实 `pub const` 行 + 未格式化头部），真实 `rustfmt` 输出 5408 行、394,409 字节（约 385 KiB），全部 5400 条 `ITEM_*` 被规范化、与输入不同的输出行 >5000，同时 >256KiB 且 >5000 行；PATH 指向真实 rustfmt（`--emit stdout --edition 2024`，默认配置），`.rs` 只匹配 `system-rustfmt` | 源码页暴露 `system-rustfmt` 与「格式化」按钮；点击后出现 `.source-format-view.source-chunked`，500 行/块、`data-start` 为 1、501…、末块记录起始行与行数、首块 gutter 含 500 行号、`data-source-formatted="1"`、完整结束标记与真实内容、无 `#L` 锚点、无加载遮罩闪现、可见块懒高亮、minimap 随事件重绘；切回原文恢复分块原文且不发新请求；`/_format` 直调与 DOM 均断言真实输出字符数 >256*1024 且行数 >5000，验证中间条目 `ITEM_2700` 与尾部均已重排、不是只改首行；原文与切回后保留 `pub   const` 原文 | 集成 |
| 失败弹窗 | 假 rustfmt 失败、stderr 含敏感串 | 弹窗标题/文案为产品语言、无 stderr、无设置提示；原文未被隐藏；有 keep/conservative（可用时）；焦点合理；关闭/重试行为正确 | 集成（浏览器） |
| 重试 | 点击确定后再点格式化 | 重新发起请求（fetch 计数递增），弹窗再次出现；不会把失败结果缓存为格式化视图 | 集成 |
| 系统与 Prettier 候选并存 | PATH 有 `biome` 时 `notes.md?raw=1` | 候选链为 `system-biome` → `prettier-markdown`；系统工具始终允许，不被模式过滤 | 单元 |

## 验证映射

- 夹具：[`tests/fixtures/plugins/format/PLG-06/README.md`](../../../../tests/fixtures/plugins/format/PLG-06/README.md)（`demo.rs`、`slow.rs`、`fail.rs`、`notes.md`、`plain.txt`；大 Rust 源由集成场景在运行时于临时 root 生成，不进仓库；假工具与配置只在临时目录生成并仅用于 `SLOW`/`FAIL`/`demo`/`notes` 等小文件场景）。
- 单元测试：`tests/unit_plugins.rs::format::plg_06_source_format_entry_contract`（`tests/unit/plugins/format/plg_06_source_format_entry_contract.rs`）：系统/Prettier/manifest 候选链并存（系统候选优先、无匹配 provider 时保持静默），以及 `demo.rs` 的 `system-rustfmt` 候选（优先级 300、仅此一个候选）。源码页属性/lite 分支/切换/缓存/事件/分块/弹窗行为由集成覆盖；其中仅 180ms 浮层延迟由跨层契约脚本固定。
- 集成测试：`tests/integration/plugins/format.mjs` 的 `PLG-06`：真实二进制 + 真实 Chrome 验证无 provider 静默、点击切换/缓存/锚点/查找、180ms 防闪、慢任务遮罩/busy、Worker/系统工具取消（含服务端子进程结束与取消后重试）、失败弹窗与重试、轻量源码无格式化/查找入口；大结果子场景由 `_format-06-large.mjs` 提供（下划线前缀，runner/feature-map 跳过），由运行时生成的约 411 KiB / 5403 行真实 Rust 源（5400 条未规范化代码行）经真实 `rustfmt` 输出约 385 KiB / 5408 行，经 `/_format` 直调与真实 Chrome 源码页 UI 验证两个分块阈值、500 行/块、完整内容/结束标记、整份文件重排（>5000 行变化，非只改首行）、gutter、无遮罩闪现、minimap 刷新与切回原文。
- 跨层契约：[`tests/check-source-contracts.mjs`](../../../../tests/check-source-contracts.mjs) 的 PLG-06 组（A7 收敛后 1 项）只固定集成只能近似观测的 `FORMAT_OVERLAY_DELAY = 180`。服务端 `data-format-provider/engine/worker/language/filename/candidates` 属性与候选字段、`format-toggle`、`data-source-lite`、格式化视图 class、格式化事件派发与 minimap/查找重跑、`FORMAT_CHUNK_LINES = 500`/`256 KiB`/`5000 行` 分块阈值均由 PLG-06 集成（含真实大文件 `_format-06-large.mjs`）与 `sourceFormatAttrs` 实际 HTML 读取断言覆盖。
- 实现入口：[`web/src/islands/source.ts`](../../../../web/src/islands/source.ts)（`setupFormat`、`FormatController`、`buildFormattedView`、`buildLargeFormattedView`、`lazyHighlightChunks`、`showFailure`）、[`web/src/islands/island-events.ts`](../../../../web/src/islands/island-events.ts)（事件名/能力判断单一来源）、[`src/server/source.rs`](../../../../src/server/source.rs)（`format_attrs`、`source_page`）、[`web/src/islands/minimap.ts`](../../../../web/src/islands/minimap.ts)、[`web/src/islands/filetools.ts`](../../../../web/src/islands/filetools.ts)。

## 实现入口

- 服务端：`format_attrs` 生成 `data-format-*`；`source_lite` 判定跳过 provider 查询与按钮；`source_page_head` 仅在 `format_provider` 存在时加 `format-toggle`。
- 客户端：`mountSource`（lite 早退）→ `setupFormat` → `FormatController`（候选链/内容门/缓存/toggle/失败弹窗/overlay）→ `buildFormattedView`/`buildLargeFormattedView`。
- 事件：`mirador:source-format-change` 由 `source.ts`（行定位）、`minimap.ts` 与 `filetools.ts`（查找）监听；`mirador:highlighted` 由查找面板监听。
- 加载层：`web/src/ui/loading.ts` 与 `loading-scenes.ts` 的 `format` 场景。

## 已知边界

- **首轮冷启动可能超过 180ms**：防闪测试会先用一次直接 `/_format` 预热格式化进程；未预热时首次系统格式化（进程冷启动）在实测中可达约 300ms，会显示遮罩。这是运行环境/预热相关现象，不是固定延迟保证；快速判定取决于实际响应时间 < 180ms。
- **大结果分块视图没有 `#L` 锚点**：小格式化视图（`.source-format-view`）逐行生成 `id="L<n>"` 锚点并支持 hash 定位；`buildLargeFormattedView` 的 `.source-chunk` gutter 只输出连续行号文本（无 `<a id>`），所以 hash `#L<n>` 在大格式化视图上不会定位，切换到该视图时原锚点暂存、行定位目标会被清除。查找与 minimap 仍随 `mirador:source-format-change` 工作。
- **大文件原文页本身也分块**：真实大文件用例的输入同时 >256KiB 且 >500 行，源码页原文因此本身就是 `.source-wrap.source-chunked`（无 `#L` 锚点）；格式化视图与切回后的原文都用 500 行分块展示，完整性以所有分块文本拼接后的总内容与结束标记断言。
- 大结果分块的 gutter 行号在构建时一次性写入文本，只有语法高亮按 `requestIdleCallback`/视口懒执行；分块高亮仍遵循单块 >256KiB 字符走高亮 Worker、静默等待或报错回落纯文本（无固定超时，见 SRC-02）。
- 失败弹窗的「简单格式化」只比较 `conservativeFormat(sourceText)` 与 `sourceText` 是否不同；若不同就显示（即使差异仅是末尾换行/缩进），shell 家族的保守排版与原文相同，因此失败时不显示该按钮。弹窗关闭后焦点回到按钮；格式化视图存在时再点按钮是切回原文而不是重新请求。
- **静态源码契约边界**：`format_attrs`/`setupFormat`/`FormatController`/`buildLargeFormattedView`/`lazyHighlightChunks`/`showFailure` 等函数名与分支实现、`dataset.format*` 读取、事件常量与 class 字面量均不再逐字断言；页面/属性/阈值/事件/弹窗/取消行为由集成覆盖，源码契约只固定 180ms 浮层延迟（PLG-06 组）；前端 5/8/30 秒超时公式已移除，系统工具 8–30 秒预算由 PLG-07 单元固定。
- 首次点击时若候选链第一个是 System 候选且返回内容被内容门拒绝，会继续下一个候选（见 PLG-09）；若所有候选都失败，弹窗显示的是**第一个**失败（`firstFailure`），不是最后一个。
- `sourceText()` 会去掉服务端渲染 DOM 末尾的一个换行；格式化视图展示时也会去掉结果末尾的一个 `\r?\n`，避免行号多出一行。原文本身的末尾空行语义以该处理为准。
- 轻量源码页不挂 `source`/`minimap` 岛，也没有页内查找入口（无 `find-open`/`find-panel`），因此没有任何格式化入口；即使文件类型有 provider 也不会输出 `data-format-*`。`--max-preview` 只影响源码页/文档预览阈值，不限制 `/_format` 的独立内容上限（后者见 PLG-07）。
