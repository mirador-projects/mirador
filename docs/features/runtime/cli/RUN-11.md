---
id: RUN-11
fixture: tests/fixtures/runtime/cli/RUN-11
unit: tests/unit_runtime.rs::cli::run_11_multi_root_cli
integration: tests/integration/runtime/cli.mjs
---

# RUN-11 多根 `--root`、`[roots]` 持久化与严格加载

## 行为

**CLI 语法。** `--root` 是 `run` 的选项（clap `global = true`），`Cli.root: Vec<String>`（`num_args = 1..` + `Append`）：可重复（`--root a --root b`）或一次多值（`--root a b`）；`explicit_flags` 仍识别 `root`。显式 `--root`（一个或多个值）整体替换已存根集合；未给出时使用已存 `[roots]`；没有 `--root` 也没有已存 `[roots]` 时使用当前目录（canonical）作为单根 `default`；当前目录不可得时报「无法获取当前目录」。`--from` 复制的 `[roots]` 属于已存根，随后仍被显式 `--root` 整体覆盖。

`--root` 取值由纯函数 `parse_root_value` 判定（trim 后、不访问文件系统，按顺序）：

1. 以 `/`、`./`、`../`、`~/`、`\` 开头，或整值匹配 Windows 盘符绝对路径（`X:\`/`X:/`，`X` 为 ASCII 字母）→ **路径**。
2. 否则第一个冒号位于第一个 `/` 或 `\` 之前（或没有 `/`、`\`）→ **`name:path`**，在第一个冒号处拆分；名称不能含冒号，路径部分可继续含冒号；名称与路径各自 trim；任一侧为空报「--root 需要 name:path 格式：{原始值}」。
3. 其余 → **路径**（如 `dir/file:part`）。

数量语义：`--root` 总数 = 1 时，裸路径保存为根名 `default`，`name:path` 保存为该根名（仍是单根模式）；总数 ≥ 2 时每项必须为 `name:path`，出现裸路径（包括裸绝对路径）报「--root 多根时每项都需要 name:path 格式：{原始值}」。根集合按声明顺序保存与展示。POSIX 下第一段含冒号的相对路径须写成 `./foo:bar`；`foo:bar` 会被当作 `name:path`。`~` 仍由 shell 展开，引号包住的 `"~/docs"` 按以 `~/` 开头的路径处理、不展开。帮助文案：`--root` 为「服务根目录；可写多个。单根可用路径（保存为根名 default）或 name:path；多根每项用 name:path（如 文档:./docs 设计:./design）；相对路径含冒号时写成 ./foo:bar；默认当前目录」；`--host` 为「监听地址；默认只监听本机，局域网访问设为 0.0.0.0（无认证，所有根目录可读；输出使用本机 IPv4 地址）」。

**名称与路径校验。** 根名校验（`RootName::parse`，CLI、设置页、已存 `[roots]` 共用）：trim 后为空报「根名不能为空。」；`.`/`..` 报「根名不能是 . 或 ..。」；超过 24 个 Unicode 字符（`chars().count()`）报「根名不能超过 24 个字符。」；含 `/`、`\`、`:` 或控制字符报「根名不能包含 /、\、: 或控制字符。」；非字母、数字、空格、`-_.`（含 emoji）报「根名只能包含中文、字母、数字、空格与 - _ .。」；保留名 `_assets`、`_format`、`_nav`、`_archive`、`_search` 报「根名「{根名}」是保留名称，请换一个名称。」。重名（trim 后精确比较）报「根名「{根名}」重复，请换一个名称。」；大小写敏感、不做 Unicode 归一化。路径校验（`resolve_root_path`）：trim 后为空或 canonicalize 失败报「无法解析根目录: {原始值}」；不是目录报「根目录不是目录: {canonical}」；`read_dir` 失败报「根目录无法读取（权限不足）: {canonical}」；成功保存 canonical 路径。同一 canonical 路径允许挂多个名称，根数量不设业务上限。

**`[roots]` 持久化。** `StoredSettings.roots: Option<RootMap>` 序列化为 `[roots]` 名称→路径表，保留声明顺序（`toml` 启用 `preserve_order`；`RootMap` 自定义有序序列化/反序列化）；写回只写 `[roots]`，不再写顶层 `root`。规范写回中全部标量字段在前，`[roots]` 紧随标量、位于其它表（如非空 `[plugins]`）之前；非 ASCII 根名按 TOML 规则加引号。启动成功写回本次生效根集合（显式或已存），显式 `--root` 即整体替换；未给 `--root` 时沿用已存 `[roots]`（顺序不变）。`StoredSettings` 的 `roots` 是唯一根事实源，不再有 `root` 字段。

**旧配置与损坏配置（严格加载）。** 启动路径使用 `load_stored_checked`；任何根字段/整文件问题都在写 `settings.toml`、写运行记录之前失败：

| 文件状态 | 结果 |
|---|---|
| 顶层 `root`（旧格式） | 启动失败，stderr 含「运行单元配置仍是旧格式（root 字段），请把 settings.toml 的 root 改为 [roots] 表后重试：{路径}」；不改原文件、不写运行记录 |
| 整份 TOML 语法损坏 | 启动失败「运行单元配置无法解析：{路径}（{err}）。请修复该文件后重试。」；不改原文件、不备份、不写运行记录 |
| 非 UTF-8（顶层非表为不可达防御分支） | 非 UTF-8 启动失败「运行单元配置无法解析：{路径}（{err}）。请修复该文件后重试。」；顶层非表的防御文案为「运行单元配置无法解析：{路径}（顶层必须是表）。请修复该文件后重试。」（合法 TOML 解析后顶层恒为表，见行为边界） |
| 文件不可读（非 NotFound） | 启动失败「无法读取运行单元配置：{路径}（{error}）」 |
| `[roots]` 不是表，或任一值不是字符串 | 启动失败「根目录配置无效：[roots] 必须是名称到路径的映射。」 |
| `[roots]` 为空表且未显式给 `--root` | 启动失败「至少保留一个根目录。」 |
| 已存 `[roots]` 根名/重名/路径非法 | 仅在被选中（无显式 `--root`）时启动失败，文案同名称/路径校验；显式 `--root` 整体替换时只校验显式集合，可覆盖非法已存根 |
| 非根字段类型非法（如 `port = "x"`、`archive_max_depth = "abc"`） | 保留既有容错：stderr 输出 `warning: could not parse settings <路径>: ignored invalid field \`{字段}\``，只丢弃该字段，其余合法字段与根继续生效；写回前把原文件字节备份为 `.bak` |
| 未知顶层键（含已移除 `safe`/`html_port`/`no_search`/`search_*`） | 忽略且不告警，写回时丢弃 |
| 文件缺失/空文件 | 全部缺省，无 warning；根回落到当前目录 `default` |

