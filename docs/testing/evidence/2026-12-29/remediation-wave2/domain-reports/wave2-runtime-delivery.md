# Wave 2 报告：runtime + delivery 域测试/夹具/规范真实化

- 日期：2026-12-29
- 范围：`tests/integration/{runtime,delivery}/**`、`tests/unit/{runtime,delivery}/**`、`tests/fixtures/{runtime,delivery}/**`、`docs/features/{runtime,delivery}/**`；只额外写本文件 `.logs/audit/wave2-runtime-delivery.md`。
- 约束遵守：未改生产代码（`src/**`、`web/**`）；未改共享文件 `tests/support/harness.mjs`、`tests/check-*.mjs`、`tests/run-feature.mjs`、`tests/feature-taxonomy.json`、`docs/architecture.md`、`docs/testing/**`、`CHANGELOG.md`、`AGENTS.md`、`tests/README.md`、其他域文件、`.logs/audit` 其他文件；未运行 `check-feature-map --write`；未做 git 提交/分支操作（仅用只读 `git status/diff` 自查改动清单）。
- 依据：`.logs/audit/REMEDIATION-PLAN.md`（Wave 2、D14、D15）、`BACKLOG.md`、`DECISIONS.md`、`.logs/audit/runtime-delivery.md`（F-01..F-25）、Wave 1 后的 harness 能力（`stop({writeStopFile:false,waitForSettingsExit:false})`、`mustWaitFor`）。

## 1. 结论与 finding 关闭情况

本域 Wave 2 清单 23 项（F-01/F-02..F-10/F-12..F-22/F-25；F-11/F-23/F-24 属 Wave 4）全部处理：

| 状态 | finding | 说明 |
|---|---|---|
| fixed+verified | F-01、F-09 | RUN-09 新增不写 stop 文件的主锁失效自退出与 SIGKILL 场景；harness 侧 Wave 1 已提供能力（本次只使用，不改 harness） |
| fixed+verified | F-02、F-03 | RUN-04 单元移除标准库恒真断言 + 新增多根源/托管 TLS 保序集成 + D14 损坏/旧格式源副本残留集成；规范 :35/:40/:41 对齐 |
| fixed+verified | F-04 | RUN-03/RUN-05 集成新增旧单根 `root` 记录清理（不阻止同名重跑、不出现在 `instances`） |
| fixed+verified | F-05 | RUN-10 集成新增 160/120/80/60/46/45/40 宽度、30 列钳制、无效/缺失 `COLUMNS` 回退、多根宽终端 TTY/JSON；RUN-10 单元新增 40–45 堆叠与 46 表格边界 |
| fixed+verified | F-06、F-18 | DLV-01 集成补 `tablelayout.js`（10 产物）；9→10 统一（规范+夹具 README）；`build.rs` 变更跟踪/`npm ci` 文案静态断言 |
| partially fixed | F-07 | 本域全部规范矩阵/验证映射校准并写明跨功能交叉引用；`check-feature-map.mjs` 不校验“自动化”列属共享文件，未改，已在 DLV-04 已知边界记录并由本报告列为需 Lead 处理 |
| fixed+verified | F-08 | DLV-05 集成新增临时复制 runner+harness+合成模块的行为测试：零断言/崩溃/缺 summary、夹具隔离/清理、过滤/`--jobs 2`、缺 Chrome/缺 Expect 显式失败 |
| fixed+verified | F-10 | RUN-02 夹具 README 修正为严格加载（损坏 TOML/旧 `root`/`[roots]` 结构硬失败；仅非根字段容错） |
| fixed+verified | F-12 | RUN-09 集成在 `SIGSTOP` 暂停主进程期间调用 `instances`，验证 live code 待处理 `restart.toml` 保留且被消费 |
| fixed+verified | F-13 | RUN-08 集成+单元新增过期全局链接（404 + `--global` 提示 + 链接移除 + 旧会话 404） |
| fixed+verified | F-14 | RUN-11 集成断言真实记录的 `effective.roots` 顺序与 `default_root`；单元补 `[effective]` roots 往返 |
| fixed+verified | F-15 | RUN-01 集成新增 `--format-max-concurrency 16` 边界成功启动与落盘 |
| fixed+verified | F-16 | RUN-03 集成新增同名运行中带非法选项（`--max-preview abc`、`--archive-max-bytes 0`）仍退出 0 且不改配置 |
| fixed+verified | F-17 | RUN-07 集成新增旧设置进程 3 秒超时、ready `ERROR:`（经 `settings-link` 全链路）、设置进程提前退出失败路径；5 秒等待超时分支未自动化并写入规范/README 已知边界 |
| fixed+verified | F-19 | DLV-02 显式使用 `target/release/mirador`（缺失即失败，不回退 debug） |
| fixed+verified | F-20 | 修正 `_cli-run02`、`_ops-run07`、`_ops-run08`、`_cli-run05` 名不副实断言；`ops.mjs` 弱收尾断言改为真实 HTTP 可用性断言 |
| fixed+verified | F-21 | 修正 RUN-04/05/06/07/10/11 夹具 README 与实际场景/参数不符的描述，跨功能覆盖写明归属 |
| fixed+verified | F-22 | RUN-04 同源复制分支直接请求夹具 `page.html`；RUN-01 集成请求夹具 `notes.txt`；RUN-03 删除未用 `root/notes.txt` 并更新 README |
| fixed+verified | F-25 | DLV-03 单元新增 `tests/fixtures/baseline` 文件系统不存在断言（脚本不引用 + 目录不存在） |
| Wave 4 保留 | F-11、F-23、F-24 | 属架构/测试解耦工作流（未在本 Wave 范围；未改动） |

