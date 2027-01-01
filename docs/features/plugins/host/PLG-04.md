---
id: PLG-04
fixture: tests/fixtures/plugins/host/PLG-04
unit: tests/unit_plugins.rs::host::plg_04_switches_scope_cards
integration: tests/integration/plugins/host.mjs
---

# PLG-04 插件开关、作用域、设置页卡片与诊断

## 行为

插件开关以运行单元为单位保存在该单元 `settings.toml` 的 `[plugins]` 表（`<id> = false` 表示关闭；缺省或 `true` 表示启用）。宿主启动时把该表作为 `overrides` 传给 `PluginHost::load`；核心能力记录不可关闭，`false` 被忽略并写入诊断并在设置页诊断区展示。旧 `ext-*` 内置功能覆盖（`ext-markdown`、`ext-appearance`、`ext-navigation` 等）被忽略：这些功能已不是插件、始终启用，不产生记录/卡片/诊断，也不改变页面行为。

保存设置时设置页收集 `plugin:<id>` 复选框：非核心勾选则从 `[plugins]` 移除，未勾选则写入 `false`；核心能力没有复选框（显示「始终启用」锁标记）。现在只有格式化器是可勾选的非核心插件：`format-prettier`、`format-prettier-java`、系统格式化工具（`format-system-*`）与外部 manifest；`plugin:<id>` 只对应这些 id。共享配置目录下的全局 `plugins.toml` 保存 `[formatter_paths]` 与 `format_max_upload_bytes`（见 PLG-10）；旧版本可能留下的 `[plugins]` 表已废弃：`load_plugin_config()` 读取时像未知顶层键一样静默忽略（不产生诊断；含非法值类型也不影响整份配置解析），不进入 `PluginConfig`、不参与宿主组合，全局保存按新形状写回并清理该表。宿主只使用运行单元 `settings.toml` 的 `[plugins]` overrides。运行单元设置页只编辑开关，不显示 `formatter_path_*` 输入与上传控件；全局设置页只编辑路径与上传上限，不显示插件开关。共享配置的读取、诊断、原始字节 revision、暂存/提交与上传上限校验归 SET-02/03；PLG-04 只拥有宿主组合侧：旧 `[plugins]` 被静默忽略、显式 `overrides` 生效、`formatter_paths` 生效。

设置页 `#settings-plugins` 是折叠区，摘要副标题为「核心能力与可选格式化器」，内含两个嵌套折叠组：核心能力（6 项，全部「始终启用」）与格式化器（2 个 Prettier + 9 个系统工具 + 外部 manifest）。**不再有「内容与预览」「界面与工具」插件分组或 12 个 `ext-*` 卡片/帮助。** 每张卡片带 `?` 帮助（`aria-controls` 指向 `role="dialog"` 的隐藏面板、含默认/建议/说明）；核心卡片无开关、显示「始终启用」锁标记；格式化器卡片使用紧凑样式：标题/类型、开关（可见文本为空，`aria-label="启用插件 <名称>"`）、失败告警（仅启用但未激活时）、`?` 帮助与 id，不显示状态 chip、通用原因段落或 `plugin-config-state` 徽标。当前组合中核心依赖始终满足、活动卡片不显示状态 chip，也不渲染依赖 chips 或 `is-off`/`is-missing` 依赖提示；依赖容器 hook 仍保留在模板与跨层契约中供防御与扩展使用。核心 6 项帮助与格式化器帮助保留；12 个 `ext-*` 帮助条目已删除。

