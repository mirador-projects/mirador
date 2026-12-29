# 2026-12-28 根内首页回根目录 + 顶栏「返回目录页」按钮

## 1. 范围与需求

用户确认的 URL 与导航模型：

- **保持 URL 形状不变**，不新增路由前缀或入口路径；多根 `/` 只作根选择页。
- **进入根后整套体验按单根**：根内首页统一为 `root_home()`（单根 `/`，多根 `/<根名>/`）。
  顶栏主页、面包屑根名（根目录页也自链根首页）、错误页「返回首页」/「返回上一页」fallback、
  空态（恢复单根规则）、客户端兜底错误页全部回当前根首页。
- **`/` 仅通过顶栏最左新增图标按钮「返回目录页」进入**（多根根内页面，含根内错误页）；
  单根不显示；无当前根的站点级错误页（未知根 404 等）不显示，仍以 `/` 为首页。
- **清理重复概念**：移除 `homeHref`/`data-home-href`，保留 `rootHome`/`data-root-home`；
  `UrlSpace::site_home()` 改名 `roots_page()`，只表示选择页入口。
- 已知边界（不改）：原始 HTML/XHTML 中未重写的绝对 `<a href="/">` 在根内打开时仍到 `/` 选择页；
  Markdown 根相对 `/` 正常映射当前根首页。
- 按 AGENTS 流程先出开发前原型与文案清单（唯一新增文案「返回目录页」），再实现、同步规范/夹具/单元/集成、
  真实截图与全量验收。

## 2. 改动与测试映射