### D14 / D15 决策关闭

- **D14**：按“副本已写入目标 `settings.toml`、保留 `run.lock`、无 `.bak`、无运行记录、不可再用 `--from` 重试”补集成并统一规范；`RUN-04.md` 分支矩阵与验证映射已对齐；`_cli-run04.mjs` 覆盖旧 `root`、损坏 TOML、`[roots]` 结构错误、已存根路径不存在四类源。
- **D15**：DLV-01 统一 10 个产物并在集成补 `tablelayout.js`；RUN-11 验证映射改“23 项（另有 `_run11_instances_tty.rs` 的 TTY 渲染 1 项）”（`run_11_multi_root_cli.rs` 实测 23 个 `#[test]`，+ TTY helper 1 项）；RUN-02/04/05/06/07/08/09/10/11 的映射与矩阵按实际断言校准。

## 2. 改动文件（全部在授权范围内）

### 测试代码（18 个）
- `tests/integration/runtime/_cli-run01.mjs`：并发 16 边界成功启动；`notes.txt` 读取（F-15、F-22）。
- `tests/integration/runtime/_cli-run02.mjs`：错误标签修正（F-20）。
- `tests/integration/runtime/_cli-run03.mjs`：同名运行中忽略非法参数；旧单根记录清理与 `[[roots]]` 重建（F-04、F-16）。
- `tests/integration/runtime/_cli-run04.mjs`：同源复制请求夹具 `page.html`；多根源+托管 TLS 复制保序与显式多根覆盖；D14 四类损坏/旧格式/非法根源副本残留（F-02、F-03、F-22）。
- `tests/integration/runtime/_cli-run05.mjs`：旧单根记录清理；dead-code restart 断言标签修正（F-04、F-20）。
- `tests/integration/runtime/_cli-run11.mjs`：运行记录 `effective.roots` 顺序与 `default_root` 断言（F-14）。
- `tests/integration/runtime/_runtime-helpers.mjs`：新增 `parseArrayTableSection`，`readRecord(s)` 附带 `effectiveRoots`（F-14）。
- `tests/integration/runtime/ops.mjs`：RUN-10 扩展宽度/钳制/`COLUMNS` 回退/多根 TTY+JSON；局部 PTY helper（不改共享 harness）；弱断言改正（F-05、F-20）。
- `tests/integration/runtime/_ops-run07.mjs`：失败路径（旧进程超时、ready `ERROR:`、提前退出）+ `realpath`/`holdFlock` 引入；标签修正（F-17、F-20）。
- `tests/integration/runtime/_ops-run08.mjs`：全局链接过期（新进程独立验证并清理）；标签修正（F-13、F-20）。
- `tests/integration/runtime/_ops-run09.mjs`：主锁失效自退出（不写 stop 文件）、SIGKILL 清理、暂停主进程期间 `instances` 保留 live restart 请求；写明剩余真实时序 sleep 理由（F-01、F-09、F-12）。
- `tests/integration/delivery/build.mjs`：10 产物（含 `tablelayout.js`）；构建跟踪/`npm ci` 断言；DLV-02 显式 release 二进制（F-06、F-18、F-19）。
- `tests/integration/delivery/quality.mjs`：DLV-05 复制 runner+harness 行为测试（失败处理/隔离/过滤并发/缺工具）（F-08）。
- `tests/unit/runtime/ops.rs`：40–45 堆叠与 46 表格边界、ASCII `...` 排除（F-05）。
- `tests/unit/runtime/ops/run_08_global_settings.rs`：新增 `expired_global_link_is_rejected_and_removed`（F-13；unit_runtime 85 项）。
- `tests/unit/runtime/cli/run_04_from_copy.rs`：删除标准库恒真断言，改为运行单元定位 canonicalize/别名拼写关系测试；注释明确真实复制/TLS 改写由集成覆盖（F-02）。
- `tests/unit/runtime/cli/run_11_multi_root_cli.rs`：记录带 `[effective]` roots 的序列化/反序列化往返（F-14；保持 23 项、文件 1486 行 <1500）。
- `tests/unit/delivery/build.rs`：`build.rs` 变更跟踪列表/`npm ci` 文案断言；旧 baseline 路径文件系统不存在（F-18、F-25）。

