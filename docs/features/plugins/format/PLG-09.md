---
id: PLG-09
fixture: tests/fixtures/plugins/format/PLG-09
unit: tests/unit_plugins.rs::format::plg_09_content_gate_fallbacks
integration: tests/integration/plugins/format.mjs
---

# PLG-09 内容保持门、保守兜底与失败恢复

## 行为

**内容保持门（`preservesContent`）** 是格式化结果的硬门禁：格式化只允许改变空白/缩进/换行。实现把源文本与候选按词法家族（`contentFamily`：clike/java/json/json5/jsonc/css/scss/less/html/xml/yaml/properties/ini/markdown/graphql/shell/generic，按扩展名或 parser 映射）规格化为「非空白字符 + 不透明 raw 片段」的令牌串，两侧各去掉一个结尾换行后比较 `canonicalContent`。普通代码只保留非空白字符；注释与字符串/字符/数字/正则/模板等字面量、Markdown 围栏代码块、YAML 块标量、HTML raw-text 元素、properties/ini 注释等作为 raw 片段整体保留（长度前缀）。因此：只改空白通过；补分号、改引号、加尾逗号、加括号、折行/改注释、改字面量、重排 token 一律拒绝。

**保守排版（`conservativeFormat`）** 仅在候选全部被拒（或候选链全部失败且弹窗用户选择「简单格式化」）时使用：只重排空白/缩进/换行，沿用原 token、注释与字面量原文，不补分号/不改引号/不折注释；按家族分派 `reflowCode`/`reflowCss`/`reflowMarkup`/`reflowYaml`/`reflowKeyValue`/`reflowMarkdown`，shell/default 直接返回原文；返回前再过一次 `preservesContent`，不通过或结果等于原文就保留原文。保守排版幂等（对结果再格式化不变）。

**Prettier 选项候选（`prettierOptionCandidates`）**：clike 先按原文风格（`detectJsStyle` 推断分号、单/双引号、尾逗号、箭头括号、jsx 引号）给出 4 组候选：原文风格 → 翻转分号 → 翻转引号 → 翻转尾逗号（`none` ↔ `es5`）；`quoteProps:'preserve'`。css/html/yaml 各给单/双引号两组（svelte 额外给一个 `embeddedLanguageFormatting:'auto'` 兜底）；xml 给 `xmlWhitespaceSensitivity` ignore/strict 两组；properties/ini 使用 `printWidth: 1_000_000` 避免注释/值折行；json/json5/jsonc/java/graphql/generic/shell/markdown 只有基础选项。Worker 与 Service 端候选都先经 `preservesContent`；Prettier 完全解析失败时抛错（进入失败弹窗），只有确实产出过候选但都被拒才走保守排版。

