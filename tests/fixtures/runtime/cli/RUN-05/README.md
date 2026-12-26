# RUN-05 · 运行锁、单实例与陈旧运行时清理

夹具 root 仅含 `hello.md`。运行记录、锁文件、`.tmp`、孤儿 `.link.toml`、损坏 TOML 与多进程竞争均在临时配置目录动态生成。

## 覆盖内容

- `RunUnitLock` 与 `InstanceLock` 的互斥、释放、锁文件是否保留。
- 两个真实进程同时启动同一单元；`run.lock` 被外部进程持有时的错误。
- SIGKILL 崩溃后运行记录的陈旧状态，以及下次 `run`/`instances` 清理。
- `cleanup_stale_runtime`：死记录与其锁、坏 TOML、`.tmp`、旧 `.link.toml` 与伴生 `.link.lock` 清理；live 记录与 live link 保留；无配对 link 的孤儿 `.lock` 保留。
- 运行码格式（8 位、去掉易混字符）、唯一性、记录字段与文件名一致性。
- 重启请求清理：live code 的 `*.restart.toml` 保留、dead code 的请求删除；`list_live_instances` 跳过 `*.restart.toml`。
- 旧运行记录中的 `html_port`/`trusted`/`security_level` 字段被忽略但仍可读取。

## 运行

```bash
node tests/run-feature.mjs RUN-05
cargo test --test unit_runtime run_05_runtime_locks
```

规范：[`docs/features/runtime/cli/RUN-05.md`](../../../../../docs/features/runtime/cli/RUN-05.md)。
