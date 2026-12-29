# 根内首页回根目录 + 顶栏「返回目录页」按钮 · 证据索引（2026-12-28）

- 范围：多根根内首页语义回当前根（`/<根名>/`）；`/` 只作选择页入口，由顶栏最左「返回目录页」按钮进入；
  移除重复的 `homeHref`/`data-home-href`；空态恢复单根规则；移动端顶栏不换行、标题省略。
- 文案清单：[`copy-checklist.md`](copy-checklist.md)（唯一新增文案「返回目录页」）。
- 开发前原型：[`prototype/README.md`](prototype/README.md)（真实页面 DOM 注入模拟，非实现截图）。
- 实现后截图与观测：[`implementation/README.md`](implementation/README.md)（真实 Chrome 159、新构建实例，无注入）。
- 报告：[`docs/testing/reports/2026-12-28-root-home-and-roots-entry.md`](../../../reports/2026-12-28-root-home-and-roots-entry.md)。
