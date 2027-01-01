---
id: DLV-01
fixture: tests/fixtures/delivery/build/DLV-01
unit: tests/unit_delivery.rs::build::dlv_01_build_and_assets
integration: tests/integration/delivery/build.mjs
---

# DLV-01 构建、预构建与单文件离线资源

## 行为

`build.rs` 在编译期构建 Web 资源：默认在 `web/` 执行 `npm run build:web`，把 10 个产物写入 Cargo `OUT_DIR`：`app.js`、`app.css`、`tablelayout.js`、`hlworker.js`、`formatworker-core.js`、`formatworker-java.js`、`web-tree-sitter.wasm`、`tree-sitter-java_orchard.wasm`、`markdown.css`、`highlight.css`。`MIRADOR_WEB_PREBUILT` 存在时跳过 npm，直接从预构建目录复制并逐个检查存在、是文件、非空；缺少 `web/node_modules` 直接报错并提示 `npm ci`。`build.rs` 监听 `web/src`、`theme.json`、构建脚本/配置、vendor CSS/JS 与导出复制反馈运行时 `web/src/contracts/export-copy-runtime.txt`，并跟踪预构建环境变量。

esbuild 主入口 `web/src/app.ts` 输出 IIFE `app.js` + `app.css`，target 固定 `chrome111`；独立入口 `web/src/table-layout-entry.ts` 输出 `tablelayout.js`（与预览共用的表格列宽运行时，供单文件导出和离线包内嵌）；两个格式化 Worker 输出 ESM；`hlworker.js` 复用 `assets/highlight.min.js`；WASM 从依赖目录复制。`src/core/assets.rs` 把运行期 CSS/JS/字体/Worker/WASM 通过 `include_str!`/`include_bytes!` 嵌入单一可执行文件，运行时页面只请求本站 `/_assets/<name>?__mirador=asset&v=<hash>`，不产生外部请求。预构建不校验与源码的新鲜度，构建/发布流程必须重新运行 `npm run build:web`。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 默认构建 | `web/node_modules` 存在，未设置预构建 | build.rs 调 npm，OUT_DIR 得到 10 个非空产物（含 `tablelayout.js`） | 静态（构建脚本与产物清单） |
| 预构建模式 | `MIRADOR_WEB_PREBUILT` 指向完整目录 | 不执行 npm，复制 10 个文件；缺任一/为空则构建失败 | 静态 + CI |
| 缺依赖 | 无 `web/node_modules` 且无预构建 | 构建报错并提示 `npm ci` | 静态检查（断言校验分支与 `npm ci` 文案） |
| 构建产物 | `npm run build:web` 到临时目录 | 10 个文件均生成且非空；target `chrome111`；Worker/WASM 存在 | 集成（真实 npm） |
| 运行期嵌入 | 启动 release/debug 二进制 | 页面 CSS/JS/字体/Worker 均从本站加载，无外部 URL | 集成（资产接口与无外链页面；浏览器交互由 UI 域场景覆盖） |
| 变更跟踪 | 修改 web 源码/配置 | build.rs 重新运行 Web 构建 | 静态断言（`cargo:rerun-if-changed` 覆盖 `web/src`、`theme.json`、构建脚本/配置、vendor CSS/JS、`web/src/contracts/export-copy-runtime.txt`；`cargo:rerun-if-env-changed` 覆盖预构建/输出目录变量） |

## 验证映射

- 夹具：[`tests/fixtures/delivery/build/DLV-01/README.md`](../../../../tests/fixtures/delivery/build/DLV-01/README.md)。
- 单元测试：`tests/unit_delivery.rs::build::dlv_01_build_and_assets`（10 项产物清单、构建脚本、target、预构建分支校验、变更跟踪列表、`npm ci` 文案、嵌入清单一致性）。
- 集成测试：`tests/integration/delivery/build.mjs` 的 `DLV-01`（真实 `npm run build:web` 到临时目录的 10 项产物、真实二进制 10 项资产请求、零外链页面、构建脚本产物/跟踪断言）。
- 实现入口：[`build.rs`](../../../../build.rs)、[`web/build.mjs`](../../../../web/build.mjs)、[`src/core/assets.rs`](../../../../src/core/assets.rs)、[`src/http/asset_routes.rs`](../../../../src/http/asset_routes.rs)。

## 行为边界/非目标

- 预构建目录不校验版本/哈希新鲜度；CI 的 Release 流程总是在构建前重新运行 `npm run build:web`。
- 预构建缺文件/空文件与缺 `web/node_modules` 的失败分支不在单元/集成中真实触发构建（成本高），由 `build.rs` 自身校验、Release/CI 流程与静态断言（`is_file`/空检查/`npm ci` 文案）共同覆盖。
- 本地 `target/` 与 `web/dist/` 是构建副产物，不作为交付物；交付物只有单个 `mirador` 可执行文件。