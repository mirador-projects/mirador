---
id: RUN-03
fixture: tests/fixtures/runtime/cli/RUN-03
unit: tests/unit_runtime.rs::cli::run_03_run_start
integration: tests/integration/runtime/cli.mjs
---

# RUN-03 run 启动、同名运行中与停止后重跑

## 行为

`run` 按固定顺序执行：解析参数 → 准备配置目录 → 校验运行单元名 → 若带 `--from` 且目标配置目录已存在则报「运行单元已存在：<名字>，不能从其他运行单元创建新的同名运行单元」→ 获取 `instances/<名字>/run.lock`（会创建目录）。锁被占用时先校验本次显式参数（大小、资源限制、host、显式 `--root`、显式 TLS 与已存另一半合并后的成对与证书加载）：非法参数退出 1，不打印运行地址；校验通过后再查同 `config_dir` 的在线运行记录：存在则打印「运行单元 <名字> 已在运行：主地址 <origin>」并退出 0；不存在则返回「运行单元 <名字> 已在运行」错误（退出 1）。随后如有 `--from` 复制配置，读取已存配置并应用显式参数，再查一次在线记录（竞态兜底）；然后解析 root、预览/导出上限、资源限制、TLS 成对与证书、生成生效配置并写回 `settings.toml`；再清理陈旧运行时、生成运行码、获取实例锁，最后启动服务器（绑定端口、写运行记录、打印 banner）。不再解析或写入 Trust/安全级别。

同名运行中再次 `run` 先校验本次显式参数：非法大小/限制/root/TLS 等退出 1（不写回、不打印运行地址、不新增记录）；合法参数退出 0、打印主地址，不写回新选项，不新增运行记录，也不占用新端口。`--from` 指向任何已存在的目标目录（包括正在运行或仅有残留 `run.lock` 的目录）都在获取锁之前失败。

停止后同名重跑会读取并写回新选项，重新生成运行码；旧运行记录与旧实例锁被清理，服务器在新端口/新配置上启动。锁被外部进程占用但没有在线运行记录时，重跑以「运行单元 <名字> 已在运行」失败且不改写配置；锁释放后重跑正常。两个进程同时启动同一单元时只有一个获得 `run.lock`；另一个要么看到已写入的在线记录而退出 0，要么在记录尚未写入时返回锁错误，两者都不会覆盖获胜进程的配置。

失败副作用：无效 root、非法大小、非法资源限制、TLS 参数不完整或证书加载失败都发生在写 `settings.toml` 之前（但 `instances/<名字>/run.lock` 已创建，且不产生 `trust.toml`）；主端口绑定也在写回之前完成，端口被占用时 `settings.toml` 不写入也不改写，运行记录不写入，主监听在失败时释放；换空闲端口重跑以默认配置（或本次显式参数）启动。已移除的 `--trust`/`--safe` 等选项在 clap 解析阶段就以退出码 2 拒绝，不创建配置目录。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 首次启动 | 新名字 + root + 空闲端口 | 写 settings（`[roots]`）与运行记录（code/profile/config_dir/settings_path/pid/`roots` 有序列表/`default_root`/main_origin/main_port/effective；不含 `root` 字段与 html_port/trusted/security_level），banner 无 html/safe/trust/security 行，HTTP 可访问 | 单元 + 集成 |
| 同名运行中 | 同名字再 `run`（不同 `--max-preview`/端口，合法或非法参数） | 合法参数退出 0，stdout「运行单元 <name> 已在运行：主地址 …」，settings 不变，仍只有一条运行记录；非法参数（如 `--max-preview abc`、`--archive-max-bytes 0`）退出 1 并报参数错误，不打印运行地址、不写回 | 单元 + 集成 |
| `--from` 目标已存在 | 已运行或未运行的目标名 | 退出 1，报「运行单元已存在：…不能从其他运行单元创建…」；目标配置不变 | 集成 |
| 锁被占用（无记录） | 外部进程持有 `run.lock` | 退出 1，stderr「运行单元 <name> 已在运行」；settings 不变 | 单元 + 集成 |
| 双进程竞态 | 同时启动两个同名单进程 | 仅一个存活并服务；另一个退出 0 提示或退出 1 锁错误；仅一条 live 记录；settings 与获胜者参数一致 | 单元 + 集成 |
| 停止后重跑 | 停主进程后同名字带新选项 | 写回新值、新运行码、旧记录被清理、新端口可访问 | 单元 + 集成 |
| 启动前置失败 | 无效 root/limits/TLS | 退出非 0；`run.lock` 存在；无 `settings.toml`、不产生 `trust.toml`；无运行记录 | 集成 |
| 端口冲突副作用 | 占用请求端口后 `run` | 退出 1 报端口占用；不写/不改写 settings、不产生 `trust.toml`；无运行记录；锁释放后可重跑（从默认配置或本次显式参数开始） | 集成 |
| 旧运行记录不兼容 | `run/<code>.toml` 仅含旧 `root` 字段（无 `roots`） | 解析失败被当作无效记录清理，不参与在线判定/同名运行中判断；新启动重建 `[[roots]]` 记录 | 单元 + 集成 |

