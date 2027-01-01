# UI-05 · TOC 三形态、scroll-spy 与细轨

本夹具包含：`doc.md`（h1–h6 与可滚动正文，点击 `section-b` 校验滚动 offset）、`long.md`（60 个标题，校验常驻岛独立滚动、活动项自动可见）、`long-heading.md`（超长中文标题，校验细轨 tip 不出视口）、`no-toc.md`（无标题降级 `.no-toc`）、`short-toc.md`（内容不足以滚动到目标 offset 的短页，校验 pendingSelect）、`special.md`（已有 id、缺失 id 生成 `toc-N`、占用 `toc-3`/`toc-3-2` 时跳冲突生成 `toc-3-3`、重复标题 `-1` 后缀）与 `code.js`（源码页不挂 TOC）。

## 覆盖分支

- 标题采集 h1–h6、已有 id、缺失生成、冲突 id 跳过、重复后缀、无标题降级 `.no-toc`。
- 常驻岛 ≥1280、细轨 1100–1279、内联 <1100；细轨刻度/tip/popover/Esc/外点/关闭回焦/触摸无悬停。
- scroll-spy 随 `.content-card`、scroll-spy 的 `visibilitychange` 布局重算、跨 900 断点重绑、页底真实活动项与滚动位置、pendingSelect、点击滚动与 sticky offset；**点击写入标题 `location.hash`**，首次深链与历史后退/前进按同一偏移定位，回顶清空 hash。
- 常驻岛回顶与全局回顶显隐、240ms 淡入、减动效、源码/目录/错误页不挂 TOC。

## 运行

```bash
cargo test --test unit_ui ui_05
node tests/run-feature.mjs UI-05
```

规范：[`docs/features/ui/shell/UI-05.md`](../../../../../docs/features/ui/shell/UI-05.md)。
