---
id: DLV-04
fixture: tests/fixtures/delivery/quality/DLV-04
unit: tests/unit_delivery.rs::quality::dlv_04_engineering_gates
integration: tests/integration/delivery/quality.mjs
---

# DLV-04 工程门禁与依赖审计

## 行为

功能测试按功能点重建的同时，工程门禁保留并接入本地 `tests/run-all.sh` 与 PR CI：

| 门禁 | 命令 | 作用 |
|---|---|---|
| Web 类型检查 | `npm --prefix web run typecheck` | `tsc --noEmit` |
| Rust 格式 | `cargo fmt --all --check` | 统一格式 |
| Rust lint | `cargo clippy --all-targets --locked -- -D warnings` | 拒绝警告 |
| Rust 测试 | `cargo test --locked` | 新功能单元/契约测试 + 剩余纯工程单测 |
| 功能可追踪 | `node tests/check-feature-map.mjs` | 功能树、规范、夹具、单元、集成一一对应 |
| 源码契约 | `node tests/check-source-contracts.mjs` | 跨层真实常量、回退/资源嵌入/安全不变量与固定文案；跨平台（Node `fs`/`path`），逐项 PASS/FAIL |
| 文档链接 | `node tests/check-doc-links.mjs` | 内部 Markdown 链接可解析 |
| 文档引用漂移 | `node tests/check-doc-drift.mjs` | 调用 Repowise `doc-drift --check`（直接读工作树，无需索引或模型）；只检查可解析的路径/链接/锚点/命令且置信度 ≥0.70，不查符号与散文；漂移失败；缺失 Repowise 显式失败并提示安装 |
| 图谱自检 | `node --test tools/graph/arch-guard/test/*.test.mjs`、`node tools/graph/arch-index/selftest.mjs` | 守卫结果确认/覆盖语义、功能映射与 18 个 authored CSS 表自检通过；接入 `run-all.sh` 与 CI |
| 代码规模 | `node tests/check-code-standards.mjs` | 生产文件 ≤1000 行、测试文件 ≤1500 行、生产函数 ≤150 行；超限登记且只许下降 |
| 依赖审计 | `cargo audit`；`cargo deny check advisories licenses bans sources` | 漏洞、许可证、禁用源 |
| 产物冒烟 | `bash tests/smoke-artifact.sh target/release/mirador` | 无仓库依赖的发布二进制基础行为 |

`tests/run-all.sh` 依次执行上述门禁（含图谱守卫测试与 arch-index 自检）、构建 release、运行全部功能集成套件、111 基线探针、源码性能预算和产物冒烟。脚本同时把完整输出写入固定的 `.logs/run-all.log`（可用 `MIRADOR_RUN_ALL_LOG` 覆盖路径），终端仍实时显示；`.logs/` 已在 `.gitignore` 中排除，验收日志不进入 Git，也不写入证据目录。CI 的 `test` job 在 Linux 跑完整链路（Windows 同跑 typecheck、文档链接、源码契约、图谱守卫测试/arch-index 自检、基线/规模/功能追踪、Rust 测试与构建），`msrv`、`baseline`、`audit` 独立 job 分别验证最低 Rust、旧 Chromium 与依赖审计。`deny.toml` 定义许可证/禁用项策略。

## 分支矩阵

| 分支 | 条件 | 期望 | 自动化 |
|---|---|---|---|
| 类型/格式/lint | 前端或 Rust 违规 | typecheck/fmt/clippy 失败 | 集成（真实运行）+ CI |
| 功能追踪 | 缺少规范/夹具/单元/集成或索引过期 | `check-feature-map.mjs` 失败并列出 ID 与期望路径 | 集成（真实运行） |
| 源码契约 | 跨层常量/回退/安全不变量被改动 | `check-source-contracts.mjs` 逐项 FAIL 并列出文件与期望片段，退出码非 0 | 集成（真实运行）+ 单元 |
| 代码规模 | 新增超限文件/函数或未收紧基线 | 失败；超限项只能下降 | 集成（真实运行） |
| 文档链接 | 新文档死链 | `check-doc-links.mjs` 失败 | 集成 |
| 文档引用漂移 | 规范/文档引用过期路径、链接、锚点或命令 | `check-doc-drift.mjs` 失败并列出漂移；示例/历史引用用忽略标记；缺失 Repowise 显式失败 | 集成（真实运行）+ CI |
| 依赖审计 | 漏洞/许可证/禁用源 | `cargo audit`/`cargo deny` 失败 | CI（run-all + CI） |
| 验收日志 | 运行 `tests/run-all.sh` | 终端与固定 `.logs/run-all.log` 同步输出；`.logs/` 被 `.gitignore` 排除；证据目录不产生日志 | 单元 + 集成 |
| 本地/CI 对齐 | 本机与 CI 命令 | 本地 run-all 覆盖 CI test/audit 的主要命令；差异仅 MSRV、旧 Chromium、平台矩阵 | 静态 + CI |
| 产物冒烟 | release 二进制 | 目录、Markdown、资产、下载、CSP、nosniff 通过 | CI（run-all/CI） |

