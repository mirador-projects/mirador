# 架构 A5a 执行日志：格式化器清单与子进程环境单一来源

- 任务：`task-19`（对应 arch-backend F-07）
- 范围（实际改动文件，均在允许清单内）：
  - `src/plugin/discovery.rs`
  - `src/plugin/identity.rs`
  - `src/plugin/format.rs`
  - `src/plugin.rs`（仅新增一个 re-export）
  - `src/server/settings_ui/formatter_validate.rs`（仅调用适配与一次环境快照）
  - 本日志 `.logs/audit/arch-a5-formatter-log.md`
- 未改动：`src/plugin/config.rs`（第 3 项可选迁移未做，原因见下）、其他 `src/server/settings_ui/**`、`web/**`、`tests/**`、`docs/**`、`AGENTS.md`、`CHANGELOG.md`、check 脚本。未跑全量/集成/发布构建。

## 1. 改了什么

### 1.1 `SYSTEM_TOOLS` 成为唯一系统工具清单（`src/plugin/discovery.rs`）

- `SystemToolSpec` 新增字段 `probe_marker: &'static str`（`src/plugin/discovery.rs:8` 附近），`SYSTEM_TOOLS` 的 10 个 provider 规格（9 个唯一 command）全部补齐；同一 command 的重复规格（`biome` / `biome-json`）marker 均为 `"biome"`。
- 新增三个派生于同一张表的内部查询（`pub(super)`）：
  - `system_tool_spec(command) -> Option<&'static SystemToolSpec>`：按 `spec.command` 首次匹配；
  - `probe_marker(command) -> Option<&'static str>`：取 `spec.probe_marker`；
  - `tool_env_for_command(command) -> &'static [(&'static str, &'static str)]`：取匹配规格的 `tool_env(spec.tool)`（首匹配生效）。
- `is_supported_system_tool(command)` 改为 `system_tool_spec(command).is_some()`；对 9 个精确 command 的判定与旧实现逐项一致（`biome-json`、`prettier` 仍为 `false`）。
- `PluginHost::formatter_tool_commands()`（`src/plugin.rs:465`）未改，仍按 `SYSTEM_TOOLS` 首次出现顺序输出 9 个 command 与标签。
- 现有 9 个 command / marker 对照（保持不变）：

| command | 旧 `identity.rs` marker | 新 `probe_marker`（来自 `SYSTEM_TOOLS`） |
|---|---|---|
| `biome` | `biome` | `biome`（biome 规格；biome-json 规格同 marker） |
| `rustfmt` | `rustfmt` | `rustfmt` |
| `gofmt` | `gofmt` | `gofmt` |
| `ruff` | `ruff` | `ruff` |
| `clang-format` | `clang-format` | `clang-format` |
| `shfmt` | `shfmt` | `shfmt` |
| `fish_indent` | `fish_indent` | `fish_indent` |
| `stylua` | `stylua` | `stylua` |
| `tombi` | `tombi` | `tombi` |
| `prettier` / `biome-json` 等 | `None` | `None`（按 command 查表，无匹配） |

### 1.2 子进程环境规则集中（`src/plugin/format.rs`）

- 新增共享构造函数 `apply_formatter_env`（`src/plugin/format.rs`）：
  1. `command.env_clear()`；
  2. 按 `FormatterProcessEnv`（来自显式 `PluginHostEnv` 快照）注入 `PATH`、`HOME`（Windows 另加 `SystemRoot`）；
  3. 固定注入 `NO_COLOR=1`、`TERM=dumb`、`CLICOLOR=0`；
  4. 追加调用方传入的工具专属环境（来源仍是 `tool_env`）。
- `run_system_formatter` 改为调用 `apply_formatter_env(&mut command, formatter_env, env.iter().map(...))`，删除原先内联的 `env_clear`/PATH/HOME/SystemRoot/NO_COLOR/TERM/CLICOLOR/工具 env 代码；参数、cwd（`temp.path()`）、stdio、`kill_on_drop`、重试逻辑不变。
- `FormatterProcessEnv` 结构、`from_plugin_env`、`PluginHost::with_formatter_env`、`load_with_env`、`FormatGate` 行为均未改。

