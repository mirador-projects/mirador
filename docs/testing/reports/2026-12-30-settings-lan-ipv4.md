# 2026-12-30 settings-link LAN 监听与 0.0.0.0 输出 IPv4

## 范围与用户需求

用户提出：设置页生成（`settings-link`）需要支持绑定 `0.0.0.0`，以便无界面服务器也能使用；当绑定 `0.0.0.0` 时，输出的地址必须是当前服务器的 IPv4 地址，没有 IPv4 地址时不能生成；运行单元和设置页的输出都要如此。确认的方案还包括：`settings-link` 新增 `--host <HOST>`（默认 `127.0.0.1`，不自动继承主服务 host）、支持具体本机 IPv4、输出 `0.0.0.0` 解析为本机非回环 IPv4，设置页 UI/字段不改，保存时不做 IPv4 预检。

本次不提交、不推送。改动留在工作树。

## 行为变更

- 新增 `src/net_addr.rs`：统一的 IPv4 解析与输出主机选择。仅当绑定地址为 `0.0.0.0` 时重写；`127.0.0.1`、具体 IPv4、主机名、`::` 原样输出（IPv6 仍用 `[::]` 形式）。
- 选择规则：枚举已启用非回环 IPv4；分层为非链路本地非点对点（实体网卡）→ 非链路本地点对点/VPN → 链路本地；层内优先默认路由源地址，否则按接口序号、名称、IP 稳定排序；默认路由探测使用 UDP connect，不发送数据包。仅回环或没有 IPv4 时返回失败。多网卡可用 `--host <具体 IPv4>` 指定。
- `run --host 0.0.0.0`：启动校验阶段解析 IPv4（在写 `settings.toml` 与绑定之前）；失败报 `绑定 0.0.0.0 需要本机有可用的非回环 IPv4 地址；当前未找到`，不写配置、不绑定、不产生运行记录；成功时 banner `listen:` 与运行记录 `main_origin` 使用 IPv4，`instances` 主地址与重复运行提示随之使用 IPv4；`settings.toml`/`effective.host` 仍保存 `0.0.0.0`。
- `settings-link` / `settings-link --global`：新增 `--host <HOST>`（默认 `127.0.0.1`），透传给隐藏子命令；父进程先做 `0.0.0.0` 的 IPv4 预检（失败时在停止旧设置进程、生成链接之前退出），子进程在生成链接前再次解析并绑定 `--host:0`；链接 stdout、ready 文件、运行记录 `settings_origin`、`instances` 设置页地址均使用解析后的 IPv4；监听地址非回环时在成功后向 stderr 打印设置页网络暴露警告。
- 警告文案：`run` 的 `0.0.0.0`/`::` 警告改为 `listening on all interfaces …`；新增设置页 LAN 警告。
- 设置页 UI、布局、字段、校验、会话/Cookie 规则、`instances` 列结构均未改；设置页仍始终 HTTP，Cookie 不带 `Secure`。

## 功能点与测试映射

| 功能点 | 变化 | 规范/夹具 | 单元 | 集成 |
|---|---|---|---|---|
| RUN-06 | `run --host 0.0.0.0` 解析 IPv4、无 IPv4 失败、警告文案、帮助 | [`RUN-06`](../../features/runtime/cli/RUN-06.md) / [`README`](../../../tests/fixtures/runtime/cli/RUN-06/README.md) | `run_06_listen_ports`（端口/开关/解析器/错误文案，+5 tests） | `_cli-run06.mjs`：banner/记录/`instances`/IPv4 实测/警告/无 `0.0.0.0`（PASS=61） |
| RUN-07 | `settings-link --host`、`0.0.0.0` IPv4、具体本机 IPv4、未分配地址失败、警告 | [`RUN-07`](../../features/runtime/ops/RUN-07.md) / [`README`](../../../tests/fixtures/runtime/ops/RUN-07/README.md) | 既有链接/会话/清理单元（`unit_runtime` 90 passed） | `_ops-run07.mjs`：LAN 链接/记录/`instances`/IPv4 会话与页面/警告/指定 IP/错误地址（PASS=150） |
| RUN-08 | 全局 `settings-link --host` 与 IPv4 输出 | [`RUN-08`](../../features/runtime/ops/RUN-08.md) / [`README`](../../../tests/fixtures/runtime/ops/RUN-08/README.md) | 既有全局链接/会话单元 | `_ops-run08.mjs`：LAN 全局链接/会话/页面/警告/停止清理（PASS=131） |
| RUN-11 | 多根下 `0.0.0.0` IPv4 与 `::` 新警告 | [`RUN-11`](../../features/runtime/cli/RUN-11.md) / [`README`](../../../tests/fixtures/runtime/cli/RUN-11/README.md) | 既有根集合/`instances` 单元 | `_cli-run11.mjs`：多根 `0.0.0.0` IPv4、`::` 警告/banner（PASS=256） |
| RUN-01 | CLI 拓扑、`settings-link --host` 解析与帮助 | [`RUN-01`](../../features/runtime/cli/RUN-01.md) / [`README`](../../../tests/fixtures/runtime/cli/RUN-01/README.md) | `run_01_cli_topology`（缺省/0.0.0.0/自定义 IP/隐藏子命令/帮助） | 既有 CLI 场景（RUN-01 PASS=234） |
| RUN-10 | `instances` 输出读取新 IPv4 origin（无代码改动） | [`RUN-10`](../../features/runtime/ops/RUN-10.md) | 既有渲染单元 | `RUN-10` TTY/TSV/JSON（PASS=193；含真实 PTY） |
| SET-04/06/10、SEC-09 | 设置页默认回环、可 LAN HTTP、Cookie 无 Secure 的文档/边界同步 | 对应规范 | 既有设置页单元（`unit_settings` 79 passed / 1 ignored） | 既有 SET/SEC 集成全部通过 |

