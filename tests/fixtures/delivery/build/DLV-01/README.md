# DLV-01 · 构建、预构建与单文件离线资源

`root/hello.md` 用于启动真实二进制后验证页面只从本站加载内嵌资产。构建脚本、预构建清单、esbuild target 与 Worker/WASM 产物在集成场景中真实执行/检查。

## 覆盖分支

- 默认 Web 构建产物（9 个文件）与 `MIRADOR_WEB_PREBUILT` 清单一致性。
- 真实 `npm run build:web` 到临时目录：主 bundle、CSS、高亮 Worker、两个格式化 Worker、两份 WASM、vendor CSS 均存在且非空。
- 真实二进制页面不出现外部样式/脚本请求；资产接口带 `__mirador=asset` 时返回 200。
- 预构建清单缺失/空文件、缺少 `web/node_modules` 的失败分支由单元静态测试和构建流程验证。

## 运行

```bash
node tests/run-feature.mjs DLV-01
cargo test --test unit_delivery dlv_01
```

规范：[`docs/features/delivery/build/DLV-01.md`](../../../../../docs/features/delivery/build/DLV-01.md)。
