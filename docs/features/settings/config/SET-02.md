---
id: SET-02
fixture: tests/fixtures/settings/config/SET-02
unit: tests/unit_settings.rs::config::set_02_global_save_transaction
integration: tests/integration/settings/config.mjs
---

# SET-02 全局设置保存事务与回滚

## 行为

`mirador settings-link --global` 打开的全局设置页只编辑共享的格式化器/工具配置
（`plugins.toml` + `tools/`）。一次全局保存把 `plugins.toml` 与本次上传的格式化器工具作为
一个事务提交：先校验并暂存配置，再写工具文件，最后写配置；提交失败时恢复 `plugins.toml`
快照、清理临时文件并删除本次新上传的工具。旧 `trust.toml` 不再读取、写入或创建。

**页面与表单。** 全局页由独立设置进程提供（HTTP、`127.0.0.1:0`、设置链接会话，见 SET-04），
使用设置页外壳（`<title>全局设置 · mirador</title>`、`<h1>全局设置</h1>`、`data-islands="settings"`）。
表单包含「配置文件位置」卡（`plugins.toml` 与 `tools/` 两个路径及复制按钮）、「格式化器与工具」
组（9 个 `formatter_path_<command>` + `formatter_file_<command>`、`format_max_upload_bytes` 数值+
单位、一个帮助入口）、唯一「保存」按钮、确认弹窗与隐藏字段 `csrf`、`plugins_revision`。页面
不再有 Trust 路径行、Trust 与安全级别组、Trust 列表/空态/添加/模板/帮助、`trust_revision`
隐藏字段，也不再渲染运行单元字段、插件卡片或插件提供者区块。表单初始值来自当前
`plugins.toml`；`plugins_revision` 是文件原始字节的 SHA-256，缺失为 `missing`、不可读/目录为 `unreadable`、空文件才是空内容哈希 `e3b0c442...`（三态互不相同）。

**请求校验顺序（`global_settings_save`）。**

1. 标记/方法守卫、会话（无效会话 404 或结束页）、`save_lock` 串行化；读取 multipart
   （非法/超限分片在 `read_save_form` 阶段返回 400/413）。TLS 上传字段被解析但不参与全局保存。
2. CSRF（403 `设置请求已失效，请刷新设置页后重试`）与 Origin 同源（403 `不允许的跨站提交`）。
3. `plugins_revision` 必须存在且非空，否则 400 `全局设置页缺少配置版本，请刷新设置页后重试`，
   不写任何文件。
4. 上传上限：表单带 `format_max_upload_bytes`/`_value` 时解析并校验（0 报 400
   `格式化器上传上限必须大于 0`，非法大小按大小错误文案）；省略时保留当前文件的有效上限。
5. `formatter_path_*`：未知工具 400 `不支持的格式化工具：<command>`；非绝对路径 400
   `<command> 的路径必须是服务器上的绝对路径`；含 NUL/换行或超过 4096 字符 400 格式错误；
   空值忽略；按键整体替换 `formatter_paths`。
6. 上传的 `formatter_file_<command>`：仅受支持命令（否则 400 `不支持的格式化工具上传`）；
   非空且带文件名的字节按本次保存的有效上限校验，超限 413
   `可执行文件超过上传上限（<大小> 字节）`，此时不写配置、不写工具；空文件忽略。
7. 双值规则：从 `plugins.toml` 读一次当前 `formatter_paths`；同一格同时提交非空路径与新文件
   时，路径等于当前已保存值（旧页面/无 JS 回显）视为回显并由上传替换；不同新路径则 400
   `格式化器 <command> 不能既填路径又上传文件，请刷新页面后重试。`，不写工具与配置。
8. `prepare_global_plugins`：在 `plugins.lock`（`LockMode::Blocking`）内比对 `plugins_revision`；
   不匹配返回 409 `保存全局设置失败：插件配置已被其他实例修改，请刷新设置页后重试`，不写任何
   文件；随后把上传工具的目标路径覆盖进对应 `formatter_paths` 并把新文本暂存在内存，**不写盘**。
