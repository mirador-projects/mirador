---
id: RUN-07
fixture: tests/fixtures/runtime/ops/RUN-07
unit: tests/unit_runtime.rs::ops::run_07_settings_link
integration: tests/integration/runtime/ops.mjs
---

# RUN-07 settings-link 运行单元链接

## 行为

`mirador settings-link <名字>` 不再要求运行单元在线：在线实例存在时打开按运行单元绑定的设置页；没有在线实例但 `instances/<名字>/settings.toml` 存在时，以该配置打开同一个设置页（停止态）。单元不存在（无在线实例且无 `settings.toml`）时退出 1，报「找不到运行单元 <名字>；可先运行 mirador run <名字> 创建」；非法名字退出 1 并报现有名称校验文案。命令的 `--host <HOST>`（默认 `127.0.0.1`）不自动继承运行单元的 host：`127.0.0.1` 保持仅本机；`0.0.0.0` 绑定所有 IPv4 网卡并解析出本机非回环 IPv4 写入链接；也可填具体本机 IPv4/IPv6/主机名（按原值输出并绑定）。`--host 0.0.0.0` 没有可用非回环 IPv4 时，在停止旧设置进程、生成链接之前失败，报「无法生成设置页链接：绑定 0.0.0.0 需要本机有可用的非回环 IPv4 地址；当前未找到」；监听地址非回环时成功后向 stderr 打印 `warning: settings page is reachable from the network over plain HTTP; anyone with the link can change settings; use --host 127.0.0.1 for local-only access`。随后停止该运行单元已有的设置进程（稳定单元 key 对应的 `run/<settings-key>.settings.stop` 与 `run/locks/settings-<settings-key>.lock`；若在线记录仍是旧版按运行码绑定，也一并停旧 code 的进程；**没有固定等待上限**，一直等到旧进程释放锁，Ctrl+C 可中断），删除旧 ready 文件并启动隐藏子命令 `__settings-serve <名字> --host <HOST> --ready-file <...>`，继承 `MIRADOR_CONFIG_DIR`，读取 ready 文件直到就绪、设置进程提前退出或写入 `ERROR:`（**没有固定等待上限**，Ctrl+C 可中断）。**链接生成后的失败清理**：生成 `settings-link.toml` 后若 ready 写入失败或子进程提前退出，子进程回滚本次链接（按哈希条件撤销）、清空在线运行记录的 `settings_origin`/`settings_port`（若启动时在线）、删除 ready/stop 文件与 ready 原子临时文件；`write_ready_error` 写 `ERROR:` 失败时同样不留下 `.settings.toml.tmp`。

设置进程按运行单元名绑定（`instance::settings_unit_key`），持有进程锁 `run/locks/settings-<settings-key>.lock`，**不再从运行记录还原生效配置，也不再要求在线记录**：启动时从 `instances/<名字>/settings.toml` 严格读取配置（损坏 TOML、旧顶层 `root`、`[roots]` 结构错误经 ready `ERROR:` 报「无法启动设置页：<原错误>」），在 `--host:0` 上取系统临时端口；设置 origin 使用 `http://<输出主机>:<临时端口>`（默认回环，`0.0.0.0` 用本机 IPv4，具体 IPv4/主机名按原值，IPv6 加方括号），始终 HTTP、不随主实例 TLS 变化。每次页面打开/刷新/重新渲染都重新读取 `settings.toml` 并检测在线状态（`find_live_run_unit`）；表单/根目录以文件为唯一来源，缺字段用内置默认值；运行状态卡显示绿点 `运行中` 或红点 `未运行`，运行中显示实际服务中的根目录（live 记录），停止后显示文件中的根目录（带复制按钮），不再显示监听端口；TLS 分组不再显示「当前监听」状态行；运行中显示「保存并重启」，未运行只显示「保存」；运行中页面在隐藏字段 `restart_code` 中携带渲染时的在线 code。随后向 `instances/<名字>/settings-link.toml` 写入新的随机链接：token 为 64 位十六进制随机串（32 字节），文件只保存 SHA-256 哈希与 `expires_unix`（当前时间 + 600 秒），Unix 权限 0600。启动时把该设置 origin/端口写入 `run/<settings-key>.settings.origin`（私有原子替换）；若单元在线同时写运行记录的 `settings_origin`/`settings_port`（`instances` 设置页地址）；停止态启动无运行记录，但 `instances` 在随后主实例出现且设置锁仍持有时从 origin 文件动态得到 `settings_origin`/`settings_port`。退出/提前失败时删除 origin 文件并清空匹配的在线记录。ready 文件写入 JSON 载荷（`link`/`origin`/`expires_unix`/`expires_label`），由启动器渲染为人类两行输出或 `--json` 一行；ready 文件用私有临时文件原子替换（0600），启动失败的 `ERROR:` 文本也走同一路径，因此轮询的 `settings-link` 不会读到空文件或半截内容。

