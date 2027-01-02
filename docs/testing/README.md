# 测试与验收

功能验收按「功能大类 → 功能小类 → 功能点」组织；功能树、规范与测试映射的唯一入口是 [`docs/features/README.md`](../features/README.md)，测试结构、场景约定与夹具规则见 [`tests/README.md`](../../tests/README.md)。

## 分层

| 层级 | 入口 | 覆盖 |
|---|---|---|
| Rust 单元/契约 | `tests/unit_<category>.rs` → `tests/unit/<category>/<subcategory>.rs` | 纯函数、类型、解析、编码、配置、渲染、插件宿主、静态契约 |
| 功能集成 | `tests/integration/<category>/<subcategory>.mjs` | 真实二进制、真实配置目录、真实 PTY/HTTP/浏览器、真实 Worker/行定位/导出等 |
| 工程门禁 | `tests/run-all.sh` 与 CI | typecheck、fmt、clippy、cargo test（`--features test-support`）、功能追踪、文档一致性、源码契约、架构规则、arch-index 自检、文档链接、文档引用漂移、CSS/JS 基线、代码规模、依赖审计、基线探针、性能、产物冒烟 |

跨层静态契约集中在 [`tests/check-source-contracts.mjs`](../../tests/check-source-contracts.mjs)（**66 项检查**，以 `node tests/check-source-contracts.mjs` 输出为准）：只保留行为测试难以稳定观察的真实计时/尺寸常量、安全/CSP 与内部标记边界、资源嵌入/构建接线与样式表级联顺序、旧内核回退（`@supports`/打印）、单一来源委托与少量行为测试覆盖不到的固定文案。行为可观测的页面 DOM/HTTP/导出/文案由 Rust 行为测试、Node 纯函数行为断言（`tests/integration/export/_web-pure.mjs`、`tests/integration/plugins/_format-09-pure.mjs`）与真实 Chrome 集成覆盖；私有签名、实现表达式、压缩产物匹配与重复覆盖原则上不进入契约；当前保留的跨层接线/公式断言（MED-02 host、`app.ts` 共享运行时、PLG-08 Worker 入口与嵌入资产、EXP-02 进度常量、SRC-04 防抖、EXP-03 表格运行时、UI-10 运行时装配）与 `ui_12_shell_contract.rs` 源码级契约见 [`tests/README.md`](../../tests/README.md) 的测试支持与协议边界。UI shell 的 authored CSS 规则断言（`tests/unit/ui/shell/`）与 `app_css()` 压缩规则断言（`ui_06`/`ui_09`/`ui_10`/`ui_12`）同样在 [`tests/README.md`](../../tests/README.md) 说明；集成 harness 的 `instances --json`/`settings-link --json`/运行记录/停止文件协议见该文件「测试支持与协议边界」。模块分层、依赖、环、共享词汇与 DOM 契约登记（R-VOCAB-04：字面 class/id/data-* 选择器与 data-* 属性名须登记在 `web/src/contracts/dom.ts`）由 [`tests/check-architecture.mjs`](../../tests/check-architecture.mjs) 全量强制（零违规、无基线/无例外/无警告放行；已接入 `run-all.sh`、`scripts/dev-fast.sh` 与 CI `test` job）。全局入口文档、`docs/architecture.md` 与功能规范的计数/版本/契约示例/命令引用/遗留措辞由 `node tests/check-doc-consistency.mjs` 确定性校验（不依赖 Repowise），没有延后允许清单。CSS 级联顺序、声明所有权（零跨文件/同文件覆盖）、死 token 与 vendored 死规则由 `tests/check-css-baseline.mjs` 严格强制（无预算/无白名单）。

每个功能点必须有：规范 `docs/features/<category>/<subcategory>/<ID>.md`、夹具 `tests/fixtures/<category>/<subcategory>/<ID>/`、单元模块、集成场景。`node tests/check-feature-map.mjs` 会校验四者一一对应并生成功能目录。