### 夹具（14 README 修改 + 1 文件删除）
- README：`tests/fixtures/runtime/cli/{RUN-01,RUN-02,RUN-03,RUN-04,RUN-05,RUN-06,RUN-11}/README.md`、`tests/fixtures/runtime/ops/{RUN-07,RUN-08,RUN-09,RUN-10}/README.md`、`tests/fixtures/delivery/build/{DLV-01,DLV-02}/README.md`、`tests/fixtures/delivery/quality/DLV-05/README.md`。
- 删除：`tests/fixtures/runtime/cli/RUN-03/root/notes.txt`（未使用；RUN-03 README 同步为仅 `hello.md`）。

### 规范（16 个功能点）
- `docs/features/runtime/cli/{RUN-01..RUN-06,RUN-11}.md`、`docs/features/runtime/ops/{RUN-07..RUN-10}.md`、`docs/features/delivery/{build/DLV-01..03,quality/DLV-04..05}.md`：矩阵“自动化”列按实际覆盖层级修正、跨功能点覆盖改为明确交叉引用、验证映射写明真实测试名/文件与未自动化边界（如 RUN-07 5s 超时、RUN-07 主锁失效归 RUN-09、RUN-11 旧记录归 RUN-03/RUN-05、RUN-10 多根 JSON/TSV 归 RUN-11 等）；DLV-04 记录 `check-feature-map` 不校验自动化列的已知边界。

## 3. 测试结果（本轮真实执行）

