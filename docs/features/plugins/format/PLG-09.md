---
id: PLG-09
fixture: tests/fixtures/plugins/format/PLG-09
unit: tests/unit_plugins.rs::format::plg_09_content_gate_fallbacks
integration: tests/integration/plugins/format.mjs
---

# PLG-09 内容保持门、无兜底失败与恢复

## 行为

**语言家族契约**：格式化的词法家族唯一来自共享契约 [`web/src/contracts/format-families.json`](../../../../web/src/contracts/format-families.json) 的 22 个家族（`clike`、`java`、`json`、`json5`、`jsonc`、`css`、`scss`、`less`、`html`、`xml`、`yaml`、`properties`、`ini`、`markdown`、`graphql`、`shell`、`rust`、`go`、`python`、`c-family`、`lua`、`toml`；无 `generic`；`indentationSensitive` 仅 `python`）。`web/src/format/families.ts` 是 format 域门面（`FORMAT_FAMILIES`、`INDENTATION_SENSITIVE_FAMILIES`、`isFormatFamily`、`isIndentationSensitive`、`FormatFamily`）。服务端在候选 JSON 中给出 `family` 并为页首输出 `data-format-family`；前端只校验并使用该字段，**不再由 parser/扩展名推断家族**，未知或缺失 `family` 的候选一律不采用（无候选时不渲染入口；`canonicalContent`/`rawSpans`/`prettierOptionCandidates` 对未知家族抛错，`preservesContent` 返回 `false`）。

**内容保持门（`preservesContent`）** 是格式化结果的硬门禁：格式化只允许改变空白/缩进/换行，以及按语言家族显式声明的格式等价差异（`EQUIVALENCE_RULES`，当前仅 `clike`（JS/TS）的 `js-trailing-comma`：`,` 且 `isTrailingCommaAt(text, i)` 成立，即逗号后仅空白再遇到 `}`/`]`/`)`）。实现把源文本与候选按家族规格化为「非空白字符 + 不透明 raw 片段」的令牌串（两侧各去掉一个结尾换行后比较 `canonicalContent`）：非缩进敏感家族普通代码只保留非空白字符，raw 片段（注释与字符串/字符/数字/正则/模板等字面量）整体保留并长度前缀比较；`canonicalContent` 通过 `isFormattingEquivalent(family, text, i)` 查等价规则表，只有命中规则的字符才跳过；其余家族的规则列表为空（共 22 个家族）。注释与字面量、Markdown 围栏代码块、YAML 块标量、HTML raw-text 元素、properties/ini 注释等都不被改写。因此：只改空白通过；JS/TS 尾逗号增删通过（混用尾逗号风格的文件仍可走 Prettier）；补分号、改引号、加括号、折行/改注释、改字面量、重排 token 以及非尾逗号一律拒绝。

**缩进敏感家族（`python`）**：保留物理行数与每行有效行首缩进原文；只允许行内空白、行尾空白与 CRLF/LF 变化。行合并/拆分、空行增删、缩进宽度或字符变化一律拒绝；注释、单/双/三引号字符串、带 `r`/`b`/`f`/`u` 前缀的字符串按 raw 原文逐字比较（换行/缩进变化在 raw 内同样拒绝）。源/候选末尾单个换行差异仍允许；额外末尾空行属于行结构变化，拒绝。

**新家族词法与 raw 片段**：`format/lexers/` 按家族拆分并穷尽分派（`shared.ts`、`cstyle.ts`、`css.ts`、`markup.ts`、`text.ts`、`rust.ts`、`go.ts`、`python.ts`、`cfamily.ts`、`lua.ts`、`toml.ts`、`index.ts`）。Rust 支持嵌套块注释、`r#"…"#`/`br#"…"#`/`cr#"…"#` raw string 与 char/lifetime 区分；Go 支持反引号 raw string 与解释字符串；Python 支持注释、单/双/三引号、前缀与 raw 字符串；`c-family` 支持 C/C++/C#/Proto 的注释、char、C# verbatim `@"…"`（双引号转义）与三引号、C++ `R"delim(…)delim"` raw string；Lua 支持 `--[=[…]=]` 长注释与长字符串；TOML 支持 `#` 注释、`"""`/`'''` 多行字符串与 basic/literal 字符串。任何 raw 片段内容被改动都拒绝。

