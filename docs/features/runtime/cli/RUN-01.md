---
id: RUN-01
fixture: tests/fixtures/runtime/cli/RUN-01
unit: tests/unit_runtime.rs::cli::run_01_cli_topology
integration: tests/integration/runtime/cli.mjs
---

# RUN-01 CLI 命令拓扑、默认值与参数校验

## 行为

根命令只有三个公开子命令：`run <名字>`、`settings-link [名字] [--global]`、`instances [--json]`，以及隐藏的内部子命令 `__settings-serve <code> --ready-file <path>` 与 `__settings-serve-global --ready-file <path>`。没有子命令时退出码 1，stderr 提示「请使用 mirador run <名字> 启动运行单元」；未知子命令或参数由 clap 以退出码 2 拒绝。`--help` 只列出公开命令与 `help`；`--version` 输出版本号。

服务选项（host/port/root/预览与导出/13 项资源限制/搜索/打包/格式化/TLS/verbose）只属于 `run`；`instances` 只接受 `--json`，`settings-link` 只接受可选名字与 `--global`，`--from` 只属于 `run`。写在根命令上的服务选项（如 `mirador --port 9000 run x`）被拒绝；`settings-link --global <名字>` 能通过解析，但由 main 以「settings-link --global 不接受运行单元名」拒绝，`settings-link` 缺少名字时提示「请提供运行单元名，或使用 --global」。Trust、安全模式、安全级别与 HTML 第二 origin 已移除：`--trust`、`--untrusted`、`--safe`、`--html-port`、`--security-level` 不再是选项，作为未知参数被 clap 拒绝。

`run` 的默认值：host `127.0.0.1`、port `8000`、root 未设置（当前目录）、no-search/verbose 为 false、TLS 未设置；`max-preview=20M`、`export-max-bytes=50M`、`export-max-pages=200`、`export-max-depth=16`、`archive-max-depth=2`。13 项资源限制默认值与 `Limits::default()` 一致：压缩包 200M/1G/20000/100M/4G、搜索 2000/1200/40/200/5、文件夹打包 256M、格式化输出 32M/并发 2。`run --help` 同时说明 `--host 0.0.0.0` 无认证且暴露整个 root、TLS 两个参数必须成对提供；帮助中不出现已移除的 Trust/安全模式/安全级别/HTML 端口选项。

大小解析（`--max-preview`、`--export-max-bytes` 及 6 个资源限制大小字段）：输入先 trim；`0` 直接表示 0；最后一位大小写不敏感的 `K`/`M`/`G` 分别乘 1024/1024²/1024³，其余按裸字节解析；数值用 `u64` 解析并做 `checked_mul`。空串、负数、小数、未知后缀、非法数字与非溢出错误报「无效的 <flag>: <raw>」，乘法溢出报「<flag> 溢出: <raw>」。对 `--max-preview` 与 `--export-max-*`，0 表示不限制；对 13 项资源限制，0 被拒绝。