`check-feature-map.mjs` 同时是分支矩阵的真实性门禁：每个规范的分支矩阵必须有 4 列表头（末列 `自动化`），每个数据行 4 列且自动化单元格非空（单元格内字面量 `|` 写成 `\|`）；自动化列只接受受控词 `单元`、`集成`、`浏览器`、`HTTP`、`跨层契约脚本`、`静态`、`CI`、`纯函数`、`真实运行`、`启动失败`、`播放条件`、`手动探针`（允许括号限定，声明之间用 `+`、`/` 或 `、` 分隔；`源码契约`/`静态检查`/`浏览器集成` 等同义写法归一；括号外不得写自由文本，跨功能点覆盖写入括号交叉引用）。门禁核对可验证映射：`单元` → 功能点单元模块存在且至少含一个 `#[test]`/`#[tokio::test]`；`集成` → 集成场景存在；`浏览器` → 场景 `browser !== false`；`跨层契约脚本` → `tests/check-source-contracts.mjs` 含该功能点 ID 检查分组。`HTTP`/`静态`/`CI`/`纯函数`/`真实运行`/`启动失败`/`播放条件`/`手动探针` 仅做词表与结构校验（`手动探针` 表示未纳入自动化），门禁不假装执行 CI、静态检查或手动探测。完整规则与示例见 [`tests/README.md`](../../tests/README.md) 的「分支矩阵与自动化列规则」。

## 运行

```bash
node tests/run-feature.mjs --list        # 查看全部功能点
node tests/run-feature.mjs RUN-10        # 单个功能
node tests/run-feature.mjs runtime/ops   # 单个小类
cargo test --test unit_runtime --locked --features test-support   # 单一大类单元测试
node tests/check-feature-map.mjs         # 功能追踪（含分支矩阵自动化列门禁）
node tests/check-doc-consistency.mjs     # 文档计数/版本/契约示例/遗留措辞一致性
node tests/check-source-contracts.mjs    # 跨层源码契约（外部常量/安全不变量/嵌入接线）
node tests/check-architecture.mjs        # 架构规则（分层/依赖/环/共享词汇；零违规）
node tests/check-doc-links.mjs            # 相对 Markdown 链接
node tests/support/harness-selftest.mjs  # harness 兼容/协议解析与布局规则离线自测
node tools/graph/arch-index/selftest.mjs # 功能映射 + CSS 使用表自检
MIRADOR_USER_ACCEPTED=1 bash tests/run-all.sh  # 用户验收通过且明确要求全量验收或准备合并/发布时（脚本门禁，见 AGENTS.md）
node tests/visual-story.mjs --out <目录> # 仅用户明确要证据时；缺省写临时目录
```

Rust 单测/契约测试、clippy 与 msrv check 统一带 `--features test-support`；生产 `cargo build --release --locked` 不带该 feature。

`bash tests/run-all.sh` 在实时输出到终端的同时，把完整日志写入固定的 `.logs/run-all.log`；`.logs/` 已在 `.gitignore` 中排除，验收日志不进入 Git。需要改路径时可设置 `MIRADOR_RUN_ALL_LOG`。全量验收只在用户验收通过且明确要求、或准备合并/发布代码类改动时运行：未带 `MIRADOR_USER_ACCEPTED=1` 会直接退出并提示；文档类修改不跑全量，只跑文档检查。方案确认后，开发阶段（全量测试前）可本地提交（不 push；一个需求可多次 commit），无需逐次等待用户验收；收尾审计后完成验收准备（测试夹具 + 用户验收步骤）并进入验收阶段，验收通过或用户明确要求后进入测试阶段（全量测试）→ PR 前全量审计 → 提 PR/合并 → 发布前全量审计 → 发布阶段（push/PR/合并/发布仅在用户明确要求时执行）。

CI 在 PR 上运行 Linux/Windows；Linux 跑浏览器/PTY 集成与全部门禁，Windows 跑 Rust 测试、类型检查与构建。PR 不跑 macOS，macOS 由本地与 Release 构建覆盖；最低 Rust 1.93、固定 Chromium 111/109/105、依赖审计各自是独立 job。CI 绿灯不替代 PR 前全量审计与发布前全量审计。

## 验收、证据与压测（按需）

