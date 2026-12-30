# RUN-03 · run 启动、同名运行中与停止后重跑

夹具 root 仅含 `hello.md`。真实运行单元、运行记录、锁文件、旧单根运行记录与端口均在临时配置目录中动态生成。

## 覆盖内容

- 首次 `run` 启动、运行记录字段、banner 与 `settings.toml` 落盘。
- 同名运行中再次 `run`：退出 0、打印主地址、不覆盖配置、不新增记录；`--from` 目标已存在时非 0。
- 同名运行中携带非法选项（如 `--max-preview abc`、`--archive-max-bytes 0`）仍直接报告运行中，不校验参数、不改写配置。
- 运行锁被占用但没有在线记录时返回「运行单元 x 已在运行」错误；释放后可重跑。
- 两个进程同时启动同一运行单元的竞态：只有一个存活，另一个退出 0 提示或返回锁错误。
- 停止后同名重跑写回新选项、换发运行码并清理旧记录；旧单根运行记录（只有 `root`）被清理且不阻止同名重跑。
- 启动失败（无效 root/限制/TLS 与端口冲突）的副作用与写入顺序。

## 运行

```bash
node tests/run-feature.mjs RUN-03
cargo test --test unit_runtime run_03_run_start
```

规范：[`docs/features/runtime/cli/RUN-03.md`](../../../../../docs/features/runtime/cli/RUN-03.md)。