9. `write_global_settings`：快照 `plugins.toml`，写本次工具文件，再在仍持有 `plugins.lock` 的
   情况下写入暂存的 `plugins.toml`。

**工具文件。** 上传字节写入 `<配置目录>/tools/<command>-<sha256(bytes) 前 6 字节的 12 位十六进制>`
（Windows 加 `.exe`），内容寻址：相同字节重复上传复用同一路径并覆盖，新字节生成新文件。成功提交后会回收 `tools/` 下不再被 `formatter_paths` 引用的内容寻址工具文件（旧版本、切换/清空槽位后的旧工具）；临时文件与用户手工放置的非内容寻址文件不回收。`tools/` 目录 0755，工具文件 0755；先写 `.<command>.tmp` 再 rename（失败时删目标
重试或直接写）。写入失败会删除本次已创建的工具文件并清理临时文件，返回 500
`保存全局设置失败：<原因>`，不写配置。上传工具决定 `formatter_paths` 中对应命令的路径；
同一次保存未上传的其他命令仍按表单值写入。

**提交与回滚（`global_tx.rs`）。** `plugins.toml` 快照覆盖四种状态：文件（保留字节）、缺失、
目录、不可读。提交失败时：文件快照用 `write_atomic(..., WriteMode::Private, AtomicFallback::Memory)`
恢复；缺失快照删除非目录目标；目录/不可读快照不覆盖；删除 `plugins.toml.tmp`；删除本次新建
（提交前不存在）的工具文件；既有工具文件保留。回滚在释放 `plugins.lock` 之前完成，回滚写回
自身失败只记录 stderr `warning: could not roll back global settings: ...`。响应为 500 并带
`plugins.toml`/失败原因；`plugins.toml` 仍是目录时其快照为“目录”，回滚不会替换它。目录/权限
恢复后，同一设置会话可再次保存成功。

**成功响应。** JSON（`Accept: application/json`）返回
`{ok:true, action:"save", redirect:"/settings?__mirador=settings", plugins_revision, uploaded}`，
`uploaded` 只列本次真正上传的字段（如 `{"formatter_path_biome":"…/tools/biome-<hash>"}`），无上传
时为 `{}`；不返回 `settings_revision`，也不再返回 `trust_revision`。JSON 保存不写页面 flash。普通表单
返回 303 到干净 URL，并设置一次性 flash「全局设置已保存。」（下次页面 GET 消耗）。保存只写
共享配置，不改变正在运行实例的行为，重启或新启动的单元生效；全局页始终 HTTP，Cookie 不带
`Secure`（见 SET-10）。

