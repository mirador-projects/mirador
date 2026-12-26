# PLG-09 内容保持门、保守兜底与失败恢复

- 规范：[`docs/features/plugins/format/PLG-09.md`](../../../../../docs/features/plugins/format/PLG-09.md)
- 运行：`cargo test --test unit_plugins plg_09`、`node tests/run-feature.mjs PLG-09`

## 夹具内容

`root/mut/` 的 7 个 `.js` 文件分别对应补分号、改引号、加尾逗号、加括号、折注释、改字面量、重排 token；
`fallback.js` 用于验证系统候选被门禁拒绝后继续 Prettier 候选；`fail.rs`/`fail.css`/`fail.sh`/`recover.rs`/`bad.json`
用于失败弹窗、简单格式化可用性、重试恢复与 Worker 解析失败。假格式化器与 manifest 在临时目录生成。

## 覆盖分支

- `preservesContent`：仅空白变化通过；补分号/改引号/改尾逗号/加括号/折注释/字面量变化/重排拒绝（跨 JS/JSON/CSS/YAML/Markdown/HTML/Java/Properties）。
- `conservativeFormat` 幂等、仍过内容保持门、无法安全重排时回原文；JS 风格选项候选（semi/单引号/尾逗号/箭头括号）。
- 浏览器：系统候选改写内容被拒绝→继续下一候选；全部失败保留原文；失败弹窗“简单格式化”仅在保守结果不同于原文时显示；重试恢复；成功不弹 toast。
