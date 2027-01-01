---
id: RUN-05
fixture: tests/fixtures/runtime/cli/RUN-05
unit: tests/unit_runtime.rs::cli::run_05_runtime_locks
integration: tests/integration/runtime/cli.mjs
---

# RUN-05 运行锁、单实例与陈旧运行时清理

## 行为

单实例由两类 OS 文件锁保证：

- `RunUnitLock`：`<配置目录>/instances/<名字>/run.lock`，获取前创建运行单元目录；立即锁失败报「运行单元 <名字> 已在运行」。释放时**不删除**锁文件（避免新进程锁到新 inode），释放后重获取成功。`runtime_lock_held(path)` 以立即锁探测是否被持有。
- `InstanceLock`：`<配置目录>/run/locks/<code>.lock`，立即锁失败报「运行进程 <code> 的锁已被占用，请重试」；释放（`Drop`）时删除锁文件。运行单元锁被占用但没有在线记录时，`run` 以 `RunUnitLock` 错误退出 1；存在在线记录时退出 0 并打印主地址（见 RUN-03）。

运行记录写在 `<配置目录>/run/<code>.toml`（原子写、私有权限），`write_runtime` 返回的 `RuntimeFileGuard` 在正常退出时删除该文件。记录字段包含运行码、运行单元、PID、启动时间、`roots`（`[[roots]]` 有序列表，每项 `name`/`path`，替代旧单 `root`）、`default_root`（启动 cwd）、配置目录/设置路径、锁路径与主 origin/主端口；`html_port`、`trusted`、`security_level` 已移除，旧记录中残留的这些键在解析时被忽略。旧单根记录只有 `root`、没有 `roots`，不兼容：无法解析为 `RuntimeRecord`，按无效记录由清理逻辑删除（见 RUN-11）。运行码由 `generate_code` 生成：8 位、字符集 `abcdefghjkmnpqrstuvwxyz23456789`（去掉 `i`/`l`/`o`/`0`/`1`），循环直到 `run/<code>.toml` 不存在。

`read_runtime_record(base, code)` 要求：code 长度 6–16 且只含小写字母/数字；`run/<code>.toml` 可读且可解析；记录内 `code` 与文件名 code 一致；记录的 `lock_path` 当前被持有。否则返回 `None`；若记录已解析但锁未持有，会删除该运行记录与其 `lock_path` 文件。`read_runtime_record_unchecked` 只做 code 格式与解析，不检查锁。`list_live_instances` 先调用 `cleanup_stale_runtime`，跳过 `*.link.toml` 与 `*.restart.toml`，只保留锁仍被持有的记录，移除死记录及其锁，并按 `started_unix` 升序、`code` 升序排序。`find_live_run_unit(base, name)` 按 canonical 后的 `config_dir` 匹配在线记录。运行单元设置进程在 `run/<settings-key>.settings.origin` 记录当前设置 origin/端口；`list_live_instances` 在稳定设置进程锁被持有时读取该文件填入 `settings_origin`/`settings_port`，设置进程不在时清空陈旧来源并删除陈旧 origin 文件（同时写回运行记录）；`cleanup_stale_runtime` 也会删除锁已不持有的 `*.settings.origin`。

`cleanup_stale_runtime` 扫描 `run/`：删除任何 `*.tmp`；第一遍先跳过 `*.restart.toml`，对不是 `*.link.toml` 的其余 `*.toml` 尝试解析为 `RuntimeRecord`：解析成功且锁被持有则记入 live codes；解析成功但锁未持有则删除记录与记录中的 `lock_path`；解析失败（含缺 `roots` 的旧单根记录与坏 TOML）则删除该文件。随后扫描：`*.restart.toml` 按文件名 code 对照 live codes——live code 的待处理重启请求**保留**，dead code（包括重启后的旧运行码）的请求删除；`*.link.toml` 若去掉 `.link.toml` 后缀的 code 不在 live codes 中，删除 `path.with_extension("lock")` 对应的 `run/<code>.link.lock` 与该 link 文件；live code 的 link 文件保留。没有配对 `.link.toml` 的孤儿 `<code>.lock`（以及 `run/<code>.lock`）不在清理范围；`.settings.stop`/`.settings.ready` 不在此函数清理。

崩溃场景：主进程被 SIGKILL 时 `RuntimeFileGuard` 不运行，`run/<code>.toml` 与 `run/locks/<code>.lock` 文件保留，但 OS 释放文件锁；下次 `run` 在启动前清理陈旧记录与锁并生成新 code，`instances`/`list_live_instances` 也会顺手清理。`instances` 的输出与 `list_live_instances` 一致（见 RUN-10）。

