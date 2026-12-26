# tests/ —— 按功能点组织的规范、夹具与测试

本目录只按「功能大类 → 功能小类 → 功能点」组织。功能树来自 [`tests/feature-taxonomy.json`](feature-taxonomy.json)，功能目录见 [`docs/features/README.md`](../docs/features/README.md)。每个功能点固定拥有四份产物：

| 产物 | 位置 |
|---|---|
| 规范 | `docs/features/<category>/<subcategory>/<ID>.md` |
| 夹具 | `tests/fixtures/<category>/<subcategory>/<ID>/{README.md,root/}` |
| 单元/契约测试 | `tests/unit_<category>.rs` → `tests/unit/<category>/<subcategory>.rs` → `mod <module>` |
| 集成脚本 | `tests/integration/<category>/<subcategory>.mjs` → `features` 中 `id: '<ID>'` 的场景 |

## 运行

```bash
# 单个功能 / 小类 / 大类 / 全部
node tests/run-feature.mjs RUN-10
node tests/run-feature.mjs runtime/ops
node tests/run-feature.mjs runtime
node tests/run-feature.mjs
node tests/run-feature.mjs --list

# 只跑某个功能大类的 Rust 测试
cargo test --test unit_runtime

# 校验并重建功能索引
node tests/check-feature-map.mjs
node tests/check-feature-map.mjs --write
```

集成运行器按「小类」拆成独立子进程并行执行（默认最多 4 个）；每个场景由运行器调用 `copyFixture` 把所属夹具的 `root/` 复制到临时目录，结束后清理。场景通过 `ctx.fixtureRoot` 使用副本，绝不修改 `tests/fixtures/` 源文件。

## 集成脚本约定

`tests/integration/<category>/<subcategory>.mjs`：

```js
import { withServer, withPage } from '../../support/harness.mjs';

export const features = [
  {
    id: 'RUN-10',
    title: 'instances 输出（TTY/TSV/JSON）',
    browser: false, // 纯 CLI/HTTP 场景设为 false，避免启动 Chrome
    // ignoreCertificateErrors: true, // 仅自签 TLS 场景
    async run(t, ctx) {
      // t(name, ok, detail), t.eq, t.includes, t.excludes, t.finish 由 runner 调用
      await withServer({ root: ctx.fixtureRoot }, async (server) => {
        // ...
      });
    },
  },
];
```

- 模块只在函数内做事，**不得有顶层副作用**（父进程会先 import 一次做发现）。
- 场景自己负责在 `finally` / `withServer` 中停进程、关页面；`withPage(browser, fn, {width,height})` 会自动关闭页面。
- `browser !== false` 的场景由 runner 在模块级启动一次 headless Chrome；纯 CLI 场景请显式 `browser: false`。
- 使用真实二进制、真实 HTTP、真实 Chrome 与真实临时配置目录；不要 mock 业务实现。时序等待用状态轮询（`waitFor`）而不是固定 sleep。
- 浏览器触发的下载由 harness 定向到系统临时目录并在浏览器关闭时清理，不写入用户的 `~/Downloads`；调试时可设 `MIRADOR_KEEP_DOWNLOADS=1` 保留并打印路径。
- 断言名写清楚行为与分支；每个场景至少有一个断言。
- 夹具的 `root/` 必须能直接作为 `--root` 启动；需要大文件/证书/多实例/链接/特殊文件时在临时目录生成，不把生成物写进仓库。
- 旧夹具只按新功能分支审计后复用；旧测试与旧 README 只能作为发现行为的线索，事实以当前源码和实际运行结果为准。

## 单元/契约测试约定

- 每个大类一个 Cargo 测试目标：`tests/unit_<category>.rs`，用 `#[path = "unit/<category>/<subcategory>.rs"] mod <subcategory>;` 引入小类文件。
- 每个功能点在小类文件中有一个 `mod <feature_module>`（例如 `mod run_10_instances_output`），与规范 frontmatter 的 `unit` 字段一致。
- 纯函数/类型/渲染/编码/配置/插件宿主等优先在 Rust 层覆盖分支；HTTP 路由与浏览器交互在集成场景覆盖。
- 单元测试可以直接构造公开类型、调用公开函数、读临时目录；不得修改仓库文件。
- 不新增生产代码仅为了测试；如果行为有疑问，先以实际运行结果为准并在规范「已知边界」记录，同时告知 Lead。

## 规范约定

每个 `docs/features/.../<ID>.md` 必须有 frontmatter：

```yaml
---
id: RUN-10
fixture: tests/fixtures/runtime/ops/RUN-10
unit: tests/unit_runtime.rs::ops::run_10_instances_output
integration: tests/integration/runtime/ops.mjs
---
```

正文固定包含 `## 行为`、`## 分支矩阵`（至少两行数据）、`## 验证映射`；可加 `## 实现入口`、`## 已知边界`。分支矩阵写清触发条件、期望结果与自动化层级（单元/HTTP/浏览器/静态检查）。文档基于当前代码与实测行为编写，不引用旧文档作为事实来源。

## 夹具约定

- 一个功能点一个目录，固定 `README.md` + `root/`，不按日期/版本/Issue 命名。
- `README.md` 说明覆盖分支、动态生成内容、运行命令与规范链接。
- 多个功能点可以包含相同的小样例文件，但不要跨夹具目录引用；测试只依赖自己的夹具和临时生成的输入。
- 旧夹具内容只有在符合新功能分支时才复制/规范化复用，否则删除。

## 工程门禁

以下脚本属于工程质量门禁，不属于按功能重建的验收测试，继续保留并在 `run-all.sh` / CI 中运行：

- `npm --prefix web run typecheck`、`cargo fmt --check`、`cargo clippy --all-targets -- -D warnings`
- `tests/check-doc-links.mjs`、`tests/check-css-baseline.mjs`、`tests/check-js-baseline.mjs`
- `tests/check-code-standards.mjs`（含 `tests/code-size-baseline.json`）
- `tests/check-feature-map.mjs`（功能、规范、夹具、单元、集成追踪）
- `tests/perf-source.mjs`、`tests/smoke-artifact.sh`、`tests/baseline-probe.mjs`
- 依赖审计：`cargo audit` / `cargo deny check advisories licenses bans sources`

历史测试（按模块聚合的浏览器套件、golden、旧 Rust 集成测试、源码内嵌旧测试、旧夹具）在本轮新套件通过后删除；不在这里维护旧编号或旧链接。