共享配置目录下全局 `plugins.toml` 的保存会按原始字节 SHA-256 revision 校验，`prepare_plugin_config_update` 持锁暂存、`update_plugin_config` 提交，陈旧 revision 返回「插件配置已被其他实例修改，请刷新设置页后重试」，插件路径只接受受支持命令且非空、绝对、无换行/NUL 的路径；这些配置读写与校验契约归 SET-03，PLG-04 只验证宿主组合结果（`formatter_paths` 生效、旧 `[plugins]` 被静默忽略）。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 运行单元开关 | 单元 A 关闭 `format-prettier`，单元 B 不关闭 | A：无内建 Prettier Provider（系统工具/外部工具仍可用）；B：Prettier 正常；两单元共享配置目录互不影响 | 单元 + 集成 |
| A/B 隔离 | 两个 `settings.toml` 分别保存不同 `[plugins]` | 各自宿主读取自己的表；保存只写当前单元文件 | 单元 + 集成 |
| 旧 `ext-*` 覆盖忽略 | 覆盖表写 `ext-markdown=false`/`ext-media=false`/`ext-appearance=false` | 不产生插件记录/卡片/诊断/能力；内置功能行为不变；设置页无对应开关（单元由 PLG-01 覆盖，页面常开由 PLG-02/04 集成覆盖） | 单元 + 集成 |
| 核心不可关 | `core-fs = false` | 记录 Active、诊断「核心插件 core-fs 不可关闭，已忽略配置」；设置页核心卡片无开关、显示始终启用；目录仍可浏览 | 单元 + 集成 |
| 卡片与诊断 | 关闭 `format-prettier`、缺 PATH 工具、坏 manifest、有效 manifest | 格式化器卡片显示禁用/告警/启用状态且无状态 chip/依赖 chips；缺失系统工具卡片显示「系统无法找到 …」；诊断区列出解析失败；插件目录展示；核心与格式化器卡片均有 `?` 帮助；无内容/界面插件卡片、依赖 off/missing 为 0 | 集成 |
| 旧全局 `[plugins]` | `plugins.toml` 写 `format-prettier=false` 或 `ext-media=false`，单元无覆盖 | 宿主只消费运行单元 overrides，格式化器/内置功能仍按默认启用；设置页开关保持默认；运行单元设置页不显示旧表诊断；运行不重写文件 | 单元（PLG-04 宿主组合：旧表静默忽略、显式 overrides 生效、`formatter_paths` 生效）+ 集成（页面无旧表诊断；配置读取/清理/revision 归 SET-03） |
| 全局保存与 revision | 更新路径/上传上限、陈旧或缺失 revision | 新 revision 写入；陈旧 revision 拒绝且闭包不执行；未知命令路径诊断；保存写出新形状（不含 `[plugins]`），旧表被清理 | 单元（SET-02/03；PLG-04 单元验证共享保存后旧表消失）+ 集成（SET-03；见 PLG-10） |
| 保存后重启 | 设置页关闭 `format-prettier` 并保存重启 | 重启后新宿主不再提供 Prettier Provider；源码页格式化入口按剩余候选链回退/隐藏；开关保持关闭（格式化器卡片按现行样式不显示状态 chip/原因） | 集成 |
| in-place 保存滞后 | 只保存不重启 | `settings.toml` 与刷新后的开关状态更新；主进程与设置进程宿主仍为启动时状态；卡片状态/原因/告警不更新，直到重启 | 集成 |
| 设置进程 PATH 差异 | 主进程 PATH 有 `rustfmt`，`settings-link` 调用方 PATH 为空 | 主进程源码页有格式化入口；设置页系统工具卡片告警「系统无法找到 rustfmt」；同一 PATH 启动的设置页无该告警 | 集成 |
| 帮助与布局契约 | 渲染设置页 HTML | 每个卡片都有触发按钮与隐藏 `role=dialog` 面板；插件嵌套组顺序固定为 核心能力 → 格式化器；摘要副标题「核心能力与可选格式化器」；无 `ext-*` 卡片、无「内容与预览」「界面与工具」插件分组、无被删帮助；运行单元页无 `formatter_path_*` | 集成 |

## 验证映射

