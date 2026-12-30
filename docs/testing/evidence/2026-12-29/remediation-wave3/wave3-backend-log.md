# Wave 3 后端缺陷修复执行日志（task-22）

- 任务：`task-22` — D2 SET-10 TLS 重播、D7 托管文件残留、W2-READY-FAIL 设置进程 ready 失败清理、W2-SET02-TIMING 探测预算评估
- 工作树：`/Users/hpy/dev/PROJECTS/vibes/md-preview`（Wave 3 共享工作树，未 commit）
- 验证口径（lead 要求）：只完成代码 + `cargo test --test unit_settings`（含 debug 单元/子进程测试），不跑 `cargo build --release`、不跑全量/功能集成；由 lead 统一重建并跑全量/集成
- 范围：原任务范围（`src/server/settings_ui/{editor.rs,process.rs,form.rs,save.rs,formatter_validate.rs,global.rs,form_helpers.rs}`、`src/plugin/identity.rs`、`tests/integration/settings/**`、`tests/unit/settings/**`、`docs/features/settings/**`、`docs/features/plugins/**`）；另经 lead 明确授权追加 `src/main.rs::write_ready_error` 一行级修复、对应测试（settings 单元 + runtime 集成）与 `docs/features/runtime/ops/RUN-07.md`、`RUN-08.md` 同步。

## 0. 结论摘要

| 项 | 结论 | 生产改动 | 测试 | 规范 |
|---|---|---|---|---|
| D2 SET-10 清除 TLS 后被新设置进程重播 | 已修复；新进程保持「待移除」，保存并重启切回 HTTP 且不回写 TLS | `editor.rs::editor_setup` 以 stored TLS 覆盖 running effective（含 `None`） | `set10.rs` 新契约测试；`_page-set10.mjs` 原 observed boundary 改为期望流程 | `SET-10.md`（行为/矩阵/验证/边界）；`SET-05.md` 补充 TLS 基线口径 |
| D7 切换手动/混合 TLS 后旧托管文件残留 | 已修复；只删除不再被引用的托管 `cert.pem`/`key.pem`/`.tmp`，外部文件不删，目录仅空时删除 | `form.rs::prune_managed_tls_files`（替换 `remove_managed_tls_files`）+ `save.rs::apply_tls_uploads` 调用 | `set10.rs` 生命周期/混合/外部文件安全测试；`_page-set10.mjs` 断言删除 | `SET-10.md` |
| W2-READY-FAIL 链接生成后失败残留 | 已修复；子进程启动失败/提前退出回滚链接、origin、ready/stop、`.settings.toml.tmp`；error 写失败也不留 temp | `process.rs::SettingsStartupCleanup` RAII guard + `global.rs` 复用；`main.rs::write_ready_error` 清理原子 temp | 新增 `page/process_ready_cleanup.rs`（库级 2 + 子进程 CLI 2）；`_ops-run07.mjs` 早退断言补充；`_ops-run08.mjs` 新增 blocked ready 失败场景 | `RUN-07.md`、`RUN-08.md`；`SET-10.md` 实现入口提及 |
| W2-SET02-TIMING 探测 2s 预算偶发超时 | 评估后决策：单格预算 2s → 5s，保持 4 并发与真实脚本测试，不改 SET-02 断言 | `src/plugin/identity.rs::PROBE_BUDGET = 5s`（注释记录最坏 15s） | 未新增定时敏感测试；现有 SET-06/PLG-10 真探测覆盖 | `SET-06.md`、`PLG-10.md`；`architecture.md:43` 待 lead 同步 |

**UI/文案改动清单：无。** 本次没有新增、改写或删除任何用户可见文案/页面/交互；D2/D7 均复用现有状态文案（如 `当前监听：HTTPS。TLS 配置已保存为移除，重启后切换为 HTTP。`）和既有错误文案。`settings_help.rs`/SET-09 帮助文案未涉及探测时长，无需审核项。

## 1. D2：SET-10 清除 TLS 后新设置进程重播

### 根因

