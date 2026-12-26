# DLV-05 · 性能预算与测试基础设施

本夹具只提供最小 root；性能脚本自行生成大文件。场景验证新测试运行器、功能树/索引一致性和真实源码页性能预算。

## 覆盖分支

- `tests/run-feature.mjs --list` 与 `tests/feature-taxonomy.json` 的条目/ID 一致。
- 真实运行 `tests/perf-source.mjs`：100KB/1MB/10MB 文本与 1MB Rust 源码页预算。
- 夹具临时复制、按小类并行、场景结果汇总与失败判定由运行器与单元静态断言覆盖。
- 功能追踪门禁保证每个功能点的规范/夹具/单元/集成不缺失。

## 运行

```bash
node tests/run-feature.mjs DLV-05
cargo test --test unit_delivery dlv_05
node tests/perf-source.mjs
```

规范：[`docs/features/delivery/quality/DLV-05.md`](../../../../../docs/features/delivery/quality/DLV-05.md)。