命令默认 stdout 输出固定两行：`设置页链接：<origin>/settings?__mirador=settings&access=<token>` 与 `有效期至：<本地时间>（10 分钟内有效，可重复打开；保存并重启后失效）`；加 `--json` 时输出单个 JSON 对象 `{link,origin,expires_unix,expires_label}`（测试/harness 只解析该 JSON，不解析中文 TTY 文案）。链接在 10 分钟内可重复打开：每次 `GET /settings?__mirador=settings&access=<token>` 校验链接文件中的哈希与过期时间，成功则创建新会话、返回 303 到干净的 `/settings?__mirador=settings`（带 `Referrer-Policy: no-referrer` 与 `Set-Cookie`），Cookie 名为 `mirador_settings_session_<short_hash>`、`Path=/settings; HttpOnly; SameSite=Strict`，不设 `Max-Age`（设置页始终是 HTTP，不追加 `Secure`，即使主实例启用 TLS 或监听局域网地址）。错误/过期 token 返回 404 会话结束页，不消费或删除其他有效链接；过期链接文件在验证时被移除。重新打开链接不影响已签发会话。

设置页只在设置 origin 暴露 `/settings`、`/settings/lock` 与设置资产；主 origin 没有设置路由（404），设置 origin 也不提供 root 文件。页面每次渲染都读取磁盘 `settings.toml` 构造表单并检测在线状态，显示运行单元名与配置目录，挂载设置岛；Cookie 会话绑定链接哈希与过期时间，Cookie 名由稳定单元 key 派生。`POST /settings/lock?__mirador=settings` 对每个带有效 Cookie 的显式 lock 安排约 300ms 后移除会话；若该会话刚被新的页面 GET（距 `last_seen` <150ms 且已服务过页面）刷新，则视为旧页面的 pagehide 竞态而忽略；GET 在 300ms 延迟窗口内到达会刷新 `last_seen` 并取消待移除状态。`?ping=1` 在有效会话下返回 200 `ok`，无会话返回 404。

再次执行 `settings-link <名字>` 会停掉旧设置进程并按同一流程生成新链接：旧链接文件被新哈希覆盖、旧 token 失效、旧 origin 停止监听（连接可能被重置/拒绝），旧会话因哈希不匹配失效；新链接与新会话可用。链接、运行记录 `settings_origin`、设置进程与会话均按运行单元隔离：单元 A 的链接只写在 A 的配置目录，`settings-link` 只更新 A 的运行记录；给 B 生成链接不影响 A；一个单元的 token 在另一个单元的设置 origin 上不通过验证。

