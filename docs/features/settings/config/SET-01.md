---
id: SET-01
fixture: tests/fixtures/settings/config/SET-01
unit: tests/unit_settings.rs::config::set_01_settings_priority_tolerance_and_atomic_save
integration: tests/integration/settings/config.mjs
---

# SET-01 settings.toml 优先级、容错与原子保存

## 行为

`settings.toml` 是运行单元的持久配置，位于 `<配置目录>/instances/<运行单元>/settings.toml`。启动顺序为：解析配置目录 → 获取运行单元锁 →（可选）`--from` 复制 → 读取 stored → 用显式 CLI 覆盖 → 解析根目录、资源限制（含连接与并发 7 项）与 TLS → 构造 `EffectiveSettings` → 把生效配置写回 `settings.toml` → 启动服务。写回发生在根目录/限制/TLS 校验之后，任何一步校验失败都不会改写文件。

**配置目录。** `MIRADOR_CONFIG_DIR` 去除空白后非空则使用该路径，否则使用 `ProjectDirs::from("", "", "mirador").config_dir()`（macOS 为 `$HOME/Library/Application Support/mirador`，Linux 为 `$XDG_CONFIG_HOME/mirador` 或 `$HOME/.config/mirador`）。已有目录会被 `canonicalize`，不存在的目录在 `config_dir()` 中保留原始拼写，在 `prepare_config_dir()` 中 `create_dir_all` 后 canonicalize；`run` 使用 `prepare_config_dir`，因此符号链接配置目录在运行记录、`settings.toml` 路径与锁路径上统一为真实路径。空白 `MIRADOR_CONFIG_DIR` 回退 ProjectDirs。

**字段与容错。** `StoredSettings` 除 `plugins` 外全部是 `Option`，缺失字段不落盘（`skip_serializing_if`）；根集合由 `roots: Option<RootMap>`（`[roots]` 名称→路径表，保留顺序）表示，不再有 `root` 字段。启动路径使用严格加载 `load_stored_checked`（旧 `root`、损坏 TOML、`[roots]` 结构错误均启动失败且不改写原文件）；设置页快照等容忍读取仍使用 `load_stored_from`。读取行为：

| 文件状态 | 结果 |
|---|---|
| 文件缺失 | 全部缺省，无 warning；根回落到当前目录 `default` |
| 空文件 | 全部缺省，无 warning；根回落到当前目录 `default` |
| 合法 TOML + 未知键/表 | 已知字段生效，未知键/表忽略；写回时被丢弃 |
| TOML 语法错误 | **启动失败**：stderr 输出「运行单元配置无法解析：{路径}（{err}）。请修复该文件后重试。」；原文件不变、不产生 `.bak`、不写运行记录。容忍读取（设置页快照）仍输出 `warning: could not parse settings ...` 并回退缺省 |
| 任一字段类型不符（如 `archive_max_depth = "abc"`） | 只丢弃该字段（stderr 输出 `warning: could not parse settings <路径>: ignored invalid field \`archive_max_depth\``），同文件其他合法字段继续生效 |
| `[plugins]` 中个别值不是布尔 | 只丢弃该插件项并输出同类 warning，其余合法 `[plugins]` 与标量字段保留 |
| 非 UTF-8 | **启动失败**：stderr 输出「运行单元配置无法解析：{路径}（{err}）。请修复该文件后重试。」；原文件不变、不产生 `.bak`。容忍读取回退缺省 |
| 顶层 `root`（旧格式） | **启动失败**：stderr 输出「运行单元配置仍是旧格式（root 字段），请把 settings.toml 的 root 改为 [roots] 表后重试：{路径}」；原文件不变、不写运行记录 |
| `[roots]` 不是表 / 值非字符串 | **启动失败**：「根目录配置无效：[roots] 必须是名称到路径的映射。」；原文件不变 |
| `[roots]` 为空表且无显式 `--root` | **启动失败**：「至少保留一个根目录。」 |
| 已存 `[roots]` 根名/重名/路径非法且被选中 | **启动失败**并报对应名称/路径错误（RUN-11）；显式 `--root` 可整体替换恢复 |

