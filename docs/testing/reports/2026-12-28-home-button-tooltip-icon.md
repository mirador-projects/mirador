# 2026-12-28 顶栏主页按钮 hover 提示 + `house` 图标

## 1. 范围与需求

用户反馈（基础为上一批「根内首页回根目录 + 返回目录页」改动）：

- 顶栏**回到主页的按钮**（`a.icon-btn.brand`）没有 hover 提示；实际只有 `aria-label="返回首页"`，缺少 `data-tip`。
- 当前 `home` 图标观感不佳，询问是否有更好的图标可换。
- 经原型对比（[`copy-checklist.md`](../evidence/2026-12-28/home-button-tooltip-icon/copy-checklist.md) 与
  [`prototype/README.md`](../evidence/2026-12-28/home-button-tooltip-icon/prototype/README.md)），用户确认：
  **候选 A `house` 线框图标 + `data-tip="返回首页"` + 只改顶栏主页按钮**（错误页/空态上的「返回首页」文字按钮保持 `home`）。

## 2. 改动与测试映射

| 项 | 文件 | 说明 |
|---|---|---|
| 图标映射 | [`src/server/page_icon.rs`](../../../src/server/page_icon.rs) | 新增 `"house"` → `data-icon="house"`；既有 `"home"` 保留给错误页/空态「返回首页」文字按钮 |
| 顶栏主页按钮 | [`src/server/page.rs`](../../../src/server/page.rs) | brand 改为 `icon("house")` 并增加 `data-tip="返回首页"`；`aria-label="返回首页"`、`href=root_home` 不变 |
| UI 图标子集 | [`web/src/styles/m3.css`](../../../web/src/styles/m3.css)、[`assets/fonts/material-symbols-rounded-ui.woff2`](../../../assets/fonts/material-symbols-rounded-ui.woff2) | 选择器加入 `[data-icon="house"]`；运行 `tools/build-assets/subset-material-symbols.py` 重建（**62→63 个图标，53,596→55,568 字节**，+1,972 字节）；`house` 命中 UI 子集，不回退加载 5.4 MB 全量字体 |
| Tooltip 定位 | [`web/src/styles/m3-components.css`](../../../web/src/styles/m3-components.css) | 左对齐规则从 `.roots-back` 扩展到 `.brand`（`left:0; right:auto; transform:none`），与「返回目录页」一致，气泡向右展开不越出视口左缘 |
| UI-01 单元 | [`tests/unit/ui/shell/ui_01_page_shell.rs`](../../../tests/unit/ui/shell/ui_01_page_shell.rs) | brand 断言 `data-icon="house"`、`data-tip="返回首页"`、`aria-label="返回首页"` |
| UI-01 集成 | [`tests/integration/ui/_shell-01.mjs`](../../../tests/integration/ui/_shell-01.mjs) | 单根顶栏断言 `brandIcon='house'`、`brandTip='返回首页'`；多根块新增 `brandTip` 断言与悬停主页 tooltip（`content="返回首页"`、`left:0px`、`right<0`、`transform:none`、移出隐藏）；UI-01 **52→53** |
| UI-07 单元 | [`tests/unit/ui/interaction/ui_07_loading.rs`](../../../tests/unit/ui/interaction/ui_07_loading.rs) | brand 加载场景断言补充 `data-tip="返回首页"`（新属性插入在 `aria-label` 与 `data-loading-scene` 之间） |
| UI-01 规范 | [`docs/features/ui/shell/UI-01.md`](../../features/ui/shell/UI-01.md) | 顶栏结构/顺序、主页 `house` + `data-tip=返回首页` + tooltip 左对齐、错误页/空态仍 `home`；分支矩阵新增「主页图标与 tooltip」行 |
| UI-10 规范 | [`docs/features/ui/interaction/UI-10.md`](../../features/ui/interaction/UI-10.md) | UI 子集 63 个图标 / 55,568 字节，含 `house`；映射说明（顶栏 `house`，空/错误态 `home`）；UI 图标分支行补充 |
| 夹具说明 | [`tests/fixtures/ui/shell/UI-01/README.md`](../../../tests/fixtures/ui/shell/UI-01/README.md) | 顶栏主页 `house`、`data-tip=返回首页`、tooltip 左对齐 |
| 功能树 | [`docs/features/README.md`](../../features/README.md) | `node tests/check-feature-map.mjs --write` 重建（93 功能点不变，分支行 1543→**1544**） |
| 文档/基线 | [`CHANGELOG.md`](../../../CHANGELOG.md)、[`AGENTS.md`](../../../AGENTS.md) | 新批次条目与最终验收总数 |
| 原型/文案/实现证据 | [`docs/testing/evidence/2026-12-28/home-button-tooltip-icon/`](../evidence/2026-12-28/home-button-tooltip-icon/) | 文案清单、图标候选对比与悬停原型、6 张实现后真实截图 |

