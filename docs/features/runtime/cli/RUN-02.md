---
id: RUN-02
fixture: tests/fixtures/runtime/cli/RUN-02
unit: tests/unit_runtime.rs::cli::run_02_run_unit_config
integration: tests/integration/runtime/cli.mjs
---

# RUN-02 运行单元命名、目录与配置持久化

## 行为

运行单元名先 `trim`，空名报「运行单元名不能为空」。名字必须全部由 ASCII 字母、数字、`-`、`_`、`.` 组成、长度（字节）不超过 64、不是 `.` 或 `..`、不以 `.` 结尾；否则报「运行单元名只能包含字母、数字、'-'、'_'、'.'，长度不超过 64 且不能以 '.' 结尾」。大小写不敏感的 `CON`/`PRN`/`AUX`/`NUL` 以及 `COM1`–`COM9`、`LPT1`–`LPT9` 报「运行单元名不能使用系统保留名：<name>」。`COM0`、`COM10`、`LPT0`、`LPT10`、`CON.txt`、`.hidden`、`a..b`、大写名与 64 字节名字合法；名字前后空白被裁剪（`"  team  "` 即 `team`）。

每个运行单元独占 `<配置目录>/instances/<名字>/`：`settings.toml`（权限模式由原子写决定，含锁文件 `settings.toml.lock`）、`settings-link.toml`（设置链接）、`tls/`（设置页上传/托管 TLS）、`run.lock`（运行单元锁，文件保留、锁释放即失效）。配置目录来自 `MIRADOR_CONFIG_DIR`（非空且 trim 后非空），否则使用平台配置目录（如 macOS `~/Library/Application Support/mirador`）；`config_dir_from` 会对最深的已存在祖先做 canonicalize 并保留缺失的尾部，因此配置目录尚未创建时显示路径也已是规范拼写；`prepare_config_dir` 创建目录后返回规范路径，符号链接被解析为真实目录。已存在的运行单元目录在定位时也会被 canonicalize。

首次 `run` 用默认值加本次选项生成 `settings.toml`。之后的 `run` 从该文件读出 `StoredSettings`，对本次命令行未显式给出的服务选项采用已存值；显式给出的参数（含 `--flag=value` 形式）覆盖已存值。`--from`、子命令名、位置参数不在映射表中。Trust、安全模式、安全级别与 HTML 第二 origin 已移除：配置不再包含 `safe`/`html_port`，也不再读写 `trust.toml`；旧搜索配置项/模式已移除：配置不再包含 `no_search` 与 `search_*`。旧 `settings.toml` 中的 `safe`、`html_port`、`no_search`、`search_*` 等键按未知键忽略，下一次保存后不再写出。`[plugins]` 开关保存在各运行单元内，运行启动时 `effective.plugins = stored.plugins` 并随写回保留。

启动成功后会把本次生效配置（含默认值与显式覆盖）完整写回 `settings.toml`：根集合只写 `[roots]` 名称→路径表（保留声明顺序、写回 canonical 路径），不再写顶层 `root`；标量字段在前，表区先写 `[roots]`、再接非空 `[plugins]`（如有）；未知顶层键被忽略并在写回时丢弃。旧格式顶层 `root`、损坏 TOML 与 `[roots]` 结构错误使启动失败（见下）；非根字段类型非法（如 `port = "x"`、`archive_max_depth = "abc"`）或 `[plugins]` 个别项非布尔仍逐项容错：stderr 告警 `warning: could not parse settings ... ignored invalid field`，只丢弃非法项，合法字段与根继续生效，写回前把原文件字节备份为 `.bak`。已存资源限制为 0、越界或格式非法时在写配置前失败；已存 `archive_max_depth` 不在 1–5 时被忽略并回落到默认 2，随后写回规范化值。

配置加载（`load_stored_checked`）对整份 TOML 语法损坏、非 UTF-8、顶层不是表、旧顶层 `root`、`[roots]` 不是名称→字符串映射均按硬错误处理：启动失败且不改写原文件、不产生 `.bak`、不写运行记录。旧 `root` 报「运行单元配置仍是旧格式（root 字段），请把 settings.toml 的 root 改为 [roots] 表后重试：{路径}」；整份损坏报「运行单元配置无法解析：{路径}（{err}）。请修复该文件后重试。」；`[roots]` 结构错误报「根目录配置无效：[roots] 必须是名称到路径的映射。」；不可读文件报「无法读取运行单元配置：{路径}（{error}）」。