启动成功后的写回使用 `toml::to_string_pretty(&effective.to_stored())`，是规范形状：所有标量字段按固定顺序齐全；`tls_cert`/`tls_key` 仅在设定时写出；根集合只写 `[roots]` 表（保留声明顺序、写回 canonical 路径），不再写 `root`；`[plugins]` 仅在非空时写出，标量字段之后的表区先写 `[roots]`、再接非空 `[plugins]`（如有）。旧版本遗留的 `safe`、`html_port`、`no_search`、`search_*` 等未知键不是已知字段，读取时被忽略，下次写回不再写出。合法文件的注释与未知键仍会在写回时被规范化丢弃；若写入路径发现磁盘上的现有文件无法严格解析（如设置页打开期间被外部改坏）或存在被丢弃的非法字段（启动时非根字段容错），写入前先把**原始字节**保存为 `settings.toml.bak`（若已存在则依次使用 `settings.toml.bak.1`、`.bak.2`…，不覆盖旧备份），备份失败则中止写入。备份与配置写入均为 0600。

**权限。** Unix 下 `settings.toml` 的新建与原子重写统一使用 `WriteMode::Private`（0600）；`atomic rename` 替换临时文件，旧的 0644 文件在下一次保存后变为 0600；rename 失败的回退原地写也会把既有文件权限收紧到 0600。非 Unix 保持平台默认权限。`--from` 复制与启动写回使用同一私有策略。

**优先级。** `explicit_flags(&argv[1..])` 从原始命令行提取显式 flag：遇到 `=` 取前半段，只认当前已知 flag 名（值、位置参数、未知参数和已删除的 `--html-port`/`--safe`/`--trust`/`--security-level`/`--no-search`/`--search-*` 都不会误判）。`apply_stored` 仅在有显式 flag 时跳过对应 stored 字段，其余全部由 stored 填充；根集合不走 `apply_stored`，由 `resolve_run_roots(cli, stored, explicit)` 决定：显式 `--root`（一个或多个值）整体替换已存 `[roots]`，未显式时使用已存 `[roots]`，都没有时使用当前目录为 `default`。显式 `--port=...`、`--root=...`、`--archive-max-depth=...` 等形式都按显式处理。

- `archive_max_depth`：stored 仅在 `1..=5` 内生效；`0`、`6`、`99`、`u32::MAX` 等越界值被忽略，保留 CLI 默认值 2 或显式值。
- 布尔值：`verbose` 只有开启型 flag。stored 为 `true` 时命令行无法反向关闭；stored 为 `false` 也不会取消显式 `--verbose`。
- TLS：`tls_cert` 与 `tls_key` 按字段独立应用，可混合 stored 与显式来源（例如 stored 证书 + 显式 `--tls-key`），并一起写回；只给出一侧时启动报 `TLS 启动信息不完整：必须同时指定 --tls-cert 和 --tls-key，只提供其中一个无法启动`；证书与私钥不匹配或格式无效时 `load_tls` 失败，均发生在写回之前；CLI 没有清除已存 TLS 的 flag。
- 资源限制：`StoredSettings::limits()` 缺失字段回退内置默认，显式 0、非法大小或越界（如 `format_max_concurrency > 16`）报错；启动在写回前失败并保持 `settings.toml` 不变。`archive_max_depth` 是特例：越界被忽略而不是启动失败。
- 连接与并发（7 项，`limits.traffic`）：`max_connections`、`connection_read_timeout_secs`、`archive_extract_concurrency`、`search_concurrency`、`package_concurrency` 缺失回退内置默认、显式 0 报对应「必须是 1–4294967295 的整数（秒）」；`task_queue_limit`、`task_wait_timeout_secs` 允许 0（不排队/不等待），只受 `u32` 存储上限约束。`settings.toml` 里超过 `u32` 或负数的值不是合法整数，按「字段类型不符」只丢弃该字段并输出 `ignored invalid field` warning，写回时回退默认值。

**原子保存、锁与 revision。** `save_stored_to` 先以 `SettingsWriteLock::acquire` 打开并锁定 `<settings>.toml.lock`（`with_extension("toml.lock")`，`LockMode::Retry` 400 次 × 5ms 后报 `等待设置文件写锁超时`），可选比对 revision；若目标文件已损坏则先把原始字节保存为不覆盖旧备份的 `.bak`，再调用 `write_atomic(path, bytes, WriteMode::Private, AtomicFallback::ReadTempOrEmpty)`：

