# 2026-12-28 多根模式（根模型 / 前缀路由 / 目录选择页 / 设置页根列表）

## 1. 范围与需求

按用户确认的方案，把 mirador 从单根扩展为多根，同时保持单根行为与 URL 完全不变：

- **P1 根模型、CLI、持久化与迁移**：`--root` 可重复/多值，单根裸路径保存为 `default`、`name:path` 命名、多根每项必须 `name:path`；根名白名单（中文/字母/数字/空格/`-_.`，≤24 字符，无 emoji，保留名 `_assets`/`_format`/`_nav`/`_archive`）与路径校验在 CLI、设置页、旧配置间共用；`settings.toml` 只写保序 `[roots]`；**旧顶层 `root` 不兼容**，启动失败并提示运行迁移脚本；整份 TOML 损坏/非 UTF-8 启动失败且不改原文件；旧运行记录不兼容并被清理；新增 `scripts/migrate-roots.mjs`（预览/`--write`/备份/幂等/保留其它键与插件表/不迁移运行记录）。
- **P2 多根路由与隔离**：多根 `/` 为目录选择页、`/<根名>` 301 保留 query、`/<根名>/…` 为根内页面、未知根 404；单根 URL 零变化；全站链接/重定向/面包屑/导航/归档/压缩包/导出都由统一 `UrlSpace` 生成；多根 `/_nav`、`/_archive` 改为根作用域端点；渲染缓存、zip/离线 token、归档解锁授权按根隔离；中文/空格根名归档内 Referer 续读修复；Markdown 在线根相对链接映射当前根、离线包保持根相对。
- **P3 目录选择页（UI-13）**：独立 SSR 文档，无顶栏/导航/面包屑/可见标题；根卡片按声明顺序排列，纯色 tonal 底 + 超大倾斜实心 `folder`，色相/倾斜/出血/缩放由根名稳定派生；桌面两行截断与 body 级完整名 tooltip（hover/focus 总是显示），≤640/触屏完整换行、整页滚动、无卡内滚动与横向溢出；右上 44px 外观按钮复用现有浮层；18 个页面岛新增 `roots`。
- **P4 设置页根列表（SET-11）**：新增/删除/改名/改路径的根列表编辑器，配对字段 `root_name_{id}`/`root_path_{id}`，行级校验与首错定位、确认弹窗根项、有序基线、多根运行状态与「已保存待重启」比较；Material Symbols UI 子集新增 `delete`（61→62，53,596 字节）。

## 2. 功能点与测试映射

| 阶段 | 功能点 | 规范/夹具 | 主要实现 | 测试（本次全量） |
|---|---|---|---|---|
| P1 | **RUN-11** 多根 CLI、持久化与迁移（新增） | `docs/features/runtime/cli/RUN-11.md`、`tests/fixtures/runtime/cli/RUN-11/` | `src/roots.rs`、`src/cli.rs`、`src/settings.rs`、`src/instance.rs`、`src/instances_cli.rs`、`src/main.rs`、`src/server/boot.rs`、`scripts/migrate-roots.mjs` | 单元 `run_11` 24 tests（含 TTY 辅助）；集成 RUN-11 **337** 断言；`unit_runtime` 84 passed |
| P2 | **SEC-10** 多根前缀路由、根名解析与跨根隔离（新增） | `docs/features/security/boundary/SEC-10.md`、fixture | `src/server/url.rs`、`src/server/routing.rs`、`src/server/archive_unlock.rs`、`src/archive.rs`、`src/server.rs` | 单元 6 tests；集成 **236** 断言 |
| P2 | **BRW-09** 多根 URL 前缀、面包屑与导航（新增） | `docs/features/browse/directory/BRW-09.md`、fixture | `src/server/browse.rs`、`browse/rows.rs`、`source.rs`、`content.rs`、`page.rs`、`nav.rs`、`render.rs`、`web/src/shell/app-shell.ts`、`web/src/islands/nav.tsx` | 单元（含真实 Chrome 场景）；集成 **161** 断言 |
| P2 | **BRW-07** 不可读根启动失败 | 更新规范/夹具/集成 | 根校验启动期失败 | 集成 **68** 断言 |
| P3 | **UI-13** 多根选择页、响应式断点与完整根名提示（新增） | `docs/features/ui/shell/UI-13.md`、fixture | `src/server/root_page.rs`、`web/src/styles/roots.css`、`web/src/islands/roots.ts`、`web/src/islands.ts`、`web/src/app.ts` | 单元 7 tests；集成 **61** 断言（真实 Chrome） |
| P3 | **UI-10** 18 岛注册表与图标资产 | 更新规范/夹具/单元/集成 | `islands.ts`（`roots`）、`page_icon.rs`、`m3.css`、UI 字体子集 | 集成 **92** 断言 |
| P4 | **SET-11** 设置页根列表编辑器与多根运行状态（新增） | `docs/features/settings/page/SET-11.md`、fixture | `src/server/settings_ui/roots.rs`、`settings_ui/{form,save,editor,page_form,form_helpers}.rs`、`settings_runtime.rs`、`web/src/islands/settings-roots.ts`、`settings-session.ts`、`settings-controller.ts`、`settings.css`、`page_icon.rs`、`m3.css` | 单元 7 tests；集成 **58** 断言 |
| P4 | **SET-05/07/08/09** 设置页相邻行为 | 更新规范/夹具/单元/集成 | 根列表与基线/确认/错误/运行状态联动 | 集成 118 / 53 / 72 / 45 断言 |
| P1–P2 | RUN-01/02/03/04/05/06、SET-01、ARCH*/EXP*/UI 等回归 | 既有规范/夹具/测试 | 单根兼容路径 | 全部通过（详见全量日志） |