- **默认流程**：收到需求先做只读分析并给出方案（方案未确认前不建分支、不改文件、不跑会改状态的命令、不提交）→ **方案确认**（向用户说明方案并等待确认；含界面/文案审核；用户明确授权直接实施或同一已确认方案续做除外）→ 方案确认后，动手改文件前按「分支先行」从最新 `main` 建分支 → 开发与局部验证 → 收尾审计（按实际状态自行分配处理：子智能体或自行核对）与本地提交（方案确认后达到可验证状态即可本地提交；不 push；不逐次等待用户“执行/验收”确认）→ **验收准备**（测试夹具 + 用户验收步骤）→ **验收阶段**（等用户验收）→ **测试阶段**（用户验收通过/明确要求后 `run-all.sh`）→ **PR 前全量审计**（最高级别、独立子智能体、覆盖本 PR 全部改动）→ **提 PR/合并**（按用户明确要求）→ **发布前全量审计**（覆盖本次发布全部改动）→ **发布阶段**（按需）。需要用户决定时停下确认（任何文件改动前的方案确认、需求歧义/边界变化、界面文案与原型审核、无法实现/越界、验收、全量测试、push/PR/合并、发布）。全量验收 `run-all.sh`、截图/证据、报告、`CHANGELOG.md` 与全量计数只在用户要求或发布前更新，不在每次改完代码后自动跑。文档类修改（所有 `*.md`、`docs/` 与 `tests/fixtures/**` 夹具数据）不跑全量测试，整篇通读、去重并删除过时信息，只跑文档检查并走 CI docs-only，随后同样进入 PR 前全量审计；每次需求完成后按 AGENTS.md「图谱索引更新」在 PR 合并前（无 PR 的本地任务在提交前后）刷新涉及的 Repowise / arch-index。改动任务提交后保持 clean：过时信息与临时产物不保留，工作树无未提交改动；只读任务不改动既有工作树。代码与文档审计基准见 AGENTS.md「代码与文档规范（审计基准）」。
- **验收准备与 PR 前审计**：验收准备（测试夹具 + 用户验收步骤）与 push/创建 PR 前最高级别 PR 前全量审计的完整规则见 [`AGENTS.md`](../../AGENTS.md) 的「6. 验收准备（进入验收阶段前）」与「PR 前全量审计（硬性，最高级别）」；夹具路径与动态数据约定见 [`tests/README.md`](../../tests/README.md)。验收说明与 PR 描述分别记录对应结果；CI 绿灯不替代审计。发布前另按发布范围完成发布前全量审计。
- **证据与报告（仅按需，不留历史）**：默认不生成、不写入仓库；用户明确要求时才生成，按用户指定位置输出（如 `node tests/visual-story.mjs --out <目录>`），是否入库由用户决定。历史批次报告与证据已删除，需要追溯时看 Git 历史。
- **性能压测（小规则）**：功能可能影响性能时，功能跑通后先用真实数据压测（真实 release 二进制 + 真实临时根，如 `node tests/perf-search.mjs`；记录首条延迟、总耗时、命中/扫描量、内存等），再按实测数据逐步优化并复测对比；优化前后数据写进验收说明或提交信息。

### 连接与并发限制压测（perf-limits，按需）