### 1.3 identity 探针改为显式环境并派生 marker（`src/plugin/identity.rs`）

- 删除第二份 `formatter_probe_marker` 的 `match` 清单；`formatter_probe_marker(command)` 现在委托 `super::discovery::probe_marker(command)`（公开签名不变）。
- 新增公开函数：
  ```rust
  pub async fn verify_formatter_identity_with_env(
      command: &str,
      program: &Path,
      env: &PluginHostEnv,
  ) -> bool
  ```
  用 `FormatterProcessEnv::from_plugin_env(env)` 建立子进程环境；`probe_output` 使用共享 `apply_formatter_env`；工具 env 由 `tool_env_for_command(command)` 派生（`tombi` 仍得到 `TOMBI_OFFLINE=true`），不再在 identity 内硬编码 `if command == "tombi"`。
- 保留旧兼容包装：
  ```rust
  pub async fn verify_formatter_identity(command: &str, program: &Path) -> bool {
      verify_formatter_identity_with_env(command, program, &PluginHostEnv::from_process()).await
  }
  ```
  测试/旧调用方签名不变；旧包装在调用时对当前进程环境做一次快照（旧实现在每次 probe 内读取）。`PROBE_ARGS = ["--version", "--help", "-h"]`、2 秒总预算、64 KiB 输出上限、`current_dir(std::env::temp_dir())`、stdio、超时与拼接 stdout+stderr 逻辑不变。
- `probe_output` 不再直接 `std::env::var_os("PATH"/"HOME"/"SystemRoot")`，也不再自行 `env_clear`/`NO_COLOR`/`TOMBI_OFFLINE`（全部经 `PluginHostEnv` 快照 + `apply_formatter_env` + `tool_env_for_command`）。

### 1.4 `formatter_validate` 使用已快照的 `PluginHostEnv`（`src/server/settings_ui/formatter_validate.rs`）

- `collect_formatter_targets` / `validate_formatter_targets` 的签名与返回结构不变（`global.rs` 调用方未改）。
- `validate_formatter_targets` 在批次开始时快照一次 `Arc<PluginHostEnv>`：
  ```rust
  let probe_env = Arc::new(PluginHostEnv::from_process());
  ```
  并把同一个快照 clone 给每个 probe worker；`validate_one` 新增 `probe_env: &PluginHostEnv` 参数，`ProbeLocation::Temp` 与 `ProbeLocation::Path` 均调用 `verify_formatter_identity_with_env(&target.command, path, probe_env)`。
- 之前是每个 probe 在 `verify_formatter_identity` 内部各自读取进程环境；现在整个全局保存校验批次共享一次快照，环境值与原行为（当前进程 PATH/HOME/SystemRoot）一致，并发 4/单格 2 秒/失败汇总顺序/进度事件/错误文案不变。

### 1.5 `src/plugin.rs`

- 新增 `pub use identity::verify_formatter_identity_with_env;`（其余 re-export 与实现不变）。

## 2. 行为保持核对（旧 vs 新）