| 项 | 文件 | 说明 |
|---|---|---|
| URL 空间 | [`src/server/url.rs`](../../../src/server/url.rs) | `site_home()` → `roots_page()`（`/`，选择页入口）；`root_home()` 注释明确为所有根内首页入口 |
| 顶栏与错误页 | [`src/server/page.rs`](../../../src/server/page.rs) | `PagePayload` 删 `home_href`、body 删 `data-home-href`；`page_crumbs` 根名链接 `root_home()`；`topbar_html(..., root: Option<&RequestRoot>)` 由 root 推导 nav/新按钮；多根根内渲染 `#roots-back`（`href="/"`、`aria-label`/`data-tip=返回目录页`、`icon("arrow-left")` → `data-icon="arrow_back"`）在 brand 前；brand `href=root_home`；错误页两动作与 `data-history-fallback` 均 `root_home`（无根 `/`） |
| 空态 | [`src/server/browse.rs`](../../../src/server/browse.rs) | 恢复单根规则：根首页无动作；浅层仅上一级；深层上一级 + 返回首页；`data-empty-action="home"` 指向 `root_home`；归档虚拟空目录同样按根内规则；`parent_scene` 用根内比较 |
| 应用壳 | [`src/server/app_shell.rs`](../../../src/server/app_shell.rs) | `topbar_html(..., Some(root))`；删除 `data-home-href` |
| 客户端 | [`web/src/shell/app-shell.ts`](../../../web/src/shell/app-shell.ts) | `PagePayload` 删 `homeHref`；`applyPage` 不再写 `body.dataset.homeHref`；`fallbackPayload` 错误页两动作与 fallback 用 `escapeHtml(rootHome)`；返回值无 `homeHref` |
| 样式 | [`web/src/styles/m3-components.css`](../../../web/src/styles/m3-components.css) | 最左 `#roots-back` tooltip 左锚右展不裁切；≤900px 多根顶栏 `flex-wrap: nowrap`，标题静态弹性列（`flex:1 1 auto; min-width:0; max-width:none`）在按钮组间收缩并省略；单根保持原居中/44vw |
| BRW-09 规范 | [`docs/features/browse/directory/BRW-09.md`](../../features/browse/directory/BRW-09.md) | URL 空间/页面上下文与顶栏/面包屑/空态/归档与客户端/单根回归、分支矩阵、验证映射、已知边界 |
| SEC-10 规范 | [`docs/features/security/boundary/SEC-10.md`](../../features/security/boundary/SEC-10.md) | 页面链接与状态隔离、页面 API 字段、根首页/根内错误页/未知根、分支矩阵与验证映射 |
| UI-01 规范 | [`docs/features/ui/shell/UI-01.md`](../../features/ui/shell/UI-01.md) | 顶栏顺序（多根 `roots-back` 在 brand 前）、按钮文案/图标/tooltip 锚点、主页与错误页/空态目标、移动端标题流式与省略、分支矩阵/验证映射/已知边界 |
| UI-13 规范 | [`docs/features/ui/shell/UI-13.md`](../../features/ui/shell/UI-13.md) | 进入根内后主页/面包屑/错误页回根首页；`#roots-back` 回选择页；分支矩阵与验证映射 |
| UI-02 规范 | [`docs/features/ui/shell/UI-02.md`](../../features/ui/shell/UI-02.md) | 多根移动顶栏不换行/标题省略分支与验证映射 |
| 夹具说明 | [`tests/fixtures/browse/directory/BRW-09/README.md`](../../../tests/fixtures/browse/directory/BRW-09/README.md)、[`SEC-10/README.md`](../../../tests/fixtures/security/boundary/SEC-10/README.md)、[`UI-01/README.md`](../../../tests/fixtures/ui/shell/UI-01/README.md)、[`UI-13/README.md`](../../../tests/fixtures/ui/shell/UI-13/README.md) | 新按钮/根首页/新空态/无 `home-href` 覆盖项 |
| BRW-09 单元 | [`tests/unit/browse/directory/brw_09_multi_root_links.rs`](../../../tests/unit/browse/directory/brw_09_multi_root_links.rs) | 删 `data-home-href`；根/brand/面包屑根首页；`roots-back` 存在与顺序；新空态；根内错误页根首页 + `roots-back`；单根/未知根无按钮（6 tests） |
| BRW-09 集成 | [`tests/integration/browse/_directory-09.mjs`](../../../tests/integration/browse/_directory-09.mjs) | HTTP 与浏览器：根与嵌套页 crumb/brand 回根首页（SPA）、`#roots-back` 经 document bypass 进选择页、深/浅层空态新规则、根内错误页、客户端 404 用根首页、单根无按钮；移除 `data-home-href`/`homeHref` 断言 |
| SEC-10 单元 | [`tests/unit/security/boundary/sec_10_multi_root_boundary.rs`](../../../tests/unit/security/boundary/sec_10_multi_root_boundary.rs) | 删 `data-home-href`；根页/子目录 crumb 与 payload gapCrumb 根首页；根内错误页首页/fallback 根首页 + `roots-back`；payload 无 `homeHref`；未知根首页 `/` 且无 `roots-back`；单根无按钮（6 tests） |
| SEC-10 集成 | [`tests/integration/security/_boundary-10.mjs`](../../../tests/integration/security/_boundary-10.mjs) | 根页/子目录/crumb/payload、根错误页、未知根 payload tuple、单根无按钮；payload 无 `homeHref` 字段校验 |
| UI-01 单元 | [`tests/unit/ui/shell/ui_01_page_shell.rs`](../../../tests/unit/ui/shell/ui_01_page_shell.rs) | 既有单根顶栏顺序断言保持（单根不渲染 `roots-back`） |
| UI-01 集成 | [`tests/integration/ui/_shell-01.mjs`](../../../tests/integration/ui/_shell-01.mjs) | 多根块：顶栏顺序/brand/`#roots-back` 属性与图标、tooltip 左锚右展（`left:0`、`content="返回目录页"`、可见/隐藏）、390 与 320 移动布局（标题不重叠、行不换行、320 省略、操作在顶栏内、无横向溢出）；49→**52** 断言 |
| UI-13 集成 | [`tests/integration/ui/_shell-13.mjs`](../../../tests/integration/ui/_shell-13.mjs) | rootState 加 `brandHref`/`backLabel`；点 brand 停留根首页；点 `#roots-back` 整页回选择页；文案/数量不变 |
| MD-05 单元 | [`tests/unit/markdown/document/md_05_document_page_code_bar_zoom.rs`](../../../tests/unit/markdown/document/md_05_document_page_code_bar_zoom.rs) | 删除 `data-home-href` 期望 |
| 文档 | [`README.md`](../../../README.md)、[`docs/architecture.md`](../../architecture.md)、[`CHANGELOG.md`](../../../CHANGELOG.md)、[`AGENTS.md`](../../../AGENTS.md) | 多根根内首页/返回目录页、`roots_page()`/`root_home()`、URL 与边界说明、基线与验收数字 |
| 功能树 | [`docs/features/README.md`](../../features/README.md) | `node tests/check-feature-map.mjs --write` 重建（93 功能点不变，分支行 1540→**1543**） |
| 原型/文案/实现证据 | [`docs/testing/evidence/2026-12-28/root-home-and-roots-entry/`](../evidence/2026-12-28/root-home-and-roots-entry/) | 文案清单、5 张开发前原型、8 张实现后真实截图与说明 |

