---
id: RUN-06
fixture: tests/fixtures/runtime/cli/RUN-06
unit: tests/unit_runtime.rs::cli::run_06_listen_ports
integration: tests/integration/runtime/cli.mjs
---

# RUN-06 监听绑定、端口规则与启动校验顺序

## 行为

主监听绑定 `--host:--port`（默认 `127.0.0.1:8000`），是唯一监听。运行单元端口必须为 1–65535：`--port 0` 由 clap 拒绝（退出 2，报「监听端口必须是 1–65535 的整数」）；已存 `settings.toml` 的 `port = 0` 在应用已存标量后以同一文案退出 1（不改写原配置、不产生运行记录；显式 `--port` 可覆盖）；不再有系统自动分配端口。端口被占用时直接报错「端口 <x> 已被占用，请用 --port 换一个端口」，不自动顺延；其他绑定错误报「无法绑定 <addr>: <原因>」。`--host 0.0.0.0` 时 `settings.toml`/`effective.host` 保留 `0.0.0.0`，而 banner、`main_origin`（`instances` 主地址、重复运行提示）改用解析出的本机非回环 IPv4；没有可用非回环 IPv4 时在写配置与绑定之前失败并报「绑定 0.0.0.0 需要本机有可用的非回环 IPv4 地址；当前未找到」。HTML 第二 origin 已移除：不绑定第二个监听器，不检查主端口 + 1 或其他相邻端口是否被占用，`--html-port` 作为未知参数在解析阶段被拒绝；主端口 + 1 被其他进程占用时启动照常成功。设置页进程自身仍绑定 `--host:0` 系统临时端口，不属于运行单元端口规则。

HTML/XHTML 不再有「未信任/安全模式」分支：顶层导航与所有请求都在主 origin 直接返回原字节（200 原文），不返回 302、不重定向到其他端口，也没有源码页回退。TLS 启用时主 origin 使用 `https`；banner 的 `listen` 与运行记录 `main_origin` 同步使用 `https`；设置进程默认只监听本机回环，设置链接默认是 `http://127.0.0.1:<设置端口>`，可用 `settings-link --host` 改为局域网可达地址，且会话 Cookie 不带 `Secure`（RUN-07/SET-10）。

banner 打印版本、根行、`listen`、`unit`、`config`、`max preview`；不再包含 `html`、`safe`、`trust`、`security` 与 `search` 行。根行：单根保持 `  root:        <路径>`；多根输出 `  roots:       <N> 个`，随后按根集合顺序每行 `  <根名>: <路径>`（两空格缩进）。

`--host 0.0.0.0`（或 `::`）启动时向 stderr 打印 `warning: listening on all interfaces exposes the configured roots to the network; use --host 127.0.0.1 for local-only access`（单根与多根共用；不再在警告中回显绑定地址）。`0.0.0.0` 的 banner 与运行记录使用解析出的本机 IPv4；`::` 保持 `[::]` 原绑定地址；通过回环地址仍可访问。