- `prepare_settings_run` 从运行记录 `record.effective` 构造设置进程快照（包含运行中的 TLS），`listening_tls` 来自运行记录 main origin。
- `editor.rs::editor_setup` 调用 `effective_from_stored(&stored_profile, &snapshot.effective)`；A2 的 `effective_from_stored` 只把 stored 中**非空**字段覆盖到运行值上（TLS 为 `None` 时保留运行值）。
- 因此清除 TLS（settings.toml 不写 `tls_cert`/`tls_key`）后，重新 `settings-link` 启动的新设置进程仍显示「已配置证书…」，相对 cleared baseline 被视为改动，重启后重新写回 TLS 并维持 HTTPS（原集成 observed boundary）。

### 修复

`src/server/settings_ui/editor.rs::editor_setup` 在 `effective_from_stored` 之后显式以 stored 的 TLS 字段覆盖快照（包括 `None`）：

```rust
snapshot.effective.tls_cert = stored_profile.tls_cert.as_ref().map(PathBuf::from);
snapshot.effective.tls_key = stored_profile.tls_key.as_ref().map(PathBuf::from);
```

- `snapshot.listening_tls` 不变（来自运行记录 main origin）；`tls_editor_state` 因此显示「当前监听：HTTPS。TLS 配置已保存为移除，重启后切换为 HTTP。」、字段为空、无 `tls_clear`。
- `effective_from_stored` 的既有语义（其他字段、`effective_from_stored` 测试）未改；仅 TLS 字段对显式清除（`None`）有 stored 权威语义。
- `settings_baseline` 原本就用 stored 构造基线；修复后表单初值与基线一致，pending removal 页面无「TLS 证书/私钥」变更项，直接重启不再弹确认。

### 行为对照

| 状态 | 修复前（新设置进程） | 修复后（新设置进程） |
|---|---|---|
| HTTPS 运行中，settings.toml 已清除 TLS | 显示「已配置证书…」，字段回填旧路径，`tls_clear` 出现，重启确认列出 TLS 改动并重新写回 TLS | 显示「当前监听：HTTPS。TLS 配置已保存为移除，重启后切换为 HTTP。」，证书/私钥为空，无 `tls_clear`；直接保存并重启 → 主 origin HTTP，`settings.toml` 不写 `tls_cert`/`tls_key` |
| HTTPS 运行中，settings.toml 已保存新 TLS | 显示新 TLS（待切换） | 不变 |
| 同进程清除待重启 | 待移除 | 不变 |

### 测试

- `tests/unit/settings/page/set10.rs` 新增 `tls_pending_removal_survives_a_new_settings_page`：构造「运行快照有 TLS + `listening_tls=true`，但 settings.toml 已清除 TLS」，断言待移除文案、无 `tls_clear`/帮助触发器、两个输入为空、基线 TLS 为空且无 `__uploaded` 标记、渲染后快照 effective TLS 为 `None` 且 `listening_tls` 仍为 true。修复前红灯（回显已配置证书），修复后通过。
- `tests/integration/settings/_page-set10.mjs`：原 `observed boundary`（新进程重播 TLS 并重启重新启用 TLS）改为期望流程——
  - 新设置进程显示待移除，字段空、无 `tls_clear`、无 `__uploaded` 基线标记；
  - 基线 `tls_cert_path`/`tls_key_path` 为空；
  - 直接点「保存并重启」无需确认即结束会话、注册新 runtime、主 origin 切回 HTTP、`settings.toml` 不写回 `tls_cert`/`tls_key`；
  - 重启后新设置链接仍为 HTTP、Cookie 无 Secure、页面为「当前监听：HTTP。未配置 TLS。」、无 `tls_clear`、外部 TLS 文件保留。
  - **保留同进程路径**：在上面的 HTTP 状态断言之后，通过新设置会话再次保存手动 pairA 并重启回 HTTPS，再执行原「second clear from same process」块（清除确认 → 待移除 → 同进程重启 → 主 origin 回 HTTP → 外部文件保留）；原断言保留，没有为了绿而放宽。场景净增加 D2 新进程断言与重新建立 HTTPS 的步骤。
- 规范：`docs/features/settings/page/SET-10.md` 行为新增 stored TLS 权威说明，分支矩阵「新设置进程重播」改为「新设置进程待移除」，已知边界两条「疑似缺陷/托管残留」改为已修复行为，验证映射/实现入口同步；`SET-05.md` 补充 TLS 证书/私钥与基线以已保存 profile 为准。

