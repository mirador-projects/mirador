# 2026-12-27 单元测试去耦、显式环境注入与静态契约治理

## 1. 范围与用户需求

用户先要求找出单元测试中相互耦合的部分、说明为什么这样实现并给出拆分方案；在确认方案后要求把方案完整落地，包括生产侧配置/PATH 显式注入、测试去环境耦合、SET-04 实时时序与外部工具处理、plugins 超级测试拆分与重复覆盖清理、静态源码契约分层治理，不再以“后续步骤”为由缩范围。

本次完整实施：

- **生产侧显式环境注入**：settings 配置目录解析、plugin `plugins.toml` 读写、`PluginHostEnv`、系统工具/外部 manifest 的 PATH 解析、formatter 子进程环境、设置页与全局页的共享配置目录全部改为显式传递；进程环境只在启动入口与用户级 CLI 边界读取一次。
- **测试去耦合**：settings 9 个 `#[ignore]` helper 降为 1 个（仅 ProjectDirs 回退）；plugins 删除 `ENV_LOCK`/`EnvScope`/`set_var`，改用 `PluginHostEnv`；media/security/ui/export 用无宿主读取的 `builtins_without`；settings 页面测试在 `MIRADOR_CONFIG_DIR=/nonexistent` 下仍通过。
- **时序与外部工具**：SET-04 实时窗口移交真实二进制集成；SEC-09 删除 openssl 缺失时静默跳过；BRW-05 mkfifo 改为显式断言。
- **plugins 超级测试与去重**：plg_03 8→12、plg_07 6→18 拆分；PLG-04/10 的配置/revision/上传校验归 SET-02/03；执行环境断言按 provider 归属迁移；PLG-04 剩余精确断言迁入 SET-03。
- **静态源码契约治理**：新增跨平台 `tests/check-source-contracts.mjs`（392 项检查），删除/迁移私有实现、模板/分支字面量与压缩 CSS 断言；保留 UI shell authored CSS、UI-11 用户文案与 DLV 交付元数据契约；删除 27 个纯静态测试函数。
- **文档与流水线**：规范验证映射/已知边界、权限与验收文档、CHANGELOG、AGENTS 基线、run-all 与 CI 同步更新。

基线：`main` @ `68995cc`；改动留在工作树，未 commit / push。

## 2. 改动与测试映射

