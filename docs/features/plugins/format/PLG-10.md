---
id: PLG-10
fixture: tests/fixtures/plugins/format/PLG-10
unit: tests/unit_plugins.rs::format::plg_10_limits_upload_scope
integration: tests/integration/plugins/format.mjs
---

# PLG-10 格式化输出、并发、超时与上传限制

## 行为

格式化资源限制由多个来源与字段组成：

| 限制 | 默认 | 约束 | 落盘位置 | 生效方式 |
|---|---|---|---|---|
| 格式化输出上限 | 32 MB (`32M`) | > 0（0 不表示不限制） | 运行单元 `settings.toml` 的 `format_max_output_bytes`；CLI `--format-max-output-bytes` | 保存并重启/启动时 `PluginHost::with_format_limits(limits.format)` |
| 格式化并发数 | 2 | 1–16 | 运行单元 `settings.toml` 的 `format_max_concurrency`；CLI `--format-max-concurrency` | 同上（`FormatGate` 信号量，启动时固定） |
| 格式化上传上限 | 256 MB (`256M`) | > 0 | 全局 `plugins.toml` 的 `format_max_upload_bytes`（字符串大小） | 全局设置页保存时立即用于同一次上传校验；后续上传读取新值 |

`Limits::validate` 对格式化输出上限 0 报「格式化输出上限必须大于 0」，并发 0 报「格式化并发数必须大于 0」，并发 >16 报「格式化并发数不能超过 16」；CLI 启动前通过 clap/校验拒绝并退出非零。`--format-max-output-bytes` 与 `--format-max-concurrency` 持久化进运行单元 `settings.toml`（无 CLI 覆盖标记）；设置页「资源限制」组将大小字段拆为 `format_max_output_bytes_value` + `format_max_output_bytes_unit`（B/K/M/G），并发为 `format_max_concurrency`；保存后写 `settings.toml`，但运行中进程的 gate/输出上限不热更新，需保存并重启（in-place 保存不改变当前限制）。

运行期行为：输出上限是系统格式化器单次 stdout 字节上限（等于上限通过，+1 字节失败 422 `output`）；并发 gate 满时新请求立即 `busy`；超时由 provider `timeout_ms`（system 5000ms、manifest 可配 100–60000ms）控制；`--max-preview` 与 32 MiB 硬上限只限制 `/_format` 内容长度（见 PLG-07），不替代输出上限，也不影响内置 Prettier（浏览器内运行，不计入并发/输出上限）。

全局设置页「格式化器与工具」显示每个受支持命令的一格一值 `.path-picker`：`formatter_path_<command>` 路径输入（占位 `不填则自动查找`）与「上传文件」、`formatter_file_<command>` 文件选择（`<command>` 为 9 个受支持 command），以及 `format_max_upload_bytes_value`/`_unit`。选文件后路径输入清空收起，显示 `已选：{文件名}` +「更换文件」+「移除」；保存/刷新后托管值显示 `已上传` 芯片（隐藏输入保留托管路径）；UI 细节归 SET-06。上传的可执行文件写入 `<配置目录>/tools/<command>-<内容哈希>`（`save_uploaded_tool`），并把路径写入 `plugins.toml` 的 `[formatter_paths]`；上传文件大小超过当次保存解析出的上传上限 → 413「可执行文件超过上传上限（X）」且不写 `tools/`；同一次保存里把上限调高到足够大可以放行该上传（用表单提交的新上限校验）。设置保存的 multipart 请求体不继承 axum 默认 2 MiB 上限；上传大小只按当次表单上限校验，因此默认 256MB 范围内的 >2 MiB 工具也可上传。**双值规则**：同一格同时提交非空路径与新文件时，路径等于当前已保存值（旧页面/无 JS 回显）则由上传替换；不同新路径 → 400「格式化器 {command} 不能既填路径又上传文件，请刷新页面后重试。」且不写工具/配置；顺序为路径校验 → 上传上限 413 → 双值 400 → 格式化器身份校验 400（见 SET-06）→ 插件 revision 409 → 写工具/提交；配置结构与整体替换语义不变（空路径=清除）。`format_max_upload_bytes` 的读取、非法/0 回退默认与诊断归 SET-03。全局保存使用 `plugins_revision` 与 CSRF 校验（不再有 trust 字段/revision），JSON 成功响应带 `uploaded` 映射（只列本次上传字段）。

