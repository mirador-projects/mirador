# 顶栏主页按钮 hover 提示 + `house` 图标：实现后截图（2026-12-28）

真实 Chrome 159 访问本地已重启的新构建实例：多根 `multi`（`http://127.0.0.1:8001/项目/`）与单根 `demo`
（`http://127.0.0.1:8000/`）。**无 DOM 注入**，图标与 tooltip 均为生产代码输出；资产版本 `v=d241c46feb82c2d0`
（安装二进制与 `target/release/mirador` 同 SHA-256 `60e6c36180b21cf3262ec682ce1b6731f93b730ca709d781ed3c22022a63511f`）。

## 截图与实测

| 图 | 状态 | 实测 |
|---|---|---|
| [`01-multi-root-root-page-1440.png`](01-multi-root-root-page-1440.png) | 多根根首页 `/项目/`，1440×900 | 主页按钮 `data-icon="house"`、`aria-label`/`data-tip="返回首页"`、`href="/项目/"`；图标 `font-family` 命中 `Material Symbols Rounded UI`（不会回退加载 5.4 MB 全量字体）；含 `#roots-back` 在主页之前。 |
| [`02-home-hover-tooltip-1440.png`](02-home-hover-tooltip-1440.png) | 悬停多根主页按钮（裁切 2×） | 悬停前 tooltip `opacity:0`；悬停后 `content="返回首页"`、`opacity:1`、`left:0px`、`right:-20px`（从按钮左缘向右展开，气泡在视口内）；图标颜色由 `rgb(65,72,77)` 变为 `rgb(24,28,32)`（既有 hover 态）；移出后 `opacity:0`。 |
| [`03-single-root-topbar-1440.png`](03-single-root-topbar-1440.png) | 单根 `demo` `/`，1440×900 | 无 `#roots-back`；主页按钮为 `house` + `data-tip="返回首页"`，`href="/"`。 |
| [`04-single-root-home-hover-tooltip-1440.png`](04-single-root-home-hover-tooltip-1440.png) | 悬停单根主页按钮（裁切 2×） | 同左对齐「返回首页」气泡（按钮 `[24,64]`，`left:0`、`right:-20px`），不被视口左缘裁切。 |
| [`05-multi-root-mobile-390-home-hover.png`](05-multi-root-mobile-390-home-hover.png) | 多根 390 视口悬停主页按钮（裁切 2×） | 主页按钮 `[62,102]`，tooltip `left:0`、`right:-20px`、`opacity:1`，`scrollWidth` 无横向溢出。触屏设备不显示悬停提示（沿用 `@media (hover:hover)` 规则），键盘聚焦显示。 |
| [`06-multi-root-error-page-home-icon-1440.png`](06-multi-root-error-page-home-icon-1440.png) | 根内错误页 `/项目/missing-page.md` | 顶栏主页仍为 `house`；错误页内「返回上一页」为 `arrow_back`、「返回首页」文字按钮仍为 `home`（按确认只改顶栏主页按钮）。 |

## 复现

```bash
MIRADOR_CONFIG_DIR="$PWD/.logs/mirador-demo-config" mirador run demo
MIRADOR_CONFIG_DIR="$PWD/.logs/mirador-demo-config" mirador run multi
node /tmp/home-icon-impl.mjs   # 临时脚本，不写仓库
```

原型见 [`../prototype/README.md`](../prototype/README.md)，文案清单见 [`../copy-checklist.md`](../copy-checklist.md)。
