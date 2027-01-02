---
id: PLG-09
fixture: tests/fixtures/plugins/format/PLG-09
unit: tests/unit_plugins.rs::format::plg_09_formatter_selection_fallback_recovery
integration: tests/integration/plugins/format.mjs
---

# PLG-09 格式化器选择、回退与失败恢复

## 行为

**语言家族契约**：格式化的词法家族唯一来自共享契约 [`web/src/contracts/format-families.json`](../../../../web/src/contracts/format-families.json) 的 22 个家族（`clike`、`java`、`json`、`json5`、`jsonc`、`css`、`scss`、`less`、`html`、`xml`、`yaml`、`properties`、`ini`、`markdown`、`graphql`、`shell`、`rust`、`go`、`python`、`c-family`、`lua`、`toml`；无 `generic`，不再有缩进敏感名单）。`web/src/format/families.ts` 是 format 域门面（`FORMAT_FAMILIES`、`isFormatFamily`、`FormatFamily`）。服务端在候选 JSON 中给出 `family` 并为页首输出 `data-format-family`；前端只校验并使用该字段，**不再由 parser/扩展名推断家族**，未知或缺失 `family` 的候选一律不采用（无候选时不渲染入口）。`prettierOptionCandidates` 对未知家族抛错；`isFormatFamily` 拒绝 `generic`/`babel`/`py`/`rs` 等。**内容保持门已彻底删除**：原内容保持门与等价规则模块不再存在（相关文件已从格式化模块移除），没有 `preservesContent`/`canonicalContent`/`EQUIVALENCE_RULES`/内容门禁/尾逗号等价规则，也没有 `FORMAT_CONTENT_FAILURE`、`contentRejected`、`content` Worker 错误或「格式化结果会改写文件内容，已保留原文。」文案。

**外部优先的格式化器选择**：候选链由服务端按 PLG-05 生成：系统工具与外部 manifest（System 引擎）在前，内置 Prettier（Prettier 引擎）在后；同层按优先级降序、同优先级按注册顺序。没有外部提供者时只剩内置 `prettier-*`；禁用 Prettier 后只剩外部工具/manifest；外部与内置都缺失/禁用时页面不显示格式化按钮。例如 `.json` 有系统 biome 与 json manifest 时为 `system-biome-json` → `plugin-jsonfmt` → `prettier-json`，`.md` 有 biome 与 markdownfmt manifest 时为 `system-biome` → `plugin-markdownfmt` → `prettier-markdown`，`.xhtml` 有 manifest 时为 `plugin-xhtmlfmt` → `prettier-html`。

**Prettier 选项与来源风格**：`prettier-options.ts` 保留原文风格检测（`detectJsStyle` 的分号/单双引号/尾逗号/箭头括号/jsx 引号、`singleQuotePreferred` 的字面量引号计数），每种格式基本只生成 1 组候选；只有 `parser==='svelte'` 的 `html` 家族额外生成第 2 个 `embeddedLanguageFormatting:'auto'` 兼容候选（首候选解析失败才尝试）。`trailingCommaStyle(masked)` 推断 `none`/`es5`/`all` 供 `detectJsStyle` 使用；`trailingCommaCandidates` 与 `isTrailingCommaAt` 已删除。`rawSpans` 已移到 `web/src/format/raw-spans.ts`，仅用于引号/JS 风格分析，不做内容保持判定（注释与字符串等 raw 片段仍被正确跳过：字符串/注释/正则/模板里的逗号不参与尾逗号推断，混合尾逗号风格的 `web/build.mjs` 推断为 `es5`）。

