# UI-03 · 固定主岛、内部滚动、自定义滚动条与回顶

本夹具包含：`doc.md`（长文档、有标题）、`no-toc.md`（长无标题页，用于全局回顶）、`small.md`（短文档，滚动条滑块隐藏）、`code.js`（300 行源码，用于 minimap 与滚动条轨道）、`short.js`（短源码）。空目录页面由集成场景在夹具副本里临时创建；错误页与轻量源码（`--max-preview` 阈值）在运行时生成或切换模式。

## 覆盖分支

- html/body 固定与 `.content-card` 唯一滚动容器、`overscroll-behavior-x: auto` / `y: none`。
- 自定义滚动条显示、轨道位置、滑块比例、轨道点击/拖动/滚轮、淡出与 hover 显示。
- find 面板与 totop 避让滚动条/缩略图；有/无 TOC 的全局回顶与岛内回顶；1100–1279 回顶右移（实测被内联轨道避让覆盖）。
- 普通源码 minimap 管理、同一页面 1440→390→1440 resize 时窄屏 scrollbar 岛接管并恢复 minimap/300 行模型/156px reserve、轻量源码无 minimap 且操作仅 复制/下载；滚动条精确几何（10px 宽/右缩 10px/避让岛头/底部 8px）；错误/空态页与打印（含去阴影）边界。

## 运行

```bash
cargo test --test unit_ui ui_03
node tests/run-feature.mjs UI-03
```

规范：[`docs/features/ui/shell/UI-03.md`](../../../../../docs/features/ui/shell/UI-03.md)。