**客户端候选链与失败恢复**：`FormatController.requestFormat` 按候选顺序尝试；失败记录首个 `failure` 后继续下一个；返回成功但内容门拒绝则记 `contentRejected` 并继续；若最后没有成功候选但存在 `contentRejected`，返回 `conservativeFormat(text, rejected.language)` 作为成功结果（不弹失败窗）；否则用 `firstFailure` 或通用 unknown 打开失败弹窗。失败弹窗「简单格式化」仅在 `conservativeFormat(sourceText) !== sourceText` 时渲染；失败不写入缓存，关闭弹窗后再次点击会重新跑候选链并可成功；成功结果缓存，重复点击只在原文/格式化视图间切换。成功候选不会弹出 toast；失败弹窗不含原始 stderr。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 仅空白变化 | JS/JSON/CSS/YAML/HTML/Java/Properties/Shell 的空白候选 | `preservesContent` 返回 true；去尾换行差异通过；完全相同通过 | 集成（真实 `web/src/format` 纯函数） |
| 7 类 JS 改写 | 补分号、改引号、加尾逗号、加括号、折注释、改字面量、重排 token | 全部拒绝；`canonicalContent` 差异被拒绝 | 集成（纯函数 + 真实浏览器系统候选） |
| 其他家族改写 | JSON 尾逗号、CSS 注释折行、YAML 注释改写、Markdown 围栏内代码改写、HTML 引号变化、Java 字面量、Properties/Shell 注释 | 全部拒绝 | 集成（纯函数） |
| 保守排版 | babel/json/css/html/xml/yaml/properties/ini/markdown/shell 样例 | 通过内容门、幂等；shell 返回原文；markdown 围栏原样 | 集成（纯函数） |
| 风格选项 | 单引号无分号 JS、json、properties、xml、svelte | clike 4 候选中原文风格在前，翻转顺序正确；json 1 组；properties printWidth=1e6；xml 2 组；svelte 3 组 | 集成（纯函数） |
| 系统候选被拒 | 假 biome 输出追加 `/* BAD */`，Prettier 候选随后 | 拒绝系统候选；继续 Prettier 并显示其输出；不显示 BAD；无失败 toast/弹窗；仅一次系统请求 | 集成（浏览器） |
| 候选全部改写 | 7 个 `.js` 变异（关闭 Prettier，仅 manifest 候选） | 不显示改写结果；显示保守排版；非空白 token 与原文一致；无失败弹窗；切换缓存稳定；一次请求 | 集成（浏览器） |
| 失败与简单格式化 | 失败 rs/css/sh：rs 可保守、css 可保守、sh 不可保守 | rs 弹窗有「简单格式化」并获得焦点；css 点击保守排版后显示格式化视图；sh 弹窗只有「确定」、焦点在 keep；均保留原文、隐藏 stderr | 集成（浏览器） |
| 重试恢复 | 一次性失败（标记文件）后再次点击 | 首次失败弹窗；keep 后焦点回按钮；再次点击成功（fetch 计数 2），输出只改空白 | 集成（浏览器） |
| Worker 解析失败 | 非法 JSON（仅 Prettier 候选） | 失败弹窗文案「当前格式化器无法解析这个文件。」；保留原文；不产生格式化视图 | 集成（浏览器） |
| 跨层门禁与弹窗契约 | `content.ts`/`conservative.ts`/`prettier-options.ts`/`source.ts` | 内容门、保守排版与选项候选共享同一家族名单与纯函数导出；失败弹窗 id/标题/描述及 keep/conservative 动作属性稳定 | 跨层契约脚本 + 集成（纯函数/浏览器） |

## 验证映射

- 夹具：[`tests/fixtures/plugins/format/PLG-09/README.md`](../../../../tests/fixtures/plugins/format/PLG-09/README.md)（`mut/*.js` 七类变异、`fallback.js`、`fail.rs`、`fail.sh`、`fail.css`、`recover.rs`、`bad.json`）。
- 单元测试：`tests/unit_plugins.rs::format::plg_09_content_gate_fallbacks`（`tests/unit/plugins/format/plg_09_content_gate_fallbacks.rs`）：夹具态一致性校验（`mut/*.js` 七类变异、`fallback.js`、`fail.rs`、`fail.sh` 原文），确保浏览器场景与假格式化器驱动的变异不会退化为空操作。内容门/保守排版/选项矩阵与候选降级/失败弹窗行为由集成覆盖，跨层家族名单与弹窗 hook 由跨层契约脚本固定。
- 集成测试：`tests/integration/plugins/format.mjs` 的 `PLG-09`：用 esbuild 加载真实 `web/src/format` 纯函数断言门禁/保守排版/选项矩阵；真实浏览器 + 假格式化器验证系统被拒后的候选降级、全部改写走保守、失败弹窗按钮可用性、焦点、重试恢复与 Worker 解析失败。
- 跨层契约：[`tests/check-source-contracts.mjs`](../../../../tests/check-source-contracts.mjs) 的 PLG-09 组固定 `contentFamily`、`conservativeFormat`、`prettierOptionCandidates` 对同一份 15 个格式家族名单（clike/java/json/json5/jsonc/generic/css/html/xml/yaml/properties/ini/markdown/graphql/shell）的映射，`content.ts`/`conservative.ts`/`prettier-options.ts` 的纯函数导出与基础 Prettier 选项常量（printWidth 100、tabWidth 2、LF、`embeddedLanguageFormatting: 'off'`、`quoteProps: 'preserve'`、properties/ini 的 1_000_000 宽、svelte 的 `auto` 兜底、xml 的 strict 候选），以及 `source.ts` 失败弹窗 id/标题/描述与 `data-format-failure="keep"`/`"conservative"` 动作 hook。
- 实现入口：[`web/src/format/content.ts`](../../../../web/src/format/content.ts)、[`web/src/format/conservative.ts`](../../../../web/src/format/conservative.ts)、[`web/src/format/prettier-options.ts`](../../../../web/src/format/prettier-options.ts)、[`web/src/format/worker-core.ts`](../../../../web/src/format/worker-core.ts)、[`web/src/format/worker-java.ts`](../../../../web/src/format/worker-java.ts)、[`web/src/islands/source.ts`](../../../../web/src/islands/source.ts)（`FormatController.requestFormat`/`showFailure`）。

