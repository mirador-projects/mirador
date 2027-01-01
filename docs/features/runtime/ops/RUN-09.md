---
id: RUN-09
fixture: tests/fixtures/runtime/ops/RUN-09
unit: tests/unit_runtime.rs::ops::run_09_settings_lifecycle
integration: tests/integration/runtime/ops.mjs
---

# RUN-09 设置进程生命周期、会话退出与保存并重启

## 行为

**主进程退出与动态设置页。** 运行单元主进程正常退出（SIGTERM/SIGINT）时：`RuntimeFileGuard` 删除 `run/<code>.toml`，`InstanceLock` 删除 `run/locks/<code>.lock`，`run.lock` 文件保留但锁释放。运行单元设置进程**不监听主实例锁**：主进程停止、崩溃或 SIGKILL 后，设置进程、设置链接、会话与设置进程锁 `run/locks/settings-<settings-key>.lock` 继续存在；刷新设置页会重新读取 `settings.toml`、检测到无在线实例，显示红点 `未运行`、文件根目录与仅「保存」按钮。只有停止文件 `run/<settings-key>.settings.stop`（下次 `settings-link` 或显式停止）、链接 TTL 到期、保存并重启通知或进程信号才结束设置进程：退出时删除 ready/stop 文件与 ready 原子临时文件，若 `instances/<名字>/settings-link.toml` 仍是本进程的哈希则撤销链接文件，若启动时记录的在线 code 仍匹配则清空运行记录的 `settings_origin`/`settings_port`，并删除设置进程锁。SIGKILL 主进程时 `run/<code>.toml` 与 `run/locks/<code>.lock` 文件保留到下一次 `run`/`instances` 清理；设置页仍可访问并显示 `未运行`。

**会话退出（页面离开/锁）。** `POST /settings/lock?__mirador=settings` 带会话 Cookie 返回 204。每个显式 lock 都安排约 300ms 后删除会话；若会话已服务过页面且距上次活动（`last_seen`）<150ms，则视为旧页面的 pagehide 竞态而忽略；GET 在 300ms 延迟窗口内到达会刷新 `last_seen` 并取消待移除状态。会话被清理后，携旧 Cookie 访问 `/settings?__mirador=settings` 返回 404 会话结束页：类名 `settings-session-ended`、`role="alert"` 提示「设置链接已失效，请重新运行 mirador settings-link <运行单元> 生成新链接。」，含标题「设置」但不含设置表单；`?ping=1` 无会话返回 404。此时**链接文件仍在**，重新打开原链接可获得 303 与新会话；会话退出不等于链接失效。

**普通保存（保存不重启）。** 表单 `action=save` 在会话有效、CSRF 与同源校验、`settings_revision` 与磁盘一致时写入 `settings.toml`；页面在确认成功后原地显示「保存成功」Toast（非重载流程），直接 POST 返回 303 回到干净 URL，随后首次 GET 页面闪现「设置已保存。」。保存更新运行时快照但不改变当前主服务行为；链接文件保持、当前会话保持 200；保存值在下次重启后生效。

**保存并重启与目标校验。** 运行中页面在隐藏字段 `restart_code` 中携带渲染时的在线运行码。表单 `action=restart` 在通过同样校验并写入 `settings.toml` 后：重新检测当前在线实例；**仅当提交的 `restart_code` 与当前在线运行码一致**时才写 `run/<code>.restart.toml`（`profile = "<运行单元名>"`）。若页面打开后单元已停止或已换新实例（code 不一致），不写重启请求、不重启新实例，配置照常保存，并按保存并重启流程撤销链接、清空会话、约 250ms 后通知设置进程退出、返回 303（与正常重启结束一致，不新增错误）。重启请求只按目标运行码投递：新实例不会读取旧 code 的请求；`cleanup_stale_runtime` 删除非 live code 的残留请求，`generate_code` 生成运行码时也跳过已有 `run/<code>.restart.toml` 的 code，避免新实例复用旧 code 消费陈旧请求。撤销当前运行单元的链接（原路径与当前配置目录中的链接）并清空设置进程会话；约 250ms 后通知设置进程重启信号；返回 303。主进程的 100ms 轮询发现重启请求后读取并删除请求文件，清空运行记录 `settings_origin`，停止监听；`composition::boot::run` 返回 `RunOutcome::Restart { profile }`，主进程释放实例锁后以 `run <运行单元名>` 重启（Unix 上 `exec`，PID 不变）。新进程重新读取磁盘 `settings.toml`，获取新的运行码/运行记录与实例锁，在同一端口（若保存未改端口）重新服务；旧运行码记录被清理，旧链接文件已被撤销、旧设置会话被清空、旧设置页因重启通知退出。新配置生效（例如 `max_preview` 变更后 `/small.txt` 返回轻量源码 `data-source-lite="1"`）；重新生成的新链接可打开并显示保存值。旧链接与原设置 origin 在重启后不可用（连接拒绝/重置或 404）。

