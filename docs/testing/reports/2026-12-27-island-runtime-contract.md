# 2026-12-27 岛运行时收敛与清单契约

> 后续 P2（archive 显式页面标记与 export 拆分）见 [`2026-12-27-island-runtime-p2.md`](2026-12-27-island-runtime-p2.md)；当前最新计数以 P2 报告为准。

## 1. 范围与用户需求

用户询问“当前架构下新增或改动某个岛的功能可维护程度”，随后确认优化方案。本批执行 **P0 + P1**：

- 统一页面岛的挂载运行时与生命周期，消除主站应用壳和设置页/非应用壳两套挂载逻辑；
- 单一客户端注册表、单一单例来源、未知岛名诊断、错误页回退清单常量；
- 注册表 ↔ 页面清单交叉校验，并把重复的完整 `data-islands` 断言收敛到功能相关检查；
- 不改变界面布局、界面文案、SSR 输出、URL 或离线约束；17 个页面岛与全部内置功能保留；不重新引入内置功能开关。

P2（显式归档页面标志、大岛拆包/动态 import、岛上下文 API）不在本批范围。

## 2. 改动与测试映射

| 变更 | 主要文件 | 对应测试/契约 |
|---|---|---|
| 共享岛运行时 | 新增 [`web/src/shell/island-runtime.ts`](../../../web/src/shell/island-runtime.ts)；[`web/src/app.ts`](../../../web/src/app.ts)、[`web/src/shell/app-shell.ts`](../../../web/src/shell/app-shell.ts) 接入；[`web/src/types.ts`](../../../web/src/types.ts) 增加 `registry` 诊断与 cleanup 类型 | UI-10 运行时探针（`_island-runtime.mjs`）、源码契约 UI-10 分组 |
| 懒挂载与取消 | 运行时统一 `when`（immediate/idle/visible）、`requestIdleCallback` 1000ms、`IntersectionObserver` 1200px rootMargin、跨路由取消与 cleanup | UI-10 浏览器探针：idle/visible 延迟、后续 immediate 岛、旧回调取消、无 errors |
| 注册表与未知岛名 | `islands.ts` 为唯一注册表；单例只读 `singleton`；错误页回退清单为 `ERROR_PAGE_ISLANDS`；未知岛名记入 `errors` | 注册表↔清单交叉校验、`ghost-island` 注入、源码契约 |
| 重复断言收敛 | 两轮共 23 个测试文件（首轮 UI/Markdown/归档/媒体/插件 15 个；补充源码与 MED-01 8 个）把完整清单比较改为本功能相关的包含/排除检查；完整页面清单矩阵保留在 `ui_01_page_shell.rs`、`ui_10_assets.rs`、`_interaction-10.mjs`，设置页与错误页专用契约保留各自精确断言 | UI 契约继续精确匹配；源码/媒体专用断言保留并加强；JS 断言数量 1 对 1 不变，UI-12 拆分 source 断言 +1 |
| 文档 | [`UI-10`](../../../docs/features/ui/interaction/UI-10.md)、[`UI-12`](../../../docs/features/ui/interaction/UI-12.md)、两份夹具说明、[`docs/architecture.md`](../../../docs/architecture.md)、[`tests/README.md`](../../../tests/README.md)、[`AGENTS.md`](../../../AGENTS.md) 代码地图与基线 | `check-feature-map`、`check-doc-links` |

### 2.1 运行时行为

- `createIslandRuntime({ registry, diagnostics })` 由 `app.ts` 创建一次；设置页/非应用壳通过 `bootLegacy(runtime)`，主站应用壳通过 `bootShell(runtime)` 共用同一实例。
- immediate 岛（含首屏主操作 `export`）按清单顺序挂载并等待完成；应用壳路径随后置 `appReady` 与 `islandsReady`，设置页/非应用壳路径只置 `islandsReady`；换页开始时先清除两个 ready 标志。idle 岛（`code`/`linetarget`）进入空闲调度，visible 岛（`source`）用 IntersectionObserver；两者不阻塞页面就绪。
- 单例岛由注册项的 `singleton` 声明，在文档生命周期内只挂一次；非单例岛的 cleanup 在下一页面替换前逆序执行；路由切换开始时取消未执行的 idle/visible 任务并清空 `mounted`；同一页清单中的重复岛名只挂载/调度一次。
- 未知岛名记录 `<name>: island is not registered` 并 `console.error`，继续挂载其余岛；诊断新增 `registry`（17 个注册名）。
- `app-shell.ts` 删除私有 `setupPageIslands`、`SINGLETON_ISLANDS`、重复诊断与清理循环，改为委托运行时；错误页回退清单为 `const ERROR_PAGE_ISLANDS = ['appearance', 'nav', 'totop', 'scrollbar'];`。

### 2.2 断言收敛结果

- 完整页面清单矩阵保留在 UI-01（`tests/unit/ui/shell/ui_01_page_shell.rs`）与 UI-10（`tests/unit/ui/interaction/ui_10_assets.rs`、`tests/integration/ui/_interaction-10.mjs`）；设置页和错误页（BRW-08 与运行时探针）的专用页型契约保留各自的精确断言。
- 其余功能测试改为断言该功能相关的岛存在/不存在、顺序或排除关系；例如文档页保留 toc/code/linetarget/export 且无 source/minimap/media，源码页保留 source/minimap 且无 toc/code，MED-01 目录页保留 dirrows/dirzip 且无 media，加密密码页保留 archive，轻量源码无 source/minimap，media 永不为页面岛。
- UI-10 运行时探针用 `Page.addScriptToEvaluateOnNewDocument` 捕获 idle 回调与 IntersectionObserver 实例，再手动触发（含对已取消回调的无条件调用）来验证延迟挂载、路由取消与运行时守卫；只用一个 0ms 宏任务让微任务落地，不用固定 sleep 等真实空闲/观察器时序。未知岛名通过 fetch 包装注入到页面载荷开头，验证其后 immediate 岛仍继续挂载；另断言单例 `.totop` 与全局 `.media-viewer-host` 换页后仍各为 1。

