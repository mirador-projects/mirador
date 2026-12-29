# 导航岛目录默认收起：实现后截图（2026-12-28）

真实 release 4.2.0（含 `web/src/islands/nav.tsx` 本次改动）+ Chrome 159 headless（CDP）。
截图直接打开真实导航浮层（**无 DOM 注入**），使用 `tests/fixtures/browse/nav/BRW-08/root` 临时单根
实例（随机端口、`unitName: demo`），全部为真实点击与真实客户端路由。

| 图 | 状态 | 实测 |
|---|---|---|
| [`01-default-collapsed-1440.png`](01-default-collapsed-1440.png) | 深层文件 `/l1/other.md`，首次打开导航 | 所有目录收起（`open: []`），不显示 `.nav-file.is-active`；只显示顶层目录与文件。 |
| [`02-after-expanding-current-dir-1440.png`](02-after-expanding-current-dir-1440.png) | 点击 `l1` 后 | `l1` 展开（`open: ["l1"]`），`l2` 与当前文件 `other.md` 出现，`other.md` 带 `is-active`/`aria-current="page"`。 |
| [`03-mobile-default-collapsed-390.png`](03-mobile-default-collapsed-390.png) | 移动端 390×844，首次打开导航 | 292px 抽屉中同样全部收起（`open: []`、无 active 文件）。 |
| [`04-spa-swap-keeps-expanded-1440.png`](04-spa-swap-keeps-expanded-1440.png) | `/root.md` 手动展开 `other1`、`other2` 后，经 `window.__miradorShell.navigate('/l1/other.md')` 客户端换页再打开导航 | 换页未刷新页面：`open: ["other1","other2"]` 保持（导航岛在换页中重挂载，展开集在模块级会话状态中保留）。 |
| [`05-after-refresh-collapsed-1440.png`](05-after-refresh-collapsed-1440.png) | 在 `/l1/other.md` 整页刷新后打开导航 | `open: []`：刷新后全部收起，不恢复任何旧展开状态。 |

验证命令与结果：`node tests/run-feature.mjs BRW-08 --jobs 1` → **PASS=63 FAIL=0**；
`node tests/run-feature.mjs BRW-09 --jobs 1` → **PASS=162 FAIL=0**；
`node tests/run-feature.mjs UI-06 UI-09 --jobs 2` → 53 + 46 全过。实现后截图拍摄时临时服务使用与
`target/release/mirador` 相同的最终构建；本机 `/Users/hpy/.local/bin/mirador` 已同步替换并重启 `demo`。

规范：[`BRW-08.md`](../../../../../features/browse/nav/BRW-08.md)、[`BRW-09.md`](../../../../../features/browse/directory/BRW-09.md)、[`UI-06.md`](../../../../../features/ui/interaction/UI-06.md)；
报告：[`2026-12-28-nav-default-collapsed.md`](../../../../reports/2026-12-28-nav-default-collapsed.md)。