当前模型没有独立的“browser 记录”类型；旧式浏览器/链接记录体现为 `run/<code>.link.toml`（及伴生 `run/<code>.lock`），由上述孤儿清理覆盖。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 运行单元锁互斥 | 同一单元第二次获取 `RunUnitLock` | 报「运行单元 x 已在运行」；释放后可重获取；`run.lock` 保留 | 单元 + 集成 |
| 实例锁互斥 | 同一 code 第二次获取 `InstanceLock` | 报锁占用；释放删除锁文件；可重获取 | 单元 |
| 双进程同名单实例 | 两个进程同时 `run` 同一单元 | 仅一个存活，另一个退出 0 提示或锁错误；只有一个 live 记录 | 集成（RUN-03） |
| 外部持锁 | 另一进程持有 `run.lock` 且无 live 记录 | `run` 退出 1 并报单元已在运行；配置不变 | 集成 |
| 记录格式与锁 | 有效 code + 持锁；无效长度/大写/符号 code；文件名与记录 code 不一致；锁未持有 | 仅有效且持锁时返回记录；无效 code 返回 None；不一致返回 None；死记录被删除 | 单元 |
| 旧记录字段 | 旧 `run/<code>.toml` 含 `html_port`/`trusted`/`security_level` 且仍有 `[[roots]]` | 仍可解析为记录，未知键忽略；按锁判定 live | 单元 |
| 旧单根记录 | `run/<code>.toml` 只有旧 `root` 字段、无 `roots` | 解析失败，被当作无效记录删除；不参与 live 判定与 `instances` 列表；新实例启动重建新记录 | 单元（RUN-11）+ 集成（RUN-05/RUN-03） |
| 崩溃恢复 | SIGKILL 后记录与锁文件残留 | 下次 `run` 清理旧记录/旧锁并生成新 code 启动；`instances` 不列出死记录 | 单元 + 集成 |
| 陈旧清理 | 死记录、坏 TOML、`.tmp`、孤儿 `.link.toml` + `.link.lock`、live 记录 + live link | 前者全部删除；live 记录与 live link 保留；无配对 link 的孤儿 `.lock` 保留 | 单元 + 集成 |
| settings origin 对账 | 设置进程运行中（含停止态打开设置页后主实例才启动）或异常退出/崩溃 | 持有稳定设置锁时 `instances` 报告 origin 文件中的 `settings_origin`/`settings_port` 并写回记录；无锁或记录陈旧时清空字段、删除陈旧 origin 文件；`cleanup_stale_runtime` 清理死 origin 文件 | 单元 + 集成（RUN-07） |
| 排序与发现 | 多条 live 记录不同 `started_unix`/code；`find_live_run_unit` | 按启动时间再 code 排序；按 canonical config_dir 匹配；无效名字返回 None | 单元 |
| 运行码格式 | 多进程运行 | 8 位且字符集无 `i/l/o/0/1`；与现有 `run/<code>.toml` 不冲突；不同单元不同 code | 单元 + 集成 |
| 重启请求清理 | live code 与 dead code 各自的 `run/<code>.restart.toml`，随后调用清理或 `instances` | live code 的请求保留到主进程消费；dead/旧 code 的请求删除；code 停止 live 后其请求被清理 | 单元 + 集成（dead/旧 code 清理见 RUN-05；live 保留与消费见 RUN-09） |

## 验证映射

- 夹具：[`tests/fixtures/runtime/cli/RUN-05/README.md`](../../../../tests/fixtures/runtime/cli/RUN-05/README.md)。
- 单元测试：`tests/unit_runtime.rs::cli::run_05_runtime_locks`（`tests/unit/runtime/cli/run_05_runtime_locks.rs`），覆盖两类锁、`[[roots]]` 记录读取与清理、排序/发现、运行码字符集、重启请求往返与 live/dead 清理；旧 `root` 记录拒绝与清理由 RUN-11 单元覆盖。
- 集成测试：`tests/integration/runtime/cli.mjs` 的 `RUN-05`，经真实进程验证同名单实例、崩溃恢复、外部持锁、陈旧文件清理（含旧单根运行记录）与运行码格式；旧 `html_port`/`trusted`/`security_level` 记录的兼容读取由 RUN-03 单元覆盖，双进程竞态见 RUN-03。
- 实现入口：[`src/runtime/instance.rs`](../../../../src/runtime/instance.rs)（`RunUnitLock`、`InstanceLock`、`cleanup_stale_runtime`、`read_runtime_record`、`list_live_instances`、`generate_code`、`find_live_run_unit`）、[`src/core/fsutil.rs`](../../../../src/core/fsutil.rs)（锁与原子写）。

## 行为边界

- **重启请求清理依赖 live 判定**：`cleanup_stale_runtime` 保留 live code 的 `*.restart.toml`，删除不再 live 的 code 的请求；因此只要当前主进程的运行记录存在且实例锁被持有，`instances`/其他 `run` 触发的清理不会吞掉待处理重启请求。若运行记录缺失或已失效（例如主进程异常退出），其请求会被视为陈旧文件清理。
- `cleanup_stale_runtime` 对孤儿 link 的伴生清理使用 `path.with_extension("lock")`，即删除 `run/<code>.link.lock` 而不是 `run/<code>.lock`；没有配对 `.link.toml` 的孤儿 `.lock` 不清理，也不清理 `*.settings.stop`/`*.settings.ready`/`*.settings.lock` 或 `instances/<name>/settings-link.toml`；锁已不持有的 `*.settings.origin` 会被删除。
- 产品不提供停止子命令（非目标）：停止通过退出信号、设置停止文件（`run/<settings-key>.settings.stop` / `run/global-settings.settings.stop`）与锁协议完成；这是产品行为边界，不新增 `stop` 命令。
- `list_live_instances` 不校验文件名与记录内 `code` 是否一致；`read_runtime_record` 会校验。记录指向的 `lock_path` 可以是配置目录之外的任意路径，清理时会据此删除该文件（记录来自本机可信配置）。
- 锁是 OS 咨询锁；同一进程内多个 `File` 句柄同样互斥。运行单元锁文件永不删除属于设计取舍；释放后 `run.lock` 仍存在。
- `RuntimeFileGuard` 只在正常退出/函数返回时删除记录；SIGKILL 后记录保留到下一次清理。运行记录格式损坏、缺失 `lock_path`、旧单根 `root` 记录（缺 `roots`）等都会被清理删除。升级前应停止旧实例，旧记录不被兼容读取。
