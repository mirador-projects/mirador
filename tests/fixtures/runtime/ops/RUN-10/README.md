# RUN-10 · instances 输出

本夹具只提供最小可浏览 root。`mirador instances` 依赖的是运行期配置目录里的在线运行记录，因此集成场景会用本夹具的 `root/` 启动真实二进制，并在临时 `MIRADOR_CONFIG_DIR` 下生成实例、设置链接与运行记录；夹具目录本身不保存动态运行状态。

## 覆盖内容

- TTY 宽度 160 / 120 / 80 / 60 / 46 / 45 / 40 下的五字段表格、换行与极窄堆叠；46 列表格/堆叠边界与 40–45 堆叠、低于 40 列钳制到 40。
- 无效或缺失 `COLUMNS` 时按终端 ioctl/100 列默认回退渲染表格（真实 PTY）。
- 设置页未启动时只显示「未启动」，不出现命令、下一步或截断提示。
- 非 TTY TSV 与 `--json` 的脚本兼容字段。
- 在线多实例与空列表；多根实例的宽终端 TTY 根目录列（`2 个根：设计、文档`）与多根 JSON 字段。

## 运行

```bash
node tests/run-feature.mjs RUN-10
cargo test --test unit_runtime run_10_instances_output
```

规范：[`docs/features/runtime/ops/RUN-10.md`](../../../../../docs/features/runtime/ops/RUN-10.md)。