根目录：显式 `--root`（一个或多个值，可为相对路径；取值语法见 RUN-11）整体替换已存根集合，逐项 canonicalize 并校验名称/重名/保留名/24 字符/目录/可读性；缺失报「无法解析根目录: <raw>」，指向文件报「根目录不是目录: <canonical>」，不可读报「根目录无法读取（权限不足）: <canonical>」。未给 `--root` 时使用已存 `[roots]`（按存储顺序校验并生效；空表报「至少保留一个根目录。」，根名/路径非法在选中时启动失败）；既无 `--root` 也无已存 `[roots]` 时使用当前工作目录（canonical）作为 `default`。已存 `[roots]` 的根名/路径非法时显式 `--root` 可整体覆盖恢复；旧 `root`、损坏 TOML 与 `[roots]` 结构错误在加载阶段即失败，显式 `--root` 不能绕过。配置加载与根解析发生在运行单元锁获取之后，因此失败时已创建配置目录、`instances/<名字>/run.lock`，但不会写 `settings.toml`（`--from` 已复制副本的场景除外），也不产生 `trust.toml`。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 名字裁剪与合法字符 | `"  team  "`、`team.a_1`、`UPPER`、`.hidden`、`a..b`、64 字节名 | 裁剪后合法；目录名为裁剪后的名字 | 单元 + 集成 |
| 名字非法 | 空/全空白、含空格或 `/`、Unicode、`.`、`..`、`team.`、65 字节 | 对应中文错误；配置目录已建时不创建 `instances/` | 单元 + 集成 |
| 保留名 | `CON`/`con`/`Prn`/`AUX`/`nul`/`COM1`–`COM9`/`LPT1`–`LPT9` 及带扩展名的同名形式（如 `CON.txt`、`com1.log`）；`COM0`/`COM10`/`LPT0`/`LPT10` | 前者拒绝并点名保留名；后者可通过 | 单元 + 集成 |
| 目录布局 | 首次 `run` | `instances/<name>/{settings.toml,run.lock}` 与 `run/locks/<code>.lock`、`run/<code>.toml` | 单元 + 集成 |
| 已存优先级 | 先存 `max_preview=7K`、`[roots]` 等，再不带参数运行；cwd 与已存 root 不同 | 已存 `[roots]` 与值保留；未显式参数不覆盖 | 单元 + 集成 |
| 显式覆盖 | 再以 `--root sub --max-preview 9K --archive-max-depth 5 ...` 运行 | 显式值写回（`--root sub` 整体替换为单根 `default`）；其余已存值保留；结果不含 `safe`/`html_port`/`no_search`/`search_*` | 单元 + 集成 |
| 格式化器插件保留 | `settings.toml` 含 `[plugins] format-prettier = false` | 重跑后插件表仍在；写回不丢 | 单元 + 集成 |
| 未知字段与旧键 | 顶层附加未知键，含旧版 `safe = true`、`html_port = 4444`、`no_search = true`、`search_max_groups = 25` | 启动忽略且不报损坏；写回落盘后全部丢失；`[roots]` 与其余已存值保留 | 单元 + 集成（旧键完整矩阵见 RUN-11） |
| `[roots]` 写回与顺序 | 首次单根/多根 `--root` 成功启动；多根按非字母序声明 | 只写 `[roots]`（无顶层 `root`），顺序与声明一致；标量后先 `[roots]`、再接非空 `[plugins]`（如有）；非 ASCII 根名加引号 | 单元 + 集成（RUN-11） |
| 损坏 TOML | `not = [valid`、非 UTF-8、顶层非表 | 退出非 0；stderr 报「运行单元配置无法解析：…请修复该文件后重试」；原文件字节不变、无 `.bak`、无运行记录 | 单元（RUN-11）+ 集成 |
| 旧 `root` 字段 | `settings.toml` 顶层含 `root = "..."` | 退出非 0；stderr 提示把 `root` 改为 `[roots]` 表；原文件不变、不写运行记录；须手动改写后重试 | 单元 + 集成（RUN-11） |
| `[roots]` 结构/空表 | `roots = "x"`、`[roots]` 值为整数、空 `[roots]` 且无显式 `--root` | 报「根目录配置无效：[roots] 必须是名称到路径的映射。」/「至少保留一个根目录。」；不写回 | 单元 + 集成（RUN-11） |
| 非根字段容错 | `port = "x"`、`archive_max_depth = "abc"`、`[plugins]` 个别非布尔，根合法 | 告警并只丢弃非法字段/插件项；合法字段与 `[roots]` 保留；写回前把原字节备份为 `.bak`，再写回规范形状 | 单元 + 集成（RUN-11） |
| 已存根非法 | `[roots]` 根名超长/保留名/重名/路径不存在/不可读；无显式 `--root` | 启动失败并报对应名称/路径错误；不改写文件；显式合法 `--root` 可覆盖恢复 | 单元 + 集成（RUN-11） |
| 已存非法值 | 已存限制 `0`；已存 `archive_max_depth=9` | 前者启动失败并报「必须大于 0」；后者回落 2 并写回 | 单元 + 集成 |
| 配置目录来源 | 显式 `MIRADOR_CONFIG_DIR`、符号链接路径（含缺失叶子）、空环境变量 + 临时 HOME | 显式目录生效；最深的已存在祖先被 canonicalize（缺失尾部保留），banner/记录/JSON 均用规范拼写；空值回退平台配置目录 | 单元 + 集成 |
| 根解析 | 默认 cwd、单根裸路径/`name:path`、多根 `name:path`（见 RUN-11）、相对 `--root`、符号链接 root、缺失/文件/不可读 root | canonical 路径按序写入 `[roots]`/运行记录；错误不写 settings，不产生 `trust.toml`，保留 `run.lock` | 单元 + 集成 |

