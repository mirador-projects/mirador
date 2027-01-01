---
id: RUN-01
fixture: tests/fixtures/runtime/cli/RUN-01
unit: tests/unit_runtime.rs::cli::run_01_cli_topology
integration: tests/integration/runtime/cli.mjs
---

# RUN-01 CLI 命令拓扑、默认值与参数校验

## 行为

根命令只有三个公开子命令：`run <名字>`、`settings-link [名字] [--global] [--host <HOST>] [--json]`、`instances [--json]`，以及隐藏的内部子命令 `__settings-serve <名字> [--host <HOST>] --ready-file <path>`（按运行单元名启动动态设置页）与 `__settings-serve-global [--host <HOST>] --ready-file <path>`。没有子命令时退出码 1，stderr 提示「请使用 mirador run <名字> 启动运行单元」；未知子命令或参数由 clap 以退出码 2 拒绝。`--help` 只列出公开命令与 `help`；`--version` 输出版本号。

服务选项（host/port/root/预览与导出/8 项资源限制/连接与并发 7 项/打包/格式化/TLS/verbose）只属于 `run`；`instances` 只接受 `--json`，`settings-link` 接受可选名字、`--global`、`--host <HOST>`（默认 `127.0.0.1`，不继承运行单元 host）与 `--json`（输出 link/origin/expires_unix/expires_label 机器协议），`--from` 只属于 `run`。写在根命令上的服务选项（如 `mirador --port 9000 run x`）被拒绝；`settings-link --global <名字>` 能通过解析，但由 main 以「settings-link --global 不接受运行单元名」拒绝，`settings-link` 缺少名字时提示「请提供运行单元名，或使用 --global」。Trust、安全模式、安全级别与 HTML 第二 origin 已移除：`--trust`、`--untrusted`、`--safe`、`--html-port`、`--security-level` 不再是选项，作为未知参数被 clap 拒绝；旧搜索配置项/模式已移除：`--no-search` 与 `--search-*` 同样作为未知参数被拒绝。

`--root` 从单值 `Option<PathBuf>` 改为多值 `Vec<String>`（`num_args = 1..` 加 `Append`）：可重复（`--root a --root b`）或一次多值（`--root a b`），默认空列表；`explicit_flags` 仍识别 `root`。取值语法（默认单根裸路径保存为 `default`、`name:path` 命名、多根每项必须 `name:path`、冒号与路径前缀规则）和持久化/迁移见 RUN-11。

`run` 的默认值：host `127.0.0.1`、port `8000`（`--port` 帮助为「监听端口（1–65535）」）、`--root` 未显式给出（空列表；有已存 `[roots]` 时沿用已存，首次无已存根时使用当前目录）、verbose 为 false、TLS 未设置；`max-preview=20M`、`export-max-bytes=50M`、`export-max-pages=200`、`export-max-depth=16`、`archive-max-depth=2`。8 项资源限制默认值与 `Limits::default()` 一致：压缩包 200M/1G/20000/100M/4G、文件夹打包 256M、格式化输出 32M/并发 2。连接与并发 7 项选项为 `--max-connections`、`--connection-read-timeout`（秒）、`--archive-extract-concurrency`、`--search-concurrency`、`--package-concurrency`、`--task-queue-limit`、`--task-wait-timeout`（秒），默认值与 `Limits::default().traffic` 常量一致：最大连接数 256、连接读超时 15 秒、压缩包解压并发 4、搜索并发 4、打包与离线导出并发 1、重任务等待队列 16、最长排队等待 15 秒（由 2C/2G 最低支持配置压测回填；测试按常量断言）；`run --help` 同时说明 `--host 0.0.0.0` 无认证、暴露所有根目录且输出使用本机 IPv4 地址、`--root` 可写多个及单/多根 `name:path` 语法（含「单根可用路径（保存为根名 default）或 name:path」「多根每项用 name:path」「相对路径含冒号时写成 ./foo:bar」）、TLS 两个参数必须成对提供；`settings-link --help` 的 `--host` 说明默认只监听本机、可设 0.0.0.0 供无界面服务器使用且输出本机 IPv4 地址；帮助中不出现已移除的 Trust/安全模式/安全级别/HTML 端口与旧搜索选项。

大小解析（`--max-preview`、`--export-max-bytes` 及 6 个资源限制大小字段）：输入先 trim；`0` 直接表示 0；最后一位大小写不敏感的 `K`/`M`/`G` 分别乘 1024/1024²/1024³，其余按裸字节解析；数值用 `u64` 解析并做 `checked_mul`。空串、负数、小数、未知后缀、非法数字与非溢出错误报「无效的 <flag>: <raw>」，乘法溢出报「<flag> 溢出: <raw>」。对 `--max-preview` 与 `--export-max-*`，0 表示不限制；对 8 项资源限制，0 被拒绝。