功能树注册：`tests/feature-taxonomy.json` 新增 RUN-11、SEC-10、BRW-09、UI-13、SET-11；`docs/features/README.md` 由 `node tests/check-feature-map.mjs --write` 重建（13 大类 / 21 小类 / **93** 功能点 / **1547** 分支行 / **93** 集成场景）。

## 3. 环境

- macOS 27.2.1（arm64）
- Rust 1.101.0（`rust-toolchain.toml` 固定；MSRV 1.93）
- Node v22.22.3
- Google Chrome 159.0.8154.113（headless，真实 CDP；集成本地 Chrome）
- 真实 release 二进制、真实配置目录、真实 HTTP/PTY/Chrome、临时根目录与随机端口；测试不写仓库。

## 4. 命令与结果

### 4.1 定向验证（本轮关键场景）

| 命令 | 结果 |
|---|---|
| `cargo test --locked` | **577 passed / 0 failed / 1 ignored**（含新增 RUN-11、SEC-10、BRW-09、UI-13、SET-11 单元） |
| `cargo clippy --all-targets --locked -- -D warnings` | 通过（修复 `PageApiResponse` 大变体装箱与 3 处既有参数数量/新单测 lint） |
| `cargo fmt --all --check` | 通过 |
| `node tests/run-feature.mjs RUN-11 --jobs 1` | **337 passed / 0 failed**（全量日志中同值） |
| `node tests/run-feature.mjs SEC-10 BRW-09 SET-11 UI-13 --jobs 2` | 4 features / **516 passed / 0 failed**（236 + 161 + 58 + 61） |
| `node tests/run-feature.mjs UI-13 --jobs 1`（两次：修复后与清理调试标记后） | **61 / 0** 两次一致 |
| `node tests/check-feature-map.mjs` | OK：13 categories / 21 subcategories / 93 features / 1547 branch rows / 93 integration scenarios |
| `node tests/check-source-contracts.mjs` | OK（465 checks） |
| `node tests/check-css-baseline.mjs` / `check-js-baseline.mjs` | OK（15 stylesheets / target chrome111） |
| `node tests/check-code-standards.mjs` | OK（生产 150 文件 / 测试 267 文件 / 生产函数 2119；超限 0，基线一致） |
| `node tests/check-doc-links.mjs` | 通过（**1822** 链接） |
| `npm --prefix web run typecheck` / `build:web` | 通过（最终 `web/dist` 20:26:22） |
| `cargo build --release --locked` | 通过（最终 release 20:27:41；全量流程内重新构建） |

### 4.2 全量验收

`bash tests/run-all.sh`：

- **首次全量**：`Features: 93 assertions: 9523 passed, 2 failed`，失败为两处**本次改动导致的旧计数期望**：
  1. `tests/integration/delivery/quality.mjs` DLV-04 断言功能目录仍输出「88 features」；
  2. 同文件 DLV-05 断言 `run-feature --list` 仍发现 88 个功能点（实际 93）。
  这是功能点从 88 增至 93 后交付门禁未同步，不是产品行为/偶发失败。已更新两处断言为 93，并同步 `docs/features/delivery/quality/DLV-05.md` 与 `docs/README.md` 的 88→93；`node tests/run-feature.mjs DLV-04 DLV-05 --jobs 1` 复跑通过。
- **最终全量（修复后、本报告与索引入树后重新运行）**：`ALL LOCAL CHECKS PASSED`（退出码 0），数字见下。

最终全量结果（以 `.logs/run-all.log` 为准）：

- 输出：**`ALL LOCAL CHECKS PASSED`**
- Rust：**577 passed / 1 ignored**
- 功能集成：**93 features / 9525 assertions**，0 failed，0 zero-assertion
- 分支矩阵：**1547** 行；集成场景：**93**
- 源码契约：**465** 项；CSS：15 个样式表；代码规模：生产 150 文件 / 测试 267 文件 / 生产函数 2119，超限 0
- 文档链接：**1822**
- 其他门禁：typecheck、fmt、clippy、`cargo test`、feature map、audit、deny、release 构建、`baseline-probe --profile=111`、`perf-source`、`smoke-artifact` 全部通过。

