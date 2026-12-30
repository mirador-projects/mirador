# mirador 开发流程耗时与瓶颈分析

> 分析时间：2026-12-30 23:28–23:40（本地时间，UTC+8）。仓库 `/Users/hpy/dev/PROJECTS/vibes/md-preview`，分支 `feat/global-search`。
> 约束：只读分析，唯一写入本文件。未重跑全量验收、未重构建 release；数据来自已有 `.logs/run-all*.log`、GitHub Actions API（`gh run view`）、源码/配置行号，以及少量轻量只读计时。
> 环境注意：分析时后台 `scip-cli reindex` 正在运行，load average 一度达 15.5（8 vCPU / 16 GB），因此本次手测的 cargo 编译类命令明显偏慢；`run-all` 日志、CI API 数据为当时真实值，不受此影响。

## 0. 一页结论

1. **小改动 10–20 分钟的主因不是静态门禁，也不是“测试太慢”本身，而是交付链上的串行等待叠加**：一次生产代码改动后的 release 重建（CI 实测 84–153s，本地未单独计时但受 LTO 影响）+ 本地全量验收（实测 2m51–3m24，其中功能集成 2m05–2m28）+ 报告/证据/计数同步（典型 8–15 个文件，需人工或一次性脚本改 5–9 处总数）+ 一轮绿灯 CI（实测 7m11–9m32，典型约 8m28）。即使一切顺利，约 13–19 分钟；一旦 CI 失败再来一轮，约 25–35 分钟。
2. **当前最大单项瓶颈是功能集成套件的并行度被默认值压住了**：本地 4 job 时 143.2s（占本地全量 83.6%）；CI `test (ubuntu-24.04)` 在 4 vCPU runner 上只用了 **2 job**（默认公式 `floor(availableParallelism()/2)`），实测 241.0s，占 Ubuntu job 的 57.7%，而 Ubuntu job 是 CI 关键路径（418s / 总 452s）。把 CI 集成显式提到 `--jobs 4`（或先 3）是不改任何断言、不绕门禁的最高收益动作。
3. **CI 墙钟约 7.5–9 分钟，失败重跑才是大坑**：近期一个绿灯代码 PR 通常 7m11–9m32；但 #286、#288、#283、#279、#266 分别出现 5/3/4/3/5 轮 CI，单 PR 纯 CI 等待 24–34 分钟。虽然 #290 已新增“一次推齐”规则，但本地缺“最终一次成型”的自动化，导致文档/计数/证据补丁仍容易多推一轮（#288 就是失败后两轮绿灯）。
4. **门禁本身很便宜**：7 个 Node 静态检查合计约 1.3s（实测 0.24+0.10+0.07+0.23+0.09+0.07+0.50），typecheck 1.5s，fmt 0.7s。真正贵的是集成、release 构建、CI 等待、以及“改总数/写报告/录证据”的人工摩擦。
5. **手工同步计数是隐蔽时间税**：当前总数 `10520` 出现在 9 个文件、`1629` 在 8 个、`2672` 在 5 个、`2390` 在 10 个；12-30 一天内 6 个批次的断言/链接/分支行/文件数连续变化（10446→10444→10471→10517→10520；2573→2595→2626→2646→2666→2672），`.logs/` 里留下 10 个一次性 `update-*.py` / `fix-*.py` 脚本；且新增报告/证据本身会改变文档链接总数，容易迫使再跑一次全量（当晚 22:46 与 23:08 两次全量之间主要是报告/证据/计数改动）。
6. **一句话优化顺序**：先改并行度（CI `--jobs 4`、本地 `--jobs 6`）→ 建 dev-fast 定向循环与统一计时 → 规避重复 release/web 构建与缓存失效 → 用单脚本生成/校对总数与报告证据索引 → 再考虑拆重模块/去固定等待。预计本地全量 ~3min→~2min，CI ~7.5min→~6min，失败反馈提前 ~1.5min，并消除一批因计数/文档导致的重复全量与重复 CI。

## 1. 量化现状

### 1.1 本地全量验收 `bash tests/run-all.sh`（最近一次 `.logs/run-all.log`，2026-12-30 23:08 完成）

`run-all.sh` 的计时是“上一 section 开始 → 下一 section 开始”，整数秒，且**最后一个 section `artifact smoke` 没有输出计时**（`tests/run-all.sh:16-24, 75-76`）。

| 阶段 | `.logs/run-all.log` | 近期波动（host-port / offline / typography） | 说明 |
|---|---:|---:|---|
| web typecheck | 1s | 1–2s | `npm --prefix web run typecheck`；本机实测 1.51s |
| rust fmt | 1s | 1s | 本机实测 0.74s |
| rust clippy | 1s | 1–4s | 热缓存；本次后台高负载下手工实测 18.34s（见 1.3） |
| rust tests | 13s | 12–36s | 热缓存；有代码改动时 31–37s（batch2-fixes 31s、offline 36s、typography 32s） |
| feature traceability | 1s | 0–1s | 本机实测 0.24s |
| source contracts | 0s | 0–1s | 本机实测 0.10s |
| test harness selftest | 0s | 0s | 本机实测 0.07s |
| doc links | 0s | 0–1s | 本机实测 0.23s（2672 links） |
| css baseline | 0s | 0s | 本机实测 0.09s |
| js baseline | 0s | 0s | 本机实测 0.07s |
| code standards | 1s | 0–1s | 本机实测 0.50s |
| dependency audit | 7s | 4–17s | `cargo audit` + `cargo deny`，网络/缓存波动 |
| build release binary | 0s | 0–1s | **前置已被 rule 5 的定向 `cargo build --release` 提前付过**；CI 上这一步是 84–153s |
| feature integration suites | **143s** | 141–148s（更早 124–131s） | 占本地全量 83.6% |
| baseline probe 111 | 1s | 0–1s | |
| source performance | 2s | 2–3s | |
| artifact smoke | 未计时 | — | 约 1–2s；无计时行 |
| **合计（不含最后一项）** | **171s** | 172 / 194 / 202s | 以日志 mtime 反推起始时间，实际墙钟约 **2m51s–3m24s** |