**Prettier 选项候选（`prettierOptionCandidates(source, family, parser)`）**：按家族穷尽分派；未知家族抛错。基础选项：`printWidth: 100`、`tabWidth: 2`、`useTabs: false`、`endOfLine: 'lf'`、`embeddedLanguageFormatting: 'off'`。`clike` 给 1 组原文风格候选：`semi`/`singleQuote`/`jsxSingleQuote`/`trailingComma`/`arrowParens` 来自 `detectJsStyle`，`quoteProps: 'preserve'`。`css`/`scss`/`less`/`markdown` 各 1 组，按 `singleQuotePreferred(source, family)` 设置 `singleQuote`。`html` 给 1 组按引号偏好的候选；`parser==='svelte'` 时追加 1 组 `embeddedLanguageFormatting:'auto'` 兼容候选。`yaml` 给 1 组按引号偏好的候选。`xml` 给 1 组 `xmlWhitespaceSensitivity: 'ignore'`。`properties`/`ini` 各 1 组、`printWidth: 1_000_000`（避免注释与值折行）。`json`/`json5`/`jsonc`/`java`/`graphql`/`shell`/`rust`/`go`/`python`/`c-family`/`lua`/`toml` 各只有基础选项。没有翻转分号/引号候选、没有尾逗号候选链、没有 XML `strict` 候选。候选只影响 Prettier 排版参数，**不再由内容门决定是否采用**。

**Worker 候选循环**：`worker-core.ts`/`worker-java.ts` 接收 `{id, code, parser, family}`，依次尝试 `prettierOptionCandidates` 候选，返回第一个格式化成功的结果 `{id, formatted}`；候选全部失败（Prettier 解析失败）时返回结构化 `parse` 错误；未知/缺失 family 防御性返回 `unsupported`。失败只有 `parse`/`unsupported` 两类；**不存在 `content` 错误、内容门校验或保守排版落点**。`format.ts` 把 Worker 非字符串结果/`onerror`/`parse`/`unsupported` 映射为 `WORKER_PARSE`「当前格式化器无法解析这个文件。」（无法构造 Worker 时才用 `WORKER_UNAVAILABLE`）；`FORMAT_CONTENT_FAILURE` 已删除。

**客户端候选链与失败恢复**：`FormatController.requestFormat` 按候选顺序（外部优先、内置 Prettier 兜底）逐个尝试；系统候选走 `POST /_format?__mirador=format`，Prettier 候选走对应 Worker。成功的格式化结果**直接采用并展示**，不再调用 `preservesContent` 或任何二次内容校验。候选失败（服务端 422 工具/解析错误、Worker 解析失败、超时等）记录首个 `firstFailure` 后继续下一个候选；候选全部失败时用 `firstFailure`（无则通用 unknown）显示已有的简短失败弹窗并保留原文。因为内容门已删除，不存在「产出但被内容门拒绝」的候选，也没有内容失败文案优先于 `firstFailure` 的规则。失败弹窗只有「确定」按钮（`data-format-failure="keep"`），焦点在「确定」，关闭后焦点回格式化按钮；不存在「简单格式化」按钮或 `data-format-failure="conservative"`，也没有内容失败类文案。失败不写入缓存，关闭弹窗后再次点击会重新跑候选链并可成功；成功结果缓存，重复点击只在原文/格式化视图间切换。成功候选不会弹出 toast；失败弹窗只显示 `failure.message`，不显示 hint、原始 stderr、命令或工具名。用户点击「取消」会通过 `AbortSignal` 中止当前候选并停止后续候选，不记录失败、不弹失败窗、不写缓存，恢复原文与按钮后可重新开始。

**标准格式化结果直接采用**：内容门删除后，正常格式化产生的内容改写都属于预期输出并直接展示，例如 Markdown 星号列表→短横列表、`__bold__`→`**bold**`、波浪线围栏→反引号、表格列宽补齐；properties 冒号→等号（`APP_PORT: 8000` → `APP_PORT = 8000`）；CSS 末条声明补分号；JS 按原文风格检测后改引号/补分号等。外部 manifest/系统工具成功返回的输出（即使改写了分号、引号、括号、注释、字面量或 token 顺序）同样直接采用；`dedent.py` 的假 ruff 去掉缩进后也直接显示。只有文件语法确实无法解析、或外部工具失败且没有内置/其他候选成功时，才保留原文并提示（简短失败弹窗）。

