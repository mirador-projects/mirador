# AGENTS.md —— mirador 改动指南

`mirador` 是单文件、离线、零外部请求的只读目录/工作区浏览服务器。用户文档看 [`README.md`](README.md)，当前代码结构看 [`docs/architecture.md`](docs/architecture.md)，功能台账看 [`docs/features/README.md`](docs/features/README.md)，测试组织看 [`tests/README.md`](tests/README.md)，验收说明、压测与历史证据/报告看 [`docs/testing/README.md`](docs/testing/README.md)。

仓库当前只维护 `docs/README.md`、`docs/architecture.md`、`docs/features/`、`docs/testing/`（验收说明与历史报告/证据存档）；历史 ADR、旧手册、旧研究、旧发布说明与旧测试/旧夹具已删除，Git 历史保留追溯。不要恢复旧 `F-xx`、`tests/features/`、`tests/golden/`、旧模块编号或旧文档链接，也不要把旧文档当作行为依据；当前行为契约只在功能规范与 `docs/architecture.md` 中维护。

## 工作流程（必须遵守）

标准流程固定为六步，顺序不可跳、门不可越：**需求分析 → 方案确认（含原型/文案）→ 开发与局部验证 → 验收门（等用户）→ 提交（一次）→ 按需全量/发布**。分析、方案、验收三处必须停下等用户明确回复，不得自行往下走；用户只问原因或可行性时只回答，不自动开发。

1. **需求分析（收到需求或问题的第一步）**：先分析，不改代码、不跑测试、不提交。
   - 按第 12 条先做架构/复用/影响检查（Repowise + 功能映射/CSS 使用表），扫出关联点：相关功能点/规范、代码落点、测试与夹具、共享模块与跨层契约、相邻功能与文档。
   - 用**人话**说明：这条需求要做什么、为什么、会牵动哪些地方、用户能看到什么变化、有什么风险、哪些明确不做（不堆代码术语）。
   - 扫出需求里没说清的地方（边界、默认值、异常/失败行为、兼容性、性能预期、界面与文案），把不确定项变成具体编号问题向用户提问；未得到答复前不进入方案与开发。
   - 边界在设计阶段定清（见第 8 条）；开发中按已确认边界实现，不临时新增限制/特判或放宽边界。
   - 完成标准：回复包含「关联点 / 人话解释 / 待确认问题 / 边界清单」四部分，并发完等待用户回复。
2. **方案确认**：根据用户回答给出整体方案、改动范围、边界清单、验证方式；只改用户点名的范围，发现相邻问题先报告、不顺手扩展；触发界面/文案审核时按第 3 条先交原型与文案清单；用户明确允许后才写代码。
3. **界面与文案审核**：
   - 凡是界面文案（新增/改写/删除/统一措辞，含页面、弹窗、按钮、提示、CLI/TTY 文案）都先提交逐项清单（位置、原文、新文或删除项）给用户审核，通过前不落代码；文案用产品语言、短句、主动语态，同一事实只说一次。
   - 凡是新增页面或改动页面组件（布局、区块、控件、交互、样式等前端内容），动手前先生成原型图（含关键状态）交用户审核；不得用实现后的截图代替原型审核。两项同时触发时一起提交原型与文案清单。
4. **开发与局部验证**：按已确认的边界实现；先按第 12 条用 Repowise 看全局、找复用与影响面，再读 [`docs/features/README.md`](docs/features/README.md) 找到相关 `<ID>` 的规范、夹具、单元与集成；行为变化必须同步更新这四份产物（新增功能点先更新 `tests/feature-taxonomy.json`，再补规范、夹具、单元测试、集成场景，运行 `node tests/check-feature-map.mjs --write` 重建功能目录）。只跑受影响的 `cargo test --test unit_<category>` 和 `node tests/run-feature.mjs <ID...>`（快速循环用 `bash scripts/dev-fast.sh <ID...>`；复现行为或偶发问题用 `--jobs 1`）；改生产代码后先 `cargo build --release --locked`（集成场景使用 `target/release/mirador`）；没有对应测试时先构建并启动服务给用户看效果。功能可能影响性能时，跑通后按第 8 条做真实压测并按数据优化。本阶段不跑 `bash tests/run-all.sh`、不做截图/证据/报告、不改 `CHANGELOG.md`、不提交。
5. **验收门（硬停）**：代码改完且局部验证通过后立即停下，交用户验收：说明改了什么、怎么预览/自己验证、已知边界与未覆盖项（性能敏感改动附实测数据）。**在用户明确说“验收通过 / 可以提交 / 继续”（或直接给出下一项要求且未对本次提出修改）之前：禁止运行 `bash tests/run-all.sh`（脚本会拒绝）、禁止生成截图/证据或报告、禁止写 `CHANGELOG.md`、禁止提交；也不得用 goal 自动续跑越过此门（见第 11 条）。** 用户提出修改就回到第 4 条；验收通过后进入第 6 条。
6. **提交（每个要求一次）**：用户验收通过后，把本次要求相关改动合成**一个 commit** 立即提交：中文信息 + 前缀 `feat:`/`fix:`/`docs:`/`refactor:`/`style:`/`test:`/`chore:`；正文写清改动、边界、定向验证结果（性能敏感附压测数据；必要时写预检结论）。工作树有无关改动时只暂存本次范围。**只 commit，不 push、不开 PR、不打 tag、不发 Release**；这些动作只在用户明确要求时执行（见第 10 条）。
7. **全量验收、证据与报告（按需）**：`bash tests/run-all.sh` 只在用户明确要求全量验收、或准备合并/发布时运行（须先过验收门），运行方式 `MIRADOR_USER_ACCEPTED=1 bash tests/run-all.sh`；不在每次改完代码后自动跑。全量失败先区分本次改动与既有偶发：本次导致的直接修；既有偶发记录复现、单独复跑、修根因、再复跑，不得只靠重试或放宽断言过关。纯文档改动只跑相关检查（至少 `node tests/check-doc-links.mjs`）。
   - **默认不留截图/证据、不写报告**：不再要求每轮用 `visual-story` 截图或生成 GIF，也不再把报告写进 `docs/testing/reports/`；历史批次保留为存档。只有用户明确要证据或报告时才用 `node tests/visual-story.mjs --out docs/testing/evidence/<YYYY-MM-DD>/<主题>` 或真实浏览器生成，并按需登记。
   - `CHANGELOG.md` 与全量计数（功能点/断言/Rust 测试/分支行/文档链接）在发布批量或用户要求时更新；历史批次保留当时数值。验收说明或提交信息写清实际跑过的门禁与结果即可。
