# 2026-12-28 用户测试反馈 · 第一批修复

## 1. 范围与需求

用户测试后列出 10 条反馈。本轮按“先复现、先确认，再只做已确认项”的方式处理，先落地其中 5 项明确确认的修复：

1. **移动端导出 HTML 二级菜单**：点「更多」→「导出 HTML」时不再关闭原菜单，按父子层实现。
2. **导出 HTML 原生滚动**：单文件与离线包在窄视口下都能正常向下滚动，不用应用同款自定义滚动条。
3. **实例设置链接改 HTTP**：设置链接/设置页固定走本机回环 HTTP，不再随主实例 TLS 变 https。
4. **`.repo` 高亮**：只用现有登记表加类型，不做运行时语言包/插件等复杂动态注册。
5. **主岛与顶栏阴影统一**：让目录/源码/错误页的主岛也有和顶栏相同的阴影（文件页原本已一致）。

另 5 项（PC 顶栏文件名 hover + 移动端标题、移动端目录表头/排序、上传组件互斥、压缩包加载提示与缓存说明、`.repo` 是否真是 INI 格式）已完成实测与成熟方案调研，原型/文案在 `.logs/triage/patterns/` 与 `.logs/triage/archive-ui/`，待用户确认后另行实施；本报告不把它们算作已交付。

## 2. 改动与测试映射

