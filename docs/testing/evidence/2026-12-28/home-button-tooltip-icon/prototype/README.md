# 顶栏主页按钮 hover 提示 + 图标更换：开发前原型（2026-12-28）

**这是开发前原型，不是实现后的截图。** 用户反馈：顶栏回到主页的按钮没有 hover 提示，当前 `home` 图标观感不佳，询问是否有更好的图标可替换。
本原型在真实多根实例（`http://127.0.0.1:8001/项目/`）上通过临时 DOM 注入候选图标与 `data-tip`（未修改生产代码）拍摄，供选择。
**用户已确认：候选 A `house` + `data-tip="返回首页"` + 只改顶栏主页按钮**；实现后的真实截图见 [`../implementation/README.md`](../implementation/README.md)。

## 现状

- 按钮：`<a class="icon-btn brand" href="/项目/" aria-label="返回首页" data-loading-scene="generic">` + `<span data-icon="home">`。
- **没有 `data-tip`**，因此悬停无 tooltip；同组「返回目录页」与其它顶栏按钮都有 `data-tip`。
- 图标为 Material Symbols Rounded `home`（wght 500、FILL 0、20px）。

## 候选（详见 [`01-icon-options.png`](01-icon-options.png) 与 [`00-all-candidates-sheet.png`](00-all-candidates-sheet.png)）

| 候选 | 图标 | 观感/取舍 | UI 子集字体 |
|---|---|---|---|
| 当前 | `home`（线框） | 简单小屋轮廓，门居中；用户认为偏丑 | 已有 |
| **A（推荐）** | `house`（线框） | 屋脊出檐 + 侧门，现代 Material 风格，和 `arrow_back`/`menu`/`palette` 的线框语言更一致；20px 下更饱满 | 需新增 1 个字形 |
| B | `cottage`（线框） | 带烟囱，更有辨识度/更活泼，但装饰性略强 | 需新增 1 个字形 |
| C | `home` 实心（FILL 1） | 最醒目、无需新字形；但顶栏其它图标都是线框，实心会显得更重 | 无需新字形 |

其它已看但未列入主候选：`house` 实心（可作 A 的实心版）、`villa`/`cabin`/`holiday_village`（偏建筑/度假屋，不像“首页”）、`dashboard`（偏应用面板）、`folder`（与目录行/面包屑的文件夹图标重复）、`other_houses`（多屋，更像“选择根”）。

## Hover 提示（文案「返回首页」）

- 复用既有顶栏 tooltip（反色气泡、`font: label-small`、悬停/键盘聚焦显示、触屏不显示），仅在主页按钮增加 `data-tip="返回首页"`；`aria-label` 已是「返回首页」，两者一致。
- 原型中把主页按钮 tooltip 设为**左对齐**（`left: 0; right: auto`），与最左的「返回目录页」一致：
  [`hover-house-tooltip-crop.png`](hover-house-tooltip-crop.png)（1440，推荐 A + tooltip「返回首页」）、
  [`hover-house-tooltip-1440.png`](hover-house-tooltip-1440.png)（整页）、
  [`hover-house-tooltip-mobile-390.png`](hover-house-tooltip-mobile-390.png)（390 视口，气泡在视口内、无横向溢出）。
- 图标候选顶栏裁切：[`topbar-home-1440.png`](topbar-home-1440.png)、[`topbar-house-1440.png`](topbar-house-1440.png)、[`topbar-cottage-1440.png`](topbar-cottage-1440.png)、[`topbar-home-filled-1440.png`](topbar-home-filled-1440.png)、[`topbar-house-filled-1440.png`](topbar-house-filled-1440.png)；移动端：[`mobile-390-house-844.png`](mobile-390-house-844.png)。

## 若确认 A，实现范围（待批准后执行）

- 图标：`src/server/page_icon.rs` 新增映射（如 `"house"` → `data-icon="house"`），顶栏 brand 改用该映射；错误页/空态「返回首页」文字按钮默认保持 `home`。
- 字体子集：`web/src/styles/m3.css` 选择器加入 `[data-icon="house"]`，运行 `tools/build-assets/subset-material-symbols.py` 重建 `assets/fonts/material-symbols-rounded-ui.woff2`（62→63 个图标，字节数按重建结果更新 UI-10）。
- 提示：`src/server/page.rs` 的 brand 增加 `data-tip="返回首页"`；`m3-components.css` 把左对齐规则从 `.roots-back` 扩展到 `.brand`（不再需要 `:has()` 之类新逻辑）。
- 测试：UI-01 单元/集成断言 brand 的 `data-icon="house"`、`data-tip="返回首页"`、悬停 tooltip 文案与左对齐；检查其它断言是否写死 `data-icon="home"`（如 BRW-09/SEC-10/UI-13 的顶栏断言），同步调整；跑 `UI-01`、`BRW-09`、`SEC-10`、`UI-13`、`UI-10` 与全量。
- 规范/文档：UI-01（顶栏顺序/图标/提示/分支矩阵）、UI-10（图标子集数量与字节；新增 `house` 映射）、夹具 README、CHANGELOG、报告与实现后截图。
- 文案清单见 [`../copy-checklist.md`](../copy-checklist.md)。
