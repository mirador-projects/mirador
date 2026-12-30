---
id: RUN-06
fixture: tests/fixtures/runtime/cli/RUN-06
unit: tests/unit_runtime.rs::cli::run_06_listen_ports
integration: tests/integration/runtime/cli.mjs
---

# RUN-06 监听绑定、端口规则与启动校验顺序

## 行为

主监听绑定 `--host:--port`（默认 `127.0.0.1:8000`），是唯一监听。`--port 0` 由系统分配实际端口，实际端口写入运行记录 `main_port`、`main_origin` 与 banner；`settings.toml` 仍保存用户传入的 `port`（`0`）。端口被占用时直接报错「端口 <x> 已被占用，请用 --port 换一个端口」，不自动顺延；其他绑定错误报「无法绑定 <addr>: <原因>」。HTML 第二 origin 已移除：不绑定第二个监听器，不检查主端口 + 1 或其他相邻端口是否被占用，`--html-port` 作为未知参数在解析阶段被拒绝；主端口 + 1 被其他进程占用时启动照常成功。

HTML/XHTML 不再有「未信任/安全模式」分支：顶层导航与所有请求都在主 origin 直接返回原字节（200 原文），不返回 302、不重定向到其他端口，也没有源码页回退。TLS 启用时主 origin 使用 `https`；banner 的 `listen` 与运行记录 `main_origin` 同步使用 `https`；设置进程只监听本机回环，设置链接始终是 `http://127.0.0.1:<设置端口>` 且会话 Cookie 不带 `Secure`（RUN-07/SET-10）。

banner 打印版本、根行、`listen`、`unit`、`config`、`max preview`；不再包含 `html`、`safe`、`trust`、`security` 与 `search` 行。根行：单根保持 `  root:        <路径>`；多根输出 `  roots:       <N> 个`，随后按根集合顺序每行 `  <根名>: <路径>`（两空格缩进）。

`--host 0.0.0.0`（或 `::`）启动时向 stderr 打印 `warning: listening on 0.0.0.0 exposes the configured roots to the network; use --host 127.0.0.1 for local-only access`（`::` 时地址为 `::`；单根与多根共用新句），banner 与运行记录使用 `0.0.0.0` 作为地址；通过回环地址仍可访问。

启动顺序与副作用：读取并严格校验已存配置（旧 `root`/损坏 TOML/`[roots]` 结构错误在此失败）→ 解析/校验根集合（名称、重名、保留名、24 字符、目录、可读性；显式 `--root` 或已存 `[roots]`）→ 预览/导出大小 → 资源限制 → TLS 成对与证书加载 → 写 `settings.toml` → 清理陈旧运行时 → 获取运行码与实例锁 → 绑定主监听 → 构造运行状态并写运行记录 → banner → 服务。因此：配置加载、无效根、大小、限制、TLS 失败在写配置之前（仅留下 `run.lock`，不产生 `trust.toml`，不改写原配置）；主端口冲突发生在写配置之后、写运行记录之前，失败后 `settings.toml` 已带本次端口/选项、无运行记录，主监听在失败时释放；清理陈旧运行时发生在码生成之前。根校验错误：无法 canonicalize 报「无法解析根目录: <raw>」、非目录报「根目录不是目录: <canonical>」、不可读报「根目录无法读取（权限不足）: <canonical>」、根名/重名/保留名/24 字符按 RUN-11 文案。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 默认/自定义/`--port 0` | 不传端口（单测默认 8000）、自定义空闲端口、`--port 0` | 记录实际端口；`:0` 时 `settings.port=0` 而记录/banner 为实际端口 | 单元 + 集成（`--port 0` 在本场景；自定义端口见 RUN-01/RUN-03） |
| 主端口被占用 | 占用请求端口后启动 | 退出 1 报「端口 x 已被占用，请用 --port 换一个端口」；settings 已写、不产生 `trust.toml`、无运行记录；换端口可启动 | 集成 |
| HTML 主 origin 直接交付 | 默认启动后请求 `page.html`（导航头） | 主 origin 返回 200 原文 `RUN-06 HTML`；不返回 302、无第二 origin 跳转 | 集成 |
| 主端口 +1 被占用 | 占住主端口 +1 后启动 | 正常启动；记录无 `html_port`；主 origin 直接交付 HTML；停止后主监听释放 | 集成 |
| 已移除选项 | `--trust`/`--untrusted`/`--safe`/`--html-port`/`--security-level` | clap 退出 2，未知参数；不创建配置目录 | 单元 + 集成（RUN-01） |
| TLS scheme | 自签证书 | 主 origin 记录与 banner 使用 `https`；banner 无 html 行；HTTPS 下 HTML 直接返回原文 | 集成 |
| banner 单根/多根 | 单根与多根启动 | 单根 `root: 路径` 不变；多根 `roots: N 个` + 每行 `  根名: 路径`（声明顺序） | 集成（单根 RUN-06；多根 RUN-11） |
| 0.0.0.0 警告 | `--host 0.0.0.0`（`--host ::` 走同一分支） | 新警告文案（`exposes the configured roots to the network`、`use --host 127.0.0.1 for local-only access`）；banner/记录地址为绑定地址；回环可访问 | 集成（`0.0.0.0` 单根 RUN-06；多根 `0.0.0.0` 与 `::` RUN-11） |
| 校验顺序/副作用 | 旧格式/损坏配置、无效 root（缺失/非目录/不可读/非法根名）、大小、限制、TLS vs 端口冲突 | 前者不写 settings、不产生 `trust.toml`、原配置不变；后者已写 settings 且无记录 | 单元 + 集成 |

