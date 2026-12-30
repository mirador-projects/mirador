# 运行单元设置页动态状态与文件唯一来源（停止态可打开 / 只保存）— 2026-12-30

## 1. 范围与用户需求

本批按用户确认的最终方案（方案 B）把运行单元设置页统一为**按运行单元名绑定**的动态页面，不再分固定的运行态/停止态进程：

1. 每次页面打开、刷新、保存后重新渲染时重新读取 `instances/<名字>/settings.toml` 并检测在线状态，整页随状态切换。
2. 表单、根目录、基线只以 `settings.toml` 为唯一来源；缺字段用内置默认值；不再用运行快照补齐。
3. 运行状态卡只有两行：`状态`（绿点 `运行中` / 红点 `未运行`）与 `根目录`（两种状态都显示，取 `settings.toml` 的 `[roots]`，带复制按钮）；不再显示监听端口。
4. TLS 与诊断分组删除整段「当前监听：…」状态行（不做替代）；TLS 配置/上传/移除/校验与字段帮助不变。
5. 停止态只保留「保存」按钮（可重复保存），不做「保存并启动」及启动相关文案；运行中保留「保存」+「保存并重启」。
6. 运行单元设置进程不再监听主实例锁，只按停止文件、链接过期（10 分钟）、保存并重启通知、系统信号退出。
7. 运行中「保存并重启」防误重启：页面隐藏字段 `restart_code` 记录渲染时在线 code；提交时仅当它与当前在线 code 一致才写 `run/<code>.restart.toml`；旧页面提交只保存、不重启新实例、按正常流程撤销链接/结束设置页；旧 code 请求不会被新实例消费。

本批同时包含上一批尚未提交的改动（运行单元取消 `port=0` 自动端口、设置页监听范围单选组）留在工作树，不 commit/push。

## 2. 改动与测试映射

| 变更点 | 生产实现 | 规范/夹具/测试 |
|---|---|---|
| 运行单元设置页按单元名绑定、稳定 key | `src/instance.rs`（`settings_unit_key`）、`src/cli.rs`（`__settings-serve <名字>`）、`src/main.rs`（`SettingsLinkScope::resolve`、`configure`、旧 code stale key 清理）、`src/server/settings_ui/process.rs` | RUN-01、RUN-07、RUN-09；`tests/unit/runtime/ops/run_07_settings_link.rs`、`run_09_settings_lifecycle.rs`；`tests/integration/runtime/_ops-run07.mjs`、`_ops-run09.mjs` |
| 文件唯一来源、动态检测、运行卡两行 | `src/server/settings_ui/editor.rs`（`editor_setup`/`refresh_snapshot_from_file`/`fallback_roots`/`file_effective`）、`src/server/settings_runtime.rs`（`runtime_status_html(running, roots)`）、`web/src/styles/settings.css` | SET-05、SET-11；新增 `set05::runtime_status_and_roots_are_dynamic_and_file_driven`；`_page-set05.mjs`、`_page-set11.mjs` |
| 按钮随状态变化、`restart_code` 隐藏字段 | `src/server/settings_ui/page_form.rs`（`SettingsFormInput.live_code`、按钮分支、隐藏字段）、`web/src/islands/settings-fields.ts`（忽略 `restart_code`） | SET-05、SET-07、SET-08；`_page-set05.mjs`、`_page-set07.mjs`、`set08` 单元 |
| 保存并重启目标校验、陈旧提交 | `src/server/settings_ui/save.rs`（`finish_restart(..., target_code)`、`restart_code` 与 live code 匹配才写请求）、`src/instance.rs`（`generate_code` 跳过带 `.restart.toml` 的 code） | SET-08、RUN-07、RUN-09；新增 `set08::stale_restart_never_targets_a_later_instance`；`_page-set08.mjs`、`_ops-run07.mjs`、`_ops-run09.mjs` |
| 停止态端口预检取在线端口 | `src/server/settings_ui/form.rs`（`validate_listen_preflight`）、`src/server/settings_ui/editor.rs` | SET-07；`_page-set07.mjs`、`set07` 单元 |
| 设置进程不监听主锁 | `src/server/settings_ui/process.rs`（`unit_settings_runtime`/`run_settings_process`/`settings_shutdown_loop` 去掉主锁参数与 3-tick 逻辑） | RUN-07、RUN-09；`_ops-run09.mjs`（主进程退出与 SIGKILL 后设置页保持、停止文件清理） |
| TLS「当前监听」状态行移除 | `src/server/settings_ui/page_form.rs`（`TlsEditor` 去掉 `current`/`listening_tls`）、`src/server/settings_ui/editor.rs` | SET-10、RUN-07、SEC-09；`_page-set10.mjs`、`_ops-run07.mjs`、`_http-09.mjs` |
| 停止态打开与缺失单元文案 | `src/main.rs`（`SettingsLinkScope::resolve`） | RUN-07；`_ops-run07.mjs` |

## 3. 环境