- 夹具：[`tests/fixtures/plugins/host/PLG-04/README.md`](../../../../tests/fixtures/plugins/host/PLG-04/README.md)（`demo.rs`、`data.json`、`demo.md`、`pixel.png`；多单元配置、manifest 与假工具在临时目录生成）。
- 单元测试：`tests/unit_plugins.rs::host::plg_04_switches_scope_cards`（`tests/unit/plugins/host/plg_04_switches_scope_cards.rs`）：运行单元设置文件往返与 A/B 作用域隔离、格式化器覆盖只影响自身宿主、旧 `ext-*` 覆盖被忽略、共享旧 `[plugins]` 被静默忽略（不产生诊断）、显式运行单元 overrides 仍生效、共享保存后旧表消失、共享 `formatter_paths` 生效。首次保存默认 `format_max_upload_bytes = "256M"` 与陈旧 revision 完整文案/闭包不执行由 SET-03 固定；设置页字段/保存/通用帮助结构由 SET-05/06/09 与 UI-11 行为测试覆盖。`plugins.toml` 的读取/诊断/原始字节 revision/暂存/提交/上传上限校验由 SET-02/03 单元与集成覆盖（见 SET-03）。
- 集成测试：`tests/integration/plugins/host.mjs` 的 `PLG-04`：真实二进制 + 真实 Chrome 验证 A/B 隔离、卡片结构/诊断/帮助（核心 + 格式化器两组）、旧 `ext-*` 覆盖无效果、旧共享 `[plugins]` 静默忽略（页面不显示旧表诊断）且运行不重写文件、in-place 保存滞后、保存并重启、设置进程 PATH 差异。
- 跨层契约：[`tests/check-source-contracts.mjs`](../../../../tests/check-source-contracts.mjs) 的 PLG-04 组（A7 收敛后 3 项）只保留内置 prettier 插件 id（`format-prettier`/`format-prettier-java`，稳定开关键）与两条集成未直接覆盖的用户可见帮助文案（系统工具帮助「找不到可执行文件时不生效」、依赖诊断「未声明的能力」）。插件卡片/开关/依赖/分组/诊断 hook 与固定文案（`data-plugin-id`、`plugin-card`/`is-core`、`plugin-switch`、`plugin-locked`、`plugin-name`、`plugin-id`、`plugin-status`/`plugin-kind`、`plugin-deps`/`plugin-dep{off}`/`is-off`/`data-tip`、`fmt-card-alert`、`plugin-reason`、`plugin-diagnostics`、`plugin-group-title`、「启用插件」「始终启用」「缺少依赖」「插件目录」「核心能力与可选格式化器」「插件配置中已关闭」「核心插件 {} 不可关闭，已忽略配置」「初始化失败」）由 PLG-04 集成（`host.mjs` 卡片快照、核心锁定、分组顺序、诊断、帮助触发器/面板）与设置页单元/集成真实渲染断言覆盖；旧 `ext-*` 卡片/分组、`format-`/`format-system-`/`plugin.` 前缀实现、帮助表结构与私有 helper 不再作为源码契约。
- 实现入口：[`src/domain/plugin/config.rs`](../../../../src/domain/plugin/config.rs)、[`src/http/settings_ui/plugins.rs`](../../../../src/http/settings_ui/plugins.rs)、[`src/http/settings_ui/save.rs`](../../../../src/http/settings_ui/save.rs)、[`src/http/settings_ui/global/mod.rs`](../../../../src/http/settings_ui/global/mod.rs)（facade + `global/*` 子模块）、[`src/http/settings_help.rs`](../../../../src/http/settings_help.rs)、[`web/src/islands/settings-controller.ts`](../../../../web/src/islands/settings-controller.ts)。

## 实现入口