**尾逗号共享分析与等价规则表**：`trailing-comma.ts` 是唯一分析入口——`trailingCommaStyle(masked)` 扫描逗号上下文：有 `)` 前尾逗号→`all`，否则有 `}`/`]` 前尾逗号→`es5`，否则 `none`。`detectJsStyle`（位于 `prettier-options.ts`）为尾逗号分析单独生成掩码：`maskRaw` 把字符串/注释/模板/正则等 raw 片段替换为非空白占位符，避免最后一个实参是字符串/模板时其前面的分隔逗号被抹空后误判为紧邻 `)` 的尾逗号（其它 semi/arrow 分析仍沿用原有空格掩码）。`isTrailingCommaAt(text, i)` 供内容门在原文上按位置判断（内容门扫描时已整体跳过 raw 片段）；`trailingCommaCandidates(style)` 返回候选顺序 `none→[none,es5,all]`、`es5→[es5,all,none]`、`all→[all,es5,none]`。`equivalence.ts` 的 `EQUIVALENCE_RULES` 按 `FormatFamily` 显式列出全部 22 个家族的规则，目前只有 `clike: [js-trailing-comma]`，其余为空；`isFormattingEquivalent`/`equivalenceRuleIds` 是门禁与测试的查询入口。`detectJsStyle` 的 `trailingComma` 直接使用 `trailingCommaStyle(masked)`（混合风格 `web/build.mjs` 推断为 `es5`）。

**Prettier 选项候选（`prettierOptionCandidates(source, family, parser)`）**：按家族穷尽分派；未知家族抛错。`clike` 先按原文风格（`detectJsStyle` 推断分号、单/双引号、尾逗号、箭头括号、jsx 引号）给出 5 组候选：原文风格（base）→ 翻转分号 → 翻转引号 → 尾逗号候选第 2 个 → 尾逗号候选第 3 个，其余选项沿用 base；因此 `none` 源依次尝试 `none/es5/all`，`es5` 源依次尝试 `es5/all/none`，`all` 源依次尝试 `all/es5/none`，最贴近原文的优先；`quoteProps:'preserve'`。css/scss/less/html/yaml 各给单/双引号两组（`singleQuotePreferred(source, family)`；svelte parser 额外给一个 `embeddedLanguageFormatting:'auto'` 兜底候选）；xml 给 `xmlWhitespaceSensitivity` ignore/strict 两组；properties/ini 使用 `printWidth: 1_000_000` 避免注释/值折行；json/json5/jsonc/java/graphql/markdown/shell/rust/go/python/c-family/lua/toml 只有基础选项。候选选项只影响排版，是否交付仍由内容保持门决定。

**Worker 候选循环**：`worker-core.ts`/`worker-java.ts` 接收 `{id, code, parser, family}`，逐个候选用共享 `preservesContent(code, candidate, family)` 校验，首个通过返回；没有任何候选产出（Prettier 解析失败）返回 `parse` 错误；有产出但全部被拒返回 `content` 错误；未知/缺失 family 防御性返回 `unsupported`。**不存在保守排版落点**。`format.ts` 把 `content` 映射为 `FORMAT_CONTENT_FAILURE`，其它错误映射为 `WORKER_PARSE`。

**客户端候选链与失败恢复**：`FormatController.requestFormat` 按候选顺序尝试；每个候选（含系统工具与 Worker）结果都必须再过一次 `preservesContent(text, result.text, candidate.family)`；失败记录首个 `firstFailure` 后继续下一个；候选未通过内容门（或 Worker 返回 `content`）记 `contentRejected` 并继续。若存在 `contentRejected` 且没有成功候选 → 返回 `FORMAT_CONTENT_FAILURE`（`kind:'content'`，描述固定为「格式化结果会改写文件内容，已保留原文。」，hint 不展示）；否则用 `firstFailure` 或通用 unknown 打开失败弹窗。**永不展示保守排版/自动重排结果**。失败弹窗只有「确定」按钮（`data-format-failure="keep"`），焦点在「确定」，关闭后焦点回格式化按钮；不存在「简单格式化」按钮或 `data-format-failure="conservative"`。失败不写入缓存，关闭弹窗后再次点击会重新跑候选链并可成功；成功结果缓存，重复点击只在原文/格式化视图间切换。成功候选不会弹出 toast；失败弹窗不含原始 stderr、命令或工具名。用户点击「取消」会通过 `AbortSignal` 中止当前候选并停止后续候选，不记录失败、不弹失败窗、不写缓存，恢复原文与按钮后可重新开始。

