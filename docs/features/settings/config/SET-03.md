---
id: SET-03
fixture: tests/fixtures/settings/config/SET-03
unit: tests/unit_settings.rs::config::set_03_plugins_shared_diagnostics_and_revision
integration: tests/integration/settings/config.mjs
---

# SET-03 plugins.toml 共享、诊断与 revision

## 行为

`plugins.toml` 位于 `<配置目录>/plugins.toml`，是跨运行单元共享的插件/格式化器配置，当前结构：

```toml
format_max_upload_bytes = "256M"

[formatter_paths]
biome = "/opt/homebrew/bin/biome"
```

`format_max_upload_bytes` 是全局保存时上传格式化器可执行文件的上限（字符串大小，默认 `256M`）；`[formatter_paths]` 是工具命令名到绝对路径的映射。两者缺失都取默认（`[formatter_paths]` 为空、上传上限 `256M`），未知顶层键被忽略。旧版本写入的 `[plugins]` 表已废弃：与其他未知顶层键一样被静默忽略（不进入 `PluginConfig`、不产生诊断、不参与宿主组合），也不在保存时写回（见下）；旧表即使值类型非法也不会导致整份配置解析失败。设置保存先校验会话再读取 multipart；全局/运行单元设置路由显式关闭 axum 默认 2 MiB 请求体限制，上传大小分别由 `format_max_upload_bytes` 与 TLS 每文件 1 MB 校验。

**读取与诊断。** `load_plugin_config_in(dir)` 每次调用都重新读取磁盘，返回 `(PluginConfig, Vec<String> diagnostics)`：

| 文件状态 | 结果 |
|---|---|
| 文件缺失 | 默认配置，无诊断 |
| 读取失败（如非 UTF-8） | 默认配置，诊断 `插件配置 <路径> 无法读取: <错误>` |
| TOML 解析失败（语法错误等） | 默认配置，诊断 `插件配置 <路径> 解析失败: <错误>` |
| `formatter_paths` 中的未知工具命令 | 丢弃该项，诊断 `未知的格式化器路径配置: <command>` |
| `formatter_paths` 值为空或全空白 | 静默忽略，无诊断 |
| `formatter_paths` 值不是服务器平台绝对路径（相对路径，或 Unix 上的 Windows 盘符/Windows 上的 POSIX 路径） | 丢弃该项，诊断 `无效的格式化器路径配置: <command>（必须是服务器上的绝对路径）` |
| 受支持工具的路径值前后空白 | 去除首尾空白后保留；加载层校验服务器平台绝对路径，相对路径被丢弃并产生诊断 |
| `format_max_upload_bytes` 缺失 | 使用 `256M` |
| 上传上限大小非法（如 `abc`） | 回退 `256M`，诊断 `无效的 格式化器上传上限: <raw>，已使用默认值` |
| 上传上限为 `0` | 回退 `256M`，诊断 `格式化器上传上限必须大于 0，已使用默认值` |
| 上传上限为合法正数文本 | 保留 trim 后的原始文本（如 `16M`、`1024`） |
| 旧文件含 `[plugins]` 表（有效 `String -> bool` 映射） | 表被静默忽略：不进入 `PluginConfig`、不产生诊断；其余字段正常加载 |
| 旧 `[plugins]` 值类型非法（如字符串/数组） | 该表不参与解析，与未知顶层键一样被静默忽略；不导致整份配置解析失败，其余字段正常加载 |

工具命令白名单固定为 9 个：`biome`、`rustfmt`、`gofmt`、`ruff`、`clang-format`、`shfmt`、`fish_indent`、`stylua`、`tombi`。`is_supported_system_tool` 对 `black`、`prettier`、`biome-json` 等返回 false；`PluginHost::formatter_tool_commands()` 去重后返回 9 个 `(command, label)`。`format_max_upload_limit_in(dir)` 每次调用都重新读取文件并解析：合法且 >0 返回字节数，否则返回 `DEFAULT_FORMAT_MAX_UPLOAD_BYTES`（256 MiB）。

**诊断的可见性。** `load_plugin_config_in` 的诊断在 `PluginHost::load` 中并入 `host.diagnostics`，由运行单元设置页的「插件与能力」页脚（`ul.plugin-diagnostics`）展示；全局设置页读取插件配置时丢弃诊断（`let (plugin_config, _) = load_plugin_config_in(dir)`），因此非法上传上限、未知工具路径的诊断都不会出现在全局设置页。空路径不会产生诊断；旧 `[plugins]` 表被静默忽略，不产生任何诊断。

