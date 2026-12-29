# 2026-12-28 顶栏「实例信息」增加「目录」行

## 1. 范围与需求

多根模式（P1–P4）交付后，用户要求在主站界面顶栏的「实例信息」按钮（信息图标）浮层中，加上当前页面所在 root 的名称；用户确认标签为 **`目录`**（不叫「当前根」）。本次仅改主站顶栏实例信息浮层，不改设置页「实例信息」卡、`mirador instances` CLI、根命名/显示名规则与选择页。

## 2. 行为

- **位置**：主站顶栏右侧 `#instance-toggle` 打开的 `#instance-pop` 浮层；在现有「运行单元」行之后新增一行：键 `目录`，值当前页面所在根的名称（`.instance-key` / `.instance-value.instance-root`）。沿用现有行排版与 M3 语义色，无新增按钮、图标、交互或 CSS 规则。
- **取值（与面包屑/导航根名一致）**：
  - 多根：根名（如 `文档`、`Design 2026`）；
  - 单根且根名为 `default`（裸 `--root` 或迁移后的 `[roots] default`）：目录 basename（如 `md-preview`）；
  - 其他单根（`name:path`）：根名（如 `文档`）；
  - 不显示路径；最长 24 字符在 300px 浮层内自动换行，不截断/溢出。
- **无当前根**：未知根的站点级错误页（如 `/nope/`）只显示「运行单元」，不渲染 `目录` 行；多根选择页无顶栏与实例信息按钮，不涉及。
- **服务端**：`src/server/page.rs::instance_info_html(state, root)` 接收当前根；`html_page` 与 `src/server/app_shell.rs::shell_response` 均传入当前根，直出页面与应用壳首屏一致。应用壳内客户端路由不跨根（跨根经 `/` 选择页整页导航或重新进入 URL），`目录` 行随页面根固定，`Esc`/外点关闭与焦点归还行为不变。

## 3. 改动与测试映射

| 项 | 文件 | 说明 |
|---|---|---|
| 生产 | [`src/server/page.rs`](../../../src/server/page.rs)、[`src/server/app_shell.rs`](../../../src/server/app_shell.rs) | `instance_info_html` 增加 `Option<&RequestRoot>` 参数并输出 `目录` 行；直出页与应用壳首屏传入当前根 |
| 规范 | [`docs/features/ui/shell/UI-01.md`](../../features/ui/shell/UI-01.md) | 顶栏行为、分支矩阵新增「实例信息目录行」、验证映射与已知边界 |
| 夹具 | [`tests/fixtures/ui/shell/UI-01/README.md`](../../../tests/fixtures/ui/shell/UI-01/README.md) | 顶栏覆盖说明补充实例信息目录行 |
| 单元 | [`tests/unit/ui/shell/common.rs`](../../../tests/unit/ui/shell/common.rs)、[`tests/unit/ui/shell/ui_01_page_shell.rs`](../../../tests/unit/ui/shell/ui_01_page_shell.rs) | 新增 `state_with_runtime` 测试辅助与 `instance_info_names_the_current_directory`：单根 `default`（basename）、命名单根、多根（含空格根名）、未知根错误页无目录行、选择页无实例信息；全文件 10 tests |
| 集成 | [`tests/integration/ui/_shell-01.mjs`](../../../tests/integration/ui/_shell-01.mjs) | 单根浮层行断言（运行单元、目录=root）；多根 `文档`、`Design 2026`、未知根错误页 3 条真实浏览器断言；UI-01 场景 44→48 断言 |
| 原型与文案 | [`docs/testing/evidence/2026-12-28/instance-root-name/`](../evidence/2026-12-28/instance-root-name/) | 文案清单（用户确认 `目录`）、6 张开发前原型、6 张实现后真实截图 |
| 相关回归 | [`tests/integration/ui/_interaction-11.mjs`](../../../tests/integration/ui/_interaction-11.mjs)、[`docs/features/ui/interaction/UI-11.md`](../../features/ui/interaction/UI-11.md) | UI-11 的「目录/文件分组标题」断言限定到主岛 `<main>`，避免把实例信息浮层的 `目录` 行误判为旧分组文案；规范补充说明 |
| 功能目录 | [`tests/feature-taxonomy.json`](../../../tests/feature-taxonomy.json)、[`docs/features/README.md`](../../features/README.md) | 未新增功能点；UI-01 分支矩阵增加一行（1547→1548），`--write` 重建目录 |

## 4. 环境

- macOS 27.2.1（arm64）
- Rust 1.101.0（MSRV 1.93）
- Node v22.22.3
- Google Chrome 159.0.8154.113（headless + CDP）
- 真实 release 二进制、真实配置目录、真实 HTTP/Chrome；临时根目录与随机端口；测试不写仓库。实现后截图使用最终 release 与本机已替换的 `/Users/hpy/.local/bin/mirador` 重启后的 `demo`（`http://127.0.0.1:8000/`）。

## 5. 命令与结果

### 5.1 定向验证