## 2. D7：切换手动/混合 TLS 后旧托管文件残留

### 根因

- `save.rs::apply_tls_uploads` 仅在 `resolved.cert.is_none() && resolved.key.is_none()`（清除/清空）时调用 `remove_managed_tls_files` 删除 `tls/cert.pem`/`key.pem`。
- 从托管上传切换到两个外部路径，或混合保存（上传证书 + 手动私钥）时，旧的另一格托管文件没有被引用却保留在 `instances/<unit>/tls/`。

### 修复

- `src/server/settings_ui/form.rs`：`remove_managed_tls_files(dir)` → `prune_managed_tls_files(dir, cert: Option<&str>, key: Option<&str>)`：
  - 以最终 `resolved.cert`/`resolved.key` 精确匹配 `dir.join("cert.pem")`/`dir.join("key.pem")`；仍被引用的托管文件保留，不再被引用的删除；
  - 两格对应的 `cert.pem.tmp`/`key.pem.tmp` 总是清理；
  - 只操作实例 `tls/` 目录内的这两个受管文件名；外部路径文件（即使在 `tls/` 目录内、即使名字不同）不会被删除；目录仅当为空时 `remove_dir`。
- `src/server/settings_ui/save.rs::apply_tls_uploads`：每次 TLS 解析成功后调用 `prune_managed_tls_files(&tls_dir, resolved.cert.as_deref(), resolved.key.as_deref())`，再写回 stored。
- `src/server/settings_ui.rs` 导出更名。
- 失败路径不变：`resolve_tls_settings` 校验/写临时文件失败时不进入 prune，不写 settings、不删除旧配置。

### 行为对照

| 保存前 | 保存动作 | 保存后 `tls/` |
|---|---|---|
| 托管 `cert.pem` + `key.pem` | 切两个外部路径 | 删除两个托管文件与空 `tls/` 目录；外部文件保留 |
| 托管 `cert.pem` + `key.pem` | 混合：上传证书 + 手动外部私钥 | 保留新 `cert.pem`，删除 `key.pem`（无 `.tmp`） |
| 托管 `cert.pem` + `key.pem` | 混合：手动外部证书 + 上传私钥 | 保留新 `key.pem`，删除 `cert.pem` |
| 外部 `tls/ext-cert.pem` + `tls/ext-key.pem` | 清除 TLS | 外部两文件保留，`tls/` 目录保留 |
| 托管 + 清除/清空 | `tls_clear` / 两格清空 | 删除托管 cert/key 与空目录，不变 |

### 测试

- `tests/unit/settings/page/set10.rs`：
  - `tls_upload_managed_mixed_manual_and_clear_lifecycle`：手动切换后断言 `!tls.exists()` 且外部文件保留；混合保存后 `read_dir_names(&tls) == ["cert.pem"]`。
  - `tls_managed_echo_status_lines_and_dual_value_rules`：mixed cert 后仅 `["cert.pem"]`、无 `key.pem`；mixed key 后仅 `["key.pem"]`、无 `cert.pem`。
  - 新增 `tls_cleanup_keeps_external_files_inside_the_tls_directory`：外部路径位于 `tls/` 目录内时，`tls_clear` 不删外部文件、不删目录。
  - 修复前红灯（`switching to manual paths removes the managed tls directory` 失败）。
- `tests/integration/settings/_page-set10.mjs`：
  - 切手动路径后 `tlsFiles() == []` 且 `tls/` 目录不存在；
  - 混合保存后仅 `['cert.pem']`；
  - 保留原有 clear 删除托管文件/目录断言。
- 规范：`SET-10.md` 行为、分支矩阵（手动配对/混合/清除/已知边界）、验证映射、实现入口同步。

## 3. W2-READY-FAIL：设置进程启动失败/提前退出清理

### 根因与残留

- `run_settings_process` 顺序：生成 `settings-link.toml` → 更新运行记录 `settings_origin`/`settings_port` → `write_ready_file`。ready 写入失败或子进程提前退出时直接返回 Err，原退出清理代码在 `serve` 之后，不会执行；遗留：
  - `instances/<unit>/settings-link.toml`
  - `run/<code>.toml` 的 `settings_origin`/`settings_port`（`instances --json` 显示 `settings_started: true`）
  - ready 原子临时文件 `run/<code>.settings.toml.tmp`
  - （若 ready 绑定失败，全局进程同样残留 `global-settings/settings-link.toml`）
