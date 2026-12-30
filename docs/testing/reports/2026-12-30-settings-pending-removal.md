# 2026-12-30 设置页「已保存待重启」移除与旧设计语义审计

## 范围与用户需求

用户指出：改成运行单元后，`run` 启动时会把配置固化到该运行单元的 `settings.toml`；设置页中的「已保存待重启」卡（尤其是 `--port 0` 时显示「监听端口 0」）没有意义，要求移除；同时检查页面、规范、测试中是否还有旧配置/旧 Profile 设计遗留的“修改了哪些选项”“保存未生效/待重启”等语义。

本次移除采用用户确认的原型与文案清单：删除整个「已保存待重启」区块，不新增界面文案。未提交、未推送。

## 已实施：移除「已保存待重启」

- 删除 `src/server/settings_runtime.rs` 的 `saved_status_section`、`saved_root_rows`、`saved_roots_equal` 与 `has_saved` 判断；`runtime_status_html` 固定单列，只显示当前运行的监听端口与根目录。
- 删除 `editor.rs` 的 `has_saved` 传参；`settings-saved-root*` / `settings-saved-main-port` 不再生成。
- 「运行状态」卡始终只显示运行值；保存但不重启时，表单回显已保存值，运行卡保持运行值，页面不再出现待重启区块。
- 同步 SET-05、SET-11 规范、夹具 README、单元与集成断言：保留 save-only 写配置、运行服务不变、表单回显、保存并重启、确认弹窗与运行卡展示覆盖；把待重启卡断言改为负向断言。
- 前端“已修改 N 项”分组摘要与确认弹窗修改清单未改（见下方审计）。

## 旧设计语义审计

| 项 | 位置/证据 | 结论 | 本次处理 |
|---|---|---|---|
| 「已保存待重启」卡、`settings-saved-root*`、`settings-saved-main-port` | `settings_runtime.rs`；SET-05/SET-11；单元/集成测试 | 旧运行状态双栏语义，`--port 0` 会误报；与用户确认移除 | **已移除** |
| 自动端口 `port=0` 在表单中回显实际绑定端口、并以实际端口作为基线 | `settings_runtime.rs::displayed_port`（旧 #199「实际端口作为基线」）；`settings_help.rs` 端口备注「页面显示实际绑定的端口」 | **遗留问题**：保存值 `0`（自动）与表单显示的实际端口不一致；用户不改端口直接保存会把自动分配端口固化成固定端口。运行状态卡已显示实际端口 | **本次未改**（涉及 help 文案与行为，需另行确认） |
| 自定义 host 下拉项文案「当前命令行值（{host}）」 | `settings_ui/page_form.rs` | **遗留措辞**：host 可能来自已保存配置而非命令行；旧“命令行值”模型残留 | **本次未改**（涉及界面文案，需审核） |
| 分组摘要「已修改 N 项」与确认弹窗修改清单 | `web/src/islands/settings-fields.ts`、`settings-session.ts`、`settings-controller.ts`；SET-08、UI-11 | **仍适用**：比较的是“当前表单编辑”与“当前已保存基线”，只用于保存前确认本次将写入的差异，不是旧“运行值 vs 保存值”的待重启语义 | 保留 |
| 确认弹窗描述「确认后立即写入运行单元配置。」/「共 N 项配置将写入运行单元配置，确认后立即保存。」 | `settings-session.ts`、`page_form.rs`；SET-08/UI-11 | **仍适用**：准确描述保存动作；与是否重启无关 | 保留 |
| TLS 区域「当前监听：HTTP。TLS 配置已保存，重启后切换为 HTTPS。」及移除反向状态 | `page_form.rs::tls_editor_state`；SET-10 | **仍适用**：用户所述唯一合法“已保存未生效”状态——保存 TLS 但未重启；需要保留以说明当前监听协议 | 保留 |
| 根目录帮助「保存后写入运行单元配置；当前运行不改根目录。重启后按新的根目录列表生效」 | `settings_help.rs`；SET-11 | **仍适用**：描述 save-only 与保存并重启的真实差异 | 保留 |
| 全局页「保存不影响正在运行的实例，重启后生效。」 | `settings_ui/global/page.rs`；SET-06 | **仍适用**：全局设置保存后需重启运行实例 | 保留 |
| 保存 / 保存并重启、确认弹窗、`设置已保存。` flash | SET-05/08/UI-11 | **仍适用**：保存写入配置，保存并重启才应用运行态变更；flash 只表示保存成功 | 保留 |
| 内部 `profile` / `.settings-profile-*` 命名 | `RuntimeRecord.profile`、CSS class 等 | 内部命名，用户界面不显示；本次不做大范围重命名 | 不变 |
| 旧「当前运行 / 已保存」双栏标题、空栏「尚未保存」脚注 | 历史 #239 已移除；当前仅剩条件待重启卡 | #239 已精简；本次把最后残留的待重启卡移除，页面不再出现“当前运行/已保存”对比标题 | 已随本次完成 |

