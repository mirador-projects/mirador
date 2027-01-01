---
id: RUN-08
fixture: tests/fixtures/runtime/ops/RUN-08
unit: tests/unit_runtime.rs::ops::run_08_global_settings
integration: tests/integration/runtime/ops.mjs
---

# RUN-08 settings-link --global 与全局设置进程

## 行为

`mirador settings-link --global` 不依赖任何运行单元，也不需要主服务或 `instances/<名字>`。参数规则：`--global` 同时给出运行单元名（如 `settings-link unit --global` 或 `--global unit`）被 main 拒绝，退出 1 报「settings-link --global 不接受运行单元名」；既没有名字也没有 `--global` 时退出 1 报「请提供运行单元名，或使用 --global」。这两种参数错误不创建链接、不启动进程。全局设置页同样支持 `--host <HOST>`：默认 `127.0.0.1`；`0.0.0.0` 绑定所有 IPv4 网卡并输出本机非回环 IPv4；也可填具体本机 IPv4/IPv6/主机名（按原值绑定/输出）。`0.0.0.0` 无可用非回环 IPv4 时在停止旧进程与生成链接前失败并报「无法生成设置页链接：绑定 0.0.0.0 需要本机有可用的非回环 IPv4 地址；当前未找到」；监听地址非回环时成功后向 stderr 打印设置页网络暴露警告（与 RUN-07 同一句）。

全局设置进程使用固定运行码 `global-settings`：进程锁 `run/locks/settings-global-settings.lock`、停止文件 `run/global-settings.settings.stop`、ready 文件 `run/global-settings.settings.ready`；全局配置目录为 `<配置目录>/global-settings/`，链接文件为 `global-settings/settings-link.toml`（0600，只存哈希与过期时间）。它不写 `run/<code>.toml`，因此 `instances` / `instances --json` 永远不列出全局设置进程；无运行单元时列表为空。

启动流程与运行单元链接一致：先停止已有全局设置进程（同一 `global-settings` 停止文件/进程锁机制），删除 ready 文件，启动 `__settings-serve-global --host <HOST> --ready-file ...`，等待 ready JSON 载荷；在 `--host:0` 取临时端口（全局设置固定 `http`，不使用运行单元 TLS），设置 origin 使用 `http://<输出主机>:<临时端口>`（默认回环；`0.0.0.0` 解析本机 IPv4；具体地址按原值），生成 10 分钟（600 秒）可重复打开的链接；默认打印与运行单元相同的两行输出，`--json` 输出 `{link,origin,expires_unix,expires_label}`。ready 文件与失败 `ERROR:` 文本都以私有临时文件原子替换（0600）写入，读取方不会看到空文件或半截内容。生成链接后若 ready 写入失败或子进程提前退出，子进程会撤销本次生成的链接并删除 ready/stop 文件与 ready 原子临时文件；`write_ready_error` 写 `ERROR:` 失败时同样清理 `.settings.toml.tmp`，因此失败后不留下陈旧链接、临时文件或进程锁。绑定失败/无可用 IPv4 在生成链接前发生，不留下链接。

全局设置 origin 只暴露 `/settings`、`/settings/lock` 与设置资产。页面标题为「全局设置」，只包含全局字段：配置文件位置（插件与格式化器、工具目录）、格式化器路径输入与文件上传控件、格式化器上传上限、保存确认弹窗与 `plugins_revision` 隐藏字段；不再包含 Trust 与安全级别行、`trust_revision` 隐藏字段，也不包含运行单元字段（`settings_revision`、`max_preview`、端口、根目录、预览上限等）和插件提供者区块。页面挂载 `settings` 岛且不挂全站顶栏/导航。页面与进程不读取、不展示、不写入 `trust.toml`。

链接与会话规则与运行单元页面相同：有效 token 换取会话；错误/过期 token、无会话访问干净 URL 返回 404 会话结束页，提示「设置链接已失效，请重新运行 mirador settings-link --global 生成新链接。」；`ping=1` 在有效会话下返回 200 `ok`，无会话 404；`POST /settings/lock` 可按会话活跃时间结束会话。再次 `settings-link --global` 停掉旧全局进程并生成新链接：旧链接、旧 origin 与旧会话失效，新链接/会话可用；失败/过期提示始终指向 `--global`。

