---
id: PLG-02
fixture: tests/fixtures/plugins/host/PLG-02
unit: tests/unit_plugins.rs::host::plg_02_builtin_contributions_fallbacks
integration: tests/integration/plugins/host.mjs
---

# PLG-02 核心能力与格式化器贡献、禁用回退

## 行为

**所有站点内置功能始终启用，不是插件、没有运行期开关、没有关闭回退。** Markdown 渲染、源码页、语法高亮、媒体预览、压缩包虚拟目录、HTML/XHTML 处理、导出、外观主题、全站导航、文内目录、页内查找与复制、文件夹打包下载等代码直接组合在服务端渲染/路由与前端页面岛中；旧 `settings.toml` 里的 `ext-* = false` 覆盖被忽略，页面行为不变。设置页插件区不再出现这些功能卡片、帮助或分组。

插件宿主只保留两类贡献：

- **核心能力记录**（6 项，只读、不可关闭）：`core-runtime`、`core-fs`、`core-security`、`core-navigation`、`core-settings`、`core-shell`，提供 `core.*`/`routes`/`assets`/`page.*` 等能力名与诊断；它们不提供页面开关，仅作为格式化插件依赖检查与设置页只读信息。
- **格式化 Provider**：内置 Prettier（`format-prettier`、`format-prettier-java`，共 19 个 Provider）、系统格式化工具（按 PATH/显式路径探测）与外部 manifest。它们是唯一可关闭的插件；关闭某个格式化插件只移除它注册的 Provider，源码页格式化入口按剩余候选链回退或隐藏：外部提供者（系统工具 300、外部 manifest 100）优先于内置 Prettier（200），层内按优先级降序、同优先级按注册顺序；没有候选时页面不显示入口。格式化成功结果由前端直接采用（不做二次内容校验或重排）；全部候选失败时保留原文并显示简短失败弹窗。

`format` 能力由 Provider 注册派生（`format` 与 `format:<plugin-id>`）；Provider 全部移除时清除 `format` 能力。`format-prettier`/`format-prettier-java` 依赖 `core.fs`、`assets`，系统工具与外部 manifest 依赖 `core.fs`；真实进程始终有 6 个核心记录并提供这些能力，因此不会产生 Blocked；单元通过 `PluginHost::compose_for_test` 注入自定义提供者/依赖插件验证缺能力 `Blocked`、提供者在前 `Active` 与提供者被关闭后 `Blocked`（见下文与 PLG-01「行为边界/非目标」）。缺失系统工具或坏 manifest 分别显示 Unavailable 与诊断，不阻止其他格式化器工作。

内置功能没有页面联动回退：关闭或移除旧 `ext-*` 插件后，Markdown 仍渲染、`.rs` 仍为源码页、高亮仍按需加载、HTML/XHTML 仍按原规则交付、媒体/压缩包/导出/导航/TOC/查找复制/目录打包/主题仍全部可用。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 内置功能常开 | 无覆盖（默认） | Markdown 渲染、源码高亮/源码页、HTML/XHTML 顶层原文或源码、媒体行、压缩包虚拟目录、导出按钮与 `?__mirador=export`/`offline`，以及 Markdown/目录页的 TOC、查找、目录打包 island 清单生效；导航与外观主题等常开行为由 UI/BRW 对应域覆盖 | 单元（核心/格式化贡献）+ 集成（页面/island 清单；导航/主题交叉覆盖） |
| 旧 `ext-*` 覆盖被忽略 | 覆盖表含 `ext-markdown`/`ext-media`/`ext-appearance = false` | 无对应插件记录/诊断/能力；内置功能保持常开（PLG-01 单元覆盖；页面常开由本功能与 PLG-04 集成覆盖） | 单元 + 集成 |
| 格式化器关闭回退 | 关闭 `format-prettier` 或 `format-prettier-java`，或同时关闭外部 manifest | 对应 Provider 移除；其它 Prettier/系统工具/外部 manifest 仍可用；候选链外部优先：系统工具（300）> 外部 manifest（100）> 内置 Prettier（200），层内按优先级降序与注册顺序；外部与内置都缺失/禁用时无格式化入口 | 单元 + 集成 |
| 核心记录只读 | `core-fs = false` | 核心记录仍 Active 并产生诊断；`core.fs` 能力仍在；格式化器依赖满足 | 单元 + 集成 |
| 依赖门控 | 自定义格式化插件 `requires` 另一插件提供的能力；提供者缺失/顺序在后/被显式关闭 | 缺能力时依赖插件 `Blocked`（原因 `缺少依赖: <能力>`）且不注册 provider；提供者在前时两者 `Active` 并注册/发布能力；显式关闭提供者使依赖者 `Blocked` | 单元（`PluginHost::compose_for_test` 驱动 `compose` 依赖判定） |
| 格式化 Provider 优先级与类型 | 系统工具/PATH/manifest/Prettier 同时匹配同一文件 | 外部（System）层排在内置（Prettier）层之前；层内按优先级降序、同优先级按注册顺序；Provider id、engine kind、plugin id 可查询；无匹配则源码页无格式化入口 | 单元 + 集成 |
| 系统工具不可用 | PATH 缺失或 manifest 命令不存在 | 对应记录 Unavailable 并给出原因/告警；不注册 Provider；`POST /_format` 未知 Provider 返回 400；其它 Provider 仍可服务 | 单元 + 集成 |