| 项 | 文件 | 说明 |
|---|---|---|
| 菜单父子层 | [`web/src/ui/layers.ts`](../../../web/src/ui/layers.ts) | `DismissLayer.parentId`、`parent` 关闭原因、关闭父层级联子层、`layerIdContaining`、`dismissLayerContaining`；子层打开不再关闭父层；Esc 逐层关闭 |
| 更多面板 | [`web/src/islands/more.ts`](../../../web/src/islands/more.ts) | 面板内点击带 `aria-haspopup` 的触发按钮（导出 HTML）时不再关闭父面板；保留 `#export-png`、下载延迟等既有分支 |
| 导出菜单 | [`web/src/islands/export/menu.ts`](../../../web/src/islands/export/menu.ts)、[`run.ts`](../../../web/src/islands/export/run.ts) | 导出菜单打开时登记父层（`layerIdContaining(button)`）；选择单文件/离线后关闭子菜单与父面板并回焦可见按钮（折叠态回焦「更多」） |
| 导出菜单测试 | [`tests/integration/export/_web-01.mjs`](../../../tests/integration/export/_web-01.mjs) | 移除“面板先关、菜单定位不稳”的已知边界；新增：父面板保留、按钮可见/菜单在视口内、Esc 逐层回焦、选完导出两层关闭并完成 `doc.html` 下载、外点两层关闭；EXP-01 41→**46** 断言 |
| 导出滚动 CSS | [`web/src/styles/shell.css`](../../../web/src/styles/shell.css)、[`web/src/styles/m3-components.css`](../../../web/src/styles/m3-components.css) | 固定外壳根规则改为只匹配含 `.app` 的应用页面（`html:has(.app), body:has(.app)`）；设置页/根选择页/导出的 standalone 文档保持原生页面滚动；打印显式重置同特异性规则 |
| 导出滚动测试 | [`tests/unit/ui/shell/ui_02_responsive.rs`](../../../tests/unit/ui/shell/ui_02_responsive.rs)、[`ui_03_scroll.rs`](../../../tests/unit/ui/shell/ui_03_scroll.rs)、[`_web-03.mjs`](../../../tests/integration/export/_web-03.mjs)、[`_web-05.mjs`](../../../tests/integration/export/_web-05.mjs) | 更新固定外壳/打印 CSS 契约；新增单文件与离线包在 390×420 下原生滚动断言（`overflow-y` 非 hidden、`scrollHeight > clientHeight`、可滚动）；EXP-03 44→**45**，EXP-05 93→**94** |
| 导出滚动文档 | [`EXP-03.md`](../../../docs/features/export/web/EXP-03.md)、[`EXP-05.md`](../../../docs/features/export/web/EXP-05.md) | 新增 standalone 原生滚动行为与分支行；[`UI-02.md`](../../../docs/features/ui/shell/UI-02.md)、[`UI-03.md`](../../../docs/features/ui/shell/UI-03.md) 同步 `:has(.app)` 作用域与打印重置 |
| 设置链接 HTTP | [`src/server/settings_ui/process.rs`](../../../src/server/settings_ui/process.rs) | 设置进程不再加载 TLS、只监听 `127.0.0.1` 的 HTTP；设置 origin/链接固定 `http://127.0.0.1:<port>`（LAN/IPv6 host 也固定回环，修复原链接不可达）；主实例 `listening_tls` 改由运行记录 `main_origin` 推导，编辑器仍准确显示「当前监听：HTTPS」 |
| 设置链接测试 | [`_ops-run07.mjs`](../../../tests/integration/runtime/_ops-run07.mjs)、[`_page-set10.mjs`](../../../tests/integration/settings/_page-set10.mjs)、[`set04.rs`](../../../tests/unit/settings/page/set04.rs)、[`set04` harness](../../../tests/unit/settings/page/harness.rs)、[`sec_09...rs`](../../../tests/unit/security/http/sec_09_tls_secure_cookie_and_redirect.rs) | TLS 主实例下设置链接/设置页走 HTTP、Cookie 无 `Secure`、编辑器显示主 origin HTTPS；RUN-07 109→**111**，SET-10 89 保持；单元 harness 分离“主实例 TLS 状态”与“设置页 HTTP” |
| 设置链接文档 | [`RUN-06.md`](../../../docs/features/runtime/cli/RUN-06.md)、[`RUN-07.md`](../../../docs/features/runtime/ops/RUN-07.md)、[`SET-04.md`](../../../docs/features/settings/page/SET-04.md)、[`SET-10.md`](../../../docs/features/settings/page/SET-10.md)、[`SEC-09.md`](../../../docs/features/security/http/SEC-09.md) | 设置链接/设置页始终回环 HTTP、Cookie 不设 Secure；主 origin 仍按 TLS；补 LAN/IPv6 回环链接说明与分支行 |
| `.repo` 登记 | [`src/file_types.rs`](../../../src/file_types.rs)、[`config.repo`](../../../tests/fixtures/source/view/SRC-01/root/config.repo) | 将 `repo` 加入 INI 登记项的扩展名（label `INI`、highlight `ini`、icon `settings`、text）；不新增标签/图标/高亮包；新增 DNF/YUM 风格 `.repo` 夹具 |
| `.repo` 测试/文档 | [`src_01...rs`](../../../tests/unit/source/view/src_01_source_page_entry_head_actions_line_anchors.rs)、[`_view-src01.mjs`](../../../tests/integration/source/_view-src01.mjs)、[`SRC-01.md`](../../../docs/features/source/view/SRC-01.md)、[`SRC-01/README.md`](../../../tests/fixtures/source/view/SRC-01/README.md) | 登记映射单元断言 + 源码页集成（徽标 `INI`、`language-ini`）；SRC-01 183→**186** 断言；规范/夹具同步 |
| 主岛阴影 | [`web/src/styles/m3-components.css`](../../../web/src/styles/m3-components.css)、[`m3.css`](../../../web/src/styles/m3.css)、[`base.css`](../../../web/src/styles/base.css) | 删除按页类型对 `.content-card` 的 `box-shadow:none`（三处重复旧规则）；所有静止主表面（顶栏/主岛/TOC 岛/根卡）统一 `elevation-1`；保留文档/源码与目录/错误页的底色差异；打印仍无阴影 |
| 阴影测试/文档 | [`_shell-01.mjs`](../../../tests/integration/ui/_shell-01.mjs)、[`UI-01.md`](../../../docs/features/ui/shell/UI-01.md)、[`UI-01/README.md`](../../../tests/fixtures/ui/shell/UI-01/README.md) | 文档/目录/源码/错误页 computed `box-shadow` 与顶栏一致的浏览器断言；UI-01 53→**54** 断言；规范/夹具同步 |
| 功能树/文档 | [`docs/features/README.md`](../../../docs/features/README.md)、[`CHANGELOG.md`](../../../CHANGELOG.md)、[`AGENTS.md`](../../../AGENTS.md) | `--write` 重建（93 功能点不变，分支行 1544→**1550**）；新增本批 CHANGELOG；最终基线在验收后回填 |
| 证据 | [`docs/testing/evidence/2026-12-28/tester-feedback-batch1/`](../evidence/2026-12-28/tester-feedback-batch1/) | 7 张实现截图 + `measurements.json` + `settings-link-http.json` + 导出 `single-export.html` |