写入 `run/global-settings.settings.stop` 可使全局设置进程在 150ms 级轮询内退出，清理 ready/stop 文件、ready 原子临时文件、撤销本进程链接并按哈希条件移除；进程锁文件释放删除。链接生成后的启动失败/提前退出也走同一清理（包括绑定端口失败与 ready 写入失败）。全局链接与运行单元链接相互独立：单元 token 在全局 origin 验证失败（404），全局 token 在单元设置 origin 验证失败（404）；两者配置目录分别是 `global-settings/` 与 `instances/<名字>/`。全局页面的保存路径由设置类功能覆盖（SET-06/SET-08），本功能只覆盖进程、链接、页面可打开与隔离。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 无需运行单元 | 空配置目录下 `settings-link --global` | 退出 0，打印链接；`--global --json` 输出 JSON 对象（含 link/origin/expires_unix/expires_label）；生成 `global-settings/settings-link.toml`；无 `run/<code>.toml`；`instances` 为空 | 单元 + 集成 |
| name + global | `settings-link unit --global`、`--global unit` | 退出 1 报「不接受运行单元名」；不创建链接 | 集成 |
| 缺少 name | `settings-link` | 退出 1 报「请提供运行单元名，或使用 --global」 | 集成 |
| 全局页打开 | 有效链接 + 浏览器/HTTP | 303 → 干净 URL；Cookie 属性正确；页面 200，h1「全局设置」，挂载设置岛，无运行单元字段与插件提供者区块，无全站顶栏 | 单元 + 集成 + 浏览器 |
| 默认监听地址 | 不传 `--host` | 链接为 `http://127.0.0.1:<端口>`；无网络暴露警告 | 集成 |
| LAN 监听地址 | `--global --host 0.0.0.0`；指定本机 IPv4 | `0.0.0.0` 链接使用本机非回环 IPv4、不含 `0.0.0.0`、可经 IPv4 实际打开、stderr 有设置页网络警告；指定 IPv4 按原值绑定/输出并可打开 | 集成 + 单元 |
| 无可用 IPv4 | 仅回环或没有 IPv4 时 `--global --host 0.0.0.0` | 停止旧进程与生成链接前退出 1，报「无法生成设置页链接：绑定 0.0.0.0 需要本机有可用的非回环 IPv4 地址；当前未找到」；不产生链接 | 单元（选择器/错误文案；真实无 IPv4 主机路径见行为边界） |
| 不读写 Trust | 全局进程运行/页面打开/保存 | 不创建也不修改 `trust.toml`；页面无 `settings-trust-list`、`trust_root_*`、`trust_trusted_*`、`trust_security_*`、`trust_revision` 与「Trust 与安全级别」 | 单元 + 集成 |
| instances 排除全局 | 全局进程运行中（可同时有运行单元） | `instances`/`--json` 只列运行单元，不列 global；`run` 目录无 global 运行记录 | 集成 |
| 旧全局进程替换 | 连续两次 `settings-link --global` | 旧 origin 停止/拒绝；旧链接与旧会话失效；新链接可用；仅一个全局进程锁 | 单元 + 集成 |
| 停止全局进程 | 写 `run/global-settings.settings.stop` | 进程退出；停止文件与 ready 文件清理；链接文件撤销；进程锁删除 | 集成 |
| 链接/会话过期与错误 token | 错误 token、过期链接、无会话 | 404 会话结束页，提示 `--global`；不暴露设置表单 | 单元 + 集成 |
| 与运行单元隔离 | 单元链接与全局链接并存 | origin/链接文件/会话互不通用；交叉 token 404；设置 origin 不暴露 root 文件 | 单元 + 集成 |
| 启动失败 | ready 路径被目录占用 | 退出 1 报「全局设置页进程已退出（…）」；不留下链接、ready/stop 文件、`.settings.toml.tmp` 或进程锁；占用的阻塞目录保留 | 集成 |