`--from <源单元>` 会复制源单元的 `settings.toml`（含 `[plugins]` 开关与运行限制字段）并复制/重写托管的 TLS 文件；不会复制全局 `plugins.toml` 中的 `formatter_paths` 或上传上限（它们仍是共享配置目录下的全局配置，目标单元若在同一配置目录仍会共享该全局文件；若全局文件被移除，`--from` 目标不会“继承”任何工具路径）。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 默认值与校验 | `Limits::default`；输出 0；并发 0/17；并发 1/16 | 32 MB / 2；校验文案精确；1 与 16 通过；`size_label(32M)`=「32 MB」 | 单元 |
| CLI 校验 | `--format-max-output-bytes 0/abc`、`--format-max-concurrency 0/17` | 进程非零退出并在 stderr 给出对应文案；不启动服务（无运行记录/进程） | 单元 + 集成 |
| CLI 生效 | `--format-max-output-bytes 8 --format-max-concurrency 1 --max-preview 8` | 9 字节内容被 max-preview 413 拒绝；8 字节内容 200；`BIGOUT` 输出 9 字节 → 422 `output`（消息 8 字节）；慢请求占满并发 → 第二个 422 `busy`；首个完成返回 | 单元 + 集成 |
| 设置页保存重启 | 设置 8 B / 1 并发并保存 | `settings.toml` 立即写入 `format_max_output_bytes = "8"` 与 `format_max_concurrency = 1`；重启前 9 字节仍 200（旧限制）；重启后 9 字节 422 `output`、8 字节 200、并发满 `busy`；设置页回显 8 B / 1 | 集成 |
| 上传上限默认/校验 | 全局 `plugins.toml` 缺省、16M、0、bad | 默认 256M；16M → 16 MB；0/bad 回退 256M 且有诊断；设置页显示 256 + M | 单元（配置加载/校验归 SET-03）+ 集成（PLG-10/SET-03） |
| 上传超限 | 上次上限默认 256M；同次保存写 16 B 并上传 100+ 字节探针脚本 | 413「可执行文件超过上传上限（16 字节）」；不创建 `tools/`；`plugins.toml` 不变 | 集成 |
| 同次调高 | 同一次保存写 1024 B 并上传探针脚本（脚本响应 `--version` 工具名） | 303；`plugins.toml` 写 `format_max_upload_bytes = "1024"`；`tools/biome-<hash>` 写入且字节一致 | 集成 |
| 大文件上传 | 同一保存把上限调为 4M、上传 2.5 MiB 工具 | 303；`tools/biome-<hash>` 写入且字节一致；不被默认 2 MiB 请求体限制拦截 | 集成（SET-03） |
| 双值冲突 | 全局保存提交新路径 + 文件 | 400「格式化器 biome 不能既填路径又上传文件，请刷新页面后重试。」；不写 `plugins.toml`/`tools/` | 集成 |
| 当前值回显 | 提交当前已保存路径 + 新文件 | 视为旧页面回显，上传替换该格；`plugins.toml` 指向新工具 | 集成（SET-03） |
| 上传字段映射 | 全局页面 HTML | 出现 `formatter_path_*`、`formatter_file_*`、`format_max_upload_bytes_value/_unit`、csrf 与 `plugins_revision`（无 trust 字段）；运行单元页只有输出/并发字段 | 单元 + 集成 |
| 限制区分 | `--max-preview 8` vs 输出上限 8 vs 32 MiB 硬限 vs 33 MiB body vs 上传上限 | 各自 413/422 与文案不同：预览 8 触发 413 preview；输出 9 字节触发 422 output；32 MiB+1 触发 413 preview 硬限；34 MiB body 触发 413「请求体过大」；上传超限 413「可执行文件超过上传上限」 | 单元 + 集成（PLG-07/10） |
| `--from` 作用域 | 源单元有 `[plugins] format-prettier=false` 与全局 `formatter_paths`；移除全局文件后 `--from` 创建目标 | 目标 `settings.toml` 含 `format-prettier = false`、无 `formatter_paths`；源码页无 rustfmt provider（不继承全局工具路径）且保留内置高亮资产；`data.json` 仍无 `prettier-json` provider，开关被继承 | 集成 |
| 全局上传/输出上限存储位置 | 配置文件 | 输出/并发在运行单元 `settings.toml`；上传上限只存在全局 `plugins.toml`（运行单元设置无此字段）；CLI 限制写入 `settings.toml` | 跨层契约脚本 + 集成 |