8 项资源限制必须大于 0；格式化并发还有硬上限 1–16。连接与并发 7 项：`--max-connections`、`--connection-read-timeout`、`--archive-extract-concurrency`、`--search-concurrency`、`--package-concurrency` 必须为 1–4294967295，传 `0` 报对应「<标签>必须是 1–4294967295 的整数」（两个秒项末尾带「（秒）」）；`--task-queue-limit`、`--task-wait-timeout` 允许 `0`（不排队/不等待）到 4294967295；上限只有 `u32` 存储最大值，没有 2048、16、60 秒等业务小上限；超过 4294967295、负数或非整数由 clap 的 `u32` 解析拒绝（退出 2）。`archive-max-depth` 由 clap 限制 1–5；运行单元端口范围为 1–65535（`parse_run_port` 校验，`--port 0`、`65536`、负数、非数字统一报「监听端口必须是 1–65535 的整数」，clap 退出 2；不再有 `--port 0` 自动分配）；`--export-max-pages/--export-max-depth` 为 u32（0 表示不限制）。TLS 只给 `--tls-cert` 或只给 `--tls-key` 时报「TLS 启动信息不完整：必须同时指定 --tls-cert 和 --tls-key，只提供其中一个无法启动」。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 无子命令 | `mirador` | 退出 1，stderr「请使用 mirador run <名字> 启动运行单元」，不创建配置目录 | 单元 + 集成 |
| 未知命令/参数 | `mirador bogus`、`mirador run x --bogus`、根级 `--port` | clap 退出 2，错误说明未知子命令/参数 | 单元 + 集成 |
| help/version | `--help`、`--version`、`run --help`、`instances --help`、`settings-link --help` | 只列公开命令；`run` 帮助含默认值与后果说明；隐藏命令不出现；不创建配置目录 | 单元 + 集成 |
| settings-link 监听选项 | `--host 0.0.0.0`、`--host 192.168.1.20`、缺省 | 解析为 `host` 字段；缺省 `127.0.0.1`；`--port`/`--root`/`--from` 仍被拒绝；帮助含 `--host` 文案 | 单元 + 集成（RUN-07/08） |
| 子命令隔离 | `instances --port`、`instances --root`、`settings-link u --port`、`run u --json` | 解析失败退出 2；`instances --json` 与 `settings-link --global --json` 可解析 | 单元 + 集成 |
| settings-link 机器输出 | `settings-link <名字> --json`、`settings-link --global --json` | 解析为 `json: true`；成功时 stdout 为单个 JSON 对象（`link`/`origin`/`expires_unix`/`expires_label`），不带人类两行文案；参数错误同非 JSON 路径 | 单元 + 集成（RUN-07/08） |
| `--from` 归属 | `instances --from x`、`settings-link u --from y`、`run u --from base` | 前两者解析失败；`run` 接受 `--from` 并进入复制源运行单元流程（见 RUN-04） | 单元 + 集成 |
| 默认值集合 | 默认 `Cli` 与一次最小 `run` 落盘的 `settings.toml` | host/port/预览/导出/8 项限制/连接与并发 7 项（与 `limits.rs` 占位常量一致）/深度/开关与文档一致 | 单元 + 集成 |
| `--root` 多值形态 | `--root a --root b`、`--root a b`、单值 `--root /tmp/docs` | 解析为保序 `Vec<String>`（重复与多值等价）；默认空列表；取值语义见 RUN-11 | 单元 + 集成 |
| 帮助与后果说明 | `run --help` | 含 `无认证，所有根目录可读`、`--root` 单/多根语法与 `./foo:bar` 提示、TLS 成对说明；不含已移除选项 | 单元 + 集成 |
| 大小解析 | `0`、`123`、`512K`、`20m`、`2G`、` 20m ` | 分别解析为 0、123、512KiB、20MiB、2GiB、20MiB | 单元 + 集成 |
| 非法/溢出大小 | 空串、`abc`、`-1`、`1.5M`、`20X`、`18446744073709551615K` | 报「无效的 …」或「… 溢出」；启动在写配置前失败 | 单元 + 集成 |
| 8 项限制为 0 | 任一限制传 `0` | 报对应中文「…必须大于 0」；不绑定端口、不写 settings | 单元 + 集成 |
| 连接/并发正数项为 0 | `--max-connections`/`--connection-read-timeout`/`--archive-extract-concurrency`/`--search-concurrency`/`--package-concurrency` 传 `0` | 报对应「<标签>必须是 1–4294967295 的整数（秒项带「（秒）」）」；不写 settings | 单元 + 集成 |
| 队列/等待 0 与 u32 上限 | `--task-queue-limit 0`、`--task-wait-timeout 0`；任一 7 项传 `4294967295`；传 `4294967296`/`-1`/`abc` | 0 合法并落盘；4294967295 合法；超 u32/负数/非整数 clap 退出 2 | 单元 + 集成 |
| 硬上限 | `--format-max-concurrency 17` | 报「格式化并发数不能超过 16」；边界 16 可通过 | 单元 + 集成 |
| 范围参数 | `archive-max-depth` 0/6、端口 0/65536、`--export-max-pages=-1` | clap 解析失败退出 2；端口 0/越界/非数字错误含「监听端口必须是 1–65535 的整数」 | 单元 + 集成 |
| 端口边界 | `--port 1`、`--port 65535` | 解析成功，`port` 为对应值 | 单元 |
| 已移除选项 | `--trust`、`--untrusted`、`--safe`、`--html-port`、`--security-level`、`--no-search`、`--search-*` | clap 退出 2（未知参数）；`run --help` 不列出；`explicit_flags` 不识别；配置目录未创建 | 单元 + 集成 |
| TLS 成对 | 只传 `--tls-cert` 或只传 `--tls-key` | 退出 1，错误同时点名 `--tls-cert` 与 `--tls-key`；不写 settings，不产生 `trust.toml` | 单元 + 集成 |

