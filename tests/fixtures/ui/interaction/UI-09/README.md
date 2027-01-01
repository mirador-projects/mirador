# UI-09 · 可访问性、键盘、减少动态效果与打印

规范：[`docs/features/ui/interaction/UI-09.md`](../../../../../docs/features/ui/interaction/UI-09.md)。

## 覆盖分支

- 键盘与焦点：Tab 顺序（品牌/导航/外观/实例/面包屑/搜索/复制）、`:focus-visible` 2px 实线轮廓、Enter 打开导航并聚焦关闭按钮、Space 打开外观浮层；图标按钮 `aria-label`、`aria-current`、`aria-expanded`、live region（主题状态、复制状态、查找计数、loading、toast、媒体计数/缩放）。
- 导出确认弹窗：Tab 陷阱（帮助信息 → 复制反馈信息 → 取消 → 跳过并导出，循环回帮助信息）、帮助 tip 打开与 Esc 先关 tip 再关弹窗、关闭后焦点回到导出按钮；弹窗正文为已批准「跳过并导出」文案。
- `prefers-reduced-motion`（`Emulation.setEmulatedMedia` features）：全局动画/过渡为 none、ripple 不插入、loading 保留静态帧、媒体即时关闭、TOC 岛无淡入。
- 打印（`Emulation.setEmulatedMedia` print + `Page.printToPDF`）：先真实打开 find 面板并等 idle `code` 岛生成 `.code-bar` 再切 print；浏览器断言顶栏/面包屑/导航/TOC/岛头/已打开 find 面板/`.code-bar`/滚动条/回顶/媒体隐藏、`.content-card` 无阴影、强制浅色白底、宽表 fixed 布局与长 URL 折行不裁切；PDF `%PDF-`；非文档页（目录）打印隐藏外壳。打印规则与单文件导出共用 `tables.css`。
- 媒体预览（`pic.png`，toolbar 旧 key `open-in-full` 映射 `open_in_full`）、TOC 岛与导出确认用到的 `export-confirm.md`（含不存在链接）；`jdbc-table.md` 末尾 SQL 代码块用于 `.code-bar` 打印隐藏；复制反馈断言 `data-tip` 翻转与约 3s 恢复。

## 运行

```bash
node tests/run-feature.mjs UI-09
cargo test --test unit_ui ui_09
```