## 验证映射

- 夹具：[`tests/fixtures/plugins/host/PLG-02/README.md`](../../../../tests/fixtures/plugins/host/PLG-02/README.md)（最小站点含 Markdown/源码/HTML/XHTML/媒体/压缩包样例与格式化样例；临时配置目录生成系统工具/外部 manifest）。
- 单元测试：`tests/unit_plugins.rs::host::plg_02_builtin_contributions_fallbacks`（`tests/unit/plugins/host/plg_02_builtin_contributions_fallbacks.rs`），覆盖核心记录贡献、格式化 Provider 注册/优先级/禁用回退、旧 `ext-*` 覆盖被忽略与内置功能常开行为契约；并通过 `PluginHost::compose_for_test` 注入自定义提供者/格式化插件，覆盖依赖能力缺失 → `Blocked`、提供者在前 → 两者 `Active` 且 provider 参与候选链、显式关闭提供者 → 依赖者 `Blocked`。
- 集成测试：`tests/integration/plugins/host.mjs` 的 `PLG-02`，真实二进制验证内置页面行为不随旧插件覆盖变化、格式化器关闭/优先级/外部 manifest 回退。
- 实现入口：[`src/domain/plugins/core.rs`](../../../../src/domain/plugins/core.rs)（核心记录）、[`src/domain/plugins/format/`](../../../../src/domain/plugins/format/)（Prettier）、[`src/domain/plugin/discovery.rs`](../../../../src/domain/plugin/discovery.rs)（系统工具/外部 manifest）、[`src/http/routing.rs`](../../../../src/http/routing.rs)（常开的内置预览/导出路由）、[`src/http/source.rs`](../../../../src/http/source.rs)（格式化 Provider 选择与源码页入口）。

## 实现入口

- `builtin_plugins()` = `core::plugins()` + `format::plugins()`；没有内容/界面内置插件。
- `PluginHost::format_providers(path)` 按外部优先、层内优先级与注册顺序选择格式化器；格式化入口只依赖 Provider 是否存在。
- `PluginHost::compose_for_test`：PLG-01 定义的窄测试 seam；PLG-02 用它在自定义提供者/格式化插件上验证依赖门控与 provider 贡献，生产不调用。
- `Context` 的 `format` 能力派生与 `Effect` 回滚只涉及 format provider。
- 页面渲染/路由对 Markdown、源码、高亮、媒体、归档、HTML、导出、TOC、查找复制、导航、打包、外观直接启用，不查询 `PluginHost`。

## 行为边界/非目标

- **旧配置兼容**：旧 `settings.toml [plugins]` 中的 `ext-*` 键会被加载器保留/忽略，不产生诊断、不改变行为；新设置页不会显示它们，保存后只保留格式化器开关与核心能力记录。`plugins.toml` 的 `[plugins]` 已废弃：读取时静默忽略（不产生诊断）、不参与宿主组合，下次全局保存后清理（见 PLG-04/SET-03）。
- **格式化器禁用粒度**：禁用 `format-prettier` 只影响 Prettier（含 Java 以外的主要语言）；`format-prettier-java` 单独提供 `.java`。系统工具/外部 manifest 可独立启用/禁用。
- **核心能力记录依赖仅为格式化器服务**：核心 6 项不再对应可关闭功能；`core-navigation`/`core-shell` 等能力名保留用于诊断与只读展示，不再有内置插件依赖它们。
- **格式化结果与失败边界**：前端按候选链依次尝试，首个成功候选的输出直接展示（不做二次内容校验或重排）；候选全部失败（解析失败或外部工具失败/超时等）才保留原文并显示简短失败弹窗，详见 PLG-06/PLG-09。
- **`Failed` 防御分支**：同 PLG-01，真实内置/系统工具/manifest 插件无法通过外部输入触发激活失败；单元通过 `PluginHost::compose_for_test` 注入激活失败的 fake `Plugin` 覆盖 `compose` 的 `Failed` 分支与快照回滚（provider/能力/诊断不泄漏、依赖者 `Blocked`），并保留 `Context` 快照/`revert` 的等价回滚契约测试。
- **`Blocked` 防御分支**：当前公开组合中核心 6 项始终提供 `core.fs`/`assets`，格式化插件不会进入 Blocked；默认组合断言无 Blocked/Failed 记录。`缺少依赖` 判定由 PLG-01/PLG-02 单元通过 `compose_for_test` 触发覆盖（缺能力、提供者在后、提供者被关闭），真实场景仍不可达，设置页也不展示 Blocked。
- 已移除 `ext-*` 插件的帮助文案、卡片、依赖 chip 与关闭回退测试；如在未来重新引入可关闭功能，应作为新的可选插件重新设计，而不是恢复旧枚举。