13 项资源限制必须大于 0；搜索与格式化还有硬上限：扫描文件数 ≤ 10000000、扫描时间 ≤ 3600000ms、结果组数 ≤ 10000、结果条数 ≤ 100000、单文件条数 ≤ 10000、格式化并发 1–16。`archive-max-depth` 由 clap 限制 1–5，端口范围 0–65535，`--export-max-pages/--export-max-depth` 为 u32（0 表示不限制）。TLS 只给 `--tls-cert` 或只给 `--tls-key` 时报「TLS 启动信息不完整：必须同时指定 --tls-cert 和 --tls-key，只提供其中一个无法启动」。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 无子命令 | `mirador` | 退出 1，stderr「请使用 mirador run <名字> 启动运行单元」，不创建配置目录 | 单元 + 集成 |
| 未知命令/参数 | `mirador bogus`、`mirador run x --bogus`、根级 `--port` | clap 退出 2，错误说明未知子命令/参数 | 单元 + 集成 |
| help/version | `--help`、`--version`、`run --help`、`instances --help`、`settings-link --help` | 只列公开命令；`run` 帮助含默认值与后果说明；隐藏命令不出现；不创建配置目录 | 单元 + 集成 |
| 子命令隔离 | `instances --port`、`instances --root`、`settings-link u --port`、`settings-link --global --json` | 解析失败退出 2；`instances --json` 可解析 | 单元 + 集成 |
| `--from` 归属 | `instances --from x`、`settings-link u --from y`、`run u --from base` | 前两者解析失败；`run` 接受并记录 from | 单元 + 集成 |
| 默认值集合 | 默认 `Cli` 与一次最小 `run` 落盘的 `settings.toml` | host/port/预览/导出/13 项限制/深度/开关与文档一致 | 单元 + 集成 |
| 大小解析 | `0`、`123`、`512K`、`20m`、`2G`、` 20m ` | 分别解析为 0、123、512KiB、20MiB、2GiB、20MiB | 单元 + 集成 |
| 非法/溢出大小 | 空串、`abc`、`-1`、`1.5M`、`20X`、`18446744073709551615K` | 报「无效的 …」或「… 溢出」；启动在写配置前失败 | 单元 + 集成 |
| 13 项限制为 0 | 任一限制传 `0` | 报对应中文「…必须大于 0」；不绑定端口、不写 settings | 单元 + 集成 |
| 硬上限 | 搜索各上限 +1、`--format-max-concurrency 17` | 报「不能超过 …」；边界值本身可通过 | 单元 + 集成 |
| 范围参数 | `archive-max-depth` 0/6、端口 65536、`--export-max-pages=-1` | clap 解析失败退出 2 | 单元 + 集成 |
| 已移除选项 | `--trust`、`--untrusted`、`--safe`、`--html-port`、`--security-level` | clap 退出 2（未知参数）；`run --help` 不列出；`explicit_flags` 不识别；配置目录未创建 | 单元 + 集成 |
| TLS 成对 | 只传 `--tls-cert` 或只传 `--tls-key` | 退出 1，错误同时点名 `--tls-cert` 与 `--tls-key`；不写 settings，不产生 `trust.toml` | 单元 + 集成 |

## 验证映射

- 夹具：[`tests/fixtures/runtime/cli/RUN-01/README.md`](../../../../tests/fixtures/runtime/cli/RUN-01/README.md)。
- 单元测试：`tests/unit_runtime.rs::cli::run_01_cli_topology`（`tests/unit/runtime/cli/run_01_cli_topology.rs`），覆盖根命令拓扑、隐藏命令、帮助文本（含已移除选项不出现）、全部默认值、大小解析边界、13 项限制与范围校验、已移除选项拒绝、TLS 成对、`explicit_flags`。
- 集成测试：`tests/integration/runtime/cli.mjs` 的 `RUN-01`，经真实二进制验证退出码、stderr/stdout、配置副作用、默认值与限制落盘。
- 实现入口：[`src/cli.rs`](../../../../src/cli.rs)（`RootCli`、`Commands`、`Cli`、`parse_size_for`、`tls_files`）、[`src/limits.rs`](../../../../src/limits.rs)（`Limits::validate`）、[`src/main.rs`](../../../../src/main.rs)（参数分发与错误边界）。

## 已知边界

- 根级参数只接受 `-h/--help` 与 `-V/--version`；服务选项必须写在 `run` 之后。`mirador --version` 由 clap 直接输出，不进入 main。
- 大小解析只识别最后一个字符为 K/M/G；`20MB`、`1.5M` 等均视为无效。数值部分在解析前会 trim，因此 `1 M` 会被当作 1M；该宽松行为未额外收紧。
- `--export-max-pages`、`--export-max-depth` 不设业务上限，只受 `u32` 解析限制；`--archive-max-depth` 只在 clap 层检查 1–5，设置页/配置文件中的值由另一层回落规则处理（见 RUN-02）。
- 帮助文本中的后果说明属于 CLI 文案契约；`--version` 输出 `mirador <版本>`。