- 实测四份近期全量日志的阶段和：host-port 172s、offline 194s、typography 202s、最终 171s；加上未计时的 artifact smoke，墙钟约 2m52s–3m24s。
- **`AGENTS.md:52` 写的“本地约 2 分钟”已过时**：当前实际约 3 分钟（集成从 125s 增长到 143s，且代码改动后 rust tests 达 32–37s）。
- 所有静态检查 + fmt + typecheck 合计仅 **约 4.4s**（本次实测：feature-map 0.24、contracts 0.10、selftest 0.07、doc-links 0.23、css 0.09、js 0.07、code-standards 0.50、typecheck 1.51、fmt 0.74），说明“门禁多”不是主要耗时。

### 1.2 功能集成套件 `node tests/run-feature.mjs`（最大单项）

- 最近一次：93 features / 10520 assertions，本地 **4 job 143.2s**（`.logs/run-all.log:1357, 12335-12336`）。
- 21 个模块耗时之和 **489.0s**；理想下界 `max(单模块最长, 总耗时/并发)`：
  - 2 job：max(70.1, 489/2=244.5)=244.5s；
  - 4 job：max(70.1, 122.3)=122.3s；实测 143.2s，效率 85.4%，固定/调度开销约 21s；
  - 6 job：下界 max(70.1, 81.5)=81.5s；
  - 8 job：下界 max(70.1, 61.1)=70.1s。
- **CI 默认只用 2 job**：`tests/run-feature.mjs:190` 默认 `Math.min(4, Math.max(1, jobs || Math.min(4, Math.floor(availableParallelism() / 2) || 2)))`；CI Ubuntu runner 4 vCPU → `floor(4/2)=2`。成功 run 52778374633 日志明确打印 `Running 93 feature(s) ... with 2 job(s)`，`Elapsed: 241.0s`；`run-all.sh:67` 又没有传 `--jobs`。
- 21 个模块耗时（`.logs/run-all.log` 每模块结尾 `[rel] Xs`）：

| 模块 | 耗时 | feature 数 | 平均/feature |
|---|---:|---:|---:|
| settings/page.mjs | 70.1s | 8 | 8.8s |
| export/web.mjs | 52.9s | 5 | 10.6s |
| media/preview.mjs | 52.3s | 3 | 17.4s |
| ui/interaction.mjs | 46.1s | 6 | 7.7s |
| browse/directory.mjs | 42.2s | 7 | 6.0s |
| markdown/document.mjs | 35.9s | 3 | 12.0s |
| ui/shell.mjs | 34.1s | 6 | 5.7s |
| plugins/format.mjs | 30.2s | 6 | 5.0s |
| source/view.mjs | 27.5s | 4 | 6.9s |
| runtime/ops.mjs | 20.7s | 4 | 5.2s |
| archives/browse.mjs | 17.0s | 6 | 2.8s |
| browse/nav.mjs | 11.6s | 2 | 5.8s |
| delivery/quality.mjs | 8.9s | 2 | 4.5s |
| plugins/host.mjs | 6.8s | 4 | 1.7s |
| security/http.mjs | 6.4s | 4 | 1.6s |
| runtime/cli.mjs | 5.9s | 7 | 0.8s |
| settings/config.mjs | 5.1s | 3 | 1.7s |
| delivery/build.mjs | 4.6s | 3 | 1.5s |
| markdown/render.mjs | 3.8s | 4 | 0.9s |
| encoding/detect.mjs | 3.5s | 2 | 1.8s |
| security/boundary.mjs | 3.4s | 4 | 0.8s |

- 结构原因：runner 按**模块**粒度调度，模块内 feature 串行在一个子进程里（`run-feature.mjs:164-174`），每个子进程各自 launch 一次 Chrome（`145-161`、`browser.mjs:141-211`）。即使并发提到 8，`settings/page` 的 70.1s 也会成为下限；要再低必须拆模块或支持 feature 粒度调度。
- CI 模块耗时与本地相近（CI 2 job 241s ≈ 489/2），说明主要是并行度问题，不是 CI 机器特别慢。

### 1.3 Cargo 测试 / clippy / release 构建的已知耗时

| 项目 | 实测数据 | 来源/备注 |
|---|---|---|
| `cargo test --locked`（本地全量内） | 12–37s（热 13s；有代码改动 31–37s） | 最近日志；run-all.log 中 `Finished test profile in 0.25s` 说明测试二进制热缓存，13s 主要是**运行**时间 |
| `cargo test --test unit_delivery --locked` | 冷 21.38s（Finished 20.96s）；热 0.31s（Finished 0.25s） | 本次实测；冷因 23:22/23:26 的 pull/checkout 更新源码 mtime，即使内容相同也触发重编；也受清理/切分支影响 |
| `cargo clippy --all-targets --locked -- -D warnings` | 本地热 1s（日志 0.48s）；后台高负载实测 18.34s；CI Ubuntu 8s，Windows 22s，失败/冷门 run 可达 58–80s | 最近日志与 run 52778374633 / 52774176041 / 52529599484 / 52524236927 |
| `cargo build --release --locked` | CI Ubuntu 84s（热 cache）；Windows 143s；失败/冷门 run Ubuntu 153s、Windows 220s | CI step 计时；本地在 run-all 中显示 0–1s 是因为按 AGENTS rule 5 之前已经构建过，成本被前移，不是免费 |
| web 构建 `npm run build:web` | CI msrv job 的 `Build web assets` 9s（另一次约 10s） | `web/package.json:8`；`web/build.mjs` 串行执行 5 次 esbuild + 2 次 wasm 拷贝 + 2 次 CSS transform |
| `cargo fmt --all --check` / typecheck | 0.74s / 1.51s（本机实测） | 很便宜 |

额外发现：