**重启请求边界。** `run/<code>.restart.toml` 的存在本身即触发主进程重启；`take_restart_request` 读取后删除文件，内容为空/损坏时 `profile` 回落为 `None`，main 使用当前运行单元名重启；合法 `profile` 可指向其他运行单元。`cleanup_stale_runtime` 按 live code 处理重启请求：主进程运行记录仍 live（实例锁被持有）时保留其待处理请求，`instances`/另一个 `run` 的清理不会取消保存并重启；旧运行码在重启后不再 live，其残留请求在下一次清理时删除，也不会被新运行码进程消费。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 主进程退出后的设置页 | 主进程 SIGTERM 停止（不写设置停止文件） | 运行记录/实例锁清理，`instances` 为空；设置页、链接、会话与设置进程锁继续存在；刷新显示 `未运行` + 文件根目录 + 仅 `保存`；停止文件或链接过期后才撤销链接并清理 | 集成 |
| SIGKILL 主进程 | 主进程被 SIGKILL，随后 `instances` 清理 | 运行记录/实例锁文件保留到下次 `instances` 清理；设置页保持可访问并显示 `未运行`；停止文件后撤销链接、清理设置进程锁 | 集成 |
| 会话结束页 | `/settings/lock` 后旧 Cookie 访问 | 404 会话结束页含「设置链接已失效」与 `settings-link <name>`；无设置表单；链接可重新打开 | 集成 + 浏览器 |
| lock 竞态保护 | 页面 GET 后 <150ms 收到旧页 pagehide lock；无页面加载时立即 POST lock；lock 后 300ms 内 GET | 旧页 lock 被忽略、会话仍有效；未加载页面的显式 lock 与空闲 lock 生效并移除会话；延迟窗口内 GET 取消移除 | 集成 + 单元 |
| ping | 有效会话 / 无会话 `?ping=1` | 200 `ok` / 404 | 集成（ping 实现另由设置页/全局设置单元覆盖） |
| 普通保存 | `action=save` 改 `max_preview` | 303；写 settings；链接保留；会话仍 200；保存提示出现；主服务行为在重启前不变 | 集成 |
| 保存并重启 | `action=restart`，页面 `restart_code` 与当前在线 code 一致 | 303；写 settings/restart 请求；撤销链接清会话；主进程换发新运行码后同端口服务；新配置生效；旧链接/旧会话失效；新链接显示保存值 | 集成 |
| 陈旧保存并重启 | 页面打开后单元停止，或单元已换成新 code 再提交旧页面 | 配置照常保存；不写重启请求、不重启新实例；撤销旧链接并结束旧设置页（不新增错误）；刷新后按最新状态渲染 | 单元 + 集成（RUN-07） |
| 旧运行码请求不被复用 | 旧 code 写 `restart.toml` 后启动新实例；`generate_code` 遇残留请求文件 | 新实例不消费旧 code 请求；`cleanup_stale_runtime` 清理 dead code 请求；生成 code 跳过已有 `.restart.toml` 的 code | 单元 + 集成 |
| 外部重启请求 | 写 `run/<code>.restart.toml` | 请求被消费；运行码更新；服务恢复；请求文件删除 | 集成 |
| 旧运行码请求 | 重启后写旧 code 的 `restart.toml` | 新进程不受影响；文件可被清理删除（边界） | 集成 |
| 清理与待处理请求 | live code 写 restart 请求后由 `instances`/`run` 触发清理；dead code 也留有请求 | live code 的请求保留并继续被主进程消费；dead/旧 code 的请求被清理 | 单元 + 集成 |

## 验证映射