| 命令 | 结果 |
|---|---|
| `cargo test --locked --test unit_ui ui_01_page_shell` | **10 passed / 0 failed**（含新增 `instance_info_names_the_current_directory`） |
| `cargo clippy --all-targets --locked -- -D warnings` | 通过 |
| `cargo fmt --all --check` | 通过 |
| `cargo build --release --locked` | 通过（实现后截图使用的 release） |
| `node tests/run-feature.mjs UI-01 --jobs 1` | **PASS=48 FAIL=0**（原 44，新增 4 条：单根目录行、多根 `文档`、多根含空格 `Design 2026`、未知根错误页无目录行） |
| `node tests/check-feature-map.mjs` | OK：13 大类 / 21 小类 / 93 功能点 / **1548** 分支行 / 93 集成场景 |
| `node tests/check-source-contracts.mjs` | OK（465 项） |
| `node tests/check-css-baseline.mjs` / `check-js-baseline.mjs` | OK（15 stylesheets / chrome111 目标） |
| `node tests/check-code-standards.mjs` | OK（生产 150 文件 / 测试 267 文件 / 生产函数 2119；超限 0） |
| `node tests/check-doc-links.mjs` | 通过（**1866** 链接） |

### 5.2 全量验收

`bash tests/run-all.sh`（最终）：

- **`ALL LOCAL CHECKS PASSED`**
- Rust：**578 passed / 0 failed / 1 ignored**（较上轮 577 +1：新增 UI-01 单元测试）
- 功能集成：**93 features / 9529 assertions**，0 failed，0 zero-assertion（较上轮 9525 +4：UI-01 44→48）
- 分支矩阵：**1548** 行（+1）；集成场景：93
- 源码契约：**465**；CSS：15 个样式表；代码规模：生产 150 文件 / 测试 267 文件 / 生产函数 2119，超限 0
- 文档链接：**1866**
- 其他门禁：typecheck、fmt、clippy、`cargo test`、feature map、audit、deny、release 构建、`baseline-probe --profile=111`、`perf-source`、`smoke-artifact` 全部通过。

首次全量（文档与新增断言入树后）出现 1 条断言失败：UI-11 `directory page has no redundant 项目数/目录/文件 group copy` 的旧断言用整页 `dir.includes('>目录<')` 检查分组标题，被本次新增的顶栏实例信息 `目录` 行误判（期望 `[false,false,false,false]`，实际 `[false,false,true,false]`）。这是断言作用域问题，不是界面回归：已将分组文案检查限定到 `<main>` 主岛内容，并在 UI-11 规范说明实例信息 `目录` 行不属于目录分组标题；UI-11 定向复跑通过后重新运行全量。

## 6. 证据索引

- 文案清单（已确认 `目录`）：[`instance-root-name/copy-checklist.md`](../evidence/2026-12-28/instance-root-name/copy-checklist.md)
- 开发前原型（6 张，DOM 注入模拟）：[`instance-root-name/prototype/README.md`](../evidence/2026-12-28/instance-root-name/prototype/README.md)
  - 多根 `文档`、单根 `default`（`md-preview`）、24 字符长根名换行、深色暮紫、移动端 390、未知根错误页无目录行。
- 实现后真实截图（6 张，无 DOM 注入）：[`instance-root-name/implementation/README.md`](../evidence/2026-12-28/instance-root-name/implementation/README.md)
  - `01-single-root-default-1440.png`（本机 `demo`，`运行单元 demo` / `目录 md-preview`）
  - `02-multi-root-docs-1440.png`（`目录 文档`）
  - `03-long-root-name-1440.png`（24 字符根名两行，浮层 300×171）
  - `04-dark-multi-root-1440.png`、`05-mobile-multi-root-390.png`（深色与移动端）
  - `06-no-current-root-error-1440.png`（未知根错误页仅 `运行单元`，浮层 300×127）
- 证据总索引：[`instance-root-name/README.md`](../evidence/2026-12-28/instance-root-name/README.md)
- 规范与夹具：[`UI-01.md`](../../features/ui/shell/UI-01.md)、[`tests/fixtures/ui/shell/UI-01/README.md`](../../../tests/fixtures/ui/shell/UI-01/README.md)

## 7. 已知边界与未覆盖项

- **标签固定为 `目录`**（用户确认）；单根 `default` 显示目录 basename（与面包屑一致），不显示配置名 `default`；不显示路径。
- **仅顶栏实例信息浮层**：设置页「实例信息」卡、`mirador instances` CLI、选择页、banner 与运行记录均未改动。
- **无当前根**：未知根等站点级错误页只显示「运行单元」；`/nope/` 仍 404。
- **应用壳路由**：当前根在应用壳内不变化（跨根使用 `/` 选择页整页导航或地址栏），`目录` 行随首屏/直出 HTML 固定输出；若未来支持跨根客户端路由，需同步更新该行。
- **长名称**：最长 24 字符自动换行；浮层宽度仍为 300px（`max-width: calc(100vw - 24px)`），移动端 390px 已覆盖。
- **未覆盖**：未做真实移动设备/刘海屏测试（与 UI-01/UI-13 边界一致）；本报告为本地 macOS 验收结果，未在 CI 运行；改动未 commit/push。