### 审计结论

本次已清除页面中“运行值 vs 保存值”的待重启展示。仍适用于新模型的语义只有：

1. 保存前确认（“已修改 N 项”/修改清单）——描述尚未写入表单差异；
2. 保存但不重启后的未生效状态——TLS 的「当前监听：…」、根目录帮助与全局设置“重启后生效”说明；
3. 保存并重启——应用保存配置的显式动作。

仍发现两处旧设计遗留，建议后续单独确认：

1. **自动端口回显/基线**：`port=0` 时表单显示实际端口，保存会固化成固定端口；建议表单显示保存值 `0` 并在端口帮助改为「0 表示自动分配端口；实际端口见『运行状态』」，同时调整 `displayed_port` 与测试。
2. **自定义 host 文案**：把「当前命令行值（{host}）」改为「自定义（{host}）」或「当前值（{host}）」，避免暗示来自命令行。

两项都涉及界面文案与行为，未在本次擅自修改。

## 功能与测试映射

| 功能点 | 变化 | 规范/夹具 | 单元/集成 |
|---|---|---|---|
| SET-05 | 运行状态卡单列；不再渲染待重启卡；保存后表单回显 | [`SET-05`](../../features/settings/page/SET-05.md) / [`README`](../../../tests/fixtures/settings/page/SET-05/README.md) | `set05.rs`（`runtime_card_and_saved_root_after_save_only` 等）；`_page-set05.mjs` |
| SET-11 | 根列表保存后运行卡与表单分离，不再显示待重启卡 | [`SET-11`](../../features/settings/page/SET-11.md) / [`README`](../../../tests/fixtures/settings/page/SET-11/README.md) | `set11.rs`（`save_only_persists_ordered_roots_without_pending_card`）；`_page-set11.mjs` |
| SET-08 / UI-11 | 确认弹窗修改清单语义保留，未改行为 | 对应规范 | 既有断言全部通过 |

## 环境

- OS：macOS 27.2.1；Rust `1.101.0`；Node `v22.22.3`；Chrome `HeadlessChrome/159.0.0.0`（本地 `.chrome-for-testing`）。

## 命令与结果

- 定向：`node tests/run-feature.mjs SET-05 SET-11 SET-08 --jobs 1` → **257 passed / 0 failed**（SET-05 116、SET-11 66、SET-08 75）。
- 单元：`cargo test --test unit_settings` → **79 passed / 1 ignored**。
- 全量：`bash tests/run-all.sh` → **`ALL LOCAL CHECKS PASSED`（`EXIT:0`）**；Rust **626 passed / 0 failed / 1 ignored**；功能 **93**、断言 **10444**；分支行 **1612**；源码契约 **67**；文档链接 **2595**；代码规模 生产文件 **195** / 测试文件 **289** / 生产函数 **2384**，超限 0。

## 证据

- 原型：[`prototype/01-current-with-pending.png`](../evidence/2026-12-30/settings-pending-removal/prototype/01-current-with-pending.png)（当前）与 [`prototype/02-proposed-without-pending-card.png`](../evidence/2026-12-30/settings-pending-removal/prototype/02-proposed-without-pending-card.png)（拟议）
- 实现后截图：[`implementation/01-runtime-card-after-removal.png`](../evidence/2026-12-30/settings-pending-removal/implementation/01-runtime-card-after-removal.png)
- 文案清单：[`copy-checklist.md`](../evidence/2026-12-30/settings-pending-removal/copy-checklist.md)
- 证据说明：[`README.md`](../evidence/2026-12-30/settings-pending-removal/README.md)

## 已知边界与后续

- 本次只删除「已保存待重启」卡；保存但不重启的 TLS 未生效状态、根目录/全局设置的重启说明保留，因为它们描述的是用户所述唯一合法“已保存未生效”状态。
- 自动端口回显与自定义 host 文案两处遗留如上，建议下一批确认后处理。
- 不涉及设置页布局以外的页面、导航或主站功能。