大格式化视图的 `#L` 锚点与 hash 定位见 PLG-06；内容保持门同样作用于大文件格式化结果（经同一 `preservesContent`），因此大视图展示的仍是校验通过的结果。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 家族契约 | 共享 `format-families.json`、真实 `families.ts` 导出 | `FORMAT_FAMILIES` 恰为 22 个且与 JSON 一致；`EQUIVALENCE_RULES` 键覆盖全部 22 家族；`INDENTATION_SENSITIVE_FAMILIES` 仅 `python`；`isFormatFamily` 拒绝 `generic`/`babel`/`py`/`rs` 等；未知家族 `preservesContent` 返回 false，`canonicalContent`/`rawSpans`/`prettierOptionCandidates` 抛错 | 集成（真实 `web/src/format` 纯函数） |
| 仅空白变化 | 22 家族的空白/布局候选（含 JS/JSON/CSS/YAML/HTML/Java/Properties/INI/Shell/Rust/Go/Python/C-family/Lua/TOML） | `preservesContent` 返回 true；去尾换行差异通过；完全相同通过；`ACCEPTED` 矩阵覆盖 22 家族 | 集成（纯函数） |
| 禁止的改写 | 22 家族的 token/字面量/注释/raw 片段改写（补分号、改引号、加括号、折注释、改字面量、重排 token、非尾逗号、JSON 尾逗号、CSS 注释、YAML 注释、Markdown 围栏、HTML 引号、Java 字面量、Properties/Shell 注释、Rust raw/嵌套注释/char/lifetime、Go raw/字符串、Python 缩进/合并/空行/三引号/raw/注释、C/C++/C# raw/verbatim/char/注释、Lua 长注释/长字符串/短字符串、TOML 多行/字面量/注释/日期） | 全部拒绝；`REJECTED` 矩阵覆盖 22 家族 | 集成（纯函数 + 真实浏览器系统候选） |
| Python 缩进敏感 | `def` 去缩进、缩进宽度变化、合并行、插入空行、额外末尾空行；行内/行尾空白、CRLF→LF、单个末尾换行差异 | 结构/缩进变化全部拒绝；行内/行尾空白与换行风格/单个末尾换行通过；注释与三引号/raw 字符串原文保持 | 集成（纯函数） |
| JS/TS 尾逗号 | 数组/对象/参数/调用闭合符前增删尾逗号；`[1, 2]` → `[1, , 2]` 非尾逗号；`typescript` 同样允许 | 尾逗号通过；非尾逗号仍拒绝；`typescript` 同样允许尾逗号 | 集成（纯函数） |
| 尾逗号分析/等价规则表 | 数组/对象、调用/参数、无尾逗号、混合 `web/build.mjs`、字符串/注释/正则/模板内逗号；`clike` 与其余 21 家族；JS 尾逗号/非尾逗号/非逗号位置；JSON 尾逗号 | `trailingCommaStyle` 依次得 `es5`/`all`/`none`/`es5`/`none`；`trailingCommaCandidates` 三组顺序正确；`isTrailingCommaAt` 只认闭合符前逗号；`equivalenceRuleIds('clike')` 含 `js-trailing-comma`、其余 21 家族为空；规则只放行尾逗号；`canonicalContent` 仅经规则表忽略 JS 尾逗号、保留 JSON 尾逗号；`rawSpans` 正确识别 Rust raw string 与块注释 | 集成（纯函数） |
| 混用尾逗号回归（`web/build.mjs`） | 仓库真实 `web/build.mjs` 写入临时 root | `detectJsStyle` 推断 `trailingComma='es5'` 且首选候选 `trailingComma='es5'`；浏览器走 Prettier（import 单行、plugins 数组展开、保留 es5 尾逗号），无失败弹窗 | 集成（纯函数 + 浏览器） |
| 风格选项与策略矩阵 | 22 家族样例、单引号无分号 JS、`es5`/`all` 源、json、properties/ini、xml、svelte、单/双引号 CSS | clike 5 组且原文风格在前、翻转 semi/引号后第 4/5 组依次为尾逗号候选第 2/3 个（`none→es5→all`、`es5→all→none`、`all→es5→none`）且其余选项沿用 base；json/json5/jsonc/java/graphql/markdown/shell/rust/go/python/c-family/lua/toml 各 1 组；css/scss/less/html/yaml 各 2 组；properties/ini 各 1 组且 printWidth=1e6；xml 2 组 ignore→strict；svelte 3 组且第 3 组 embeddedLanguageFormatting=auto；首候选基础选项一致（printWidth 100、tabWidth 2、LF、embeddedLanguageFormatting off）；`singleQuotePreferred` 依据字面量引号；策略矩阵覆盖 22 家族 | 集成（纯函数） |
| 系统候选被拒 | 假 biome 输出追加 `/* BAD */`，Prettier 候选随后 | 拒绝系统候选；继续 Prettier 并显示其输出；不显示 BAD；无失败 toast/弹窗；仅一次系统请求；系统与 Prettier 候选 family 均为 `clike` | 集成（浏览器） |
| 候选全部改写 | 7 个 `.js` 变异（关闭 Prettier，仅 manifest 候选） | `comma.js`（JS 尾逗号）显示格式化视图且缓存稳定、一次请求；其余 6 类（semi/quote/paren/comment/literal/reorder）不显示改写结果、不创建格式化视图，弹窗描述为内容失败文案、按钮仅 `[['keep','确定']]` 且聚焦 keep、无 conservative、无 toast、原文与 token 不变；关闭后重试再次弹窗并发起新请求（失败不缓存）；每次尝试请求数符合预期（首次 1、重试 2） | 集成（浏览器） |
| 失败与无兜底 | 失败 rs/css/sh：`fail.rs`/`fail.css`/`fail.sh`；`recover.rs` 一次性失败 | 弹窗只提供「确定」并聚焦 keep，无 conservative；rs 首次 desc 为「格式化器没有返回结果。」，css/sh 同理；原文可见、无格式化视图、隐藏 stderr/工具名；`recover.rs` 关闭后重试成功（输出仅空白变化、请求数 2）；`fail.css`/`fail.sh` 关闭后原文保持 | 集成（浏览器） |
| 重试恢复 | 一次性失败（标记文件）后再次点击 | 首次失败弹窗；keep 后焦点回按钮；再次点击成功（fetch 计数 2），输出只改空白 | 集成（浏览器） |
| Worker 解析失败 | 非法 JSON（仅 Prettier 候选） | 失败弹窗文案「当前格式化器无法解析这个文件。」；只有「确定」并聚焦 keep；保留原文；不产生格式化视图；`data-format-family="json"` | 集成（浏览器） |
| 跨层门禁与弹窗契约 | `families.ts`/`lexers/*`/`content.ts`/`trailing-comma.ts`/`equivalence.ts`/`prettier-options.ts`/`worker-*.ts`/`format.ts`/`source.ts` | 内容门、尾逗号分析与等价规则表、选项候选共享同一 22 家族名单与纯函数导出；Worker 协议携带 family 与结构化错误；失败弹窗 id/标题/描述、`data-format-failure="keep"` 稳定且无 conservative 动作 | 集成（Node 纯函数 + 浏览器） |