**旧 `[plugins]` 表已废弃。** `PluginConfig` 不再包含 overrides 字段；`PluginConfigFile` 也不再建模 `[plugins]` 表，`plugins.toml` 中的旧 `[plugins]` 表与其他未知顶层键一样被 serde 静默忽略（不产生诊断，值类型非法也不影响整份配置解析），不参与宿主组合，也不在保存时写回。`PluginHost::load(overrides)` 仍只消费调用方传入的 overrides（运行单元 `settings.toml` 的 `[plugins]` 映射，见 SET-01）；把 `format-prettier = false` 写进共享 `plugins.toml` 不会关闭宿主插件，也不会出现忽略诊断。全局保存按新形状写入（无 `[plugins]`），旧文件下次保存后被自然清理。

**revision。** `plugin_config_revision_in(dir)` 对可读 `plugins.toml` 的**原始字节**做 SHA-256 小写十六进制；文件缺失返回 `missing`、存在但不可读/是目录返回 `unreadable`、空文件才是空内容哈希 `e3b0c442...`（三态互不相同）。注释/空白等任何字节变化都会改变 revision；损坏 TOML 与非 UTF-8 字节仍按实际原始字节哈希（尽管加载会回退默认并产生诊断）。全局设置页把该值渲染到隐藏字段 `plugins_revision`。

**准备与提交。** `prepare_plugin_config_update_in(dir, expected_revision, update)`：

1. 解析 `MIRADOR_CONFIG_DIR`（不可用时报 `配置目录不可用`），以 `LockMode::Blocking` 打开并锁定 `<配置目录>/plugins.lock`（文件不删除）。
2. 在锁内读取当前 revision：若为 `unreadable` 返回 `无法读取插件配置：<路径>` 并释放锁、不写文件（不按空配置覆盖）；否则比对 `expected_revision == current`，不匹配返回 `插件配置已被其他实例修改，请刷新设置页后重试` 并释放锁。
3. 调用 `load_plugin_config_in(dir)`（注意：会丢弃读取诊断并按默认值加载不可解析文件），把当前 `formatter_paths`/`format_max_upload_bytes` 交给 `update` 闭包修改；闭包返回错误时原样返回、解锁且不写。旧 `[plugins]` 不进入闭包上下文，必然被丢弃。
4. 序列化为 `PluginConfigFile { format_max_upload_bytes: Some(...), formatter_paths }` 的 pretty TOML（不含旧 `[plugins]` 表）并保存在内存中，**不写盘**；`plugins.toml` 保持原样，revision 不变。
5. `write()` 调用 `write_atomic(path, text, WriteMode::Private, AtomicFallback::ReadTempOrEmpty)` 写入但**不释放锁**；`commit()` 是写后释放锁的快捷封装，`PreparedPluginConfigUpdate` 在 commit 前丢弃只释放锁。`update_plugin_config_in` 是 prepare+commit 的快捷封装。

写入形状固定为：`format_max_upload_bytes = "<值>"` 标量在前，随后 `[formatter_paths]` 表（为空时省略该表）；**不再写出 `[plugins]` 表**。全局保存时 `formatter_paths` 由表单的 `formatter_path_*` 字段整体重建；未知工具参数返回 400 `不支持的格式化工具：<command>`，非绝对路径返回 400 `<command> 的路径必须是服务器上的绝对路径`，路径过长或含 NUL/换行返回 400 格式错误；空字符串表示清除该工具路径。因此保存会丢弃 `plugins.toml` 里已有的未知工具项、空路径项与旧 `[plugins]` 表；`format_max_upload_bytes` 在表单未提供 `format_max_upload_bytes`/`_value` 字段时保留当前文件值，否则按表单值校验（0 报错 `格式化器上传上限必须大于 0`）并写入。**双值与回显**：同一格同时提交非空路径与上传文件时，从 `plugins.toml` 读到的当前 `formatter_paths` 值等于提交路径则视为旧页面/无 JS 的回显，由上传替换；不同新路径返回 400 `格式化器 <command> 不能既填路径又上传文件，请刷新页面后重试。`，不写工具或配置。校验顺序为路径校验 → 上传上限 413 → 双值 400 → 格式化器身份校验 400 → 插件 revision 409 → 写工具/提交；身份校验对全部非空 formatter 格执行（上传必验、已存在路径探测、缺失路径跳过），失败不写工具/配置并清理临时探测文件，详见 SET-06；配置结构与整体替换语义不变（空值仍表示清除）。`plugins.lock` 在成功后保留；成功提交后不留下 `plugins.toml.tmp`；失败时按 SET-02 的回滚流程清理临时文件并恢复旧配置。

