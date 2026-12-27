# 2026-12-28 PLG-07 系统格式化器瞬态启动失败修复

## 1. 问题

PR #279（`docs: 移除已取消的忽略文件夹设置引用`，仅文档与注释改动）在 Ubuntu CI 的 `Unit and integration tests` 步骤失败：

- `unit_plugins`：`format::plg_07_format_contract_errors::fallback_does_not_retry_output_timeout_or_unavailable` 失败（`tests/unit/plugins/format/plg_07_format_contract_errors.rs:397`）：`left: "unavailable"`, `right: "output"`；
- 同一次 CI 的 Windows job 通过；本地 macOS 多轮全量此前均为通过；失败 PR 不含生产代码/断言变更，判定为既有偶发。

## 2. 复现与根因

1. 第 397 行断言的是 `overflow` 脚本（输出 9 字节，上限 8）应返回 `output`；实际返回 `unavailable`。`unavailable` 来自 `run_system_formatter` 的 `command.spawn()` 失败映射（错误被统一归类为不可启动），并非格式化内容或 fallback 逻辑。
2. 在 `ubuntu:24.04` 容器中验证：当脚本文件保持写打开时执行，Linux 返回 `bash: /tmp/t.sh: /bin/sh: bad interpreter: Text file busy`（`ETXTBSY`）；关闭写 fd 后立即成功。证据见 [`../evidence/2026-12-28/plg07-startup-retry/linux-etxtbsy.txt`](../evidence/2026-12-28/plg07-startup-retry/linux-etxtbsy.txt)。
3. 该测试先 `write_script` 写入并 `chmod` 脚本，再立即 `execute_format_provider` 执行；测试并行运行时，其他测试线程的 fork 可能在脚本仍被写入的窗口继承可写 fd（`O_CLOEXEC` 只在对方 exec 时关闭），导致本测试的 spawn 命中 `ETXTBSY`。Linux 独占场景，macOS 允许执行仍打开写入的文件，因此本地未复现。
4. 生产代码的 `fallback_args` 与错误分类没有错误：`unavailable` 不触发回退；问题在于把瞬态 `ETXTBSY` 直接当成永久不可用，导致测试偶发。

## 3. 修改

- `src/plugin/format.rs`：`run_system_formatter` 的 `command.spawn()` 对 `ExecutableFileBusy`、`Interrupted`、`WouldBlock` 最多重试 9 次 × 10ms；仍失败才返回 `unavailable`。`NotFound`/权限等其他启动错误不重试；`fallback_args` 重试规则、错误分类与产品文案不变。真实场景下格式化器更新/替换过程中被短暂占用时也更稳。
- `tests/unit/plugins/format/plg_07_format_contract_errors.rs`：新增 `formatter_output_survives_a_transiently_open_executable`（`#[cfg(unix)]`）——保持脚本写打开并启动格式化器，Linux 走 spawn 重试窗口，macOS 走直接成功路径，断言输出 `ok`。
- `docs/features/plugins/format/PLG-07.md`：已知边界记录瞬态 spawn 重试与测试覆盖；Rust 测试 526 → 527。

## 4. 验证

- 本地定向：`cargo test --locked --test unit_plugins format::plg_07` → **19 passed**（含新增测试）；`cargo clippy --all-targets --locked -- -D warnings`、`cargo fmt --all --check` 通过。
- 本地全量：`bash tests/run-all.sh` → **ALL LOCAL CHECKS PASSED**（`EXIT:0`）：Rust **527 passed / 1 ignored**；**88 features / 8647 assertions**；**1381** 分支行；源码契约 **465** 项；文档链接 **1665** 项；生产 **143** 文件 / 测试 **255** 文件 / 生产函数 **1950**，超限 0。
- CI：PR #279 修复后运行（Ubuntu 含新增 Linux 重试测试、Windows、msrv、baseline、audit、ci）全绿后合并；结果以 PR checks 为准。

## 5. 证据

- [`../evidence/2026-12-28/plg07-startup-retry/README.md`](../evidence/2026-12-28/plg07-startup-retry/README.md)
- [`linux-etxtbsy.txt`](../evidence/2026-12-28/plg07-startup-retry/linux-etxtbsy.txt)：容器复现、CI 失败摘录、修复后定向测试
- [`acceptance-summary.txt`](../evidence/2026-12-28/plg07-startup-retry/acceptance-summary.txt)：最终全量摘要
