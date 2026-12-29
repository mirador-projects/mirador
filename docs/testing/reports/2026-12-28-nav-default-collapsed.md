# 2026-12-28 导航岛目录默认收起（文档级会话状态）

## 1. 范围与需求

用户要求导航岛目录**不再默认展开**，并明确行为：导航岛是当前文档一次性的——每次手动选择（展开/收起）后固定，只要不刷新页面就不变化；刷新页面后全部收起。即：

- 打开导航时默认状态为**所有目录收起**，不自动展开当前路径祖先，也不自动展开当前目录自身；
- 手动展开/收起后，在同一文档内（包含应用壳客户端换页）保持不变；整页刷新/重新加载后全部收起；
- 展开状态不持久化到 `localStorage`；旧 `mirador-nav-expanded`（及多根命名空间键）不再读取/写入/清理。

本次仅改导航展开状态语义（`web/src/islands/nav.tsx`）；无文案、布局、控件或视觉样式变化。

## 2. 行为

- **默认全部收起**：任意页面（文件页/目录页、单根/多根）打开导航时，所有目录 `aria-expanded="false"`，只显示根下的顶层目录与顶层文件；当前文件若在子目录中初始不可见，手动展开其所在目录链后出现并保持 `.is-active`、`aria-current="page"`、`data-loading-scene="preview"`。
- **文档级一次性状态**：展开集保存在 `nav.tsx` 模块级会话状态（按 `body[data-root-prefix]` 防串根）。导航岛在应用壳 SPA 换页时会卸载/重挂载，模块状态使展开集在换页后保持固定；整页刷新后模块状态重置为空，全部收起。
- **不读写 `localStorage`**：删除 `expandedStorageKey`/读写逻辑与祖先注入；旧 `mirador-nav-expanded`（单根）与多根命名空间键被忽略（不读取、不写入，也不主动清理），有效或损坏内容均不影响默认收起；`localStorage` 不可用也不再影响导航（代码不访问它）。
- **手动交互不变**：目录点击只开合不导航、children 懒加载合并、hover 预热、触摸、空目录、失败重试、`partial` 提示、媒体点击、Esc/外点关闭、焦点归还、打开移动抽屉与 `aria-expanded` 等沿用原行为。
- **当前文件高亮滚入**：默认收起时不自动滚动寻找隐藏的 active 节点；用户手动展开其所在目录使其进入树中后，滚动逻辑对展开集变化作出响应，把 active 文件滚入面板可视区。
- **服务端不变**：`/_nav?__mirador=nav&active=<当前路径>` 仍预取根 + 三层 + 当前脊柱；`active` 仅用于服务端预载与客户端当前项标记，不改变客户端展开集。

## 3. 改动与测试映射

| 项 | 文件 | 说明 |
|---|---|---|
| 生产实现 | [`web/src/islands/nav.tsx`](../../../web/src/islands/nav.tsx) | 移除 `EXPANDED_KEY`/`expandedStorageKey` 与 localStorage 读写、移除 `readExpanded` 的当前路径祖先注入、移除 `currentIsDir` 透传（不再需要）；新增模块级 `sessionExpanded`/`sessionRootKey`；`useNavExpansion()`/`useNavData()` 简化；active 滚入 effect 依赖加入 `expansion.expanded` |
| 规范 BRW-08 | [`docs/features/browse/nav/BRW-08.md`](../../features/browse/nav/BRW-08.md) | 默认收起、文档级会话状态、不读写 localStorage、旧存储忽略、active 仅展开后滚入；分支矩阵替换「展开祖先/展开持久化/损坏存储/存储抛错/active 滚入」并同步验证映射与已知边界 |
| 规范 BRW-09 | [`docs/features/browse/directory/BRW-09.md`](../../features/browse/directory/BRW-09.md) | 多根导航展开状态改为文档级会话状态（默认全收起；不读写 localStorage）；单根回归与分支矩阵/已知边界同步 |
| 规范 UI-06 | [`docs/features/ui/interaction/UI-06.md`](../../features/ui/interaction/UI-06.md) | 当前文件仅在树中可见时高亮并滚入；深层文件默认收起，展开后显示 |
| 夹具说明 | [`tests/fixtures/browse/nav/BRW-08/README.md`](../../../tests/fixtures/browse/nav/BRW-08/README.md)、[`tests/fixtures/browse/directory/BRW-09/README.md`](../../../tests/fixtures/browse/directory/BRW-09/README.md) | 更新覆盖内容说明 |
| 集成 BRW-08 | [`tests/integration/browse/_nav-08.mjs`](../../../tests/integration/browse/_nav-08.mjs) | 默认全收起、手动展开当前目录显示 active、SPA 换页保持展开并懒加载、整页刷新全收起、旧 localStorage（有效/损坏）忽略且不写入；active 滚入改为手动展开 `many` 后验证；`openDirs` 选择器避开点击 ripple span。断言 58→63 |
| 集成 BRW-09 | [`tests/integration/browse/_directory-09.mjs`](../../../tests/integration/browse/_directory-09.mjs) | 多根 nav 展开不写 localStorage（旧/多根 key 均空）；深层 active 页默认全收起、手动展开 `sub` 后 active 标记；断言 161→162 |
| 架构 | [`docs/architecture.md`](../../architecture.md) | 目录/导航段落更新为默认全收起 + 文档级会话状态、不读写 localStorage |
| 证据 | [`docs/testing/evidence/2026-12-28/nav-default-collapsed/`](../evidence/2026-12-28/nav-default-collapsed/) | 3 张开发前原型、5 张实现后真实截图、README |
| 功能目录 | [`docs/features/README.md`](../../features/README.md) | 未新增功能点；`--write` 重建（分支行 1548 不变） |