## 3. 行为说明（按用户可感知结果）

- 手机上点「更多」再点「导出 HTML」：原来的更多菜单留在原地，导出选择浮在它下面/旁边；Esc 一次只收起导出选择、第二次才收起更多菜单；点「单文件 HTML」或「离线包」后两层一起收起并开始导出。
- 导出的 HTML（单文件与离线包）窗口缩小时可以正常上下滚到底，不再被裁住；仍使用浏览器原生滚动条。
- 实例开着 HTTPS 时，`mirador settings-link`、banner/instances 里的**设置页地址**仍是 `http://127.0.0.1:<设置端口>`，浏览器不再对设置页报“不安全”；设置页仍正确显示主站当前是 HTTPS。主站地址本身启用 TLS 时仍是 `https://`。
- `.repo` 文件按 DNF/YUM 仓库配置（INI 语法）显示 `INI` 徽标和高亮；使用现有登记表，没有引入语言包/插件机制。
- 目录、源码、错误页的主岛现在和顶栏使用同一种阴影；文档页原本就一致；各页底色差异保留。
- 顺带：设置进程只监听回环，因此 `--host` 为 LAN IP 或 `::` 时设置链接也固定为 `127.0.0.1`，修复此前生成 LAN/::1 地址却不可达的问题。

## 4. 环境

- macOS 27.2.1（arm64）；Rust 1.101.0；Node v22.22.3；Google Chrome 159.0.8154.113
- 真实 release 二进制（4.2.0，`target/release/mirador` = `/Users/hpy/.local/bin/mirador`，最终 SHA-256 `b5ebcbfb6aef49d83858427bcbce992f6873a25b98c4bfcc601fc5b1a096f415`）；本地 `demo`（8000）与 `multi`（8001）已重启到最终构建，资产版本 `v=d2c50c907b37dec3`。证据截图与 JSON 在同源构建上采集；验收前仅把打印规则拆成“通用重置 + `:has(.app)` 重置”并重建，屏幕行为不变。
- 临时自签 TLS 实例仅用于设置链接证据，结束后已停止；未触碰 `.logs/mirador-demo-config`。

## 5. 命令与结果

### 5.1 定向验证