- **入口**：`node tests/perf-limits.mjs`（驱动与报告；辅助模块 `tests/_perf-limits-data.mjs` 数据生成、`tests/_perf-limits-kit.mjs` 客户端/采样/负载、`tests/_perf-limits-scenarios.mjs` 场景与合格线）与 `bash tests/perf-limits-docker.sh`（Linux 容器内构建与运行）。**不接入 `tests/run-all.sh` / CI**，按需运行。
- **数据集**：`--prepare-data <dir>` 生成真实数据（约 1,465 文件 / 738 MiB）：根内 1,396 文件（约 71 MiB：Markdown/源码/文本、约 20 MiB 可搜索语料、真实 PNG、1,000 条目大目录、离线导出文档+图片、约 6 MiB 打包目标目录、5×4 MiB 下载文件）+ 69 个真实 ZIP（16 个约 21–22 MiB、800 条目的中等包；31 个 400 条目的首次解压扫值包；20 个过载包；`same.zip`；`nested.zip` 嵌套包）。内容带校验标记，不使用空行填充；Docker 模式在命名卷 `mirador-perf-limits-data` 内生成并复用，不挂载宿主仓库。
- **场景**：
  1. 空载基线：逐接口单请求 p50/p95/p99、首字节、吞吐；
  2. 20 TPS 混合查看：页面/资源/页面接口/导航 78%（32/32/5/9）、压缩包 12%（首次解压:缓存读取 = 1:2）、搜索 7%、打包与离线导出 2%、直接下载 1%；主实例 `--archive-cache-bytes` 取 16 个中等包解压总量的 3/4，首次解压类在最近 12 个包之外随机选包、缓存类紧跟最近 3 个已解压包，以复现 1/3 首次解压比例（实际派发数见 JSON `archiveIntent`）；
  3. 并发硬上限扫值 `--sweep 1,2,4,8,16`：不同压缩包首次解压、全根内容搜索、文件夹打包/离线导出，均在 20 TPS 查看背景下；另测同包 6 并发与缓存后续；
  4. 过载：主实例（10 新包 + 8 搜索 + 6 打包）与低任务限制实例（`extract=2 search=2 package=1 queue=2 wait=2s`；10+10+6）在 20 TPS 背景下，验证排队上限、503 与全部 `Retry-After: 2`；
  5. 连接保护（低连接限制实例 `max=16, read timeout=2s`）：慢发/半截请求头、空闲 keep-alive 按时关闭、连接打满拒绝、已建立连接不受影响、释放后可再连。
- **指标与输出**：p50/p95/p99、错误/503 数、耗时、首字节、搜索首条命中、吞吐（MB/s）、样本数；服务端 RSS/CPU 在容器内读 cgroup（`memory.current`/`memory.peak`/`anon`/`cpu.stat`/`oom_kill`，宿主侧 `docker exec` 采样），本地模式用 `ps`。输出表格 + `--json <file>`；退出码默认 0（低配置结果视为数据），`--strict` 时失败门返回 1；缺少 `--limits-url`/`--conn-url` 的场景记为 SKIP。
- **合格线（`qualification gates`）**：普通查看 0 失败、p95 ≤ 300ms（主线）、p99 ≤ 1s（参考）；导航 p95 ≤ 2×空载；归档首次 p95 ≤ 2×空载且混合无 503；搜索首条/总耗时 ≤ 2×空载；打包 prepare p95 ≤ 2×空载、下载首字节 ≤ 500ms、吞吐 ≥ 80% 空载；过载背景错误率约 0、p95 ≤ 2×空载；低任务限制实例出现 503 且全部带 `Retry-After: 2`；连接保护 5 项检查；容器 OOM 为 0、峰值内存不超过限制。
- **本地运行**：`node tests/perf-limits.mjs --duration 60`（默认 `cargo build --release --locked`；数据缓存在系统临时目录 `mirador-perf-limits-data`，`--reset-data` 重建；`MIRADOR_PERF_NO_BUILD=1` 复用现有 release 二进制；可用 `--data-dir`/`--root` 指定已有数据）。
- **Docker 运行**（最低配置从 1C/2G 起，逐级 1C/4G → 2C/2G → 2C/4G；需要时可加 4c2g/4c4g）：
  ```bash
  bash tests/perf-limits-docker.sh build
  PERF_DURATION=60 bash tests/perf-limits-docker.sh run 1c2g
  PERF_DURATION=600 bash tests/perf-limits-docker.sh run 1c2g   # 验收 10 分钟
  PERF_REBUILD=1 PERF_DURATION=60 bash tests/perf-limits-docker.sh run 1c2g   # 代码变化后重建镜像
  ```
  构建在 ubuntu:24.04 内安装 Rust（`rust-toolchain.toml` 1.101.0）与 Node（`.node-version` 22.23.5），执行 `npm --prefix web ci && npm --prefix web run build:web` 与 `cargo build --release --locked`；同一镜像启动 main/limits/conn 三个受限容器（`--cpus`/`--memory`/`--memory-swap`），客户端在宿主机经端口映射访问（同一 IP 不影响全局计数）。结果写入 `.logs/perf-limits/`（`manifest.json`、`result-<profile>.json`、`result-<profile>.txt`，已忽略，不入库）。