## 验证映射

- 夹具：[`tests/fixtures/runtime/ops/RUN-08/README.md`](../../../../tests/fixtures/runtime/ops/RUN-08/README.md)。
- 单元测试：`tests/unit_runtime.rs::ops::run_08_global_settings`（`tests/unit/runtime/ops/run_08_global_settings.rs`），覆盖 `GLOBAL_SETTINGS_CODE` 与路径、不产生运行记录/实例列表项、`global_settings_app` 的路由/会话/链接替换、过期链接拒绝与移除、`ping` 与过期提示、页面不含 Trust 列表/字段且不创建 `trust.toml`。
- 集成测试：`tests/integration/runtime/ops.mjs` 的 `RUN-08`，经真实二进制、真实全局设置进程、真实 HTTP 与 Chrome 页面验证参数拒绝、启动/替换/停止、过期链接与会话失效、instances 排除与隔离、`--host 0.0.0.0` 的 IPv4 链接/警告/实际访问与停止清理，以及 blocked ready 路径的启动失败清理（无链接/临时文件/进程锁）。
- 实现入口：[`src/composition/entry.rs`](../../../../src/composition/entry.rs)（`settings_link_cli`、`settings_link_command(SettingsLinkScope::Global)`、`stop_existing_settings_process`、`--host` 预检与网络警告）、[`src/http/settings_ui/global/mod.rs`](../../../../src/http/settings_ui/global/mod.rs) facade 与 `global/{app,commit,page,process,save,stream}.rs`（`GLOBAL_SETTINGS_CODE`、`run_global_settings_process`、`global_settings_app`、页面/保存/流式/会话）、[`src/http/settings_ui/process.rs`](../../../../src/http/settings_ui/process.rs)（`bind_settings`、`write_ready_file`）、[`src/core/net_addr.rs`](../../../../src/core/net_addr.rs)（`resolve_output_host`、`is_loopback_host`、`select_ipv4`）、[`src/http/settings_ui/{session,shell}.rs`](../../../../src/http/settings_ui/session.rs)、[`src/runtime/settings_link.rs`](../../../../src/runtime/settings_link.rs)。

## 行为边界

- 全局设置进程与运行单元进程完全独立：它不监听主实例锁，主进程退出不会结束全局设置进程；只有在 stop 文件、TTL、信号或重新生成全局链接时退出。产品不提供停止子命令（非目标）：停止通过退出信号、`run/global-settings.settings.stop` 与全局设置进程锁协议完成。
- 全局页面默认使用 `http://127.0.0.1:<临时端口>`，可用 `--host` 改为 LAN 可达（`0.0.0.0` 输出本机 IPv4）；不继承任何运行单元的 TLS 配置，始终 HTTP；页面 CSP 为固定严格策略并禁止被框架嵌入（`frame-ancestors 'none'`）。
- 全局设置页不再展示或修改 Trust/安全级别；旧 `trust.toml` 留在磁盘但不被读取或改写。全局设置页保存事务见 SET-02/SET-06 规范。
- 全局链接/进程的失败路径：替换旧全局设置进程时没有固定等待上限，一直等到旧进程退出（Ctrl+C 可中断）；全局设置进程提前退出时 `settings-link` 报「全局设置页进程已退出（…）」或 ready 文件中的 `ERROR:`；等待 ready 同样没有固定上限，挂起时需 Ctrl+C 中断。生成链接后的失败/提前退出由子进程清理链接、ready/stop 与 `.settings.toml.tmp`。
- `settings-link --global` 首次使用时创建 `run/locks` 与 `global-settings/` 目录；停止/退出后这两个目录仍在，`global-settings/settings-link.lock` 也按锁文件策略保留。
- 全局 `--host 0.0.0.0` 的 IPv4 只在生成链接时解析一次；多网卡选择与 `--host <具体 IPv4>` 覆盖同 RUN-07。真实二进制在“完全无 IPv4 主机”上的失败路径未自动化（需隔离网络命名空间），选择器与错误文案由单元测试覆盖，父进程预检先于停止旧进程，子进程在生成链接前再次解析。