定向过程中发现并修复 1 条测试自身问题：BRW-08 `openDirs` 用 `span:last-child` 读取目录名，点击目录时 `initRipple()` 临时追加的 `.md-ripple` span 使读取结果短暂为空；已改为 `> span:not(.icon):not(.md-ripple)`，不涉及产品行为；修复后 BRW-08 **63/0**。

## 4. 环境

- macOS 27.2.1（arm64）
- Rust 1.101.0（MSRV 1.93）
- Node v22.22.3
- Google Chrome 159.0.8154.113（headless + CDP）
- 真实 release 二进制、真实配置目录、真实 HTTP/Chrome；临时根目录与随机端口；测试不写仓库。

## 5. 命令与结果

### 5.1 定向验证

| 命令 | 结果 |
|---|---|
| `npm --prefix web run typecheck` | 通过 |
| `npm --prefix web run build:web` | 通过 |
| `cargo build --release --locked` | 通过 |
| `cargo clippy --all-targets --locked -- -D warnings` | 通过 |
| `cargo fmt --all --check` | 通过 |
| `node tests/run-feature.mjs BRW-08 --jobs 1` | **PASS=63 FAIL=0**（原 58；首次 62/1 因 ripple 选择器，修复后 63/0） |
| `node tests/run-feature.mjs BRW-09 --jobs 2` | **PASS=162 FAIL=0**（原 161） |
| `node tests/run-feature.mjs UI-06 UI-09 --jobs 2` | **53 + 46 全过**（根级 active 文件回归） |
| `node tests/check-feature-map.mjs` | OK：13 大类 / 21 小类 / 93 功能点 / **1548** 分支行 / 93 集成场景 |
| `node tests/check-source-contracts.mjs` | OK（465 项） |
| `node tests/check-css-baseline.mjs` / `check-js-baseline.mjs` | OK（15 stylesheets / chrome111 目标） |
| `node tests/check-code-standards.mjs` | OK（生产 150 文件 / 测试 267 文件 / 生产函数 **2118**；超限 0） |
| `node tests/check-doc-links.mjs` | 通过（**1907** 链接） |

### 5.2 全量验收

`bash tests/run-all.sh`（最终）：

- **`ALL LOCAL CHECKS PASSED`**
- Rust：**578 passed / 0 failed / 1 ignored**（无 Rust 测试改动；与上轮一致）
- 功能集成：**93 features / 9535 assertions**，0 failed，0 zero-assertion（较上轮 9529 +6：BRW-08 58→63、BRW-09 161→162）
- 分支矩阵：**1548** 行；集成场景：93
- 源码契约：**465**；CSS：15 个样式表；代码规模：生产 150 文件 / 测试 267 文件 / 生产函数 2118，超限 0
- 文档链接：**1907**
- 其他门禁：typecheck、fmt、clippy、`cargo test`、feature map、audit、deny、release 构建、`baseline-probe --profile=111`、`perf-source`、`smoke-artifact` 全部通过。

## 6. 证据索引

- 开发前原型（3 张，DOM 模拟）：[`nav-default-collapsed/prototype/README.md`](../evidence/2026-12-28/nav-default-collapsed/prototype/README.md)
  - 默认全收起、手动展开当前目录后高亮、移动端默认收起。
- 实现后真实截图（5 张，无 DOM 注入）：[`nav-default-collapsed/implementation/README.md`](../evidence/2026-12-28/nav-default-collapsed/implementation/README.md)
  - `01-default-collapsed-1440.png`、`02-after-expanding-current-dir-1440.png`、`03-mobile-default-collapsed-390.png`、`04-spa-swap-keeps-expanded-1440.png`（SPA 换页保持展开）、`05-after-refresh-collapsed-1440.png`（整页刷新后收起）。
- 证据总索引：[`nav-default-collapsed/README.md`](../evidence/2026-12-28/nav-default-collapsed/README.md)
- 规范与夹具：[`BRW-08.md`](../../features/browse/nav/BRW-08.md)、[`BRW-09.md`](../../features/browse/directory/BRW-09.md)、[`UI-06.md`](../../features/ui/interaction/UI-06.md)、[`tests/fixtures/browse/nav/BRW-08/README.md`](../../../tests/fixtures/browse/nav/BRW-08/README.md)、[`tests/fixtures/browse/directory/BRW-09/README.md`](../../../tests/fixtures/browse/directory/BRW-09/README.md)

## 7. 已知边界与未覆盖项

- **不持久化**：展开状态只存在于当前文档内存；整页刷新、重新打开标签页、复制链接新开页面均全部收起。旧 `localStorage` 键不读取/不写入/不清理（残留无害）。
- **同一文档内不随页面路径变化**：SPA 换页（含换到另一路径/另一目录）不重置用户已展开集；跨根切换目前只能经 `/` 选择页整页导航或地址栏，因此会自然重新开始（模块状态另按 `rootPrefix` 防串根）。
- **当前文件默认可能不可见**：深层文件页打开导航时只看到顶层；手动展开到当前文件后高亮并滚入可视区。服务端仍预取 active 脊柱，展开无需额外数据请求（超出三层或节点被预载覆盖时按现有懒加载请求）。
- **多标签页**：每个文档独立，互不同步（无 localStorage 广播）；符合「刷新后全部收起」的一次性语义。
- **既有边界不变**：外点关闭不回焦 toggle、`html[data-nav-open]` 初始不存在、hover 预热条件、partial 生命周期、目录请求合并范围、无 JS 降级移除等（见 BRW-08 已知边界）。
- **未覆盖**：未做真实移动设备/刘海屏测试；本报告为本地 macOS 验收结果，未在 CI 运行；改动未 commit/push。