**共享与生效时机。**

- `formatter_paths`：宿主在进程启动时由 `PluginHost::load(&effective.plugins)` 读取一次（主服务与按需设置页进程各自加载）。工具解析顺序为配置的绝对可执行路径 → `PATH` 探测 → 内置回退；配了不存在/不可执行的路径会回退 PATH，并可能让 `format-system-<command>` 记录为不可用（找不到可执行文件）。运行中的进程不会感知 `plugins.toml` 的后续修改；保存并重启或新启动的运行单元才会使用新路径。改配置后旧单元继续用旧提供者、新单元使用新配置（集成实测：`.json` 从 `system-biome-json` 切回 `prettier-json`）。
- 上传上限：只在全局保存上传工具文件时生效。`format_max_upload_limit_in(dir)` 每次调用重新读文件；全局表单省略限制字段时使用当前文件的有效上限；同一次保存里提高上限并上传大文件会按新上限校验并写入新值，否则超限返回 413 `可执行文件超过上传上限（<大小> 字节）`，且不写任何配置文件或工具文件。该上限不限制 `/_format` 的格式化输入/输出（那由运行单元 `settings.toml` 的 `format_max_output_bytes`/`format_max_concurrency` 控制）。
- 工具文件：全局保存把上传的可执行文件写入 `<配置目录>/tools/<command>-<sha256(bytes) 前 6 字节的 12 位十六进制>`（Windows 加 `.exe`），目录与文件权限为 0755；先写 `.command.tmp` 再 rename，失败时删目标重试/直接写。内容寻址：相同字节重复上传复用同一路径并覆盖，不同字节生成新文件；成功提交后回收未被 `formatter_paths` 引用的 `<command>-<12hex>` 旧工具文件（临时/手工文件不动）；路径写入 `plugins.toml` 的 `formatter_paths` 使用 canonical 配置目录的绝对路径。上传大小校验与双值校验都在写工具文件与提交配置之前执行；revision 冲突、双值 400 或上传校验失败时不会写工具文件或配置；配置提交失败时本次新建的工具文件会被回滚删除（见 SET-02 提交与回滚）。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 缺失 plugins.toml | 全新配置目录 | 默认配置、无诊断；`format_max_upload_limit_in(dir)` 为 256 MiB；revision 为 `missing`（与空文件哈希不同）；全局页显示默认 256 MB | 单元 + 集成 |
| 合法配置读取 | `[plugins]` 两项（旧表）、受支持/未知/空路径、上传上限 ` 16M ` | 旧表被静默忽略且不进入 `PluginConfig`；仅保留 trim 后受支持路径；诊断仅含未知工具一条（旧表不产生诊断）；上限 "16M" 且生效为 16 MiB；revision 为原始字节哈希 | 单元 |
| 未知工具路径 | `black = "/opt/black"`，`biome` 等受支持项并存 | `未知的格式化器路径配置: black`，其余项照常加载 | 单元 + 集成（设置页诊断） |
| 空/空白路径 | `biome = "   "` | 静默忽略，无诊断，不进入 `formatter_paths` | 单元 + 集成 |
| 相对路径 | `biome = "relative/biome"`；跨平台盘符/路径 | 加载层丢弃并诊断 `无效的格式化器路径配置: biome（必须是服务器上的绝对路径）`；宿主回退 PATH；全局表单提交返回 400 非绝对路径 | 单元（加载；宿主绝对路径与表单 400 跨功能点见 PLG-04/SET-06） |
| 上传上限非法 | `format_max_upload_bytes = "abc"` | 回退 `256M`，诊断 `无效的 格式化器上传上限: abc，已使用默认值`，`format_max_upload_limit_in` 为 256 MiB | 单元 |
| 上传上限为 0 | `format_max_upload_bytes = "0"` | 回退 `256M`，诊断 `格式化器上传上限必须大于 0，已使用默认值`；设置页展示该诊断 | 单元 + 集成 |
| 损坏 TOML | `plugins = [` | 诊断含 `解析失败` 与路径；默认配置；revision 仍为损坏字节的哈希 | 单元 |
| 非 UTF-8 | 非法 UTF-8 字节 | revision 为原始字节哈希；诊断含 `无法读取`；默认配置与默认上限 | 单元 |
| revision 原始字节 | 追加注释/外部修改 | `plugins_revision` 改变且等于原始字节哈希；外部篡改后旧 revision 提交得到 409，配置/工具都不写 | 单元 + 集成 |
| 缺 revision | 表单省略 `plugins_revision` | 400 `全局设置页缺少配置版本，请刷新设置页后重试`；不写任何文件 | 集成 |
| 暂存不落盘 | `prepare_plugin_config_update_in` 后丢弃/提交前读取 | 文件不存在或字节不变、revision 不变；drop 释放锁 | 单元 |
| 锁内 revision 与阻塞 | 准备后另一线程同 revision prepare；提交后其检查 | 第二个 prepare 阻塞到 commit 后得到 `插件配置已被其他实例修改` | 单元 |
| 更新失败 | 闭包返回 `Err("boom")` | 原错误返回；文件不变；锁释放，后续 prepare 可进行 | 单元 |
| 整体重写形状 | 已有旧 `[plugins]`、未知/空路径、上传上限 32M，更新一个路径 | 旧 `[plugins]` 被丢弃、不写出；上限保留；未知/空路径被清除；保留路径与新路径并存；旧 revision 被拒绝；新 revision 匹配文件；写入以标量 `format_max_upload_bytes` 开头 | 单元 |
| 清空路径 | 闭包清空 `formatter_paths` | `[formatter_paths]` 表省略；不写 `[plugins]`；上传上限仍写出 | 单元 |
| 全局保存形状 | 表单只提交部分路径，无上传/无上限字段；旧文件含 `[plugins]` | 保留当前 `format_max_upload_bytes`；写出标量 + `[formatter_paths]` 的新形状且不含 `[plugins]`；`formatter_paths` 按表单整体替换并丢弃未知/空项 | 集成 |
| 双值冲突 | 当前路径 16B 上限下提交新路径 + 小文件 | 400 `格式化器 biome 不能既填路径又上传文件，请刷新页面后重试。`；`plugins.toml` 与 `tools/` 不变 | 集成 |
| 身份校验顺序 | 有效上传但 revision 过期；错文件 + 旧 revision；错文件 + 缺 revision | 有效上传 + 旧 revision：身份校验通过后 409；错文件 + 旧 revision：身份校验先失败返回 400 + 汇总/`errors`；错文件 + 缺 revision：缺版本 400 先于身份校验；全部不写盘 | 集成 |
| 当前值回显 | 提交当前已保存路径 + 新文件 | 视为旧页面回显，上传替换该格；`plugins.toml` 指向新工具，旧工具保留 | 集成 |
| 旧 `[plugins]` 静默忽略 | `plugins.toml` 写 `format-prettier = false` 或非法值类型，运行单元未覆盖 | 宿主仍启用 Prettier（设置页勾选、`.json` 提供者为 `prettier-json`）；运行单元设置页诊断区不出现旧表诊断；运行不重写文件，下次全局保存后 `[plugins]` 消失 | 单元 + 集成 |
| 宿主读取覆盖 | `PluginHost::load(&BTreeMap::new())` 与传入 `format-prettier=false` | 前者 Prettier active；后者 Disabled 且 `reason=插件配置中已关闭` | 单元 |
| 路径生效时机 | 配置 `biome` 指向可执行文件启动单元 A，运行中改写 plugins.toml，再启动 B | A 持续使用 `system-biome-json`；B 回退 `prettier-json` | 集成 |
| 内容寻址工具 | 同一字节重复上传 / 新字节上传 / 不同命令同字节 | 文件名 `<command>-<12hex>`；同字节复用同路径；新字节新增文件且旧文件保留 | 集成 |
| 工具权限 | 上传后可执行文件与 tools 目录 | 文件 0755、字节一致、绝对路径写入 `formatter_paths` | 集成 |
| 上传上限执行 | 当前文件上限 128B，上传 200B 探针脚本；同一保存把上限改为 1024B 再上传 | 前者 413 `可执行文件超过上传上限（128 字节）` 且不写配置/工具；后者 303，写入新上限与工具文件 | 集成 |
| 诊断可见性 | 非法上限 + 未知工具路径 | 运行单元设置页 `plugin-diagnostics` 列出对应诊断；全局页不展示诊断列表 | 单元（宿主诊断）+ 集成 |