- 追加发现：即使 `run_settings_process` 内清理了 `.settings.toml.tmp`，`main.rs::write_ready_error` 在 `run_settings_process` 返回 Err 后再次用 `fsutil::write_atomic` 写 `ERROR:`；当 ready 路径被目录占用时 rename 与 fallback 都失败，`write_atomic` 会保留 temp，再次留下 `.settings.toml.tmp`（全局设置进程 error 写失败同理）。已向 lead 报告并获授权修复。

### 修复

- `src/server/settings_ui/process.rs` 新增 `SettingsStartupCleanup`（`pub(super)`，RAII `Drop`）：
  - 从生成链接后立即创建，持有 `ready_file`/`stop_path`/`link_path`/`expected_hash`，运行单元用 `.with_origin(base_dir, code)`；
  - Drop 时：删除 ready 文件、ready 原子临时文件（`fsutil::atomic_temp_path`）、stop 文件；若 `expected_hash` 存在则 `settings_link::revoke_if_hash`（仅撤销本进程生成的链接）；若带有 origin 则 `instance::update_runtime_settings_origin(base, code, "", None)` 清空 `settings_origin`/`settings_port`；
  - `run_settings_process` 正常退出、ready 写入失败、serve 错误、bind/其他链接生成后的错误返回均走同一 guard；原函数末尾的手写清理删除，避免两份清理逻辑。
- `src/server/settings_ui/global.rs::run_global_settings_process` 复用同一 guard：生成链接后创建；绑定端口失败、ready 写失败、serve 退出均撤销 `global-settings/settings-link.toml` 并删除 ready/stop/temp；原手写退出清理删除。
- `src/main.rs::write_ready_error`（lead 授权）：`write_atomic` 写 `ERROR:` 失败后追加 `let _ = std::fs::remove_file(fsutil::atomic_temp_path(ready_file));`，避免 error 路径再留 `.toml.tmp`。
- 进程内 guard 的 drop 顺序：`_cleanup` 先于 `_process_lock` 释放，所以先完成清理再移除进程锁文件。
- 未改 `fsutil::write_atomic` 的通用语义：既有测试明确要求失败 rename 时保留 `.tmp` 由调用方清理（`set_02_global_save_transaction.rs:241`「failed rename leaves plugins.toml.tmp for the caller to clean」、`set_01` 原子写失败用例），因此只在本调用点清理，不破坏其他事务的重试/回滚语义。

### 清理矩阵（失败/退出路径）

| 失败点 | 链接 | record origin/port | ready/stop | `.settings.toml.tmp` | 进程锁 |
|---|---|---|---|---|---|
| 进程锁被占 / 记录缺失 / prepare 失败（链接生成前） | 不生成 | 不变 | 由 launcher 的 ERROR 处理 | error 写成功时无残留；error 写失败由 `write_ready_error` 清理 | 未持有/已释放 |
| 链接生成后、ready 写入失败 | revoke_if_hash | 清空 | 删除 | guard + `write_ready_error` 清理 | 释放删除 |
| 链接生成后、serve 返回错误 | revoke_if_hash | 清空 | 删除 | guard 清理 | 释放删除 |
| 正常停止（stop/TTL/重启/主进程退出） | revoke_if_hash | 清空 | 删除 | guard 清理 | 释放删除 |
| 全局设置进程绑定端口失败/ready 失败/停止 | revoke_if_hash | 不适用 | 删除 | guard + `write_ready_error` 清理 | 释放删除 |
| 父进程等待 ready 5s 超时后 `child.kill()` | 子进程被 SIGKILL，无法执行 Drop；超时通常发生在链接生成前的准备阶段（无链接/origin 生成） | 同左 | 父进程删除 ready | 同左 | 可能残留直到下次清理 |

### 测试

