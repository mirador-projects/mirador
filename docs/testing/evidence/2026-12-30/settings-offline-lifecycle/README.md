# 证据：运行单元设置页动态状态与文件唯一来源（停止态可打开/只保存）

日期：2026-12-30

## 文件

- [`copy-checklist.md`](copy-checklist.md)：用户确认的文案清单（运行状态卡两行、未运行只保存、TLS 状态行整段删除、`settings-link` 缺少单元文案、不做「保存并启动」）。
- [`prototype/README.md`](prototype/README.md)、`prototype/01..05-*.png`：实现前原型（用户已确认）。
- `implementation/01-running-runtime-card.png`：实现后运行态运行状态卡（第一行 `状态` 绿点 `运行中`，第二行 `根目录` 文件值 + 复制按钮，无监听端口行）。
- `implementation/02-running-actions.png`：实现后运行态操作按钮（`保存` + `保存并重启`）。
- `implementation/03-stopped-runtime-card.png`：实现后主进程停止、刷新后的未运行态（红点 `未运行` + 文件根目录 + 复制按钮）。
- `implementation/04-stopped-actions.png`：实现后未运行态操作按钮（只有 `保存`）。
- `implementation/05-tls-section.png`：实现后 TLS 与诊断分组（无「当前监听」状态行）。
- `implementation/run.log`：真实发布二进制 + 真实 Chrome 的 DOM 事实输出（运行中：状态 `运行中`、无端口行、根目录文件值 + 复制、`保存` + `保存并重启`、`restart_code` 为在线 code、无「当前监听」；停止后刷新：`未运行`、无 `保存并重启`、`restart_code` 为空；再次刷新仍为 `未运行`）。
- `implementation/feature-*.log`：定向集成日志（SET-05、SET-10、SET-11、RUN-07、RUN-09、SEC-09、DLV-04）。

## 定向与全量结果

- 单元：`cargo test --test unit_settings` → 81 passed / 0 failed / 1 ignored（含新增 `set05::runtime_status_and_roots_are_dynamic_and_file_driven` 与 `set08::stale_restart_never_targets_a_later_instance`）；`cargo test --test unit_runtime` → 90 passed / 0 failed；`cargo test --locked` 全部 Rust 测试 **628 passed / 0 failed / 1 ignored**。
- 定向集成（`--jobs 1`，FAIL=0）：SET-05 119、SET-10 112、SET-11 66、RUN-07 182、RUN-09 103、SEC-09 240、DLV-04 27。
- 全量：`bash tests/run-all.sh` → `ALL LOCAL CHECKS PASSED`；Rust **628 passed / 0 failed / 1 ignored**；**93 features / 10517 assertions**；**1628** 分支行；源码契约 **67**；文档链接 **2646**；代码规模 生产 **196** / 测试 **289** / 生产函数 **2390**，超限 0。
- 全量日志保留在 `.logs/run-all.log`（不入库）。

## 覆盖要点

- 动态渲染：页面打开/刷新/保存后重渲染都重新读取 `instances/<名字>/settings.toml` 并实时检测在线实例；运行中 → 绿点 + `保存`/`保存并重启`；未运行 → 红点 + 只有 `保存`；手动启动/停止后刷新整页切换（SET-05、RUN-07）。
- 文件唯一来源：表单初值、根目录、基线、运行状态卡根目录都来自 `settings.toml`（缺字段用内置默认值），不再用运行快照补齐；运行中保存但不重启时，状态卡根目录立即跟随新保存的文件值，实际监听根要等重启（SET-05、SET-11）。
- 运行状态卡：只有 `状态` 与 `根目录` 两行；根目录始终显示（运行中/未运行），带复制按钮；不再显示监听端口（SET-05、SET-11、RUN-07、SEC-09）。
- 未运行只保存：可重复保存，保存后仍保持未运行态；无「保存并启动」、无启动确认/失败/已启动提示（RUN-07、SET-05）。
- TLS 状态行移除：TLS 与诊断分组不再渲染「当前监听：…」整段状态文案（运行态、停止态、已配置/未配置/待切换/待移除均不显示）；TLS 字段、上传、移除、`tls_clear` 与校验行为不变（SET-10、RUN-07、SEC-09）。
- 保存并重启防误重启：隐藏字段 `restart_code` 记录渲染时在线 code；提交时仅当它与当前在线 code 一致才写 `run/<code>.restart.toml`；页面打开后单元停止或换成新实例，旧页面提交只保存、不重启新实例、仍按正常流程撤销链接/结束设置页；旧 code 残留请求由 `cleanup_stale_runtime` 清理、`generate_code` 跳过带 `.restart.toml` 的 code，新实例不消费旧请求（SET-08 单元、RUN-07 集成、RUN-09 集成）。
- 设置进程生命周期：运行单元设置进程按运行单元名绑定（`instance::settings_unit_key`），不再监听主实例锁；主进程正常退出或 SIGKILL 后设置页/链接/会话/设置进程锁继续存在，刷新显示 `未运行`；只在停止文件、链接 10 分钟过期、保存并重启通知或系统信号时退出（RUN-09、RUN-07）。
- `settings-link`：已配置但停止的单元（有可解析 `settings.toml`）可打开；不存在且无 `settings.toml` 报「找不到运行单元 {名字}；可先运行 mirador run {名字} 创建」；非法名字仍按名称校验拒绝（RUN-07、RUN-01）。

## 已知边界

- 设置页不轮询：状态只在页面请求/刷新/保存重渲染时更新，打开页面后不会自动随主进程启停变化。
- 停止态打开设置页后再手动启动新实例，新实例不会自动获得 settings 地址（`instances` 的 settings 列只在启动设置进程时在线写入）；刷新后页面仍显示运行中，链接仍有效。
- 运行中保存但不重启后，状态卡根目录显示文件新值，实际服务仍用旧根直到「保存并重启」；页面不再展示实际运行根（按用户确认的最终设计）。
- 外部把 `settings.toml` 改成无法解析（损坏 TOML、旧顶层 `root`、`[roots]` 结构错误）时，设置页无法打开并报 `无法启动设置页：…`；字段值/根名/路径语义不合法仍可打开并在保存时校验修正。
- 等待 ready 的 5 秒超时分支未自动化；设置进程 10 分钟自然到期退出以单元/集成固定常量与短 TTL 断言覆盖，未真实等待 600 秒。
- 浏览器验证脚本与截图脚本为本地一次性脚本（`.logs/`，不入库）；长期回归由 SET-05/07/08/10/11 与 RUN-07/09 集成承担。