## 验证映射

- 夹具：[`tests/fixtures/settings/config/SET-03/README.md`](../../../../tests/fixtures/settings/config/SET-03/README.md)。`root/` 含 `doc.md`、`script.js`、`data.json`；`plugins.toml`、`plugins.lock`、`tools/`、可执行假工具、运行单元与全局设置进程均在临时配置目录生成。
- 单元测试：`tests/unit_settings.rs::config::set_03_plugins_shared_diagnostics_and_revision`，位于 [`tests/unit/settings/config/set_03_plugins_shared_diagnostics_and_revision.rs`](../../../../tests/unit/settings/config/set_03_plugins_shared_diagnostics_and_revision.rs)。覆盖默认值、工具白名单/命令列表、合法与未知/空/相对路径、非法与 0 上传上限、损坏/非 UTF-8 读取与原始字节 revision、prepare 暂存/阻塞锁/revision/闭包失败/整体重写/清空路径、旧 `[plugins]`（含非法值类型）静默忽略且不进入 `PluginConfig`、产生零诊断、重写后不写 `[plugins]`、宿主只消费传入 overrides、路径在宿主启动时生效、诊断并入宿主。测试直接向显式临时目录调用 `load_plugin_config_in`/`format_max_upload_limit_in`/`plugin_config_revision_in`/`prepare_plugin_config_update_in`/`update_plugin_config_in`，宿主消费用例用 `PluginHostEnv::default().with_config_dir(...).with_path_dirs(...)` + `PluginHost::load_with_env` 注入，不改进程环境、不启动 helper 子进程。
- 集成测试：`tests/integration/settings/config.mjs` 的 `SET-03`（`browser: false`），使用真实二进制、受控 `PATH`、临时配置目录与工具文件（假工具脚本会响应 `--version` 工具名探测；上传上限场景使用 128B 基础上限），覆盖全局页默认上限/revision、运行单元设置页诊断、旧 `[plugins]` 静默忽略且不生效（页面不出现旧表诊断）、原始字节 revision 与 409、缺 revision 400、旧 revision + 错文件身份校验 400 先于 409、缺 revision + 错文件缺版本 400、全局保存新形状（丢弃旧 `[plugins]`）、内容寻址上传与 0755、`tools/` 目录 0755 与 `plugins.lock` 保留、上传上限拒绝/同保存提升、双值 400 与当前值回显替换、路径跨进程生效时机；另上传 2.5 MiB 工具（同一保存把上限调为 4M），验证设置保存不被 axum 默认 2 MiB multipart 请求体上限拦截。
- 提交失败回滚、0600 权限与临时文件清理在 SET-02 的集成场景与 config 单元测试中断言；工具上传 UI/字段校验属于 SET-06/SET-07，本功能只覆盖配置持久化与共享边界。