- **release 配置偏重**：`Cargo.toml:61-64` 设置 `lto = true`、`codegen-units = 1`、`strip = true`。这是发布质量要求，但意味着每次生产代码改动都要重新做一次昂贵的优化链接；集成测试又固定读 `target/release/mirador`（`harness/proc.mjs:31-41`），所以定向循环每次都要付这笔费用。
- **web 构建可能重复发生**：`build.rs:20-49` 监听 `web/src/**`、`web/build.mjs` 等并触发重新执行 `npm run build:web`（`build.rs:80-93`）；clippy/test/release 等不同 profile 的 build script 输出目录不同，一次 `web/src` 改动可能让每个 profile 各跑一遍 web 构建。`build.rs:54-74` 已支持 `MIRADOR_WEB_PREBUILT` 复用预构建目录，但当前 CI 仅 msrv job 使用（`ci.yml:155-157`），本地没有 dev 脚本利用它。
- **切分支/拉取会清掉增量收益**：本次 23:22 的 `pull --ff-only`、23:26–23:27 的 checkout 导致同内容源码 mtime 刷新，随后首次 `cargo test` 从 0.31s 变成 21.38s。`scripts/git-hooks/post-merge:11-12, 31-35` 还会在 `target/debug` ≥2048 MB 时直接 `rm -rf target/debug`（提示“下次构建约 30 秒”），也会让小改动循环重新冷启动；当前 `target/debug` 1.2 GB，`target/release` 4.1 GB。
- 目标目录磁盘不是瓶颈（剩余 1.2 TiB）。

### 1.4 CI 各 job 与步骤耗时（GitHub Actions API 实测）

最近一次绿灯代码 PR #288 的 run `52778374633`（UTC 15:14:35 → 15:22:07，**总墙钟 452s = 7m32s**）：

| job | 结果 | job 时长 | 关键步骤（实测秒） |
|---|---|---:|---|
| changes | success | 8s（+启动约 23s 才轮到下游） | checkout 3s + diff 过滤 |
| test (ubuntu-24.04) **关键路径** | success | **418s** | checkout 3 + toolchain 9 + rust-cache 6 + setup-node 2 + npm ci 2 + typecheck 2 + 静态检查约 5 + apt(expect/7z/CJK) 14 + fmt 1 + clippy 8 + cargo test 36 + **release build 84** + artifact smoke 0 + **feature integration 241** + perf 2 |
| test (windows-latest) | success | 290s | checkout 9 + toolchain 11 + rust-cache 17 + setup-node 11 + npm ci 4 + typecheck 4 + 静态检查约 5 + clippy 22 + tests 56 + **release 143**（不跑集成/性能/冒烟） |
| baseline (chromium 111/109/105) | success | 48s（其他 run 35–141s） | apt 库 22s + 下载并解压 3 个 Chromium 11s + 3 次 probe 2s；下载波动可到 141s |
| msrv (rust 1.93) | success | 42s（其他 run 30–65s） | rust-cache 13s + npm ci 2s + **build web assets 9s** + `cargo +1.93 check --locked --all-targets` 9s |
| dependency audit | success | 19s | toolchain 9s + cargo audit 3s + cargo deny 1s（其他 run 19–24s） |
| docs | skipped | — | 仅 docs-only PR 运行，13s |
| ci（聚合 required checks） | success | 4s | 校验六个 job 结果 |