| 项 | 旧行为 | 新行为 |
|---|---|---|
| 支持的系统工具 command 集合 | `SYSTEM_TOOLS` 中的 `command`（9 个唯一） | 同一 `SYSTEM_TOOLS`（`system_tool_spec`）；无第二份清单 |
| probe marker | `identity.rs` 手写 match（9 个，marker=command） | `SYSTEM_TOOLS.probe_marker`（逐项相同；无匹配仍 `None`） |
| `is_supported_system_tool` | `SYSTEM_TOOLS` 按 command 是否存在 | 同表查找；语义一致 |
| `formatter_tool_commands` | 按 `SYSTEM_TOOLS` 首次出现去重 command | 未改 |
| formatter 子进程基础环境 | `env_clear` + PATH/HOME/(SystemRoot) + NO_COLOR=1/TERM=dumb/CLICOLOR=0 + provider env | 共享 `apply_formatter_env`，顺序与键值逐字相同 |
| tombi 子进程环境 | provider.env = `TOMBI_OFFLINE=true`（组合时来自 `tool_env("tombi")`） | 未改；identity 探针也由 `tool_env_for_command("tombi")` 得出同一对键值 |
| identity 探针环境 | 每次 probe 读进程 PATH/HOME/(SystemRoot) + NO_COLOR/TERM/CLICOLOR + tombi 特判 | 显式 `PluginHostEnv` 快照 + 同一共享 helper + `tool_env_for_command`；旧包装用 `PluginHostEnv::from_process()`，键值一致 |
| `formatter_validate` 探针环境 | `verify_formatter_identity` 内部各自读进程环境 | 批次开始时 `PluginHostEnv::from_process()` 一次快照，显式传参给每个 probe |
| 探针 cwd/参数/预算/输出上限/汇总/进度 | 临时目录作为 cwd；`--version`→`--help`→`-h`；2s；64KiB；并发 4 | 全部未改 |
| 公开 API | `formatter_probe_marker`、`verify_formatter_identity`、`verify_formatter_identity_with_env`（新增）、`PluginHostEnv` 等 | 旧 API 保留；新增仅 `verify_formatter_identity_with_env` |

## 3. 验证结果

| 检查 | 命令 | 结果 |
|---|---|---|
| 类型检查 | `cargo check --all-targets --locked` | 通过，0 warning / 0 error |
| Clippy | `cargo clippy --all-targets --locked -- -D warnings` | 通过（exit 0） |
| 格式（本批文件） | `rustfmt --edition 2024 src/plugin/{discovery,identity,format}.rs src/plugin.rs src/server/settings_ui/formatter_validate.rs` | 完成；本批文件无 diff |
| 全仓 fmt 现状 | `cargo fmt --all --check` | 本批文件无 diff；检查时剩余 diff 仅在 `tests/unit/ui/interaction/ui_10_assets.rs`、`tests/unit/ui/interaction/ui_12_app_shell.rs`（其他并行代理正在编辑的测试文件，非本次改动） |
| 插件单元测试 | `cargo test --locked --test unit_plugins` | **65 passed / 0 failed** |
| 设置单元测试（含 SET-06 身份探测、全局保存校验） | `cargo test --locked --test unit_settings` | **63 passed / 0 failed / 1 ignored**（ignored 为既有 `config::isolated_env` helper，非本次） |
| 源码契约 | `node tests/check-source-contracts.mjs` | `source contracts OK (471 checks)`（PASS；本批无需改契约/测试） |

- 未运行：`tests/run-all.sh`、集成场景、release 构建（按任务留给 lead；集成/全量由 lead 统一执行）。
- 本批未改 `tests/**`；`unit_plugins` 的 `execution_uses_temp_cwd_and_minimal_environment`（逐字检查 `NO_COLOR:1`/`TERM:dumb`/`CLICOLOR:0`/`TOMBI_OFFLINE` 与继承变量为空）和 `unit_settings` 的 `formatter_probe_markers_cover_every_supported_tool`、`formatter_probe_identifies_scripts_and_rejects_other_programs`、`global_save_collects_every_formatter_identity_error_and_writes_nothing` 等均通过，证明行为保持。

## 4. 需 lead 同步的文档/规范项

本次未改文档。核对后建议同步：

- `docs/architecture.md:48`：`src/plugin/identity.rs` 的 9 个系统格式化器识别现在由 `SYSTEM_TOOLS.probe_marker` 派生；`src/plugin/format.rs::apply_formatter_env` 是 formatter 子进程环境与 identity 探针共享的唯一构造。
- `docs/architecture.md:43`：`formatter_validate.rs` 可在现有「并发 4、单格 2 秒」描述后补充「探针使用批次开始时的 `PluginHostEnv` 快照（`verify_formatter_identity_with_env`）」。
- `docs/features/plugins/host/PLG-03.md`：
  - `:12` 可补充「`SYSTEM_TOOLS` 同时是 marker 与工具 env 的来源（`probe_marker`/`tool_env_for_command`）；`identity.rs` 不再维护第二份 match 清单」；
  - `:24` / `:45` 实现入口可把 `src/plugin/format.rs` 的共享 `apply_formatter_env` 与 `identity.rs` 的 `verify_formatter_identity_with_env`/`formatter_probe_marker` 列入（行为描述不变）；
  - `:47-49` 的 `SYSTEM_TOOLS`/`formatter_tool_commands`/`is_supported_system_tool` 说明可加一句「marker 与工具环境由同一表派生」。
