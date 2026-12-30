---
id: RUN-07
fixture: tests/fixtures/runtime/ops/RUN-07
unit: tests/unit_runtime.rs::ops::run_07_settings_link
integration: tests/integration/runtime/ops.mjs
---

# RUN-07 settings-link 运行单元链接

## 行为

`mirador settings-link <名字>` 在在线运行记录中按 canonical `config_dir` 查找该运行单元（`find_live_run_unit`）。单元不存在、没有在线实例、或名字非法时退出 1，报「找不到运行单元 <名字> 的运行中实例；可用 mirador instances 查看」。命中后先停止该运行码已有的设置进程（写入 `run/<code>.settings.stop`，轮询等待 `run/locks/settings-<code>.lock` 释放，最长 3 秒；超时报「旧设置页进程未能及时退出」），再删除旧 ready 文件并启动隐藏子命令 `__settings-serve <code> --ready-file <...>`，继承 `MIRADOR_CONFIG_DIR`，最多等待 5 秒读取 ready 文件；设置进程提前退出、写入 `ERROR:` 或超时都会使命令失败。**链接生成后的失败清理**：生成 `settings-link.toml` 与发布 `settings_origin` 后，若 ready 写入失败或子进程提前退出，子进程会回滚已生成的链接（按哈希条件撤销）、清空运行记录的 `settings_origin`/`settings_port`、删除 ready/stop 文件与 ready 原子临时文件；`write_ready_error` 写 `ERROR:` 失败时同样不留下 `.settings.toml.tmp`。因此失败后 `instances` 不显示 `settings_started`，也不会留下陈旧链接或临时文件。

设置进程持有进程锁 `run/locks/settings-<code>.lock`，从运行记录还原生效配置（根集合 `roots`、TLS、limits、监听端口等；不再有 trusted/security_level/html_port 字段；旧单根记录不兼容并被清理，见 RUN-11），在 `127.0.0.1:0` 上取系统临时端口；设置 origin 始终使用 `http://127.0.0.1:<临时端口>`（不随主实例 TLS 切 HTTPS，链接主机固定回环 `127.0.0.1`）。运行单元启用 TLS 时，设置页仍从运行记录继承主 origin 的 HTTPS 状态用于编辑器「当前监听」文案。随后向 `instances/<名字>/settings-link.toml` 写入新的随机链接：token 为 64 位十六进制随机串（32 字节），文件只保存 SHA-256 哈希与 `expires_unix`（当前时间 + 600 秒），Unix 权限 0600。运行记录的 `settings_origin` 与 `settings_port` 更新为该设置 origin，ready 文件写入两行输出；ready 文件用私有临时文件原子替换（0600），启动失败的 `ERROR:` 文本也走同一路径，因此轮询的 `settings-link` 不会读到空文件或半截内容。

命令 stdout 输出固定两行：`设置页链接：<origin>/settings?__mirador=settings&access=<token>` 与 `有效期至：<本地时间>（10 分钟内有效，可重复打开；保存并重启后失效）`。链接在 10 分钟内可重复打开：每次 `GET /settings?__mirador=settings&access=<token>` 校验链接文件中的哈希与过期时间，成功则创建新会话、返回 303 到干净的 `/settings?__mirador=settings`（带 `Referrer-Policy: no-referrer` 与 `Set-Cookie`），Cookie 名为 `mirador_settings_session_<short_hash>`、`Path=/settings; HttpOnly; SameSite=Strict`，不设 `Max-Age`（设置 origin 始终是回环 HTTP，不追加 `Secure`，即使主实例启用 TLS）。错误/过期 token 返回 404 会话结束页，不消费或删除其他有效链接；过期链接文件在验证时被移除。重新打开链接不影响已签发会话。

设置页只在设置 origin 暴露 `/settings`、`/settings/lock` 与设置资产；主 origin 没有设置路由（404），设置 origin 也不提供 root 文件。页面读取磁盘 `settings.toml` 构造表单，显示运行单元名与配置目录，挂载设置岛；Cookie 会话绑定链接哈希与过期时间。`POST /settings/lock?__mirador=settings` 在会话距上次活动 ≥150ms 时安排 300ms 后移除会话；`?ping=1` 在有效会话下返回 200 `ok`，无会话返回 404。