- 临时文件固定为 `<settings>.toml.tmp`；成功后 rename 到目标并删除临时文件。
- rename 失败时按 `ReadTempOrEmpty` 回退：读回临时文件内容覆盖目标，读不到则写空内容。该回退失败时目标不变，临时文件保留在磁盘上。
- 权限与锁：Unix 下以 **0600** 写入（含已有文件的收紧）；锁文件 `settings.toml.lock` 创建后不会删除；锁在 `write` 返回或 `SettingsWriteLock` 丢弃时释放。
- `settings_revision(path)` 是对文件**原始字节**做 SHA-256 的小写十六进制；文件缺失、不可读或是目录时返回空内容的哈希 `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855`；非 UTF-8 字节按原始字节哈希（而加载器此时会 warning 并回退缺省）。
- `save_stored_to_if_revision(path, settings, expected)` 在写锁内检查 `expected == settings_revision(path)`；不匹配返回 `配置已被其他实例修改，请刷新设置页后重试` 且不写文件；`expected = None` 跳过检查；缺失文件的期望值为空 hash。两个线程以同一 revision 并发保存时，恰好一个成功，另一个得到冲突错误。
- 写失败路径：父路径是普通文件 → `无法创建实例配置目录`；锁路径是目录 → `无法打开配置写锁`；目标是目录 → `无法写入` 且保留 `.tmp`。
- `effective_from_stored(stored, defaults)` 用于设置页编辑器快照：把 stored 中非空的字段覆盖到 defaults 上（重新经 serde 反序列化），不做 `archive_max_depth` 范围过滤。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 配置目录符号链接 | `MIRADOR_CONFIG_DIR` 指向已有目录的符号链接 | `config_dir`/`prepare_config_dir` 与运行记录使用 canonical 真实路径；`settings.toml` 位于其下 | 单元 + 集成 |
| 配置目录不存在 | `MIRADOR_CONFIG_DIR` 指向多层不存在路径 | `config_dir` 返回原始拼写；`prepare_config_dir` 创建并 canonicalize；`run` 正常启动 | 单元 + 集成 |
| ProjectDirs 回退 | `MIRADOR_CONFIG_DIR` 为空白，`HOME` 指向临时目录 | 配置落在 `$HOME/.../mirador`，运行单元正常启动 | 单元 + 集成 |
| 缺失/空文件 | `settings.toml` 不存在或为空 | 全部缺省、无 warning；启动写回规范形状 | 单元 + 集成（空文件另由单元覆盖） |
| 未知字段/表/注释 | 合法 TOML 含未知键、旧 `safe`/`html_port` 与 `[weird]` 表 | 已知字段生效；写回时未知键、旧键与注释被丢弃 | 单元 + 集成 |
| 损坏 TOML | `host = "broken`、`not = [valid` 等语法错误 | 启动失败并报「运行单元配置无法解析：…请修复该文件后重试」；原文件字节不变、无 `.bak`、无运行记录；容忍读取仍回退缺省（单元） | 单元 + 集成 |
| 字段类型不符 | `archive_max_depth = "abc"` 与合法 `max_preview = "8K"` 同文件 | 仅丢弃非法字段并提示 `ignored invalid field`；`max_preview` 保留；写回前备份原文件 | 单元 + 集成 |
| `[plugins]` 个别项非法 | 合法布尔项与字符串值同时存在 | 只丢弃非法项，合法项与标量字段保留；写回前备份原文件 | 单元 + 集成 |
| 非 UTF-8 | 文件为非法 UTF-8 字节 | 启动失败并报无法解析；revision 仍按原始字节哈希；容忍读取回退缺省 | 单元 |
| 旧 `root` 字段 | `settings.toml` 顶层 `root = "..."` | 启动失败并提示改为 `[roots]` 表；原文件不变、无运行记录 | 单元 + 集成 |
| `[roots]` 写回 | 首次启动/显式 `--root` 替换/多根无参重跑 | 规范写回含 `[roots]`（顺序保留、canonical 路径）、不含 `root`；表区为先 `[roots]`、后非空 `[plugins]`（如有） | 单元 + 集成 |
| `[roots]` 结构错误/空表 | `roots = "x"`、值非字符串、空 `[roots]` 且无显式 `--root` | 启动失败并报「根目录配置无效…」/「至少保留一个根目录。」；不写回 | 单元 + 集成（RUN-11） |
| stored 填充 | 仅存储 `port`/`[roots]`/`max_preview`/`verbose`/`[plugins]`，旧 `safe`/`html_port`/`no_search`/`search_*` 同在文件中，无 CLI | 启动使用 stored 值与 `[roots]` 并写回；旧键被忽略且不再写出；`archive_max_depth = 9` 被忽略为 2 | 单元 + 集成 |
| 显式覆盖 | stored 值与 `--port=...`、`--max-preview`、`--archive-max-depth=...`、`--root` | 显式值写回；显式 `--root` 整体替换已存 `[roots]`；未显式字段继续由 stored 填充；旧 `safe`/`html_port`/搜索键仍被丢弃 | 单元 + 集成 |
| 布尔不可反向关闭 | stored `verbose = true`，不加 `--verbose` | 仍为 `verbose = true`；不存在 `--no-verbose` 一类反向 flag | 单元 |
| 已删除 flag 不识别 | 命令行含 `--html-port`/`--safe`/`--trust`/`--security-level`/`--no-search`/`--search-*` | `explicit_flags` 不返回这些键，也不影响任何 stored 字段 | 单元 |
| `archive_max_depth` 越界 | stored 为 `0`/`6`/`99`/`u32::MAX` | 忽略并保留默认 2；`1..=5` 正常应用 | 单元 + 集成（9） |
| 非法资源限制 | stored `archive_max_bytes = "0"`；`format_max_concurrency = 17` | 启动/`limits()` 报具体错误，写回前失败，settings 文件不变 | 单元 + 集成（0） |
| 新增连接与并发限制 | stored `max_connections = 33`、`task_queue_limit = 0`、`task_wait_timeout_secs = 0` | 启动生效并规范写回；队列/等待 0 合法；其余 5 项 0 报「必须是 1–4294967295 的整数（秒）」且写回前失败 | 单元 + 集成（0） |
| 新增限制越界类型 | stored `max_connections = 4294967296`、`task_queue_limit = -1` | 按字段类型不符只丢弃并提示 `ignored invalid field`，写回回退默认值 | 集成 |
| TLS 混合来源 | stored 仅证书 + 显式 `--tls-key`；stored 两侧齐全；显式仅一侧 | 成对后启动 HTTPS 并写回两侧；只有单侧报 `TLS 启动信息不完整` 且不改写 | 单元 + 集成 |
| TLS 不匹配 | stored 证书/私钥与显式替换的一侧不匹配 | `load_tls` 失败，启动退出，settings 保持原值 | 手动探针（未纳入自动化；`load_tls` 由 TLS 场景覆盖） |
| 规范写回 | 启动成功 | 所有标量字段齐全；表区为先 `[roots]`、后非空 `plugins`（如有）且无 `root`；未设 TLS 省略；空 `plugins` 省略 | 单元 + 集成 |
| 落盘权限 | 首次保存及已有 0644 文件再次保存 | Unix 下目标文件权限为 0600（Private）；非 Unix 平台默认 | 单元 + 集成 |
| 备份命名 | 同一路径连续两次损坏后保存（写路径） | 第一次保存原字节到 `.bak`；第二次保留 `.bak` 并写 `.bak.1`，不覆盖旧备份 | 单元 |
| 锁与临时文件 | 启动写回/连续保存 | 生成 `settings.toml.lock` 且保留；成功保存后无 `settings.toml.tmp` | 单元 + 集成 |
| 设置页保存损坏文件 | 设置页打开期间磁盘 `settings.toml` 被外部改坏，保存覆盖 | 写路径（`SettingsWriteLock::write`，设置页保存复用）先把损坏原字节备份为 `.bak`，再写入规范配置；启动路径不做此覆盖（启动直接失败） | 单元（写路径） |
| 原子写失败 | 缺父目录；目标为目录；`publish_temp_file` 缺临时文件 | 分别为 `Temp`/`Target`/`ReadTemp` 错误；目标目录场景保留 `.tmp` | 单元 |
| 锁语义 | 两个 `OpenOptions` 句柄；`Immediate`/`Retry`/`Blocking` | `Immediate` 立即 WouldBlock；小预算重试超时；`Blocking` 等释放后获取；锁文件不删除 | 单元 |
| 写锁并发 | 持有 `SettingsWriteLock` 时另一线程保存；持锁超过重试预算 | 前者阻塞到释放后成功；超时返回 `等待设置文件写锁超时` | 单元 |
| revision 冲突 | 外部追加注释/字段后以旧 revision 保存；缺文件以空 hash 保存 | 旧 revision 冲突且不改写；缺文件空 hash 可写入；`None` 跳过检查 | 单元 |
| 并发 if_revision | 两线程携带同一 revision 同时保存 | 恰好一个成功，另一个报 `配置已被其他实例修改` | 单元 |
| 编辑器覆盖 | `effective_from_stored` 合并 `archive_max_depth = 9` | 返回 effective 保留 9（不做范围过滤），但启动路径忽略该值 | 单元 |