| 范围 | 改动 | 覆盖与结果 |
|---|---|---|
| 配置目录/插件配置显式 API | `settings::{config_dir_from, prepare_config_dir_from, plugins_path_display_in}`；plugin `load_plugin_config_in`/`format_max_upload_limit_in`/`plugin_config_revision_in`/`prepare_plugin_config_update_in`/`update_plugin_config_in`；旧无参 API 保留为兼容包装；`prepare` 内部用 `_in` 避免二次读 env | SET-01/02/03 单元改用显式目录 API 与 `PluginHostEnv`；`unit_settings` **50 passed / 1 ignored** |
| 插件宿主环境注入 | 新增 `PluginHostEnv`（config_dir、path_dirs/path_value、home、system_root、exe_plugin_dir；`from_process`/`for_config_dir`/builders）；`PluginHost::load_with_env`；`load` 委托进程快照；discovery/ManifestPlugin 使用显式 PATH；formatter 执行使用 host 保存的环境快照，不再读 `std::env`；删除 `FormatterProcessEnv::from_process` 回退与旧 discovery 包装 | `unit_plugins` **63 passed**；未设环境变量运行测试二进制（`env -i PATH=/usr/bin:/bin HOME=/nonexistent-home MIRADOR_CONFIG_DIR=/nonexistent-config`）仍 **63 passed** |
| 设置页/启动接线 | boot、settings process、global state 使用 `PluginHostEnv::for_config_dir(base_dir)`；全局页/运行单元页渲染与保存使用 `runtime.instance.base_dir` + `*_in` API；移除 `editor` 的进程环境兜底；页面测试新增 base_dir 路径断言 | `unit_settings` 页面测试 26 passed；`MIRADOR_CONFIG_DIR=/nonexistent` 下仍 26 passed；`unit_runtime` 60 passed |
| media/security/ui/export 宿主隔离 | 新增 `tests/support/plugin_host.rs::builtins_without`，按内置插件 records 依赖闭包过滤贡献；media 删除 `ENV_LOCK`/`EnvRestore`/`MIRADOR_CONFIG_DIR` 修改；sec_06/ui_10/export 不再调用 `PluginHost::load` | `unit_media` 23、`unit_security` 24、`unit_ui` 67、`unit_export` 17 全通过；media 无 env 修改 |
| SET-04 / SEC-09 / BRW-05 | SET-04 删除 380ms/220ms 真实等待，实时窗口由 `_page-set04.mjs` 集成覆盖；SEC-09 删除 openssl 静默跳过，正例迁入 `_http-09.mjs`；BRW-05 用 `libc::mkfifo` 显式断言 | `unit_settings`/`unit_security`/`unit_browse` 通过；SET-04、SEC-09 集成在 run-all 中通过 |
| plugins 拆分/去重 | plg_03 8→12（记录/provider 规格/参数、manifest 诊断与规范化）；plg_07 6→18（stderr 分类、输出/超时/busy/双槽、fallback 四分支、执行环境与 filename）；PLG-04/10 配置/revision/上传/执行环境按 SET-02/03、PLG-07 归属收窄；PLG-04 窄测试迁入 SET-03 | `unit_plugins` 最终 **63 passed**（拆分净增 + 静态删除 16）；PLG 规范同步 |
| 静态契约治理 | 新建 `tests/check-source-contracts.mjs`（940 行，392 checks）覆盖 UI-07、SRC-02/04、EXP-01..05、MD-05、PLG-04/06/07/08/09/10 的跨层常量/回退/映射/安全与固定文案；删除 11 个非 plugins + 16 个 plugins 纯静态测试；保留 UI shell authored CSS、UI-11 文案、DLV 交付元数据 | `source contracts OK (392 checks)`；`unit_ui` 67、`unit_export` 17、`unit_source` 13、`unit_markdown` 74、`unit_delivery` 16；脚本登记 run-all + CI Ubuntu/Windows |
| 文档/规范 | 更新 SET-01/02/03/04/06、PLG-03/04/06/07/08/09/10、SEC-09、BRW-05、UI-07/11、SRC-02/04、EXP-01..05、MD-05、DLV-04/05 的验证映射/已知边界；更新 `tests/README.md`、`AGENTS.md`、`CHANGELOG.md`、测试与验收索引 | `check-feature-map`、`check-doc-links`、`check-code-standards` 通过 |

## 3. 设计与原因

