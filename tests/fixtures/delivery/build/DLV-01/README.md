# DLV-01 · 构建、预构建与单文件离线资源

`root/hello.md` 用于启动真实二进制后验证页面只从本站加载内嵌资产。构建脚本、预构建清单、esbuild target 与 Worker/WASM 产物在集成场景中真实执行/检查。

## 覆盖分支

- 默认 Web 构建产物（10 个文件，含 `tablelayout.js`）与 `MIRADOR_WEB_PREBUILT` 清单一致性。
- 真实 `npm run build:web` 到临时目录：主 bundle、CSS、`tablelayout.js`、高亮 Worker、两个格式化 Worker、两份 WASM、vendor CSS 均存在且非空，并由真实二进制资产接口返回。
- 真实二进制页面不出现外部样式/脚本请求；资产接口带 `__mirador=asset` 时返回 200。
- `build.rs` 的变更跟踪列表（`web/src`、`theme.json`、构建脚本/配置、vendor CSS/JS 与预构建环境变量）由单元/集成静态断言固定。
- 预构建清单缺失/空文件、缺少 `web/node_modules` 的失败分支由 `build.rs` 自身校验与 Release/CI 流程验证；单元/集成静态断言其包含 `is_file`/空文件/`npm ci` 文案与校验分支，不实际执行失败构建。

## 运行

```bash
node tests/run-feature.mjs DLV-01
cargo test --test unit_delivery dlv_01
```

规范：[`docs/features/delivery/build/DLV-01.md`](../../../../../docs/features/delivery/build/DLV-01.md)。