再次执行 `settings-link <名字>` 会停掉旧设置进程并按同一流程生成新链接：旧链接文件被新哈希覆盖、旧 token 失效、旧 origin 停止监听（连接可能被重置/拒绝），旧会话因哈希不匹配失效；新链接与新会话可用。链接、运行记录 `settings_origin`、设置进程与会话均按运行单元隔离：单元 A 的链接只写在 A 的配置目录，`settings-link` 只更新 A 的运行记录；给 B 生成链接不影响 A；一个单元的 token 在另一个单元的设置 origin 上不通过验证。

设置进程在以下情况退出并清理：主运行单元的实例锁连续 3 个 150ms tick 未被持有（约 450ms，主进程退出/崩溃）、`run/<code>.settings.stop` 出现、启动时捕获的链接 TTL 到期、重启通知或进程信号。退出时删除 ready/stop 文件与 ready 原子临时文件（`run/<code>.settings.toml.tmp`），若 `settings-link.toml` 仍是本进程生成的哈希则撤销（`revoke_if_hash`），并清空运行记录的 `settings_origin`/`settings_port`（记录仍存在时）。链接生成后的启动失败/提前退出（如 ready 路径不可写）走同一清理。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 不存在/未运行单元 | `settings-link nosuch`；已配置但未运行；非法名字 | 退出 1，报「找不到运行单元 …；可用 mirador instances 查看」 | 集成 |
| 链接生成与打印 | 运行中的运行单元 | stdout 两行；URL 含 `access=<64 hex>`；链接文件 0600、仅哈希与过期时间；`expires_unix` 约 now+600；运行记录写回 `settings_origin`/`settings_port` | 单元 + 集成 |
| 重复打开 | 同一链接打开两次 | 两次均 303 并签发新会话；旧会话与新会话都可用 | 集成 + 单元（链接可重复通过校验） |
| 会话与 Cookie | 打开链接后访问干净 URL | 303 → clean URL；Cookie `HttpOnly; SameSite=Strict; Path=/settings`；页面 200 显示单元名；无会话返回 404 会话结束页并提示 `settings-link <name>` | 集成 + 浏览器（会话/Cookie 机制另由设置页单元覆盖） |
| 生成新链接替换 | 连续两次 `settings-link` | 旧进程停止、新 origin 不同；旧链接/旧 origin/旧会话失效；新链接可用；链接文件更新为新哈希 | 单元 + 集成 |
| 会话结束（lock） | 加载后 ≥150ms 调 `/settings/lock`，等待 300ms | 204；旧 Cookie 访问干净 URL 得 404 会话结束页；链接仍存在且可重新打开获得新会话 | 集成（lock 的 150ms/300ms 实现由设置页单元覆盖） |
| 过期链接 | 链接文件 `expires_unix` 已在过去 | 打开链接得 404 并提示 `settings-link <name>`；过期记录被移除；旧会话访问也 404 | 单元 + 集成 |
| TLS 主实例的设置 origin | 运行单元启用 TLS | 链接仍为 `http://127.0.0.1:<port>`；Cookie 不含 `Secure`；页面经 HTTP 打开并显示主 origin HTTPS 状态 | 集成 |
| 配置隔离 | 两个运行单元分别生成链接 | 链接文件、origin、会话互不共用；交叉 token 404；未生成链接的单元 `instances` 仍显示未启动 | 集成 |
| 启动失败 | 旧设置进程 3 秒未退出；设置进程经 ready 写 `ERROR:`；设置进程在写 ready 前/写 ready 失败时退出（ready 路径被目录占用） | 退出 1 并分别报「旧设置页进程未能及时退出」「无法启动设置页：…」「设置页进程已退出（…）」；ready ERROR 不写链接、不留下 `settings_origin`；生成链接后提前退出还清理链接、`settings_origin`/`settings_port`、ready/stop 与 `.settings.toml.tmp`，`instances` 不显示 `settings_started` | 集成 |