- **环境注入的设计**：把“进程环境读取”集中到启动边界：`settings::config_dir`/`prepare_config_dir` 供主程序与用户级 CLI 使用；`PluginHostEnv::from_process`/`for_config_dir` 在启动时快照 PATH/HOME/SystemRoot/exe 插件目录；其余组件只接收显式目录/快照。`PluginHost::load`、无参 `load_plugin_config` 等旧 API 保留为兼容入口并委托新实现，生产路径不再在请求或执行时重读环境。行为等价：设置页仍以启动解析出的共享配置目录显示/保存，`plugin_dirs` 顺序（exe 同级在前、config/plugins 在后、去重）与 formatter 子进程白名单（`env_clear` + PATH/HOME/SystemRoot + NO_COLOR/TERM/CLICOLOR + provider env）不变。
- **为什么保留一个 `#[ignore]` helper**：空白 `MIRADOR_CONFIG_DIR` 回退 `ProjectDirs` 依赖进程级 `HOME`/`XDG_CONFIG_HOME` 与平台目录 API，无法在进程内安全断言；保留同一测试二进制子进程 helper，带 `MIRADOR_TEST_ISOLATED`、超时与严格摘要校验，单独运行会在读环境前失败。其余配置/插件用例全部改为普通并行测试。
- **为什么保留部分静态断言**：UI shell 的 authored CSS 断言用于可读选择器/断点/无障碍契约；UI-11 固定用户可见文案与信息架构；DLV 的 CI/脚本/工具链元数据本身就是交付行为。它们与跨层脚本分工写入规范与 `tests/README.md`。行为可观测的 DOM/HTTP/路由/导出/错误分类由单元行为测试或真实 Chrome 集成覆盖，不再逐字锁源码。
- **去重归属**：SET-02/03 拥有 `plugins.toml` 读写/诊断/revision/暂存/提交/上传上限校验；PLG-04 拥有宿主组合、`[plugins]` 不消费、显式 overrides、`formatter_paths` 生效与共享插件表行为；PLG-07 拥有 system formatter 执行环境与 filename 契约；PLG-03 拥有 manifest 解析/参数/内置工具环境。
- **时序收口**：单元保留确定性锁/会话边界；真实 150ms 节流与约 300ms 延迟删除只在真实二进制集成断言，避免并行负载下的实时窗口偶发。

## 4. 环境

- macOS（Darwin arm64）
- Rust 1.101.0（`rust-toolchain.toml`）
- Node.js v22.22.3
- 真实 `target/release/mirador`、Chromium/Playwright 集成环境
- 日期：2026-12-27

## 5. 命令与结果

| 验证 | 结果 |
|---|---|
| `cargo fmt --all --check` | 通过 |
| `cargo clippy --all-targets --locked -- -D warnings` | 通过 |
| `cargo test --locked` | **526 passed / 0 failed / 1 ignored**（基线 535 / 9） |
| `node tests/check-source-contracts.mjs` | **source contracts OK (392 checks)** |
| `node tests/check-feature-map.mjs` | 13 大类 / 21 小类 / 88 功能点 / **1379** 分支行 / 88 场景 |
| `node tests/check-doc-links.mjs` | **1461** 条通过 |
| `node tests/check-code-standards.mjs` | 生产 135 文件 / 测试 **254** 文件 / 生产函数 **1806**；超限 0 |
| 功能集成 | **88 features / 8599 assertions passed / 0 failed / 0 zero-assertion（115.3s）** |
| `baseline-probe --profile=111` | PASS (profile 111) |
| 源码性能 | 100 KB 136ms / 1 MB 84ms / 10 MB 177ms / 1 MB Rust 150ms，均在预算内 |
| 产物冒烟 | PASS=7 FAIL=0 |
| `bash tests/run-all.sh` | exit 0，`ALL LOCAL CHECKS PASSED` |

相对基线（`68995cc`）：Rust 测试 `535 → 526`（SET-01 父测试拆分 +2、plugins 超级测试拆分 +17、PLG-04 窄测试迁移 -1、静态源码测试删除 -27），ignored `9 → 1`；功能点仍 88，功能断言 `8595 → 8599`，分支行 `1377 → 1379`；测试文件 `249 → 254`；生产文件 135 不变，生产函数 `1785 → 1806`（显式环境 API 与快照构造）；文档链接 `1429 → 1461`。

## 6. 证据

证据目录：[`docs/testing/evidence/2026-12-27/unit-test-decoupling/`](../evidence/2026-12-27/unit-test-decoupling/)。