- **关键路径 = changes(8s) + Ubuntu test(418s) + ci(4s)，约 452s**；其他 job 在 ~50s 内结束，不决定墙钟。Ubuntu 内部的占比：功能集成 **57.7%**、release 构建 **20.1%**、cargo test 8.6%、clippy 1.9%、apt 3.3%、其余为 setup/静态检查/冒烟/perf。
- 近期绿灯代码 run 墙钟：431s(#283)、438s(#274)、469s(#279)、508s(#286)、527s(#288 前一轮)、530s(#272)、555s(#270)、572s(#277)、452s(#288 最终) → **7m11–9m32，中位约 8m28**。
- 失败 run 墙钟：443–591s；失败几乎都发生在 Ubuntu 的 feature integration step（204–256s）或 Windows clippy/test；失败结果通常要等到构建 release 后跑完集成才暴露（例如 run 52774176041：14:51:18 启动，15:00:53 才在集成 step 失败，已过 9m35s）。
- docs-only 极快：run 52780287347（#290，仅 AGENTS.md）**49s**，docs job 13s；这证明文档改动应走 docs-only PR，而不是塞进代码 PR。
- 按 PR 统计的纯 CI 等待（失败+取消+绿灯全部计入）：

| PR | CI 轮数 | 各轮结果/时长 | CI 墙钟合计 |
|---|---:|---|---:|
| #286 | 5 | success 508s, cancelled 427s, failure 496s, failure 530s, failure 107s | **约 34 分钟** |
| #288 | 3 | success 452s, success 527s, failure 591s | **约 26 分钟** |
| #283 | 4 | success 431s, failure 557s, failure 494s, failure 572s | **约 34 分钟** |
| #279（20 文件小修复） | 3 | success 469s, failure 443s, failure 511s | **约 24 分钟** |
| #266 | 5 | success 477s, failure 513s, failure 341s, failure 463s, failure 166s | **约 33 分钟** |
| #270（单次绿灯） | 1 | success 555s | **约 9 分钟** |

### 1.5 文档 / 证据 / 计数同步的真实体量

- 当前仓库：40 份报告、`docs/testing/reports/README.md` 56 行索引；`docs/testing/evidence/` 共 526 个文件（300 PNG、98 TXT、76 MD、22 JSON、19 LOG、4 TSV 等）；`docs/features/` 94 份；测试 133 个 unit 文件、113 个 integration 文件、186 个 fixture 目录。
- 12-30 单日：8 份报告共 603 行、8 个证据目录共 91 个文件；仅 12-30 的证据就约 3.6 MB（其中 typography 1.3 MB、offline-lifecycle 892 KB、host-port 612 KB）。
- PR #288（169 文件，+6972/-1083）：`docs/testing` 78 文件 **+4518 行**、`docs/features` 14 文件 +219 行、tests 50 文件 +1345 行，而生产代码（`src/**` + `web/src/**` + `build.rs`）21 文件 +830/-454 行。**非生产文件占 148/169（88%）、新增行约 88%**（生产代码仅 21 文件、+830 行，占 12%）。
- 小修复 d2dd678（#279，20 文件，+225/-32）：生产 2 文件 +24 行；测试 3 文件 +61 行；文档/证据 15 文件 +140 行（其中 docs/testing 8 文件 +124 行、4 份 feature 规范、AGENTS/CHANGELOG/architecture）。**生产改动仅占文件数 10%、行数约 11%**。
- **总数手工同步面**（当前值在 tracked 文件中的出现文件数）：`10520` 在 9 个文件、`1629` 在 8 个、`2672` 在 5 个、`628` 在 13 个（含字形/二进制误命中）、`2390` 在 10 个；实际要维护的字段是 8 个：功能点、断言、Rust 测试、分支行、文档链接、源码契约、生产文件/函数、测试文件。
- CHANGELOG 每条批次的验收行都要写全这些数（如 `CHANGELOG.md:16,22,28,34,41,47`），12-30 当晚数字变化：断言 10446→10444→10471→10517→10520；文档链接 2573→2595→2626→2646→2666→2672；分支行 1605→1612→1618→1628→1629；生产函数 2375→2387→2384→2388→2390。**没有自动生成/校对工具**，只有 `check-feature-map.mjs --write` 生成 `docs/features/README.md` 是自动的（`check-feature-map.mjs:507, 685-690`）。
- `.logs/` 中 12-30 留下的一次性脚本：`update-fixtures.py`、`fix-arch.py`、`update-evidence-status.py`、`update-indexes.py`、`fix-changelog.py`、`update-typography-docs.py`、`global-font-audit.mjs`、`update-global-notes.py`、`update-ci-fix-docs.py`、`update-pr-body.py` 等；每个脚本都在替某个手工同步环节打补丁。
- **报告/证据会改变“文档链接”总数，形成循环依赖**：`check-doc-links.mjs` 统计所有 Markdown 相对链接；写一份报告+证据 README 会新增链接（例：typography 批次 2666 → 加 pr-ci-fixes 报告/证据后 2672）。因此“先跑全量得到总数 → 写报告 → 又改变链接数”常迫使再跑一次全量；12-30 22:46 与 23:08 两次全量之间主要就是报告/证据/计数更新（`update-ci-fix-docs.py` 23:05，随后 23:08 全量）。
- 12-30 晚间开发轨迹（本地 mtime）也显示这种串行：20:46 原型 → 21:26 全量#1 → 22:29 全量#2 → 22:46 全量#3 → 22:49 计数/证据补充 → 23:05 文档更新 → 23:08 全量#4 → 23:14 PR body → 23:22 合并。**一轮交付内 4 次全量（约 12 分钟纯等待）+ 3 轮 CI**。

### 1.6 测试工具启动与固定等待（功能集成的次要成本）

- 测试代码中：`withServer(` 143 处、`startServer(` 21 处、`withPage(` 115 处、`.goto(` 342 处、`.reload(` 42 处、`sleep(` 95 处。
- `browser.mjs:82-88` 的 `goto` 在 `readyState complete` 后固定 `sleep(120)`；`reload` 同样固定 120ms（`browser.mjs:119-125`）。按 342 次 goto + 42 次 reload 计，累计固定等待 **≈ 46s**（并发 4 时约 11.5s 墙钟、并发 2 时约 23s 墙钟，实际是否落在关键路径取决于模块分布）。
- 每个模块子进程单独 launch Chrome（`run-feature.mjs:145-161`），21 个模块共 21 次浏览器启动/关闭；每个 server start 还会轮询 `mirador instances --json`（50ms 间隔，`proc.mjs:108-142`）并调用 `settings-link`（`proc.mjs:149-199`），143 处 withServer/startServer 意味着数百次二进制 spawn。
- 反证“单测慢不是主因”：本次实测单个 feature `DLV-03` 1.2s、`SET-05` 2.0s、`BRW-01` 7.7s；单测目标热跑 0.31s；静态检查亚秒级。问题在**全量集成每次都跑 93 个场景**且并发不足，而不是单个测试本身离谱。

## 2. 小改动的真实成本拆解

### 2.1 规则要求、不可省的部分（不能通过工具绕过）

| 环节 | 规则依据 | 成本性质 |
|---|---|---|
| 先给方案/范围、用户确认后再改 | `AGENTS.md:9` | 交互门禁；不可省 |
| UI 文案逐项清单 + 改页面前原型图审核 | `AGENTS.md:10-12` | UI 改动的必要前置评审；不可省（可批量化清单减少往返） |
| Issue/分支/PR 流程、CI 全绿后 squash 合并 | `AGENTS.md:13` | 交付门禁；不可省 |
| 行为变化同步四份产物（规范/夹具/单元/集成），`check-feature-map.mjs --write` 重建功能目录 | `AGENTS.md:14, 28-40` | 规则要求；不可省（但可由脚手架/生成器减摩擦） |
| 局部定向验证 + 生产代码改动后 `cargo build --release --locked` | `AGENTS.md:15` | 规则要求；release 构建成本不可省，但可少付/复用 |
| 交付前 `bash tests/run-all.sh` 全量验收；失败区分本次/既有偶发并修根因，不得重试过关 | `AGENTS.md:16, 18` | 规则要求；不可省（不能跳过任何 section） |
| 按改动类型留证据（浏览器截图/GIF 或真实命令/断言日志/diff） | `AGENTS.md:16`；`docs/testing/README.md:36-38` | 规则要求；不可省（可用脚本自动采集/归档） |
| 报告 + 两个索引登记 + CHANGELOG + 计数同步 | `AGENTS.md:16`；`docs/testing/README.md:36-38` | 规则要求；不可省（但应自动化，避免手工多处同步） |
| 一次推齐、一次 commit/一次 push；失败修复与文档同 commit；不用 `[skip ci]`/不绕门禁/不靠重试 | `AGENTS.md:18-19` | 规则要求；不可省 |
| CI Windows/msrv/baseline/audit/docs 等 required jobs | `.github/workflows/ci.yml:46-263`；`AGENTS.md:50-58` | 门禁；不可削 |

### 2.2 工具/流程摩擦（可以不改门禁地优化）

| 摩擦 | 证据 | 影响 |
|---|---|---|
| 功能集成默认并行度太低 | `run-feature.mjs:190`；CI 日志 `with 2 job(s)` / `Elapsed: 241.0s`；本地 4 job 143.2s | CI 关键路径 +~100s；本地全量 +~40–50s |
| 模块粒度调度，重模块拖尾 | `run-feature.mjs:164-174`；settings/page 70.1s、export 52.9s、media 52.3s | 并发提满后仍受 70s 下限约束；需要 feature 级调度/拆模块 |
| release 重建（LTO/codegen-units=1） | `Cargo.toml:61-64`；CI 84–153s；rule 5 要求构建 | 每次生产改动前置 ~1–2 分钟（CI 实测；本地未单独计时） |
| web 构建随 profile 重复 | `build.rs:20-49, 76-96`；`web/build.mjs:7-78` 串行；CI msrv 9s | 每次 web 改动可能多跑 2–3 遍，每遍数秒–9s |
| 切分支/合并后缓存失效、自动清理 debug target | 本次 pull/checkout 后首跑单测 21.38s vs 热 0.31s；`post-merge:11-12, 31-35`；`target/debug` 1.2GB | 小改动循环重新付编译成本；release 也需重建 |
| 全量验收内重跑 release 构建 | `run-all.sh:63-64` 显示 0s，但 rule 5 已提前构建 | 表面“全量 3 分钟”未含前一道构建，实际周期更长 |
| 全量每轮重复跑 93 个集成场景；文档/证据/计数更新后常需再跑一轮 | 12-30 4 次全量；22:46 与 23:08 之间主要是文档/证据/计数；`run-all.log` 无增量选择 | 每次 ~3 分钟；一轮交付多付 3–6 分钟 |
| 总数/链接手工同步 8 个字段、8–9 个文件 | `10520` 9 文件、`1629` 8 文件；12-30 10 个临时脚本；`check-doc-links` 无 totals 校验 | 每次 5–15 分钟人工编辑与核对；易漏/易引发再全量 |
| 报告/证据/索引手工生成与登记 | 12-30 8 报告 603 行、91 证据文件；#288 `docs/testing` 78 文件 +4518 行；证据 526 文件 | 每批次至少数分钟；小修也可能要 8 个 docs/testing 文件 |
| CI 关键路径串行：release build 84s → integration 241s；失败要等跑完才暴露 | CI step 计时；run 52774176041 14:51 启动、15:00:53 失败 | 失败反馈慢 ~9–10 分钟；多轮重跑 24–34 分钟 |
| CI 每轮重复准备（toolchain/cache/npm ci/apt）+ 下载 3 个 Chromium 的波动 | CI setup 约 25–65s；baseline 35–141s；Windows setup ~50s | 单轮固定开销；baseline 偶发慢但不在关键路径 |
| 集成 harness 固定 120ms 导航等待 | `browser.mjs:87, 124`；342 goto + 42 reload ≈ 46s 累计等待 | 约 10–20s 墙钟噪声；可改为显式就绪等待（需逐场景验证） |
| 后台索引占用 CPU | 本次 load avg 15.5；clippy 实测 18.34s（热日志 1s）；cold unit 21s | 测试/构建变慢、可能放大时序 flaky；测速/验收应在静默期 |
| 文档契约/阅读成本 | 核心文档 968 行（AGENTS 127、features README 249、testing README 238、tests README 150、architecture 55 等）；四产物 + 规范分支矩阵 | 每次定位/同步有学习与编辑成本；非主要墙钟瓶颈 |

### 2.3 三个实例：小改动为什么变成 10–30 分钟

1. **PLG-09 一行测试竞态修复（PR #288 的 CI 修复）**：修的是 `tests/integration/plugins/_support.mjs::clickFormat` 等待 `source` 岛挂载。修复本身 + 定向 `plugins` 复跑（10 features/910 assertions）+ 本地全量（~3min）+ 报告（40 行）+ 证据 3 文件 + 计数更新（2626/2646 等 → 2672/10520）。CI 首轮 52774176041 失败（591s），重跑 52776656417 成功（527s），随后还推了一轮 52778374633 成功（452s）；从 15:01 失败到 15:22 合并约 21 分钟，纯 CI 三轮 26 分钟。这就是“小改动 10–20 分钟”的典型：**修代码 1 分钟，交付链 ~20 分钟**。规则上四产物/报告/证据/全量不可省，但并行度、总数自动化、避免重复推可省一半以上等待。
2. **#279 小修复（20 文件，+225/-32）**：PR 17:01 创建 → 18:44 合并（1h43）；三轮 CI 24 分钟（两次失败）；18/20 文件是文档/测试/证据。说明即使很小的修复也触发完整交付链，且失败重跑主导等待。
3. **#288 整批（6 个批次，169 文件）**：本地 20:46–23:08 约 2h22 内完成原型、实现、文档、证据、4 次全量（~12 分钟纯等待）与 3 轮 CI（26 分钟）；11-12 月多 PR 的 CI 总等待 24–34 分钟。批量 PR 把固定成本摊薄，但单批仍为大头。

### 2.4 汇总：一次“顺利的小改动”时间账（估算，基于实测）

| 步骤 | 顺利情况 | 证据/备注 |
|---|---:|---|
| 读规范/定位/实现 | 视改动，数分钟 | 不在本次计时范围 |
| 定向验证（静态 4.4s + 单/少数 feature 1–8s + 热单测 0.3s） | ~10–30s | 实测；不是瓶颈 |
| 生产代码 release 构建（若改生产代码） | 本地约 0.5–1.5 分钟（估算；CI 实测 84–153s） | 本地未单独计时；LTO/codegen-units=1；web 改动另加构建 |
| 本地全量 `bash tests/run-all.sh` | **2m51–3m24** | 最近四份日志；集成 2m05–2m28 |
| 证据 + 报告 + 两个索引 + CHANGELOG + 计数 | 约 2–5 分钟（估算；视 UI/证据数量） | 小修 15 文件、#288 78 个 docs/testing 文件；无自动化 |
| commit + push + 一轮绿灯 CI | **7m11–9m32**（典型 ~8m28） | run 431–572s；docs-only 49s |
| **合计** | **约 13–19 分钟** | 与“小改动十几到二十分钟”吻合 |
| 若 CI 失败一次：+本地修复/复跑（~1–3min）+ 下一轮 CI（7–10min）+ 文档/计数补丁 | **约 25–35 分钟** | #279 24min、#288 26min、#286/#283 34min 纯 CI |

## 3. 可落地优化清单（按收益/风险排序）

### (a) 立即可做、不改门禁（不删任何检查、不改断言、不跳过步骤）

| 优先级 | 动作 | 预期节省 | 风险/验证 |
|---|---|---|---|
| **A1（最高）** | 本地 `node tests/run-feature.mjs --jobs 6`（8 vCPU）并先实测 `--jobs 6/8`；CI 下一步见 B1 | 本地集成 143.2s → 约 92–105s；本地全量 171s → 约 120–135s（~2m） | 低–中：多开 Chrome 可能放大时序 flaky；先跑 3 次对照 + 用 `--jobs 1` 复现偶发；不改断言/不降等待 |
| A2 | 新增 `scripts/dev-fast.sh`（或 npm script）：依次跑静态检查、typecheck、fmt、受影响 `cargo test --test unit_<category>`、受影响 `run-feature.mjs <IDs> --jobs 2/4`，并输出每步耗时；从 `git diff` 映射到类别/feature | 让定向循环一条命令完成；静态+单测+单 feature 约 5–20s；减少“带问题跑全量” | 低：只是编排现有命令；不替代全量；参数错误即失败 |
| A3 | 本地循环按需复用构建：web 改动先 `npm --prefix web run build:web`，dev 的 cargo 命令设 `MIRADOR_WEB_PREBUILT=web/dist`（`build.rs:54-74`）；只在定向阶段使用，`run-all`/CI 仍走标准 `build.rs` 路径 | 每轮少 1–2 次 web 重建（每次数秒–9s） | 低–中：必须保证 `web/dist` 是最新（脚本先生成/校验 mtime）；严禁在最终全量/CI 设置该变量以免绕过 build.rs 门禁 |
| A4 | 定向集成阶段可用 `MIRADOR_BIN=target/debug/mirador` 或新增 devtest profile（继承 release、`lto=false`、`codegen-units=16`）跑非性能类 feature；最终全量/冒烟仍用正式 release（`harness/proc.mjs:31-41` 已支持 `MIRADOR_BIN`） | 每次生产改动少付 release 优化链接（估算 0.5–1.5 分钟；需实测） | 中：debug 与 release 行为/时序可能有差异；仅用于定向复现，不能替代 `run-all` 与 artifact smoke；若加 profile 需评审 Cargo.toml |
| A5 | 避免在活跃开发期切分支/拉取/触发清理；必须切时先预热（`cargo test --no-run` / release 构建）放在写文档的空档；验收前设 `MIRADOR_NO_AUTO_CLEAN=1`（避免 `post-merge` 清 `target/debug`）；把 SCIP/索引放到验收或 CI 之后 | 省掉 21s 级冷单测与潜在的 release 全量重编；避免负载导致 flaky | 低：纯操作习惯；`MIRADOR_NO_AUTO_CLEAN` 仅影响本地副产物清理 |
| A6 | 用单脚本 `tests/workflow-metrics.mjs` 从 `.logs/run-all.log` / 实际命令输出 json：rust passed、features、assertions、branch rows、doc links、contracts、prod/test files/functions；支持 `--write` 更新 AGENTS/CHANGELOG/报告/证据的**当前总数**（保留历史条目），`--check` 校验一致 | 把 5–15 分钟手工同步降为秒级；消除 8–9 文件漂移；避免为改数字再跑全量（~3min/批） | 低：先做只读输出，再逐步加 `--write`；不碰历史批次数字；`--check` 可作为软/硬门禁需评审 |
| A7 | 报告/证据脚手架：报告模板（含范围/映射/环境/命令/证据/边界占位）、证据目录清单自动生成、`reports/README.md` 与 `docs/testing/README.md` 索引行自动追加；CI 重跑结果用 `gh run view --json` 自动落盘（如 `ci-rerun.txt`） | 每批次减少数分钟手工复制/登记；减少漏登记 | 低：生成后再审阅；不减少证据内容 |
| A8 | 计时仪表：`run-all.sh` 改毫秒、给最后一个 section 也打印耗时、结尾打印总墙钟并写 `.logs/run-all-timing.json`；`run-feature.mjs` 增加 per-feature 耗时与可机器读取的 JSON；在日志里记录并发数 | 让优化可度量；0s 门禁可见趋势；便于定位下一热点 | 低：只增日志字段，不改变通过条件 |
| A9 | 交付顺序一次成型：报告/证据在最终全量前写好（或写占位），全量拿到最终断言/Rust/分支行/契约/代码规模后，用 A6 回填；随后只跑 `check-doc-links` 等文档检查（链接数不变）确认，不再为数字改一次全量 | 每批省一轮 ~3 分钟全量（12-30 就出现两次全量夹着文档/计数改动） | 低–中：需确保回填只改数字不改链接，且代码/测试自全量后未变；按 `AGENTS.md:16` 纯文档补充只跑相关文档检查，保留 CI 全量兜底 |
| A10 | 批量同类小改动再交付：同一 PR 内按功能点分批实现，但只做一次最终全量 + 一次 push（规则 8 已要求）；CI 失败后修复/根因/复跑记录/计数放同一 commit | 摊薄全量、证据、CI 固定成本（每省一轮 CI ~8 分钟） | 中：受“只改用户点名范围”与 PR 审阅大小约束；不要为省 CI 推迟独立紧急修复 |

### (b) 需要改仓库规则/流程或 CI

| 优先级 | 动作 | 预期节省 | 风险/验证 |
|---|---|---|---|
| **B1（最高）** | `.github/workflows/ci.yml` 的 Ubuntu 集成步骤改为 `node tests/run-feature.mjs --jobs 4`（或先将默认改为 3）；同时把 `run-feature.mjs:190` 默认值改为可用环境变量/按核数更合理，例如 `min(8, max(2, availableParallelism()))`；`run-all.sh` 可支持 `MIRADOR_FEATURE_JOBS` | CI 集成 241s → 预计 137–155s（4 job，按 489s/4 + 开销）；CI 墙钟 452s → 预计 ~350s（5m50–6m），每次省 ~1.5–2min；失败暴露提前 ~1.5–2min；本地 6–8 job 省 35–50s | 中：并行度提高可能放大 flaky。先在 CI 连续跑 3–5 次 + 失败用 `--jobs 1` 复现；不减少断言、不放宽超时；若 4 job 不稳则用 3 job |
| B2 | 支持 feature 粒度调度：把重模块（settings/page 70.1s、export/web 52.9s、media/preview 52.3s、ui/interaction 46.1s、browse/directory 42.2s）拆成若干可分片子任务；runner 允许同模块 feature 列表分段并行（或拆模块文件并更新 feature-map 规则） | 集成下界从 70.1s 降到 ~max 单 feature（约 15–25s）；本地集成有望 143s → 70–85s；CI 有望 241s → 90–115s，CI 墙钟逼近 ~5 分钟 | 高：需改 runner/feature-map/测试文件组织；每个子进程各起 Chrome，启动开销上升；需验证并行 flaky 与资源占用 |
| B3 | 去除/条件化 harness 的固定 120ms 导航等待：`goto/reload` 只等 `readyState complete`，把需要动画/布局稳定的场景改为显式可观测等待（已有 `mustWaitFor`/island mounted 等） | 估计减少 10–20s 集成墙钟（并发 4 下固定等待约 11.5s；并发 2 下约 23s），并降 flaky | 中：必须逐场景验证；不能把固定 sleep 简单删掉导致偶发；属于测试基础设施改进 |
| B4 | CI 输出与产物：把每 step 耗时、集成 per-module/per-feature 耗时写入 `$GITHUB_STEP_SUMMARY` 或上传 timing artifact；失败时保留失败模块日志；可选对失败模块提前 fail-fast（不减少全部运行要求） | 提升可观测性；失败定位快；为后续优化提供数据 | 低–中：只加日志/汇总；fail-fast 需注意仍需保留完整失败证据，不能掩盖其它失败 |
| B5 | 缓存 baseline 的 3 个 Chromium 下载（actions/cache）以减少 35–141s 波动；可选缓存 apt 包 | 不改变绿灯关键路径（baseline 非关键），降低偶发超时与 runner 分钟 | 低：体积大（缓存上限）、命中收益有限；优先级低于 B1/B2 |
| B6 | 实验 release 链接加速（如 Linux `lld/mold` 或 `-C link-arg`），或引入仅本地开发用的 `devtest` profile；**正式 release/冒烟/CI 构建配置不变** | 可能把 release 构建 84s 降 10–30s（需实测） | 中：工具链/缓存影响；不得用非正式 profile 替代产物冒烟；先本地对照再考虑 CI |
| B7 | 规则层（不删门禁）：把“总数同步”改为单一来源（`docs/testing/BASELINES.md` 或自动生成块）+ `check-doc-links`/新 `check-metrics` 校验；报告模板化；允许纯数字回填后只跑文档检查（与 A9 配套） | 消除 8–9 文件手工同步和数字漂移；每批省 2–5 分钟并减少一次全量 | 中：需修改 `AGENTS.md:16,58` 与历史批次说明方式；必须保留“历史批次保留当时值”的语义；不得降低门禁 |

### (c) 不建议做（会削弱验收/掩盖失败）

- 不跑/跳过任何 `run-all.sh` section、删减 CI required job（Windows/msrv/baseline/audit/docs）、用 `[skip ci]` 或改 workflow 让代码 PR 走 docs-only 路径。
- 把集成默认改成 `--jobs 1`、缩短/放宽业务超时与断言、用 mock 替代真实二进制/Chrome/HTTP/PTY，或把性能预算调松来省时间。
- 在最终全量/CI 的 `test` job 设置 `MIRADOR_WEB_PREBUILT` 以跳过 build.rs 正常构建路径（msrv 已专门测预构建；本地 dev 可用，但门禁不能只测预构建）。
- 复用旧的 `target/release/mirador` 或旧运行日志而不重建/不复跑；代码改动后只跑部分集成就宣布全绿；失败后只重试不修根因。
- 用 debug 二进制替代正式 release 做 artifact smoke/全量验收/性能门禁；用非 LTO profile 产出交付物。
- 为了看起来快而把总数/证据/报告改成“引用命令输出、不落数字/不留证”；`AGENTS.md:16` 要求的证据与报告不可省；也不建议删除 `docs/testing/evidence` 历史文件。
- 为省 CI 把 PR 合并后的纯文档补丁塞回同一代码 PR（会再触发全量）；正确做法是另开 docs-only PR（49s，run 52780287347 已验证）。
- 在后台 SCIP/索引重负载时做验收或计时（本次 load 15.5 时 clippy 18s vs 热 1s，容易误判甚至放大 flaky）；应把索引任务错开或降优先级，而不是据此调松门禁。

## 4. 推荐的「快速开发循环」

目标：日常改动快速自测、失败早暴露；全量/CI 一次跑齐、不绕门禁。

### L0 准备（每次开工一次）

- 尽量不在开发中切分支/拉取；若刚切分支，先 `cargo test --no-run` / `cargo build --release --locked` 预热（可放在读规范/写方案时并行），并确认后台索引不抢 CPU。
- web 有改动时先生成一次 `web/dist` 供定向阶段复用（`MIRADOR_WEB_PREBUILT=web/dist`），最终全量不设置该变量。
- 用 `node tests/run-feature.mjs --list` 确认受影响的 feature ID。

### L1 编辑后 5 秒循环（每次改动，不跑全量）

实测总耗时约 5–6s：

```bash
# 静态/文档/harness 门禁（约 1.3s）
node tests/check-feature-map.mjs && node tests/check-source-contracts.mjs \
  && node tests/support/harness-selftest.mjs && node tests/check-doc-links.mjs \
  && node tests/check-css-baseline.mjs && node tests/check-js-baseline.mjs \
  && node tests/check-code-standards.mjs
npm --prefix web run typecheck        # ~1.5s
cargo fmt --all --check               # ~0.7s
```

### L2 定向验证（改完一个功能点/修复后，约 1–30s）

```bash
cargo test --test unit_<category> --locked          # 热缓存约 0.3s + 测试运行；冷时约 20–40s
node tests/run-feature.mjs <ID1> <ID2> --jobs 2     # 单 feature 实测 1–8s；多 feature 视模块
# 生产代码改动：先构建一次（正式 release，或定向阶段用 MIRADOR_BIN 指定 devtest/debug；最终验收仍用 release）
cargo build --release --locked
```

复现偶发/时序问题仍按规则 `--jobs 1`。改界面/交互时先完成规则 2 的文案清单与原型审核，再做 L2。

### L3 交付前一键收口（只做一次，约 3 分钟；含交付物同步）

1. 把规范/夹具/单元/集成四产物、报告、证据、索引、CHANGELOG、受影响文档全部写完（链接先定稿；总数先留空或占位）。
2. `bash tests/run-all.sh`（**一次全量**，保留失败/根因/复跑记录；失败必须修根因后再来，不要只重试）。
3. 用 `tests/workflow-metrics.mjs --write`（建议新增）从本次全量日志回填 8 项当前总数：Rust passed、features/assertions、branch rows、doc links、contracts、code size、prod/test files/functions；历史条目数字保持不动。
4. `node tests/check-doc-links.mjs && node tests/check-feature-map.mjs && node tests/check-code-standards.mjs` 复核（回填只改数字不改链接，秒级）；如只改了数字/文字，不再重跑全量；若改了代码/测试/夹具/契约，必须重跑全量。
5. `git status` 检查无多余文件，再按规则一次 commit、一次 push（失败修复与文档/计数同 commit）；CI 用 `--jobs 4`（B1 落地后）只跑最终 head 一轮。

### L4 CI / 合并

- 只推最终 head；旧 head 仍在跑时用 `concurrency` 自动取消（`ci.yml:7-9`），不要等旧 run。
- 失败：在本地用失败模块做定向复现（`--jobs 1` 复现偶发），修根因、补失败/复跑证据与计数到**同一个 commit** 再推。
- 合并后纯文档补丁另开 docs-only PR（~49s），不要塞回代码 PR。

### 自动测量每步耗时（建议立即加）

- `run-all.sh`：毫秒计时、最后一个 section 也计时、结尾输出 `TOTAL` 与各 section 表；写 `.logs/run-all-timing.json`（含 timestamp、jobs、每模块/feature 耗时）。
- `run-feature.mjs`：`runFeature()` 前后记录耗时并输出 `[feature] Xs`；JSON summary 增加 `features: [{id, seconds, pass, fail}]`、`jobs`、`--timing-out`。
- CI：每个 step 已由 GitHub 记录；在工作流 summary 打印 Ubuntu 关键路径占比与集成并发数；可选上传 timing artifact。
- 每周对比 `.logs/run-all-timing.json`：关注集成墙钟、per-module 尾部、cold/warm build、单 feature p50/p95。

## 5. 落地路线与预期

| 阶段 | 动作 | 预期效果 |
|---|---|---|
| **P0（当天，低风险）** | A1 本地测 6/8 job；A2 dev-fast；A6/A7 metrics+报告脚手架（先只读）；A8 计时；A9 一次全量顺序；A5 预热/避免索引争抢；B1 CI `--jobs 4` 先小范围验证 | 本地全量 ~3min → ~2min；CI 单轮 ~7.5min → ~6min；每批少一轮全量（~3min）；计数/报告手工时间显著下降；**不删任何门禁与断言** |
| **P1（1–2 周）** | B2 重模块拆分/feature 粒度并行；B3 去固定导航等待（逐场景验证）；B4 CI 计时/失败定位；B7 总数单一来源 + 校验；baseline Chromium 缓存 | 本地集成 143s → 70–85s；CI 集成 241s → 90–115s；CI 墙钟逼近 ~5min；偶发/失败定位更快 |
| **P2（按需）** | B6 链接器/构建实验；证据截图自动化（按改动类型自动归档）；评估批处理小改动与 CI shard 的收益 | 进一步压缩构建与证据时间；不牺牲验收完整性 |

**预期节省（保守）**：
- 本地：全量 171s → 120–135s（省 36–51s/次）；一轮交付若原本 1–2 次全量，配合 A9 可省 3–6 分钟；定向循环由“想起来跑什么”变成 5–20 秒一条命令。
- CI：单轮 452s → 约 350s（省约 1.5–2 分钟）；若失败一轮，失败暴露从 ~9–10 分钟提前到 ~7–8 分钟；按每 PR 平均 2–3 轮计，可省 3–6 分钟/PR；配合一次推齐和更少文档返工，可避免 24–34 分钟级别的多轮等待。
- 文档/计数：8–9 个文件的手工同步与重复全量 → 秒级回填 + 0–1 次全量，预计每批次省 2–5 分钟并降低数字漂移风险。
- 以上为基于实测日志与并发模型的估算；B1/B2 需在 CI 上以 3–5 次运行验证稳定性后固化。

## 6. 复现与数据来源

- 本地全量：`.logs/run-all.log`（2026-12-30 23:08，171s 分段和，集成 143.2s）、`.logs/run-all-host-port.log`（172s）、`.logs/run-all-offline.log`（194s）、`.logs/run-all-typography.log`（202s）；更早 `.logs/run-all-batch2*.log` 等。
- 本地轻量计时命令（本次）：`node tests/check-feature-map.mjs`、`node tests/check-source-contracts.mjs`、`node tests/support/harness-selftest.mjs`、`node tests/check-doc-links.mjs`、`node tests/check-css-baseline.mjs`、`node tests/check-js-baseline.mjs`、`node tests/check-code-standards.mjs`、`npm --prefix web run typecheck`、`cargo fmt --all --check`、`cargo clippy --all-targets --locked -- -D warnings`；单 feature：`node tests/run-feature.mjs DLV-03|SET-05|BRW-01`；单测：`cargo test --test unit_delivery --locked`。
- CI：`gh run view 52778374633`（#288 最终绿灯）、`52774176041`（#288 首轮失败）、`52780287347`（#290 docs-only）、`52776656417`、`52744091231`、`52741067037`、`52739180058`、`52531327228`、`52529599484`、`52527733219`、`52524236927`、`52153487739`、`52152218425`；`gh run list --limit 60` 聚合各 PR 轮次与墙钟。
- 代码/规则行号：`AGENTS.md:9-19, 28-40, 50-58`；`tests/run-all.sh:16-24, 26-76`；`tests/run-feature.mjs:145-161, 164-174, 190, 203, 270-271`；`tests/support/harness/proc.mjs:31-41, 95-142, 149-199, 282-288`；`tests/support/harness/browser.mjs:82-88, 119-125, 141-211`；`build.rs:20-49, 54-74, 76-96`；`web/build.mjs:7-78`；`Cargo.toml:56-64`；`.github/workflows/ci.yml:7-9, 15-44, 46-128, 130-157, 159-194, 196-211, 213-224, 226-263`；`scripts/git-hooks/post-merge:11-12, 31-35`；`docs/testing/README.md:19-38`；`CHANGELOG.md:11-60`。
- 基线数字与文件足迹：`git show --numstat 0d82f26 4cb3915 d2dd678`；`git grep -l 10520/1629/2672/628/2390`；`find docs/testing/evidence -type f` 等。