## 验证映射

- 夹具：[`tests/fixtures/plugins/format/PLG-09/README.md`](../../../../tests/fixtures/plugins/format/PLG-09/README.md)（`mut/*.js` 七类变异、`fallback.js`、`fail.rs`、`fail.sh`、`fail.css`、`recover.rs`、`bad.json`；集成另把仓库真实 `web/build.mjs` 写入临时 root 作为混用尾逗号回归样例）。
- 单元测试：`tests/unit_plugins.rs::format::plg_09_content_gate_fallbacks`（`tests/unit/plugins/format/plg_09_content_gate_fallbacks.rs`）：夹具态一致性校验（`mut/*.js` 七类变异、`fallback.js`、`fail.rs`、`fail.sh` 原文），确保浏览器场景与假格式化器驱动的变异不会退化为空操作。内容门/尾逗号分析/等价规则表/22 家族矩阵/5 组选项矩阵与候选降级/失败弹窗行为由集成覆盖；A7 收敛后本页不设源码契约组。
- 集成测试：`tests/integration/plugins/format.mjs` 的 `PLG-09`：`_support.mjs::loadFormatPure` 用 esbuild 加载真实 `web/src/format` 纯函数（`content.ts`/`prettier-options.ts`/`trailing-comma.ts`/`equivalence.ts`/`families.ts`），由 `_format-09-pure.mjs` 的 `assertContentFamilyMatrix`、`assertContentGateMatrix`、`assertFormatPolicyMatrix` 执行 22 家族契约、接受/拒绝矩阵、缩进敏感、尾逗号分析、等价规则表、选项候选与基础选项策略；真实浏览器 + 假格式化器由 `_format-09-servers.mjs` 的 `runPlg09ServerScenarios` 验证系统被拒后的候选降级、`comma.js` 尾逗号直接交付、其余改写弹内容失败且无兜底、失败弹窗仅 keep/焦点/无 conservative、重试恢复与 Worker 解析失败；并将仓库真实 `web/build.mjs` 写入临时 root，回归验证其被识别为 `es5`、首选候选即 `es5`，输出为 Prettier（单行 import、展开的 plugins 数组、保留 es5 尾逗号）且无失败弹窗。
- 跨层契约：本页不设源码契约组（A7 收敛）：22 家族契约与行为矩阵、内容保持门、Python 缩进敏感、尾逗号分析与等价规则、候选选项策略（printWidth 100、tabWidth 2、LF、`embeddedLanguageFormatting: 'off'`、`quoteProps: 'preserve'`、properties/ini 的 1_000_000 宽、svelte 的 `auto` 兜底、xml 的 `ignore→strict`）全部由集成在 Node 中用 esbuild 加载真实 TypeScript 模块执行断言（`_format-09-pure.mjs` 的三个断言函数与格式场景行为断言）。失败弹窗（`format-failure-dialog`/`title`/`desc` 与 `data-format-failure="keep"`、无 conservative）由 PLG-09 浏览器场景断言。
- 实现入口：[`web/src/format/families.ts`](../../../../web/src/format/families.ts)、[`web/src/format/lexers/`](../../../../web/src/format/lexers)、[`web/src/format/content.ts`](../../../../web/src/format/content.ts)、[`web/src/format/trailing-comma.ts`](../../../../web/src/format/trailing-comma.ts)、[`web/src/format/equivalence.ts`](../../../../web/src/format/equivalence.ts)、[`web/src/format/prettier-options.ts`](../../../../web/src/format/prettier-options.ts)、[`web/src/format/worker-runtime.ts`](../../../../web/src/format/worker-runtime.ts)、[`web/src/format/worker-core.ts`](../../../../web/src/format/worker-core.ts)、[`web/src/format/worker-java.ts`](../../../../web/src/format/worker-java.ts)、[`web/src/format.ts`](../../../../web/src/format.ts)、[`web/src/islands/source.ts`](../../../../web/src/islands/source.ts)（入口；`FormatController.requestFormat`/`showFailure` 在 [`source/format-controller.ts`](../../../../web/src/islands/source/format-controller.ts)）、[`web/src/contracts/format-families.json`](../../../../web/src/contracts/format-families.json)。