启动顺序与副作用：读取并严格校验已存配置（旧 `root`/损坏 TOML/`[roots]` 结构错误在此失败）→ 应用已存标量并立即校验（已存 `port = 0` 以端口范围错误失败）→ 校验端口范围（`--port 0` 或已存 `0` 再兜底拒绝）→ 解析/校验根集合（名称、重名、保留名、24 字符、目录、可读性；显式 `--root` 或已存 `[roots]`）→ 预览/导出大小 → 资源限制 → TLS 成对与证书加载 → 解析 `0.0.0.0` 的输出 IPv4 → 写 `settings.toml` → 清理陈旧运行时 → 获取运行码与实例锁 → 绑定主监听 → 构造运行状态并写运行记录 → banner → 服务。因此：配置加载、端口范围、无效根、大小、限制、TLS、无可用 IPv4 失败在写配置之前（仅留下 `run.lock`，不产生 `trust.toml`，不改写原配置）；主端口冲突发生在写配置之后、写运行记录之前，失败后 `settings.toml` 已带本次端口/选项、无运行记录，主监听在失败时释放；清理陈旧运行时发生在码生成之前。根校验错误：无法 canonicalize 报「无法解析根目录: <raw>」、非目录报「根目录不是目录: <canonical>」、不可读报「根目录无法读取（权限不足）: <canonical>」、根名/重名/保留名/24 字符按 RUN-11 文案。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 端口范围/默认/自定义 | 不传端口（单测默认 8000）、`--port` 1/65535/自定义空闲端口、`--port 0`/65536/非数字 | 1–65535 正常解析并记录请求端口；`0`/越界/非数字 clap 退出 2 且报「监听端口必须是 1–65535 的整数」；不写配置、不产生运行记录；集成使用固定空闲端口 | 单元 + 集成（本场景固定端口 + `--port 0` 拒绝；解析边界见 RUN-01） |
| 已存 `port = 0` | 旧 `settings.toml` 含 `port = 0` 且未显式 `--port` | 退出 1 报「监听端口必须是 1–65535 的整数」；原配置字节不变、不产生运行记录；显式 `--port` 可覆盖启动 | 集成（RUN-11；显式覆盖见 SET-01 的 TLS 用例） |
| 主端口被占用 | 占用请求端口后启动 | 退出 1 报「端口 x 已被占用，请用 --port 换一个端口」；settings 不写入/不被改写、不产生 `trust.toml`、无运行记录；换端口可启动（默认或本次显式参数） | 集成 |
| HTML 主 origin 直接交付 | 默认启动后请求 `page.html`（导航头） | 主 origin 返回 200 原文 `RUN-06 HTML`；不返回 302、无第二 origin 跳转 | 集成 |
| 主端口 +1 被占用 | 占住主端口 +1 后启动 | 正常启动；记录无 `html_port`；主 origin 直接交付 HTML；停止后主监听释放 | 集成 |
| 已移除选项 | `--trust`/`--untrusted`/`--safe`/`--html-port`/`--security-level` | clap 退出 2，未知参数；不创建配置目录 | 单元 + 集成（RUN-01） |
| TLS scheme | 自签证书 | 主 origin 记录与 banner 使用 `https`；banner 无 html 行；HTTPS 下 HTML 直接返回原文 | 集成 |
| banner 单根/多根 | 单根与多根启动 | 单根 `root: 路径` 不变；多根 `roots: N 个` + 每行 `  根名: 路径`（声明顺序） | 集成（单根 RUN-06；多根 RUN-11） |
| 0.0.0.0 地址与警告 | `--host 0.0.0.0`（`--host ::` 走同一分支） | 警告文案为 `listening on all interfaces …`；`0.0.0.0` 的 banner/记录使用本机非回环 IPv4、不出现 `0.0.0.0`；`instances` 主地址与重复运行提示同用 IPv4；`::` 保持 `[::]`；回环与 IPv4 均可访问 | 单元（解析器/错误文案）+ 集成（`0.0.0.0` 单根 RUN-06；多根 `0.0.0.0` 与 `::` RUN-11） |
| 无可用 IPv4 | 仅有回环或没有 IPv4 时 `--host 0.0.0.0` | 退出 1 报「绑定 0.0.0.0 需要本机有可用的非回环 IPv4 地址；当前未找到」；不写 settings、不绑定、不产生运行记录 | 单元（选择器/错误文案；真实无 IPv4 主机路径见行为边界） |
| 校验顺序/副作用 | 旧格式/损坏配置、无效 root（缺失/非目录/不可读/非法根名）、大小、限制、TLS vs 端口冲突 | 均不写/不改写 settings、不产生 `trust.toml`、无运行记录；原配置保持不变 | 单元 + 集成 |

## 验证映射