- [env.txt](../evidence/2026-12-27/unit-test-decoupling/env.txt)：环境版本与时间。
- [cargo-test-summary.txt](../evidence/2026-12-27/unit-test-decoupling/cargo-test-summary.txt)：全量 Rust 各目标结果与 526 passed / 1 ignored / 0 failed 合计。
- [settings-env.txt](../evidence/2026-12-27/unit-test-decoupling/settings-env.txt)：`unit_settings` 50 passed / 1 ignored、唯一 helper 列表、`MIRADOR_CONFIG_DIR=/nonexistent` 页面测试 26 passed、单独 `--ignored` 的预期失败。
- [plugin-env.txt](../evidence/2026-12-27/unit-test-decoupling/plugin-env.txt)：`unit_plugins` 63 passed、无 `set_var`/`ENV_LOCK`、`env -i` 污染环境下 63 passed、media/security/ui/export 目标结果。
- [production-env-injection.txt](../evidence/2026-12-27/unit-test-decoupling/production-env-injection.txt)：生产环境读取点（仅启动/兼容包装）、`load_with_env`/`for_config_dir` 接线与生产 diff 统计。
- [timing-tools.txt](../evidence/2026-12-27/unit-test-decoupling/timing-tools.txt)：SET-04/SEC-09/BRW-05 单元结果与 run-all 中对应集成通过记录。
- [static-contracts.txt](../evidence/2026-12-27/unit-test-decoupling/static-contracts.txt)：392 项契约脚本输出、脚本行数、受影响单元结果与静态迁移摘要。
- [diff-stat.txt](../evidence/2026-12-27/unit-test-decoupling/diff-stat.txt)：最终改动文件清单与统计。
- [run-all-summary.txt](../evidence/2026-12-27/unit-test-decoupling/run-all-summary.txt)：全量验收日志摘要。

## 7. 已知边界与未覆盖项

- **唯一保留的进程环境 helper**：空白 `MIRADOR_CONFIG_DIR` 回退 `ProjectDirs` 仍依赖 `HOME`/`XDG_CONFIG_HOME`，由 1 个 `#[ignore]` 子进程 helper 覆盖；单独运行 `--ignored` 会在读环境前 panic。其余 `unit_settings`/`unit_plugins` 测试不读写进程环境。
- **生产环境读取边界**：`MIRADOR_CONFIG_DIR` 在 `main` 启动/CLI 与兼容无参包装中读取；`PATH`/`HOME`/`SystemRoot` 仅在 `PluginHostEnv::from_process`/`for_config_dir` 启动快照时读取；`instances` 的 `COLUMNS` 仍按终端读取。请求处理、设置页渲染与 formatter 执行不再重读环境。
- **保留的静态契约**：UI shell authored CSS 断言（可读选择器/级联/断点）、UI-11 用户可见文案断言、DLV 构建/CI/门禁元数据断言保留在 Rust；跨层常量、回退/嵌入/安全不变量与固定文案在 `check-source-contracts.mjs`；其余私有实现/模板/压缩 CSS 断言已删除，覆盖依赖对应行为测试与真实 Chrome 集成（Windows CI 仍不跑集成，由脚本 + Rust 行为测试兜底）。
- **Windows 验证**：本机 macOS 未运行 Windows CI；Rust 侧以 `cfg(unix)`/`cfg(not(windows))` 精确门控并做静态检查，Windows 实际构建/测试由 CI 覆盖。
- **未删除的共享辅助**：`PluginHost::load` 与无参 `settings`/plugin config 包装保留用于兼容调用，生产路径已改用显式注入；后续新增生产调用应优先使用 `*_in`/`PluginHostEnv`，不要再从请求或执行路径读取进程 env。

## 8. 结论

原拆分方案的全部项已完成：生产侧配置/PATH 显式注入、测试去除进程环境修改（ignored 9→1）、SET-04 实时窗口迁移、SEC-09 openssl 静默跳过修复、BRW-05 mkfifo 显式断言、plugins 超级测试拆分与重复覆盖清理、静态源码契约迁移到跨平台 392 项契约脚本、规范/文档/计数与全量验收同步。`bash tests/run-all.sh` 输出 `ALL LOCAL CHECKS PASSED`；改动留在工作树，未 commit / push。