## 环境

- OS：macOS 27.2.1（本地）；Rust `1.101.0`（`rustc 1.101.0 (4fe83d837 2026-12-22)`）；Cargo `1.101.0`；Node `v22.22.3`；Chrome `HeadlessChrome/159.0.0.0`（本地 `.chrome-for-testing`）。
- Windows 目标：`cargo check --target x86_64-pc-windows-msvc` 的完整依赖在本机被 zstd-sys 的 C 交叉编译器阻断；单独用临时 crate 对 `src/net_addr.rs` + `windows-sys 0.61.2` 做了 Windows 目标编译检查通过（已删除临时 crate）。Windows 全量由 CI 覆盖。

## 命令与结果

- 单元：`cargo test --test unit_runtime` → **90 passed**；`cargo test --test unit_settings` → **79 passed / 1 ignored**。
- 定向集成（`--jobs 1`）：RUN-06 **61**、RUN-11 **256**、RUN-07 **150**、RUN-08 **131**、RUN-10 **193**，FAIL=0。
- 全量：`bash tests/run-all.sh` → `ALL LOCAL CHECKS PASSED`（`EXIT:0`）；Rust **626 passed / 0 failed / 1 ignored**；功能 **93**、断言 **10446**；分支行 **1612**；源码契约 **67**；文档链接 **2573**；代码规模 生产文件 **195** / 测试文件 **289** / 生产函数 **2387**，超限 0。
- `node tests/check-feature-map.mjs` → `feature map OK: 13 categories, 21 subcategories, 93 features, 1612 branch rows, 93 integration scenarios`。
- 真实二进制手动冒烟：见 [`manual-smoke.txt`](../evidence/2026-12-30/settings-lan-ipv4/manual-smoke.txt)。`run` banner 为 `http://192.168.1.219:61802`，`settings-link` 为 `http://192.168.1.219:61805/...`，链接经 IPv4 返回 303，`instances` 的普通/JSON 均显示 IPv4；两处网络警告按文案输出。

## 证据

- [`evidence/2026-12-30/settings-lan-ipv4/README.md`](../evidence/2026-12-30/settings-lan-ipv4/README.md)
- 文案清单：[`copy-checklist.md`](../evidence/2026-12-30/settings-lan-ipv4/copy-checklist.md)
- 手动冒烟：[`manual-smoke.txt`](../evidence/2026-12-30/settings-lan-ipv4/manual-smoke.txt)
- 本次无页面/组件改动，因此不生成界面原型或截图；证据为真实命令输出与测试结果。

## 已知边界与未覆盖项

- **真实无 IPv4 主机**：本机 macOS 与 CI 环境不便隔离网络命名空间，未用真实二进制跑“只有回环/没有 IPv4”分支；选择规则、无 IPv4 返回、共享错误文案由 `run_06_listen_ports` 单元覆盖，`run` 与 `settings-link` 共用同一 `resolve_output_host` 且预检早于写配置/停旧进程/生成链接。
- **多网卡自动选择**：优先实体网卡/默认路由，VPN、点对点与链路本地仅作回退；复杂多网卡环境可用 `--host <具体 IPv4>` 指定。选择只在启动/生成时做一次，TTL 内本机 IP 变化不会更新旧链接。
- **旧运行记录**：旧版本写入 `http://0.0.0.0:<port>` 的运行记录不会被改写；对应运行单元重启后才显示 IPv4（`instances` 不主动转换旧记录）。
- **`::`**：保持原有 `[::]` 输出与绑定语义，不做 IPv4 重写；仅警告文案统一为 `all interfaces`。
- **设置页 UI**：不新增「监听地址」行、不做保存时 IPv4 预检；在无 IPv4 主机上仍可保存 `host = 0.0.0.0`，实际启动/生成时会失败。
- **设置页网络安全**：设置页为明文 HTTP，仅凭 10 分钟链接令牌与会话保护；LAN 暴露新增 stderr 警告，未增加 TLS 或账号登录。`--host` 指向未分配地址时子进程绑定失败，父进程只报通用 `无法启动设置页：无法绑定设置页端口`。
- **Windows**：IPv4 枚举代码经独立目标编译检查，但本机未运行完整 Windows 二进制/CI；Windows 由仓库 CI 覆盖。

## 后续建议

- 如需在无 IPv4 主机上更早给设置页保存提示，可在 SET-07 保存预检中复用 `resolve_output_host` 并增加 host 字段错误文案。
- 如需让设置页「运行状态」卡显示监听地址，需另做页面原型与文案审核。
- 多网卡自动选择如仍不满足部署，可考虑按环境变量或配置固定出口网卡（当前已可用 `--host <具体 IPv4>`）。