- `docs/features/plugins/format/PLG-07.md`：`:19`/`:58` 的执行沙箱/实现入口可注明环境构造现由共享 `apply_formatter_env` 承担（行为不变；`PluginHostEnv` 显式快照语义同前）。
- `docs/features/settings/page/SET-06.md`：`:59`、`:157`、`:178` 附近可注明身份探测使用显式 `PluginHostEnv` 快照（`verify_formatter_identity_with_env`，批次内一次快照），以及新增公开 API 仅用于显式环境探测。
- `tests/README.md:73` 的「unit_plugins 用 PluginHostEnv 显式注入」仍成立，无需改；`tests/check-source-contracts.mjs` 471 checks 通过，无需改；`tests/unit/settings/page/set06.rs` 无签名变更需求（旧 `verify_formatter_identity` 保留，新函数未直接测但经 SET-06 全局保存路径覆盖）。

## 5. 遗留项 / 未做项

1. **可选第 3 项（`plugin/config.rs` 对 `settings::config_dir` / `cli::parse_size_for` 的反向依赖）——未做，建议后续 A4/A5 处理**：
   - `src/plugin/config.rs:39`（`load_plugin_config`）、`:112`（`format_max_upload_limit`）、`:138`（`plugin_config_revision`）、`:194`（`prepare_plugin_config_update`）仍调用 `crate::settings::config_dir()`；`:97`、`:119` 仍调用 `crate::cli::parse_size_for`；`src/plugin/discovery.rs:346`（`PluginHostEnv::from_process`）仍解析 `crate::settings::config_dir()`。
   - 未迁移原因：`parse_size_for` 属于 `src/cli.rs`（需与 `limits` 统一迁移，超出本任务允许文件）；`settings::config_dir` 的便利包装/public API 删除或改签名会影响调用方/公开面，而本次范围不包含 `settings.rs`/`cli.rs`/`limits.rs`/测试；强行在 plugin 内复制大小解析会制造新的重复规则（与 A4/A5 目标相反）。建议后续把 `parse_size_for` 迁到 `limits`（或共享 `size` 模块），把 config-dir 解析上提到组合根，再删/改这些包装与 `PluginHostEnv::from_process` 的 config 解析。
2. **`formatter_validate` 环境快照位置**：因 `global.rs` 不在本任务允许改动文件内，`validate_formatter_targets` 保持原签名，在批次开始时用 `PluginHostEnv::from_process()` 快照（每批一次，而非每个 probe）；若后续希望复用 `AppState.plugins` 已持有的 `PluginHostEnv` 快照，可给 `validate_formatter_targets`/`collect_formatter_targets` 增加参数并在 `global.rs` 传入（需允许改 global.rs）。
3. **旧兼容包装保留**：`verify_formatter_identity(command, program)` 仍在 `src/plugin.rs` 公开导出（`set06` 测试直接调用），内部通过 `PluginHostEnv::from_process()` 快照当前进程环境；生产路径 `formatter_validate` 已改用 `verify_formatter_identity_with_env`。待 A7/测试迁移后若确认无调用方可删除旧包装；当前保留以不破坏测试签名。
4. **探针 cwd 仍为进程临时目录**：`identity.rs` 的 `probe_output` 仍使用 `current_dir(std::env::temp_dir())`（与旧行为一致）；本次按任务只收敛「环境变量规则」，未改 cwd。若未来需要完整显式化，可在 `verify_formatter_identity_with_env` 增加 cwd 参数。
5. 未跑全量/集成/release；`unit_plugins`、`unit_settings`、`cargo check`、`cargo clippy -D warnings`、源码契约均通过；全仓 fmt 剩余 diff 为其他并行代理的测试文件。