## 5. 证据索引

- 设计阶段（用户审核过的原型与文案，非实现后截图）：
  - [`docs/testing/evidence/2026-12-28/multi-root/prototype/`](../evidence/2026-12-28/multi-root/prototype/)（README 说明原型与真实实现的差异）
  - [`docs/testing/evidence/2026-12-28/multi-root/copy-checklist.md`](../evidence/2026-12-28/multi-root/copy-checklist.md)
  - [`docs/testing/evidence/2026-12-28/multi-root/architecture-plan.md`](../evidence/2026-12-28/multi-root/architecture-plan.md)
- 实现后界面证据：
  - [`docs/testing/evidence/2026-12-28/multi-root/implementation/ui-13/`](../evidence/2026-12-28/multi-root/implementation/ui-13/)：16 张真实 Chrome 截图（2/3/4/6 根、浅/深/苔绿、悬停/聚焦 tooltip、外观浮层、1920/1024/768/844 横屏/390/320/深色移动端/移动端整页滚动），在最终 `web/dist` 与 release 上重拍；说明见该目录 `README.md`。
  - [`docs/testing/evidence/2026-12-28/multi-root/implementation/set-11/`](../evidence/2026-12-28/multi-root/implementation/set-11/)：7 张真实 Chrome 截图（单根/多根编辑器、重名错误、确认弹窗根列表、多根运行状态、仅改名待重启、移动端）。
  - [`docs/testing/evidence/2026-12-28/multi-root/implementation/README.md`](../evidence/2026-12-28/multi-root/implementation/README.md)：实现后证据索引与验证环境。
- 后端/CLI/路由证据：[`implementation/cli-http-evidence.md`](../evidence/2026-12-28/multi-root/implementation/cli-http-evidence.md)：真实 release 上的迁移预览/`--write`/幂等、旧 `root` 启动失败且不改原文件、多根选择页/301/根前缀/根作用域端点/未知根 404 的命令输出；其余定向命令输出与断言日志见上表与各功能规范「验证映射」，全量日志由 `tests/run-all.sh` 写入 `.logs/run-all.log`（按仓库约定不入 Git）。

## 6. 已知边界与未覆盖项

- **旧配置与运行记录不兼容（已确认）**：不读取旧顶层 `root`，启动失败并指向 `scripts/migrate-roots.mjs`；迁移脚本不处理运行记录，旧运行记录按无效清理。升级必须先停旧实例、再运行迁移脚本、再启动新版本。
- **根名限制**：中文/字母/数字/空格/`-_.`，≤24 个 Unicode 字符，无 emoji，保留名与重名拒绝；`name:path` 中首段含冒号的相对路径需写成 `./foo:bar`；`~` 由 shell 展开；只做字符串判断，不访问文件系统猜测。
- **选择页只在多根出现**：单根 `/` 仍是根目录页；选择页不进入客户端路由（点击为整页导航），原始 HTML/XHTML 不经过应用壳；`prefers-reduced-motion` 关闭过渡与位移。
- **tooltip 边界**：真实实现为单 portal，一次只显示一个 tooltip（原型中 hover+focus 双 tooltip 是静态合成，证据拆为 06a/06b）；Escape 后焦点保留在根卡，需离开再进入或重新聚焦才再次显示；hover 间距依赖 `HOVER_LIFT = 3` 与 CSS 位移同步；≥641px 且可悬停设备才显示；320px 以下未单独保证；真实刘海/安全区由 `env()` 处理，headless 仅验证 CSS 规则与常规视口几何。
- **设置页根列表**：行顺序即保存顺序；重排只能通过删除/重新添加（无独立上下移动控件）；「已保存待重启」按名称/路径/顺序比较；保存后需重启生效，1↔2 根重启后首页在直达目录页与选择页间切换。
- **编码根名**：中文/空格根名已覆盖编码 URL、301、导航、缓存与归档 Referer 续读；根名白名单不含 HTML 特殊字符，仍统一走 `escape_html`/`encode_path`，未构造非法根名注入用例（校验层已拒绝）。
- **未在 CI/其他平台运行**：本报告为本地 macOS 结果；未 commit/push（按用户要求改动留在工作树）；未做真实移动设备/刘海屏测试，仅真实 Headless Chrome 视口与触屏仿真。
- **报告与索引**：报告、`docs/testing/README.md`、`docs/testing/reports/README.md`、证据索引与最终基线数字在最终全量前写入；最终全量 `ALL LOCAL CHECKS PASSED` 已包含这些文档的链接检查（1822）。