## 验证映射

- 夹具：[`tests/fixtures/settings/config/SET-01/README.md`](../../../../tests/fixtures/settings/config/SET-01/README.md)。`root/` 只含可启动的 `doc.md`、`notes.txt`；所有配置、损坏文件、自签证书与并发状态都在临时目录生成。
- 单元测试：`tests/unit_settings.rs::config::set_01_settings_priority_tolerance_and_atomic_save`，位于 [`tests/unit/settings/config/set_01_settings_priority_tolerance_and_atomic_save.rs`](../../../../tests/unit/settings/config/set_01_settings_priority_tolerance_and_atomic_save.rs)。覆盖配置目录解析与创建、缺省/未知/逐字段容错/`[plugins]` 部分非法、严格加载（损坏 TOML、非 UTF-8、旧 `root`、`[roots]` 结构）与容忍读取回退、`[roots]` 规范写回与顺序、写路径备份与不覆盖旧备份、`explicit_flags` 与 `apply_stored` 全字段优先级（含 `--root` 与连接/并发 7 个 flag）、已删除 flag 不识别、`archive_max_depth`/布尔/TLS 边界、资源限制与连接/并发限制校验（正数项 0 报错、队列/等待 0 与 `u32::MAX` 合法）、`effective_from_stored`、revision 原始字节与空 hash、0600 权限与锁文件/临时文件、失败注入、Retry 超时、并发写锁与并发 if_revision、`fsutil` 原子写/publish/锁模式。symlink 与缺失嵌套目录用例直接调用显式 `config_dir_from`/`prepare_config_dir_from`/`plugins_path_display_in`；只有空白 `MIRADOR_CONFIG_DIR` 回退 `ProjectDirs` 依赖进程级 `HOME`/`XDG_CONFIG_HOME`，由父测试启动同一测试二进制的唯一 `#[ignore]` helper 子进程验证。
- 集成测试：`tests/integration/settings/config.mjs` 的 `SET-01`（`browser: false`），使用真实二进制、临时配置目录、临时自签证书，验证配置目录符号链接/创建/ProjectDirs、stored 启动（`[roots]`）与规范写回（含连接/并发 7 项，队列/等待 0 保留）、旧 `safe`/`html_port`/`no_search`/`search_*` 被忽略且不再写回、显式 `--flag=value` 覆盖、布尔不可反向关闭、损坏 TOML 与旧 `root` 启动失败且原文件不变、字段级容错与字节备份（含超 u32/负数的连接限制回落默认）、非法 stored 限制快速失败（`archive_max_bytes = 0` 与 `max_connections = 0`）、TLS 混合与不完整配置、0600 权限。
- 相关源码内建测试：`src/fsutil.rs` 的 `write_atomic_with` 注入 rename 失败用例覆盖 `Memory`/`ReadTempOrEmpty` 回退成功路径与读回失败写空行为；这些私有注入点不通过库公开 API 暴露。