## 实现入口

- [`src/domain/plugin/config.rs`](../../../../src/domain/plugin/config.rs)：`PluginConfigFile`、`PluginConfig`、`load_plugin_config_in`、`validated_upload_limit`、`format_max_upload_limit_in`、`plugin_config_revision_in`、`lock_plugin_config_dir`、`PreparedPluginConfigUpdate`、`prepare_plugin_config_update_in`、`update_plugin_config_in`。
- [`src/domain/plugin/mod.rs`](../../../../src/domain/plugin/mod.rs)：`PluginHost::load`（从进程环境快照组合）与 `PluginHost::load_with_env`（读取显式 `PluginHostEnv`：配置目录、显式 PATH、插件目录、formatter 环境快照；宿主启动时解析工具路径、把配置诊断并入 `diagnostics`）、`formatter_tool_commands`、`is_supported_system_tool`、`PluginHost::with_format_limits`。
- [`src/http/settings_ui/global/mod.rs`](../../../../src/http/settings_ui/global/mod.rs)（facade）与 `global/{page,commit,save,stream}.rs`：全局设置页渲染 `formatter_path_*` 与上传上限、`prepare_global_plugins`、上传校验与提交顺序。
- [`src/http/settings_ui/plugins.rs`](../../../../src/http/settings_ui/plugins.rs)：`formatter_paths_from_form`、`plugin_summary_html`（诊断展示）。
- [`src/http/settings_ui/form.rs`](../../../../src/http/settings_ui/form.rs)：`uploaded_tool_path`（内容寻址命名）、`save_uploaded_tool`（0755 权限与临时文件）。
- [`src/composition/boot.rs`](../../../../src/composition/boot.rs) 与 [`src/http/settings_ui/process.rs`](../../../../src/http/settings_ui/process.rs)：进程启动时用 `PluginHostEnv::for_config_dir(runtime_ctx.base_dir)` + `PluginHost::load_with_env(&effective.plugins)`；[`src/core/limits.rs`](../../../../src/core/limits.rs)：默认上传上限与格式化限制。