- **最低通过配置与默认值**：默认值由 1C/2G 起的实测数据确定，并已回填 `src/core/limits.rs` 与 `src/http/settings_help.rs`：`max_connections=256`、`connection_read_timeout_secs=15`、`archive_extract_concurrency=4`、`search_concurrency=4`、`package_concurrency=1`、`task_queue_limit=16`、`task_wait_timeout_secs=15`；**最低支持配置：2C/2G**（1C/2G 与 1C/4G 实测不达标）。饱和点参考与实测环境写入验收说明/提交信息。
- **最近一次实测（2027-01-01，Docker Desktop 29.10.2 / macOS arm64 上的 Ubuntu 24.04 容器，客户端 Node 22.23.5 从宿主机经端口映射访问）**：
  - **候选值轮次**（回填前以 CLI 传入上述 7 个值）：**2C/2G 完整场景 78/78**，20 TPS 达成 20.02、0 错误/0 503；view p95 135ms / p99 245ms；nav p95 16ms；archive first p95 309ms；search p95 316ms / 首条 p95 9ms；package prepare p95 254ms、下载吞吐 41.3MB/s；overload main 背景 p95 47ms；overload limits 19 个 503 全部 `Retry-After: 2`；sweep 1/2/4/8/16 背景全部通过；连接保护 6/6；主容器 anon 峰值 85.8MB、cgroup memory.peak 1.02GB、oom 0、CPU 平均 48.9%。**最低支持配置：2C/2G**。
  - **默认构建复跑两轮**（`PERF_REBUILD=1` 重建镜像、不带 `PERF_SERVER_ARGS`，使用回填后的默认值）：**一轮 77/78**，唯一失败为 `mixed.search.total-relative`（search 总耗时 p95 528ms vs 目标 398ms，2×基线 199ms；其余 77 项全过，view p95 33ms、0 错误/0 503）；**复跑 78/78**（20 TPS 达成 20.02、0 错误/0 503；view p95 26ms / p99 255ms；nav p95 16ms；archive first p95 319ms；search p95 314ms / 首条 p95 6ms；package prepare p95 266ms、下载吞吐 38.9MB/s；overload/扫值/连接保护全过）。
  - **搜索总耗时相对门在 2C/2G 接近合格线**：空载 `search.content` p95 约 198–200ms（2× 目标约 396–400ms），混合负载 search 总耗时 p95 实测 314–528ms，约 1.57–2.65× 基线（候选轮 316ms≈1.60×、默认构建复跑 314ms≈1.57× 均通过；默认构建首轮 528ms≈2.65× 未过，复跑即通过）；其余门在各轮稳定通过。
  - **1C/2G 与 1C/4G 不达标**（同默认值，仅 baseline+mixed）：CPU 平均 98.3% / 98.4% 饱和；view p95 945ms / 294ms、p99 2.74s / 2.55s；search p95 17.93s / 14.25s（1C/2G 有 5 个搜索 503）；archive first p95 1.92s / 1.89s；package prepare p95 1.89s / 1.72s。两者 anon 峰值 <80MB、无 OOM，增加内存不改变 CPU 瓶颈，故 1C/4G 不能作为最低配置。
  - 说明：主实例 `--archive-cache-bytes` 调为 16 个中等包解压总量的 3/4（825,753,600 B）以复现方案 5.2 的 1/3 首次解压比例；结果只对应该数据集与 Docker Desktop 环境（磁盘 I/O 为虚拟化值），搜索总耗时相对门接近线时需真 Linux 复测；明细见 `.logs/perf-limits/result-2c2g.*` 与 `manifest.json`。
- **全量验收记录**：全量只在用户验收通过且明确要求或准备合并/发布时按需运行；最近一次本机运行日志见 `.logs/run-all.log`（gitignored，不入库），耗时与计数随代码变化，不在此维护固定值；当前门禁计数以各脚本实际输出为准。

## 旧文档与旧测试

旧文档（历史 ADR、研究、发布说明、旧手册/参考/报告/证据）与旧测试（按模块聚合的浏览器套件、golden、旧 Rust 集成测试、源码内嵌旧测试、旧夹具）已在功能维度重建时删除；Git 历史保留追溯。当前只保留功能台账与工程门禁所需的文档；不维护旧编号或旧测试命令。
