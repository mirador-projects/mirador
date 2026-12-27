---
id: RUN-02
fixture: tests/fixtures/runtime/cli/RUN-02
unit: tests/unit_runtime.rs::cli::run_02_run_unit_config
integration: tests/integration/runtime/cli.mjs
---

# RUN-02 运行单元命名、目录与配置持久化

## 行为

运行单元名先 `trim`，空名报「运行单元名不能为空」。名字必须全部由 ASCII 字母、数字、`-`、`_`、`.` 组成、长度（字节）不超过 64、不是 `.` 或 `..`、不以 `.` 结尾；否则报「运行单元名只能包含字母、数字、'-'、'_'、'.'，长度不超过 64 且不能以 '.' 结尾」。大小写不敏感的 `CON`/`PRN`/`AUX`/`NUL` 以及 `COM1`–`COM9`、`LPT1`–`LPT9` 报「运行单元名不能使用系统保留名：<name>」。`COM0`、`COM10`、`LPT0`、`LPT10`、`CON.txt`、`.hidden`、`a..b`、大写名与 64 字节名字合法；名字前后空白被裁剪（`"  team  "` 即 `team`）。

每个运行单元独占 `<配置目录>/instances/<名字>/`：`settings.toml`（权限模式由原子写决定，含锁文件 `settings.toml.lock`）、`settings-link.toml`（设置链接）、`tls/`（设置页上传/托管 TLS）、`run.lock`（运行单元锁，文件保留、锁释放即失效）。配置目录来自 `MIRADOR_CONFIG_DIR`（非空且 trim 后非空），否则使用平台配置目录（如 macOS `~/Library/Application Support/mirador`）；`prepare_config_dir` 会创建目录并返回规范路径，符号链接被解析为真实目录。已存在的运行单元目录在定位时也会被 canonicalize。

首次 `run` 用默认值加本次选项生成 `settings.toml`。之后的 `run` 从该文件读出 `StoredSettings`，对本次命令行未显式给出的服务选项采用已存值；显式给出的参数（含 `--flag=value` 形式）覆盖已存值。`--from`、子命令名、位置参数不在映射表中。Trust、安全模式、安全级别与 HTML 第二 origin 已移除：配置不再包含 `safe`/`html_port`，也不再读写 `trust.toml`；搜索功能已移除，配置不再包含 `no_search` 与 `search_*`。旧 `settings.toml` 中的 `safe`、`html_port`、`no_search`、`search_*` 等键按未知键忽略，下一次保存后不再写出。`[plugins]` 开关保存在各运行单元内，运行启动时 `effective.plugins = stored.plugins` 并随写回保留。

启动成功后会把本次生效配置（含默认值与显式覆盖）完整写回 `settings.toml`：未知字段被忽略并在写回时丢弃；损坏的 TOML 会在 stderr 打印 `warning: could not parse settings ...`，按默认值继续启动并覆盖为合法文件（原 `[plugins]` 丢失）。已存资源限制为 0、越界或格式非法时在写配置前失败；已存 `archive_max_depth` 不在 1–5 时被忽略并回落到默认 2，随后写回规范化值。