大格式化视图的 `#L` 锚点与 hash 定位见 PLG-06；大文件格式化结果与普通结果走同一候选链，直接采用首个成功候选的输出，没有内容门二次校验。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 家族契约 | 共享 `format-families.json`、真实 `families.ts` 与 `prettier-options.ts` 导出 | `FORMAT_FAMILIES` 恰为 22 个且与 JSON 一致；无 `indentationSensitive`/`INDENTATION_SENSITIVE_FAMILIES`/`isIndentationSensitive`；`preservesContent`/`canonicalContent`/`EQUIVALENCE_RULES`/`trailingCommaCandidates`/`isTrailingCommaAt` 已不存在；`isFormatFamily` 拒绝 `generic`/`babel`/`py`/`rs` 等；未知家族在 `prettierOptionCandidates` 抛错；`format.ts` 不含内容失败文案或 `FORMAT_CONTENT_FAILURE` | 集成（真实 `web/src/format` 纯函数） |
| 来源风格与尾逗号分析 | 单引号无分号 JS、`es5`/`all` 源、混合 `web/build.mjs`、字符串/注释/正则/模板内逗号；数组/对象、调用/参数、无尾逗号、调用优先 | `detectJsStyle` 得 `semi`/`singleQuote`/`trailingComma`/`arrowParens`/`jsxSingleQuote`；`trailingCommaStyle` 依次得 `es5`/`all`/`none`/`all`/`none`；`web/build.mjs` 推断 `trailingComma='es5'`；clike 只有 1 组候选且保留原文风格 | 集成（纯函数） |
| Prettier 选项矩阵 | 22 家族样例、clike、CSS/Markdown 单双引号、YAML 单双引号、html/svelte、xml、properties/ini | 每家族 1 组候选（svelte html 2 组：`off`→`auto`）；首候选基础选项一致（printWidth 100、tabWidth 2、LF、embeddedLanguageFormatting off）；clike `quoteProps='preserve'`；CSS/Markdown/YAML 按 `singleQuotePreferred` 设引号；xml `ignore`；properties/ini `printWidth=1_000_000`；策略矩阵覆盖 22 家族 | 集成（纯函数） |
| 外部优先与首个成功采用 | manifest 输出改写 7 类 JS 内容（semi/quote/comma/paren/comment/literal/reorder），Prettier 候选在后 | 主候选为 `plugin-mutfmt`、次候选 `prettier-babel`；7 个样例全部显示格式化视图且内容等于 manifest 输出；无失败弹窗/无旧文案/无 toast；仅一次系统请求且 body 指向 manifest；缓存稳定；切回原文保持原字节 | 集成（浏览器） |
| 标准整理直接采用 | `format/notes.md`、`format/app.env`、`format/styles.css`、`format/quotes.js`、`format/semi.js`（仅内置 Prettier） | Markdown 输出 `**bold**`/`_emphasis_`/`- item`/反引号围栏/补齐表格；properties 输出 `APP_PORT = 8000`；CSS 输出 `background: blue;`；JS 输出双引号与补分号；均无失败弹窗、不请求 `/_format`、走 core Worker；切回原文保持未整理原文 | 集成（浏览器） |
| 外部失败回退内置 | 假 `biome` 退出 2（stderr `error: unexpected token`）；`fallback.js` 有 `prettier-babel` 兜底 | 候选链 `system-biome` → `prettier-babel`；系统请求失败后继续 Prettier 并显示其输出；不显示外部错误内容；无失败弹窗/toast；仅一次系统请求 | 集成（浏览器） |
| 全部候选失败 | 假 `biome` 失败 + `bad.json`（Prettier 也解析失败）；`recover.rs` 一次性失败；`fail.css`/`fail.sh`（关闭 Prettier，仅失败 manifest） | 弹窗显示首个失败：bad.json 为「当前格式化器无法解析这个文件。」，rs/css/sh 为「格式化器没有返回结果。」；只有 `keep`/「确定」且聚焦 keep、无 conservative、无内容失败文案；原文可见、无格式化视图、隐藏 stderr/工具名；`recover.rs` 关闭后重试成功（输出只经 manifest，请求数 2）；`fail.css`/`fail.sh` 关闭后原文保持 | 集成（浏览器） |
| Worker 解析失败 | 非法 JSON（`bad.json`，仅 Prettier 候选） | 失败弹窗文案「当前格式化器无法解析这个文件。」；只有「确定」并聚焦 keep；保留原文；不产生格式化视图；`data-format-family="json"`；不请求 `/_format` | 集成（浏览器） |
| 混用尾逗号回归（`web/build.mjs`） | 仓库真实 `web/build.mjs` 写入临时 root | `detectJsStyle` 推断 `trailingComma='es5'` 且唯一候选 `trailingComma='es5'`；浏览器走 Prettier（import 单行、plugins 数组展开、保留 es5 尾逗号），无失败弹窗/无内容失败文案/不请求 `/_format` | 集成（纯函数 + 浏览器） |
| 取消与重试 | 系统工具/Worker 取消见 PLG-06/PLG-08；失败后重试见「全部候选失败」 | 取消静默恢复原文与按钮；失败不缓存、重试发起新请求并可成功 | 集成（浏览器） |
| 跨层纯函数与弹窗契约 | `families.ts`/`lexers/*`/`raw-spans.ts`/`trailing-comma.ts`/`prettier-options.ts`/`worker-*.ts`/`format.ts`/`source.ts` | 纯函数共享同一 22 家族名单；raw 片段与尾逗号/引号风格判断正确；Worker 协议携带 family 与 `parse`/`unsupported` 结构化错误；失败弹窗 id/标题/描述、`data-format-failure="keep"` 稳定且无 conservative 动作；旧内容失败文案不出现 | 集成（Node 纯函数 + 浏览器） |