8. **边界与性能（边界前置 + 真实压测）**：
   - **边界前置**：范围、限制、默认值、超限/失败行为、明确不做的事在需求分析/方案阶段定清并由用户确认；开发按已确认边界实现，不在编码中临时新增限制（长度/大小/条数/超时等）、特判或兜底，也不放宽既有边界；发现边界缺口或与方案不符，先停下说明并请用户确认，不靠特判掩盖。
   - **真实压测**：功能可能影响性能（搜索/扫描、目录列表、大文件/大目录、压缩包、导出、长列表滚动等）时，功能跑通后先做真实数据压测（真实 release 二进制 + 真实临时根，如 `node tests/perf-search.mjs`；记录首条延迟、总耗时、命中/扫描量、内存等真实数据），用数据找瓶颈，再一步一步优化并复测对比；优化前后数据写进验收说明或提交信息。压测按需运行，不接入每轮全量验收。
9. **发布按需批量**：累计一组 feature/fix 后，用户明确要求发布时发 release PR，更新版本号、`CHANGELOG.md`；合并后打 annotated tag（必须与 `Cargo.toml` 版本一致）；Release workflow 构建 4 个目标（`aarch64-apple-darwin`、`x86_64-unknown-linux-musl`、`aarch64-unknown-linux-musl`、`x86_64-pc-windows-msvc`）、生成 `SHA256SUMS` 并用 GitHub 生成式 release notes 发布。
10. **GitHub 流程：一次推齐（仅在用户明确要求时）**：需求先建 Issue，从 `main` 拉分支（`feat/`、`fix/`、`docs/`、`refactor/`、`style/`、`test/`、`chore/`、`release/`），不在 `main` 直接开发；PR 描述写 `Closes #N`、受影响功能点与测试映射；CI 全绿、required checks 通过后按 squash 合并。
   - 一轮交付的代码/测试修复、规范/夹具、`CHANGELOG.md`、`AGENTS.md`（如需）与所有计数必须在本地一次准备完成，先跑 `MIRADOR_USER_ACCEPTED=1 bash tests/run-all.sh` 与 `node tests/check-doc-links.mjs`（按改动类型补齐对应门禁），通过后只做一次 commit、一次 push，让 PR 最终 head 只触发一轮 CI。
   - CI 失败时：修复、失败/根因/复跑记录与计数更新放进**同一个 commit** 再 push；不要先推修复、等 CI 绿后再追加文档/计数 commit——PR head 一变，CI 就会按整个 PR diff 重跑全量。
   - 若旧 head 的 CI 仍在运行：尽快把包含最终修复与文档的 commit 推上去，利用 `.github/workflows/ci.yml` 已有的 `concurrency: cancel-in-progress: true` 取消旧 run，只保留最终 head 一轮；不要等旧 run 跑完再推。
   - 合并时机：最终 head 全绿后立即 squash 合并；本仓库未开启 auto-merge（`enablePullRequestAutoMerge`），需要自行等绿，但不要在 PR 上追加无关的纯文档 commit。若代码已合并后确实只需补文档，另开 docs-only PR（`changes` job 只对相对 base 的完整 diff 判断，同一 PR 追加文档仍会跑全量；docs-only PR 则只跑文档链接检查）。
   - 不要用跳过/禁用必需检查（如 `[skip ci]`）、绕过门禁或单纯重试来“省时间”；失败根因必须修复并留记录。

11. **Goal 模式与人工审核门禁（DSH 运行约定）**：人工审核门禁（第 2 条方案、第 3 条原型图/文案审核、第 5 条验收门，以及任何需要用户确认才能继续的节点）与 goal 自动续跑互斥。
   - 只要任务可能触发人工审核/确认，**默认不创建 goal**，除非用户明确要求（强制开启）；开启前先识别是否存在这类门禁并说明风险。
   - goal 处于 active 时，**不要提出或停在需要人工审核/确认才能继续的问题上**（包括 `ask_user_question`、把审核清单或验收留给自动续跑）；不要让 goal 在等待用户期间保持 active；不得用 goal 自动越过验收门去跑全量或提交。
   - 若用户强制在带审核门禁的任务上开启 goal，或执行中不可避免遇到人工审核节点：先暂停 goal（`paused`/disarmed，或按用户要求退出 goal），再提交审核/验收并等待用户明确回复；得到回复前不得继续自动执行或恢复 goal。