根目录：显式 `--root`（可为相对路径）先 canonicalize；缺失报「无法解析根目录: <raw>」，指向文件报「根目录不是目录: <canonical>」；未给 `--root` 且没有已存 root 时使用当前工作目录（canonical）。默认根解析发生在运行单元锁获取之后，因此无效 root 失败时已创建配置目录、`instances/<名字>/run.lock`，但不会写 `settings.toml`，也不产生 `trust.toml`。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 名字裁剪与合法字符 | `"  team  "`、`team.a_1`、`UPPER`、`.hidden`、`a..b`、64 字节名 | 裁剪后合法；目录名为裁剪后的名字 | 单元 + 集成 |
| 名字非法 | 空/全空白、含空格或 `/`、Unicode、`.`、`..`、`team.`、65 字节 | 对应中文错误；配置目录已建时不创建 `instances/` | 单元 + 集成 |
| 保留名 | `CON`/`con`/`Prn`/`AUX`/`nul`/`COM1`–`COM9`/`LPT1`–`LPT9`；`COM0`/`COM10`/`LPT0`/`LPT10`/`CON.txt` | 前者拒绝并点名保留名；后者可通过 | 单元 + 集成 |
| 目录布局 | 首次 `run` | `instances/<name>/{settings.toml,run.lock}` 与 `run/locks/<code>.lock`、`run/<code>.toml` | 单元 + 集成 |
| 已存优先级 | 先存 `max_preview=7K` 等，再不带参数运行；cwd 与已存 root 不同 | 已存 root 与值保留；未显式参数不覆盖 | 单元 + 集成 |
| 显式覆盖 | 再以 `--root sub --max-preview 9K --archive-max-depth 5 ...` 运行 | 显式值写回；其余已存值保留；结果不含 `safe`/`html_port`/`no_search`/`search_*` | 单元 + 集成 |
| 格式化器插件保留 | `settings.toml` 含 `[plugins] format-prettier = false` | 重跑后插件表仍在；写回不丢 | 单元 + 集成 |
| 未知字段与旧键 | 顶层附加未知键，含旧版 `safe = true`、`html_port = 4444`、`no_search = true`、`search_max_groups = 25` | 启动忽略且不报损坏；写回落盘后全部丢失；其余已存值保留 | 单元 + 集成 |
| 损坏 TOML | `not = [valid` | 警告到 stderr、默认值启动、写回合法文件；`[plugins]` 丢失 | 单元 + 集成 |
| 已存非法值 | 已存限制 `0`；已存 `archive_max_depth=9` | 前者启动失败并报「必须大于 0」；后者回落 2 并写回 | 单元 + 集成 |
| 配置目录来源 | 显式 `MIRADOR_CONFIG_DIR`、符号链接路径、空环境变量 + 临时 HOME | 显式目录生效；符号链接被 canonicalize；空值回退平台配置目录 | 单元 + 集成 |
| 根解析 | 默认 cwd、相对 `--root`、符号链接 root、缺失 root、文件 root | canonical 路径写入 settings/运行记录；错误不写 settings，不产生 `trust.toml`，保留 `run.lock` | 单元 + 集成 |

## 验证映射

- 夹具：[`tests/fixtures/runtime/cli/RUN-02/README.md`](../../../../tests/fixtures/runtime/cli/RUN-02/README.md)。
- 单元测试：`tests/unit_runtime.rs::cli::run_02_run_unit_config`（`tests/unit/runtime/cli/run_02_run_unit_config.rs`），覆盖名字规则矩阵、`InstanceLocation`/`RuntimeContext` 路径、`StoredSettings` 往返/未知字段与旧 `safe`/`html_port`/`no_search`/`search_*` 键丢弃/损坏回退、`apply_stored` 与 `explicit_flags` 的逐字段优先级、`stored.limits()` 校验、`effective_from_stored` 与 root canonicalize。
- 集成测试：`tests/integration/runtime/cli.mjs` 的 `RUN-02`，经真实二进制验证目录布局、name 矩阵、stored/显式优先级、插件保留、损坏与非法值、临时 HOME 回退、符号链接配置目录与 root 解析。
- 实现入口：[`src/instance.rs`](../../../../src/instance.rs)（`location_for_run_unit`、`validate_run_unit_name`、`InstanceLocation`、`RuntimeContext`）、[`src/settings.rs`](../../../../src/settings.rs)（`StoredSettings`、`EffectiveSettings`、`load_stored_from`、`apply_stored`、`explicit_flags`、`save_stored_to`、`config_dir`/`prepare_config_dir`）、[`src/cli.rs`](../../../../src/cli.rs)（`resolve_root`）。

## 已知边界

- 名字长度按 UTF-8 字节数计算；但非 ASCII 字符本身已因字符集规则被拒绝。`COM10`、`LPT10`、`CON.txt` 未按 Windows 保留名扩展规则拒绝，属于当前实现边界。
- `[plugins]` 下出现非布尔值（或未知字段被放进 `[plugins]` 表）会导致整份 `settings.toml` 解析失败并按损坏处理，已有配置回退默认值；未知字段只有放在顶层才会被静默忽略。
- 损坏配置在启动成功后会被完整重写，原始未知字段与插件表不保留。已存非法资源限制会阻断启动（在写配置前），而不是回退默认值。
- 旧版 `safe`、`html_port`、`no_search`、`search_*` 键属于未知顶层键，不触发损坏告警也不备份；启动忽略、下次保存丢弃。旧 `trust.toml` 留在磁盘但不再读取或改写。
- 空 `MIRADOR_CONFIG_DIR` 回退平台配置目录；目录不可创建时 `prepare_config_dir` 仍可能返回原始路径，后续错误以具体文件操作失败呈现。
- 运行单元目录一旦被创建（例如上次 `--from` 失败遗留 `run.lock`），`--from` 的“目标已存在”检查会以目录存在为准（见 RUN-04）。