## 验证映射

- 夹具：[`tests/fixtures/delivery/quality/DLV-04/README.md`](../../../../tests/fixtures/delivery/quality/DLV-04/README.md)。
- 单元测试：`tests/unit_delivery.rs::quality::dlv_04_engineering_gates`（脚本/工作流/配置接线、门禁清单含 `check-source-contracts.mjs` 与 `check-doc-drift.mjs`、旧的被删路径不得再被引用）。
- 集成测试：`tests/integration/delivery/quality.mjs` 的 `DLV-04`（真实运行 typecheck、fmt、功能追踪、源码契约、文档链接、文档引用漂移、代码规模；静态核对 clippy/audit/deny 接线与 run-all/CI 的脚本登记）。
- 实现入口：[`tests/run-all.sh`](../../../../tests/run-all.sh)、[`.github/workflows/ci.yml`](../../../../.github/workflows/ci.yml)、[`tests/check-feature-map.mjs`](../../../../tests/check-feature-map.mjs)、[`tests/check-source-contracts.mjs`](../../../../tests/check-source-contracts.mjs)、[`tests/check-doc-links.mjs`](../../../../tests/check-doc-links.mjs)、[`tests/check-doc-drift.mjs`](../../../../tests/check-doc-drift.mjs)、[`tests/check-code-standards.mjs`](../../../../tests/check-code-standards.mjs)、[`deny.toml`](../../../../deny.toml)。

## 已知边界

- `cargo audit`/`cargo deny` 需要已安装对应工具和可用的漏洞库/registry 数据；本地 run-all 与 CI audit job 都显式执行，功能集成场景不重复拉取漏洞库，只验证接线与配置。
- 代码规模门禁允许测试文件最多 1500 行；新功能按小类拆分文件，避免单文件继续膨胀。
- 旧的按模块聚合套件、golden、旧内联测试和大段历史文档已移除；门禁不再为旧资产保留豁免。
- `check-feature-map.mjs` 校验四份产物、ID 与分支矩阵；同时校验“自动化”列（4 列表头/转义、受控词表与括号限定、`单元`→单元模块测试数、`集成`/`浏览器`→场景及 browser 标志、`跨层契约脚本`→真实 check/group 组名）并报实际行号；`HTTP`/`静态`/`CI`/`纯函数`/`真实运行`/`启动失败`/`播放条件`/`手动探针` 只做词表结构校验，不假装验证。
- 源码契约脚本只读仓库内 authored 源码（`web/src/**`、`src/server.rs` 等）与 `web/build.mjs`，不读取构建产物或浏览器状态；因此它在 CI 的 Ubuntu 与 Windows `test` job 中都能先于构建运行。行为可观测的页面/HTTP/导出交互不进入该脚本，仍由 Rust 行为测试与真实 Chrome 集成覆盖。
- `check-doc-drift.mjs` 依赖本机 Repowise（固定 0.66.0）；CI 在 Linux `test` job 与 docs job 安装并运行，Windows `test` job 不运行（与功能集成一致）。`doc-drift --check` 只校验可解析的路径/链接/锚点/命令且置信度 ≥0.70，不查反引号符号名、不证明散文为真；示例或历史引用使用 `<!-- repowise-drift-ignore -->`，真实过期引用必须修复。图谱守卫测试与 arch-index 自检在 Linux/Windows `test` job 均运行；arch-index selftest 在 `rg` 缺失时回退 JS 扫描并提示。