12. **架构先行与影响检查（改前必须，强约束见下）**：任何代码/测试/规范改动前，按 [`tools/repowise/README.md`](tools/repowise/README.md) 用 Repowise 看全局、复用候选、调用方/文档与风险，并写架构 brief（关联模块、复用取舍、是否抽公共/跨模块、影响与需同步文档、明确不做）。
   - 常用入口：DSH MCP `mcp__repowise__get_overview` / `search_codebase` / `get_context` / `get_risk` / `get_change_risk` / `get_health`；CLI 等价（`repowise context` / `repowise risk --target` / `repowise health --scope production`）见 `tools/repowise/README.md`。涉及界面/样式时用 `node tools/arch-index/css-map.mjs`（16 个 CSS 的类选择器与 `--*` 变量）+ `rg`；用 `node tools/arch-index/query.mjs source <path>` 反查关联功能与四件套（含 96 个 `.mjs` 集成测试），再读 [`docs/features/README.md`](docs/features/README.md)。字面文本仍用 `rg`，不得用 grep 代替架构/影响检查。
   - **DSH 强制门禁**（[`tools/dsh-arch-guard/`](tools/dsh-arch-guard/README.md)）：写文件前，会话内必须已用 `mcp__repowise__get_context` 或 `mcp__repowise__get_risk`（或成功的命令行 `repowise context` / `repowise risk --target`）查过对应路径（目录/模块 target 覆盖其下文件；`path::Symbol` 记 path）；否则 `write`/`edit`/`apply_patch` 及 shell 写仓命令会被拒绝。工具/索引不可用时调用 `ask_user_question` 说明阻塞原因并等待用户答复，不得绕过。已查路径在会话内保留，**`git commit` 成功后自动重置**；不按用户消息重置。Repowise MCP 通过 DSH 内置 Plugins → 连接器直连（当前 profile 行 `mcp-server-repowise`），不安装额外 MCP 配置包；arch-guard 是唯一自定义 DSH 插件，其 DSH 升级维护步骤见插件 README。
   - **改后**：正常由 `scripts/git-hooks/` 的 Repowise hooks 在 commit/merge/rebase 后自动 `repowise update`；未提交或查询报 stale 时手动 `repowise update`（约 3 秒）。用 `get_change_risk`/`get_risk(changed_files)`、`get_context` 与 `doc-drift` 反查相关规范；`node tests/check-doc-drift.mjs` 必须通过；用 `node tools/arch-index/query.mjs source <path>` 找关联四件套/测试；更新规范/文档、忽略标记或说明不涉及；再跑受影响的 `cargo test`/`run-feature`/`dev-fast`。
   - **文档口径**：`doc-drift` 只校验可解析的路径/链接/锚点/命令，不证明散文为真；现状以 Repowise 查询/代码行/测试结果为准，规范与 `docs/architecture.md` 是意图与验收；冲突先读代码/跑测试再修。示例/历史引用用 `<!-- repowise-drift-ignore -->` 或基线，真实过期引用必须修复；不做周期人工审计。
   - **边界与反馈**：CocoIndex、SCIP、preflight、CBM、Graphify 已退役；`tools/arch-index/` 只保留轻量功能映射与 CSS/HTML 使用表；`tests/check-feature-map.mjs` 仍是四件套映射的权威。流程若阻塞开发，AI 可按规则提出修改，不硬守。

提交信息与文档用中文，提交前缀 `feat:`/`fix:`/`docs:`/`refactor:`/`style:`/`test:`/`chore:`。

## 架构与关系辅助开发（Repowise + 轻量映射）

- **入口**：先读 [`tools/repowise/README.md`](tools/repowise/README.md)、[`tools/arch-index/README.md`](tools/arch-index/README.md)、[`tools/dsh-arch-guard/README.md`](tools/dsh-arch-guard/README.md)。Repowise 负责代码/测试/文档图、历史、风险与文档漂移；`tools/arch-index/` 只保留功能映射与 CSS/HTML 使用表；DSH guard 负责改文件前的强制门禁。
- **分工**：Repowise（主图与影响面；MCP `mcp__repowise__*` 或 CLI）→ 功能映射（`query.mjs feature|source`：源码→规范/夹具/单测/集成，含 96 个 `.mjs` 集成测试）→ CSS/HTML 使用表（`css-map.mjs`：16 个 CSS 的类选择器与 `--*` 变量，TS/TSX/Rust/HTML 使用点）+ `rg` 字面检索 → DSH guard 强制先查后写。
- **改前**：`get_overview`/`search_codebase`/`get_context`/`get_risk`（或 CLI 等价）→ 涉及界面查 `css-map.mjs` + `rg` → `node tools/arch-index/query.mjs source <path>` 找关联四件套 → 读规范/夹具/测试 → 写架构 brief。命令示例：
  ```bash
  node tools/arch-index/query.mjs feature BRW-10
  node tools/arch-index/query.mjs source src/server/search.rs
  node tools/arch-index/css-map.mjs files
  node tools/arch-index/css-map.mjs usages gs-flat-row
  ```