## 实现入口

- `web/src/contracts/format-families.json` + `web/src/format/families.ts`：22 家族与缩进敏感名单唯一契约；`isFormatFamily`/`isIndentationSensitive`。
- `web/src/format/lexers/`：按家族穷尽分派的 raw 片段词法（`index.ts::readRaw`/`blockSpans`，各家族 `*.ts`）；未知家族拒绝。
- `web/src/format/content.ts`：`rawSpans`、`canonicalContent`（非缩进家族忽略全部空白；`python` 保留行结构与行首缩进）、`preservesContent`（未知家族 false；两侧各去一个结尾换行）。
- `web/src/format/trailing-comma.ts`：`trailingCommaStyle`、`isTrailingCommaAt`、`trailingCommaCandidates` 与 `TrailingCommaStyle`。
- `web/src/format/equivalence.ts`：`EQUIVALENCE_RULES`（22 家族）、`isFormattingEquivalent`、`equivalenceRuleIds`、`EquivalenceRule`；目前仅 `clike` 的 `js-trailing-comma`。
- `web/src/format/prettier-options.ts`：`prettierOptionCandidates(source, family, parser)`、`detectJsStyle`、`singleQuotePreferred`。
- `web/src/format/worker-runtime.ts` / `worker-core.ts` / `worker-java.ts`：`{id, code, parser, family}` 协议、候选循环、`preservesContent`、`parse`/`content`/`unsupported` 结构化错误；`format.ts` 的 `FORMAT_CONTENT_FAILURE`。
- `web/src/islands/source/format-controller.ts`：`requestFormat` 候选循环与 content 失败优先级、`showFailure` 只有 keep 与焦点、成功缓存、取消（候选解析在 `source/format-candidates.ts`，格式化视图在 `source/format-view.ts`；入口 `web/src/islands/source.ts`）。
- `web/src/islands/source/chunked.ts`：大格式化视图 `mountChunkedLineTarget` 与 `#L` 定位（PLG-06；入口 `web/src/islands/source-highlight.ts`）。