**权限与并发。** `plugins.toml` 以 `WriteMode::Private` 原子写入（Unix 0600），回滚恢复同样
0600；`plugins.lock` 保留不删除；成功提交后无 `plugins.toml.tmp`。`PreparedPluginConfigUpdate`
在 prepare 到 commit/rollback 期间持有 `plugins.lock` 与内存文本；第二个 prepare 阻塞到锁释放，
随后因 revision 已变化得到冲突。丢弃未提交的 prepared 只释放锁，不改文件。库层事务约定由
单元测试覆盖，HTTP 层的页面字段、上传、回滚与 0600 由集成场景覆盖。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 全局页结构 | 全新配置目录 | 只有插件路径/工具目录、9 个 formatter 路径与上传上限、1 个帮助；无 Trust 行/组/列表/模板/帮助，无 `trust_revision` | 单元 + 集成 |
| 成功保存与上传 | 表单写其他命令路径并上传工具 | 303 + 一次性 flash；`plugins.toml` 0600 指向内容寻址工具；工具 0755、字节一致；不创建 `trust.toml` | 集成 |
| 双值规则 | 新路径+文件；当前值+文件 | 前者 400 精确文案、不写配置/工具；后者按上传替换并返回 `uploaded` | 集成 |
| 成功 JSON | Accept JSON | `{ok,action,redirect,plugins_revision}`；无 `settings_revision`/`trust_revision`；无页面 flash | 单元 + 集成 |
| 暂存不落盘 | `prepare_plugin_config_update_in` 后未提交 | 文件不存在/字节与 revision 不变；drop 释放锁 | 单元 |
| 锁内 revision | 第二 prepare 在首个提交前到达 | 阻塞至 commit 后得到 `插件配置已被其他实例修改` | 单元 |
| 暂存失败 | 闭包返回错误 / 目标为目录时 `write()` | 错误返回；文件/目录不变；锁释放；失败写留下 `.tmp` 由回滚清理 | 单元 |
| 0600 原子写 | 提交 `plugins.toml` | Unix 0600，无 `plugins.toml.tmp`，revision 等于原始字节哈希 | 单元 + 集成 |
| 旧 Trust 文件不动 | 配置目录已有旧 `trust.toml` | 保存不读取、不改写、不覆盖旧文件；无新 `trust.toml` | 单元 + 集成 |
| revision 原始字节 | 外部追加注释/旧 revision | revision 改变；旧 revision 提交 409，不写工具/配置 | 单元 + 集成 |
| 缺 revision | 省略/空 `plugins_revision` | 400 `全局设置页缺少配置版本`；不写任何文件 | 集成 |
| 上传校验 | 超限 413 / 提高上限同保存 / 未知命令 400 | 超限不写工具与配置；同保存新上限生效；未知命令早期拒绝 | 集成（SET-03） |
| 路径校验 | 未知/相对/换行路径 | 400 对应文案，不写配置 | 集成 |
| 事务回滚 | `plugins.toml` 为目录，上传成功但配置提交失败 | 500 且错误提及 `plugins.toml`；目录保持；`.tmp` 清理；新工具删除；既有工具保留；不产生 `trust.toml` | 集成 |
| 回滚后恢复 | 恢复 `plugins.toml` 后再次保存 | 同一会话保存成功，新路径落盘且 0600 | 集成 |
| 提交失败状态码 | revision 冲突 vs 其他写失败 | 冲突 409；其他 500 | 单元 + 集成 |

## 验证映射

- 夹具：[`tests/fixtures/settings/config/SET-02/README.md`](../../../../tests/fixtures/settings/config/SET-02/README.md)。`root/` 只含可启动的 `doc.md`、`notes.txt`；`plugins.toml`、`plugins.lock`、`tools/`、上传工具与全局设置进程均在临时配置目录生成。
- 单元测试：`tests/unit_settings.rs::config::set_02_global_save_transaction`，位于 [`tests/unit/settings/config/set_02_global_save_transaction.rs`](../../../../tests/unit/settings/config/set_02_global_save_transaction.rs)。覆盖 prepare 暂存/不落盘、`plugins.lock` 跨 prepare..commit 阻塞与 revision 冲突、drop 释放锁、commit 原子写与 0600、原始字节 revision、`update_plugin_config_in` 冲突/成功、目录目标写失败留存 `.tmp`、旧 `trust.toml` 保持不变。测试直接向显式临时目录调用 `prepare_plugin_config_update_in`/`update_plugin_config_in`/`load_plugin_config_in`/`plugin_config_revision_in`，不改进程环境、不启动 helper 子进程。
- 集成测试：`tests/integration/settings/config.mjs` 的 `SET-02`（`browser: false`），使用真实二进制与临时配置目录，覆盖全局页无 Trust 字段、成功保存 + 上传 0600/0755、JSON 只返回 `plugins_revision`、stale/缺 revision、revision 冲突不写文件、`plugins.toml` 目录导致 500 时快照/临时文件/新工具回滚且旧工具保留、回滚后再次保存成功。
- 相关场景：全局页表单字段/浏览器确认与原地保存见 SET-06；`plugins.toml` 读取/诊断/共享与上传限制见 SET-03；保存确认与错误恢复见 SET-08。

## 实现入口