- **健康分**：`get_health` 固定 `scope: "production"`（CLI `repowise health --scope production`），并跳过薄门面文件（`web/src/islands/export.ts`、`src/server/settings_ui.rs`、`src/server/settings_ui/global.rs`、`src/server/media_files.rs`、`tests/support/harness.mjs`）：它们是转发/再导出/薄封装，churn 与健康分被行数放大，不代表真实实现。细节见 [`tools/repowise/README.md`](tools/repowise/README.md)。
- **`query.mjs source` 查不到**：先用 `get_context` 找上一层调用入口（如 `web/src/islands/source-highlight.ts` 的 callers 是 `web/src/islands/source.ts`），再对入口文件/入口集成反查四件套：`node tools/arch-index/query.mjs source web/src/islands/source.ts`（或 `tests/integration/source/view.mjs`）。详见 [`tools/arch-index/README.md`](tools/arch-index/README.md)。
- **改后**：hooks 自动更新（或 stale 时 `repowise update`）→ `get_change_risk`/`get_risk(changed_files)`、`doc-drift` 反查与 `node tests/check-doc-drift.mjs` → `source` 找四件套/测试 → 更新规范/文档或说明不涉及 → 受影响的 `cargo test`/`run-feature`/`dev-fast`。
- **强制门禁**：写文件前必须已在本会话用 `get_context`/`get_risk`（或成功的命令行 `repowise context`/`repowise risk --target`）查过对应路径；未覆盖的 `write/edit/apply_patch` 与 shell 写仓命令被 [`tools/dsh-arch-guard/`](tools/dsh-arch-guard/README.md) 拒绝；工具不可用时用 `ask_user_question` 说明阻塞。已查路径在会话内保留，`git commit` 后重置。硬门禁覆盖正常工具路径，不是 OS 沙箱（`run_code` 直接 `node:fs`、任意外部程序写不保证拦住）。
- **证据与文档**：`doc-drift` 只查可解析引用（路径/链接/锚点/命令），不证明散文为真；现状以 Repowise/代码/测试为准，规范与 `docs/architecture.md` 是意图/验收；示例/历史引用用 `<!-- repowise-drift-ignore -->` 或基线；无周期人工审计。`.repowise/` 与 `.arch-index/` 不入库。
- **退役与反馈**：CocoIndex、SCIP、preflight、CBM、Graphify 已退役；不再维护 `.logs/workflow-usage.log` 或调 embedding 关键词。流程若长期无增益，AI 按规则提出修改，不硬守。

## 功能树与测试产物（唯一口径）

功能树是 [`tests/feature-taxonomy.json`](tests/feature-taxonomy.json)（当前 13 个大类、22 个小类、96 个功能点；分支矩阵与场景数以 `node tests/check-feature-map.mjs` 输出为准，最近一次为 1704 分支行、96 个集成场景）。每个功能点固定四份产物：

| 产物 | 路径 |
|---|---|
| 规范 | `docs/features/<category>/<subcategory>/<ID>.md`（frontmatter + 行为 + 分支矩阵 + 验证映射） |
| 夹具 | `tests/fixtures/<category>/<subcategory>/<ID>/{README.md,root/}` |
| 单元/契约 | `tests/unit_<category>.rs` → `tests/unit/<category>/<subcategory>.rs` 的 `mod <feature_module>` |
| 集成 | `tests/integration/<category>/<subcategory>.mjs` 的 `features` 中 `id: '<ID>'` 场景 |

- 路径与命名按功能，不按日期、版本或 Issue；夹具 `root/` 可直接作为 `--root` 启动；动态大文件/证书/归档/多实例在临时目录生成，不写入仓库。
- 集成场景使用真实二进制、真实配置目录、真实 HTTP/PTY/Chrome，不 mock 业务；纯 CLI/HTTP 场景设 `browser: false`，场景自己关闭页面/进程并清理临时目录。
- 单元测试按大类分 Cargo target，小类分文件，每功能点一个 `mod`；不要新增生产代码仅为了测试，不要写空壳断言。
- `node tests/check-feature-map.mjs` 校验四份产物与索引；`--write` 重建 `docs/features/README.md`。功能目录由脚本生成，不手改。

## 测试与验收规则（当前）

- **真实数据与真实工具**：大文件/归档/大条目/高字典等用例不得用空行填充、伪造大小头或假工具模拟；运行时把真实内容生成到临时目录（含结束标记以校验完整字节），仓库不提交 >1 MB 的测试数据。大归档/大文件夹通过测试参数压低阈值触发（如 `--archive-max-*`、`--folder-zip-max-bytes`、`--max-preview`），并在规范/夹具 README 写明数据大小、阈值和配置。真实工具（如 `rustfmt`）缺失时用例显式失败，不静默跳过。
- **真实边界**：集成测试使用真实二进制、真实配置目录、真实 HTTP/PTY/Chrome，不 mock 业务实现。只允许对浏览器/网络边界使用 CDP 延迟、Fetch 拦截、计时器缩短、Worker 注入等探针，且不改变被验证的行为。
- **等待与偶发**：时序等待以可观测状态轮询为主，不把单次固定 sleep 当同步手段；滚动/动画/副作用要等 DOM 与布局稳定。浏览器下载断言按预期文件名等待，不取临时下载目录里的第一份文件（Chrome 后台组件下载如 `downloads.html` 可能落入同一目录），统一用 `browserDownload({ expected })`。测试内加速真实定时器时，记录真实请求值并用单元/跨层契约测试固定真实常量（如 `ZIP_TIMEOUT = 120000`、`NAVIGATION_TIMEOUT = 15000`，见 `tests/check-source-contracts.mjs`）。偶发失败要修根因，并在验收说明/提交信息中保留失败与复跑记录（用户要求时写入报告/证据）。
- **临时目录与下载**：测试不写仓库；使用 `ctx.fixtureRoot` 临时副本、临时配置目录与随机端口。浏览器下载由 harness 定向到系统临时目录并清理，不写入用户 `~/Downloads`；调试可设 `MIRADOR_KEEP_DOWNLOADS=1` 保留并打印路径。
- **测试文件规模**：测试文件（`tests/**`，不含 `fixtures/`）≤1500 行；超出时把场景拆到同目录 `_` 前缀 helper（runner 与 feature-map 跳过），不要删断言或压缩可读性。生产文件/函数与基线规则见「跨切面硬约束」。

## 验收与 CI（当前）