- `PluginHost::load(&effective.plugins)`：主进程与设置进程各自在启动时组合一次宿主。
- `settings_ui/save.rs`：`plugins_form` 收集复选框、写 `settings.toml`；`apply_saved_snapshot` 更新设置进程快照。
- `settings_ui/plugins.rs`：`plugin_summary_html`、`plugin_group_html`、`plugin_card_html`、`FormatterCard`、`plugin_deps_html`、`formatter_paths_from_form`；`plugin_summary_html` 只生成核心能力与格式化器两组。
- `settings_ui/global/*`（页面/提交/保存/流式）与 `global_tx.rs`：全局路径/上传上限保存、`tools/` 上传与 revision；`PluginConfigError::{RevisionConflict,Other}` typed 409/500。
- `web/src/islands/settings-controller.ts`：保存/重启确认、revision 刷新、in-place 成功 toast；`global-settings-controller.ts` 负责全局格式化器路径、上传上限与工具上传。

## 行为边界/非目标

- **in-place 保存后宿主状态滞后**：`设置页保存`（不重启）会更新 `settings.toml`、设置进程快照中的 `plugins` 覆盖与 revision，因此刷新设置页时开关勾选状态是新的；但主进程与设置进程的 `PluginHost` 都是启动时构建的，页面行为、卡片状态 chip 与告警要等「保存并重启」后才更新。格式化器卡片不显示状态 chip/原因，禁用后只表现为开关未勾选；运行中的格式化行为仍使用旧宿主，直到重启。旧 `ext-*` 覆盖无对应卡片，不会显示也不影响行为。
- **旧共享 `[plugins]` 表已废弃（D13；2026-12-30 起静默忽略）**：`plugins.toml` 的 `[plugins]` 不再进入 `PluginConfig`、不参与宿主组合，也不在任何全局保存中保留；读取时被静默忽略（不产生诊断），运行单元设置页不展示旧表诊断，全局保存后旧表被清理。`PluginHost::load` 只接收运行单元 `settings.toml` 的覆盖表，设置页也没有编辑共享开关的入口。PLG-04 单元断言旧 `[plugins]` 被静默忽略（零诊断）、显式 overrides 生效、共享保存后旧表消失、`formatter_paths` 生效；文件读取诊断、revision/暂存/提交与上传上限校验归 SET-02/03。
- **设置进程 PATH 与主进程可能不同**：`settings-link` 启动的设置进程继承调用者的环境；测试/运行中主进程与 `settings-link` 调用方的 PATH 不一致时，设置页系统工具卡片（Active/告警）反映设置进程的 PATH，而源码页/`/_format` 行为反映主进程 PATH。启动设置进程时会重新探测一次工具。
- **保存并重启**：`restart_process` 通过 `exec()` 复用进程映像，因此新运行记录可能沿用相同 pid 但使用新的 runtime code；设置链接失效并跳转到 `?__mirador=settings` 过期页，需要重新 `settings-link`。自动化轮询新 runtime code 与主页面状态，而不依赖固定 sleep。
- 设置页没有独立的「重启」免确认路径：无改动时点击保存/重启会直接提交；有改动则打开确认弹窗。核心插件覆盖写入 `[plugins]` 会被忽略并产生诊断，文件里仍保留该键；旧 `ext-*` 键同样保留但不产生诊断。
- 运行单元设置页始终有插件、资源限制等分区，不显示全局 `formatter_path_*`/上传控件；全局设置页不显示运行单元字段。字段映射现状见 PLG-10。
- **静态源码契约边界**：插件卡片/帮助/诊断的可见 hook 与固定文案由 PLG-04 集成与设置页单元的真实渲染断言覆盖，源码契约只保留稳定插件 id 与上述两条帮助文案；通用帮助结构（`settings-help-*`/`data-help-trigger`/`aria-haspopup`/`field-help__facts`）由 SET-09 行为测试覆盖，设置页字段/保存与共享配置读写由 SET-05/06/09、SET-02/03 拥有；`PLUGIN_HELP`、`plugin_help`、`is_format_plugin`、`prepare_global_plugins`、`formatter_paths_from_form` 等表/私有函数名与实现位置不再锁定。
