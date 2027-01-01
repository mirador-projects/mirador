---
id: PLG-01
fixture: tests/fixtures/plugins/host/PLG-01
unit: tests/unit_plugins.rs::host::plg_01_host_composition_effects_state
integration: tests/integration/plugins/host.mjs
---

# PLG-01 插件宿主组合、依赖、Effect 回滚与状态机

## 行为

`PluginHost` 是进程启动时一次性组合出的核心能力记录与格式化器注册表。内置功能（Markdown、源码、高亮、媒体、压缩包、HTML、导出、外观主题、全站导航、文内目录、页内查找与复制、文件夹打包下载）都编译进各自模块并始终启用，不是插件、不进入 `PluginHost`、没有开关与回退；插件宿主只负责核心能力记录与可选的格式化 Provider。

组合顺序固定为：内置记录（6 个核心能力 → 2 个 Prettier 插件）→ 系统格式化工具（按 `SYSTEM_TOOLS` 首次出现的 command 分组，共 9 个插件记录）→ 外部格式化 manifest（按插件目录与文件路径排序）。每个插件记录包含 descriptor、`status`、`active`、`reason`、`provider_ids` 与 `effective_path`。

处理一个插件时依次判断：核心插件忽略 `false` 覆盖并写入诊断「核心插件 `<id>` 不可关闭，已忽略配置」；非核心 `false` → `Disabled`（原因「插件配置中已关闭」）；`requires` 中任一能力缺失 → `Blocked`（原因 `缺少依赖: a, b`）；`check()` 失败 → `Unavailable`（例如「找不到可执行文件: …（可在路径配置中指定）」「找不到插件命令: …」）；`activate()` 失败 → 恢复激活前快照并记 `Failed`。成功后记录由该插件新增的 format provider id；系统工具报告解析后的可执行文件路径，其余插件 `effective_path` 为 `None`。

`Context` 通过 `register_capability` / `register_format_provider` 累加能力与格式化 Provider，每次注册返回 `Effect`；`Context::revert(effect)` 精准移除对应 Provider，并在没有 format provider 时清除 `format` 能力、按仍存活的 Provider 清理 `format:<plugin-id>` 能力。`Context: Clone` 是激活失败回滚的快照边界。

核心能力名与依赖固定：`core-runtime` 提供 `core.runtime`、`routes`、`assets`、`page.shell`、`page.actions`、`page.islands`；`core-fs` 提供 `core.fs`、`core.encoding`、`core.mime`；`core-security` 提供 `core.csp`、`core.path`；`core-navigation` 提供 `core.navigation`；`core-settings` 提供 `core.settings`；`core-shell` 提供 `core.layout`、`core.shell`。格式化插件依赖核心能力：两个 Prettier 插件依赖 `core.fs`、`assets`；系统格式化工具与外部 manifest 依赖 `core.fs`。核心插件始终启用、不可关闭；已移除的 `ext-*` 内置功能插件不再存在，旧配置中的 `ext-*` 覆盖被静默忽略。

状态文案固定：`Active` 已启用、`Disabled` 已禁用、`Blocked` 缺少依赖、`Unavailable` 不可用、`Failed` 初始化失败；插件类型文案固定：核心、内置扩展、外部能力。序列化为 snake_case。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 内置组合顺序 | 无覆盖、无系统工具 | 6 核心 + `format-prettier`/`format-prettier-java` 共 8 条内置记录，全部 Active；format provider 数 19 | 单元 |
| 核心不可关 | 覆盖 `core-fs = false` | 记录仍 Active，诊断包含「核心插件 core-fs 不可关闭，已忽略配置」，目录仍可浏览 | 单元 + 集成 |
| 非核心关闭 | `format-prettier=false` | 状态 Disabled、原因「插件配置中已关闭」、无 provider；其它 Prettier 插件不受影响 | 单元 + 集成 |
| 旧 `ext-*` 覆盖忽略 | 覆盖表含 `ext-markdown`/`ext-media`/`ext-appearance = false` | 不产生对应记录/诊断/能力，格式化器与核心记录不受影响 | 单元 |
| check 不可用 | manifest 命令不存在 / PATH 无系统工具 | `Unavailable` 且原因明确；不注册 provider；`POST /_format` 未知 provider 返回 400 | 单元 + 集成 |
| Effect 回滚 | 注册两个 format provider 后逐个 revert | 只移除目标 Provider；`format:<plugin>` 随最后一个 Provider 清除，`format` 在无 Provider 时清除；核心能力保留 | 单元 |
| 激活失败回滚 | 激活途中注册后返回错误 | `Failed` 且原因为错误消息；以激活前快照恢复，不残留 Provider/能力/诊断；后续依赖该插件能力的插件因缺能力 `Blocked` | 单元（`compose_for_test` 驱动 `compose` 的 `Failed` 分支 + 快照契约） |
| provider id / effective_path | 系统工具 + manifest | 系统工具报告 `provider_ids` 与可执行文件 `effective_path`；manifest `effective_path=None`；provider id 可查询 | 单元 + 集成 |
| 状态机文案与序列化 | 五种状态 | 标签与 snake_case 序列化稳定；设置页展示 Active/Disabled/Unavailable；Blocked/Failed 状态由测试 seam 驱动（真实组合不可达） | 单元 + 集成 |

