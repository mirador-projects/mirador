# UI-13 多根选择页：实现后浏览器截图（2026-12-28）

真实 release 二进制 + Chrome 159（CDP，`tests/support/harness.mjs` 的 `launchBrowser`），
临时多根目录与随机端口启动 `--root 名称:路径`；浅色默认潮蓝、`dusk` 深色、`moss` 苔绿按需
通过 `localStorage` 主题首帧恢复。截图在最终 `web/dist`（2026-12-28 20:26:22）与
release 二进制（2026-12-28 20:27:41）上重拍，仅作视觉证据；行为断言由
`node tests/run-feature.mjs UI-13 --jobs 1`（61 条浏览器断言）与
`cargo test --locked --test unit_ui`（含 `ui_13_roots_page`）覆盖。

| 图 | 状态 | 说明 |
|---|---|---|
| `01-select-2-roots-light-1440.png` | 2 个根，浅色潮蓝，1440×900 | 无可见标题、顶栏、导航与页脚；2 列 16:9 卡片（内容最大 1200px 居中）；左上根名、右下「进入目录」胶囊；纯色 tonal 底 + 倾斜实心 `folder`；右上 44px 外观按钮。 |
| `02-select-4-roots-light-1440.png` | 4 个根，浅色，1440×900 | 2×2、16:9；根名与「进入目录」位置；不同根名派生不同色相/倾斜/出血/文件夹缩放。 |
| `03-select-6-roots-light-1440.png` | 6 个根，浅色，1440×900 | 3 列 4:3；含 `default` 与 `2026 年度归档与发布记录与项目资料汇总最终版`（24 字符中文，两行截断省略号）及 `docs-2026-annual-archive`（24 字符英文，两行完整）；无可见标题。 |
| `04-select-4-roots-dark-1440.png` | 4 个根，深色暮紫（`dusk`），1440×900 | 深色主题下 tonal 底、实心文件夹、文字与「进入目录」胶囊对比；浅/深 token 随主题切换，无渐变。 |
| `05-select-3-roots-moss-1440.png` | 3 个根，浅色苔绿（`moss`），1440×900 | 色板切换后卡片颜色随当前 token 变化；3 列 4:3，网格仍居中。 |
| `06a-select-hover-tooltip-1440.png` | 6 个根，悬停长名卡片，1440×900 | 真实鼠标悬停第 6 张岛：卡片上移 3px、阴影升到 elevation-3、文件夹再倾斜、箭头右移；body 级 portal tooltip 显示完整 24 字符中文名（反色 Material、上方居中、与抬起后的岛间距 8px）。真实实现为单 portal，一次只显示一个 tooltip（原型 06 为静态合成图）。 |
| `06b-select-focus-tooltip-1440.png` | 3 个根，苔绿，键盘聚焦短名卡片，1440×900 | 键盘聚焦「文档」：3px 焦点环、偏移 3px（未被卡片裁切）；短名也显示 tooltip；链接可访问名称仍为根名。 |
| `07-select-appearance-open-1440.png` | 2 个根，外观浮层打开，1440×900 | 复用 `appearance` 岛：固定右上 44px 按钮；浮层右对齐、六色板 + 三种明暗；位于卡片之上不被裁切。 |
| `08-select-4-roots-wide-1920x1080.png` | 4 个根，宽屏 1920×1080 | 内容最大宽度 1200px 居中（两侧各 360px）；4 个根仍 2×2，不无限拉宽。 |
| `09-select-6-roots-tablet-1024x768.png` | 6 个根，平板横屏 1024×768 | 3 列、名称 20px；24 字符中文两行截断，英文两行完整；24px 侧留白。 |
| `10-select-4-roots-tablet-768x1024.png` | 4 个根，平板竖屏 768×1024 | 2×2、16:9；两侧 24px 留白，内容纵向居中。 |
| `11-select-3-roots-landscape-844x390.png` | 3 个根，手机横屏 844×390 | 仍为 3 列；≤520px 高度减少上下留白（顶 68px / 底 28px），整行岛居中，无横向溢出。 |
| `12-select-3-roots-mobile-390x844.png` | 3 个根，手机竖屏 390×844 | 单列、卡片 16:9 基线高度；24 字符中文完整换成两行、不截断；无 tooltip；无卡内滚动条。 |
| `13-select-2-roots-small-320x568.png` | 2 个根，小屏手机 320×568 | 单列、两侧 12px 留白；名称 20px、「进入目录」12px；外观按钮保持 44px 触控尺寸。 |
| `14-select-2-roots-dark-mobile-390x844.png` | 2 个根，手机竖屏深色暮紫，390×844 | 深色下「进入目录」胶囊取深色 surface；名称完整换行；固定外观按钮随页面滚动保持可见。 |
| `15-select-mobile-page-scroll-390x844.png` | 4 个根，手机竖屏，已滚动到底部 | 4 张岛超出 844px 视口时整页纵向滚动（`html` 为滚动容器，`body` 可见），无卡片内部滚动条；截图为滚到底部状态，最上方卡片被视口裁切、名称始终完整；外观按钮 fixed 仍固定在右上。 |

相关规范：[`docs/features/ui/shell/UI-13.md`](../../../../../../features/ui/shell/UI-13.md)。