## 验证映射

- 夹具：[`tests/fixtures/plugins/format/PLG-10/README.md`](../../../../tests/fixtures/plugins/format/PLG-10/README.md)（`data.json`、`tiny.json`、`demo.rs`；假 `biome`、慢请求标记、上传脚本与配置在临时目录生成）。
- 单元测试：`tests/unit_plugins.rs::format::plg_10_limits_upload_scope`（`tests/unit/plugins/format/plg_10_limits_upload_scope.rs`）：格式化限值默认值/边界/校验文案（32 MB / 2 / 16 上限与 0/17 拒绝文案）、`with_format_limits` 的实际输出上限与并发门槛（并发满 `busy`、不同宿主的限额互不影响）。`format_max_upload_bytes` 的配置读取/诊断/回退与上传上限校验归 SET-03；共享配置所有权边界由跨层契约脚本固定，CLI/settings/字段映射与插件规格由单元/集成覆盖。
- 集成测试：`tests/integration/plugins/format.mjs` 的 `PLG-10`：CLI 拒绝且不产生运行记录、CLI 限制运行、设置页保存/重启生效与重启前滞后、全局设置页上传默认/超限/同次调高/双值 400/字节与哈希落盘、`tools/` 目录 0755 与 `plugins.lock` 保留（>2 MiB 上传在 SET-03 覆盖）、`--from` 继承开关但不继承全局路径。
- 跨层契约：[`tests/check-source-contracts.mjs`](../../../../tests/check-source-contracts.mjs) 的 PLG-10 组（A7 收敛后 3 项）只保留共享配置所有权边界：运行单元 `src/domain/settings/mod.rs` 不携带 `format_max_upload_bytes`，`src/main.rs`（`--from`）与 `src/settings_link.rs` 不复制 `plugins.toml`。CLI flag/默认值、设置字段、表单字段映射、上传目录与 `plugins.toml` 键由 `unit_runtime`/`unit_settings`/`unit_plugins` 单元与本页/SET 集成真实请求/保存覆盖（`field_completeness.rs`、SET-05/06/07/09/11、PLG-10 CLI/设置/上传场景）；内置格式化插件 id 归 PLG-04 组，33 MiB/32 MiB 上限归 PLG-07 组。
- 实现入口：[`src/core/limits.rs`](../../../../src/core/limits.rs)（`Limits`、`FormatLimits`、默认值与校验）、[`src/domain/settings/mod.rs`](../../../../src/domain/settings/mod.rs)（运行单元字段与 `limits()`）、[`src/http/settings_ui/form.rs`](../../../../src/http/settings_ui/form.rs)、[`src/http/settings_ui/form_helpers.rs`](../../../../src/http/settings_ui/form_helpers.rs)、[`src/http/settings_ui/global/mod.rs`](../../../../src/http/settings_ui/global/mod.rs)（facade + `global/*` 子模块）、[`src/domain/plugin/config.rs`](../../../../src/domain/plugin/config.rs)、[`src/composition/boot.rs`](../../../../src/composition/boot.rs)、[`src/http/settings_ui/process.rs`](../../../../src/http/settings_ui/process.rs)、[`src/main.rs`](../../../../src/main.rs)（`--from`）。

## 实现入口