- 新增 `tests/unit/settings/page/process_ready_cleanup.rs`（4 个测试；注册于 `tests/unit/settings/page.rs`）：
  1. `run_unit_settings_ready_failure_cleans_every_startup_artifact`：ready 路径为目录，直接调用 `run_settings_process`；断言返回错误含「无法写入设置就绪文件」、无 `settings-link.toml`、无 ready temp、无 stop、无进程锁、运行记录 `settings_origin=""`/`settings_port=None`（原记录预置旧 origin，验证被清空）。
  2. `global_settings_ready_failure_cleans_link_and_ready_temp`：全局进程同构造；断言无 `global-settings/settings-link.toml`、无 ready temp、无 stop/进程锁。
  3. `settings_serve_child_ready_failure_leaves_no_ready_temp_or_stale_state`：真实 debug 二进制 `__settings-serve <code> --ready-file <dir>`，测试进程持有主实例文件锁；断言子进程非零退出、stderr 含「无法写入设置就绪文件」、无链接、无 `.settings.toml.tmp`（覆盖 `main.rs::write_ready_error`）、origin 清空、无 stop/进程锁。
  4. `global_settings_serve_child_ready_failure_leaves_no_ready_temp_or_link`：真实 debug 二进制 `__settings-serve-global --ready-file <dir>`；断言非零退出、无全局链接、无 ready temp、无 stop/进程锁。
  - 前两个库级测试在 guard 之前红灯（`stale settings link left behind`），修复后通过；第 3 个测试覆盖 `main.rs` 修复后的完整 CLI 错误写路径（修复前 `write_ready_error` 会再留 `.settings.toml.tmp`）。
- `tests/integration/runtime/_ops-run07.mjs` 早退场景（既有 blocked ready 目录构造）新增断言：无 `settings-link.toml`、无 `run/<code>.settings.toml.tmp`、`readUnitRecord` 的 `settings_origin=""`/`settings_port=null`、`instances --json` 的 `settings_started=false`。
- `tests/integration/runtime/_ops-run08.mjs` 新增「blocked ready 路径」失败场景：`settings-link --global` 退出 1 且 stderr 含「全局设置页进程已退出」，无链接、无 `.settings.toml.tmp`、无 stop/进程锁，阻塞目录保留（场景末尾 `rm` 清理）。
- 规范：`docs/features/runtime/ops/RUN-07.md`（行为/矩阵/验证/已知边界）、`RUN-08.md`（行为/矩阵/验证/已知边界）同步启动失败清理与自动化说明；`SET-10.md` 实现入口提到 `process.rs` 启动失败清理。

## 4. W2-SET02-TIMING：formatter 身份探测预算评估

### 现象与根因

- SET-02 在并行编译/全量高负载下，旧 revision/回滚用例偶发 400 而非 409/500：`formatter_validate` 对上传的 shell 探针脚本按每格 2 秒总预算执行 `--version`→`--help`→`-h`；CPU 争用下真实脚本启动/执行可能超过 2 秒，超时被归类为「不是该格式化器」(400)，发生在 revision 检查（409）和提交（500）之前。
- 复跑可恢复，确认是负载敏感而非确定性逻辑错误。

### 方案评估

| 方案 | 评估 | 结论 |
|---|---|---|
| 提高单格探测预算 | 直接覆盖高负载下首次启动慢的真实工具；保持超时上界；实现最小、无 API/模板变化 | **采用：2s → 5s** |
| 降低探测并发（4→2/3） | 单次保存最坏耗时从 3 轮增到 5/3 轮（20s+）；SET-02 一次只探测 1 格，外部编译负载才是根因，降并发帮助有限 | 不采用，保持 4 |
| 测试侧移除真实探测依赖（改用不存在的服务器路径/预置工具等） | 会削弱「有效上传 + 旧 revision 仍先通过身份校验」与「上传后提交失败回滚」的真实边界覆盖；且这些用例需要真实探针脚本 | 不采用，保留真实脚本探测；通过预算修复 |
| 将超时视为通过/重试 | 会放松错误程序/挂起程序的安全校验 | 不采用 |

### 决策与影响