- **本地全量（按需）**：仅在用户验收通过且明确要求全量验收、或准备合并/发布时运行 [`tests/run-all.sh`](tests/run-all.sh)：`MIRADOR_USER_ACCEPTED=1 bash tests/run-all.sh`（验收门：未带该环境变量会直接退出并提示）。依次执行 web typecheck → rust fmt → clippy → `cargo test --locked` → 功能追踪 → 源码契约 → 文档链接 → 文档引用漂移（Repowise `doc-drift --check`）→ CSS/JS 基线 → 代码规模 → `cargo audit` + `cargo deny` → release 构建 → 功能集成 → `baseline-probe --profile=111` → 源码性能 → 产物冒烟；全绿输出 `ALL LOCAL CHECKS PASSED`（本地约 3 分钟，其中功能集成约 228s 占大头；可用 `MIRADOR_FEATURE_JOBS` 调整功能集成并行度）。
- **CI**（[`.github/workflows/ci.yml`](.github/workflows/ci.yml)）：`pull_request` 与 `workflow_dispatch` 触发，`main` 合并后不重复跑。仅改动 `docs/` 与根级 `*.md` 的文档 PR 只跑文档链接检查；`tests/`、`fixtures/`、workflow 改动按代码 PR 跑完整 CI。
  - `test`（Ubuntu 24.04 + Windows）：typecheck、文档链接、源码契约、CSS/JS 基线、代码规模、功能追踪、clippy、`cargo test`、release 构建；Linux 另跑 fmt、文档引用漂移（安装固定版本 Repowise）、产物冒烟、功能集成与源码性能；Windows 不跑功能集成与文档引用漂移。
  - `msrv`：Rust 1.93 构建 web 并 `cargo +1.93.0 check --locked --all-targets`；`baseline`：固定 Chromium 111 门禁 + 109/105 兼容诊断；`audit`：`cargo audit` + `cargo deny`；`docs`：文档链接与文档引用漂移（安装固定版本 Repowise）。
  - PR 不跑 macOS；macOS 由本地验收与 Release 构建覆盖。
- **工具链**：`rust-toolchain.toml` 固定 Rust 1.101.0，`.node-version` 固定 Node 22.23.5，`Cargo.toml` 的 `rust-version = "1.93"` 是 MSRV；CSS/JS 构建 target 固定 `chrome111`；文档引用漂移门禁需要 Repowise 0.66.0（`$HOME/.local/bin/repowise`，安装见 [`tools/repowise/README.md`](tools/repowise/README.md)），CI 的 Linux `test` 与 `docs` job 会安装；本机功能集成前置工具：`expect`（RUN-10 TTY）、`7z`/p7zip-full（ARC-03 真实归档生成）、CJK 字体（中文长名布局断言；Linux 需中文字体，CI 安装 `fonts-noto-cjk`）、Chrome/Chromium（`CHROME` 可指定路径），缺失时用例显式失败。
- **当前基线（截至 2027-01-01 行级流式搜索 + JetBrains 行布局 + 搜索记录保留 + 右侧搜索按钮/标签页独立结果/切换中止/两页结果保留复核修正（单一 NDJSON 流式 API；内容行级 hit/完整行、去 2MiB/200 行/100 字符/240 片段/`query_too_long`、大文本分块、超 `--max-preview` 行打开模式不定位；名称不变；两范围窗口化 44/48 行高、视口±6（无选中行）、数据快照恢复不重搜；显式提交（Enter/左侧图标/右侧「搜索」按钮）、输入/清空零请求不中止、切标签中止并保留已收结果、两页结果页跨关闭/跳转保留、无键盘选行/Enter 打开、长文件名命中窗口 12/160、内容行固定三列 220/56 与 104/40；无遮罩/无停止、点结果中断、重试整体重来；此前：2027-01-01 命中精确跳转 + 切换范围稳定性（统一命中范围 `#L<n>C<a>-<b>`：240 字符蓝带 + 命中黄底 + 滚到命中；短行整行蓝 + 命中黄；直接 `#L` 超高行只亮行号小条；标签 mousedown 不抢焦点 + 加载态保持面板高度）；2026-12-31 搜索双范围（JetBrains 式「名称 / 内容」；BRW-12：默认名称、无范围提示行、文件/目录都只定位、名称全局排序+偏移分页、内容仅内容命中、v2 scope 游标、all 兼容；此前：搜索范围对齐目录页 + BRW-11 目录名命中、分页交互调整、文件头进目录高亮与展开末尾收起、分页首版、全局搜索与 Markdown 定位、索引复盘见 `docs/testing/reports/2026-12-31-global-search-scopes.md`、`2026-12-31-global-search-scope.md`、`2026-12-31-global-search-pagination.md` §7、§7.7 与 `2026-12-31-global-search.md` 第 7–8 节）与流程/工具链改进；全量验收）**：Rust **670 passed / 0 failed / 1 ignored**；**96 features / 10,987 assertions**；**1703** 分支行；**96** 集成场景；**3269** 文档链接（`node tests/check-doc-links.mjs`；全量运行时刻的数值）；源码契约 **74** 项；代码规模 生产 **204** 文件 / 测试 **306** 文件 / 生产函数 **2527**，超限 0，`tests/code-size-baseline.json` 为空（`bash tests/run-all.sh` 3 并发最终复跑 **284s**（右侧「搜索」按钮/标签页独立结果/切换中止保留/两页结果跨关闭跳转保留复核 4 批次；功能集成 228.3s）；此前 2027-01-01 右侧搜索按钮/标签页独立结果/切换中止复核 3 277s（功能集成 223.1s）、显式搜索/无键盘选行/长文件名命中复核 2 274s（功能集成 223.5s）、复核 1（Enter/固定列宽）276s（功能集成 219.0s）、行级流式 + 搜索记录保留 274s（功能集成 214.9s）、行盒对齐复核 231s（功能集成 177.7s）、初版 228s（180.7s）、2026-12-31 搜索双范围 299s（178.0s）、搜索范围对齐+目录名命中 294s、分页复核补充 220s、分页交互调整 192s、首版 200s、198s、191s；分页批次另有首跑 222s 日志尾部截断与中间 609s 慢退出验证，见分页报告 §4.4、§7、§7.7）；历史证据 85/85、74 张（桌面 69+移动 5）。数字随改动变化；全量计数在发布批量或用户要求时同步到 `CHANGELOG.md`（历史批次保留当时数值；不再要求每轮更新报告/证据）。