## 验证映射

- 夹具：[`tests/fixtures/runtime/cli/RUN-02/README.md`](../../../../tests/fixtures/runtime/cli/RUN-02/README.md)。
- 单元测试：`tests/unit_runtime.rs::cli::run_02_run_unit_config`（`tests/unit/runtime/cli/run_02_run_unit_config.rs`），覆盖名字规则矩阵、`InstanceLocation`/`RuntimeContext`（含 `roots`）路径、`StoredSettings` 单根 `[roots]` 往返、未知字段与旧 `safe`/`html_port`/`no_search`/`search_*` 键忽略并在写回时丢弃、宽松读取（供设置页）的损坏回退、`apply_stored` 与 `explicit_flags` 的逐字段优先级（含 `root`）、`stored.limits()` 校验、`effective_from_stored` 与根 canonicalize/覆盖。多根 `[roots]` 顺序、严格加载（旧 `root`、损坏 TOML、`[roots]` 结构、非根字段容错）与额外根名规则由 RUN-11 单元覆盖。
- 集成测试：`tests/integration/runtime/cli.mjs` 的 `RUN-02`，经真实二进制验证目录布局、name 矩阵、stored/显式优先级、插件保留、单根 `[roots]` 写回、损坏 TOML 失败副作用、已存非法限制阻断与 `archive_max_depth` 回落、临时 HOME 回退、符号链接配置目录与根解析。旧 `root`/`[roots]` 结构错误、多根顺序、非根字段容错与 `.bak`、已存根非法的集成矩阵见 RUN-11。
- 实现入口：[`src/runtime/instance.rs`](../../../../src/runtime/instance.rs)（`location_for_run_unit`、`validate_run_unit_name`、`InstanceLocation`、`RuntimeContext`）、[`src/domain/settings/mod.rs`](../../../../src/domain/settings/mod.rs)（`StoredSettings`、`EffectiveSettings`、`explicit_flags`）、[`src/domain/settings/store.rs`](../../../../src/domain/settings/store.rs)（`load_stored_checked`、`save_stored_to`、容忍读取回退）、[`src/domain/settings/merge.rs`](../../../../src/domain/settings/merge.rs)（`resolve_run_roots`、`apply_stored`）、[`src/core/config_dir.rs`](../../../../src/core/config_dir.rs)（`config_dir`/`prepare_config_dir`）、[`src/core/roots.rs`](../../../../src/core/roots.rs)（`RootMap`、`RootSet`、`resolve_root_path`）、[`src/domain/settings/input.rs`](../../../../src/domain/settings/input.rs)（`ConfigInput::resolve_roots`）与 [`src/runtime/cli.rs`](../../../../src/runtime/cli.rs)（`Cli::into_input`）。

## 行为边界

- 名字长度按 UTF-8 字节数计算；非 ASCII 字符本身已因字符集规则被拒绝。Windows 保留名取第一个 `.` 之前的基名做大小写不敏感匹配，因此 `CON.txt` 与 `CON` 同拒；`COM0`、`COM10`、`LPT0`、`LPT10` 不是 Windows 保留设备名，可通过。
- `[plugins]` 下个别非布尔值（含未知插件键）按 SET-01 逐项丢弃并告警，不再整份失败；`[plugins]` 自身不是表时丢弃整个插件表并告警；未知顶层键/表被静默忽略。只有整份 TOML 语法错误、非 UTF-8、顶层非表、旧 `root` 与 `[roots]` 结构错误是硬错误。
- 损坏或非法的配置文件在启动失败时原样保留，不再有“警告后按默认值启动并重写”；只有非根字段类型非法才继续启动，并在写回前把原字节备份为 `.bak`、写回规范形状（未知字段/注释/旧键丢弃）。已存非法资源限制会阻断启动（在写配置前），而不是回退默认值。
- 旧顶层 `root` 不再被读取或自动迁移，必须手动改为 `[roots]` 表（见 RUN-11）；旧运行记录同样不兼容并被清理。
- 旧版 `safe`、`html_port`、`no_search`、`search_*` 键属于未知顶层键，不触发损坏告警也不备份；启动忽略、下次保存丢弃。旧 `trust.toml` 留在磁盘但不再读取或改写。
- 空 `MIRADOR_CONFIG_DIR` 回退平台配置目录；目录不可创建时 `prepare_config_dir` 仍可能返回原始路径，后续错误以具体文件操作失败呈现。
- 普通启动前置失败会遗留目录与 `run.lock`，`--from` 的“目标已存在”检查会以目录存在为准（见 RUN-04）；`--from` 在复制前失败会自行清理新建目标目录，不阻挡重试。
- `[roots]` 的取值语法、多根规则与运行记录格式见 RUN-11；多根请求路由与选择页由多根方案的其它功能点规范约定，本规范只覆盖持久化与启动解析。