`[roots]` 结构错误与旧 `root` 属于根字段硬错误，不进入“警告后丢弃”的通用容错；它们与损坏 TOML 都在读取阶段失败，**显式 `--root` 也不能绕过**（只有已存 `[roots]` 的根名/路径内容可被显式 `--root` 整体替换）。只有非根字段逐字段容错。`[roots]` 与顶层 `root` 同时存在时直接按旧格式失败（需手动删除顶层 `root` 后重试）。不提供配置迁移脚本：旧配置由用户按提示手动把 `root = "..."` 改成 `[roots]` 表（如 `default = "..."`），其它键与 `[plugins]` 原样保留即可。

**运行记录。** `RuntimeRecord.roots: RootSet` 序列化为 `[[roots]]` 数组表（每项 `name`、`path`），无 `root` 字段；顺序即根集合顺序；`RuntimeContext.roots` 携带根集合，`default_root` 仍记录启动时当前目录（canonical cwd，与根集合无关，供设置进程区分默认根）。旧运行记录（只有 `root`、缺 `roots`）不兼容：解析失败，`cleanup_stale_runtime` 与 `list_live_instances` 将其视为无效记录并删除文件，不列在 `instances` 中，也不参与在线判定；升级前应先停止旧实例，新实例启动时重建记录。

**`instances`。** 五列结构、表头、列顺序与 TSV 制表符不变。根目录列：单根显示该根路径（现状）；多根显示 `N 个根：名称1、名称2…`（按根集合顺序）。`--json`：单根保留 `root` 为路径并新增 `roots: [{name, path}]`；多根 `root: null` 且给出完整有序 `roots`；其余字段不变。`list_live_instances` 排序与清理行为不变。