## 代码地图（按功能大类）

| 功能大类 | 规范目录 | 主要入口 |
|---|---|---|
| 运行单元与启动 `runtime` | `docs/features/runtime/` | `src/main.rs`、`src/cli.rs`、`src/net_addr.rs`、`src/instance.rs`、`src/settings_link.rs`、`src/instances_cli.rs` |
| 设置页与配置 `settings` | `docs/features/settings/` | `src/settings.rs`、`src/server/settings_ui/`、`src/server/settings_runtime.rs`、`web/src/islands/settings*.ts` |
| 插件与格式化 `plugins` | `docs/features/plugins/` | `src/plugin.rs`、`src/plugin/`、`src/plugins/`、`src/server/format_route.rs::format_source`、`web/src/format/`、`web/src/format.ts` |
| 安全、HTTP 与 HTML `security` | `docs/features/security/` | `src/server.rs`、`src/server/{routing,paths,content,http,mime,tls,boot,archive_unlock}.rs` |
| 目录与导航 `browse` | `docs/features/browse/` | `src/server/{browse.rs,browse/,nav.rs,dirzip.rs,search.rs}`、`web/src/islands/{dirrows,dirzip,nav}.*` |
| Markdown `markdown` | `docs/features/markdown/` | `src/render.rs`、`src/server/document.rs`、`web/src/islands/{toc,code,linetarget}.*` |
| 源码与文本 `source` | `docs/features/source/` | `src/file_types.rs`（文件类型与扩展分类单一登记表）、`src/server/source.rs`、`src/file_icons.rs`、`web/src/islands/{source,minimap,filetools,cardscroll}.*`、`web/src/worker-highlight.ts` |
| 编码 `encoding` | `docs/features/encoding/` | `src/encoding.rs`、`src/server/content.rs::streaming_charset` |
| 压缩包 `archives` | `docs/features/archives/` | `src/archive.rs`、`src/archive/extract.rs`、`src/server/browse.rs` 归档分支、`src/server/archive_unlock.rs`、`web/src/islands/archive.ts` |
| 媒体预览 `media` | `docs/features/media/` | `src/server/media_files.rs`、`web/src/islands/media*`、`web/src/app.ts`（全局查看器挂载） |
| 导出 `export` | `docs/features/export/` | `src/offline.rs`、`web/src/islands/export.ts`（公开 facade）、`web/src/islands/export/{standalone,confirm,render,menu,run}.ts` |
| 界面外壳与交互 `ui` | `docs/features/ui/` | `src/server/page.rs`、`web/src/{app.ts,islands.ts,theme.ts}`、`web/src/shell/{app-shell.ts,island-runtime.ts}`、`web/src/islands/`、`web/src/ui/`、`web/src/styles/` |
| 交付与质量 `delivery` | `docs/features/delivery/` | `build.rs`、`web/build.mjs`、`tests/`、`.github/workflows/`、`docs/testing/` |

## 跨切面硬约束（细节以对应功能规范为准）

