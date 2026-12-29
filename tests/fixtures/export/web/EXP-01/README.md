# EXP-01 · 导出入口、按钮、菜单与权限

规范：[`docs/features/export/web/EXP-01.md`](../../../../../docs/features/export/web/EXP-01.md)。

## 覆盖分支

- Markdown 页的图片/PDF/HTML 动作顺序、`export-html` 数据属性（上限、始终 `data-export-follow-links="1"`、离线 URL；无 `data-export-offline-open` / `data-export-offline-disabled`）；导出岛不读取 follow-links/open 属性，离线项始终可用。
- 导出菜单 `#export-menu` / `#export-single` / `#export-offline`：打开聚焦首项、上下键、Esc 回焦、外点、resize/scroll 关闭、离线项始终可用（无禁用文案）、busy 时不可重复打开、`role=menu/menuitem`、`aria-expanded/controls/haspopup`。
- 更多面板内 PNG 保持打开、PDF 关闭面板并调用 `window.print()`、下载链接延迟 650ms 关闭、普通动作关闭面板；从更多面板点导出 HTML 时导出子菜单与更多面板保持父子层：子菜单打开时父面板保留、Esc 逐层关闭并回焦、外点两层一起关、选择导出后两层一起关闭并完成下载。
- 导出与 Markdown 渲染固定内置（无插件开关）：文档页始终挂 `export` 岛并渲染导出按钮；`?__mirador=export` 仅在非 Markdown 时 404。
- 目录/HTML/源码/文本页无导出动作。

## 运行

```bash
cargo test --test unit_export exp_01
node tests/run-feature.mjs EXP-01
```

夹具根 `root/` 可直接作为 `--root` 启动；菜单、更多面板与权限组合由集成场景在真实浏览器/临时服务中验证。
