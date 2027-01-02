# DLV-02 · 工具链固定、CI 与发布

本夹具只提供最小 root。工具链、CI 矩阵、发布目标与冒烟由静态检查和真实命令验证；release 二进制冒烟使用 `tests/smoke-artifact.sh` 自建临时根。

## 覆盖分支

- `rust-toolchain.toml`、`.node-version`、`Cargo.toml`、CI、Release 的版本一致性。
- MSRV job、Ubuntu/Windows 测试矩阵、docs-only 行为（`scripts/ci-docs-only.sh` 对文档类与夹具数据的分类）、4 个发布目标与 tag/version 校验。
- 真实 `rustc --version`、`cargo --version` 与固定工具链一致。
- 显式对 `target/release/mirador` 运行 `tests/smoke-artifact.sh`（要求 release 二进制已构建，缺失即失败，不使用可能的 debug 回退）。

## 运行

```bash
node tests/run-feature.mjs DLV-02
cargo test --test unit_delivery dlv_02
```

规范：[`docs/features/delivery/build/DLV-02.md`](../../../../../docs/features/delivery/build/DLV-02.md)。