- **单文件、零外部请求**：运行期资产全部嵌入；页面不得引用外部脚本/样式/字体/图片。构建/预构建/嵌入清单与释放见 DLV-01、UI-10。
- **安全边界在自定义层**：链接/图片过 `is_safe_link`；路径 canonicalize 后必须 `starts_with(root)`；归档虚拟根内的软/硬链接也只能解析到归档根内；拒绝 NUL/反斜杠；`javascript:`/`vbscript:`/`file:`/`vscode:` 拒绝，`data:image/*;…` 是唯一 data 例外；页面 CSP 的 `script-src` 只信任 per-response nonce（不得加 `'self'`/`'unsafe-inline'`），只允许高亮 Worker 用 `worker-src 'self'`。详见 SEC-03、SEC-04、ARC-04、MD-03。
- **URL 重写只有 `rewrite_target` 一条路**（MD-03）；文档相对链接的目标分类、两次解码、`.`/`..` 折叠与根相对判定统一走 `src/path_policy.rs::resolve_doc_link`（`LinkRules::MARKDOWN`/`OFFLINE`），渲染器只把段编码一次、离线包只做包内映射；服务端路由只解码一次（SEC-04）。不要在各入口重复实现。
- **同源只读边界**：不设 Trust、安全模式或 HTML 第二 origin；HTML/XHTML 与主站同源，脚本可正常运行并调用只读接口。root 与归档根是访问边界：普通文件、软链接、硬链接、归档内链接最终都不能读取边界外的宿主路径。设置页仍使用独立 origin 与会话。详见 SEC-03、SEC-04、SEC-06、SEC-07。
- **HTML/XHTML**：主 origin 原字节、无外壳/CSP/强制 charset；`?raw=1` 是源码页；`?download=1` 是原字节附件；`?view=1` 无独立语义；归档内同规则；`.mf` 是源码，`.epub` 不是阅读器；SVG 直开始终 sandbox CSP。详见 SEC-06、SEC-07。
- **内部 URL**：`/settings?__mirador=settings`、`/_format?__mirador=format`、`/_nav?__mirador=nav`、`/_search?__mirador=search`、`/_archive?__mirador=archive`、`/_assets/<name>?__mirador=asset`；无标记/错误标记是普通文件路径，真实文件/目录优先，缺失 404。详见 SEC-05、BRW-10。
- **目录**：始终列目录，不自动找 `index.html`；缺尾斜杠 301，文件带尾斜杠 404；`rel` 带尾斜杠的约定；固定五列/排序/行操作/空态/返回定位见 BRW-01..06。目录列表与导航树默认显示全部条目（不按隐藏名、`SKIP_DIRS`、`.DS_Store` 过滤；符号链接/FIFO/socket 在列表与导航中按文件行/文件节点显示，导航不展开链接目录；懒加载 `dir=` 只展开真实目录）。全局搜索范围与目录列表一致：隐藏/生成目录纳入；符号链接、特殊条目、归档容器、二进制/媒体/PDF 仅按路径命中、不读内容（文本文件不限大小均读内容；超过 `--max-preview` 只影响能否定位、不影响是否被搜索）；目录名本身也可命中并定位到父目录列表（BRW-10、BRW-11）。搜索是单一 NDJSON 流式 API（`GET /_search?__mirador=search&q=…&scope=name|content`，缺省 name、`all`→`invalid_scope`；事件 hit/progress/done/error；无分页/游标/`scope=all`/文件时间预算/自动停；客户端断开→`is_closed()` 停止；内容=行级 hit（`kind:line,path,line,text` 完整物理行/`href`/`locate`，walk 顺序、文件内行号升序、命中即发；无 2MiB/200 行/100 字符/240 片段/`query_too_long`，大文本分块流式解码）；名称=全树只读元数据后按全局排名连续发（item 不变）；每 500 普通文件 progress；超 `--max-preview` 的行 `locate:false`、href 为普通文件页（无 `?raw=1/#L`，打开文件不定位；轻量源码页保持现状），未超限仍 `#L<n>C<start>-<end>`（Markdown/HTML/XHTML `?raw=1`）精确跳转 + 范围高亮。前端（BRW-12）按「名称 / 内容」双范围：名称文件/目录行不变（父目录定位；长路径按命中窗口 12/160 显示 + 完整路径 title/aria）；内容 flat 行（左片段 / 右文件名+行号；固定三列网格 `minmax(0,1fr) var(--gs-flat-file-col) var(--gs-flat-line-col)`：桌面 file 220px/line 56px/gap 16px（行 padding 18/16）、≤600px 104/40/8（padding 12/10），`.gs-meta display:contents`，文件名右对齐列内省略（title 完整路径）、行号右对齐 tabular，片段 1fr 跨行等宽；命中 `<mark>` 沿用 warning-container、1px 分隔线 outline-variant（无行选中态）；正文字体 13/20；行高 44/48）；**两范围都窗口化**（`.gs-list.gs-flat-list`，只渲染视口±6 行（无选中行），高度 total×行高、`overflow-anchor:none`，追加只增末尾/不重建/不滚底，rAF 合并）；**搜索只由显式提交发起**（输入框 Enter、左侧放大镜按钮 `.gs-submit`、右侧可见「搜索」文字按钮 `.gs-submit-text`；失败时「重试」仍保留）；输入/清空零请求、不中止当前流、不清当前结果；**「名称 / 内容」是独立结果页，切标签立即中止当前搜索**（流式中先缓存已收到 partial 再 abort，切回同 query 恢复「已找到 N…」无 loading 不自动续搜；settled 页同样缓存；仅当缓存 query===当前输入时恢复，否则目标空态保留草稿；切换不自动搜索、两页结果不混）；**两页结果页跨关闭/跳转/路由保留**（模块级 `savedPages` + `restoreScope` + `persistForReopen`；重开恢复离开时活跃页，活跃页无页则回退另一页，都无则默认名称空态；整页刷新清空）；新搜索/带查询重试只清当前页 `savedPages`/`session.pages` 并替换，另一页跨关闭保留；空查询重试只清当前页；无 `lastSnapshot`/`saveSnapshot`；共享输入框（不做每页独立输入）；无 300ms 防抖/无 input 监听；**无 ↑↓ 选中与 Enter 打开**（无 `selected`/`aria-activedescendant`/记录 selected/选中行/选中 CSS；Enter 永远只搜索，Arrow 键不选行；行只点击或原生链接激活打开；恢复无选中）；底部固定 loading 行、无遮罩/无停止按钮、点结果即中断、失败部分保留+重试整体重来、两标签页各自结果页仅内存保留（两范围数据快照 rows/items+total+scrollTop+phase，恢复不重搜；草稿不入记录）、输入框无 maxlength；空态「输入关键词，按 Enter 或点击搜索，搜索文件名或目录名。/ …文件内容。」、键盘提示「Enter 搜索 · Esc 关闭」；搜索按钮桌面 40px/移动 44px、位于输入右侧；范围切换时鼠标按下标签不抢焦点、流式/加载态保持面板高度。
- **源码/大文件**：>256 KB 且 >500 行才按 500 行分块；`--max-preview` 超限只给轻量源码（Markdown 直接源码、HTML 正常渲染而源码页轻量）；高亮每轮空闲只处理一个块、单块 >256K 字符交 Worker（3 秒超时回落纯文本）；`content-visibility` 必须与 `contain-intrinsic-*` 放在 `@supports` 中。详见 SRC-01..04。
- **压缩包**：虚拟路径第一个真实压缩包段是最外层，按需逐层进入，默认最多 2 层（1–5 可配）；每层独立预算；ZIP/tar/7z；加密密码只经 POST 体、不进入 URL/日志/配置/Cookie（Cookie 只存不透明会话）；相对且不越出归档根的软链接可物化浏览，绝对/越界链接与特殊条目跳过计数，硬链接只指向归档根内已解压普通文件；预算超限统一 `TooLarge`/413 并保留具体上限，内存/解码错误 400，不回显底层 decoder 文本；`.tar.xz` 与 7z 高字典有 128 MiB 解码内存限制；预算必须 >0。详见 ARC-01..06。
- **编码**：BOM → 无 BOM UTF-16 启发式 → UTF-8 → chardetng；UTF-32 BOM 按二进制；HTML/XHTML 顶层/下载不转码、不强制 charset；非 HTML 文本 raw/下载用检测 charset；标签写“检测编码”。详见 ENC-01..02。
- **中文 Markdown 扩展**：只有 `.md`/`.markdown` 渲染；`.mdx` 是源码；`<s>` 不是 `<del>`；表格对齐用 `style="text-align:…"`；front matter 空块消费为空；引用块首末元素收边距。详见 MD-01..04。
- **Chromium 111 + Material 3 单一风格**：CSS/JS 构建 target 固定 `chrome111`；`color-mix()` 派生 token 限 `@supports`，`dvh` 前保留 `vh`；六套色板、系统/浅色/深色，深色只在 `@media screen`；打印/导出回落浅色。详见 UI-04、UI-09、DLV-03。
- **资源与图标**：highlight 资产只在源码页或含 `<pre>` 的文档加载；字体/图标全部内嵌，资产 URL 带 marker 与版本；新增图标需同步 UI 子集与选择器（工具脚本见 UI-10）。文件类型（语言标签、highlight.js 语言名、文件图标、文本判定与匹配键）与扩展分类（Markdown/HTML 家族/图片音视频媒体/PDF：`class_for_name`、`media_kind`、`is_image_extension`、`is_html_extension`、`html_mime_for_ext`）统一来自 `src/file_types.rs` 单一登记表；`src/file_icons.rs` 只保留 40 个内嵌 SVG 资产与图标查找，未知类型回退 `draft`。
- **弹窗与设置表单**：弹窗校验/提交错误必须显示在当前弹窗内并保持打开；设置页字段具备输入/失焦/提交校验，首个错误展开定位；大小字段拆数值+单位；端口/整数/路径/TLS 校验与 revision 冲突见 SET-07、SET-08、SET-10。
- **代码规模**：生产文件（`src/**/*.rs`、`build.rs`、`web/src/**/*.{ts,tsx,css}`、`assets/*.css`）≤1000 行；测试文件（`tests/**`，不含 `fixtures/`）≤1500 行；生产函数 ≤150 行；当前 `tests/code-size-baseline.json` 为空（超限 0），只许收紧。超限先拆分（测试场景拆同目录 `_` helper），不要删断言或放宽基线；`node tests/check-code-standards.mjs --update` 只用于收紧基线，CI/run-all 只检查。
- **对话与测试环境**：测试不写仓库、不把固定 sleep 当同步手段、不假设旧夹具路径；并行测试用临时配置目录/随机端口；TTY 测试用 `expect`（本地 macOS/Linux）；CI 的 Windows job 不跑功能集成、性能与产物冒烟（这些在 Linux job），详见「验收与 CI」。

