# DLV-03 · Chromium 111 基线与静态检查

`root/probe.html` 是 `tests/baseline-probe.mjs` 的自检页（从旧 baseline 夹具规范化迁入），由真实 Chrome/Chromium 打开并检查特性与回退值。CSS/JS 基线门禁在仓库源码上真实运行。

## 覆盖分支

- CSS 基线、JS 基线与主题/色板一致性脚本真实运行。
- 111 profile 硬检查（真实当前 Chrome）；109/105 由 CI 固定旧 Chromium 或本地 `CHROME=` 提供。
- 构建 target、回退语法与 `content-visibility` 的 `@supports` 门禁。

## 运行

```bash
node tests/run-feature.mjs DLV-03
cargo test --test unit_delivery dlv_03
node tests/baseline-probe.mjs --profile=111
```

规范：[`docs/features/delivery/build/DLV-03.md`](../../../../../docs/features/delivery/build/DLV-03.md)。
