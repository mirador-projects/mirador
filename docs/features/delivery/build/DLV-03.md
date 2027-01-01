---
id: DLV-03
fixture: tests/fixtures/delivery/build/DLV-03
unit: tests/unit_delivery.rs::build::dlv_03_baseline_gates
integration: tests/integration/delivery/build.mjs
---

# DLV-03 Chromium 111 基线与 CSS/JS 静态检查

## 行为

浏览器兼容基线为 Chromium 111。Web 构建的 CSS/JS target 固定 `chrome111`；允许 111 及以下语法（`color-mix()`、`@container`、`:has()`、`dvh`、`overflow: clip` 等），禁止裸用更高版本语法（`light-dark()`、`text-wrap`、`subgrid`、`@starting-style`、`@scope`、完整嵌套、`field-sizing`、锚点定位等），必须用 `@supports`/特性检测并保留回退。`color-mix()` 派生 token 必须在 `@supports` 内并保留静态 rgba；`dvh` 前保留 `vh`；`content-visibility` 必须与 `contain-intrinsic-*` 一起放在 `@supports`。

三套静态/浏览器门禁：

- `node tests/check-css-baseline.mjs`：扫描 18 个 authored 样式表（`web/src/styles/` 16 个 + `assets/markdown.css`/`highlight.css`），检查禁用语法、`color-mix`/`dvh`/`content-visibility` 回退、主题 manifest 与色板（六套、两套深色逐 token 一致、role 完整、无 `data-style` 旧体系）；并严格强制：级联顺序（markdown → highlight → app → offline 覆盖；在线 head、离线包与单文件导出同序，`roots.css` 最后）、声明所有权（同一上下文/选择器/属性只能有一个有效声明，零跨文件/同文件覆盖，无预算；仅允许同文件 `vh→dvh` 兼容回退）、无死 token（tokens/palettes/highlight 中定义的 token 必须被运行时 `var()`/`getPropertyValue` 引用）、vendored `markdown.css` 无死规则（仅保留渲染器可达的语义元素规则，无 VS Code 专属类）。
- `node tests/check-js-baseline.mjs`：检查 esbuild target 为 `chrome111`、前端源码不裸用超出 111 的 API（`Array.prototype.findLast`、`structuredClone`、`Object.groupBy`、`Promise.withResolvers` 等按脚本清单），并检查构建产物。
- `node tests/baseline-probe.mjs --profile=111`（CI 另有 109/105 诊断 profile）：用真实 Chrome/Chromium 打开 `tests/fixtures/delivery/build/DLV-03/root/probe.html`，验证关键特性与回退值；111 为硬门禁，109/105 用于确认低于基线的回退诊断。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| CSS 基线 | 样式表含允许/禁用语法 | 允许列表通过；裸用 >111 语法失败；回退 token 保留 | 静态门禁 |
| JS 基线 | 构建 target/前端 API | target 固定 chrome111；超出 111 的 API 被拦截 | 静态门禁 |
| 色板一致性 | 六套色板 × 系统/手动深色 | 两套深色逐项一致；打印回落浅色；无旧 `data-style` | 静态门禁 |
| 级联顺序与声明所有权 | 18 个样式表 + 文档/离线/导出装配 | 固定顺序；同一属性重复声明直接失败，仅同文件 `vh→dvh` 回退允许 | 静态门禁 |
| 死 token / vendored 死规则 | token 定义、markdown.css | 未引用 token 失败；markdown.css 无类选择器与 VS Code 规则 | 静态门禁 |
| 111 探测 | 真实 Chrome + probe.html | 111 profile 全部硬检查通过 | 集成（真实浏览器） |
| 109/105 回退 | 固定旧 Chromium（CI） | 缺少 color-mix/dvh 时回退值仍正确 | CI（baseline job） |
| 扫描范围 | 样式/TS/构建配置 | 修改样式或脚本后门禁能捕获回归 | 静态 |

## 验证映射

- 夹具：[`tests/fixtures/delivery/build/DLV-03/README.md`](../../../../tests/fixtures/delivery/build/DLV-03/README.md) 与 `root/probe.html`。
- 单元测试：`tests/unit_delivery.rs::build::dlv_03_baseline_gates`（门禁脚本、profile、target、CI/run-all 接线、旧路径不存在：脚本不引用且文件系统不存在）。
- 集成测试：`tests/integration/delivery/build.mjs` 的 `DLV-03`（真实运行 CSS/JS 门禁与 111 探针）。
- 实现入口：[`web/build.mjs`](../../../../web/build.mjs)、[`tests/check-css-baseline.mjs`](../../../../tests/check-css-baseline.mjs)、[`tests/check-js-baseline.mjs`](../../../../tests/check-js-baseline.mjs)、[`tests/baseline-probe.mjs`](../../../../tests/baseline-probe.mjs)、[`.github/workflows/ci.yml`](../../../../.github/workflows/ci.yml)。

## 行为边界/非目标

- 常规集成浏览器使用当前安装的 Chrome/Chromium，不等同于 111；真实 111/109/105 兼容由 CI `baseline` job 和本地 `CHROME=...` 提供。
- 基线探针只跑自检页，不覆盖每个业务页面的布局；业务页面的 111 兼容靠受控语法、静态门禁与 CI/本地浏览器验证共同保证。