| 命令 | 结果 |
|---|---|
| `cargo test --test unit_runtime --locked` | **85 passed / 0 failed / 0 ignored**（原 84，新增 RUN-08 过期单测 1 项） |
| `cargo test --test unit_delivery --locked` | **16 passed / 0 failed** |
| `node tests/run-feature.mjs RUN-01 RUN-02 RUN-03 RUN-04 RUN-05 RUN-06 RUN-07 RUN-08 RUN-09 RUN-10 RUN-11 --jobs 1` | **11 features / 1433 assertions passed / 0 failed**（RUN-01 234、RUN-02 142、RUN-03 82、RUN-04 103、RUN-05 47、RUN-06 55、RUN-07 124、RUN-08 110、RUN-09 93、RUN-10 191、RUN-11 252） |
| `node tests/run-feature.mjs DLV-01 DLV-02 DLV-03 --jobs 1` | **3 features / 102 assertions passed / 0 failed**（DLV-01 71、DLV-02 23、DLV-03 8） |
| `node tests/run-feature.mjs DLV-05 --jobs 1` | **1 feature / 35 assertions passed / 0 failed**（含 perf-source 4 组预算与复制 runner 行为测试） |
| `node tests/run-feature.mjs DLV-04 --jobs 1` | **26 passed / 1 failed**；唯一失败为 `cargo fmt --all --check` 报 `tests/unit/ui/interaction/ui_10_assets.rs:642/667`（**UI 域并发改动，不属本域；本报告末尾列出**） |
| `node tests/check-feature-map.mjs` | **feature map OK**：93 features / **1594** 分支行（本域新增 RUN-07、RUN-09 共 2 行；其余来自其他域并发改动）/ 93 场景；未 `--write` |
| `node tests/check-doc-links.mjs` | **doc links: ok (2327 checked)** |
| `node tests/check-code-standards.mjs` | 本域运行期间一次受其他域 `tests/integration/plugins/format.mjs`（1522 行）影响；随后复跑为 **ok**（生产 169 / 测试 269 / 函数 2257，超限 0） |
| `rustfmt --edition 2024 --check`（本域改动的 5 个 Rust 文件） | 通过；`cargo fmt --all --check` 仅剩 UI 域 `ui_10_assets.rs` |
| `node tests/run-feature.mjs RUN-05 RUN-07 --jobs 1`（标签修正后复跑） | 47 + 124 = 171 passed / 0 failed |
| `node tests/run-feature.mjs RUN-08 --jobs 1`（过期用例重构后复跑） | 110 passed / 0 failed |

说明：`tests/run-feature.mjs` 会在临时目录复制夹具并在结束时清理；本轮未写入其他仓库文件。DLV-05 的复制 runner 行为测试会启动真实 `node` 子进程与真实二进制（`MIRADOR_BIN` 指向当前集成二进制），耗时约 100s（主要是既有的 perf-source）；DLV-01 真实 `npm run build:web` 约数十秒。

## 4. 新发现 / Wave 3 候选（行为缺陷，不留下红色测试）

1. **设置进程在“链接已生成但 ready 写入失败/提前退出”时留下陈旧链接与 settings origin（建议 Wave 3 修复）**
   - 触发：`settings-link` 启动的 `__settings-serve` 在 `run_settings_process`（`src/server/settings_ui/process.rs:196-227`）中先生成 `settings-link.toml`、写回 `record.settings_origin/settings_port`，随后 `write_ready_file` 失败（如 `run/<code>.settings.ready` 被目录占用/不可写）或进程立即退出。
   - 实测（RUN-07 提前退出子用例，临时目录手工复现）：命令退出 1 并报 `设置页进程已退出（exit status: 1）`（正确），但 `instances/<unit>/settings-link.toml` 仍保留；运行记录 `settings_origin`/`settings_port` 指向不存在的 origin；`instances --json` 显示 `settings_started: true`；另在 `run/` 留下 `run/<code>.settings.toml.tmp`（`fsutil::atomic_temp_path` 以 `.toml.tmp` 命名，下次 `cleanup_stale_runtime` 会删）。
   - 现有 RUN-07 集成只对**在生成链接前失败**的 ready `ERROR:` 路径断言无链接/无 origin（已通过）；上述“生成后失败”路径未在规范中定义清理语义。建议 Wave 3：在 `run_settings_process` 生成链接后的任何错误/退出路径统一 `revoke_if_hash`、清理 `settings_origin`、remove ready/stop/temp；并在规范补失败清理矩阵。**未把错误行为写进断言/规范，仅记录。**
2. **`launchBrowser` 缺少 `child.on('error')` 处理（测试基建，Wave 4/Lead）**
   - 缺 Chrome 时 `spawn` 触发未捕获 `error`，复制 runner 探针表现为子进程崩溃（仍非静默跳过、总退出码 1）；DLV-05 断言按“显式失败（stderr 含 missing-chrome 路径）”验证。建议在 `tests/support/harness.mjs:604-623` 增加 spawn error 监听，让错误走 `browser launched` 断言（共享文件，本 Wave 不改）。
3. **harness `stop()` 默认 `writeStopFile=true` 仍保留（Wave 1 选择兼容默认）**：本域 RUN-09 用显式 `{writeStopFile:false, waitForSettingsExit:false}` 覆盖主锁失效路径；如后续要落实 Wave 1“默认不替场景写 stop”，需共享 harness 变更并回归其他域场景。
4. **`check-feature-map.mjs` 不校验矩阵“自动化”列**：本域已人工校准并把跨功能覆盖写成明确交叉引用；建议后续给 checker 增加自动化列枚举/交叉引用校验（共享文件 + 可能影响其他域，需 Lead 统一安排）。