| 命令 | 结果 |
|---|---|
| `cargo fmt --all --check` / `cargo clippy --all-targets --locked -- -D warnings` / `npm --prefix web run typecheck` | 见全量结果（fmt/clippy/typecheck 均在全量中） |
| `cargo test --locked --test unit_ui` | **73 passed**（含 UI-02/03 更新后的 CSS 契约） |
| `cargo test --locked --test unit_source src_01` | **8 passed**（含 `.repo` 映射） |
| `cargo test --locked --test unit_settings` / `--test unit_runtime` / `--test unit_security sec_09` | 57 / 84 / 3 passed，1 ignored（settings 既有） |
| `node tests/run-feature.mjs EXP-01 --jobs 1` | **PASS=46 FAIL=0**（含父子层：保留父面板、Esc 逐层、选完两层关闭并下载 `doc.html`、外点两层关闭） |
| `node tests/run-feature.mjs EXP-03 EXP-05 --jobs 1` | 45 / 94 全过（新增 390 原生滚动断言）；高负载功能套件曾暴露离线表格“字体加载后二次重排”等待不足的 2 条偶发失败，已加稳定等待（断言不变），定向重复 2 次与最终全量均通过 |
| `node tests/run-feature.mjs UI-01 UI-02 UI-03 SRC-01 --jobs 2` | 54 / 24 / 25（打印回归修复后）/ 186 全过；UI-03 首次因 `:has(.app)` 特异性压过打印重置失败，已补打印同特异性重置并复跑通过 |
| `node tests/run-feature.mjs RUN-07 SET-10 --jobs 1` | **111 / 89** 全过 |
| `node tests/run-feature.mjs SEC-09 --jobs 1` | **217** 全过（设置页改回环 HTTP 后移除旧的 settings TLS/Secure 断言；232→217） |
| `node tests/run-feature.mjs UI-06 --jobs 1` | 53 全过（层级栈改动回归；导出图片卡片快照改为原子轮询后重复 3 次 53/0） |
| `node tests/run-feature.mjs`（独立直写日志） | **93 features / 9459 passed / 0 failed / 0 zero-assertions**（最终全量功能复跑；含 UI-06/EXP-05 同步修正后的套件） |
| `node tests/check-feature-map.mjs` | OK：13 大类 / 21 小类 / 93 功能点 / **1550** 分支行 / 93 集成场景 |
| `node tests/check-source-contracts.mjs` / CSS / JS 基线 / 代码规模 | 465 / 15 / chrome111 / 生产 150 文件、267 测试文件、2122 函数，超限 0 |
| `node tests/check-doc-links.mjs` | 通过（**2103** 链接） |

### 5.2 全量验收

`bash tests/run-all.sh` → 退出码 0、输出 **`ALL LOCAL CHECKS PASSED`**（web typecheck、fmt、clippy、Rust 单元、功能追踪、源码契约、文档链接、CSS/JS 基线、代码规模、audit/deny、release 构建、baseline-probe 111、源码性能、产物冒烟 7/7；功能汇总经独立直写文件复跑确认 93 features / 9459 assertions / 0 failed）

最终数字：Rust **578 passed / 0 failed / 1 ignored**；**93 features / 9459 assertions**；**1550** 分支行；文档链接 **2103**；源码契约 **465**；代码规模 生产 **150** 文件 / 测试 **267** 文件 / 生产函数 **2122**，超限 0；CSS **15**。

## 6. 证据

- 证据目录：[`docs/testing/evidence/2026-12-28/tester-feedback-batch1/`](../evidence/2026-12-28/tester-feedback-batch1/)
  （[README](../evidence/2026-12-28/tester-feedback-batch1/README.md)、`measurements.json`、`settings-link-http.json`、7 张截图与导出的 `single-export.html`）。
- 未纳入本批的 5 条反馈的复现、原型与成熟方案：
  - 顶栏文件名、移动端目录排序：`.logs/triage/patterns/`（`mobile-title-*.png`、`mobile-dir-sort-*.png`、`notes.md`）
  - 上传组件互斥：`.logs/triage/patterns/upload/`（`README.md`、`COPY.md`、`BACKEND.md`、12 张原型）
  - 压缩包退出重进实测：`.logs/triage/archive-ui/evidence.md` 与 `screens/`
  - 这些是开发前调研/原型，不是本批实现证据；用户确认后再按正式原型/文案清单流程落地。

## 7. 过程中发现并修复的问题

