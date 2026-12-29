# 2026-12-28 用户测试反馈 · 第二批修复

> 2026-12-29 用户启动实测后追加两处修正：手机「更多」菜单重绑后动作被隐藏、手机目录排序改为点「完成」才生效。修正细节与最终数字见 [§10](#10-2026-12-29-用户实测反馈修正)；§5 同时保留首轮与修正后的数字。

## 1. 范围与需求

用户测试后列出 10 条反馈。第一批已交付 5 项（移动端导出菜单父子层、导出 HTML 原生滚动、
设置链接固定回环 HTTP、`.repo` 登记为 INI、主岛阴影统一）；本批在用户确认原型与逐项文案后
落地其余 4 项：

1. **顶栏文件名**：PC 标题被截断时悬停显示完整名；手机 ≤900 顶栏不放文件名，完整文件名放到
   顶栏正下方的页面标题（复用面包屑当前项），不限行数。
2. **手机目录排序**：≤720 不显示表头；列表上方吸顶工具栏（左「当前排序：…」、右 44px「排序」
   按钮）；底部排序面板（名称/大小/修改时间 + 升序/降序 + 方向说明 + 完成），与桌面表头共用
   一份排序状态。
3. **上传组件一格一值互斥**：TLS 证书/私钥 2 个 + 格式化器 9 个，共 11 个 `.path-picker`；路径
   与上传文件只留一种，默认路径态、选文件变「已选」、保存后变「已上传」、移除回路径输入；
   确认清单/脏计数按一格一项；旧页面/无 JS 下双值提交按规则处理（路径等于当前值→上传替换，
   不同新路径+文件→400，不静默选一个）。
4. **压缩包提示与缓存帮助**：加载遮罩文案「正在解压…」→「正在打开压缩包…」（冷/热都准确）；
   设置页「压缩包解压缓存上限」帮助写清先解压到系统临时目录、超上限自动清理最久未用、正常退出
   自动删除、改上限需保存并重启且重启会清空缓存。
5. **2026-12-29 实测追加修正**：手机「更多」菜单在窄→宽→窄重绑/再次缩窄后打开为空（内层
   `.page-actions` 被误隐藏）；手机目录排序原先在面板内点选即重排，按用户要求改为**点「完成」才生效**，
   关闭/点遮罩/按 Esc 放弃未确认选择。

明确不变：缓存上限仍默认 4 GB、LRU 自动清理、正常退出清空、崩溃残留 24h 后清；**不新增占用/
清理界面、不改缓存/解压行为、不退出归档清缓存、不做大目录重渲染性能优化**（用户已同意本轮
先只改文案与帮助）。`.repo` 保持第一批的 DNF/YUM INI 登记；压缩包上限支持已在第一批确认无需改功能。

## 2. 改动与测试映射

| 项 | 文件 | 说明 |
|---|---|---|
| 通用浮层抽取 | [`web/src/ui/tooltip.ts`](../../../web/src/ui/tooltip.ts)、[`roots.ts`](../../../web/src/islands/roots.ts)、[`roots.css`](../../../web/src/styles/roots.css)、[`base.css`](../../../web/src/styles/base.css) | 从 roots 的 `RootTooltip` 抽出 `FloatingTooltip`（body portal、视口夹取/翻转、hover/focus、触屏守卫、Esc/scroll/resize/blur 关闭、reduced motion）；roots 选择页行为不变（UI-13 62 全过） |
| PC 标题悬停 | [`web/src/shell/title-tooltip.ts`](../../../web/src/shell/title-tooltip.ts)、[`web/src/app.ts`](../../../web/src/app.ts) | 仅当 `h1.scrollWidth > h1.clientWidth` 时悬停显示；气泡在顶栏正下方、`max-width:400px`、长名换行；未截断不显示；触屏与 ≤900 不显示；Esc/移出/路由切换收起 |
| 手机完整名 | [`web/src/styles/shell.css`](../../../web/src/styles/shell.css)、[`m3-components.css`](../../../web/src/styles/m3-components.css)、[`src/server/browse.rs`](../../../src/server/browse.rs) | ≤900 存在面包屑当前项时隐藏 `.topbar-title`，完整名放 `.crumbs .current`（独占整行、16px/1.4、600、`overflow-wrap:anywhere`、无 clamp、不限行）；顶栏保持 56px；移除 `44vw`/`:has(.roots-back)` 特例；SPA 文件/目录/错误页切换同步（`app-shell.ts` 标题更新逻辑保留） |
| 标题/排序测试与规范 | [`_shell-01.mjs`](../../../tests/integration/ui/_shell-01.mjs)、[`_shell-02.mjs`](../../../tests/integration/ui/_shell-02.mjs)、[`_shell-13.mjs`](../../../tests/integration/ui/_shell-13.mjs)、[`_directory-01.mjs`](../../../tests/integration/browse/_directory-01.mjs)、[`_directory-02.mjs`](../../../tests/integration/browse/_directory-02.mjs)、[`_interaction-06.mjs`](../../../tests/integration/ui/_interaction-06.mjs)、[`ui_01_page_shell.rs`](../../../tests/unit/ui/shell/ui_01_page_shell.rs)、[`ui_02_responsive.rs`](../../../tests/unit/ui/shell/ui_02_responsive.rs)、[`ui_13_roots_page.rs`](../../../tests/unit/ui/shell/ui_13_roots_page.rs)、[`brw_01...rs`](../../../tests/unit/browse/directory/brw_01_listing_columns_sort.rs)、[`UI-01.md`](../../../docs/features/ui/shell/UI-01.md)、[`UI-02.md`](../../../docs/features/ui/shell/UI-02.md)、[`UI-06.md`](../../../docs/features/ui/interaction/UI-06.md)、[`UI-13.md`](../../../docs/features/ui/shell/UI-13.md)、[`BRW-01.md`](../../../docs/features/browse/directory/BRW-01.md)、[`BRW-02.md`](../../../docs/features/browse/directory/BRW-02.md) 及夹具 README | UI-01 54→**61**、UI-02 24→**37**、BRW-01 82→**126**、UI-06 53、BRW-02 73（含 2026-12-29 修正）；新增 PC 截断/未截断/换行与宽度、手机完整名/不限行/无横滚/无重叠/SPA 更新、面板焦点/暂存/完成提交/取消丢弃/回显/遮罩/Esc/关闭、无 JS 禁用、320 布局、桌面表头不变、第二次缩窄后重开更多、行内 >2 动作菜单动作可见断言；移除旧「手机顶栏标题省略/两行」与「≤720 四列表头可点」断言 |
| 手机目录排序实现 | [`src/server/browse.rs`](../../../src/server/browse.rs)、[`web/src/islands/dirrows.ts`](../../../web/src/islands/dirrows.ts)、[`web/src/styles/m3.css`](../../../web/src/styles/m3.css)、[`m3-components.css`](../../../web/src/styles/m3-components.css) | 服务端输出吸顶工具栏 + 底部面板骨架（默认隐藏），排序按钮初始 `disabled`；`dirrows.ts` 单一 `{key, dir}` 状态机同时驱动桌面表头与手机面板/工具栏；`MobileSortSheet` 的 `pending` 暂存选择，点「完成」才提交并同步列表/工具栏/桌面 `aria-sort`，遮罩/关闭/Esc/>720 放弃暂存；负责焦点限制、完成回顶回焦、重开回显、不持久化；桌面初始 `aria-sort` 对齐 `ascending` |
| 更多菜单重绑修正 | [`web/src/islands/islandhead.ts`](../../../web/src/islands/islandhead.ts)、[`web/src/islands/more.ts`](../../../web/src/islands/more.ts) | `expand()` 在宽屏重绑时只隐藏外层 `.more-panel`，不再给内层动作槽 `.page-actions` 设 `hidden`；`more.ts` 打开时显式清除槽位 `hidden`。修复窄→宽→窄/二次缩窄后「更多」菜单为空；顺带修复行内 >2 动作菜单打开为空。UI-02 37、UI-06 53、BRW-02 73 全部通过 |
| 图标子集 | [`m3.css`](../../../web/src/styles/m3.css)、[`material-symbols-rounded-ui.woff2`](../../../assets/fonts/material-symbols-rounded-ui.woff2)、[`subset-material-symbols.py`](../../../tools/build-assets/subset-material-symbols.py)、[`UI-10.md`](../../../docs/features/ui/interaction/UI-10.md)、[`ui_10_assets.rs`](../../../tests/unit/ui/interaction/ui_10_assets.rs) | 新增 `swap_vert`；UI 子集 **63→64 个图标、55,568→56,532 字节**；同步选择器、字节/数量契约与 UI-10 规范；普通目录页仍只请求 UI 子集 |
| 上传服务端 | [`src/server/settings_ui/form.rs`](../../../src/server/settings_ui/form.rs)、[`global.rs`](../../../src/server/settings_ui/global.rs)、[`form_helpers.rs`](../../../src/server/settings_ui/form_helpers.rs)、[`page_form.rs`](../../../src/server/settings_ui/page_form.rs)、[`editor.rs`](../../../src/server/settings_ui/editor.rs)、[`save.rs`](../../../src/server/settings_ui/save.rs) | TLS 在 `resolve_tls_settings`、formatter 在全局保存合并路径/上传处校验双值；路径==当前已保存值→上传替换；不同新路径+文件→400 精确文案且不写文件/配置；TLS 两条加入 `settings_error_field`；已上传识别（`<实例>/tls/cert.pem|key.pem`、`<配置>/tools/<command>-*`，Windows `.exe`）；隐藏输入保留托管路径 + `data-uploaded="1"`；TLS 状态行区分双托管/混合；`action=save` JSON 增加 `uploaded`（只列本次上传字段）；配置/字段名/存储/校验/事务不变 |
| 上传前端 | [`settings-session.ts`](../../../web/src/islands/settings-session.ts)、[`settings-controller.ts`](../../../web/src/islands/settings-controller.ts)、[`settings.css`](../../../web/src/styles/settings.css) | 共享 `.path-picker` 三态；选文件清空并收起路径、移除恢复输入并聚焦、0 字节提示且不进入已选；`editableFields()`/基线/摘要/确认/无修改直接提交/失败重渲染按一格一项；确认值 `上传 {文件名}`/`已移除`/`（空）`；`tls_clear` 同时禁用芯片按钮且只算 1 项；`fieldLabel()` 去「路径」；9 行外层 `label`→`div` 保留 aria；≤560px 文件条换行；帮助/标题/按钮/占位/分组说明按批准的 32 项文案落实，删除全部「上传优先」表述 |
| 上传测试与规范 | [`set05.rs`](../../../tests/unit/settings/page/set05.rs)、[`set06.rs`](../../../tests/unit/settings/page/set06.rs)、[`set07.rs`](../../../tests/unit/settings/page/set07.rs)、[`set09.rs`](../../../tests/unit/settings/page/set09.rs)、[`set10.rs`](../../../tests/unit/settings/page/set10.rs)、[`_page-set06.mjs`](../../../tests/integration/settings/_page-set06.mjs)、[`_page-set07.mjs`](../../../tests/integration/settings/_page-set07.mjs)、[`_page-set09.mjs`](../../../tests/integration/settings/_page-set09.mjs)、[`_page-set10.mjs`](../../../tests/integration/settings/_page-set10.mjs)、[`config.mjs`](../../../tests/integration/settings/config.mjs)、[`format.mjs`](../../../tests/integration/plugins/format.mjs)、[`SET-01..10`](../../../docs/features/settings/)、[`PLG-10.md`](../../../docs/features/plugins/format/PLG-10.md)、[`README.md`](../../../README.md#L76) 及夹具 README | SET-03 49→**54**、SET-06 78→**110**、SET-09 45→**47**、SET-10 89→**105**、PLG-10 48→**49**；SET-01/02/04/05/07/08/11 保持全过；翻转旧边界「确认清单不列上传 TLS 文件」为列出；旧「路径+文件=上传生效」用例改双值 400/当前值替换；新增已上传回显、移除、0 字节、`tls_clear` 联动、保存后再保存不丢、确认清单含上传 |
| 上传契约/文档同步 | [`check-source-contracts.mjs`](../../../tests/check-source-contracts.mjs)、[`PLG-04.md`](../../../docs/features/plugins/host/PLG-04.md)、[`UI-11.md`](../../../docs/features/ui/interaction/UI-11.md) | 系统工具帮助新文案同步 1 行契约与 PLG-04 引用；UI-11 设置文案归属同步；帮助 TLS/系统工具条目更新 |
| 压缩包提示 | [`web/src/ui/loading.ts`](../../../web/src/ui/loading.ts#L318)、[`web/src/shell/app-shell.ts`](../../../web/src/shell/app-shell.ts#L92) | `extract` 场景文案改为「正在打开压缩包…」（场景名 `extract`、图标动画、服务端标记不变） |
| 压缩包帮助 | [`src/server/settings_help.rs`](../../../src/server/settings_help.rs#L129-L135) | `archive_cache_bytes` 含义/注意按实测生命周期重写：系统临时目录、最久未用自动清理、正常退出自动删除、改上限保存并重启生效且重启清空缓存；删除「缓存可随时清理」 |
| 压缩包测试/规范 | [`check-source-contracts.mjs`](../../../tests/check-source-contracts.mjs)、[`ui_11_copy.rs`](../../../tests/unit/ui/interaction/ui_11_copy.rs)、[`_interaction-07.mjs`](../../../tests/integration/ui/_interaction-07.mjs)、[`_interaction-12.mjs`](../../../tests/integration/ui/_interaction-12.mjs)、[`set09.rs`](../../../tests/unit/settings/page/set09.rs)、[`UI-07.md`](../../../docs/features/ui/interaction/UI-07.md)、[`UI-11.md`](../../../docs/features/ui/interaction/UI-11.md)、[`SET-09.md`](../../../docs/features/settings/page/SET-09.md)、[`UI-07/README.md`](../../../tests/fixtures/ui/interaction/UI-07/README.md) | 同步 loading 文案契约/单元/集成/规范/夹具；SET-09 单元新增帮助文案断言（临时目录/最久未用/正常退出自动删除/保存并重启/重启清空/不含“随时清理”）；规范补压缩包缓存帮助行为与分支行 |
| 功能树/总基线 | [`docs/features/README.md`](../../../docs/features/README.md)、[`CHANGELOG.md`](../../../CHANGELOG.md)、[`AGENTS.md`](../../../AGENTS.md) | `--write` 重建：93 功能点不变，分支行 1550→**1582**（含 2026-12-29 修正新增分支行）；最终基线在验收后回填 |
| 证据 | [`docs/testing/evidence/2026-12-28/tester-feedback-batch2/`](../evidence/2026-12-28/tester-feedback-batch2/) | 实现截图 43 张 + 实测 JSON/说明（title/dirsort、upload、archive、more-menu、本地实例） |

## 3. 行为说明（按用户可感知结果）

- **顶栏文件名**：电脑上标题真的被截断时，鼠标停在标题上会弹出一个深色气泡显示完整文件名（最多约 400px 宽、长名自动换行、放顶栏正下方）；标题没被截断时不会弹。手机上顶栏只留图标（高度仍 56px），完整文件名显示在顶栏正下方、独占一行并自然换行，再长也不省略、不横向滚动；`/` 根目录和错误页本来就没有顶栏文件名，保持原样。
- **手机目录排序**：手机（≤720）不再显示表头，改为列表顶部一条工具栏：左边常显「当前排序：名称 · 升序」，右边「排序」按钮；点开从底部弹出面板，选名称/大小/修改时间与升序/降序只在面板内暂存（更新选中态与方向说明），**点「完成」才生效**：列表重排、工具栏与桌面表头同步，面板收起并回到列表顶部；点遮罩、关闭或按 Esc 收起并放弃本次选择，焦点还给「排序」，重开面板回显上次已生效的排序。桌面表头和排序完全不变。无 JS 时显示默认顺序和禁用的「排序」按钮。
- **更多菜单**：手机页头的「更多」菜单在窗口缩放（包括先放大再缩回、或手机端再次改变宽度）后仍能正常展开并显示全部动作；行内动作超过 2 个时的「更多」菜单同样可见可点。
- **上传组件**：TLS 证书/私钥和 9 个格式化器统一成「一格只放一个值」：默认是路径框 +「上传文件」；选了文件就收起路径框，显示「已选：文件名」+「更换文件」+「移除」；保存后显示「已上传」，不再显示服务器内部托管路径；点「移除」回到空路径框。确认弹窗会列「上传 文件名」或「已移除」，按一格一项计数。若旧页面同时提交了新路径和文件，会收到明确错误而不是被悄悄覆盖；提交的路径等于当前已保存值时按上传替换。
- **压缩包**：无论冷解压还是缓存命中后重新列出大目录，加载提示都显示「正在打开压缩包…」；设置页「压缩包解压缓存上限」的 `?` 说明写清 4 GB 默认上限、先解压到系统临时目录、超上限自动清理最久未用、正常退出自动删除、改上限保存并重启后生效且重启会清空当前缓存。
- **说明**：缓存行为本轮未改（仍复用、仍 LRU、退出清空、崩溃残留 24h 后清），也没有新增加占用查看或清理按钮。

## 4. 环境

- macOS 27.2.1（arm64）；Rust 1.101.0；Node v22.22.3；Google Chrome 159.0.8154.113
- 真实 release 二进制：`target/release/mirador` = `/Users/hpy/.local/bin/mirador`，SHA-256
  `7c477b8ad030c8dd09d5a267812c9a4d8d1bbbd416c8ccd69503eeb3720784c1`（2026-12-29 修正后最终构建）
- 本地实例已用最终构建重启：`demo`（8000，PID 86127）、`multi`（8001，PID 86141），
  资产版本 `v=270205020053fd7a`。
- 证据夹具、配置目录、自签证书、上传文件、176.4 MB / 6001 条目 ZIP 与解压目录均在 `/tmp` 生成；
  未修改 `.logs/mirador-demo-config` 之外的用户配置，未写仓库运行数据。

## 5. 命令与结果

### 5.1 定向验证

| 命令 | 结果 |
|---|---|
| `npm --prefix web run typecheck` / `build:web` / `cargo fmt --all --check` / `cargo build --release --locked` | 全过 |
| `cargo test --locked --test unit_ui` | **76 passed**（73→76，新增标题/手机完整名/排序契约测试） |
| `cargo test --locked --test unit_browse` | **56 passed**（`brw_01` 断言行 120→124） |
| `cargo test --locked --test unit_settings` / `--test unit_plugins` | **60 passed / 1 ignored**（57→60，新增 3 个测试）/ **64 passed** |
| `node tests/run-feature.mjs BRW-01 BRW-02 UI-02 UI-06 --jobs 1`（2026-12-29 修正） | BRW-01 **126**、BRW-02 **73**、UI-02 **37**、UI-06 **53**；合计 289 passed / 0 failed（首轮 BRW-01 107、UI-02 36；修正新增 20 条断言，BRW-02 原 73 条中 1 条缺陷断言改为正常行为断言） |
| `node tests/run-feature.mjs UI-01 UI-02 UI-10 UI-13 BRW-01 --jobs 1`（首轮） | UI-01 **61**、UI-02 **36**、UI-10 **93**、UI-13 **62**、BRW-01 **107**；合计 359 passed / 0 failed |
| `node tests/run-feature.mjs SET-01 SET-02 SET-03 SET-04 SET-05 SET-06 SET-07 SET-08 SET-09 SET-10 SET-11 PLG-10 --jobs 1` | 701 passed / 0 failed（SET-03 54、SET-06 110、SET-09 47、SET-10 105、PLG-10 49，其余保持） |
| `node tests/run-feature.mjs UI-03 UI-12 BRW-03 BRW-04 BRW-09 MED-02 --jobs 1` | 25 / 29 / 98 / 52 / 166 / 97 全过（跨页面/导航/媒体回归） |
| `node tests/run-feature.mjs`（独立直写日志 `.logs/features-batch2-fixes.log`，2026-12-29 修正后） | **93 features / 9580 passed / 0 failed / 0 zero-assertions**（128.4s；首轮 9560） |
| `node tests/check-feature-map.mjs` | OK：13 大类 / 21 小类 / 93 功能点 / **1582** 分支行 / 93 集成场景（首轮 1580） |
| `node tests/check-source-contracts.mjs` | 通过（**465** 项） |
| `node tests/check-doc-links.mjs` | 通过（**2290** 链接，含本批报告、证据与 2026-12-29 修正说明） |
| `node tests/check-code-standards.mjs` | 通过（生产 **152** 文件、测试 **267** 文件、生产函数 **2172**；超限 0） |
| `node tests/check-css-baseline.mjs` / `check-js-baseline.mjs` | 15 个样式表 / chrome111；通过 |

### 5.2 全量验收

`bash tests/run-all.sh` → 退出码 0、输出 **`ALL LOCAL CHECKS PASSED`**
（web typecheck、fmt、clippy、Rust 单元、功能追踪、源码契约、文档链接、CSS/JS 基线、代码规模、
audit/deny、release 构建、功能集成、baseline-probe 111、源码性能、产物冒烟 7/7）。

首轮数字：Rust **584 passed / 0 failed / 1 ignored**；**93 features / 9560 assertions**；
**1580** 分支行；文档链接 **2277**；源码契约 **465**；CSS **15**；代码规模 生产 **152** 文件 /
测试 **267** 文件 / 生产函数 **2171**，超限 0；UI 图标子集 **64** 个图标 / **56,532** 字节。
2026-12-29 修正后最终数字：Rust **584 passed / 0 failed / 1 ignored**；**93 features / 9580 assertions**；
**1582** 分支行；文档链接 **2290**；源码契约 **465**；CSS **15**；代码规模 生产 **152** 文件 /
测试 **267** 文件 / 生产函数 **2172**，超限 0；UI 图标子集 **64** 个图标 / **56,532** 字节。
首轮全量两轮与修正后全量均一次通过，未新增加载等待或放宽断言；第一批后新增的稳定等待继续生效，未见偶发失败。

## 6. 证据

- 证据目录：[`docs/testing/evidence/2026-12-28/tester-feedback-batch2/`](../evidence/2026-12-28/tester-feedback-batch2/)
  （[README](../evidence/2026-12-28/tester-feedback-batch2/README.md)、
  [title-dirsort-README.md](../evidence/2026-12-28/tester-feedback-batch2/title-dirsort-README.md)、
  [upload-evidence.md](../evidence/2026-12-28/tester-feedback-batch2/upload-evidence.md)、
  `title-dirsort-measurements.json`、`upload-measurements.json`、`archive-copy-help.json`、
  `more-menu-rebind.json`、`live-fixes.json`）。
- 顶栏/手机目录：`title-*.png`（6 张）、`dirsort-*.png`（9 张）、本地实例 `live-*.png`（5 张：标题、排序、排序暂存/完成、更多重绑）。
- 更多菜单重绑修正：`more-menu-after-rebind-390.png`、`live-more-menu-after-rebind-360.png`、`more-menu-rebind.json`、`live-fixes.json`。
- 上传：`upload-01`～`upload-19` 共 19 张截图与 JSON 实测（含 400 响应、字段映射、配置/文件未变）。
- 压缩包：`archive-loading-cold-1280.png`、`archive-loading-warm-1280.png`、`archive-cache-help-1440.png`、`archive-copy-help.json`。

## 7. 过程中发现并修复的问题

1. **图标子集与 UI-10 契约**：手机排序按钮使用 `swap_vert`，原 UI 子集没有。已加入 `m3.css` 选择器并重建字体（63→64 图标、+964 字节），同步 `ui_10_assets.rs` 的字节/数量断言、`_interaction-10.mjs` 与 UI-10 规范；普通目录页仍不请求 5.4 MB 全量字体。
2. **通用 tooltip 抽取的回归**：把 roots 的 body 级浮层抽到 `web/src/ui/tooltip.ts`，roots 保留原有 `.roots-tooltip` 差异与行为；UI-13 62 断言、`_shell-13.mjs` 全过。
3. **手机标题旧断言**：旧测试要求 320/390 顶栏标题省略、宽度/重叠；改为「有当前项时顶栏无标题、完整名在当前项且不限行、无横滚/无重叠」，并补 SPA 导航后同步；根目录与错误页无当前项时保持无标题。
4. **旧上传语义测试翻转**：原有集成场景断言「同时提交路径+文件时上传优先」「确认清单不列上传 TLS 文件」「选择文件只改按钮文字」；按已批准方案改为双值 400 / 当前值回显替换、确认清单列出 `上传 文件名`/`已移除`、三态芯片与按钮；`tests/check-source-contracts.mjs` 与 PLG-04 中系统工具帮助引用文案同步 1 行。
5. **压缩包文案多处单一来源**：`loading.ts` 与 `app-shell.ts` 两处映射、源码契约、UI-11 文案单元、UI-07/UI-12 集成与规范/夹具、SET-09 帮助断言一起更新；保留场景名 `extract` 不变，避免服务端路由/空态/导航行为变化。
6. **全量功能汇总**：首轮两轮全量日志中的功能汇总均完整输出（93 features / 9560 passed / 0 failed），并由独立直写日志（`.logs/features-batch2.log`）复跑确认一致，未出现第一批的截断或偶发问题。
7. **更多菜单重绑后为空（2026-12-29 用户实测）**：窄→宽→窄或手机端再次改变宽度后，`islandhead.ts` 的 `expand()` 把内层动作槽 `.page-actions` 设成 `hidden`，而 `collapse()` 不清除；`more.ts` 只开关外层 `.more-panel`，于是菜单打开后 7 个动作高度为 0。修复：`expand()` 只隐藏外层 `.more-panel`（并重置 `aria-expanded`），清理时同样只动外层；`more.ts` 打开时显式清除槽位 `hidden`。UI-06 的 `recorded: narrow→wide→narrow...` 缺陷断言改为正常行为断言；UI-02 新增第二次缩窄后重开「更多」7 个动作可见的断言。顺带发现行内 >2 动作的 `.row-more` 菜单受同一 `more.ts` 槽位隐藏影响，修复后 BRW-02 的缺陷断言同步改为「菜单条目可见可点」。
8. **手机排序点选即生效（2026-12-29 用户实测）**：原实现点选面板项立即写共享状态并重排，用户期望点「完成」才生效。`MobileSortSheet` 新增 `pending` 暂存：点选只更新面板选中/方向说明；「完成」提交到共享状态并重排、同步工具栏与桌面 `aria-sort`、回顶、回焦；Esc/遮罩/关闭/>720 自动收起均放弃暂存并恢复面板回显。BRW-01 集成新增暂存、完成提交、Esc/遮罩/关闭丢弃与重开回显断言；规范/证据同步。
9. **证据采集与最终构建**：按用户实测反馈修正后重新构建（SHA-256 `7c477b8ad030c8dd09d5a267812c9a4d8d1bbbd416c8ccd69503eeb3720784c1`），并重新采集 title/dirsort、upload、archive、more-menu 与本地实例证据；`docs/testing/evidence/2026-12-28/tester-feedback-batch2/` 下 43 张截图与 JSON 均对应该构建。

## 8. 已知边界与未覆盖

- **手机完整名依赖面包屑当前项**：文件页（文档/源码）有 `.current`，完整名正常展示；`/` 目录根与错误页本来就没有顶栏标题、也没有当前项，不显示整行标题。无当前项但有顶栏标题的兜底组合当前无路由可达，仅由单元 CSS 契约覆盖。
- **PC 悬停提示仅 hover**：标题 `h1` 本身不可聚焦，未额外加键盘触发器；截断在 `pointerover` 时判定；气泡是视觉补充，不参与可访问名称；触屏与 ≤900 不挂载。
- **手机排序仅 ≤720**：721–900 仍是桌面表头；面板在视口 >720 时自动收起并放弃暂存选择；排序不持久化，刷新回默认「名称 · 升序」；无 JS 时无面板内容，只保留默认顺序与禁用按钮。
- **无 JS 集成断言方式**：真实浏览器阻断 `app.js` 会停在 app-shell 骨架，因此无 JS 断言使用 `?download=1` 跳过快路径并阻断 `app.js` 渲染完整 SSR 页；该方式已写入测试与证据，不是生产行为。
- **上传：非 JS/普通表单错误**：无 JS 时没有「移除」按钮入口；服务端校验错误重渲染会丢已选文件（既有边界）；0 字节提示仅客户端，服务端仍忽略空上传；已上传态选 0 字节保留托管值。
- **上传：双值错误定位**：TLS 两条按方案映射到 `tls_cert_path`/`tls_key_path` 可定位；全局格式化器双值 400 按批准方案不定位到具体行（仅错误提示）。
- **上传：平台与布局**：Windows `.exe` 托管路径识别按代码实现，本地 macOS 未在 Windows 实机运行；320px 设置页卡片内既有列宽溢出非本次引入，文件条自身在 ≤560px 换行且不超出 picker；`tls_clear` 原地 JSON 保存不重渲染服务端状态行/芯片（沿用既有原地保存行为），刷新后正确。
- **压缩包**：本轮只改提示与帮助，不改缓存/解压/清理逻辑；没有占用查看或清理按钮；大压缩包列表（6001 行）热进入仍需约 1s 重新列出/渲染，属于后续独立性能项；加密归档的 UI 加载未在本轮单独实测；`--verbose` 仍无缓存命中/解压日志。
- **UI 子集构建**：`subset-material-symbols.py` 对 `format_list_bulleted` 的选择器提示是既有边界，不影响 64 图标子集构建。

## 9. 后续建议

1. 大压缩包目录页重渲染约 1s 的体验可作为独立性能项评审（目录条目类型缓存/并发分类等），不混入文案修复。
2. 各设置页在 320px 的卡片列宽溢出为既有布局问题，可单独立项修表单栅格。
3. 若后续希望手机/PC 顶栏标题都支持键盘查看完整名，可把 PC 提示升级为可聚焦触发器；当前按已确认方案只做 hover。
4. 上传组件已按“一格一值”收敛；如未来需要无 JS 下移除/错误保留已选文件，可再评估表单级降级，不在本轮范围。

## 10. 2026-12-29 用户实测反馈修正

用户启动本地实例实际使用后反馈两处，已修复并重新验收：

1. **手机「更多」点开后没有展开**：根因是 `islandhead.ts` 把内层动作槽 `.page-actions` 当成外层面板，在窄/宽重绑时给它设了 `hidden`；用户先在宽屏打开再缩窄或手机端再次改变宽度后，`.more-panel` 能打开但 7 个动作高度为 0。修复为 `expand()` 只关闭外层 `.more-panel`，`more.ts` 打开时清除槽位 `hidden`。现有 `UI-06` 的缺陷断言翻转为正常行为断言，`UI-02` 新增第二次缩窄（360px）后重开「更多」断言；行内 >2 动作的 `.row-more` 菜单受同一处修复，`BRW-02` 缺陷断言同步翻转。证据：`more-menu-after-rebind-390.png`（面板 150×332、7 个可见动作、槽位 `hidden=false`）、`live-more-menu-after-rebind-360.png`（8001 本地实例）、`more-menu-rebind.json`、`live-fixes.json`。
2. **手机目录排序没点「完成」就已经生效**：`MobileSortSheet` 改为 `pending` 暂存，点选只更新面板选中态和方向说明；点「完成」才提交并重排、同步工具栏与桌面 `aria-sort`、面板收起、列表回顶、焦点回「排序」；Esc/遮罩/关闭/>720 收起时放弃暂存，列表、工具栏、`aria-sort` 和重开回显保持上次已生效排序。`_directory-01.mjs` 新增暂存不改状态、完成提交、Esc/遮罩/关闭丢弃、重开回显与 320px 暂存/完成断言；BRW-01 规范、标题/排序证据与说明同步更新（`pendingSizeDesc390`、`done390`、`esc390`、`reopenAfterEsc390`、`scrim390`、`closeButton390`、`pendingTimeDesc320`；本地实例 `live-dirsort-pending-390.png` / `live-dirsort-done-390.png` / `live-fixes.json`）。

修正后验证：定向 `BRW-01 BRW-02 UI-02 UI-06` 289 passed / 0 failed（BRW-01 126、BRW-02 73、UI-02 37、UI-06 53）；独立功能套件 **93 features / 9580 passed / 0 failed**；`bash tests/run-all.sh` 退出码 0 / `ALL LOCAL CHECKS PASSED`。最终数字见 §5.2。本地 `demo`（8000，PID 86127）与 `multi`（8001，PID 86141）已重启到修正后构建，资产版本 `v=270205020053fd7a`。