- 夹具：[`tests/fixtures/runtime/ops/RUN-09/README.md`](../../../../tests/fixtures/runtime/ops/RUN-09/README.md)。
- 单元测试：`tests/unit_runtime.rs::ops::run_09_settings_lifecycle`（[`tests/unit/runtime/ops/run_09_settings_lifecycle.rs`](../../../../tests/unit/runtime/ops/run_09_settings_lifecycle.rs)）覆盖重启请求往返/损坏回落、live 保留与 dead 清理、`revoke_if_hash` 保护新链接、陈旧请求清理与重启时清空 `settings_origin`；`tests/unit_settings.rs::page::set_08_save_confirm_feedback`（[`tests/unit/settings/page/set08.rs`](../../../../tests/unit/settings/page/set08.rs)）的 `restart_revokes_link_sessions_and_reports_failures`、`stale_restart_never_targets_a_later_instance` 覆盖保存并重启目标校验（停止/换新 code 不写请求、刷新后匹配新 code）与链接/会话撤销。
- 集成测试：`tests/integration/runtime/ops.mjs` 的 `RUN-09`，经真实运行单元、真实设置进程、真实 HTTP、真实进程重启与浏览器验证主进程退出/SIGKILL 后设置页保持可访问并显示 `未运行`、停止文件清理、会话结束页、普通保存、保存并重启、外部/旧运行码重启请求边界，以及主进程暂停期间 `instances` 保留 live code 待处理重启请求；RUN-07 覆盖陈旧页面保存并重启不误重启新实例。
- 实现入口：[`src/http/settings_ui/save.rs`](../../../../src/http/settings_ui/save.rs)（`settings_save`、`finish_save_only`、`finish_restart`、`revoke_and_notify_restart`、`settings_lock`）、[`src/http/settings_ui/process.rs`](../../../../src/http/settings_ui/process.rs)（`run_settings_process`、`settings_shutdown`）、[`src/composition/boot.rs`](../../../../src/composition/boot.rs)（重启轮询、`take_restart_request`、`RunOutcome`）、[`src/composition/entry.rs`](../../../../src/composition/entry.rs)（`restart_process`）、[`src/runtime/instance.rs`](../../../../src/runtime/instance.rs)（重启请求与 `cleanup_stale_runtime`）。

## 行为边界

- **重启请求的 live 判定**：待处理重启请求随运行记录/实例锁是否为 live 处理；当前主进程正常运行时清理不会删除其请求（RUN-09 集成在主进程暂停期间调用 `instances` 验证保留）。若运行记录缺失、损坏或锁已失效，其请求会被当陈旧文件清理。
- 外部写入格式损坏的 `run/<code>.restart.toml` 仍会触发重启（文件存在即触发，解析失败回落 `None` profile，重启当前运行单元）；正常的“保存并重启”总会写入当前运行单元名。
- Unix 上保存并重启通过 `exec` 复用 PID，因此新旧运行记录 `pid` 相同但 `code` 不同；非 Unix 平台改写为 `spawn` 新进程并让旧进程退出。重启瞬间旧设置 origin 可能先重置连接；旧链接文件会被立即撤销，旧设置进程随后退出。
- 会话 lock 语义：显式 lock 总被接受并延迟约 300ms 移除；仅有“已服务页面且距上次 GET <150ms”的旧页 pagehide lock 会被忽略，避免 reload 误杀新会话；延迟窗口内的页面 GET 会刷新 `last_seen` 取消待移除。集成在 lock 后等待超过 300ms 的移除窗口再断言，期间不轮询，避免测试 GET 自己取消会话移除。
- 链接 TTL 与设置进程关闭定时器使用启动时捕获的过期时间；外部改写链接文件过期时间只影响验证，不会提前结束已运行设置进程（RUN-07 边界）。
- 主进程被 SIGKILL 时无法执行 `RuntimeFileGuard`/实例锁 Drop：`run/<code>.toml` 与 `run/locks/<code>.lock` 文件保留到下一次 `run`/`instances` 清理；设置页不监听主实例锁，因此继续可用并显示 `未运行`，直到停止文件、链接过期或保存并重启（RUN-09 集成覆盖）。
- **停止态/运行态动态切换**：运行单元设置进程只按运行单元名与 `settings.toml` 工作；主进程退出后链接仍有效（最长到 TTL），页面刷新显示 `未运行`，之后手动启动新实例刷新即显示 `运行中`。`instances` 在设置进程持有稳定锁时从 `run/<settings-key>.settings.origin` 动态报告 `settings_origin`/`settings_port`（停止态打开后手动启动也立即可见），设置进程崩溃后下一次 `instances` 会清空陈旧 origin；产品不提供停止子命令（非目标），停止仍走信号/停止文件/锁协议（RUN-07 记录）。