## 验证映射

- 夹具：[`tests/fixtures/runtime/cli/RUN-01/README.md`](../../../../tests/fixtures/runtime/cli/RUN-01/README.md)。
- 单元测试：`tests/unit_runtime.rs::cli::run_01_cli_topology`（`tests/unit/runtime/cli/run_01_cli_topology.rs`），覆盖根命令拓扑、隐藏命令、`settings-link --host`/`--json` 解析与默认值、帮助文本（含新 7 个 flag 与数字默认值、`run`/`settings-link` 的 IPv4 输出文案、`--port` 的 1–65535 文案与已移除选项不出现）、全部默认值（含 `--root` 空列表与连接/并发 7 项常量）、`--root` 多值解析、大小解析边界、8 项限制与连接/并发 7 项校验（正数项 0、队列/等待 0、4294967295 边界、超 u32/负数/非整数拒绝、含 `--port 0` 的 `ValueValidation` 与文案）、已移除选项拒绝、TLS 成对、`explicit_flags`（仍识别 `root` 与新 7 个 flag）。
- 集成测试：`tests/integration/runtime/cli.mjs` 的 `RUN-01`（`_cli-run01.mjs`），经真实二进制验证退出码、stderr/stdout、配置副作用、默认值与限制落盘（新 7 项默认值为整数且正数项 ≥1、`run --help` 含 7 个 flag 与数字默认值）、自定义 7 项落盘（含队列/等待 0）、正数项 0 错误文案、超 u32/负数由 clap 拒绝、格式化并发 16 边界成功启动与夹具 `notes.txt` 读取。
- 实现入口：[`src/runtime/cli.rs`](../../../../src/runtime/cli.rs)（`RootCli`、`Commands`、`Cli`、`into_input`）、[`src/domain/settings/input.rs`](../../../../src/domain/settings/input.rs)（`ConfigInput`/`resolve_roots`/`limits`/`tls_files`）、[`src/core/limits.rs`](../../../../src/core/limits.rs)（`parse_size_for`、`Limits::validate`）、[`src/composition/entry.rs`](../../../../src/composition/entry.rs)（参数分发与错误边界）。

## 行为边界

- 根级参数只接受 `-h/--help` 与 `-V/--version`；服务选项必须写在 `run` 之后。`mirador --version` 由 clap 直接输出，不进入 main。
- 大小解析只识别最后一个字符为 K/M/G；`20MB`、`1.5M` 等均视为无效。数值部分在解析前会 trim，因此 `1 M` 会被当作 1M；该宽松行为未额外收紧。
- `--export-max-pages`、`--export-max-depth` 不设业务上限，只受 `u32` 解析限制；`--archive-max-depth` 只在 clap 层检查 1–5，设置页/配置文件中的值由另一层回落规则处理（见 RUN-02）。
- 运行单元端口不能为 `0`：`--port 0` 在 clap 解析阶段失败；已存 `settings.toml` 的 `port = 0` 在启动时以同一文案退出 1（见 RUN-06）。设置页进程内部仍用系统临时端口，不属于 `--port` 范围。
- 帮助文本中的后果说明属于 CLI 文案契约；`--version` 输出 `mirador <版本>`。
- `--root` 的值如何拆分、校验、持久化与迁移由 RUN-11 规定；RUN-01 只固定选项拓扑、默认空列表、帮助文案与 `--root` 作为显式 flag 的身份。
- 连接与并发 7 项的默认值为 `limits.rs` 中由 2C/2G 最低支持配置压测回填的实测值（256 / 15 秒 / 4 / 4 / 1 / 16 / 15 秒）；上限只受 `u32` 存储类型约束，不是性能承诺。CLI 帮助与设置页帮助的「默认」均展示这组值。压测记录见 `docs/testing/README.md`。
