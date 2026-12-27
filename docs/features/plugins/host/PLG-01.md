---
id: PLG-01
fixture: tests/fixtures/plugins/host/PLG-01
unit: tests/unit_plugins.rs::host::plg_01_host_composition_effects_state
integration: tests/integration/plugins/host.mjs
---

# PLG-01 插件宿主组合、依赖、Effect 回滚与状态机

## 行为

`PluginHost` 是进程启动时一次性组合出的插件注册表与能力表。组合顺序固定为：内置插件（6 个核心 → 7 个 `ext-*` → 2 个 Prettier 插件）→ 系统工具（按 `SYSTEM_TOOLS` 首次出现的 command 分组，共 9 个插件记录）→ 外部 manifest（按插件目录与文件路径排序）。每个插件记录包含 descriptor、`status`、`active`、`reason`、`provider_ids` 与 `effective_path`。

处理一个插件时依次判断：核心插件忽略 `false` 覆盖并写入诊断「核心插件 `<id>` 不可关闭，已忽略配置」；非核心 `false` → `Disabled`（原因「插件配置中已关闭」）；`requires` 中任一能力缺失 → `Blocked`（原因 `缺少依赖: a, b`）；`check()` 失败 → `Unavailable`（例如「找不到可执行文件: …（可在路径配置中指定）」「找不到插件命令: …」）；`activate()` 失败 → 恢复激活前快照并记 `Failed`。成功后记录由该插件新增的 provider id；系统工具报告解析后的可执行文件路径，其余插件 `effective_path` 为 `None`。

`Context` 通过 `register_capability`/`register_format_provider`/`register_preview`/`register_action`/`register_island`/`register_asset`/`register_service` 累加贡献，每次注册返回 `Effect`；`Context::revert(effect)` 精准移除对应贡献，并在没有 format provider 时清除 `format` 能力、按仍存活的 provider 清理 `format:<plugin-id>` 能力。`Context: Clone` 是激活失败回滚的快照边界。

能力名与依赖固定：`core-security` 提供 `core.csp`、`core.path`（不再提供 `core.trust`）；`ext-html` 依赖 `core.fs`、`core.csp`；搜索核心插件 `core-search` 与 `core.search` 能力已移除，`core-shell` 不再依赖 `core.search`。其余内置插件的能力名、顺序与依赖关系不变。

状态文案固定：`Active` 已启用、`Disabled` 已禁用、`Blocked` 缺少依赖、`Unavailable` 不可用、`Failed` 初始化失败；插件类型文案固定：核心、内置扩展、外部能力。序列化为 snake_case。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 内置组合顺序 | 无覆盖、无系统工具 | 6 核心 + 7 `ext-*` + `format-prettier`/`format-prettier-java` 共 15 条记录，全部 Active；provider 数 19 | 单元 |
| 核心不可关 | 覆盖 `core-fs = false` | 记录仍 Active，诊断包含「核心插件 core-fs 不可关闭，已忽略配置」，目录仍可浏览 | 单元 + 集成 |
| 非核心关闭 | `ext-markdown=false` | 状态 Disabled、原因「插件配置中已关闭」、无 provider、依赖它的 export 进入 Blocked | 单元 + 集成 |
| 缺依赖 | 同时关闭 `ext-markdown` 与 `ext-html` | `ext-export` Blocked，原因逐项列出 `缺少依赖: ext.markdown, ext.html`；`ext-source=false` 时 `ext-highlight` Blocked `缺少依赖: ext.source` | 单元 + 集成 |
| check 不可用 | manifest 命令不存在 / PATH 无系统工具 | `Unavailable` 且原因明确；不注册 provider；`POST /_format` 未知 provider 返回 400 | 单元 + 集成 |
| Effect 回滚 | 注册两个 provider 后逐个 revert | 只移除目标 provider；`format:<plugin>` 随最后一个 provider 清除，`format` 在无 provider 时清除；核心能力保留 | 单元 |
| 激活失败回滚 | 激活途中注册后返回错误 | 以激活前快照恢复，不残留 provider/能力（`Failed` 防御分支，见已知边界） | 单元 |
| provider id / effective_path | 系统工具 + manifest | 系统工具报告 `provider_ids` 与可执行文件 `effective_path`；manifest `effective_path=None`；provider id 可查询 | 单元 + 集成 |
| 状态机文案与序列化 | 五种状态 | 标签与 snake_case 序列化稳定；设置页展示 Active/Disabled/Blocked/Unavailable | 单元 + 集成 |

## 验证映射

- 夹具：[`tests/fixtures/plugins/host/PLG-01/README.md`](../../../../tests/fixtures/plugins/host/PLG-01/README.md)（最小站点；系统工具与 manifest 在临时配置目录动态生成）。
- 单元测试：`tests/unit_plugins.rs::host::plg_01_host_composition_effects_state`（`tests/unit/plugins/host/plg_01_host_composition_effects_state.rs`），覆盖内置顺序、覆盖/Blocked/Unavailable、Effect 回滚与快照、provider id/effective path、状态文案。
- 集成测试：`tests/integration/plugins/host.mjs` 的 `PLG-01`，通过真实二进制验证默认组合、系统工具与 manifest 执行、禁用/核心覆盖诊断与设置页状态。
- 实现入口：[`src/plugin.rs`](../../../../src/plugin.rs)（`PluginHost::load`、`compose`、`Context`/`Effect`）、[`src/plugin/discovery.rs`](../../../../src/plugin/discovery.rs)、[`src/plugin/config.rs`](../../../../src/plugin/config.rs)。

## 实现入口

- `PluginHost::load(overrides)`：内置 → 系统工具 → manifest 的组合入口；`PluginHost::builtins()` 只组合内置且不探测宿主机。
- `compose`：核心/禁用/依赖/check/activate 五段状态机与快照回滚。
- `Context::register_*` / `Context::revert` / `Effect::extend`：可逆注册与能力派生清理。
- `PluginStatus` / `PluginKind`：产品文案与序列化。

## 已知边界

- `Failed` 状态与「activate 抛错后整体回滚」在当前内置、系统工具与 manifest 插件中不可通过外部输入触发：`check` 已解析到的命令在 `activate` 中不会失败，内置插件激活也永不报错。该分支是防御性的；自动化用 `Context::revert` 与「快照替换」验证等价回滚契约，并断言 `Failed` 文案与当前公开组合不产生 `Failed` 记录。若未来新增可在激活阶段失败的插件类型，应补一条真实 `Failed` 场景。
- 缺失的系统工具仍会出现在 `records` 中（Unavailable），而不是被省略；`missing_system_tools` 另行列出 9 个 command 的缺失项。设置页因此始终显示全部系统工具卡片与缺失提示。
- 显式 `true` 覆盖不会解除 `requires` 缺失导致的 Blocked；覆盖表只识别匹配插件 id 的布尔值，未知 id 被静默忽略（不产生诊断）。
- 系统工具记录的 `effective_path` 是启动时探测到的路径；manifest 不提供 `effective_path`。设置页表单化显示系统工具告警时使用「系统无法找到 `<command>`」文案，不直接展示记录里的原始 reason。
- 插件目录列表固定为「可执行文件同级 `plugins/` → 配置目录 `plugins/`」并去重；可执行文件同级目录即使不存在也会出现在 `plugin_dirs` 与设置页的目录展示中（当前构建产物位于 `target/<profile>/plugins`）。