设置进程**不监听主实例锁**，在以下情况退出并清理：`run/<settings-key>.settings.stop` 出现（下次 `settings-link` 或显式停止）、启动时捕获的链接 TTL 到期、保存并重启的重启通知或进程信号。因此运行单元停止或重启后设置页仍可访问，刷新显示 `未运行` 或 `运行中`；只有停止文件、链接过期或保存并重启才会结束设置页。退出时删除 ready/stop 文件与 ready 原子临时文件（`run/<settings-key>.settings.toml.tmp`），若 `settings-link.toml` 仍是本进程生成的哈希则撤销（`revoke_if_hash`），并按启动时记录的在线 code 清空运行记录的 `settings_origin`/`settings_port`（记录仍存在且仍匹配时）。链接生成后的启动失败/提前退出（如 ready 路径不可写）走同一清理。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 不存在单元/非法名字 | `settings-link nosuch`；`settings-link "bad name"` | 退出 1；不存在报「找不到运行单元 nosuch；可先运行 mirador run nosuch 创建」；非法名字报现有名称校验文案 | 集成 |
| 停止态单元 | 已有 `settings.toml`、无在线实例；打开、保存两次、手动启动后刷新、未刷新旧页面保存并重启 | 链接 303 → 页面 `未运行`（红点）+ 文件根目录 + 复制按钮、只有 `保存`、无「当前监听」；保存可重复；手动启动后刷新变 `运行中`（绿点）+ `保存并重启`，`instances` 无需新链接即显示 `settings_started=true` 与对应 `settings_origin`/`settings_port`；旧页面提交只保存、不重启新实例、按重启流程结束 | 集成（RUN-07） |
| 链接生成与打印 | 运行中的运行单元 | 默认 stdout 两行；`--json` 输出 `{link,origin,expires_unix,expires_label}`；URL 含 `access=<64 hex>`；链接文件 0600、仅哈希与过期时间；`expires_unix` 约 now+600；运行记录写回 `settings_origin`/`settings_port` 并发布 origin 文件 | 单元 + 集成 |
| 重复打开 | 同一链接打开两次 | 两次均 303 并签发新会话；旧会话与新会话都可用 | 集成 + 单元（链接可重复通过校验） |
| 会话与 Cookie | 打开链接后访问干净 URL | 303 → clean URL；Cookie `HttpOnly; SameSite=Strict; Path=/settings`；页面 200 显示单元名；无会话返回 404 会话结束页并提示 `settings-link <name>` | 集成 + 浏览器（会话/Cookie 机制另由设置页单元覆盖） |
| 生成新链接替换 | 连续两次 `settings-link` | 旧进程停止、新 origin 不同；旧链接/旧 origin/旧会话失效；新链接可用；链接文件更新为新哈希 | 单元 + 集成 |
| 会话结束（lock） | 页面 GET 后立即或空闲后调 `/settings/lock`，等待 300ms；或 lock 后 300ms 内再 GET | 204；无条件 lock（未加载页面）与空闲 lock 均在延迟后移除会话，旧 Cookie 得 404 结束页；GET 后的 <150ms lock 视为旧页竞态并忽略，300ms 内 GET 取消待移除；链接仍存在且可重开获得新会话 | 集成 + 单元 |
| 过期链接 | 链接文件 `expires_unix` 已在过去 | 打开链接得 404 并提示 `settings-link <name>`；过期记录被移除；旧会话访问也 404 | 单元 + 集成 |
| TLS 主实例的设置 origin | 运行单元启用 TLS | 链接仍为 `http://127.0.0.1:<port>`；Cookie 不含 `Secure`；页面经 HTTP 打开并保留已保存的 TLS 字段；不显示「当前监听」状态行 | 集成 |
| 默认/自定义监听地址 | 不传 `--host`；`--host 0.0.0.0`；`--host <本机 IPv4>`；未分配 IP | 默认回环 `127.0.0.1` 且无网络警告；`0.0.0.0` 输出本机非回环 IPv4、可实际打开、无 `0.0.0.0` 链接、有设置页网络警告；指定 IPv4 按原值绑定/输出；未分配地址绑定失败退出 1 | 集成（RUN-07）+ 单元（地址判定/链路解析） |
| 无可用 IPv4 | 仅回环或没有 IPv4 时 `settings-link --host 0.0.0.0`（运行单元与 `--global`） | 在停止旧设置进程与生成链接前退出 1，报「无法生成设置页链接：绑定 0.0.0.0 需要本机有可用的非回环 IPv4 地址；当前未找到」；旧设置进程不受影响、不产生新链接/设置 origin | 单元（选择器/错误文案；真实无 IPv4 主机路径见行为边界） |
| 配置隔离 | 两个运行单元分别生成链接 | 链接文件、origin、会话互不共用；交叉 token 404；未生成链接的单元 `instances` 仍显示未启动 | 集成 |
| 旧进程等待 | 旧设置进程持锁未退出，随后释放锁 | 等待期间 `settings-link` 不退出、不生成链接；释放后继续启动并成功生成链接；无超时报错 | 集成 |
| 启动失败 | 停止态配置损坏/旧 `root` 经 ready 写 `ERROR:`；设置进程在写 ready 前/写 ready 失败时退出（ready 路径被目录占用） | 退出 1 并分别报「无法启动设置页：<原错误>」「设置页进程已退出（…）」；ready ERROR 不写链接、不改配置；生成链接后提前退出还清理链接、运行记录 `settings_origin`/`settings_port`、ready/stop 与 `.settings.toml.tmp`，`instances` 不显示 `settings_started` | 集成 |