## 验证映射

- 夹具：[`tests/fixtures/runtime/cli/RUN-03/README.md`](../../../../tests/fixtures/runtime/cli/RUN-03/README.md)。
- 单元测试：`tests/unit_runtime.rs::cli::run_03_run_start`（`tests/unit/runtime/cli/run_03_run_start.rs`），覆盖 `RunUnitLock` 冲突/释放、按名字发现在线记录、运行记录守卫写删、显式选项写回与旧值覆盖。
- 集成测试：`tests/integration/runtime/cli.mjs` 的 `RUN-03`，经真实二进制与真实进程验证首次启动、同名运行中（非法参数退出 1、合法参数退出 0）、锁竞争、双进程竞态、停止后重跑、旧单根运行记录清理（不参与同名运行中判断、重跑重建 `[[roots]]` 记录）及失败副作用。
- 实现入口：[`src/composition/entry.rs`](../../../../src/composition/entry.rs)（`run` 流程、`report_running_run_unit`）、[`src/runtime/instance.rs`](../../../../src/runtime/instance.rs)（`RunUnitLock`、`InstanceLock`、`write_runtime`、`find_live_run_unit`）、[`src/composition/boot.rs`](../../../../src/composition/boot.rs)（绑定、运行记录、banner）、[`src/domain/settings/store.rs`](../../../../src/domain/settings/store.rs)（写回）。

## 行为边界

- 端口绑定先于 `settings.toml` 写回：端口冲突失败后 `settings.toml` 不存在或保持原内容；后续重跑不会沿用本次失败启动的选项。
- `run.lock` 文件在设计上不删除（避免 inode 竞争）；普通启动失败释放后文件仍在 `instances/<名字>/`。外部进程持有的锁与在线记录不同：无记录时返回错误而非退出 0；同名运行中的显式参数已在锁失败分支校验，合法/已存配置仍不写回。
- 同名运行中的第二次 `run` 不写回配置，但会在报告运行中之前校验本次显式参数（含 `--root`、大小/限制、TLS 成对与证书）；`--from` 的目标存在检查发生在锁与写回之前。
- 双进程竞态的失败信息取决于时序：先写运行记录则第二条返回退出 0；否则返回「运行单元 <name> 已在运行」。
- 运行单元在 `settings.toml` 写回后、运行记录写入前崩溃会留下已保存配置与陈旧 `run.lock`（锁由 OS 释放）；下次启动会清理陈旧运行记录。
- 运行记录字段由单 `root` 改为 `[[roots]]` 有序列表（`RuntimeRecord.roots: RootSet`），旧记录不兼容、被视为无效记录清理（见 RUN-11/RUN-05）；升级前应先停止旧实例：旧记录不会被识别为在线记录，并会在启动清理时删除。运行记录的在线判定仍按 `lock_path` 是否被持有进行。
