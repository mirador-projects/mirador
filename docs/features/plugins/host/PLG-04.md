---
id: PLG-04
fixture: tests/fixtures/plugins/host/PLG-04
unit: tests/unit_plugins.rs::host::plg_04_switches_scope_cards
integration: tests/integration/plugins/host.mjs
---

# PLG-04 插件开关、作用域、设置页卡片与诊断

## 行为

插件开关以运行单元为单位保存在该单元 `settings.toml` 的 `[plugins]` 表（`<id> = false` 表示关闭；缺省或 `true` 表示启用）。宿主启动时把该表作为 `overrides` 传给 `PluginHost::load`；核心插件不可关闭，`false` 被忽略并写入诊断并在设置页诊断区展示。保存设置时设置页收集 `plugin:<id>` 复选框：非核心勾选则从 `[plugins]` 移除，未勾选则写入 `false`；核心插件没有复选框（显示「始终启用」锁标记）。

共享配置目录下的全局 `plugins.toml` 保存 `[formatter_paths]` 与 `[formatter_max_upload_bytes]`（见 PLG-10），其 `[plugins]` 表当前会被 `load_plugin_config()` 读入 `PluginConfig.overrides` 并在全局保存时原样保留，但**不参与宿主组合**——宿主只使用运行单元的 `overrides`。运行单元设置页只编辑开关，不显示 `formatter_path_*` 输入与上传控件；全局设置页只编辑路径与上传上限，不显示插件开关。

设置页 `#settings-plugins` 是折叠区，内含三个嵌套折叠组：核心能力（6 项，全部「始终启用」）、内容与预览（7 个 `ext-*`）、格式化器（2 个 Prettier + 9 个系统工具 + 外部 manifest）。每张卡片带 `?` 帮助（`aria-controls` 指向 `role="dialog"` 的隐藏面板、含默认/建议/说明）；非核心卡片有开关（可见文本为空，`aria-label="启用插件 <名称>"`）并显示状态 chip（Active 不显示）、原因、依赖 chips 与依赖说明 tooltip；格式化器卡片使用紧凑样式：标题/类型、开关、失败告警（仅启用但未激活时）、`?` 帮助与 id，不显示状态 chip、通用原因段落或 `plugin-config-state` 徽标。

共享配置目录下全局 `plugins.toml` 的保存会按 revision 校验（SHA-256）；`prepare_plugin_config_update` 持锁暂存、`update_plugin_config` 提交；陈旧 revision 返回「插件配置已被其他实例修改，请刷新设置页后重试」。插件路径只接受受支持命令且非空、绝对、无换行/NUL 的路径。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 运行单元开关 | 单元 A 关闭 `format-prettier`/`ext-markdown`，单元 B 不关闭 | A：无 Prettier provider、Markdown 原字节、高亮仍在；B：Prettier 与 Markdown 正常；两单元共享配置目录互不影响 | 单元 + 集成 |
| A/B 隔离 | 两个 `settings.toml` 分别保存不同 `[plugins]` | 各自宿主读取自己的表；保存只写当前单元文件 | 单元 + 集成 |
| 核心不可关 | `core-fs = false` | 记录 Active、诊断「核心插件 core-fs 不可关闭，已忽略配置」；设置页核心卡片无开关、显示始终启用；目录仍可浏览 | 单元 + 集成 |
| 卡片与诊断 | 关闭 markdown、缺 PATH 工具、坏 manifest、有效 manifest | 非核心卡片显示「已禁用」+ 原因；export 卡片 Blocked 且依赖 chip `is-off`、tooltip 说明；缺失系统工具卡片显示告警「系统无法找到 …」；诊断区列出解析失败；插件目录展示；每卡有 `?` 帮助 | 集成 + 静态契约单元 |
| 全局 `[plugins]` | `plugins.toml` 写 `ext-media=false`，单元无覆盖 | 媒体插件仍 Active/目录仍有 `data-media`；设置页开关仍勾选；文件保留该键 | 单元 + 集成 |
| 全局保存与 revision | 更新路径/上传上限、陈旧或缺失 revision | 新 revision 写入；陈旧 revision 拒绝且闭包不执行；未知命令路径诊断；`[plugins]` 保留 | 单元 + 集成（见 PLG-10） |
| 保存后重启 | 设置页关闭 `format-prettier`/`ext-highlight` 并保存重启 | 重启后新宿主不再提供 Prettier provider；高亮资源消失；开关与「已禁用」状态保持 | 集成 |
| in-place 保存滞后 | 只保存不重启 | `settings.toml` 与刷新后的开关状态更新；主进程与设置进程宿主仍为启动时状态；卡片状态/原因/告警不更新，直到重启 | 集成 |
| 设置进程 PATH 差异 | 主进程 PATH 有 `rustfmt`，`settings-link` 调用方 PATH 为空 | 主进程源码页有格式化入口；设置页系统工具卡片告警「系统无法找到 rustfmt」；同一 PATH 启动的设置页无该告警 | 集成 |
| 帮助与布局契约 | 渲染设置页 HTML | 每个卡片都有触发按钮与隐藏 `role=dialog` 面板；核心组/内容组/格式化器组顺序固定；运行单元页无 `formatter_path_*` | 单元 + 集成 |