## 验证映射

- 夹具：[`tests/fixtures/runtime/ops/RUN-07/README.md`](../../../../tests/fixtures/runtime/ops/RUN-07/README.md)。
- 单元测试：`tests/unit_runtime.rs::ops::run_07_settings_link`（`tests/unit/runtime/ops/run_07_settings_link.rs`），覆盖 TTL/哈希/权限、重复打开、替换与过期清理、`revoke_if_hash` 保护新链接、`link_url`/`link_path` 与 `origin_reachable`。
- 集成测试：`tests/integration/runtime/ops.mjs` 的 `RUN-07`，经真实二进制、真实设置进程、真实 HTTP/TLS 与 Chrome 页面验证 `--json` 链接输出、会话、替换、隔离、过期边界，`--host 0.0.0.0` 的 IPv4 链接/`instances`/警告/实际访问、指定本机 IPv4 与未分配地址失败，停止态打开/重复保存/手动启动后刷新为运行态且 `instances` 动态显示 settings origin/旧页面保存并重启不误重启新实例，以及旧进程持锁时等待、释放锁后成功、停止态无效配置 ready `ERROR:` 与提前退出失败路径。
- 实现入口：[`src/runtime/settings_link.rs`](../../../../src/runtime/settings_link.rs)（`generate_in_dir`、`load_active`、`validate_active`、`revoke_if_hash`、`revoke`、`LINK_TTL`、`link_url`、`origin_reachable`）、[`src/composition/entry.rs`](../../../../src/composition/entry.rs)（`settings_link_command(SettingsLinkScope::RunUnit)`、`settings_link_cli`、`stop_existing_settings_process`、`--host` 预检与网络警告）、[`src/http/settings_ui/process.rs`](../../../../src/http/settings_ui/process.rs)（`unit_settings_runtime`、`bind_settings`、`run_settings_process`、`settings_shutdown`/`settings_shutdown_loop`、`write_ready_file`）、[`src/core/net_addr.rs`](../../../../src/core/net_addr.rs)（`resolve_output_host`、`is_loopback_host`、`select_ipv4`）、[`src/http/settings_ui/session.rs`](../../../../src/http/settings_ui/session.rs)（会话签发/`PageSession`）与 [`shell.rs`](../../../../src/http/settings_ui/shell.rs)、[`src/http/settings_ui/editor.rs`](../../../../src/http/settings_ui/editor.rs)（文件来源、动态状态、链接交换与会话页面）。

## 行为边界

