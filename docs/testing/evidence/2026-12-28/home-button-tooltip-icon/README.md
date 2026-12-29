# 顶栏主页按钮 hover 提示 + `house` 图标 · 证据索引（2026-12-28）

- 范围：顶栏主页按钮（`a.icon-btn.brand`）新增 `data-tip="返回首页"`（悬停/键盘聚焦显示左对齐 tooltip）；
  图标由 `home` 换为 `house`；错误页/空态「返回首页」文字按钮保持 `home`；UI 图标子集重建为 63 个图标（55,568 字节）。
- 文案清单：[`copy-checklist.md`](copy-checklist.md)（新增提示文案「返回首页」；与 `aria-label` 一致）。
- 开发前原型：[`prototype/README.md`](prototype/README.md)（真实页面 DOM 注入候选图标与 `data-tip`，用户选定 A `house`）。
- 实现后截图与实测：[`implementation/README.md`](implementation/README.md)（真实 Chrome 159、新构建实例，无注入）。
- 报告：[`docs/testing/reports/2026-12-28-home-button-tooltip-icon.md`](../../../reports/2026-12-28-home-button-tooltip-icon.md)。