## 验证映射

- 夹具：[`tests/fixtures/plugins/host/PLG-01/README.md`](../../../../tests/fixtures/plugins/host/PLG-01/README.md)（最小站点；系统工具与 manifest 在临时配置目录动态生成）。
- 单元测试：`tests/unit_plugins.rs::host::plg_01_host_composition_effects_state`（`tests/unit/plugins/host/plg_01_host_composition_effects_state.rs`），覆盖核心/Prettier 内置顺序、格式化器覆盖/Unavailable、Effect 回滚与快照、provider id/effective path、五态文案与 snake_case 序列化、descriptor `requires` 与默认组合无 Blocked/Failed 记录；并通过 `PluginHost::compose_for_test` 这一窄测试 seam 注入自定义 `Plugin`，覆盖：缺 `requires` 能力 → `Blocked`（原因 `缺少依赖: …`、不激活、不注册 provider，显式 `true` 覆盖也不解除）；`activate` 返回错误 → `Failed` 且失败前注册的 provider/能力/诊断被整体回滚、后续依赖者 `Blocked`；依赖顺序正确时提供者与依赖者均 `Active` 且 provider/能力可见；核心插件 `false` 覆盖被忽略并产生诊断。生产路径不调用该 seam（见实现入口与「行为边界/非目标」）。
- 集成测试：`tests/integration/plugins/host.mjs` 的 `PLG-01`，通过真实二进制验证默认组合（核心 + Prettier + 系统工具 + 外部 manifest）、系统工具与 manifest 执行、禁用/核心覆盖诊断、旧 `ext-*` 覆盖被忽略与设置页状态。
- 实现入口：[`src/domain/plugin/mod.rs`](../../../../src/domain/plugin/mod.rs)（`PluginHost::load`、`compose`、`Context`/`Effect`、`PluginHost::compose_for_test`）、[`src/domain/plugin/discovery.rs`](../../../../src/domain/plugin/discovery.rs)、[`src/domain/plugin/config.rs`](../../../../src/domain/plugin/config.rs)。

## 实现入口

- `PluginHost::load(overrides)`：核心记录 → Prettier → 系统工具 → 外部 manifest 的组合入口；`PluginHost::builtins()` 只组合内置且不探测宿主机。
- `PluginHost::compose_for_test(plugins, overrides)`：`#[doc(hidden)]` 的窄测试 seam，只把显式插件列表/覆盖交给生产 `compose`（不探测宿主机、不读配置/插件目录），供单元测试触发 `Blocked`/`Failed` 等真实组合不可达的防御分支；生产代码不调用，不属于稳定公开 API。
- `compose`：核心/禁用/依赖/check/activate 五段状态机与快照回滚。
- `Context::register_capability` / `Context::register_format_provider` / `Context::revert` / `Effect::extend`：可逆注册与能力派生清理。
- `PluginStatus` / `PluginKind`：产品文案与序列化。

## 行为边界/非目标

- `Failed` 状态与「activate 抛错后整体回滚」在当前内置、系统工具与 manifest 插件中仍不可通过外部输入触发：`check` 已解析到的命令在 `activate` 中不会失败，内置插件激活也永不报错。该分支是防御性的；自动化通过 `PluginHost::compose_for_test` 注入 `activate` 返回错误的 fake `Plugin`，断言 `compose` 的 `Failed` 分支：记录 `Failed`/原因、失败前注册的 provider/能力/诊断被快照回滚、后续依赖者因缺能力 `Blocked`；同时保留 `Context` 快照与 `revert` 的等价回滚契约测试。真实内置组合仍不产生 `Failed` 记录（`builtins_expose_no_failed_or_blocked_records`）。
- `Blocked`（缺少依赖）同样是防御分支：当前公开组合只有 6 个核心记录与依赖 `core.fs`/`assets` 的格式化插件，核心始终提供这些能力，因此真实组合不会产生 Blocked 记录，设置页也不会展示 Blocked。单元通过 `compose_for_test` 注入 `requires` 缺失的 fake `Plugin` 断言 `Blocked`/`缺少依赖: …`/不激活、显式 `true` 覆盖不解除；并断言默认组合无 Blocked/Failed。seam 仅用于组合逻辑测试，不改变真实插件行为。
- 缺失的系统工具仍会出现在 `records` 中（Unavailable），而不是被省略；`missing_system_tools` 另行列出 9 个 command 的缺失项。设置页因此始终显示全部系统工具卡片与缺失提示。
- 显式 `true` 覆盖不会解除 `requires` 缺失导致的 Blocked（真实组合不可达，由 `compose_for_test` 单元验证）；覆盖表只识别匹配插件 id 的布尔值，未知 id（包括已移除的 `ext-*`）被静默忽略（不产生诊断）。
- 系统工具记录的 `effective_path` 是启动时探测到的路径；manifest 不提供 `effective_path`。设置页表单化显示系统工具告警时使用「系统无法找到 `<command>`」文案，不直接展示记录里的原始 reason。
- 插件目录列表固定为「可执行文件同级 `plugins/` → 配置目录 `plugins/`」并去重；可执行文件同级目录即使不存在也会出现在 `plugin_dirs` 与设置页的目录展示中（当前构建产物位于 `target/<profile>/plugins`）。
