# PLG-09 内容保持门、保守兜底与失败恢复

- 规范：[`docs/features/plugins/format/PLG-09.md`](../../../../../docs/features/plugins/format/PLG-09.md)
- 运行：`cargo test --test unit_plugins plg_09`、`node tests/run-feature.mjs PLG-09`

## 夹具内容

`root/mut/` 的 7 个 `.js` 文件分别对应补分号、改引号、加尾逗号、加括号、折注释、改字面量、重排 token：其中 `comma.js` 的 JS 尾逗号现按排版差异允许通过，其余 6 类仍被内容门拒绝；
`fallback.js` 用于验证系统候选被门禁拒绝后继续 Prettier 候选；`fail.rs`/`fail.css`/`fail.sh`/`recover.rs`/`bad.json`
用于失败弹窗、简单格式化可用性、重试恢复与 Worker 解析失败。假格式化器与 manifest 在临时目录生成。

集成另把仓库真实 `web/build.mjs` 写入临时 root，作为混用尾逗号风格的回归样例：`detectJsStyle` 应把它识别为
`es5`（`}`/`]` 前有尾逗号、`)` 前没有），首选候选即 `es5`，最终走 Prettier 输出（单行 import、展开的 plugins 数组、保留 es5 尾逗号），无失败弹窗。

## 覆盖分支

- `preservesContent`：仅空白变化与 JS/TS 闭合符前尾逗号通过；补分号/改引号/非尾逗号/加括号/折注释/字面量变化/重排仍拒绝（跨 JS/JSON/CSS/YAML/Markdown/HTML/Java/Properties）。
- 尾逗号共享分析（`trailingCommaStyle`/`isTrailingCommaAt`/`trailingCommaCandidates`）：数组/对象→`es5`、调用/参数→`all`、无→`none`、混合 `web/build.mjs`→`es5`；字符串/注释/正则/模板中的逗号不算；候选顺序 `none→[none,es5,all]`、`es5→[es5,all,none]`、`all→[all,es5,none]`。
- 等价规则表（`EQUIVALENCE_RULES`/`equivalenceRuleIds`/`isFormattingEquivalent`）：仅 `clike` 含 `js-trailing-comma`，其余家族为空；规则只放行尾逗号，JSON 尾逗号拒绝；`canonicalContent` 仅经规则表忽略 JS 尾逗号。
- `conservativeFormat` 幂等、仍过内容保持门、无法安全重排时回原文；JS 风格选项候选为 5 组（base → 翻转 semi → 翻转引号 → 尾逗号候选第 2/3 个），覆盖 `none`/`es5`/`all`，最贴近原文的优先。
- 浏览器：系统候选改写内容被拒绝→继续下一候选；全部失败保留原文；失败弹窗“简单格式化”仅在保守结果不同于原文时显示；重试恢复；成功不弹 toast；`web/build.mjs` 回归走 Prettier 而非保守排版。