## 实现入口

- [`src/config_dir.rs`](../../../../src/config_dir.rs)：`config_dir`/`config_dir_from`、`prepare_config_dir`/`prepare_config_dir_from`（`src/settings.rs` 保留兼容重导出）；
- [`src/settings.rs`](../../../../src/settings.rs)：`plugins_path_display_in`、`StoredSettings`（`roots: Option<RootMap>`）、`EffectiveSettings::{from_cli,from_cli_roots,to_stored}`、`effective_from_stored`、`root_set_from_map`、`StoredSettings::limits`、`load_stored_checked`、`analyze_stored_text`、`load_stored_from`、`resolve_run_roots`、`settings_revision`、`save_stored_to`、`save_stored_to_if_revision`、`SettingsWriteLock`、`explicit_flags`、`apply_stored`。
- [`src/roots.rs`](../../../../src/roots.rs)：`RootMap`、`RootSet`、根名/路径校验与 `[roots]` 反序列化。
- [`src/fsutil.rs`](../../../../src/fsutil.rs)：`WriteMode`、`AtomicFallback`、`WriteError`、`atomic_temp_path`、`write_file`/`write_private`/`write_atomic`、`publish_temp_file`、`LockMode`、`open_lock`/`acquire_lock`/`retry_lock`。
- [`src/main.rs`](../../../../src/main.rs)：`run` 的配置目录准备、stored 加载、`apply_stored`、根目录/限制/TLS 解析与写回顺序。
- [`src/limits.rs`](../../../../src/limits.rs)：`parse_size_for`（大小语法解析，`src/cli.rs` 保留兼容重导出）；[`src/cli.rs`](../../../../src/cli.rs)：flag 定义、`Cli::limits`、`Cli::tls_files`。
- [`src/server/settings_ui/save.rs`](../../../../src/server/settings_ui/save.rs)：设置页保存复用 `SettingsWriteLock` 做 revision 校验与锁内写入（字段解析见 SET-07，冲突反馈见 SET-08，TLS 上传见 SET-10）。