## 行为边界

- 内容门只放宽等价规则表声明的差异（当前仅 JS/TS 闭合符前的尾逗号，规则只看 `,` 后是否紧跟 `}`/`]`/`)`，不区分 `es5`/`all` 候选模式）：Prettier 的补分号、改引号、加括号、折注释、非尾逗号重排，`json` 键外内容变化，把 `APP_PORT: 8000` 改成 `=` 等都会被拒；最终用户看到的是通过校验的输出或原文（加失败弹窗），不存在被改写内容或保守重排。集成场景用 `app.env`、6 类被拒 JS 变异与 `comma.js`（允许的尾逗号变异）钉住这一行为。
- Python 的行结构是严格比较：空行增删、行合并/拆分、缩进宽度/字符变化均拒绝；只允许行内/行尾空白、CRLF/LF 与末尾单个换行差异。注释/字符串/三引号内的任何空白或换行变化也拒绝（raw 原文保持）。
- 其他新家族同样不做额外等价放宽：例如 Go 显式分号在 gofmt 输出中被移除时会因非空白 token 缺失被内容门拒绝；Rust/Go/C-family/Lua/TOML 的 raw 片段任何内容变化都被拒。想要格式化这类源码，需保持 raw 内容不变或由后续阶段显式声明等价规则。
- 混用尾逗号风格的 `web/build.mjs` 由共享分析推断为 `es5` 且首选候选为 `es5`，Prettier 输出保留其 es5 尾逗号；由于门禁同时允许增删尾逗号（同一规则覆盖 `}`/`]`/`)`），若 base 候选被拒而走到后续候选，`all`/`none` 候选也可能通过门禁并改变尾逗号；候选顺序保证最接近原文的候选先被选中。
- 尾逗号分析对 raw 片段敏感：`detectJsStyle` 为尾逗号分析单独用 `maskRaw(..., '\u0001')` 把字符串/注释/模板/正则替换为非空白占位符再调用 `trailingCommaStyle`；若抹成空格，实参模板/字符串会“消失”，其前面的分隔逗号会被误判成紧邻 `)` 的尾逗号。内容门在原文上判断时先整体跳过 raw 片段；注释位于逗号与闭合符之间时不算尾逗号（`f(a, /* c */)` 的逗号不满足“逗号后仅空白”）。
- **无兜底与失败优先级**：不存在保守排版/自动重排兜底；`requestFormat` 只要存在 `contentRejected` 且没有成功候选，就返回内容失败（即使更早的候选是 `firstFailure`，内容失败文案优先）。仅当没有任何候选产出被内容门拒绝时，才使用 `firstFailure`（无则 unknown）。失败弹窗文案只显示 `failure.message`，不显示 `hint`、设置命令或工具名；`kind` 只用于分类/前端动作，不直接展示给用户。原始 stderr 永远不出现在弹窗中（服务端已在分类时丢弃）。
- Worker 解析失败（坏 JSON 等）时 Prettier 完全没产出候选（`parse`），若没有其它候选产出被拒内容则显示「当前格式化器无法解析这个文件。」的失败弹窗；若后续候选产出被内容门拒绝，则按上一条显示内容失败。
- 家族由服务端按共享契约判定，未知/缺失家族不会到达前端候选链；前端无 `generic` 回退、不按扩展名/parser 推断；服务端对未知家族候选/provider 的过滤见 PLG-05。
- 失败弹窗只有「确定」（`data-format-failure="keep"`），无「简单格式化」/`data-format-failure="conservative"`；`format-failure-dialog`、`format-failure-title`、`format-failure-desc` 结构与标题「格式化未完成」保持稳定。
- 自动化通过 esbuild 在 Node 中直接加载 TypeScript 纯函数，要求 `web/node_modules` 存在（与构建/Worker 场景相同）；Rust 单元层只保留夹具一致性校验，22 家族契约与门禁/选项/等价/尾逗号矩阵全部由 `_format-09-pure.mjs` 的真实函数断言与浏览器场景覆盖；`readCStyleRaw` 等内部函数名、变量与分支片段不逐字断言，源码契约脚本不再锁定 family switch 或纯函数导出。
