# RUN-10 · instances 输出

本夹具只提供最小可浏览 root。`mirador instances` 依赖的是运行期配置目录里的在线运行记录，因此集成场景会用本夹具的 `root/` 启动真实二进制，并在临时 `MIRADOR_CONFIG_DIR` 下生成实例、设置链接与运行记录；夹具目录本身不保存动态运行状态。

## 覆盖内容

- TTY 宽度 160 / 80 / 60 / 40 下的五字段表格、换行与极窄堆叠。
- 设置页未启动时只显示「未启动」，不出现命令、下一步或截断提示。
- 非 TTY TSV 与 `--json` 的脚本兼容字段。
- 在线多实例与空列表。

## 运行

```bash
node tests/run-feature.mjs RUN-10
cargo test --test unit_runtime run_10_instances_output
```

规范：[`docs/features/runtime/ops/RUN-10.md`](../../../../../docs/features/runtime/ops/RUN-10.md)。
