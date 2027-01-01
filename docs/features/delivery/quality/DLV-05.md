---
id: DLV-05
fixture: tests/fixtures/delivery/quality/DLV-05
unit: tests/unit_delivery.rs::quality::dlv_05_test_infrastructure
integration: tests/integration/delivery/quality.mjs
---

# DLV-05 性能预算与测试基础设施

## 行为

源码页性能预算由 `tests/perf-source.mjs` 用真实 release 二进制、真实 Chrome 与真实大文件运行：100KB 文本、1MB 文本、10MB 文本、1MB Rust，分别记录加载/渲染时间并设宽松上界（只拦平方级/整篇同步高亮类退化）；临时大文件在系统临时目录生成，用完删除。功能与性能结果不写入仓库。

全局搜索（BRW-10/11/12）的独立压测基准为 `tests/perf-search.mjs`（真实 release 二进制、临时根：`small`（1,006 普通文件、268 条内容行命中、`progress` 500/1000）含隐藏/生成目录、>2 MiB 文件命中与 2 MiB 之后命中、260 行多行文件不截断与 `node_modules` 目录命中；`many` 5,200 文件全量行级流；覆盖行级 NDJSON item/事件字段、无搜索侧限制（查询/文件/行数/片段）、无自动停（5,200 行 hit 不截断）、`progress`（每 500 普通文件）到达耗时曲线、首条延迟/总耗时、客户端中止后的中断响应与服务端恢复、内存/RSS、空查询 400 与 `scope=all`→`invalid_scope`；不接入 `run-all.sh`/CI，结果写入报告）。

功能测试基础设施：

- `tests/feature-taxonomy.json` 是唯一功能树（13 大类、22 小类、97 个功能点）。
- `tests/run-feature.mjs` 自动发现 `tests/integration/<category>/<subcategory>.mjs` 的 `features` 场景；按功能 ID/大类/小类过滤；按小类拆子进程并行（`--jobs`，默认最多 4）；每个场景把夹具复制到临时目录，结束后清理；输出逐场景 PASS/FAIL 与汇总，零断言/崩溃/缺少结果均判失败。
- `tests/support/harness.mjs` 提供真实二进制启动（临时配置目录、端口、运行单元、设置页链接、可选 TLS/extra args）、HTTP 请求、CDP 浏览器控制、PTY（Expect）、临时夹具复制、自签证书生成、网络限速与 loading 事件记录。浏览器默认使用当前 Chrome/Chromium（可用 `CHROME` 覆盖），并声明可悬停细指针以匹配桌面交互。浏览器触发的下载统一由 CDP `Browser.setDownloadBehavior` 定向到系统临时目录（`mirador-chrome-downloads-*`），浏览器关闭时删除；设置 `MIRADOR_KEEP_DOWNLOADS=1` 可保留并打印路径用于调试。测试不会向用户真实 `~/Downloads` 写入文件。
- 单元测试按大类分 Cargo 目标 `tests/unit_<category>.rs`，小类模块在 `tests/unit/<category>/<subcategory>.rs`，每个功能点一个 `mod`，与规范 frontmatter 对应。
- `tests/check-feature-map.mjs` 校验功能树、规范、夹具、单元模块、集成场景的一一对应，并生成 `docs/features/README.md`。
- `tests/check-source-contracts.mjs` 承载跨层静态契约（行为测试观察不到的真实常量、回退/资源嵌入/安全不变量与固定文案），跨平台运行、逐项 PASS/FAIL、失败非零退出；它不替代行为测试，行为可观测的页面/HTTP/导出交互仍由 Rust 行为测试与真实 Chrome 集成覆盖。
- 所有测试只依赖各自夹具和临时目录；不跨夹具引用，不修改仓库源文件；旧测试与旧夹具不参与运行。

## 分支矩阵

| 分支 | 条件 | 期望 | 自动化 |
|---|---|---|---|
| 性能预算 | 100KB/1MB/10MB/1MB Rust 源码页 | 在宽松上界内；临时文件用完清理 | 集成（真实 Chrome + perf-source） |
| 测试清单 | `node tests/run-feature.mjs --list` | 条目数与功能树一致，包含所有 ID | 集成 |
| 夹具隔离 | 运行任一场景 | 源夹具不改；副本在临时目录；结束清理 | 集成（复制运行器 + 合成场景） |
| 并发/过滤 | `--jobs`/ID/类别/小类过滤 | 选择正确、并发出结果、汇总准确 | 单元 + 静态 + 集成（复制运行器 `--jobs 2` + ID/类别/小类 `--list` 过滤） |
| 失败处理 | 场景崩溃/零断言/缺 summary | 总退出码非 0，报告失败 | 单元 + 集成（合成零断言/崩溃/缺 summary 场景） |
| 功能映射 | 缺少任一产物或索引过期 | check-feature-map 失败并指出路径 | 集成（真实运行） |
| 浏览器/PTY | 无 Chrome/Expect | 明确报错，不静默跳过 | 集成（缺 Chrome、剥离 `PATH` 的真实 RUN-10 探针） |

## 验证映射

- 夹具：[`tests/fixtures/delivery/quality/DLV-05/README.md`](../../../../tests/fixtures/delivery/quality/DLV-05/README.md)。
- 单元测试：`tests/unit_delivery.rs::quality::dlv_05_test_infrastructure`（运行器约定、夹具隔离、功能树数量、性能脚本预算与临时文件策略、新索引生成）。
- 集成测试：`tests/integration/delivery/quality.mjs` 的 `DLV-05`（`run-feature --list` 与功能树一致性、真实运行 `perf-source.mjs`；另把 `run-feature.mjs` 与整棵 `tests/support/` 复制到临时目录配合成模块真实验证 `--list`、ID/类别/小类过滤、跨模块 `--jobs 2`、夹具隔离/清理、零断言/崩溃/缺 summary 失败、缺 Chrome 与缺 Expect 显式失败）。
- 实现入口：[`tests/run-feature.mjs`](../../../../tests/run-feature.mjs)、[`tests/support/harness.mjs`](../../../../tests/support/harness.mjs)、[`tests/check-feature-map.mjs`](../../../../tests/check-feature-map.mjs)、[`tests/check-source-contracts.mjs`](../../../../tests/check-source-contracts.mjs)、[`tests/perf-source.mjs`](../../../../tests/perf-source.mjs)、[`tests/feature-taxonomy.json`](../../../../tests/feature-taxonomy.json)。

## 行为边界/非目标

- 性能断言是宽松上界而非精确基准，受 CI runner 性能影响；仅用于防止数量级退化。
- 浏览器集成在 Windows 跳过（PTY/Expect 与部分 Chrome 行为仅 Linux/macOS 验证）；Windows 仍跑 Rust 测试、类型检查与构建。
- 跨层源码契约脚本只依赖 Node `fs`/`path`、跨平台（Windows 也运行），不依赖 Chrome/PTY/构建产物；它不进入功能集成场景计数，但由 DLV-04 的本地/CI 接线断言与真实运行覆盖。
- 运行器行为测试通过临时复制 `run-feature.mjs`/整棵 `tests/support/` 与合成模块/夹具执行，不写入仓库集成目录；缺 Chrome 通过不存在的 `CHROME` 路径触发（harness 明确报 `Chrome failed to start: spawn … ENOENT`，运行器非 0 失败、不静默跳过），缺 Expect 通过剥离 `PATH` 运行真实 RUN-10 触发；等待超时分支不在自动化内。
- 本地 `run-feature --list` 的计数依赖功能树文件；新增功能点必须先更新功能树，再补规范/夹具/单元/集成。