## 已知边界

- `settings.toml` 的损坏保护只在写入路径保留 `.bak` 原始字节：非根字段类型非法（启动容错）或设置页保存覆盖已损坏文件时，先备份再写规范内容；被丢弃的非法字段不会写回，合法字段与 CLI 覆盖后的生效配置会成为新的规范内容。启动写回对合法文件仍会抹掉注释与未知键，不提供注释保留或结构诊断文件。
- 启动路径不再对语法无法解析、非 UTF-8、旧 `root` 或 `[roots]` 结构错误回退缺省，也不改写/备份原文件；这些文件必须先修复（旧 `root` 需手动改为 `[roots]` 表）。只有非根字段类型错误才做逐字段恢复；容忍读取器（设置页快照）仍回退缺省。备份文件本身不参与 revision 计算。
- `verbose` 无反向 CLI flag：stored 为 `true` 时命令行不能关闭，只能改设置页或直接改文件。旧 `settings.toml` 中的 `safe`/`html_port`/`no_search`/`search_*` 视为未知键被忽略，不告警也不触发备份保护，下次写回不再出现。
- `archive_max_depth` 的范围过滤只存在于 `apply_stored`（启动路径）；`effective_from_stored` 会把 stored 的越界值（如 9）原样带入设置页快照，而运行时仍按默认 2 生效。设置页保存会按 1–5 重新校验（SET-07）。
- 根集合的优先级、校验与旧运行记录不兼容见 RUN-11；`StoredSettings` 不再读取或写回顶层 `root`，旧格式启动即失败并提示手动改为 `[roots]` 表。
- CLI 无法清除已存储的 TLS 配置；只给出一侧或匹配失败时启动失败且不改写 settings。
- 公开 API 无法在 Unix 上构造“rename 失败但目标重写成功”的场景；`Memory`/`ReadTempOrEmpty` 回退成功路径由 `src/fsutil.rs` 的注入式内建测试覆盖。公开 API 可达的失败路径中，目标为目录时回退失败会留下 `settings.toml.tmp`；成功路径会清理临时文件。
- 文件锁是进程/句柄级 advisory lock：锁文件不删除、不记录持有者；写锁重试预算约 2 秒（400×5ms）后报超时。并发安全依赖锁内 revision 比对，而不是禁止并发写入。
- 缺失文件与不可读/目录路径的 `settings_revision` 都是空内容哈希；空文件的 revision 也相同。设置页只能通过 revision 判断“文件字节是否变化”，无法区分文件缺失与空文件。
- `apply_stored` 不校验大小/范围（`archive_max_depth` 除外）；资源限制在后续 `limits()` 中统一校验，非法值导致启动失败而不写回。`StoredSettings::limits` 对缺失字段回退默认，但显式 0 一律报错（0 不代表不限制）。
- `config_dir` 对不存在目录返回原始拼写而非 canonical 路径，只有 `prepare_config_dir` 与运行记录路径保证 canonical；直接调用 `config_dir` 拼出的显示字符串（如传给 `plugins_path_display_in` 的目录）在目录尚未创建时可能是原始拼写。