1. **打印回归**：把固定外壳根规则改成 `html:has(.app)` 后特异性提高，`@media print { html, body { overflow: visible } }` 被压住，`UI-03` 打印集成断言暴露；最初把打印规则合并成 `html, body, html:has(.app), body:has(.app)` 又使 `UI-09` 的既有 CSS 契约（要求出现 `html,body{height:auto;overflow:visible}`）失败。最终保留通用打印重置，并在其后再加一条同特异性 `html:has(.app), body:has(.app)` 重置；同步 UI-03 单元契约，`unit_ui` 73 与 UI-03 25 全过。
2. **SEC-09 集成残留旧设置 TLS 预期**：全量首次集成阶段 SEC-09 仍有 29 条断言要求 TLS 设置链接/https、Secure Cookie、设置端口 308；按“设置页始终回环 HTTP”更新为 HTTP 设置链接/无 Secure/设置页显示主实例 HTTPS，并移除设置端口 308 断言（232→217 断言），复跑 217/0。
3. **EXP-05 表格重排偶发失败**：单独默认并发复跑功能套件时 EXP-05 两条表格布局断言失败（全量此前通过）；根因是测试只等 `data-table-layout` 标记，未等内嵌字体加载后的 `document.fonts.ready` 二次重排。`_web-03`/`_web-05` 增加“字体就绪+表格填满+长列换行”的稳定等待（断言不变），定向重复两次与最终全量均通过。
4. **UI-06 导出图片卡片快照偶发失败**：再次单独并发复跑功能套件时 UI-06 的「export-png starts the docked export card」在 `waitFor(dock)` 后分两次读取，高负载下读到遮罩已消失的瞬间（`dock=''`、消息为空）。改为在同一轮轮询中同时确认 `dock=bottom` 与「正在导出」文案后一次取快照（断言不变）；UI-06 定向重复 3 次 53/0，最终独立功能套件 93 features / **9459 passed / 0 failed**。
5. **设置链接测试大面积改写**：设置进程原先把 TLS 开关当作设置页与链接的协议；改为始终回环 HTTP 后，RUN-07/SET-10 的 TLS 设置链接/设置页/Secure Cookie 断言全部按新语义更新，单元 harness 把“主实例 TLS 状态”和“设置页 HTTP”拆开；`SEC-09` 单元不再断言设置页 Secure Cookie。
6. **`.repo` 格式假设**：仓库与 Downloads 没有 `.repo` 样例；按最常见的 RPM/DNF/YUM 仓库配置（INI）登记为 `INI`/`ini`。如果用户的 `.repo` 是 XML 或自定义格式，只需调整登记表一行（或另开登记项）。

## 8. 已知边界与未覆盖

- **设置链接 HTTP 只覆盖设置页**：主 origin 启用 TLS 时仍为 `https://`（主站流量继续加密）；设置进程只监听回环、不提供 HTTPS；设置会话 Cookie 不再带 `Secure`。
- **`--host` 为 LAN IP 时设置链接固定 127.0.0.1**：设置进程本来就只监听回环，LAN 客户端无法直接打开设置页（这是既有模型）；本次修复了链接指向不可达 host 的问题，不改变“设置页仅本机”的边界。
- **导出样式仍携带应用 CSS**：本批只把固定外壳根规则限定到 `.app`（导出为 standalone 文档，原生滚动），尚未拆分独立 `export.css`；导出继续依赖后置基线，产物仍包含部分应用样式。
- **`.repo` 仅覆盖源码页文件类型登记**：Markdown ```` ```repo ```` 代码块仍不会高亮（highlight.js 没有 `repo` 语言）；如需要可再加别名映射，未包含在本批。
- **阴影**：保留各页底色差异（文档/源码 `surface-container-lowest`，目录/错误 `surface-container-low`）；若需要统一底色需另确认。
- **未实施**：顶栏文件名 hover / 移动端标题、移动端目录排序、上传组件互斥、压缩包“正在打开”提示与缓存说明（均待用户确认方案/文案）。
- **压缩包**：实测同进程内退出再进入不重复解压（缓存目录身份/大小不变），用户看到的是大目录重渲染期间写死的“正在解压…”提示；同进程缓存上限默认 4G，正常退出清空；未在本批改提示或设置说明。