## 5. 未完成 / 需 Lead 处理

- **DLV-04 集成目前因其他域失败**：`cargo fmt --all --check` 仅剩 `tests/unit/ui/interaction/ui_10_assets.rs`；`check-code-standards` 已恢复 ok；`check-doc-links` ok；DLV-04 其余 26 条断言通过。请 Lead 在 UI 域格式化后复跑 DLV-04/全量；本域不修改 UI 文件。
- 本域 Wave 4 项 **F-11（global/unit 设置进程与链接会话逻辑复制）**、**F-23（RUN-05/RUN-09 单元测试成对重复、`sha256_hex` 重复）**、**F-24（TTY 解析/宽度 helper 与记录构造器重复）**未处理，保持 BACKLOG open。
- F-17 的“等待 ready 5 秒超时”分支未自动化（需挂起设置子进程）；已在 RUN-07 规范/夹具 README 写明。
- F-07 的共享 checker 自动校验（上述第 4 条）未实现，需 Lead 决定是否纳入共享基础设施工作流。
- BACKLOG 建议更新：runtime-delivery F-01/F-02/F-03/F-04/F-05/F-06/F-08/F-09/F-10/F-12/F-13/F-14/F-15/F-16/F-17/F-18/F-19/F-20/F-21/F-22/F-25 → `fixed+verified`；F-07 → `fixed+verified`（本域规范/映射）或保留说明（checker 自动校验待办）；F-11/F-23/F-24 保持 open（Wave 4）。
- 计数变化（供 Lead 汇总）：本域集成断言合计 runtime 1433 + delivery（71+23+8+27+35=164，其中 DLV-04 含 1 条外部 fmt 失败但断言已执行）；unit_runtime **85**（+1）；unit_delivery **16**（不变）；本域分支行 **+2**（RUN-07 启动失败、RUN-09 主实例锁失效自退出）；夹具 README 14 份、删除 1 个未用夹具文件；规范 16 份。全仓基线数字请以 Lead 最终 `run-all` 与 `check-feature-map` 为准（并发其他域改动会使 1594 等总数继续变化）。

## 6. 本域事实清单（核对用）

- RUN-04 多根 + 托管 TLS：`_cli-run04.mjs` 新增 `cfg-multi-tls` 场景（`src-multi` → `dst-multi` / `dst-multi-override`），断言 `[roots]` 顺序 `设计 → 文档`、TLS 路径改写、HTTPS 200、源配置不变。
- RUN-04 D14：`copied-legacy`、`copied-corrupt`、`copied-bad-roots`、`copied-missing-root` 四类目标；断言退出 1、错误文案、副本字节、无 `.bak`、`run.lock` 保留、无 trust/运行记录、重试报“运行单元已存在”。
- RUN-09：`instances` 暂停验证（`SIGSTOP`/`SIGCONT`）位于外部重启请求块；主锁失效（`server.stop({writeStopFile:false, waitForSettingsExit:false})`）与 SIGKILL 块位于原主进程退出块之后，使用独立配置目录 `config-lock-miss`、`config-sigkill`。
- RUN-08：过期全局链接在 stop 验证之后用全新 `settings-link --global` 进程验证并停止清理，避免破坏原“stop 文件 → 链接移除”断言。
- DLV-05：`runner-probe` 临时树复制 `tests/run-feature.mjs` + `tests/support/harness.mjs`（不改仓库共享文件），合成 `PRB-01..06`；缺失 Expect 用 `PATH=<空目录>` 运行真实 `RUN-10` 验证；缺失 Chrome 用不存在的 `CHROME` 路径验证非静默失败。
- 夹具一致性：RUN-02 README 与严格加载一致；RUN-03 仅 `hello.md`；RUN-04 `page.html` 被同源复制分支真实请求；RUN-05/06/07/10/11 的 README 与实际场景/参数一致；DLV-01 10 产物、DLV-02 release 冒烟、DLV-05 runner 行为测试均有对应说明。
