# DLV-05 · 性能预算与测试基础设施

本夹具只提供最小 root；性能脚本自行生成大文件。场景验证新测试运行器、功能树/索引一致性和真实源码页性能预算。

## 覆盖分支

- `tests/run-feature.mjs --list` 与 `tests/feature-taxonomy.json` 的条目/ID 一致。
- 真实运行 `tests/perf-source.mjs`：100KB/1MB/10MB 文本与 1MB Rust 源码页预算。
- 夹具隔离/临时复制清理、过滤与跨模块 `--jobs 2`、零断言/崩溃/缺 summary 失败判定：把 `run-feature.mjs` 与整棵 `tests/support/`（`harness.mjs` 门面、拆分模块与 `runtime-contract.mjs`/`layout.mjs`）复制到临时目录配合成场景真实运行（不改仓库集成目录），并由单元静态断言固定关键约定。
- 缺 Chrome 与缺 Expect 时不静默跳过：分别以不存在的 `CHROME` 路径与剥离 `PATH` 真实运行探针，运行器 / PTY 断言显式失败。
- 功能追踪门禁保证每个功能点的规范/夹具/单元/集成不缺失。

## 运行

```bash
node tests/run-feature.mjs DLV-05
cargo test --test unit_delivery dlv_05
node tests/perf-source.mjs
```

规范：[`docs/features/delivery/quality/DLV-05.md`](../../../../../docs/features/delivery/quality/DLV-05.md)。