## 常用命令

```bash
npm --prefix web ci
npm --prefix web run typecheck
cargo fmt --all --check
cargo clippy --all-targets --locked -- -D warnings
cargo test --locked
cargo test --test unit_runtime          # 单个大类
node tests/run-feature.mjs --list
node tests/run-feature.mjs RUN-10       # 单个功能
node tests/run-feature.mjs runtime      # 单个大类
node tests/run-feature.mjs PLG-06 ARC-03 ARC-06 --jobs 1
node tools/arch-index/query.mjs feature BRW-10   # 功能点四件套
node tools/arch-index/query.mjs source src/server/search.rs  # 源码反查关联功能/测试
node tools/arch-index/css-map.mjs usages gs-flat-row  # CSS 类/变量使用点
bash scripts/dev-fast.sh BRW-10         # 本地快速循环：静态门禁 + 受影响单测/集成（不替代全量）
node tests/check-feature-map.mjs        # 校验追踪
node tests/check-feature-map.mjs --write
node tests/check-source-contracts.mjs   # 跨层源码契约（跨平台）
node tests/check-doc-links.mjs
node tests/check-doc-drift.mjs   # 文档引用漂移门禁（需 Repowise；本机 ~/.local/bin）
node tests/check-css-baseline.mjs
node tests/check-js-baseline.mjs
node tests/check-code-standards.mjs
node tests/check-code-standards.mjs --update   # 只收紧基线
node tests/baseline-probe.mjs --profile=111
node tests/perf-source.mjs
node tests/perf-search.mjs              # BRW-10 流式搜索压测（小根/5,200 文件全量流、首条延迟/耗时/中断/内存；独立脚本，不接入全量门禁）
node tests/visual-story.mjs --out docs/testing/evidence/<YYYY-MM-DD>/<主题>  # 仅用户明确要证据时
bash tests/smoke-artifact.sh target/release/mirador
cargo audit
cargo deny check advisories licenses bans sources
MIRADOR_USER_ACCEPTED=1 bash tests/run-all.sh  # 仅用户验收通过后按需/发布前（验收门）
```

`scripts/git-hooks/post-merge` 在合并或 `git pull` 后当 `target/debug` 超过阈值（默认 2048 MB，`MIRADOR_CLEAN_THRESHOLD_MB` 可调）时清理它；同一 `core.hooksPath`（`scripts/git-hooks/`）下的 `post-commit`/`post-merge`/`post-rewrite` 还会自动运行 Repowise 增量更新（见 [`tools/repowise/README.md`](tools/repowise/README.md)）。`bash scripts/install-git-hooks.sh` 设置 hooksPath；`MIRADOR_NO_AUTO_CLEAN=1` 只关闭清理，不关闭 Repowise 更新。重跑 `repowise hook install` 会重写 hooks，需重新检查本机路径与 post-merge 顺序修正。`target/`、`web/dist/`、`web/node_modules/`、`.chrome-for-testing/` 是本地副产物，不交付。