- `src/plugin/identity.rs`：`PROBE_BUDGET` 2s → 5s，并在常量注释记录：5 秒覆盖高负载下较慢的真实首次调用、挂起程序仍有界；9 格 × 并发 4 = 最坏 3 轮共 15 秒；正常探测毫秒级。
- 安全/性能：超时、无法启动、非零退出无工具名仍返回 false；单次保存最多 9 格/4 并发不变；最坏等待由约 6 秒增至 15 秒，前端有流式进度/等待行。
- 未改 `codes`/文案/表单协议/并发常量；未新增定时敏感单元测试（避免把负载耦合引入单测）；SET-02 集成断言未改。
- 规范：`SET-06.md` 两处 2 秒→5 秒、最坏 6 秒→15 秒并记录理由；`PLG-10.md` 上传语义补「每格总预算 5 秒（最多 4 并发，9 格最坏 3 轮共 15 秒）」。
- **待 lead 同步**：`docs/architecture.md:43` 仍写「并发 4、单格 2 秒」；`tests/check-source-contracts.mjs` 未锁定该常量（共享脚本不在本次范围）；`SET-09`/设置帮助文案未涉及探测时长（无用户可见文案改动，无需审核）。

## 5. 改动文件（本次实际接触）

生产：
- `src/server/settings_ui/editor.rs`（D2）
- `src/server/settings_ui/form.rs`（D7 prune）
- `src/server/settings_ui/save.rs`（D7 调用）
- `src/server/settings_ui.rs`（导出更名）
- `src/server/settings_ui/process.rs`（W2 启动清理 guard）
- `src/server/settings_ui/global.rs`（W2 全局进程复用 guard）
- `src/plugin/identity.rs`（仅 `PROBE_BUDGET` 常量/注释；该文件其余 diff 属 A5a 既有改动）
- `src/main.rs`（`write_ready_error` 清理 temp；lead 授权）

测试：
- `tests/unit/settings/page/set10.rs`（D2/D7 新断言与 2 个新测试）
- `tests/unit/settings/page/process_ready_cleanup.rs`（新增，4 测试）
- `tests/unit/settings/page.rs`（注册新模块）
- `tests/integration/settings/_page-set10.mjs`（D2 新流程 + D7 断言）
- `tests/integration/runtime/_ops-run07.mjs`（早退清理断言；lead 授权）
- `tests/integration/runtime/_ops-run08.mjs`（blocked ready 失败场景；lead 授权）

文档：
- `docs/features/settings/page/SET-10.md`
- `docs/features/settings/page/SET-05.md`（TLS 基线口径）
- `docs/features/settings/page/SET-06.md`
- `docs/features/plugins/format/PLG-10.md`
- `docs/features/runtime/ops/RUN-07.md`、`RUN-08.md`（lead 授权）

## 6. 验证记录

- `cargo check --all-targets --locked`：通过（在 clippy/测试前执行，无 warning）。
- `cargo clippy --all-targets --locked -- -D warnings`：通过（最终状态）。
- `cargo fmt --all --check`：通过（最终全仓无 diff；本次 `rustfmt` 覆盖所有改动的 Rust 文件）。
- `cargo test --locked --test unit_settings`：**74 passed / 0 failed / 1 ignored**（75 项：任务开始时既有 69 项（68 passed / 1 ignored，含 A2 的 5 个 overlay 测试）+ 本次新增 6 项（D2 1、D7 外部文件安全 1、启动清理库级 2、child CLI 2）；ignored 为既有 `helper_project_dirs_fallback`）。
- 回归（本次相关）：`cargo test --locked --test unit_runtime --test unit_plugins`：runtime **85 passed**、plugins **65 passed**（0 failed）。
- `node tests/check-source-contracts.mjs`：OK（471 checks）。
- `node tests/check-code-standards.mjs`：ok（生产文件 170、测试文件 271、生产函数 2278，超限 0）。
- `node tests/check-feature-map.mjs`：OK（13 categories / 21 subcategories / 93 features / 1596 branch rows / 93 integration scenarios；RUN-08 新增失败分支行 +1）。
- `node tests/check-doc-links.mjs`：OK（2439 checked）。
- JS 语法：`node --check` 通过 `_page-set10.mjs`、`_ops-run07.mjs`、`_ops-run08.mjs`。
- **未运行**（按 lead 要求）：`cargo build --release --locked`、`tests/run-all.sh`、任何功能集成（含 RUN-07/08、SET-10）。集成断言由 lead 统一重建后验证。

## 7. 需 lead 同步/复核