- [`src/http/settings_ui/global/mod.rs`](../../../../src/http/settings_ui/global/mod.rs)（facade）与 `global/{app,commit,page,process,save,stream}.rs`：全局设置页路由、渲染、`global_settings_save`、`write_global_settings`、`prepare_global_plugins`、`global_save_success`、NDJSON 流与进程生命周期。
- [`src/http/settings_ui/global_tx.rs`](../../../../src/http/settings_ui/global_tx.rs)：`ConfigSnapshot`、`snapshot_config`、`write_formatter_uploads`、`commit_global_updates`、`rollback_global_configs`。
- [`src/http/settings_ui/response.rs`](../../../../src/http/settings_ui/response.rs)：单元/全局共享的保存成功响应 `save_success_payload`/`save_success_response`（仅 revision 字段名与 JSON 闪光策略参数化）、结构化保存错误 envelope。
- [`src/http/settings_ui/upload.rs`](../../../../src/http/settings_ui/upload.rs)：内容寻址工具路径、上传写入与成功提交后的未引用工具回收 `prune_unused_tools`。
- [`src/http/settings_ui/form.rs`](../../../../src/http/settings_ui/form.rs)：`uploaded_tool_path`、`save_uploaded_tool`。
- [`src/http/settings_ui/plugins.rs`](../../../../src/http/settings_ui/plugins.rs)：`formatter_paths_from_form`。
- [`src/http/settings_ui/save_form.rs`](../../../../src/http/settings_ui/save_form.rs)：`read_save_form`（multipart 解析）。
- [`src/domain/plugin/config.rs`](../../../../src/domain/plugin/config.rs)：`PreparedPluginConfigUpdate`、`prepare_plugin_config_update_in`、`update_plugin_config_in`、`plugin_config_revision_in`、`load_plugin_config_in`。
- [`web/src/islands/settings-controller.ts`](../../../../web/src/islands/settings-controller.ts)：统一组合入口（按 `#global-settings-form` 选择 `RUN_SETTINGS_CONFIG` 或 `GLOBAL_SETTINGS_CONFIG`，装配 `settings-state`/`settings-dialog`/`settings-save`/`settings-events`/`settings-session`）；配置与确认说明在 `settings-config.ts`，会话生命周期在 `settings-session.ts`。

## 行为边界

- 旧 `trust.toml` 留在磁盘但不被任何设置流程读取或改写；它不会影响运行单元或全局保存。测试仍用旧文件断言“保持原样”。
- 全局保存不是文件系统级原子事务（跨多个文件）：先写内容寻址工具文件，再原子替换 `plugins.toml`；回滚依赖进程内快照与新建工具列表，正常失败路径会恢复配置、清理 `.tmp` 并删除本次新建工具；若回滚写回自身失败（磁盘/权限故障），只记录 stderr warning 并仍返回原 500 错误。成功提交后按新配置回收未引用工具，保证配置引用与 `tools/` 收敛。
- 工具文件内容寻址并自动回收：成功提交后，`formatter_paths` 不再引用的 `<command>-<12hex>[.exe]` 文件被删除；相同字节同命令复用路径。回滚只删除本次新建（提交前不存在）的文件，因此“本次上传覆盖了一个已存在同名文件”时该文件不会被回滚删除（原子写保证内容完整）；失败提交不回收旧文件。
- 路径/上传上限校验在 prepare 前完成；revision 冲突（409）、缺 revision（400）与不可读 `plugins.toml`（500，`无法读取插件配置`）都发生在写工具之前，因此不会留下工具文件。`plugins.toml` 写入失败发生在工具写入之后，因此需要回滚删除新工具（见上）。
- 全局页不接受 `formatter_path_*` 之外的未知工具参数；未知工具直接 400 而不是忽略。旧 `[plugins]` 表读取时被静默忽略（不产生诊断），全局保存按新形状写回后不再包含该表（见 SET-03）。
- 全局保存的错误字段由结构化 `SettingsFormError` 贯穿：上传上限解析/零值/超限映射 `format_max_upload_bytes_value`，formatter 路径/双值/未知工具映射 `formatter_path_<command>`；身份校验失败使用结构化 `errors` 与首个字段；请求级错误（会话/CSRF/缺 revision 等）`field` 为 `null`。成功响应/闪光/重定向由单元与全局共享的 helper 构造，仅 revision 字段名与 JSON 闪光策略参数化。
- 全局页始终是 HTTP（不随运行单元 TLS 切换），Cookie 永不带 `Secure`（见 SET-10）；全局保存不影响正在运行实例，重启或新启动的运行单元才读取新配置。