## 3. 行为说明

- **图标**：顶栏主页按钮为 `data-icon="house"`（线框、wght 500、20px、`currentColor`）；单根与多根所有根内页面一致；
  多根根内仍在主页按钮之前显示 `#roots-back`（`arrow_back`）。错误页与空态的「返回首页」文字按钮仍为 `home`。
- **提示**：主页按钮增加 `data-tip="返回首页"`，复用顶栏既有反色气泡；悬停或键盘聚焦显示，移出/失焦隐藏；
  触屏设备沿用 `@media (hover: hover)` 规则不显示；`aria-label` 仍为「返回首页」，与 tooltip 文案一致。
- **定位**：左侧组（`roots-back`、`brand`）tooltip 均左对齐（`left:0; right:auto; transform:none`），从按钮左缘向右展开，
  不会伸出视口左缘或压在返回按钮正下方；实测 1440 与 390 均无横向溢出。
- **字体子集**：`house` 加入 UI 子集（63 个图标），普通页面仍只请求 UI 子集（约 55.6 KB），不请求 5.4 MB 全量回退字体。
- **无文案以外的变化**：链接目标 `root_home`、`aria-label`、顶栏顺序、其它按钮提示均不变。

## 4. 环境

- macOS 27.2.1（arm64）；Rust 1.101.0；Node v22.22.3；Google Chrome 159.0.8154.113
- 真实 release 二进制（4.2.0，`target/release/mirador` = `/Users/hpy/.local/bin/mirador`，
  SHA-256 `60e6c36180b21cf3262ec682ce1b6731f93b730ca709d781ed3c22022a63511f`）；本地 `demo`（8000）与 `multi`（8001）
  已重启到新构建，资产版本 `v=d241c46feb82c2d0`。
- 原型阶段：`fontTools`/`brotli` 安装到 `/tmp/mirador-pydeps`（仅用于检查字体与重建子集，未写入仓库或全局环境）。

## 5. 命令与结果

### 5.1 定向验证

| 命令 | 结果 |
|---|---|
| `cargo fmt --all` | 通过 |
| `npm --prefix web run build:web` / `cargo build --release --locked` | 通过 |
| `PYTHONPATH=/tmp/mirador-pydeps python3 tools/build-assets/subset-material-symbols.py` | 写出 `material-symbols-rounded-ui.woff2`（55,568 字节，63 icons） |
| `cargo test --locked --test unit_ui` | **73 passed**（首次运行 1 失败：UI-07 brand 加载断言写死旧属性顺序，补 `data-tip` 后通过） |
| `cargo test --locked --test unit_browse brw_09` / `--test unit_security sec_10` | 6 / 6 passed |
| `node tests/run-feature.mjs UI-01 UI-10 UI-13 BRW-09 SEC-10 --jobs 2` | **612 passed / 0 failed**：UI-01 **53**、UI-10 92、UI-13 62、BRW-09 166、SEC-10 239 |
| `node tests/check-feature-map.mjs` | OK：13 大类 / 21 小类 / 93 功能点 / **1544** 分支行 / 93 集成场景 |
| `node tests/check-doc-links.mjs` | 通过（**2045** 链接） |
| `node tests/check-source-contracts.mjs` / CSS / JS 基线 / 代码规模 | 见全量结果 |

### 5.2 全量验收

`bash tests/run-all.sh` → 退出码 0、输出 **`ALL LOCAL CHECKS PASSED`**（web typecheck、fmt、clippy、Rust 单元、功能追踪、源码契约、文档链接、CSS/JS 基线、代码规模、audit/deny、release 构建、baseline-probe 111、源码性能、产物冒烟 7/7 均完整记录在日志中）。