## 实现入口

- `content.ts`：`contentFamily`、`rawSpans`、`canonicalContent`、`preservesContent`、`detectJsStyle`。
- `conservative.ts`：`conservativeFormat` 与各家族 reflow；无法安全重排返回原文。
- `prettier-options.ts`：`prettierOptionCandidates`、`singleQuotePreferred`。
- `worker-core.ts` / `worker-java.ts`：候选循环、`preservesContent`、`conservativeFormat`、解析失败抛错。
- `source.ts`：`requestFormat` 候选循环、`showFailure` 条件按钮与焦点、成功缓存。

## 已知边界

- 内容门是「只允许空白变化」的严格规则：Prettier 的语义保持但有风格变化的行为（补分号、改引号、加尾逗号、折注释、`json` 重排键外空白以外内容、把 `APP_PORT: 8000` 改成 `=`）都可能被拒；最终用户看到的是 Prettier 输出或保守排版/原文，而不是被改写后的内容。集成场景中 `app.env` 与 7 类 `.js` 变异用于钉住这一行为。
- 保守排版不保证视觉美观：它只做空白重排（例如 2 空格缩进、保留原分号/引号/注释），且对 shell 家族直接返回原文。因此失败弹窗是否出现「简单格式化」取决于保守结果是否与原文不同；shell 失败时恒为不可用。
- 当候选链中既有「改写内容被拒」又有「失败」时，只要存在 `contentRejected` 就会用保守结果作为成功结果，失败弹窗不会出现（`firstFailure` 被保守结果路径覆盖）。这是当前 `FormatController.requestFormat` 的分支顺序；如需区分需产品明确。
- Worker 解析失败（坏 JSON 等）时 Prettier 完全没产出候选，不进入保守兜底分支；直接显示失败弹窗。若同时有系统候选产出了被拒内容，则会走保守结果而不是失败弹窗（见上一条）。
- 内容保持门按扩展名/parser 推断词法家族，不理解的扩展名落入 `generic`（`//`、`/* */`、引号、模板字符串为 raw），因此非常规模板块（如某些 DSL）可能把更多内容当 raw 或普通 token；当前支持矩阵见 `contentFamily`。
- 失败弹窗文案仅显示 `failure.message`，不显示 `hint`、设置命令或工具名；`kind` 只用于分类/前端动作，不直接展示给用户。原始 stderr 永远不出现在弹窗中（服务端已在分类时丢弃）。
- 自动化通过 esbuild 在 Node 中直接加载 TypeScript 纯函数，要求 `web/node_modules` 存在（与构建/Worker 场景相同）；Rust 单元层只保留夹具一致性校验，内容门/保守排版/选项矩阵由这条真实函数矩阵覆盖，跨层家族名单、纯函数导出与弹窗 hook 由 `tests/check-source-contracts.mjs` PLG-09 组固定；`readCStyleRaw`/`reflow*`/`canConservative`/`contentRejected` 等内部函数、变量与分支片段不再逐字断言。