## 验证映射

- 夹具：[`tests/fixtures/plugins/format/PLG-09/README.md`](../../../../tests/fixtures/plugins/format/PLG-09/README.md)（`mut/*.js` 七类 manifest 改写、`fallback.js`、`fail.rs`、`fail.sh`、`fail.css`、`recover.rs`、`bad.json`，以及真实 Prettier 样例 `format/notes.md`、`format/app.env`、`format/styles.css`、`format/quotes.js`、`format/semi.js`；集成另把仓库真实 `web/build.mjs` 写入临时 root 作为混用尾逗号回归样例）。
- 单元测试：`tests/unit_plugins.rs::format::plg_09_formatter_selection_fallback_recovery`（`tests/unit/plugins/format/plg_09_formatter_selection_fallback_recovery.rs`）：夹具态一致性校验（7 个 `mut/*.js`、`fallback.js`、`fail.rs`/`fail.css`/`fail.sh`、`recover.rs`、`bad.json` 与 5 个标准整理样例的精确原文），确保浏览器场景与假格式化器驱动的输入不会退化为空操作。22 家族契约、选项候选/风格检测矩阵、外部优先候选链、标准输出采用与失败恢复行为由集成覆盖；A7 收敛后本页不设源码契约组。
- 集成测试：`tests/integration/plugins/format.mjs` 的 `PLG-09`：`_support.mjs::loadFormatPure` 用 esbuild 加载真实 `web/src/format` 纯函数（`prettier-options.ts`/`trailing-comma.ts`/`raw-spans.ts`/`families.ts`），由 `_format-09-pure.mjs` 的 `assertFormatFamilyMatrix`、`assertPrettierOptionMatrix` 执行 22 家族契约、已删除导出/文案检查、风格检测、选项候选矩阵与 raw 片段扫描；真实浏览器 + 假格式化器由 `_format-09-servers.mjs` 的 `runPlg09ServerScenarios` 验证：外部 manifest 改写直接采用（7 类）、标准 Markdown/properties/CSS/JS 整理直接采用、外部失败后回退内置 Prettier、全部候选失败与首失败文案、工具失败保留原文与重试恢复、坏 JSON 解析失败、失败弹窗仅 keep/焦点/无 conservative、旧内容失败文案不出现；并将仓库真实 `web/build.mjs` 写入临时 root，回归验证其被识别为 `es5`、唯一候选即 `es5`，输出为 Prettier（单行 import、展开的 plugins 数组、保留 es5 尾逗号）且无失败弹窗。
- 跨层契约：本页不设源码契约组（A7 收敛）：22 家族契约、已删除的内容门/等价规则/尾逗号候选导出、选项候选策略（printWidth 100、tabWidth 2、LF、`embeddedLanguageFormatting: 'off'`、`quoteProps: 'preserve'`、properties/ini 的 1_000_000 宽、svelte 的 `auto` 兼容候选、xml 的 `ignore`）全部由集成在 Node 中用 esbuild 加载真实 TypeScript 模块执行断言（`_format-09-pure.mjs` 的两个断言函数与格式场景行为断言）。失败弹窗（`format-failure-dialog`/`title`/`desc` 与 `data-format-failure="keep"`、无 conservative）由 PLG-09 浏览器场景断言。
- 实现入口：[`web/src/format/families.ts`](../../../../web/src/format/families.ts)、[`web/src/format/lexers/`](../../../../web/src/format/lexers)、[`web/src/format/raw-spans.ts`](../../../../web/src/format/raw-spans.ts)、[`web/src/format/trailing-comma.ts`](../../../../web/src/format/trailing-comma.ts)、[`web/src/format/prettier-options.ts`](../../../../web/src/format/prettier-options.ts)、[`web/src/format/worker-runtime.ts`](../../../../web/src/format/worker-runtime.ts)、[`web/src/format/worker-core.ts`](../../../../web/src/format/worker-core.ts)、[`web/src/format/worker-java.ts`](../../../../web/src/format/worker-java.ts)、[`web/src/format.ts`](../../../../web/src/format.ts)、[`web/src/islands/source.ts`](../../../../web/src/islands/source.ts)（入口；`FormatController.requestFormat`/`showFailure` 在 [`source/format-controller.ts`](../../../../web/src/islands/source/format-controller.ts)）、[`web/src/contracts/format-families.json`](../../../../web/src/contracts/format-families.json)。

