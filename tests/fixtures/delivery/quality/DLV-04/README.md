# DLV-04 · 工程门禁与依赖审计

本夹具只提供最小 root。工程门禁在真实仓库文件上运行，本场景验证本地/CI 接线、快速门禁通过与旧路径清理。

## 覆盖分支

- 真实运行 typecheck、`cargo fmt --check`、功能追踪、文档链接、文档引用漂移、代码规模门禁。
- clippy、`cargo audit`、`cargo deny`、产物冒烟在 run-all/CI 中的接线与配置检查；文档引用漂移门禁在 run-all 与 CI（Linux/docs）中的接线。
- `tests/run-all.sh` 固定日志：默认写入 `.logs/run-all.log`，支持 `MIRADOR_RUN_ALL_LOG` 覆盖；`.gitignore` 排除 `/.logs/`，证据目录不写入日志。
- 旧文档/旧测试路径不再被 run-all、CI 或门禁脚本引用。

## 运行

```bash
node tests/run-feature.mjs DLV-04
cargo test --test unit_delivery dlv_04
```

完整本地门禁（含 clippy/audit/deny/产物冒烟）用 `bash tests/run-all.sh`。

规范：[`docs/features/delivery/quality/DLV-04.md`](../../../../../docs/features/delivery/quality/DLV-04.md)。