1. `docs/architecture.md:43`：`并发 4、单格 2 秒` → `并发 4、单格 5 秒`（并建议补 `SettingsStartupCleanup` 失败清理一句，可选）。
2. `docs/testing/**`、`CHANGELOG.md`、`AGENTS.md` 的测试/断言/分支行总数需按 lead 全量重跑结果更新：
   - Rust 测试数变化（unit_settings 74 passed/1 ignored；新增 6 个 Rust 测试）。
   - `SET-10` 集成场景断言数变化：原 observed boundary（重播 TLS/重新启用 HTTPS）被新的待移除 + 重启回 HTTP 流程替换，并新增重新建立 HTTPS 以保留同进程清除路径的步骤；断言总数需以 lead 重跑为准。
   - `RUN-07`/`RUN-08` 集成新增断言；feature-map 分支行 1595→1596（RUN-08 新行）。
3. `tests/fixtures/runtime/ops/RUN-07/README.md:13`：可补「提前退出后无链接/origin/temp」说明（夹具目录未在本次授权范围，未改）。
4. `tests/fixtures/settings/page/SET-10/README.md`：未含 observed boundary；未改。另发现该 README 有一句遗留的「设置链接为 `https://` 且 Cookie 带 `Secure`」与当前 SET-10 规范/实现（设置链接始终回环 HTTP）不符，建议 lead 一并校正（非本次 D2/D7 引入，未扩范围）。
5. `docs/testing/reports/**`、`docs/testing/evidence/**` 的 Wave 3 证据/报告由 lead 汇总（本任务未改）。
6. `tests/fixtures/plugins/format/PLG-10/README.md` / fixtures README 未提及探测时长，无需改。

## 8. 残留与注意

1. **D2 范围**：只对 TLS 字段强制 stored 权威（含 `None`）；其他标量仍按 A2 `effective_from_stored`（stored `Some` 覆盖、`None` 保留运行值）。若后续其他字段需要显式清除语义，可按同模式扩展；当前 `SET-10`/`SET-05` 文档已限定为 TLS。
2. **D7 受管文件判定**：与 `is_uploaded_tls_path` 一致，按精确路径 `instance/tls/cert.pem`/`key.pem` 判定受管；外部文件即使位于 `tls/` 目录内但文件名不同不会被删除（已测）；若用户手动把路径指向 `tls/cert.pem`/`key.pem`，该文件按受管文件处理（与现有「已上传」识别一致）。
3. **W2-READY-FAIL**：
   - RAII guard 只在可展开（unwind）的返回路径执行；父进程 5 秒超时后 `child.kill()`（SIGKILL）不执行子进程 Drop。超时通常发生在链接生成前的 `prepare_settings_run`（插件加载等），因此通常无链接/origin；极端窗口下若已生成链接后被强杀，仍可能残留，父进程当前不清理（`main.rs` 父侧仅按本次授权改 `write_ready_error`）。
   - `settings_link::generate_at_path` 自身失败可能遗留 `settings-link.toml.tmp`、`update_runtime_settings_origin` 写失败可能遗留 record 的 `.toml.tmp`（与本次列出的残留不同，`cleanup_stale_runtime` 后续会清理 `.tmp`），未扩大处理范围。
   - 运行单元 `generate_at_path` 后若 `update_runtime_settings_origin` 失败（错误被忽略）仍会继续 ready/serve；与既有行为一致。
4. **W2-SET02-TIMING**：5 秒仍是有限预算；在极端持续高负载下单个探针仍可能超时（概率显著降低），且最坏保存等待增至 15 秒。未在测试中模拟重负载验证；建议 lead 全量重跑时关注 SET-02/SET-06/PLG-10 是否仍偶发；若仍偶发，可考虑进一步调大或把探针超时与错误分类解耦（需产品决策）。
5. **SET-02 测试时延依赖**：未改为 mock/跳过探针，保留真实脚本身份校验边界；本次仅通过提高预算处理。
6. 本次未修改 `web/src`、共享 check 脚本、`CHANGELOG.md`、`docs/testing/**`、`SET-04`（另一代理）、其他域文档（除 lead 授权的 RUN-07/RUN-08）；未 commit/push。
7. 集成测试修改尚未运行；lead 统一 `cargo build --release` + 全量/集成前请确认 `RUN-07` 早退新断言与 `RUN-08` 阻塞 ready 场景在真实二进制下时序（父进程检测子进程退出、`instances --json` 列表字段名 `unit`/`settings_started` 沿用既有断言写法）。