## 3. 行为说明

- **URL 含义单一**：不引入“最后选择的根”状态（无 Cookie/记忆决定 `/` 内容）；`/<根名>/` 永远是根首页，
  `/` 永远是选择页，`/` 只由 `#roots-back`（根内）或直接访问进入；书签、多标签、分享、离线导出不受影响。
- **顶栏**：多根根内（根目录页、子目录、文档/源码、错误页）顺序为 `roots-back` / `brand` / `nav-toggle` /
  title / actions；单根与未知根错误页保持 `brand` / `nav-toggle` / title / actions；选择页无顶栏。
  `#roots-back` 与其它图标按钮同为 40px（移动）/44px 点击区，tooltip 与 `aria-label` 同文「返回目录页」，图标 `arrow_back`。
- **客户端路由**：根内首页走 SPA；`/` 沿用现有 document bypass 整页进入选择页；根内 SPA 顶栏节点保持不变，
  按钮持续可用；`fallbackPayload` 的客户端兜底错误页使用当前 `rootHome`，不再输出 `homeHref`。
- **空态**：多根根内恢复单根规则——根首页无动作、浅层仅「返回上一级」、深层「返回上一级」+「返回首页」；
  归档虚拟空目录同样按根内规则；`data-empty-state="root"` 只表示当前是根首页。
- **移动顶栏**：`≤900px` 且存在 `#roots-back` 时顶栏不换行，标题在左右按钮组之间弹性收缩并省略
  （390 下 `architecture.md` 完整显示；320 下显示 `archite…`，操作区留在 56px 顶栏内，不压面包屑、无横向溢出）。
- **边界**：原始 HTML/XHTML 的绝对 `/` 不重写，仍打开 `/` 选择页；Markdown 根相对 `/` 映射当前根首页；
  单根 URL/行为逐字节不变（`/` 仍是目录页、无 `roots-back`）。

## 4. 环境

- macOS 27.2.1（arm64）；Rust 1.101.0；Node v22.22.3；Google Chrome 159.0.8154.113
- 真实 release 二进制（4.2.0，`target/release/mirador` = `/Users/hpy/.local/bin/mirador`，
  SHA-256 `2ff170330326abae021a693132ca519ba014c15891a7268e2b76331d3189b33f`）；
  本地 `demo`（8000，单根 `repo`）与 `multi`（8001，`项目/文档/测试`）已重启到新构建，
  资产版本 `v=4cad7855b475d64e`。
- 测试使用真实二进制、真实配置目录、随机端口与真实 Chrome；临时目录不写仓库。

## 5. 命令与结果

### 5.1 定向验证

| 命令 | 结果 |
|---|---|
| `cargo fmt --all --check` | 通过 |
| `cargo clippy --all-targets --locked -- -D warnings` | 通过 |
| `npm --prefix web run typecheck` / `npm --prefix web run build:web` | 通过 |
| `cargo build --release --locked` | 通过（本地实例与实现截图使用该构建） |
| `cargo test --locked --test unit_browse brw_09` | **6 passed** |
| `cargo test --locked --test unit_security sec_10` | **6 passed** |
| `cargo test --locked --test unit_markdown md_05` | **6 passed** |
| `cargo test --locked --test unit_ui` | **73 passed** |
| `node tests/run-feature.mjs BRW-09 SEC-10 UI-01 UI-13 --jobs 2` | 516 passed / 0 failed（首次定向运行；随后 UI-01 新增 3 条断言） |
| `node tests/run-feature.mjs UI-01 --jobs 1` | **PASS=52 FAIL=0**（含 tooltip 与 390/320 移动断言） |
| `node tests/check-feature-map.mjs` | OK：13 大类 / 21 小类 / 93 功能点 / **1543** 分支行 / 93 集成场景 |
| `node tests/check-source-contracts.mjs` | OK（465 项） |
| `node tests/check-code-standards.mjs` | OK（生产 150 文件 / 测试 267 文件 / 生产函数 2118；超限 0） |
| `node tests/check-css-baseline.mjs` / `check-js-baseline.mjs` | OK（15 stylesheets / chrome111） |
| `node tests/check-doc-links.mjs` | 通过（**1992** 链接） |