## 验证映射

- 夹具：[`tests/fixtures/plugins/host/PLG-04/README.md`](../../../../tests/fixtures/plugins/host/PLG-04/README.md)（`demo.rs`、`data.json`、`demo.md`、`plain.txt`、`pixel.png`；多单元配置、manifest 与假工具在临时目录生成）。
- 单元测试：`tests/unit_plugins.rs::host::plg_04_switches_scope_cards`（`tests/unit/plugins/host/plg_04_switches_scope_cards.rs`）：设置文件往返与单元作用域、开关组合、全局 `[plugins]` 保留但不组合、revision 冲突与暂存/提交、上传上限校验、卡片/帮助/字段映射静态契约。
- 集成测试：`tests/integration/plugins/host.mjs` 的 `PLG-04`：真实二进制 + 真实 Chrome 验证 A/B 隔离、卡片结构/诊断/帮助、in-place 保存滞后、保存并重启、设置进程 PATH 差异。
- 实现入口：[`src/plugin/config.rs`](../../../../src/plugin/config.rs)、[`src/server/settings_ui/plugins.rs`](../../../../src/server/settings_ui/plugins.rs)、[`src/server/settings_ui/save.rs`](../../../../src/server/settings_ui/save.rs)、[`src/server/settings_ui/global.rs`](../../../../src/server/settings_ui/global.rs)、[`src/server/settings_help.rs`](../../../../src/server/settings_help.rs)、[`web/src/islands/settings-controller.ts`](../../../../web/src/islands/settings-controller.ts)。

## 实现入口

- `PluginHost::load(&effective.plugins)`：主进程与设置进程各自在启动时组合一次宿主。
- `settings_ui/save.rs`：`plugins_form` 收集复选框、写 `settings.toml`；`apply_saved_snapshot` 更新设置进程快照。
- `settings_ui/plugins.rs`：`plugin_summary_html`、`plugin_group_html`、`plugin_card_html`、`FormatterCard`、`plugin_deps_html`、`formatter_paths_from_form`。
- `settings_ui/global.rs`：全局路径/上传上限保存、`tools/` 上传与 revision。
- `web/src/islands/settings-controller.ts`：保存/重启确认、revision 刷新、in-place 成功 toast；`global-settings-controller.ts` 负责全局格式化器路径、上传上限与工具上传。

## 已知边界

- **in-place 保存后宿主状态滞后**：`设置页保存`（不重启）会更新 `settings.toml`、设置进程快照中的 `plugins` 覆盖与 revision，因此刷新设置页时开关勾选状态是新的；但主进程与设置进程的 `PluginHost` 都是启动时构建的，页面行为、卡片状态 chip、依赖 chip 与告警要等「保存并重启」后才更新。具体地，禁用格式化器后卡片只表现为开关未勾选（格式化器卡片本就不显示状态 chip/原因/告警）；禁用内容插件后非格式化卡片仍显示旧状态，直到重启。
- **全局 `[plugins]` 当前不生效**：`plugins.toml` 的 `[plugins]` 会被加载到 `PluginConfig.overrides` 并在任何全局保存中保留，但 `PluginHost::load` 只接收运行单元 `settings.toml` 的覆盖表；设置页也没有编辑它的入口。这是当前实现现状（单元与集成均断言文件保留且不生效）。
- **设置进程 PATH 与主进程可能不同**：`settings-link` 启动的设置进程继承调用者的环境；测试/运行中主进程与 `settings-link` 调用方的 PATH 不一致时，设置页系统工具卡片（Active/告警）反映设置进程的 PATH，而源码页/`/_format` 行为反映主进程 PATH。启动设置进程时会重新探测一次工具。
- **保存并重启**：`restart_process` 通过 `exec()` 复用进程映像，因此新运行记录可能沿用相同 pid 但使用新的 runtime code；设置链接失效并跳转到 `?__mirador=settings` 过期页，需要重新 `settings-link`。自动化轮询新 runtime code 与主页面状态，而不依赖固定 sleep。
- 设置页没有独立的「重启」免确认路径：无改动时点击保存/重启会直接提交；有改动则打开确认弹窗。核心插件覆盖写入 `[plugins]` 会被忽略并产生诊断，文件里仍保留该键。
- 运行单元设置页始终有插件、资源限制等分区，不显示全局 `formatter_path_*`/上传控件；全局设置页不显示运行单元字段。字段映射现状见 PLG-10。