## 实现入口

- `web/src/contracts/format-families.json` + `web/src/contracts/format-families.ts` + `web/src/format/families.ts`：22 家族唯一契约与 `isFormatFamily`（无缩进敏感名单、无内容门导出）。
- `web/src/format/lexers/`：按家族穷尽分派的 raw 片段词法（`index.ts::readRaw`/`blockSpans`，各家族 `*.ts`）；未知家族拒绝。
- `web/src/format/raw-spans.ts`：`rawSpans` 收集 comment/literal 区间并支持 YAML 块标量；只服务选项风格分析，不再承担内容保持判定。
- `web/src/format/trailing-comma.ts`：`trailingCommaStyle` 与 `TrailingCommaStyle`（仅推断原文尾逗号风格；无 `isTrailingCommaAt`/`trailingCommaCandidates`）。
- `web/src/format/prettier-options.ts`：`prettierOptionCandidates(source, family, parser)`（未知家族抛错；每格式 1 组、svelte 兼容候选）、`detectJsStyle`、`singleQuotePreferred`。
- `web/src/format/worker-runtime.ts` / `worker-core.ts` / `worker-java.ts`：`{id, code, parser, family}` 协议、选项候选循环（首个成功结果返回）、`parse`/`unsupported` 结构化错误；`format.ts` 的 `WORKER_PARSE`/`WORKER_UNAVAILABLE`（`FORMAT_CONTENT_FAILURE` 已删除）。
- `web/src/islands/source/format-controller.ts`：`requestFormat` 按外部优先候选链尝试、首个成功结果直接采用、`firstFailure`、`showFailure` 只有 keep 与焦点、成功缓存、取消（候选解析在 `source/format-candidates.ts`，格式化视图在 `source/format-view.ts`；入口 `web/src/islands/source.ts`）。
- `web/src/islands/source/chunked.ts`：大格式化视图 `mountChunkedLineTarget` 与 `#L` 定位（PLG-06；入口 `web/src/islands/source-highlight.ts`）。
- `src/http/source.rs` / `src/domain/plugin/host.rs`：服务端候选链的外部优先排序与 `family` 输出（见 PLG-05）。

