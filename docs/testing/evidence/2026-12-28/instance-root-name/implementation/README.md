# 顶栏「实例信息」增加「目录」行：实现后截图（2026-12-28）

真实 release 4.2.0（`target/release/mirador`，包含本次 `src/server/page.rs`/`src/server/app_shell.rs` 改动；
本机 `/Users/hpy/.local/bin/mirador` 已同步替换并重启 `demo`）+ Chrome 159 headless（CDP）。
以下截图直接从**真实页面打开顶栏信息按钮的实例信息浮层**，**没有 DOM 注入**（区别于
[`../prototype/`](../prototype/) 的开发前原型）。

| 图 | 状态 | 实测行内容 / 说明 |
|---|---|---|
| [`01-single-root-default-1440.png`](01-single-root-default-1440.png) | 单根 `default`，本地 `demo` 实例，浅色潮蓝，1440×900 | `运行单元`：`demo`；`目录`：`md-preview`（目录 basename，与面包屑一致）；浮层 300×165。 |
| [`02-multi-root-docs-1440.png`](02-multi-root-docs-1440.png) | 多根页面 `/文档/`，浅色潮蓝，1440×900 | `运行单元`：`demo`；`目录`：`文档`；浮层 300×165。 |
| [`03-long-root-name-1440.png`](03-long-root-name-1440.png) | 24 字符长根名页面，浅色，1440×900 | `目录`：`2026 年度归档与发布记录与项目资料汇总最终版`，值区域两行（40px），浮层 300×171，无截断/溢出。 |
| [`04-dark-multi-root-1440.png`](04-dark-multi-root-1440.png) | 多根页面，深色暮紫，1440×900 | 新行沿用现有 key/value 语义色，深色下对比正常。 |
| [`05-mobile-multi-root-390.png`](05-mobile-multi-root-390.png) | 移动端 390×844（深色暮紫） | 浮层 300×165、右对齐在视口内，两行完整显示。 |
| [`06-no-current-root-error-1440.png`](06-no-current-root-error-1440.png) | 未知根 `/nope/` 站点级错误页，1440×900 | 无当前根，浮层只有 `运行单元`：`demo`（300×127），不渲染 `目录` 行。 |

截图使用临时多根服务器（`tests/support/harness.mjs` 的 `startServer({ roots, unitName: 'demo' })`，夹具
`tests/fixtures/browse/directory/BRW-09/root`、`tests/fixtures/ui/shell/UI-13/root`，随机端口）与本地
`http://127.0.0.1:8000/` 的 `demo` 实例；浅色为默认潮蓝，深色通过 `mirador-theme=dark`/`mirador-palette=dusk`
的既有主题首帧恢复。行为断言见 `node tests/run-feature.mjs UI-01 --jobs 1`（48 条）与
`cargo test --locked --test unit_ui ui_01_page_shell`（10 条）。

规范：[`docs/features/ui/shell/UI-01.md`](../../../../../features/ui/shell/UI-01.md)；
报告：[`2026-12-28-instance-info-directory.md`](../../../../reports/2026-12-28-instance-info-directory.md)。
