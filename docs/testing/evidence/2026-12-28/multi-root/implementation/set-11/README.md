# SET-11 设置页根列表编辑器与多根运行状态：实现后浏览器截图（2026-12-28）

真实 release 二进制 + Chrome（CDP），夹具 `tests/fixtures/settings/page/SET-11/root`。
桌面 1440×900，移动端 390×844；单根/多根 server 均由 `withServer` 等价参数启动
（多根 `--root 默认:<root> --root 文档:<root>/second`）。截图仅作视觉证据，行为断言由
`node tests/run-feature.mjs SET-11 --jobs 1` 覆盖。

| 图 | 状态 | 说明 |
|---|---|---|
| `01-settings-single-root-editor-1440.png` | 单根编辑器 | 一行根列表；列头/占位符「名称」「目录路径」；删除禁用；「添加根目录」带 `add` 图标；子元素为 `root_name_0`/`root_path_0`。 |
| `02-settings-roots-duplicate-error-1440.png` | 重名错误 | 第二行名称重复（trim 后）；错误显示在对应行下方，名称输入标红并聚焦；组摘要显示「已修改 1 项」。 |
| `03-settings-roots-confirm-1440.png` | 确认弹窗根列表 | 「服务」分组下 `根目录` 一项，值按顺序 `名称：路径`（多项 `；` 连接）；标题/说明/按钮沿用现有样式。 |
| `04-settings-multi-root-running-1440.png` | 多根运行状态 | 「根目录」标签只在首行；每行根名 chip + 路径 + 复制按钮（`title="复制根目录路径"`，aria-label 按根名）；路径省略且 `title` 完整。 |
| `05-settings-multi-root-editor-1440.png` | 多根编辑器 | 按 `[roots]` 顺序两行；删除均可用；路径与列头对齐。 |
| `06-settings-multi-root-pending-1440.png` | 仅改名待重启 | 左：运行状态保留运行中的 `默认`/`文档`；右：「已保存待重启」按保存顺序显示 `默认`/`资料`；服务折叠组保持收起。 |
| `07-settings-root-editor-mobile-390.png` | 移动端编辑器 | 名称 + 删除一行、路径整行；「添加根目录」保留 `add` 图标与文字；无横向溢出。 |

相关规范：[`docs/features/settings/page/SET-11.md`](../../../../../../features/settings/page/SET-11.md)。
