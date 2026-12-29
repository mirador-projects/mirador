# 根内首页回根目录 + 顶栏「返回目录页」按钮：实现后截图（2026-12-28）

真实 Chrome 159 访问本地已重启的新构建实例：多根 `multi`（`http://127.0.0.1:8001/`，根 `项目/文档/测试`）
与单根 `demo`（`http://127.0.0.1:8000/`，根 `repo`）。**无 DOM 注入**，页面与按钮均为生产代码输出；
两实例资产版本均为 `v=4cad7855b475d64e`（安装二进制与 `target/release/mirador` 同 SHA-256）。

## 截图与观测

| 图 | 状态 | 实测 |
|---|---|---|
| [`01-multi-root-root-page-1440.png`](01-multi-root-root-page-1440.png) | 多根根首页 `/项目/`，1440×900 | 顶栏 children 前 4 项为 `roots-back` / `brand` / `nav-toggle` / `topbar-actions`；`#roots-back` 为 `href="/"`、`aria-label`/`data-tip="返回目录页"`、图标 `arrow_back`；`brand` 与根面包屑均 `href="/项目/"`；`data-root-home="/项目/"`。点 `brand` 后仍停留在 `/项目/`（`data-page="dir"`，SPA）。 |
| [`02-multi-root-nested-doc-1440.png`](02-multi-root-nested-doc-1440.png) | 多根嵌套文档 `/项目/docs/architecture.md`，1440×900 | 标题 `architecture.md` 居中；`#roots-back` 仍在最左；根面包屑与 `brand` 均回 `/项目/`。 |
| [`03-roots-back-hover-tooltip-1440.png`](03-roots-back-hover-tooltip-1440.png) | 悬停最左 `#roots-back` | 伪元素 tooltip `content="返回目录页"`、`opacity:1`、`left:0`、`right:-31px`（向左不越出按钮左缘，向右展开），不被视口裁切；原型 03 中旧的右对齐已由实现修正。 |
| [`04-single-root-no-button-1440.png`](04-single-root-no-button-1440.png) | 单根 `demo` `/`，1440×900 | 顶栏 children 为 `brand` / `nav-toggle` / `topbar-actions`，无 `#roots-back`；`brand`、面包屑均为 `/`。 |
| [`05-multi-root-error-page-1440.png`](05-multi-root-error-page-1440.png) | 根内错误页 `/项目/missing-page.md`，1440×900 | 顶栏保留 `#roots-back` 与 `brand`（`href="/项目/"`）；「返回上一页」fallback 与「返回首页」均 `href="/项目/"`；`data-root-home="/项目/"`。 |
| [`06-roots-back-selection-page-1440.png`](06-roots-back-selection-page-1440.png) | 嵌套页点 `#roots-back` 后 | URL `/`、`data-page="roots"`、标题 `选择目录 · mirador`、无 `.topbar`（document bypass 整页进入）。 |
| [`07-multi-root-mobile-390-nested-doc.png`](07-multi-root-mobile-390-nested-doc.png) | 多根嵌套文档，390×844 | 顶栏 10–380；`roots-back` 18–58、`brand` 62–102、`nav` 106–146、`title` 150–282、`actions` 286–370；标题完整显示，无重叠、无横向溢出。 |
| [`08-multi-root-mobile-320-nested-doc.png`](08-multi-root-mobile-320-nested-doc.png) | 多根嵌套文档，320×700 | 顶栏 10–310；`title` 150–212（收缩为 62px 并显示 `archite…` 省略号）、`actions` 216–300 留在顶栏内；`getComputedStyle(.topbar).flexWrap="nowrap"`，无重叠、无横向溢出。 |

## 实现过程中发现并修复的问题

1. **图标名**：初版顶栏按钮误用 `icon("arrow_back")`（图标表 key 为 `arrow-left`，输出空 span）；单元/集成断言捕获后改为 `icon("arrow-left")`，渲染 `data-icon="arrow_back"`。
2. **320px 顶栏换行溢出**：初版移动端只把标题改为弹性列，`≤900px` 的 `flex-wrap: wrap` 仍生效；320px 下标题占满第一行，`topbar-actions` 被挤到第二行并溢出固定 56px 顶栏、压在面包屑上（修复前 08 截图可见调色板/信息图标落到面包屑行）。修复：`.topbar:has(.roots-back) { flex-wrap: nowrap; }`，标题弹性收缩并省略。390px 布局保持标题完整显示。UI-01 集成新增 390 与 320 两条断言固定该行为。

## 复现

```bash
# 多根（配置目录 .logs/mirador-demo-config，不入 Git）
MIRADOR_CONFIG_DIR="$PWD/.logs/mirador-demo-config" mirador run multi
# 单根
MIRADOR_CONFIG_DIR="$PWD/.logs/mirador-demo-config" mirador run demo
# 实现后截图（脚本临时放在 /tmp，不写仓库）
node /tmp/roots-entry-impl.mjs
```

原型见 [`../prototype/README.md`](../prototype/README.md)，文案清单见 [`../copy-checklist.md`](../copy-checklist.md)。
