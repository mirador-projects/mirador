---
id: PLG-03
fixture: tests/fixtures/plugins/host/PLG-03
unit: tests/unit_plugins.rs::host::plg_03_system_tools_manifests_dirs
integration: tests/integration/plugins/host.mjs
---

# PLG-03 系统工具探测、外部 manifest 与插件目录

## 行为

系统格式化器是一个固定白名单：`SYSTEM_TOOLS` 共 10 个 provider 规格、9 个可执行 command——`biome`（web/docs/config，含 `js/mjs/cjs/jsx/ts/tsx/css/scss/md/markdown/yaml/yml/graphql/gql`）、`biome-json`（同一 `biome` 可执行，`json/jsonc` 且追加 `--expand=always`）、`rustfmt`（`rs`；`--emit stdout --edition 2024`，失败后回退 2021）、`gofmt`（`go`）、`ruff`（`py`）、`clang-format`（`c/h/cc/cpp/cxx/hpp/hh/java/cs/proto`）、`shfmt`（`sh/bash`）、`fish_indent`（`fish`）、`stylua`（`lua`）、`tombi`（`toml`，注入 `TOMBI_OFFLINE=true`）。`formatter_tool_commands()` 按首次出现顺序输出 9 个 command 及标签；`is_supported_system_tool` 只接受这 9 个精确 command。

每个 command 组成一个 `format-system-<command>` 外部插件记录（即使缺失也保留为 `Unavailable`）。程序解析顺序：`plugins.toml` 的 `[formatter_paths]`（必须是绝对路径且为可执行普通文件）→ PATH 逐目录探测（Unix 要求可执行位）→ 无则缺失。`missing_system_tools` 按 command 顺序列出缺失项。每个 system provider 优先级 300，超时由 `system_formatter_timeout_ms(content)` 动态计算（8 秒起、每 256KiB 加 2 秒、封顶 30 秒），不带 manifest 固定 `timeout_ms`；`effective_path` 为最终解析到的程序路径。

外部 manifest 来自 `plugin_dirs()`：可执行文件同级 `plugins/`，随后配置目录 `plugins/`，去重保序。每个目录内只读取扩展名为 `.toml`（大小写不敏感）的普通文件，并按路径排序；跳过其他文件与读不到内容的文件。校验与规范化：

- `api_version` 缺省为 1，必须等于 `PLUGIN_API_VERSION`；非法 `id`（仅允许 ASCII 字母数字、`-`、`_`，且非空）；跨目录/跨文件重复 id 只保留先出现者并写诊断「插件 id 重复，已忽略 …」。
- `extensions` 逐项 trim、去掉前导 `.`、转小写、过滤空串（不去重）；`file_names` 逐项 trim、过滤空串（不改大小写，匹配时大小写不敏感）；两者都为空则诊断「未声明 extensions 或 file_names」并跳过。
- `timeout_ms` 缺省 5000，clamp 到 100–60000；`name` 缺省为 id；`description` 缺省「外部格式化插件」。
- 诊断统一进入宿主 `diagnostics`：坏 TOML 为「解析失败」，不支持的版本为「插件 `<id>` 的 api_version=N 不受支持（当前 1）」，读不到文件、id 非法、空扩展均有对应文案。
- 命令解析：绝对路径直接检查；否则先相对 manifest 所在目录解析（相对命令优先）；若仍无且命令不含路径分隔符，再回退 PATH；带子路径但缺失不回退 PATH。manifest provider 的 plugin id 为 `plugin.<id>`、provider id 为 `plugin-<id>`、优先级 100、`effective_path=None`。

系统格式化进程统一以临时目录为 cwd，`env_clear()` 后仅注入 `PATH`、`HOME`（Windows 另加 `SystemRoot`）、`NO_COLOR=1`、`TERM=dumb`、`CLICOLOR=0` 与工具专属环境（目前仅 tombi 的 `TOMBI_OFFLINE=true`）；参数中的 `{filename}` 全部替换为安全 basename（空文件名回退 `source.txt`）。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 白名单与顺序 | 全部系统工具 | 9 个 command 顺序固定；10 个 provider 规格扩展名正确；`biome-json` 复用 `biome` 并带 `--expand=always`；未知名称（black/taplo/ktfmt 等）不接受 | 单元 |
| 路径优先 | PATH 有 `rustfmt`，`plugins.toml` 指定另一个绝对可执行 | 使用配置路径；配置为相对路径/不存在/不可执行时回退 PATH；都没有则 Unavailable | 单元 + 集成 |
| 缺失工具 | 空 PATH | 9 个系统工具 Unavailable；原因为「找不到可执行文件: `<command>`（可在路径配置中指定）」；缺失列表按顺序；内置 Prettier 仍可用 | 单元 + 集成 |
| 插件目录 | 可执行文件同级 + 配置目录 | 顺序固定、去重；配置目录的 manifest 被发现；`.TOML` 大写扩展被接受 | 单元（PLG-01 覆盖可执行文件同级目录/去重）+ 集成（配置目录 manifest 与 `.TOML`） |
| 清单校验 | 坏 TOML、api_version 不符、非法 id、重复 id、空扩展 | 各写一条诊断并跳过；`UP.TOML` 按路径排序先于小写文件；先出现 id 生效 | 单元（诊断、规范化、重复覆盖各自独立）+ 集成 |
| 规范化与 clamp | 扩展含 `.`/空格/大小写、`timeout_ms=10/999999/缺省` | 扩展 trim/去点/小写；`timeout_ms` clamp 为 100/60000/5000；`file_names` trim；name/description 缺省 | 单元 + 集成（超时可观察） |
| 相对命令 | `command = "bin/relfmt"` / 裸命令 / 绝对路径 | 相对 manifest 目录优先于 PATH；裸命令回退 PATH；子路径缺失不回退；`{filename}` 仅 basename | 单元（PLG-03 命令解析；`{filename}` 契约归 PLG-07）+ 集成（含 manifest `{filename}`） |
| 执行环境 | 临时 cwd、泄漏环境变量、`NO_COLOR`、tombi、rustfmt | 继承变量为空；`NO_COLOR=1`/`TERM=dumb`/`CLICOLOR=0`；`TOMBI_OFFLINE=true`；rustfmt 2024 失败后回退 2021 | 单元（通用环境/`{filename}` 归 PLG-07；内置 tombi env 与 rustfmt 回退归 PLG-03）+ 集成 |
| 超时 | manifest `timeout_ms=10` | 实际按 100ms 执行，`POST /_format` 返回 422 `timeout`，消息「格式化超时（100 ms）」。 | 单元（clamp）+ 集成（超时可观察） |