### 5.2 全量验收

`bash tests/run-all.sh` 全绿：**`ALL LOCAL CHECKS PASSED`**（退出码 0；`[BRW-09]` 166、`[SEC-10]` 239、`[MD-05]` 114、`[UI-01]` 52、`[UI-13]` 62 全过；源性能 4 项预算内、baseline-probe 111 PASS、产物冒烟 7/7）

最终数字：Rust **578 passed / 0 failed / 1 ignored**；**93 features / 9460 assertions**；**1543** 分支行；
文档链接 **1992**；源码契约 **465**；代码规模 生产 **150** 文件 / 测试 **267** 文件 / 生产函数 **2118**，超限 0；CSS **15**。

## 6. 证据

- 文案清单：[`copy-checklist.md`](../evidence/2026-12-28/root-home-and-roots-entry/copy-checklist.md)
- 开发前原型：[`prototype/README.md`](../evidence/2026-12-28/root-home-and-roots-entry/prototype/README.md)
  （真实页面 DOM 注入模拟，5 张；其中 03 为旧右对齐 tooltip）
- 实现后截图与观测：[`implementation/README.md`](../evidence/2026-12-28/root-home-and-roots-entry/implementation/README.md)
  （真实 Chrome 159、无注入，8 张：多根根页、嵌套文档、tooltip、单根无按钮、根内错误页、返回选择页、390/320 移动端）
- 证据索引：[`docs/testing/evidence/2026-12-28/root-home-and-roots-entry/README.md`](../evidence/2026-12-28/root-home-and-roots-entry/README.md)

## 7. 过程中发现并修复的问题

1. **新按钮图标为空**：初版 `icon("arrow_back")` 不在图标表 key 中（正确 key 为 `arrow-left`，映射 `data-icon="arrow_back"`）；
   单元/集成断言捕获后修正并重构建。
2. **320px 顶栏换行溢出**：初版只把移动端标题改为弹性列，`≤900px` 的 `flex-wrap: wrap` 仍生效，320 下
   `topbar-actions` 被挤到第二行、溢出固定 56px 顶栏并压在面包屑上。修复为多根顶栏 `flex-wrap: nowrap` +
   标题省略；新增 390/320 两条断言固定，重建并重新拍摄 07/08。
3. **本地 `multi` 实例仍是旧构建**：PID 文件记录了外层 shell PID（1442）而非真实监听进程（1444），
   首次重启后 8001 仍服务旧资产版本 `b96d0a39839e9c7d`。改为写入 `lsof -tiTCP:<port> -sTCP:LISTEN` 的真实 PID，
   重启后两实例均为新版本 `4cad7855b475d64e`，再拍摄实现截图。
4. **SEC-10 旧断言遗漏**：根内子目录 crumb 与页面 API `gapCrumb` 仍期望 `/`，已改为根首页；单元与集成同步。

## 8. 已知边界与未覆盖

- **原始 HTML/XHTML 绝对 `/`**：不重写，根内打开仍到 `/` 选择页；若需留在根内需另立方案（本次不改）。
- **`/` 无“返回上次根”**：不引入跨会话状态；选择页只能从 `#roots-back` 或直接访问 `/` 进入。
- **根内跨根 SPA 不做**：跨根仍经 `/` 整页导航；实例信息「目录」行仍随页面根固定。
- **多根顶栏 320px 标题省略**：属有意行为；单根 320 仍保持原布局。320px 以下未作为目标宽度保证。
- **未新增功能点**：行为变化落在既有 BRW-09、SEC-10、UI-01、UI-02、UI-13 规范内；`tests/feature-taxonomy.json` 未改，分支行随规范矩阵更新（1540→1543）。
- **未运行真实移动设备**：移动断言为 Chrome 视口/触屏模拟（390/320）；与 UI-02/UI-13 既有口径一致。