- macOS 27.2.1（arm64，Apple Silicon）；Rust 1.101.0 / Cargo 1.101.0；Node v22.22.3；Chrome for Testing（`.chrome-for-testing`，harness 自动发现）。
- 集成测试使用真实 `target/release/mirador`、真实配置目录、真实 HTTP/TLS/PTY/Chrome；不 mock 业务。

## 4. 命令与结果

### 4.1 单元

- `cargo test --test unit_settings` → 81 passed / 0 failed / 1 ignored。
- `cargo test --test unit_runtime` → 90 passed / 0 failed。
- `cargo test --locked` → **628 passed / 0 failed / 1 ignored**。

### 4.2 定向集成（`--jobs 1`，全部 FAIL=0）

- settings 全类：11 features / 846 assertions（SET-01 52、SET-02 43、SET-03 60、SET-04 65、SET-05 119、SET-06 128、SET-07 79、SET-08 75、SET-09 47、SET-10 112、SET-11 66）。
- runtime 全类：11 features / 1525 assertions（RUN-07 182、RUN-09 103，其余见全量）。
- 循环修复后定向复跑：SEC-09 240、DLV-04 27（`cargo fmt --all --check` 与文档链接门禁）、RUN-07 + RUN-08 + RUN-09 416。
- `node tests/run-feature.mjs runtime --jobs 2` → 11 features / 1525 assertions；`node tests/run-feature.mjs settings --jobs 2` → 11 features / 846 assertions。
- `node tests/support/harness-selftest.mjs` → 74 passed；`node tests/check-source-contracts.mjs` → 67 checks OK。

### 4.3 全量

- `bash tests/run-all.sh` → `ALL LOCAL CHECKS PASSED`。
- Rust **628 passed / 0 failed / 1 ignored**；**93 features / 10517 assertions**；分支行 **1628**；源码契约 **67**；文档链接 **2646**；代码规模 生产 **196** / 测试 **289** / 生产函数 **2390**，超限 0。
- 首次全量集成暴露 2 个问题并已修复：`DLV-04` 的 `cargo fmt --check`（新增测试未格式化，已 `cargo fmt --all`）；`SEC-09` 仍断言 TLS 页「当前监听：HTTPS」与按旧运行码写设置停止文件（已改为断言运行状态卡/无「当前监听」，并按单元 key 停止设置进程）。
- 修复后全量集成：93 features / 10517 assertions，0 failed；各功能断言数见 `.logs/run-all.log`（不入库）与证据 `implementation/feature-*.log`。

## 5. 证据索引

- 证据目录：[`docs/testing/evidence/2026-12-30/settings-offline-lifecycle/`](../evidence/2026-12-30/settings-offline-lifecycle/)。
- 文案清单（已确认）：[`copy-checklist.md`](../evidence/2026-12-30/settings-offline-lifecycle/copy-checklist.md)。
- 实现前原型：[`prototype/README.md`](../evidence/2026-12-30/settings-offline-lifecycle/prototype/README.md)（`01..05-*.png`）。
- 实现后截图：`implementation/01-running-runtime-card.png`、`02-running-actions.png`、`03-stopped-runtime-card.png`、`04-stopped-actions.png`、`05-tls-section.png`；DOM 事实输出 `implementation/run.log`。
- 定向集成日志：`implementation/feature-*.log`。

## 6. 已知边界、未覆盖项与后续建议

- 设置页不轮询：状态只在请求/刷新/保存重渲染时更新。
- 停止态打开设置页后手动启动新实例，新实例不会自动获得 settings 地址（`instances` 的 settings 列只在启动设置进程时在线写入）；链接仍有效，刷新后显示运行中。
- 运行中保存但不重启后，运行状态卡根目录显示文件新值，实际服务仍用旧根直到「保存并重启」；页面不再展示实际运行根（按确认的设计）。
- 损坏 TOML / 旧顶层 `root` / `[roots]` 结构错误无法打开并报 `无法启动设置页：…`；字段值/根名/路径语义不合法仍可打开并在保存时校验修正。
- 等待 ready 的 5 秒超时分支未自动化；链接 10 分钟自然到期以短 TTL 单元/集成覆盖，未真实等待 600 秒。
- 测试基础设施同步：`tests/support/harness/proc.mjs` 的 `stop()` 现在按单元 key 停止任何存在的设置进程锁（含直接 `settings-link` 启动的、harness 未显式记录的进程），避免设置进程不再随主锁退出后残留；RUN-07 为原始子进程启动的 TLS/停止态单元显式写停止文件并等待锁移除；`tests/integration/runtime/_ops-run07.mjs`、`_page-set10.mjs`、`_page-set05.mjs`、`_page-set11.mjs`、`_http-09.mjs`、`_http-helpers.mjs`、`config.mjs` 同步单元 key 与动态断言。
- 上一批未提交改动（取消自动端口、监听范围单选组）与本批一起保留在工作树；`.gitignore` 的追加改动不是本次所为；未触碰用户正在运行的 `mirador run local`（PID 87734 / 端口 8000）。