## 3. 环境

- macOS 27.2.1（aarch64）、`rustc 1.101.0`、`node v22.22.3`、Google Chrome 159.0.8154.113（headless，真实二进制 `target/release/mirador`）。

## 4. 命令与结果

### 局部验证

- `npm --prefix web run typecheck`：通过。
- `cargo build --release --locked`：通过。
- `cargo test --locked --test unit_ui` / `--test unit_markdown` / `--test unit_archives`：通过（失败修复后复跑；最终全量结果见下）。
- `node tests/run-feature.mjs UI-01 UI-10 UI-12 --jobs 1`：通过；随后 UI-10 单场景 **91 passed / 0 failed**（含 32 条新增运行时探针/契约断言）。
- `node tests/run-feature.mjs SRC-01 SRC-03 MED-01 --jobs 1` 与 `cargo test --locked --test unit_source`：源码/MED-01 断言收敛后通过。
- `node tests/run-feature.mjs UI-09 SRC-04 MD-06 EXP-04 --jobs 1`：通过（验证懒挂载对导航/源码/文档行定位/导出无回归）。
- `node tests/check-source-contracts.mjs`：通过，**421** 项（新增 UI-10 分组 15 项，更新 MED-02 错误页回退常量约定）。
- `node tests/check-feature-map.mjs`：通过，**88 features / 1376 分支行 / 88 场景**。
- `node tests/check-doc-links.mjs`：通过，**1534** 项。
- `node tests/check-code-standards.mjs`：通过，生产 **136** 文件 / 测试 **255** 文件 / 生产函数 **1930**，超限 0。

### 全量验收

`bash tests/run-all.sh` → **ALL LOCAL CHECKS PASSED**：

- Rust **523 passed / 1 ignored / 0 failed**
- 功能集成 **88 features / 8553 assertions / 0 failed**
- 功能追踪 **1376** 分支行、88 集成场景
- 源码契约 **421** 项；文档链接 **1534** 项
- 代码规模 生产 **136** 文件 / 测试 **255** 文件 / 生产函数 **1930**，超限 0
- CSS/JS 基线、cargo audit/deny、release 构建、baseline-probe、源码性能、产物冒烟全部通过

### 本轮失败与修复记录

- 首轮全量功能集成（`node tests/run-feature.mjs --jobs 4`）：**88 features / 8550 passed / 1 failed**，唯一失败是 DLV-04 的 `cargo fmt --check`；原因是测试收敛后 `tests/unit/ui/shell/ui_03_scroll.rs` 新增的多行数组未格式化。执行 `cargo fmt --all` 后仅该处换行变化，复跑全量通过（8551）。
- 审查后又做了一轮加固：未知岛名探针改为注入清单开头；取消探针无条件触发已取消回调并去掉固定 sleep；补 `.totop`/`.media-viewer-host` 单例计数；`appReady`/`islandsReady` 在换页开始清除；`export` 改 immediate；运行时按页去重清单名；源码与 MED-01 剩余精确清单断言收敛。复跑后最终全量为 8553 assertions；未发现功能行为失败。

## 5. 证据

证据目录：[`../evidence/2026-12-27/island-runtime-contract/`](../evidence/2026-12-27/island-runtime-contract/)。

- `runtime-probes.txt`：UI-10 运行时探针原始输出（91 断言）。
- `acceptance-summary.txt`：最终全量验收摘要。
- `README.md`：证据索引与关键断言。
- 本批无界面/文案/布局改动，按规范不新增截图；以真实浏览器探针、跨层契约与全量日志作为证据。

## 6. 已知边界与未覆盖项

- 主站路径现在真正遵守 `when`：`code`/`linetarget` 在 idle 回调后挂载、`source` 在相交后挂载；`export` 为首屏主操作保持 immediate。应用壳在 immediate 岛完成后置 `appReady`/`islandsReady`，设置页/非应用壳只置 `islandsReady`；换页开始清除两者；它们不表示所有懒岛已挂载。测试通过 `mounted` 等待具体岛名；不改变最终可见结果。
- `root()` 返回 null 时按既有行为回退到 `document.body`，由岛自身 `mount()` 守卫处理；未知岛名才是新增诊断错误。immediate 岛按清单顺序 `await`；当前均为同步 mount，未来若出现异步 immediate 岛会推迟 ready 与后续调度。
- 运行时探针通过注入 `requestIdleCallback` / `IntersectionObserver` 与页面载荷验证调度和未知岛名，不测真实空闲回调延迟分布；1000ms 超时由探针断言，1200px rootMargin 由探针与源码固定。
- P2 未做：`archive` 岛仍由 `page.body.contains("data-archive-unlock=\"1\"")` 触发；`export.ts` 仍接近 1000 行上限；未引入动态 import/代码分割或岛上下文 API。
- 完整页面清单矩阵仍由 UI-01/UI-10 三处维护，设置页/错误页专用契约保留必要精确断言（服务端清单是运行时唯一来源，客户端注册表是实现来源）；交叉校验在 UI-10 浏览器探针与源码契约中提供防漂移保护，未做跨语言代码生成。
