# 用户测试反馈 · 第一批修复证据（2026-12-28）

对应报告：[`docs/testing/reports/2026-12-28-tester-feedback-batch1.md`](../../../reports/2026-12-28-tester-feedback-batch1.md)。
本批只实现已确认的 5 项：移动端导出父子菜单、导出 HTML 原生滚动、设置链接 HTTP、`.repo` 登记高亮、主岛阴影统一。

## 截图与实测（[`measurements.json`](measurements.json)、[`settings-link-http.json`](settings-link-http.json)）

| 图/产物 | 状态 | 实测 |
|---|---|---|
| [`01-mobile-more-export-submenu-390.png`](01-mobile-more-export-submenu-390.png) | 390×844 文档页，依次点「更多」→「导出 HTML」 | `moreHidden:false`、`moreExpanded:true`、`exportHidden:false`、活动焦点 `export-single`；导出按钮可见（26,444,138×44），导出菜单定位 (26,496)。第一次 Esc：导出菜单关闭、聚焦 `export-html`、更多面板仍开；第二次 Esc：更多面板关闭。外部点击：两层均关闭。 |
| [`02-single-export-390-bottom.png`](02-single-export-390-bottom.png)、[`single-export.html`](single-export.html) | 真实单文件导出（`doc.html` 239,555 B）以 `file://` 在 390×420 打开 | `html` overflow-y `visible`；`clientHeight=420`、`scrollHeight=1474`；`scrollTop` 可到 1054（最大值）。修复前 ≤900px 为 `overflow: auto hidden`、`scrollTop=0`。 |
| [`03-shadow-doc-1440.png`](03-shadow-doc-1440.png)～[`06-shadow-error-1440.png`](06-shadow-error-1440.png) | 多根实例文档/目录/源码（`?raw=1`）/错误页，1440×900 | 四类页面的 `.topbar` 与 `.content-card` computed `box-shadow` 完全一致：`rgba(0,0,0,.18) 0 1px 2px, rgba(0,0,0,.10) 0 1px 3px 1px`（修复前目录/源码/错误页主岛为 `none`）。 |
| [`07-repo-source-1440.png`](07-repo-source-1440.png) | 源码页 `/测试/fixtures/source/view/SRC-01/root/config.repo` | 徽标 `INI`；`<code class="language-ini hljs">`；高亮节点 5 个（section/attr 等）；文件图标为 `settings`（与 `.ini` 共用登记项）。 |
| [`settings-link-http.json`](settings-link-http.json) | 临时自签 TLS 实例（真实二进制 + `settings-link`） | `settings-link` 输出 `http://127.0.0.1:64601/settings?...`；打开 303、Cookie 为 `HttpOnly; SameSite=Strict` 且不含 `Secure`；设置页 200 并显示「当前监听：HTTPS」；`instances` 主地址 `https://127.0.0.1:64279`、设置页地址 `http://127.0.0.1:64601`。 |

## 复现用临时脚本

脚本位于 `/tmp`（不写仓库）：`tester-batch1-evidence.mjs`（菜单/滚动/阴影/repo）与 `settings-http-evidence.mjs`（TLS 设置链接）。
本地实例 `demo`（8000）与 `multi`（8001）已用新构建重启；证据截图为真实 Chrome 159 访问真实实例。
