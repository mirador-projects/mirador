# PLG-09 内容保持门、无兜底失败与恢复

- 规范：[`docs/features/plugins/format/PLG-09.md`](../../../../../docs/features/plugins/format/PLG-09.md)
- 运行：`cargo test --test unit_plugins plg_09`、`node tests/run-feature.mjs PLG-09`

## 夹具内容

`root/mut/` 的 7 个 `.js` 文件分别对应补分号、改引号、加尾逗号、加括号、折注释、改字面量、重排 token：其中 `comma.js` 的 JS 尾逗号现按排版差异允许通过并显示格式化视图；其余 6 类仍被内容门拒绝，保留原文并弹内容失败弹窗（无兜底排版）。
`fallback.js` 用于验证系统候选被门禁拒绝后继续 Prettier 候选；`fail.rs`/`fail.css`/`fail.sh`/`recover.rs`/`bad.json`
用于失败弹窗（只「确定」、焦点 keep）、重试恢复与 Worker 解析失败。假格式化器与 manifest 在临时目录生成。

集成另把仓库真实 `web/build.mjs` 写入临时 root，作为混用尾逗号风格的回归样例：`detectJsStyle` 应把它识别为
`es5`（`}`/`]` 前有尾逗号、`)` 前没有），首选候选即 `es5`，最终走 Prettier 输出（单行 import、展开的 plugins 数组、保留 es5 尾逗号），无失败弹窗。

## 覆盖分支

- 语言家族契约：`FORMAT_FAMILIES` 22 家族与 `web/src/contracts/format-families.json` 一致、无 `generic`；`EQUIVALENCE_RULES` 覆盖全部 22 家族；`INDENTATION_SENSITIVE_FAMILIES` 仅 `python`；未知/缺失家族（`generic`/`babel`/`py`/`rs` 等）被拒绝，`canonicalContent`/`rawSpans`/`prettierOptionCandidates` 抛错、`preservesContent` 返回 false。
- `preservesContent` 接受/拒绝矩阵（22 家族）：仅空白变化与 JS/TS 闭合符前尾逗号通过；补分号/改引号/非尾逗号/加括号/折注释/字面量变化/重排拒绝（跨 JS/JSON/JSON5/JSONC/CSS/SCSS/Less/YAML/Markdown/HTML/XML/Java/Properties/INI/GraphQL/Shell 等）；
  Rust（raw string、嵌套块注释、char、lifetime）、Go（raw string、字符串）、Python（缩进/行结构、三引号/raw/注释）、C/C++/C#/Proto（C++ raw、C# verbatim、char、注释）、Lua（长注释/长字符串/短字符串）、TOML（多行/字面量/注释/日期）的 raw 与 token 改动全部拒绝。
- Python 缩进敏感：行内/行尾空白、CRLF→LF、末尾单个换行差异通过；去缩进、缩进宽度变化、合并行、插入空行、额外末尾空行拒绝。
- 尾逗号共享分析（`trailingCommaStyle`/`isTrailingCommaAt`/`trailingCommaCandidates`）：数组/对象→`es5`、调用/参数→`all`、无→`none`、混合 `web/build.mjs`→`es5`；字符串/注释/正则/模板中的逗号不算；候选顺序 `none→[none,es5,all]`、`es5→[es5,all,none]`、`all→[all,es5,none]`。
- 等价规则表（`EQUIVALENCE_RULES`/`equivalenceRuleIds`/`isFormattingEquivalent`）：仅 `clike` 含 `js-trailing-comma`，其余 21 家族为空；规则只放行尾逗号，JSON 尾逗号拒绝；`canonicalContent` 仅经规则表忽略 JS 尾逗号。
- Prettier 选项策略矩阵（22 家族）：clike 5 组（base → 翻转 semi → 翻转引号 → 尾逗号候选第 2/3 个）、css/scss/less/html/yaml 各 2 组、xml 2 组（ignore→strict）、properties/ini 各 1 组（printWidth=1e6）、svelte 3 组（第 3 组 `embeddedLanguageFormatting=auto`）、json/json5/jsonc/java/graphql/markdown/shell/rust/go/python/c-family/lua/toml 各 1 组；首候选基础选项一致（printWidth 100、tabWidth 2、LF、`embeddedLanguageFormatting: off`）；未知家族抛错；`singleQuotePreferred` 依据字面量引号。
- 浏览器：系统候选改写内容被拒绝→继续下一候选（`fallback.js` 最终显示 Prettier 输出、无失败弹窗/仅一次系统请求）；
  候选全部改写时 `comma.js` 正常交付并缓存；其余 6 类（semi/quote/paren/comment/literal/reorder）不创建格式化视图、弹窗描述为「格式化结果会改写文件内容，已保留原文。」、按钮仅 `keep`/「确定」且聚焦 keep、无 conservative、原文与 token 保持、关闭后重试再弹窗（失败不缓存）；
  一次性失败 `recover.rs` 关闭后重试成功（请求数 2）；`fail.css`/`fail.sh` 只提供「确定」并保留原文；`bad.json` 解析失败文案「当前格式化器无法解析这个文件。」并只保留「确定」；`web/build.mjs` 回归走 Prettier、无失败弹窗。
