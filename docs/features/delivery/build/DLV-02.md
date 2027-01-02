---
id: DLV-02
fixture: tests/fixtures/delivery/build/DLV-02
unit: tests/unit_delivery.rs::build::dlv_02_toolchain_and_ci
integration: tests/integration/delivery/build.mjs
---

# DLV-02 工具链固定、CI 矩阵与发布/产物冒烟

## 行为

仓库用 `rust-toolchain.toml` 固定开发/测试/发布工具链为 **Rust 1.101.0**（含 rustfmt、clippy），`.node-version` 固定 **Node.js 22.23.5**。`Cargo.toml` 仍声明 `rust-version = "1.93"` 作为最低支持版本（MSRV）。CI 常规 `test` 任务、`audit` 任务和 Release 使用显式 1.101.0；`msrv` 任务单独安装 1.93.0 并用 `cargo +1.93.0 check --locked --all-targets --features test-support` 验证；本地与 CI 都通过 `rust-toolchain.toml`/`.node-version` 读取同一套版本。

PR CI（`.github/workflows/ci.yml`）只在 `pull_request` 与 `workflow_dispatch` 运行，按改动区分 docs-only：`changes` job 调用 `scripts/ci-docs-only.sh` 分类，全部改动属于文档类（任意 `*.md`、`docs/`、`tests/fixtures/**` 夹具数据，见 [docs/audit/README.md](../../../../docs/audit/README.md)「文档类修改」）时只跑 `docs` job，否则跑完整 CI；`test` 矩阵为 `ubuntu-24.04` 与 `windows-latest`（macOS 不在 PR 测试矩阵，保留在发布构建）。Linux 跑 fmt、clippy、Rust 测试、模块集成、基线探针、性能、产物冒烟、依赖审计；Windows 跑 Rust 测试/构建与静态检查，跳过浏览器/PTY 集成。`msrv` job 只做构建检查；`baseline` job 下载固定 Chromium 111/109/105 跑基线探针；`audit` job 跑 `cargo audit` 与 `cargo deny`。

Release（`.github/workflows/release.yml`）由 `v*` tag 触发，构建 4 个目标：`aarch64-apple-darwin`、`x86_64-unknown-linux-musl`、`aarch64-unknown-linux-musl`、`x86_64-pc-windows-msvc`。每个目标编译 Web、使用 `MIRADOR_WEB_PREBUILT=web/dist` 构建二进制、跑 `tests/smoke-artifact.sh`、打包并上传 artifact；publish 校验 tag 与 Cargo.toml version、生成 `SHA256SUMS`、以生成式 release notes 发布。

## 分支矩阵

| 分支 | 条件 | 期望 | 自动化 |
|---|---|---|---|
| 版本固定 | 仓库文件/CI/Release | rust-toolchain、CI、Release 都为 1.101.0；Node 由 `.node-version` 提供 | 单元 + 静态 + 集成（rustc） |
| MSRV | msrv job | 1.93.0 单独安装；`cargo +1.93.0 check --locked --all-targets --features test-support` | 静态 + CI |
| PR 矩阵 | pull_request | Ubuntu + Windows；Linux 才跑 fmt/clippy/集成/PTY/perf/smoke | 静态 |
| docs-only | 全部改动为文档类（任意 `*.md`、`docs/`、`tests/fixtures/**` 夹具数据） | `changes` 调用 `scripts/ci-docs-only.sh` 判定 `docs_only=true`；只跑 `docs` job（文档链接、功能追踪、文档一致性、文档引用漂移），代码 job 跳过 | 静态 + 集成 |
| 发布目标 | tag `v*` | 4 个目标均构建、smoke、打包、上传 | 静态 + CI |
| 发布校验 | tag 与 Cargo 版本不一致 | publish 步骤失败 | 静态 |
| 产物冒烟 | release 二进制 | 目录、Markdown、资产、下载、CSP、nosniff 检查 | 集成（smoke-artifact.sh） |

## 验证映射

- 夹具：[`tests/fixtures/delivery/build/DLV-02/README.md`](../../../../tests/fixtures/delivery/build/DLV-02/README.md)。
- 单元测试：`tests/unit_delivery.rs::build::dlv_02_toolchain_and_ci`（解析 Cargo/rust-toolchain/.node-version/CI/Release）。
- 集成测试：`tests/integration/delivery/build.mjs` 的 `DLV-02`（真实 rustc 版本、工作流固定版本、显式对 `target/release/mirador` 运行 `smoke-artifact.sh`）。
- 实现入口：[`rust-toolchain.toml`](../../../../rust-toolchain.toml)、[`.node-version`](../../../../.node-version)、[`Cargo.toml`](../../../../Cargo.toml)、[`.github/workflows/ci.yml`](../../../../.github/workflows/ci.yml)、[`.github/workflows/release.yml`](../../../../.github/workflows/release.yml)、[`tests/smoke-artifact.sh`](../../../../tests/smoke-artifact.sh)。

## 行为边界/非目标

- macOS 测试仍不在 PR CI 矩阵中（runner 容量限制）；macOS 由本地开发与 Release 构建覆盖。
- 产物冒烟场景显式使用 `target/release/mirador`（不回退 debug）；`run-all.sh` 在功能集成前构建 release，单独运行 DLV-02 需先 `cargo build --release --locked`，缺失即失败。
- Release 的 notes 由 GitHub 生成；不再从旧文档目录读取固定版本的发布说明。
- 本地开发机若用 fnm 等工具自动读取 `.node-version`，需自行切换；核心固定的是 Rust 工具链与 CI 安装的 Node 版本。