## 行为边界

- **无内容门禁、无保守兜底**：Prettier/外部工具成功返回的文本直接展示，不再校验空白/non-whitespace token/raw 片段；Markdown 标记整理、properties 冒号→等号、CSS 补分号、JS 改引号/补分号、manifest 改写字面量/注释/顺序等都直接采用。只有候选全部失败（解析失败或工具失败/超时等）时才保留原文并显示简短失败弹窗。
- **失败弹窗与首失败**：不存在 `contentRejected` 或内容失败优先级；全部候选失败时显示 `firstFailure`（无则 unknown）。弹窗只显示 `failure.message`，不显示 hint、设置命令、工具名或原始 stderr（服务端已在分类时丢弃）；`kind` 只用于分类/前端动作，不直接展示给用户。弹窗只有「确定」（`data-format-failure="keep"`），无「简单格式化」/`data-format-failure="conservative"`，焦点在 keep，关闭后回格式化按钮。
- **旧内容失败文案彻底移除**：`web/src/format.ts` 不再定义 `FORMAT_CONTENT_FAILURE`，`content` 错误码与「格式化结果会改写文件内容，已保留原文。」、「可换用其他格式化器，或保持原文。」不再存在；浏览器场景断言成功与失败路径都不出现该文案。
- **外部输出被信任**：外部工具/manifest 的成功输出（含 `dedent.py` 的假 ruff 去掉缩进、manifest 改写 7 类 JS 内容）直接展示；原文字节在切回原文时保持不变。需要内容约束时由外部工具自身保证；本页不再拒绝或重排。
- **风格分析边界**：`detectJsStyle` 用 raw 片段掩码避免字符串/注释/模板/正则造成的误判（尾逗号分析把 raw 片段替换为非空白占位符，其余分析用空白掩码）；混合尾逗号风格的 `web/build.mjs` 推断为 `es5` 且唯一候选保留 `es5`。`trailingCommaStyle` 规则：`)` 前尾逗号→`all`，否则 `}`/`]` 前→`es5`，否则 `none`；注释位于逗号与闭合符之间时不算尾逗号。`prettierOptionCandidates` 对未知家族抛错；正常链路中 family 已由服务端过滤与前端 `isFormatFamily` 校验。
- **Worker 解析失败**：坏 JSON 等 Prettier 无法解析时返回 `parse` 错误（未知/缺失 family 防御性 `unsupported`），`format.ts` 统一映射为「当前格式化器无法解析这个文件。」；不产生格式化视图，原文保留；若还有其他候选则先继续尝试，全部失败才弹窗。
- **取消与重试**：取消通过 `AbortSignal` 中止当前候选并停止后续候选，静默恢复原文与按钮，不弹失败窗/不写缓存；失败不缓存，重试重新跑候选链；成功缓存，重复点击只切换原文/格式化视图。
- **家族与支持矩阵**：没有内置实现的格式（Rust/Go/Python/C/C++/C#/Proto/Shell/Fish/Lua/TOML）只有在外部工具或 manifest 存在时才有候选；否则页面静默无入口（见 PLG-05）。未知家族候选被服务端过滤，前端不按扩展名/parser 猜测、不使用 `generic`。
- 自动化通过 esbuild 在 Node 中直接加载 TypeScript 纯函数，要求 `web/node_modules` 存在（与构建/Worker 场景相同）；Rust 单元层只保留夹具一致性校验，22 家族契约与选项/风格/raw 片段矩阵全部由 `_format-09-pure.mjs` 的真实函数断言与浏览器场景覆盖；`readCStyleRaw` 等内部函数名、变量与分支片段不逐字断言，源码契约脚本不再锁定 family switch 或纯函数导出。