**banner 与警告。** 单根保持 `  root:        <路径>`。多根输出 `  roots:       <N> 个`，随后按根集合顺序每行 `  <根名>: <路径>`（两空格缩进，名称与路径之间为 `:` + 空格）。`--host 0.0.0.0` 或 `::` 时向 stderr 输出 `warning: listening on all interfaces exposes the configured roots to the network; use --host 127.0.0.1 for local-only access`（单/多根共用）。`0.0.0.0` 的多根 banner 与运行记录使用解析出的本机 IPv4，`::` 保持 `[::]`；其它 banner 行与启动顺序不变（RUN-06）。

**根显示名。** `RootSet::display_name`：单根且根名为 `default` → 目录 basename（无可用 basename 时回落 `docs`）；其它单根与多根 → 根名。根页面面包屑/全站导航显示的根名使用该规则（`RootSet::display_name` / `first_display_name`），设置页运行状态逐根使用 `display_name`；`instances`、banner 与持久化使用根名/路径本身，不做 basename 替换。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 单根裸路径 | `--root ./docs`、`--root /abs/docs` | 单根 `default`，保存 canonical 路径；banner 单根 `root:` 行 | 单元 + 集成 |
| 单根命名 | `--root 文档:./docs`、`--root 文档:/abs/docs` | 单根「文档」，仍是单根模式；保存为 `文档 = "..."` | 单元 + 集成 |
| 多根声明 | `--root 文档:./docs 设计:./design` 与重复 `--root` | 两个命名根按声明顺序保存；多根 banner `roots: 2 个` + 逐行；运行记录两个 `[[roots]]` | 单元 + 集成 |
| 多根裸路径 | `--root ./docs ./design`、`--root /a /b`、`--root ./foo:bar ./design` | 报「--root 多根时每项都需要 name:path 格式：{原始值}」；不写 settings | 单元 + 集成 |
| 空名/空路径 | `--root :path`、`--root docs:` | 报「--root 需要 name:path 格式：{原始值}」 | 单元 + 集成 |
| 冒号与路径前缀边界 | `--root /tmp/a:b`、`--root 文档:/tmp/a:b`、`--root ./foo:bar`、`--root dir/file:part`、`--root foo:bar` | `/tmp/a:b` 按路径（单根 `default`）；`文档:/tmp/a:b` 按 `name:path`（根名「文档」、路径含冒号）；`./foo:bar` 与 `dir/file:part` 按路径；`foo:bar` 按 `name:path` 拆为根名 `foo`、路径 `bar`（路径 `foo:bar` 须写 `./foo:bar`） | 单元 + 集成 |
| Windows 盘符路径 | `--root C:\docs`、`--root docs:C:\docs design:D:\design` | 单根裸盘符按路径保存为 `default`；多根只拆第一个冒号、路径保留盘符冒号 | 单元（`parse_root_value` 值解析层；POSIX 下不校验 Windows 路径存在性） |
| 根名长度 | 24 字符中文/英文通过；25 字符 | 24 通过；25 报「根名不能超过 24 个字符。」 | 单元 + 集成 |
| 根名字符集与保留名 | 含空格/中文/`-_.`；emoji、`/`、`\`、`:`、控制字符、`.`、`..`、`_assets`/`_format`/`_nav`/`_archive`/`_search` | 合法通过；非法按统一文案拒绝；保留名点名根名 | 单元 + 集成 |
| 重名 | `--root a:./docs a:./design`、`--root " a :./docs" a:./design` | 报「根名「a」重复，请换一个名称。」 | 单元 + 集成 |
| 路径非法 | 不存在、指向文件、无 `read_dir` 权限、空串 | 分别报无法解析/不是目录/无法读取（权限不足）；canonical 路径写入成功场景 | 单元 + 集成 |
| 声明顺序持久化 | 多根以非字母序声明（如 `zeta`、`alpha`、中文名） | `[roots]` 顺序与声明一致，不被名称排序改写；运行记录与 banner 顺序一致 | 单元 + 集成 |
| 只写 `[roots]` | 首次或再次成功启动 | settings 含 `[roots]`、不含顶层 `root =`；标量后先写 `[roots]`、再接非空 `[plugins]`（如有） | 单元 + 集成 |
| 已存根沿用 | 先存多根；之后不带 `--root` 启动 | 使用已存有序根集合，不被 cwd 覆盖 | 单元 + 集成 |
| 显式整体替换 | 已存两个根，再带单根或另一组多根 `--root` | 新根集合整体替换；旧根不保留 | 单元 + 集成 |
| 首次默认根 | 无 `--root` 且无已存 `[roots]`（不同 cwd） | 当前目录 canonical 作为单根 `default` | 单元 + 集成 |
| 多根中单根切换 | 已存多根，带单个裸路径 `--root ./docs` | 变成单根 `default` | 单元 + 集成 |
| 旧 `root` 失败 | `settings.toml` 含顶层 `root = "..."`（含显式 `--root` 时） | 退出非 0；stderr 含旧格式文案（提示把 `root` 改为 `[roots]` 表）；原文件字节不变；不写运行记录；显式 `--root` 不能绕过 | 单元 + 集成 |
| 损坏 TOML 失败 | `not = [valid`、非 UTF-8、顶层非表 | 退出非 0；报「运行单元配置无法解析：…请修复该文件后重试」；不改原文件、不写 `.bak` 与运行记录 | 单元（含非 UTF-8；顶层非表不可达）+ 集成（语法损坏） |
| `[roots]` 结构错误 | `roots = "x"`、`[roots]` 下值为整数/数组/表 | 报「根目录配置无效：[roots] 必须是名称到路径的映射。」；不写回 | 单元 + 集成 |
| 空 `[roots]` | `[roots]` 空表，无显式 `--root` | 报「至少保留一个根目录。」；显式 `--root` 时不使用空表 | 单元 + 集成 |
| 已存根非法被选中 | `[roots]` 根名超长/保留名/重名/路径不存在；无显式 `--root` | 启动失败并报对应名称/路径错误；不改写文件 | 单元 + 集成 |
| 显式覆盖非法已存根 | 已存根目录已删除或根名非法，带合法 `--root` 启动 | 成功启动；旧非法已存根被替换写回 | 单元 + 集成 |
| 非根字段容错 | `port = "not-a-port"`、`archive_max_depth = "abc"`、`[plugins]` 个别非布尔，同时根合法 | 逐项告警（`port`、`archive_max_depth`、`plugins.broken-plugin`）并只丢弃非法项；合法字段、插件与 `[roots]` 保留；写回前把原文件字节备份为 `.bak`（内容为原字节）；`archive_max_depth` 回退 2 | 单元 + 集成 |
| 已存 `port = 0` | 合法 `[roots]` 且未显式 `--port`，`settings.toml` 含 `port = 0` | 退出 1 报「监听端口必须是 1–65535 的整数」；原配置字节不变；不产生运行记录；显式 `--port` 可覆盖 | 集成（见 RUN-06） |
| 未知/旧键丢弃 | 顶层未知键、旧 `safe`/`html_port`/`no_search`/`search_*` | 忽略不报损坏；写回后全部消失；根保留 | 单元 + 集成 |
| `--from` 复制与覆盖 | 源多根，目标 `--from` 不带/带显式 `--root`；`--from` 源单根 + 多根 `--root` | 目标继承源 `[roots]` 顺序；显式单根或多根 `--root` 整体替换复制来的根集合（多根按新声明顺序）；源配置不变 | 集成（另见 RUN-04） |
| 运行记录格式 | 多根启动后读 `run/<code>.toml` | 含按序 `[[roots]] name/path`，无 `root` 字段；`effective.roots` 同序；`default_root` 为启动 cwd | 单元 + 集成（含 `effective.roots` 与 `default_root`） |
| 旧运行记录清理 | `run/<code>.toml` 只有旧 `root` 字段；启动新实例或 `instances` | 旧记录解析失败被清理删除，不列出、不参与在线判定；新实例写入新记录 | 单元 + 集成（旧记录清理由 RUN-03/RUN-05 集成覆盖） |
| banner 多根 | 多根启动 | `roots: N 个` + 每行 `  根名: 路径`（声明顺序）；单根仍是 `root: 路径` | 集成 |
| 0.0.0.0 地址与警告 | `--host 0.0.0.0` 与 `--host ::`（单/多根） | stderr 为 `listening on all interfaces …`；`0.0.0.0` 的多根 banner/记录使用本机非回环 IPv4 且不含 `0.0.0.0`；`::` 在本机可绑定时断言同一文案与 `[::]` banner，IPv6 不可用时仅断言进程落定 | 集成（多根 `0.0.0.0` 与单根 `::` 在本场景；单根 `0.0.0.0` 见 RUN-06） |
| `instances` 单根 | 单根实例（`default` 或命名） | TTY/TSV 根目录列为路径；JSON `root` 为路径且 `roots` 为一项；表头/列序不变（本场景集成验证非 TTY TSV/JSON；TTY 由 RUN-10 集成与 RUN-10 单元覆盖） | 单元 + 集成 |
| `instances` 多根 | 两个及以上根 | TTY/TSV 根目录列 `N 个根：名称1、名称2…`；JSON `root: null` 与完整有序 `roots`；五列结构不变（本场景集成验证非 TTY TSV/JSON；TTY 由 RUN-11 单元与 RUN-10 宽终端集成覆盖） | 单元 + 集成 |
| 显示名规则 | 单根 `default`、单根命名、多根 | 单根 `default` → 目录 basename；其它 → 根名；`root_name` / 设置运行状态使用同一规则 | 单元 |

## 验证映射

- 夹具：[`tests/fixtures/runtime/cli/RUN-11/README.md`](../../../../tests/fixtures/runtime/cli/RUN-11/README.md)（最小 `hello.md`/`notes.txt`，多根与旧配置在临时目录复制生成）。
- 单元测试：`tests/unit_runtime.rs::cli::run_11_multi_root_cli`（`tests/unit/runtime/cli/run_11_multi_root_cli.rs`，23 项；另有 `_run11_instances_tty.rs` 的 TTY 渲染 1 项），覆盖 `parse_root_value`/`roots_from_cli_values`/`RootName`/`RootSet`/`RootMap`/`resolve_root_path`/`resolve_run_roots` 全矩阵、CLI 多值解析+帮助+`explicit_flags`、`StoredSettings` 的 `[roots]` 序列化（`[roots]` 在标量后、非空 `[plugins]` 前，中文 key 引号与声明顺序）与 `--from` 式 `toml::Table` roundtrip 保序、严格加载（损坏 TOML/非 UTF-8/旧 `root`/共存/`[roots]` 结构/空表保留/非根容错丢弃）、`RuntimeRecord` 的 `[[roots]]` 与 `[effective]` roots 往返及旧记录拒绝、`instances` 的 JSON/TSV/TTY 多根列与换行、`display_name` 规则。**单元不覆盖 banner 与 0.0.0.0 警告**（`print_banner` 为 `pub(super)`，外部单元测试不可见）。
- 集成测试：`tests/integration/runtime/cli.mjs` 的 `RUN-11`（[`_cli-run11.mjs`](../../../../tests/integration/runtime/_cli-run11.mjs)），经真实二进制与真实进程验证单/多根真实启动、settings 写回与顺序、`--from` 复制与显式单/多根覆盖、CLI 与已存配置错误矩阵（退出码/文案/文件不变/无运行记录，含已存 `port = 0`）、旧 `root` 与 `[roots]` 共存失败、显式 `--root` 恢复、非根容错告警与 `.bak` 原字节、banner（单/多根）、`0.0.0.0` 解析 IPv4 与 `::` 的新警告、运行记录（含 `effective.roots` 顺序与 `default_root`）、非 TTY `instances` TSV 与 JSON；旧单根运行记录清理见 RUN-03/RUN-05 集成。**集成不覆盖窄终端多根 TTY**（由 RUN-11 单元与 RUN-10 宽终端集成覆盖）。
- 实现入口：[`src/core/roots.rs`](../../../../src/core/roots.rs)（`RootName`、`RootSet`、`RootMap`、`parse_root_value`、`roots_from_cli_values`、`resolve_root_path`、`display_name`）、[`src/runtime/cli.rs`](../../../../src/runtime/cli.rs)（`--root`/`--host` 定义与帮助）、[`src/domain/settings/mod.rs`](../../../../src/domain/settings/mod.rs)（`StoredSettings.roots`）、[`src/domain/settings/store.rs`](../../../../src/domain/settings/store.rs)（`load_stored_checked`、容忍读取回退、写回）、[`src/domain/settings/merge.rs`](../../../../src/domain/settings/merge.rs)（`resolve_run_roots`）、[`src/composition/entry.rs`](../../../../src/composition/entry.rs)（根集合解析与启动顺序、`--from` 复制）、[`src/runtime/instance.rs`](../../../../src/runtime/instance.rs)（`RuntimeRecord.roots`、`RuntimeContext.roots`、陈旧记录清理）、[`src/runtime/instances_cli.rs`](../../../../src/runtime/instances_cli.rs)（根目录列与 `roots` JSON）、[`src/composition/boot.rs`](../../../../src/composition/boot.rs)（多根 banner 与 0.0.0.0 警告）、[`tests/support/runtime-contract.mjs`](../../../../tests/support/runtime-contract.mjs)（`instances --json`/私有 `[[roots]]` 运行记录解析辅助，经 [`harness.mjs`](../../../../tests/support/harness.mjs) 门面导出）。

## 行为边界

- **本文范围是根集合模型、`--root` CLI、`[roots]` 持久化/严格加载、运行记录、banner 与 `instances`。** 多根请求路由（`/<根名>/…`）、选择页、根相关内部端点、每根状态隔离与设置页根列表编辑器由多根方案的其它功能点规定（如 SEC-10、BRW-09、UI-13、SET-11 等），行为以对应规范为准；本文不重复定义这些页面/路由契约，只约定根集合、根名/路径校验与显示名规则在这些入口中的共用来源。
- 二进制**不**自动读取或迁移旧顶层 `root`，也不兼容旧运行记录：旧 `settings.toml` 启动即失败并提示把 `root` 改为 `[roots]` 表；旧 `run/<code>.toml` 会被视为无效记录删除。升级前应停止旧实例，手动改写 `settings.toml` 后再启动；运行记录由新实例重建。不提供迁移脚本。
- `[roots]` 与顶层 `root` 共存时启动直接按旧格式失败；需手动删除顶层 `root` 后重试。
- 启动失败（旧格式、损坏 TOML、非法根）发生在写回与写运行记录之前，但 `instances/<名字>/run.lock` 已由运行单元锁创建（与 RUN-02/RUN-03 既有副作用一致）；损坏/非法配置的原文件在失败时保持原样，不产生 `.bak`；非根字段容错的写回备份仍在成功启动写回时发生。
- 非根字段容错只针对类型非法的已知字段与 `[plugins]` 个别项；整份 TOML 语法错误、非 UTF-8、`[roots]` 结构错误、旧 `root` 均为硬错误，不回退默认值。
- `port = 0` 是类型合法的已存值，不按“非根字段容错”丢弃；它会在应用已存标量后、根/大小/限制/TLS 校验前以「监听端口必须是 1–65535 的整数」失败（退出 1，原文件保持不变、无运行记录）。要恢复旧配置，手动把 `port` 改为 1–65535 的固定端口，或显式传 `--port` 覆盖。
- 名称长度按 Unicode 标量值计数（`chars().count()`）；emoji 等不在白名单内的字符被拒绝；根名不做大小写折叠或 Unicode 归一化，`A` 与 `a` 视为不同根名。
- `--root` 值解析纯确定性、不探测文件系统；因此 `foo:bar` 总按 `name:path` 拆，含冒号的相对路径须写 `./foo:bar`；`~` 不展开；Windows 盘符路径只在路径前缀判定中识别，多根下仍须 `name:path`。
- 同 canonical 路径可挂多个根名；根数量无业务上限。`RootMap` 顺序依赖 `toml` 的 `preserve_order`。手工改写 `settings.toml` 时重复的键会先被 TOML 解析拒绝（报「运行单元配置无法解析」）；trim 后同名（如 `a` 与 ` a `）才触发重名错误。
- `instances` 的多根根目录列只列根名（不列路径）；完整路径在 TTY/TSV 中不可见，需用 `--json` 的 `roots` 字段。`root` 字段仅在单根时为字符串，消费方应优先读 `roots`。
- 运行记录 `[[roots]]` 是数组表；旧记录不兼容属于有意的临时状态取舍（升级前停止旧实例）。`default_root` 是启动当前目录，与根集合无直接关系，仅用于设置进程区分默认根。
- **单字母根名与 POSIX 绝对路径存在盘符歧义**：路径前缀判定优先识别 Windows 盘符绝对路径 `^[A-Za-z]:[\\/]`，所以 `a:/abs/path` 这类“单字母 + 冒号 + 以 `/` 或 `\` 开头”的值会按盘符路径处理（`Path`，单根保存为 `default`），不会拆成根名 `a` 与路径 `/abs/path`。命名根名请避免单字母，或把路径写成 `./` 相对形式（如 `a:./docs`）；规范中重名示例 `--root a:./docs a:./design` 使用相对路径，可正常触发重名。
- `load_stored_checked` 的「顶层不是表」是防御分支：合法 TOML 解析为 `toml::Value` 后顶层恒为表，因此不纳入自动化（非 UTF-8、语法损坏、旧 `root`、`[roots]` 结构与空表均有测试）。