## 验证映射

- 夹具：[`tests/fixtures/runtime/ops/RUN-07/README.md`](../../../../tests/fixtures/runtime/ops/RUN-07/README.md)。
- 单元测试：`tests/unit_runtime.rs::ops::run_07_settings_link`（`tests/unit/runtime/ops/run_07_settings_link.rs`），覆盖 TTL/哈希/权限、重复打开、替换与过期清理、`revoke_if_hash` 保护新链接、`link_url`/`link_path` 与 `origin_reachable`。
- 集成测试：`tests/integration/runtime/ops.mjs` 的 `RUN-07`，经真实二进制、真实设置进程、真实 HTTP/TLS 与 Chrome 页面验证链接、会话、替换、隔离、过期边界，以及旧进程超时、ready `ERROR:` 与提前退出失败路径（提前退出后无链接、无 `.settings.toml.tmp`、运行记录 origin 清空、`instances` 为未启动；等待 ready 的 5 秒超时分支未自动化）。
- 实现入口：[`src/settings_link.rs`](../../../../src/settings_link.rs)（`generate_in_dir`、`load_active`、`validate_active`、`revoke_if_hash`、`revoke`、`LINK_TTL`、`link_url`、`origin_reachable`）、[`src/main.rs`](../../../../src/main.rs)（`settings_link_command(SettingsLinkScope::RunUnit)`、`settings_link_cli`、`stop_existing_settings_process`）、[`src/server/settings_ui/process.rs`](../../../../src/server/settings_ui/process.rs)（`run_settings_process`、`settings_shutdown`/`settings_shutdown_loop`、`write_ready_file`）、[`src/server/settings_ui/session.rs`](../../../../src/server/settings_ui/session.rs)（会话签发/`PageSession`）与 [`shell.rs`](../../../../src/server/settings_ui/shell.rs)、[`src/server/settings_ui/editor.rs`](../../../../src/server/settings_ui/editor.rs)（链接交换与会话页面）。

## 已知边界

- 设置进程的关闭定时器使用**启动时**捕获的 `expires_unix`；若外部直接改写 `settings-link.toml` 把 `expires_unix` 改成过去时间，链接验证会立即拒绝并移除链接文件，但已运行的设置进程不会因此提前退出，仍会保留到原 TTL、主进程退出或 stop 文件出现（其 `settings_origin` 也保留）。正常 TTL 流程下两者一致。
- 打开链接后每次交换都会保留同一链接哈希下的旧会话（直到其自然过期/锁/重启）；链接被替换或撤销后旧会话因哈希不匹配而 404。
- `settings-link` 只面向在线运行单元；它不读取 `settings.toml` 的端口，不修改运行中的主服务，也不写 `settings.toml`。替换旧设置进程时若 3 秒内未退出会报错并保留旧进程；旧 origin 在切换瞬间可能出现连接重置（ECONNRESET/ECONNREFUSED）。
- 等待 ready 的 5 秒超时分支未纳入自动化（需要挂起的设置子进程）；父进程超时后强制结束子进程（SIGKILL）时子进程无法执行清理，该分支通常发生在链接生成前的启动准备阶段。旧进程 3 秒超时、ready 文件 `ERROR:` 与设置进程提前退出（含生成链接后的回滚清理）已由 RUN-07 集成覆盖。
- 设置进程在主实例锁连续 3 tick 失效后自退出并撤销链接、清理设置进程锁的行为由 RUN-09 集成（不写 stop 文件与 SIGKILL 场景）覆盖；RUN-07 集成的主进程退出清理走 stop 文件路径。
- `settings-link.lock` 文件由原子写锁产生并保留；链接文件本身在设置进程退出/过期/替换时按哈希条件撤销。TTL 标签使用本地时区格式 `YYYY-MM-DD HH:MM:SS`。
- `settings-link` 成功后运行记录的 `settings_origin` 可能在设置进程异常退出后短暂保留旧值，直到退出清理或下一次 `instances`/重启；`load_active` 对损坏/不可解析链接文件返回未激活但不主动删除损坏文件。
