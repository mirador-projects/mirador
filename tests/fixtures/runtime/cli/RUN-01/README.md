# RUN-01 · CLI 命令拓扑、默认值与参数校验

本夹具只提供最小可浏览 root（`hello.md` 与 `notes.txt`），供真实二进制做参数校验、默认值落盘与最小页面读取（`/hello.md`、`/notes.txt`）检查。配置目录、空闲端口与失败场景均在临时目录动态生成，不写入仓库。

## 覆盖内容

- 无子命令、未知子命令/参数、`--help`/`--version`、公开与内部隐藏命令的可见性（隐藏 `__settings-serve <名字>` 按运行单元名启动动态设置页、`__settings-serve-global` 打全局设置页）。
- `run` 选项与 `instances`/`settings-link` 的隔离；`--from` 只属于 `run`；`settings-link` 的 `--host` 默认值、`0.0.0.0`/自定义 IP 解析与帮助文案。
- 默认值集合（host/port/预览/导出/8 项资源限制/连接与并发 7 项/运行开关）；7 项新 flag 与数字默认值出现在 `run --help`。
- `--max-preview` 与 `--export-max-*` 的 0/K/M/G/非法/溢出解析。
- 8 项资源限制必须大于 0、格式化并发上限（16 边界成功启动与 17 拒绝）、压缩包深度 1–5。
- 连接与并发 7 项：自定义值（含 `--task-queue-limit 0`、`--task-wait-timeout 0`）落盘；5 个正数项传 `0`
  报对应「必须是 1–4294967295 的整数（秒项带（秒））」；`4294967296`、`-1` 由 clap 拒绝（退出 2）。
- 运行单元端口 1–65535：`--port 1`/`65535` 解析成功；`--port 0`、65536、负数、非数字由 clap 拒绝（退出 2，文案「监听端口必须是 1–65535 的整数」）；`run --help` 含「监听端口（1–65535）」与默认值 `8000`。
- 已移除的 `--trust`/`--untrusted`/`--safe`/`--html-port`/`--security-level` 与搜索选项（`--no-search`/`--search-*`）被 clap 拒绝；TLS 证书/私钥成对校验。

## 动态生成

- 临时 `MIRADOR_CONFIG_DIR`、随机空闲端口与失败时的配置目录残留断言。
- 自签 TLS 证书仅在 RUN-04/RUN-06 场景需要时临时生成。

## 运行

```bash
node tests/run-feature.mjs RUN-01
cargo test --test unit_runtime run_01_cli_topology
```

规范：[`docs/features/runtime/cli/RUN-01.md`](../../../../../docs/features/runtime/cli/RUN-01.md)。