## 行为边界

- **旧 `[plugins]` 表已废弃（D13；2026-12-30 起静默忽略）**：`plugins.toml` 的 `[plugins]` 不进入 `PluginConfig`、不被宿主消费，也不产生诊断；该表与未知顶层键一样被静默忽略（含非法值类型的旧表也不会导致整份配置解析失败），全局保存按新形状写回并清理该表。插件开关的唯一生效来源是运行单元 `settings.toml` 的 `[plugins]`（见 SET-01）。
- **全局页不展示插件配置诊断（行为边界）**：`load_plugin_config_in` 返回的诊断只在运行单元设置页的插件页脚出现；全局页丢弃诊断。上传上限非法、未知工具/相对路径在全局页表现为回退/忽略，保存后相应项被清理、诊断随之消失；诊断的可见入口固定为运行单元设置页。
- 若原 `plugins.toml` 解析失败，加载得到默认空配置并按新形状覆盖保存（损坏内容被替换）；`[formatter_paths]` 每次全局保存按表单整体替换，因此手写的未知工具/空路径/未在表单出现的受支持工具路径都会在保存时丢失。旧 `[plugins]` 表在下一次全局保存后消失。
- 加载层、全局表单与宿主共用同一平台绝对路径规则（`core::path_policy::is_server_absolute_path`）：Unix 只接受 `/…`，Windows 只接受盘符/UNC 绝对路径；相对路径或跨平台拼写在加载层被丢弃并产生诊断，宿主回退 PATH；全局表单提交 400，错误 `field` 为 `formatter_path_<command>`，确认弹窗可定位；格式化器双值 400 同样带该字段。设置元数据 manifest 的 `platform` 字段（`unix`/`windows`）供客户端采用同一规则，服务端仍为权威（见 SET-07）。
- `plugins.toml` 以 `WriteMode::Private`（Unix 0600）原子落盘；`plugins.lock` 保留不删除；正常提交清理 `plugins.toml.tmp`。提交失败由 SET-02 回滚流程清理临时文件并恢复旧配置；若回滚写入本身失败，只记录 stderr warning。
- 全局保存只写 `plugins.toml` 与 `tools/`（见 SET-02）；`plugins.lock` 从 prepare 持有到 commit/回滚结束，提交失败时在锁内回滚，但不是文件系统级原子事务。
- revision 基于原始字节：注释、空白变化同样算修改；缺失（`missing`）、空文件（空内容哈希）与不可读/目录（`unreadable`）三态可区分；不可读目标在 prepare 阶段就被拒绝；非 UTF-8 文件可被哈希但加载只能是默认配置 + 诊断，随后若成功保存会被规范内容覆盖。
- `prepare_plugin_config_update_in` 在加载损坏的 `plugins.toml` 时使用默认配置（诊断被丢弃），提交会把损坏内容替换为规范形状；调用方不能通过返回值得知原文件损坏。
- `formatter_paths` 的生效时机是宿主进程启动；运行中修改文件不会热更新（设置页保存只落盘，需重启/新启动单元）；上传上限则在每次全局保存时实时读取，不需要重启宿主。
- 上传上限只约束全局设置页的可执行文件上传，不约束 `/_format` 的输入/输出大小（由运行单元 `format_max_output_bytes`/`format_max_concurrency` 与 SET-01 的资源限制控制）。
- 工具文件为内容寻址并自动回收：成功提交后删除未被 `formatter_paths` 引用的 `<command>-<12hex>` 文件；相同字节相同命令复用同一路径；失败提交不回收旧文件。
- 工具路径的“配置绝对路径 → PATH → 内置回退”顺序意味着配置了不存在/不可执行路径不会报错，而是静默回退；只有全部找不到时系统工具插件记录为不可用（`找不到可执行文件...`），配置诊断包含配置解析、上传上限、未知/空/无效路径（相对或跨平台拼写）。