- 夹具：[`tests/fixtures/runtime/cli/RUN-06/README.md`](../../../../tests/fixtures/runtime/cli/RUN-06/README.md)。
- 单元测试：`tests/unit_runtime.rs::cli::run_06_listen_ports`（`tests/unit/runtime/cli/run_06_listen_ports.rs`），覆盖端口 1–65535 解析边界与 `0` 拒绝文案、已移除选项拒绝、有效端口在设置中的保留/生效/显式覆盖、`explicit_flags`、TLS 成对/加载错误与根路径校验错误、本机 IPv4 选择（实体网卡/默认路由/回退/无回环）、`0.0.0.0` 重写与无 IPv4 错误文案；根名/重名/保留名/24 字符等根集合校验由 RUN-11 单元覆盖。
- 集成测试：`tests/integration/runtime/cli.mjs` 的 `RUN-06`，经真实监听、真实占用端口、真实自签 TLS 与真实 HTTP/HTTPS 请求验证固定端口绑定/记录/banner、`--port 0` 拒绝（退出 2、文案、无 settings/运行记录）、端口规则、HTML 主 origin 直接交付、无第二 origin、单根 banner、`0.0.0.0` 解析 IPv4 的 banner/记录/`instances`/实际访问、新警告和启动顺序副作用；已存 `port = 0` 启动失败见 RUN-11，多根 banner、多根 `0.0.0.0` 与 `::` 见 RUN-11，已移除选项的 clap 拒绝见 RUN-01。
- 实现入口：[`src/composition/boot.rs`](../../../../src/composition/boot.rs)（`bind_main_listener`、启动顺序、`print_banner`）、[`src/core/net_addr.rs`](../../../../src/core/net_addr.rs)（`resolve_output_host`、`select_ipv4`、`server_ipv4`、接口枚举）、[`src/http/addr.rs`](../../../../src/http/addr.rs)（`format_addr`）、[`src/core/roots.rs`](../../../../src/core/roots.rs)（根集合与路径校验错误）、[`src/http/content.rs`](../../../../src/http/content.rs)（HTML/XHTML 主 origin 原样交付）、[`src/composition/entry.rs`](../../../../src/composition/entry.rs)（严格配置加载、根集合解析、IPv4 解析与配置写回顺序）。

## 行为边界

- 主端口 65535 不再有特殊的第二端口饱和分支：只要该端口可用就正常绑定；只有端口真正被占用才报「已被占用」。
- 主端口绑定在 `settings.toml` 写回之前完成；绑定失败时主监听尚未开始服务，失败返回即释放，`settings.toml` 不写入也不被改写，不产生 `trust.toml`。banner 仅在绑定成功后打印，因此失败时看不到 banner 与警告。
- `--port 0` 不再自动分配端口：`run --port 0` 在 clap 层退出 2；旧配置 `port = 0` 未显式传 `--port` 时退出 1 并报「监听端口必须是 1–65535 的整数」（原文件保持不变），显式 `--port` 可覆盖；因端口校验早于根/大小/限制/TLS 校验，旧配置 `port = 0` 会先报端口错误，手动改成 1–65535 的固定端口后其余校验才会执行。设置页进程本身仍使用系统临时端口（`--host:0`），不受此限制。
- `--host 0.0.0.0` 的 `main_origin`/banner 使用解析出的本机非回环 IPv4（`http://<IPv4>:<port>`）；`::` 地址仍格式化为 `[::]:<port>`。多网卡时优先默认路由所在的非点对点实体网卡，否则按接口序号/名称稳定排序；VPN、点对点或链路本地地址只作回退；可用 `--host <具体 IPv4>` 指定网卡。旧版本启动且运行记录仍为 `0.0.0.0` 的运行单元，重启后才显示 IPv4（`instances` 不改写旧记录）。主机名解析失败或非占用类绑定错误使用「无法绑定 …」错误。
- 真实二进制在“完全无 IPv4 主机”上的失败路径未在本地 macOS/CI 自动化（需隔离网络命名空间）；选择规则、无 IPv4 返回与共享错误文案由单元测试覆盖，启动调用使用同一 `resolve_output_host` 并早于配置写入/绑定。
- 无效 root、旧格式/损坏配置、端口冲突时 `run.lock` 已创建（RUN-02/RUN-03）；端口冲突后配置未写回，重跑不带参数从默认配置开始。多根 banner 每行 `  根名: 路径` 不做列对齐（名称长度不补齐），单根 `root:` 行保持原对齐。