- `Limits::validate`/`FormatLimits`：输出上限 >0、并发 1–16、默认 32M/2；`TEXT_FORMAT_*` 文本默认。
- `PluginHost::with_format_limits`/`FormatGate`：每次启动按有效限制构造 gate；输出上限用于 stdout 判定，并发用于 `try_acquire`。
- `settings_ui/form.rs`/`page_form.rs`/`form_helpers.rs`：资源限制字段解析、数值+单位渲染、错误定位。
- `settings_ui/global/*`（page/save/commit/stream/process）与 `global_tx.rs`：上传上限解析、同次保存校验、`formatter_file_*` 读取、`save_uploaded_tool`、`plugins.toml` 事务、revision/CSRF；`PluginConfigError` typed 冲突。
- `plugin/config.rs`：`load_plugin_config`、`format_max_upload_limit`、`validated_upload_limit`、`prepare_plugin_config_update`。
- `main.rs`：`--from` 复制运行单元 `settings.toml` 与托管 TLS 文件，不复制全局 `plugins.toml`。

## 行为边界

- **字段映射现状**：输出上限与并发数在运行单元 `settings.toml`/CLI/设置页；上传上限只在全局 `plugins.toml` 与全局设置页，运行单元 `settings.toml` 不含 `format_max_upload_bytes`。上传上限不参与系统格式化执行，只限制设置页上传可执行文件的大小。上传文件只有 `formatter_file_<受支持 command>` 字段；未知命令不被接受。上传上限的配置读取/诊断/回退与 `plugins.toml` 持久化、revision 由 SET-03 拥有；格式限制默认/校验、`with_format_limits` 输出/并发门槛由 PLG-10 单元覆盖，字段映射/存储边界/插件规格由单元与本页/SET 集成覆盖（历史静态断言已迁移，内部函数名与实现位置不再锁定；源码契约只保留三条共享配置所有权边界），保存/重启/上传/`--from` 行为由集成覆盖。
- **in-place 保存后限制滞后**：保存（不重启）会写入 `settings.toml` 并刷新设置页字段，但当前主进程与设置进程的 gate/输出上限仍是启动时的值；必须「保存并重启」后新限制才生效。测试先 in-place 保存并验证 9 字节仍成功，再重启验证 422。
- **上传上限的同次保存语义**：解析表单时先得到新上限，再用该上限校验同次上传；因此把上限调高与上传放在同一保存可成功，调低并上传超限则整次保存 413 且不写 `tools/`。之前已保存的上限不会用于本次校验。上限通过后还会运行格式化器身份校验（SET-06）：集成里上传脚本均带 `--version` 工具名响应；失败时整次保存 400 且不写 `tools/`/`plugins.toml`。身份探测每格总预算 5 秒（最多同时 4 个，9 格最坏 3 轮共 15 秒），超时/无法启动按“不是该格式化器”报错，详见 SET-06。
- **`--from` 与全局工具路径**：`--from` 复制的是源运行单元 `settings.toml`（其中含 `[plugins]` 开关与运行限制）和托管 TLS 文件；不复制 `config/plugins.toml`。但在同一配置目录下，全局 `plugins.toml` 依旧被所有单元共享，因此只有在全局文件被移除/改动时才能观察到“未继承路径”；自动化采用该方式验证。
- `--max-preview` 与 `/_format` 的 32 MiB 硬上限、33 MiB 请求体上限、输出上限、上传上限彼此独立（详见 PLG-07）；`--max-preview` 同时决定源码页是否进入轻量模式（PLG-06），这不是格式化限制。
- `PluginHost` 的 gate 在进程启动时创建一次（`with_format_limits`）；运行中修改 `settings.toml` 或 `plugins.toml` 不会热更新限制，必须重启。上传上限则在每次上传请求时重新读取配置。
- 输出上限按字节数比较 stdout；格式化器 stderr 不计入输出上限；stdin 写入失败但 stdout 非空时不视为超限。
- 校验错误在弹窗内展示并保留表单值；测试只覆盖了 CLI 与设置页成功/超限路径，设置页字段级客户端校验的其他行为归设置类（SET-07/08）规范。