- 设置进程的关闭定时器使用**启动时**捕获的 `expires_unix`；若外部直接改写 `settings-link.toml` 把 `expires_unix` 改成过去时间，链接验证会立即拒绝并移除链接文件，但已运行的设置进程不会因此提前退出，仍会保留到原 TTL、主进程退出或 stop 文件出现（其 `settings_origin` 也保留）。正常 TTL 流程下两者一致。
- `--host 0.0.0.0` 输出的 IPv4 只在生成链接/启动时解析一次；多网卡时优先默认路由所在的非点对点实体网卡，否则按接口序号/名称稳定排序，VPN/点对点或链路本地只作回退；需要固定网卡时传 `--host <具体 IPv4>`。链接生成后本机 IPv4 变化不会改写已输出的链接（10 分钟 TTL 内可能失效）。旧版本设置进程/链接不兼容新规则，重新生成即可。
- 真实二进制在“完全无 IPv4 主机”上的失败路径未在本地 macOS/CI 自动化（需隔离网络命名空间）；选择规则、无 IPv4 返回与共享错误文案由单元测试覆盖，`settings-link` 预检在停止旧进程之前、设置进程内部再次解析后生成链接。
- 打开链接后每次交换都会保留同一链接哈希下的旧会话（直到其自然过期/锁/重启）；链接被替换或撤销后旧会话因哈希不匹配而 404。
- `settings-link` 面向运行中或已停止（已有 `settings.toml`）的运行单元；它不修改运行中的主服务，也不在打开页面时写 `settings.toml`。替换旧设置进程时一直等到旧进程退出（Ctrl+C 可中断），不再有固定超时；旧 origin 在切换瞬间可能出现连接重置（ECONNRESET/ECONNREFUSED）。
- 等待 ready 与等待旧进程退出现在都没有固定超时：子进程挂起或旧进程永不退出时会一直等待，需 Ctrl+C 中断；因此“永不退出”分支不做自动化（旧进程等待用例改为释放锁后成功）。旧进程释放锁后继续启动、ready 文件 `ERROR:` 与设置进程提前退出（含生成链接后的回滚清理）已由 RUN-07 集成覆盖。
- 运行单元设置进程不监听主实例锁：主进程退出/崩溃后设置页继续可用并显示 `未运行`，链接、停止文件与清理语义由 RUN-09 集成覆盖。
- 停止态打开设置页、之后才手动启动单元时，`instances` 在设置进程锁仍持有时从 `run/<settings-key>.settings.origin` 动态读出 `settings_started=true` 与同一 origin/端口并写回运行记录；设置进程退出/崩溃后下一次 `instances` 会清空陈旧 origin 并删除 origin 文件，无需重新生成链接。
- 停止态设置页要求 `settings.toml` 能通过严格读取（损坏 TOML、旧顶层 `root`、`[roots]` 结构错误无法打开并报「无法启动设置页：…」）；字段值/根名/路径语义不合法的配置可以打开并在保存时校验修正。
- 运行中页面未刷新时单元停止/换新实例后提交「保存并重启」：按 `restart_code` 精确匹配，不写重启请求、不重启新实例，配置照常保存并按保存并重启流程撤销链接、结束设置页；新实例的 `restart.toml` 永远不会被旧 code 请求命中（RUN-09 覆盖）。
- `settings-link.lock` 文件由原子写锁产生并保留；链接文件本身在设置进程退出/过期/替换时按哈希条件撤销。TTL 标签使用本地时区格式 `YYYY-MM-DD HH:MM:SS`。
- 设置进程被异常杀死（无法执行退出清理）时运行记录可能暂留 `settings_origin`；下一次 `instances`/`list_live_instances` 会按设置进程锁对账：无锁则清空记录中的 origin/port 并写回、删除陈旧 origin 文件。`load_active`/`validate_active` 遇到损坏/过期链接会删除该链接文件。
- 产品不提供停止子命令（非目标）：停止通过退出信号、停止文件（`run/<settings-key>.settings.stop`）与锁协议完成，不新增 `stop` 命令。