## 验证映射

- 夹具：[`tests/fixtures/plugins/host/PLG-03/README.md`](../../../../tests/fixtures/plugins/host/PLG-03/README.md)（`demo.rs`/`data.json`/`demo.toml`/`demo.lua` 等目标文件；工具与 manifest 均在临时目录生成，PATH 受控）。
- 单元测试：`tests/unit_plugins.rs::host::plg_03_system_tools_manifests_dirs`（`tests/unit/plugins/host/plg_03_system_tools_manifests_dirs.rs`），覆盖允许列表；系统工具记录顺序、provider 规格（扩展名/标签/优先级/候选）与参数/工具 env/回退契约分别独立断言；配置/PATH 优先级；manifest 诊断、规范化与重复 id 覆盖各自独立断言；manifest 命令解析与参数透传；内置 tombi env 与 rustfmt 2021 回退。通用执行环境（临时 cwd、env 白名单、`{filename}` basename 与空文件名回退）的单元契约归 PLG-07；manifest `{filename}` 的端到端断言保留在集成场景。
- 集成测试：`tests/integration/plugins/host.mjs` 的 `PLG-03`，以真实二进制验证配置路径、PATH 探测、相对命令 manifest、`.TOML` 大小写、超时、缺失工具卡片与设置页诊断。
- 实现入口：[`src/domain/plugin/discovery.rs`](../../../../src/domain/plugin/discovery.rs)（`SYSTEM_TOOLS`、`plugin_dirs`、`load_manifest_plugins`、`resolve_*`）、[`src/domain/plugin/mod.rs`](../../../../src/domain/plugin/mod.rs)（`load` 探测与 `SystemToolPlugin`）、[`src/domain/plugin/format.rs`](../../../../src/domain/plugin/format.rs)（`apply_formatter_env` 共享子进程环境与 cwd）、[`src/domain/plugin/identity.rs`](../../../../src/domain/plugin/identity.rs)（`formatter_probe_marker` 由 `SYSTEM_TOOLS.probe_marker` 派生、`verify_formatter_identity_with_env` 显式环境探针）。

## 实现入口

- `SYSTEM_TOOLS` / `formatter_tool_commands` / `is_supported_system_tool`：唯一允许列表。
- `executable_path` / `resolve_program_in` / `resolve_manifest_program_in`：配置、PATH 与 manifest 相对路径解析。
- `load_manifest_plugins`：目录扫描、排序、TOML 解析、规范化与诊断。
- `SystemToolPlugin` / `ManifestPlugin`：descriptor、check、activate、effective_path；`tool_env`/`tool_fallback_args`。

## 行为边界/非目标

- `effective_path` 只由系统工具实现；manifest 插件即使在激活时解析到了程序，记录里仍为 `None`（program 保存在引擎内，可通过 provider 查询/执行验证）。
- 系统工具记录始终全部出现；设置页对系统工具卡片使用「系统无法找到 `<command>`」告警文案，原始 reason「找不到可执行文件: …（可在路径配置中指定）」保留在记录中（非系统卡片/诊断可见）。
- 系统工具扩展名列表是固定白名单，不支持用户配置扩展；`biome` 同时覆盖 JS/TS/CSS/Markdown/YAML/GraphQL，因此只要 PATH 有 biome，这些类型的候选首位就是 300 的系统 provider（格式化始终允许系统工具）。
- `{filename}` 只取 basename（去掉目录）；空文件名或无法提取文件名时回退 `source.txt`。manifest 的 `args` 不支持其他占位符。该占位符与临时 cwd、env 白名单同属共享执行契约，单元断言归 PLG-07；PLG-03 单元保留 manifest 命令解析与参数透传（`args` 经由 manifest TOML 应用到解析后的命令），manifest `{filename}` 的集成断言仍在 PLG-03 场景。
- manifest `extensions` 不去重；`file_names` 不转小写，但匹配大小写不敏感。`command` 空白/缺失会在解析阶段报 TOML 错误或被判为找不到命令；相对命令当 manifest 目录与 PATH 同名时 manifest 目录优先。
- 系统工具缺失列表与 Unavailable 记录在进程启动时一次性确定；运行中安装工具或修改 PATH 不会热更新，需重启（或重新启动设置进程，见 PLG-04）。
- 超时单位是毫秒且保留 100ms 下限；因此 manifest 写更小的 `timeout_ms` 实际仍等待 100ms。自动化通过 `timeout_ms=10` + 2 秒休眠验证下限生效。