## 验证映射

- 夹具：[`tests/fixtures/runtime/cli/RUN-06/README.md`](../../../../tests/fixtures/runtime/cli/RUN-06/README.md)。
- 单元测试：`tests/unit_runtime.rs::cli::run_06_listen_ports`（`tests/unit/runtime/cli/run_06_listen_ports.rs`），覆盖端口解析边界、已移除选项拒绝、`port=0` 在设置中的保留与生效、`explicit_flags`、TLS 成对/加载错误与根路径校验错误；根名/重名/保留名/24 字符等根集合校验由 RUN-11 单元覆盖。
- 集成测试：`tests/integration/runtime/cli.mjs` 的 `RUN-06`，经真实监听、真实占用端口、真实自签 TLS 与真实 HTTP/HTTPS 请求验证端口规则、HTML 主 origin 直接交付、无第二 origin、单根 banner、`0.0.0.0` 新警告和启动顺序副作用；多根 banner、多根 `0.0.0.0` 与 `::` 警告见 RUN-11，已移除选项的 clap 拒绝见 RUN-01。
- 实现入口：[`src/server/boot.rs`](../../../../src/server/boot.rs)（`bind_main_listener`、启动顺序、`print_banner`）、[`src/server/addr.rs`](../../../../src/server/addr.rs)（`format_addr`）、[`src/roots.rs`](../../../../src/roots.rs)（根集合与路径校验错误）、[`src/server/content.rs`](../../../../src/server/content.rs)（HTML/XHTML 主 origin 原样交付）、[`src/main.rs`](../../../../src/main.rs)（严格配置加载、根集合解析、启动前校验与配置写回顺序）。

## 已知边界

- 主端口 65535 不再有特殊的第二端口饱和分支：只要该端口可用就正常绑定；只有端口真正被占用才报「已被占用」。
- 主端口绑定失败时主监听尚未开始服务，失败返回即释放；`settings.toml` 已落盘、不产生 `trust.toml`。banner 仅在绑定成功后打印，因此失败时看不到 banner 与警告。
- `--port 0` 时运行记录/`main_origin` 使用实际端口，而 `settings.toml` 保留 `port = 0`；下次重跑若不带 `--port` 仍会请求系统分配。
- `--host 0.0.0.0` 的 `main_origin`/banner 使用 `http://0.0.0.0:<port>`；`::` 地址在 URL 中格式化为 `[::]:<port>`。主机名解析失败或非占用类绑定错误使用「无法绑定 …」错误。
- 无效 root、旧格式/损坏配置时 `run.lock` 已创建（RUN-02/RUN-03）；端口冲突后配置已写回，重跑不带参数会沿用失败启动时的配置。多根 banner 每行 `  根名: 路径` 不做列对齐（名称长度不补齐），单根 `root:` 行保持原对齐。