> 说明：本次 `run-all` 的日志在功能集成段被截断（`.logs/run-all-home-icon.log` 在 UI-10 输出中途结束，之后的 UI-01/UI-10 汇总行未落盘），但 `run-all` 退出码为 0 且继续执行了后续 baseline/性能/冒烟并输出 `ALL LOCAL CHECKS PASSED`，说明功能集成进程本身成功。单独直写文件复跑 `node tests/run-feature.mjs > .logs/features-home-icon.log 2>&1`（退出码 0）得到完整汇总：**`Features: 93  assertions: 9461 passed, 0 failed, 0 with zero assertions, 0 failed`**（`[ui/shell.mjs]` 30.4s；UI-01/UI-10/UI-13/BRW-09/SEC-10 均在完整日志中）。该截断是既有 `run-feature` 在管道（`tee`）下 `process.exit` 未等 stdout 刷新的日志采集竞态，与本次改动无关，未在本次修改测试 runner；建议后续单独修复（改为 `process.exitCode` 或等待 stdout drain）。

最终数字：Rust **578 passed / 0 failed / 1 ignored**；**93 features / 9461 assertions**；**1544** 分支行；
文档链接 **2045**；源码契约 **465**；代码规模 生产 **150** 文件 / 测试 **267** 文件 / 生产函数 **2118**，超限 0；CSS **15**。
UI 子集字体 63 个图标、55,568 字节（UI-10）。

## 6. 证据

- 文案清单：[`copy-checklist.md`](../evidence/2026-12-28/home-button-tooltip-icon/copy-checklist.md)
- 开发前原型：[`prototype/README.md`](../evidence/2026-12-28/home-button-tooltip-icon/prototype/README.md)
  （[`01-icon-options.png`](../evidence/2026-12-28/home-button-tooltip-icon/prototype/01-icon-options.png) 图标候选对比、
  [`00-all-candidates-sheet.png`](../evidence/2026-12-28/home-button-tooltip-icon/prototype/00-all-candidates-sheet.png) 12 个候选、
  [`hover-house-tooltip-crop.png`](../evidence/2026-12-28/home-button-tooltip-icon/prototype/hover-house-tooltip-crop.png) 悬停原型）
- 实现后截图与实测：[`implementation/README.md`](../evidence/2026-12-28/home-button-tooltip-icon/implementation/README.md)
  （多根/单根根首页、多根/单根悬停 tooltip、390 移动悬停、根内错误页，共 6 张）
- 证据索引：[`docs/testing/evidence/2026-12-28/home-button-tooltip-icon/README.md`](../evidence/2026-12-28/home-button-tooltip-icon/README.md)

## 7. 过程中发现并修复的问题

1. **UI-07 单元断言写死 brand 属性顺序**：原断言为 `aria-label="返回首页" data-loading-scene="generic"`，插入 `data-tip` 后失败；
   更新为新顺序并重新验证（属于预期内的标记变化，非行为回归）。
2. **图标子集需重建**：`house` 不在原 62 图标子集中；先加选择器与映射，再由工具脚本重建为 63 图标，
   实测页面 `getComputedStyle(.topbar .brand .icon).fontFamily` 命中 `Material Symbols Rounded UI`，未触发全量字体回退。
3. **既有工具提示**：脚本提示 `format_list_bulleted` 仍不在 CSS 选择器（既有状态，与本次无关，未改动）。

## 8. 已知边界与未覆盖

- **只改顶栏主页按钮**：错误页/空态上的「返回首页」文字按钮保持 `home` 图标（按用户确认范围）；如需同步可另行处理。
- **触屏无 hover 提示**：沿用现有 `@media (hover: hover)` 行为；触屏通过 `aria-label="返回首页"` 提供可访问名称，键盘聚焦可见 tooltip。
- **原型使用全量字体**：原型阶段 `house`/`cottage` 等候选尚未进入 UI 子集，页面临时回退加载全量字体；实现后已进入 UI 子集（63 图标），原型仅用于观感对比，不代表实现后的字体加载路径。
- **未新增功能点**：变更落在 UI-01（顶栏）与 UI-10（图标子集/映射）既有规范内；`tests/feature-taxonomy.json` 未改。
- **未运行真实移动设备**：390 悬停为 Chrome 视口模拟；触屏隐藏行为沿用既有 UI-02/UI-13 口径。
