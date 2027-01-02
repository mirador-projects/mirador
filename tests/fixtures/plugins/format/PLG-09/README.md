# PLG-09 格式化器选择、回退与失败恢复

- 规范：[`docs/features/plugins/format/PLG-09.md`](../../../../../docs/features/plugins/format/PLG-09.md)
- 运行：`cargo test --test unit_plugins plg_09`、`node tests/run-feature.mjs PLG-09`

## 夹具内容

`root/mut/` 的 7 个 `.js` 文件分别对应补分号、改引号、加尾逗号、加括号、折注释、改字面量、重排 token；浏览器场景用 manifest 假格式化器逐类写出这些改写，验证**内容保持门已删除**：7 类输出全部直接采用并显示格式化视图，无失败弹窗/内容失败文案。`fallback.js` 用于验证外部系统候选失败后继续内置 Prettier 候选；`bad.json` 用于验证 Prettier 解析失败弹窗；`format/` 下的 `notes.md`、`app.env`、`styles.css`、`quotes.js`、`semi.js` 是真实 Prettier 标准整理样例：Markdown 标记整理、properties 冒号→等号、CSS 末条补分号、JS 改引号/补分号都直接展示。`fail.css`/`fail.sh`/`recover.rs` 用于失败弹窗（只「确定」、焦点 keep）、重试恢复与外部失败保留原文；`fail.rs` 是外部-only Rust 失败样例（夹具一致性校验）。假格式化器与 manifest 在临时目录生成。

集成另把仓库真实 `web/build.mjs` 写入临时 root，作为混用尾逗号风格的回归样例：`detectJsStyle` 应把它识别为
`es5`（`}`/`]` 前有尾逗号、`)` 前没有），唯一选项候选即 `es5`，最终走 Prettier 输出（单行 import、展开的 plugins 数组、保留 es5 尾逗号），无失败弹窗。

## 覆盖分支

- 语言家族契约：`FORMAT_FAMILIES` 22 家族与 `web/src/contracts/format-families.json` 一致、无 `generic`、无 `indentationSensitive`；已删除的 `preservesContent`/`canonicalContent`/`EQUIVALENCE_RULES`/`trailingCommaCandidates`/`isTrailingCommaAt` 不再导出；`isFormatFamily` 拒绝 `generic`/`babel`/`py`/`rs` 等；未知家族在 `prettierOptionCandidates` 抛错；`web/src/format.ts` 不含 `FORMAT_CONTENT_FAILURE`/旧内容失败文案/`content` 错误。
- 来源风格与尾逗号分析：`detectJsStyle` 推断分号/单双引号/尾逗号/箭头括号/jsx 引号；`trailingCommaStyle` 依次得 `es5`/`all`/`none`/`all`/`none`；字符串/注释/正则/模板内逗号不算；混合 `web/build.mjs` 推断为 `es5` 且唯一候选保留 `es5`。
- Prettier 选项策略矩阵（22 家族）：每家族 1 组候选（svelte html 为 2 组：`off`→`auto`）；首候选基础选项一致（printWidth 100、tabWidth 2、LF、`embeddedLanguageFormatting: off`）；clike 原文风格 + `quoteProps: preserve`；CSS/Markdown/YAML 按 `singleQuotePreferred` 设引号；xml 只有 `ignore`；properties/ini `printWidth=1e6`；未知家族抛错。
- 浏览器（manifest 改写直接采用）：7 个 `mut/*.js` 由外部 manifest 输出改写内容，全部显示格式化视图且内容等于 manifest 输出、无失败弹窗/旧内容失败文案、仅一次外部请求、缓存稳定、切回原文保持原字节。
- 浏览器（真实标准整理直接采用）：`format/notes.md`（`**bold**`/`_emphasis_`/`- item`/反引号围栏/表格补齐）、`format/app.env`（`APP_PORT = 8000`）、`format/styles.css`（`background: blue;`）、`format/quotes.js`（双引号）、`format/semi.js`（补分号）均无失败弹窗、不请求 `/_format`、走 core Worker。
- 浏览器（外部失败回退内置）：假 `biome` 退出 2，`fallback.js` 继续 `prettier-babel` 并显示其输出，无失败弹窗/toast，仅一次系统请求；`bad.json` 外部与内置都失败时显示首个解析失败文案。
- 浏览器（失败与恢复）：`recover.rs` 一次性失败后关闭弹窗可重试成功（请求数 2）；`fail.css`/`fail.sh` 在关闭 Prettier 后只剩失败 manifest，弹窗只提供「确定」并聚焦 keep、无 conservative、无内容失败文案、保留原文、隐藏 stderr/工具名；`bad.json` 解析失败弹窗文案「当前格式化器无法解析这个文件。」并保留原文。
- 浏览器（`web/build.mjs` 回归）：识别为 `es5`，Prettier 输出单行 import、展开的 plugins 数组、保留 es5 尾逗号，无失败弹窗/内容失败文案、不请求 `/_format`。
- 取消/重试保留：取消行为在 PLG-06（系统工具/Worker）与 PLG-08（挂起 Worker）覆盖；失败不缓存、重试发起新请求在本页覆盖。
