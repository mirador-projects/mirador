# AGENTS.md —— mirador 改动指南

`mirador` 是单文件、离线、零外部请求的只读目录/工作区浏览服务器。用户文档看 [`README.md`](README.md)，当前代码结构看 [`docs/architecture.md`](docs/architecture.md)，功能台账看 [`docs/features/README.md`](docs/features/README.md)，测试组织看 [`tests/README.md`](tests/README.md)，验收说明与压测看 [`docs/testing/README.md`](docs/testing/README.md)。

文档入口集中在 `docs/README.md`（功能台账、架构、测试与验收）与 [`tools/graph/README.md`](tools/graph/README.md)（代码图谱工具）；`tools/graph/` 是图谱的唯一归档位置。历史 ADR、旧手册、旧研究、旧发布说明、旧报告/证据与旧测试/旧夹具已删除，需要追溯时看 Git 历史。不要恢复旧 `F-xx`、`tests/features/`、`tests/golden/`、旧模块编号或旧文档链接，也不要把旧文档当作行为依据；当前行为契约只在功能规范与 `docs/architecture.md` 中维护。

## 工作流程（必须遵守）

**前置：先只读分析并提交方案，用户确认后才动手。** 用户每提出一个需求或指令（含补充、修改意见，以及只问原因/可行性时）：
1. **开头直接给结论或方案，不做例行需求复述**：先自行做只读分析；只有需求有歧义、边界不清或存在方案取舍时，用提问功能向用户确认缺失点。用户只问原因或可行性时只回答，不自动开发。
2. **方案确认门（任何文件改动前）**：提交方案摘要（做什么/不做什么、改动范围、关键取舍与风险、边界、验证方式；有多个合理方案时给编号选项），用提问功能给出明确选项并等待用户回复。用户确认前不建分支、不改文件、不跑会改状态的命令、不提交。用户明确说“直接做/不用确认”或对同一已确认方案直接续做时，可跳过重复确认；方案范围或边界变化时重新确认。
3. **方案确认后进入开发阶段（全量测试前）**：按已确认方案改文件、局部验证、收尾审计与本地提交；达到可验证状态即可按「5. 提交」本地提交，本地 commit 无需逐次等待用户“验收/可以提交”确认（仍不 push、不开 PR、不打 tag、不发 Release）。
4. **验收阶段 → 测试阶段 → PR 前全量审计 → 提 PR → 发布前全量审计 → 发布阶段**：开发阶段完成后进入验收阶段，等用户验收；验收前必须完成「验收准备」（测试夹具 + 用户验收步骤）。验收通过或用户明确要求后进入测试阶段（代码类改动跑全量测试）；测试通过后、push 与提 PR 前必须完成一轮覆盖本 PR 全部改动的最高级别全量审计（文档类改动在文档检查通过后同样执行）。需要用户决定时必须用**提问功能**（`ask_user_question`，带明确选项）确认并等待回复：方案确认（任何文件改动前）、需求有歧义或边界/范围需要变更、界面文案或页面原型审核、无法实现或需要越界、验收、运行全量测试、push/PR/合并、发布，或用户明确要求确认；只有当前环境不支持提问功能时才退回普通对话文字询问。该要求长期生效。

**强制收尾：clean 状态。** 改动任务在合成一个 commit 后必须 clean；提交前只保留本次要求的改动待提交，不混入无关改动或临时文件。只读任务（含子智能体收尾审计）不得修改、新增、删除、暂存或提交文件，结束时保持开始时的既有工作树状态。过时、被替代或不再成立的说明、路径、数字、报告、证据、生成物与旧副本直接删除，不保留“兼容旧内容/旧链接”的副本（需要追溯时看 Git 历史）；不把临时文件、无用本地产物或无关改动留在工作树；改动任务提交后 `git status` 干净。

**分支先行：** 方案确认后，每次需要动手修改文件前，先从最新 `main` 新建分支（`feat/`、`fix/`、`docs/`、`refactor/`、`style/`、`test/`、`chore/`、`release/`），不在 `main` 直接改文件；只读任务不建分支。

主流程按阶段固定为（顺序不可跳、门不可越）：**需求分析（只读）→ 方案确认（向用户说明方案并等待确认；含界面/文案审核）→ 开发与局部验证（方案确认后）→ 收尾审计与本地提交（方案确认后达到可验证状态即可按「提交」本地提交；收尾审计通过后进入验收准备）→ 验收准备（测试夹具 + 用户验收步骤）→ 验收阶段（等用户验收）→ 测试阶段（全量测试）→ PR 前全量审计（最高级别，覆盖本 PR 全部改动）→ 提 PR/合并（按用户明确要求）→ 发布前全量审计（覆盖本次发布全部改动）→ 发布阶段（按需）**。需求分析只读；方案未经用户确认，不建分支、不改文件、不跑会改状态的命令、不提交，不进入开发与局部验证。方案确认后由执行者按实际状态自主推进；方案/边界变更、待确认问题、界面文案/原型审核或无法实现等需要用户决定时停下等待。用户只问原因或可行性时只回答，不自动开发。

### 1. 需求分析（第一步）

先做只读分析，不改代码、不跑测试、不建分支、不提交。

- 按「架构先行与影响检查」先做架构/复用/影响检查（Repowise、功能映射/CSS 使用表；索引不可用时用 `rg`/阅读代码），扫出关联点：相关功能点/规范、代码落点、测试与夹具、共享模块与跨层契约、相邻功能与文档。
- 在方案中用**人话**说明：这条需求要做什么、为什么、会牵动哪些地方、用户能看到什么变化、有什么风险、哪些明确不做（不堆代码术语）；不单列一段重复用户原话。
- 扫出需求里没说清的地方（边界、默认值、异常/失败行为、兼容性、性能预期、界面与文案），把不确定项变成具体编号问题向用户提问；未得到答复前不进入方案与开发。
- 边界在设计阶段定清（见「边界与性能」）；开发中按已确认边界实现，不临时新增限制/特判或放宽边界。
- 完成标准：需求分析覆盖「关联点 / 人话解释 / 待确认问题 / 边界清单」四部分；有待确认问题或需用户决定的事项时发完等待用户回复；否则进入方案确认并等待用户确认。方案未经用户确认，不进入开发与局部验证。

### 2. 方案确认（任何文件改动前，含界面/文案审核）

先给方案再动手：说明整体方案、改动范围、关键取舍与风险、边界清单、验证方式与架构 brief（关联模块、复用取舍、是否抽公共/跨模块、影响与需同步文档、明确不做）；有多个合理方案或需要用户拍板时给编号选项，用提问功能等待用户明确确认。只改用户点名的范围，发现相邻问题先报告、不顺手扩展。

- **确认门**：用户确认前不落代码、不建分支、不跑会改状态的命令、不提交；用户明确说“直接做/不用确认”或对同一已确认方案直接续做时，可跳过重复确认；方案范围或边界变化时重新确认。
- **界面文案**：凡是界面文案（新增/改写/删除/统一措辞，含页面、弹窗、按钮、提示、CLI/TTY 文案）都先提交逐项清单（位置、原文、新文或删除项）给用户审核，通过前不落代码；文案用产品语言、短句、主动语态，同一事实只说一次。
- **页面原型**：凡是新增页面或改动页面组件（布局、区块、控件、交互、样式等前端内容），动手前先生成原型图（含关键状态）交用户审核；不得用实现后的截图代替原型审核。两项同时触发时一起提交原型与文案清单。
- **完成标准**：用户明确确认方案（或明确授权直接实施），且方案在对话中可追溯；未确认不进入开发与局部验证。

### 3. 开发与局部验证

- 方案确认后，动手前按「分支先行」建好分支；按已确认的边界实现；先按「架构先行与影响检查」做影响检查（用 Repowise/功能映射/阅读代码看全局、找复用与影响面），再读 [`docs/features/README.md`](docs/features/README.md) 找到相关 `<ID>` 的规范、夹具、单元与集成；影响检查发现方案或边界变化时，回到「方案确认」重新确认；行为变化必须同步更新这四份产物（新增功能点先更新 `tests/feature-taxonomy.json`，再补规范、夹具、单元测试、集成场景，运行 `node tests/check-feature-map.mjs --write` 重建功能目录）。
- 只跑受影响的 `cargo test --test unit_<category> --locked --features test-support` 和 `node tests/run-feature.mjs <ID...>`（快速循环用 `bash scripts/dev-fast.sh <ID...>`；复现行为或偶发问题用 `--jobs 1`）；改生产代码后先 `cargo build --release --locked`（集成场景使用 `target/release/mirador`）；没有对应测试时先构建并启动服务给用户看效果。
- 功能可能影响性能时，跑通后按「边界与性能」做真实压测并按数据优化。
- 需要把任务分给智能体时，按「智能体分工」写明要求。
- 本阶段不跑 `bash tests/run-all.sh`、不做截图/证据/报告、不改 `CHANGELOG.md`；本地提交按「5. 提交」执行（方案确认后达到可验证状态即可提交）。

### 4. 收尾审计（改动仓库或产出交付物的任务）

开发与局部验证完成后、进入验收阶段前，必须做收尾审计；由执行者**按实际状态自行分配处理**：改动复杂、涉及多模块/多文件或需要独立视角时优先派子智能体审计，简单改动可自行逐项核对（不得省略审计）。派子智能体审计时按「智能体分工」写明要求。

- **逐项核对**：对照用户需求、已确认方案、本文件「代码与文档规范（审计基准）」与任务说明，逐项检查实际改动、影响面与验证结果，排查遗漏、未执行的尾巴、待办项、与方案不符或未验证项；核对边界、错误/失败路径、共享契约、测试夹具与规范是否同步。
- **文档检查**：按「文档规范」核对本次涉及的规范、夹具/测试说明、README、`AGENTS.md`、`docs/`、`CHANGELOG.md`（按需）等是否准确、当前、一致、完整，是否整篇通读、去重并删除过时或错误信息。
- **夹具核对**：确认本次新增/修改行为点的功能夹具已随需求更新、可作为后续验收的数据来源；用户验收步骤与验收说明在「验收准备」阶段生成并核对。
- **处理**：审计发现的问题回到「开发与局部验证」修复后复审，直到清零；确实无法实现、任务说明有矛盾或需要越界时，如实向用户报告并等待决定，不得静默放过或留尾巴。审计结论写入提交信息与验收说明。
- 纯问答、纯讨论等不改动仓库、不产出交付物的任务不做收尾审计。

### 5. 提交（方案确认后可本地提交）

方案确认后，开发阶段（全量测试前）由执行者按实际状态决定提交时机与次数：改动完成或达到一个可验证状态、局部验证通过后，即可把相关改动合成 commit 提交（一个需求可多次 commit），无需逐次向用户征求“验收/可以提交”意见。提交信息用中文 + 前缀 `feat:`/`fix:`/`docs:`/`refactor:`/`style:`/`test:`/`chore:`；正文写清改动、边界、定向验证结果与收尾审计结论（性能敏感附压测数据；必要时写预检结论）。工作树有无关改动时只暂存本次范围。**只 commit，不 push、不开 PR、不打 tag、不发 Release**；这些动作只在用户明确要求时执行（见「验收、测试、PR 与发布阶段」）。

运行全量测试、生成截图/证据/报告、更新 `CHANGELOG.md` 与全量计数，以及 push/PR/合并/发布，仍按「验收、测试、PR 与发布阶段」在用户明确要求或确认后进行；开发阶段的提交不需要这些前置。

### 6. 验收准备（进入验收阶段前）

开发阶段收尾审计通过后、交给用户验收前，必须完成**测试夹具**与**用户验收步骤**，并随验收说明交付；缺项不得进入验收阶段。

- **测试夹具**：本次新增或修改的每个行为点沿用功能夹具（`tests/fixtures/<category>/<subcategory>/<ID>/{README.md,root/}`，约定见 [`tests/README.md`](tests/README.md)），不另建第二套数据。验收前确认夹具已随需求更新、可直接作为 `--root` 启动，或 README 给出了大文件/归档/证书/多实例等动态数据在临时目录的生成、启动与清理命令；README 写明覆盖分支、真实数据与阈值/配置、运行命令和规范链接。验收步骤引用的每个数据与操作都能从夹具或 README 复现。纯流程/文档改动不涉及行为夹具时，在验收说明中写明“不涉及行为夹具”与理由。
- **用户验收步骤**：写成用户可独立执行的步骤清单，每步包含「前置/启动命令 → 夹具或路径 → 操作/输入 → 预期可观察结果 → 对应需求或边界」，覆盖正常路径、关键边界与失败路径、回归点；涉及界面时写清页面、控件与关键状态，涉及性能/数据时写清数据生成方式与预期指标；纯文档/流程改动同样给出可独立执行的核对步骤（查看改动、运行对应检查）。步骤必须可复制执行、结果可判定，不依赖执行者记忆；随验收说明交付，不额外落仓库报告。
- **验收说明**：同时给出改动摘要、收尾审计结论、行为边界/非目标、未覆盖项与验收步骤；尚未运行的全量测试不得写成已通过（全量测试在验收后的测试阶段执行）。

### 验收、测试、PR 与发布阶段

- **验收阶段（硬停）**：开发阶段完成后立即停下，交用户验收：说明改了什么、收尾审计结论、验收准备（测试夹具清单 + 用户验收步骤）、行为边界/非目标与未覆盖项（性能敏感改动附实测数据）。验收准备不齐不得进入验收。**在用户明确说“验收通过 / 可以提交 / 继续”（或直接给出下一项要求且未对本次提出修改，或明确要求全量测试/发布）之前：不运行 `bash tests/run-all.sh`（脚本会拒绝）、不生成截图/证据或报告、不写 `CHANGELOG.md`、不 push、不开 PR、不合并、不发布；也不得用 goal 自动续跑越过验收阶段（见「Goal 模式与人工审核门禁」）。** 用户提出修改就回到开发阶段：属于已确认方案内的问题修正，按用户指出项修复并重新收尾审计、可继续本地提交；涉及方案范围或边界变化时，先按「方案确认」重新确认后再动手；验收通过后进入测试阶段。
- **测试阶段（按需全量）**：`bash tests/run-all.sh` 只在用户验收通过且明确要求全量验收、或准备合并/发布代码类改动时运行（准备合并/发布时须用户明确要求或确认），运行方式 `MIRADOR_USER_ACCEPTED=1 bash tests/run-all.sh`；不在每次改完代码后自动跑。全量失败先区分本次改动与既有偶发：本次导致的直接修；既有偶发记录复现、单独复跑、修根因、再复跑，不得只靠重试或放宽断言过关。通过后进入「PR 前全量审计」。文档类修改不跑全量测试，按「文档类修改」只跑文档检查，随后同样进入「PR 前全量审计」。
  - **默认不留截图/证据、不写报告**：不再要求每轮用 `visual-story` 截图或生成 GIF，也不把报告/证据写入仓库；历史报告/证据已删除，追溯看 Git 历史。只有用户明确要证据或报告时才按用户指定位置生成（如 `node tests/visual-story.mjs --out <目录>` 或真实浏览器截图），是否入库由用户决定。
  - `CHANGELOG.md` 与全量计数（功能点/断言/Rust 测试/分支行/文档链接）在发布批量或用户要求时更新；历史批次保留当时数值。验收说明或提交信息写清实际跑过的门禁与结果即可。
- **PR 前全量审计（硬性，最高级别）**：测试阶段通过后（文档类改动在文档检查通过后）、push 与创建 PR 前，必须完成一轮覆盖**本 PR 全部改动**的全量审计；未完成或未清零不得 push/开 PR。范围是相对 base 的完整 diff（代码、测试、夹具、文档、配置、脚本与提交）及受影响的调用方、共享契约、相邻功能、测试与文档；逐文件/逐 hunk 核对，不以局部测试或门禁绿灯替代审计。由未参与实现的独立子智能体以只读方式执行，按「代码与文档规范（审计基准）」最高级别逐项给出 PASS/FAIL 与证据：
  - **需求与边界**：每条需求、边界、非目标都有改动与验证对应；无遗漏、无范围外改动、无临时特判或边界放宽。
  - **代码与架构**：架构分层/依赖、复用与单一来源、设计模式取舍、可维护性、错误/失败路径、死代码清理、代码规模及 Rust/TS/CSS/JS 约束全部通过；受影响的调用方与共享契约已同步。
  - **测试与验证**：测试阶段全量测试（文档类改动不涉及）与对应文档检查已通过，失败与复跑记录如实；本次改动的分支、边界与失败路径有真实断言/夹具覆盖（无行为变化时核对不涉及理由），行为变化时四份产物同步；未删除或弱化断言、未跳过门禁。
  - **文档与索引**：本次涉及的规范、README、`AGENTS.md`、`docs/`、`CHANGELOG.md`（按需）准确、当前、一致、完整，无失效链接、错误计数/版本/命令、过时或矛盾说明；摘要/索引/引用与图谱索引按「图谱索引更新」同步。
  - **交付卫生**：提交信息、PR 描述与实际 diff 一致；无无关改动、临时文件或生成物；工作树 clean；验收夹具与用户验收步骤已交付或已注明不涉及。

  任一 FAIL 即阻断：回开发阶段修复并补测试/文档，重新通过对应的测试或文档检查与新一轮 PR 前全量审计后方可 push/开 PR；无法实现、任务说明矛盾或越界时报告用户并等待决定。审计结论写入 PR 描述（模板「PR 前全量审计」），写明范围、独立审计者、轮次、问题与清零结果、测试/文档检查结果；审计者只读，不修改工作树。
- **发布前全量审计（硬性）**：在发布阶段开始前（发 release PR / 打 tag / 发布前），必须做一轮覆盖**本次发布全部改动**的全量审计：范围是上次发布 tag 之后（或本次待发布）的全部提交与需求，逐项核对需求与边界完成情况、收尾审计与失败/复跑记录、规范/文档/`CHANGELOG.md` 同步、全量测试与门禁结果、图谱索引（Repowise/arch-index）是否已更新到最新、工作树是否 clean；由独立子智能体执行（发布批次大时优先）或自行逐项核对，不得省略；审计结论写入发布 PR/发布说明。发布 PR 可在 push/开 PR 前把「PR 前全量审计」范围扩到本次待发布全部改动，一轮同时满足两门；否则两门分别执行。发现问题回到开发阶段修复，重新跑全量测试与全量审计，清零后才能进入发布阶段。
- **发布阶段（按需批量）**：累计一组 feature/fix 后，用户明确要求发布时发 release PR，更新版本号、`CHANGELOG.md`（发布前须完成「发布前全量审计」）；合并后打 annotated tag（必须与 `Cargo.toml` 版本一致）；Release workflow 构建 4 个目标（`aarch64-apple-darwin`、`x86_64-unknown-linux-musl`、`aarch64-unknown-linux-musl`、`x86_64-pc-windows-msvc`）、生成 `SHA256SUMS` 并用 GitHub 生成式 release notes 发布。
- **GitHub 流程：一次推齐（方案确认后，仅在用户明确要求时）**：需求先建 Issue；分支按「分支先行」命名并从最新 `main` 创建；测试阶段与 PR 前全量审计通过后，才 push 并创建 PR；PR 描述写 `Closes #N`、受影响功能点与测试映射、验收准备与 PR 前全量审计结论；CI 全绿、required checks 通过，并按「图谱索引更新」更新涉及索引后，按 squash 合并。
  - 一轮交付的代码/测试修复、规范/夹具、`CHANGELOG.md`、`AGENTS.md`（如需）与所有计数必须在本地一次准备完成：代码类改动先跑 `MIRADOR_USER_ACCEPTED=1 bash tests/run-all.sh` 与 `node tests/check-doc-links.mjs`，文档类修改按「文档类修改」只跑文档检查（按改动类型补齐对应门禁）；随后在待推送的最终提交（将作为 PR head）上完成 PR 前全量审计，审计修复、测试复跑与文档/计数更新全部在 push 前收口；通过后只做一次 push，让 PR 最终 head 只触发一轮 CI。
  - CI 失败时：修复、失败/根因/复跑记录与计数更新放进**同一个 commit** 再 push；若修复改变 PR 的代码/测试/文档内容，重新跑受影响的全量测试/文档检查并重做 PR 前全量审计；不要先推修复、等 CI 绿后再追加文档/计数 commit——PR head 一变，CI 就会按整个 PR diff 重跑全量。
  - 若旧 head 的 CI 仍在运行：尽快把包含最终修复与文档的 commit 推上去，利用 `.github/workflows/ci.yml` 已有的 `concurrency: cancel-in-progress: true` 取消旧 run，只保留最终 head 一轮；不要等旧 run 跑完再推。
  - 合并时机：最终 head 全绿后立即 squash 合并；本仓库未开启 auto-merge（`enablePullRequestAutoMerge`），需要自行等绿，但不要在 PR 上追加无关的纯文档 commit。若代码已合并后确实只需补文档，另开 docs-only PR（`changes` job 只对相对 base 的完整 diff 判断，同一 PR 追加文档仍会跑全量；docs-only PR 则跑文档链接、功能追踪、文档一致性与文档引用漂移）；合并前按「图谱索引更新」确认并更新涉及的图谱索引。
  - 不要用跳过/禁用必需检查（如 `[skip ci]`）、绕过门禁或单纯重试来“省时间”；失败根因必须修复并留记录。

### 边界与性能

- **边界前置**：范围、限制、默认值、超限/失败行为、明确不做的事在需求分析/方案阶段定清并由用户确认；开发按已确认边界实现，不在编码中临时新增限制（长度/大小/条数/超时等）、特判或兜底，也不放宽既有边界；发现边界缺口或与方案不符，先停下说明并请用户确认，不靠特判掩盖。
- **真实压测**：功能可能影响性能（搜索/扫描、目录列表、大文件/大目录、压缩包、导出、长列表滚动等）时，功能跑通后先做真实数据压测（真实 release 二进制 + 真实临时根，如 `node tests/perf-search.mjs`；记录首条延迟、总耗时、命中/扫描量、内存等真实数据），用数据找瓶颈，再一步一步优化并复测对比；优化前后数据写进验收说明或提交信息。压测按需运行，不接入每轮全量验收。

### 文档类修改

文档类修改的边界是**所有文档与夹具数据**：仓库内任意 `*.md`、`docs/` 下的文件，以及 `tests/fixtures/**` 夹具数据；代码、测试脚本/单测（`tests/` 下除上述外）、`scripts/`、workflow 与配置不属于文档类。

- **按「文档规范」修改**：动手前通读目标文档及受影响的摘要/引用文档；按当前规则重新组织、合并、删除过时/重复/矛盾内容，不把新规定追加到末尾；同步摘要、索引与引用。
- **无需全量测试**：文档类修改不跑 `bash tests/run-all.sh`；只跑相关文档检查：`node tests/check-doc-links.mjs`、`node tests/check-doc-consistency.mjs`、`node tests/check-feature-map.mjs`、`node tests/check-doc-drift.mjs`。
- **CI docs-only**：CI 的 `changes` job 用 `scripts/ci-docs-only.sh` 分类；全部改动属于上述文档类路径时只跑文档 job（文档链接、功能追踪、文档一致性、文档引用漂移），否则跑完整 CI。涉及图谱映射输入时按「图谱索引更新」刷新。

### 图谱索引更新（每次完成需求后）

每次完成需求后，在 PR 合并到主分支之前判断并更新图谱流程涉及的全部索引（无 PR 的本地任务在提交前后完成；提交后由 hook 自动同步的需核对 `repowise status` 已到最新提交且 `Stale pages 0`）；有全量测试的在全量测试通过后执行，文档类修改在文档检查通过后、提交/合并前执行；若在全量测试前已提交、全量测试后再确认/刷新涉及的索引。只更新实际涉及的索引，都不涉及则跳过并说明。

- **Repowise（`.repowise/`）**：索引代码（进入代码图/符号索引，部分生成 file page）与文档（`AGENTS.md`、`docs/`、`tools/graph/` 等 Markdown 生成可检索的文档 section，不是 file page；`tests/fixtures/` 被排除；目录名为 `build`/`coverage`/`dist`/`target` 且无手写源码的目录会被当作输出目录跳过，当前 `docs/features/delivery/build/` 下的 DLV-01/02/03 规范即未入索引，详见 [`tools/graph/repowise/README.md`](tools/graph/repowise/README.md)）。代码、测试、脚本、配置或文档改动后运行 `repowise update`（未提交改动加 `--working-tree`；`scripts/git-hooks/` 的 commit/merge/rebase hook 也会自动更新）；`repowise status` 显示有 stale pages 时运行 `repowise update --full`，并用 `repowise status` 确认。`Stale pages 0` 以 HEAD 为基准，不代表未提交文档改动已同步；未提交时用增量 `repowise update --working-tree` 并核对文档 section 新文案已入索引（见 [`tools/graph/repowise/README.md`](tools/graph/repowise/README.md)）。
- **arch-index（`.arch-index/`）**：索引功能映射与 CSS/HTML 使用表。改动 `tests/feature-taxonomy.json`、`docs/features/**` 规范（frontmatter/正文路径提及）、夹具 `README`/`root` 布局、单元/集成模块导出时运行 `node tools/graph/arch-index/build.mjs`（必要时 `node tools/graph/arch-index/selftest.mjs`）；普通文档或代码改动不涉及。
- 生成物 `.repowise/`、`.arch-index/` 不入库。

### 智能体分工

- 分配任务给任何智能体（子智能体、团队成员）时，任务说明必须明确写明：**严格按任务说明执行，不得留下未执行的尾巴、待办项或半成品；任务说明有问题、矛盾或无法实现时，及时向分配者/用户报告并等待指示，不得擅自留下未完成项。**
- 收尾审计按实际状态自行分配（子智能体或自行核对均可，见「收尾审计」）；派子智能体时审计任务同样按「智能体分工」第一条写明要求；审计者发现自身无法完成或任务说明有问题时，同样及时报告。
- PR 前全量审计必须由未参与实现的独立子智能体以只读方式执行；任务说明写清 base/head、需求与边界、审计基准、验证记录、交付物与输出格式（逐项 PASS/FAIL + 证据 + 结论）。当前环境无法派独立子智能体时不得降级为自审，向用户报告并等待指示。

### Goal 模式与人工审核门禁（DSH 运行约定）

人工审核门禁（方案确认、需求待确认项、界面与文案审核、验收阶段、全量测试/合并/发布确认，以及任何需要用户确认才能继续的节点）与 goal 自动续跑互斥。

- 只要任务可能触发人工审核/确认，**默认不创建 goal**，除非用户明确要求（强制开启）；开启前先识别是否存在这类门禁并说明风险。
- goal 处于 active 时，**不要提出或停在需要人工审核/确认才能继续的问题上**（包括 `ask_user_question`、把方案确认/审核清单/验收/测试/合并确认留给自动续跑）；不要让 goal 在等待用户期间保持 active；不得用 goal 自动越过方案确认/验收/全量/合并/发布确认去建分支、改文件、跑全量、push 或合并。
- 若用户强制在带审核门禁的任务上开启 goal，或执行中不可避免遇到人工审核节点：先暂停 goal（`paused`/disarmed，或按用户要求退出 goal），再提交方案确认/审核/验收/全量或合并确认并等待用户明确回复；得到回复前不得继续自动执行或恢复 goal。

### 架构先行与影响检查

开发代码时以**架构视角**思考与取舍：先判断模块归属、分层与依赖方向、复用与单一来源、接口/边界与契约，再动手；遵守「代码规范」「跨切面硬约束」，满足 `tests/check-architecture.mjs` 强制的架构规范。需求分析与方案确认阶段，按「代码图谱工具」章节用 Repowise 与功能映射（可选开发工具；索引不可用时用 `rg`、功能映射与阅读代码替代）查关联模块、复用与影响面，并在方案中写清架构 brief（关联模块、复用取舍、是否抽公共/跨模块、影响与需同步文档、明确不做）；方案确认前只做只读检查，不改文件。架构是否合格由 `tests/check-architecture.mjs`、严格静态门禁与测试判定，不以图谱工具结论作为架构证明。

提交信息与文档用中文，提交前缀 `feat:`/`fix:`/`docs:`/`refactor:`/`style:`/`test:`/`chore:`。

## 代码与文档规范（审计基准）

本规范是收尾审计与 PR 前全量审计的共同判据。仓库确定性门禁（架构、源码契约、CSS/JS 基线、代码规模、功能追踪、文档一致性/链接/漂移等）与测试是必须通过的下限；门禁通过不等于审计通过。PR 前全量审计按最高级别执行：独立子智能体、覆盖全部改动与影响面、逐项留证据、问题清零；收尾审计按实际状态自行核对或派子智能体，可用本规范逐项核对，但不能替代 PR 前全量审计。

### 代码规范

- **高内聚低耦合**：每个模块/文件承担一个内聚职责，改动尽量收敛在相关模块内；跨模块只通过明确的接口、类型或契约协作，不依赖对方内部实现。遵守 [`docs/architecture.md`](docs/architecture.md) 的分层、依赖方向与共享单一来源表；不引入兄弟环、反向边、生产 glob 导入或内部转口 facade；`tests/check-architecture.mjs` 零违规，不添加基线、例外或警告放行。一个事实只在其单一来源修改，不复制第二份实现或清单。
- **设计模式与复用**：优先复用仓库已有原语、共享实现与协作模式（组合根、窄接口、单一来源、依赖注入/委托）；确有稳定变化轴或重复消除点时才抽象，并在方案/提交中说明收益。避免为假设的未来泛化、为模式而模式、过度分层/间接层与不必要的全局可变状态；新增抽象必须降低理解与修改成本，不能只增加跳转。
- **可维护性**：命名表达意图，函数短小、单一职责，控制流直白；与周围代码的术语、结构和风格一致。不再需要的代码、导出、样式、token、测试数据与配置开关直接删除（追溯看 Git 历史），不留死代码、注释掉的实现或临时绕过。错误显式处理并保留上下文，不静默吞错；成功、失败、超限、权限与取消路径按同等标准检查。遵守 `tests/check-code-standards.mjs` 的文件/函数规模上限。
- **成熟代码规范**：Rust 遵循 Rust Style Guide 与 `rustfmt`、Clippy `-D warnings`，并借鉴 Rust API Guidelines 的可预测性、灵活性、类型安全与可靠性检查清单；TypeScript 遵守现有类型检查（`tsc --noEmit`），并借鉴 Google TypeScript Style Guide 的类型安全、一致性与清晰命名原则；HTML/CSS 遵守既有 DOM 契约、CSS 级联/声明所有权、JS 基线与 Chromium 111 约束。仓库既有配置与门禁是执行口径，不因引入外部风格批量改写无关代码。
- **边界与测试**：边界、默认值、限制、失败行为与非目标在需求/方案阶段定清并落入规范与实现，不在编码中临时加特判、放宽或绕过边界（见「边界与性能」）。行为变化同步规范、夹具、单元、集成四份产物；变更分支与失败/边界路径必须有真实数据、真实边界的断言，不删断言、不弱化断言、不用 mock 业务替代真实集成；测试与夹具规则见 [`tests/README.md`](tests/README.md)。
- **硬约束**：本文件「跨切面硬约束」列出的安全、URL、HTML、目录与搜索、源码、压缩包、编码、Markdown、Chromium 111、资源图标、弹窗、CSS 级联与代码规模约束全部是审计必查项，不因“既有实现”或历史门禁通过而跳过。

### 文档规范

- **单一来源**：行为契约只在功能规范（`docs/features/**`）与 [`docs/architecture.md`](docs/architecture.md) 维护；流程与审计规则在 `AGENTS.md`；测试与夹具约定在 [`tests/README.md`](tests/README.md)；测试与验收说明在 [`docs/testing/README.md`](docs/testing/README.md)；入口、摘要与索引只链接和概括，不复述细节。同一个事实只写一次。
- **只写当前有效状态**：过时、被替代、不再成立或互相矛盾的说明、路径、数字、命令、报告、证据、生成物与旧副本直接删除，不保留“兼容旧内容/旧链接”的副本；需要追溯时看 Git 历史。旧文档不能作为当前行为依据。
- **准确且完整**：以当前代码、测试与实测为准；改行为同步规范、夹具、单元、集成四份产物以及受影响的架构、摘要、索引与引用；计数、版本、命令、路径、边界、非目标与门禁结果必须可验证，不写未经验证的结论或猜测。发现无效链接、错误示例或已不存在的能力描述直接删除或改正。
- **一致且可维护**：动手前先通读目标文档及受影响的摘要/引用，按当前结构合并同类项、删除重复与过时内容、重新组织，不把新规定追加在末尾。术语、标题层级、链接、命令、表格与现有文档一致；摘要、索引、引用随正文同步；能链接就不复制。
- **写作要求**：中文技术文档；短句、主动语态、先结论后细节；一段只讲一个事实；命令、路径、符号、字段用行内代码。内部文档写清可执行规则与判据，用户文档用产品语言。可参考 Google 开发者文档风格指南的清晰、一致、可访问原则与 Diátaxis 按内容类型组织文档的方法；仓库现有文档分类与门禁优先。
- **门禁**：文档类修改按「文档类修改」运行 `check-doc-links`、`check-doc-consistency`、`check-feature-map`、`check-doc-drift`；失效链接、错误计数/版本/命令、矛盾说明与文档引用漂移不得进入提交与 PR。docs-only PR 同样要通过 PR 前全量审计中的文档核对。

**外部规范依据（原则参考；与仓库门禁、架构文档或本文件冲突时以仓库为准）**：[Google 工程实践：代码评审标准](https://google.github.io/eng-practices/review/reviewer/standard.html)、[What to look for in a code review](https://google.github.io/eng-practices/review/reviewer/looking-for.html)、[Azure 架构中心：为演进设计](https://learn.microsoft.com/en-us/azure/architecture/guide/design-principles/design-for-evolution)、[Rust API Guidelines](https://rust-lang.github.io/api-guidelines/)、[Rust Style Guide](https://doc.rust-lang.org/stable/style-guide/)、[Google TypeScript Style Guide](https://google.github.io/styleguide/tsguide.html)、[Google 开发者文档风格指南](https://developers.google.com/style)、[Diátaxis](https://diataxis.fr/)。

## 代码图谱工具（Repowise + 轻量映射）

图谱工具是**开发辅助工具**，用于代码定位、影响面、风险、死代码、文档引用漂移与功能/CSS 映射；**它不是架构门禁或验收依据**——架构是否合格由 [`tests/check-architecture.mjs`](tests/check-architecture.mjs)、严格静态门禁（CSS、源码契约、代码规模、文档一致性）与行为测试判定，不引用 Repowise 的健康分/概览或映射结果作为架构证明。写前查图的强制门禁已取消，按需使用。完整用法、初始化/重建、两条查法、配置模板与排障统一归档在 [`tools/graph/README.md`](tools/graph/README.md)（子文档：[`repowise/README.md`](tools/graph/repowise/README.md)、[`arch-index/README.md`](tools/graph/arch-index/README.md)）。

- **改前（建议）**：`get_overview` → `search_codebase`/`get_context`/`get_risk`（或 CLI 等价 `repowise context` / `repowise risk --target`）看全局、复用与影响面；涉及界面查 `node tools/graph/arch-index/css-map.mjs` + `rg`；用 `node tools/graph/arch-index/query.mjs source <path>` 反查关联四件套（97 个集成场景，22 个场景模块）；读规范/夹具/测试。工具/索引不可用时直接用 `rg`、功能映射与阅读代码，不阻塞开发。
- **改后（建议）**：正常由 `scripts/git-hooks/` 在 commit/merge/rebase 后自动 `repowise update`（更新范围、时机与 stale 处理见「图谱索引更新」）→ `get_change_risk`/`get_risk(changed_files)`、`get_context(..., include=["doc_drift"])` → 确定性门禁 `node tests/check-doc-drift.mjs` 与 `node tests/check-doc-consistency.mjs` 必须通过 → `query.mjs source <path>` 找四件套/测试 → 更新规范/文档或说明不涉及 → 跑受影响测试。
- **两条查法**：健康分固定 `scope: "production"`（CLI `repowise health --scope production`）并跳过十几行薄门面文件（`web/src/islands/export.ts`、`src/http/settings_ui/mod.rs`、`src/http/settings_ui/global/mod.rs`、`src/http/media_files.rs`、`tests/support/harness.mjs`）；`query.mjs source` 查不到时先 `get_context` 看 callers 找入口文件/入口集成，再反查四件套。详见 [`tools/graph/README.md`](tools/graph/README.md)。
- **边界**：`.repowise/`、`.arch-index/` 生成物不入库；Repowise 不解析 CSS，字面检索用 `rg`；`arch-index` 不替代四件套、测试与 `tests/run-all.sh`；CocoIndex/SCIP/preflight/CBM/Graphify 已退役，不恢复；`tests/check-feature-map.mjs` 是四件套映射的权威。

## 功能树与测试产物（唯一口径）

功能树是 [`tests/feature-taxonomy.json`](tests/feature-taxonomy.json)（当前 13 个大类、22 个小类、97 个功能点；分支矩阵行数与场景数以 `node tests/check-feature-map.mjs` 输出为准，当前 97 个集成场景）。每个功能点固定四份产物：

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
- **test-support opt-in**：Rust 单测/契约测试、clippy 与 msrv check 统一带 `--features test-support`（测试通过 `mirador::test_support` 访问内部 API）；生产 `cargo build --release --locked`、`cargo audit` 不带该 feature；CI 的 Linux/Windows `test` 与 `msrv` job 同步。
- **等待与偶发**：时序等待以可观测状态轮询为主，不把单次固定 sleep 当同步手段；滚动/动画/副作用要等 DOM 与布局稳定。浏览器下载断言按预期文件名等待，不取临时下载目录里的第一份文件（Chrome 后台组件下载如 `downloads.html` 可能落入同一目录），统一用 `browserDownload({ expected })`。测试内加速真实定时器时，记录真实请求值并用单元/跨层契约测试固定真实常量（如 `FORMAT_OVERLAY_DELAY = 180`、`COPY_FEEDBACK_MS = 3000`，见 `tests/check-source-contracts.mjs`）。偶发失败要修根因，并在验收说明/提交信息中保留失败与复跑记录（用户要求时写入报告/证据）。
- **临时目录与下载**：测试不写仓库；使用 `ctx.fixtureRoot` 临时副本、临时配置目录与随机端口。浏览器下载由 harness 定向到系统临时目录并清理，不写入用户 `~/Downloads`；调试可设 `MIRADOR_KEEP_DOWNLOADS=1` 保留并打印路径。

## 验收与 CI（当前）

- **本地全量（按需）**：仅在用户验收通过且明确要求全量验收、或准备合并/发布代码类改动时运行 [`tests/run-all.sh`](tests/run-all.sh)：`MIRADOR_USER_ACCEPTED=1 bash tests/run-all.sh`（脚本门禁：未带该环境变量会直接退出并提示）。依次执行 web typecheck → rust fmt → clippy（`--features test-support`）→ `cargo test --locked --features test-support` → 功能追踪 → 文档一致性 → 源码契约 → 架构规则 → harness 自检 → arch-index 自检 → 文档链接 → 文档引用漂移（Repowise `doc-drift --check`）→ CSS/JS 基线 → 代码规模 → `cargo audit` + `cargo deny` → release 构建 → 功能集成 → `baseline-probe --profile=111` → 源码性能 → 产物冒烟；全绿输出 `ALL LOCAL CHECKS PASSED`（本地数分钟，主要耗时在功能集成；可用 `MIRADOR_FEATURE_JOBS` 调整并行度）。文档类修改不跑全量，按「文档类修改」只跑文档检查。
- **CI**（[`.github/workflows/ci.yml`](.github/workflows/ci.yml)）：`pull_request` 与 `workflow_dispatch` 触发，`main` 合并后不重复跑。仅改动文档类路径（任意 `*.md`、`docs/`、`tests/fixtures/**` 夹具数据，见「文档类修改」）的 PR 走 docs-only 路径（文档链接、功能追踪、文档一致性、文档引用漂移）；代码、`tests/` 测试脚本/单测、`scripts/`、workflow 与配置改动按代码 PR 跑完整 CI。
  - `test`（Ubuntu 24.04 + Windows）：typecheck、文档链接、文档一致性、源码契约、架构规则、arch-index 自检、CSS/JS 基线、代码规模、功能追踪、clippy（`--features test-support`）、`cargo test --locked --features test-support`、release 构建（不带该 feature）；Linux 另跑 fmt、文档引用漂移（安装固定版本 Repowise）、产物冒烟、功能集成与源码性能；Windows 不跑功能集成与文档引用漂移。
  - `msrv`：Rust 1.93 构建 web 并 `cargo +1.93.0 check --locked --all-targets --features test-support`；`baseline`：固定 Chromium 111 门禁 + 109/105 兼容诊断；`audit`：`cargo audit` + `cargo deny`；`docs`：文档链接、功能追踪、文档一致性与文档引用漂移（安装固定版本 Repowise）。
  - PR 不跑 macOS；macOS 由本地验收与 Release 构建覆盖。
- **工具链**：`rust-toolchain.toml` 固定 Rust 1.101.0，`.node-version` 固定 Node 22.23.5，`Cargo.toml` 的 `rust-version = "1.93"` 是 MSRV；CSS/JS 构建 target 固定 `chrome111`；文档引用漂移门禁需要 Repowise 0.66.0（`$HOME/.local/bin/repowise`，安装见 [`tools/graph/repowise/README.md`](tools/graph/repowise/README.md)），CI 的 Linux `test` 与 `docs` job 会安装；本机功能集成前置工具：`expect`（RUN-10 TTY）、`7z`/p7zip-full（ARC-03 真实归档生成）、CJK 字体（中文长名布局断言；Linux 需中文字体，CI 安装 `fonts-noto-cjk`）、Chrome/Chromium（`CHROME` 可指定路径），缺失时用例显式失败。
- **当前验收状态**：全量验收只在用户验收通过且明确要求或准备合并/发布时按需运行，最近一次本机结果见 `.logs/run-all.log`（不入库）与 CI；不在 AGENTS 维护固定耗时/历史数字。当前门禁计数与文档事实以 `node tests/check-feature-map.mjs`、`node tests/check-doc-links.mjs`、`node tests/check-doc-consistency.mjs`、`node tests/check-source-contracts.mjs`、`node tests/check-architecture.mjs`、`node tests/check-code-standards.mjs` 的实际输出为准。历史报告/证据已删除，追溯看 Git 历史。
- **审计与 CI**：PR 前全量审计与发布前全量审计是流程硬门，不能由 CI 绿灯、局部测试或门禁脚本替代；全量测试通过后仍需在 push/提 PR 前完成独立的 PR 前全量审计，并把结论写入 PR 描述；发布前全量审计结论写入发布 PR/发布说明。审计者只读，修复由执行者完成。

## 代码地图（按功能大类）

| 功能大类 | 规范目录 | 主要入口 |
|---|---|---|
| 运行单元与启动 `runtime` | `docs/features/runtime/` | `src/main.rs`、`src/composition/{entry,boot}.rs`、`src/runtime/{cli,instance,instances_cli,settings_link,settings_process,signal,state}.rs`、`src/core/{config_dir,net_addr,roots}.rs` |
| 设置页与配置 `settings` | `docs/features/settings/` | `src/domain/settings/{mod,fields,merge,input,store}.rs`、`src/http/settings_ui/`、`src/http/settings_runtime.rs`、`src/runtime/state.rs`、`web/src/islands/settings*.ts` |
| 插件与格式化 `plugins` | `docs/features/plugins/` | `src/domain/plugin/`、`src/domain/plugins/`、`src/composition/plugins.rs`、`src/http/format_route.rs`、`web/src/format/`、`web/src/format.ts` |
| 安全、HTTP 与 HTML `security` | `docs/features/security/` | `src/composition/app.rs`、`src/http/{mod,routing,security,url,paths,tls,connections,admission_http}.rs`、`src/http/content.rs`、`src/http/mime.rs` |
| 目录与导航 `browse` | `docs/features/browse/` | `src/http/{browse/,nav.rs,navigation.rs,dirzip.rs,search/}`、`web/src/islands/{dirrows,dirzip,nav}.*` |
| Markdown `markdown` | `docs/features/markdown/` | `src/domain/render.rs`、`src/core/path_policy.rs`、`src/http/document.rs`、`web/src/islands/{toc,code,linetarget}.*` |
| 源码与文本 `source` | `docs/features/source/` | `src/core/file_types.rs`（文件类型与扩展分类单一登记表）、`src/core/file_icons.rs`、`src/http/source.rs`、`web/src/islands/{source,source-highlight,source-softwrap,minimap,filetools,cardscroll}.*`、`web/src/worker-highlight.ts` |
| 编码 `encoding` | `docs/features/encoding/` | `src/core/encoding.rs`、`src/http/content.rs::streaming_charset` |
| 压缩包 `archives` | `docs/features/archives/` | `src/domain/archive/`、`src/http/{browse,archive_access,archive_unlock,archive_walk}.rs`、`web/src/islands/archive.ts` |
| 媒体预览 `media` | `docs/features/media/` | `src/http/media_files.rs`、`web/src/islands/media.tsx`、`web/src/islands/media/`、`web/src/app.ts`（全局查看器挂载） |
| 导出 `export` | `docs/features/export/` | `src/domain/offline/`、`web/src/islands/export.ts`（公开 facade）、`web/src/islands/export/`、`web/src/contracts/export-rules.json` |
| 界面外壳与交互 `ui` | `docs/features/ui/` | `src/http/{app_shell,root_page,asset_routes,page_icon}.rs`、`src/http/page/`、`web/src/{app.ts,islands.ts,theme.ts}`、`web/src/shell/`、`web/src/islands/`、`web/src/ui/`、`web/src/contracts/dom.ts`、`web/src/styles/` |
| 交付与质量 `delivery` | `docs/features/delivery/` | `build.rs`、`web/build.mjs`、`tests/`、`.github/workflows/`、`docs/testing/` |

## 跨切面硬约束（细节以对应功能规范为准）

- **单文件、零外部请求**：运行期资产全部嵌入；页面不得引用外部脚本/样式/字体/图片。构建/预构建/嵌入清单与释放见 DLV-01、UI-10。
- **安全边界在自定义层**：链接/图片过 `is_safe_link`；路径 canonicalize 后必须 `starts_with(root)`；归档虚拟根内的软/硬链接也只能解析到归档根内；拒绝 NUL/反斜杠；`javascript:`/`vbscript:`/`file:`/`vscode:` 拒绝，`data:image/*;…` 是唯一 data 例外；页面 CSP 的 `script-src` 只信任 per-response nonce（不得加 `'self'`/`'unsafe-inline'`），只允许高亮 Worker 用 `worker-src 'self'`。详见 SEC-03、SEC-04、ARC-04、MD-03。
- **URL 重写只有 `rewrite_target` 一条路**（MD-03）；文档相对链接的目标分类、两次解码、`.`/`..` 折叠与根相对判定统一走 `src/core/path_policy.rs::resolve_doc_link`（`LinkRules::MARKDOWN`/`OFFLINE`），渲染器只把段编码一次、离线包只做包内映射；服务端路由只解码一次（SEC-04）。不要在各入口重复实现。
- **同源只读边界**：不设 Trust、安全模式或 HTML 第二 origin；HTML/XHTML 与主站同源，脚本可正常运行并调用只读接口。root 与归档根是访问边界：普通文件、软链接、硬链接、归档内链接最终都不能读取边界外的宿主路径。设置页仍使用独立 origin 与会话。详见 SEC-03、SEC-04、SEC-06、SEC-07。
- **HTML/XHTML**：主 origin 原字节、无外壳/CSP/强制 charset；`?raw=1` 是源码页；`?download=1` 是原字节附件；`?view=1` 无独立语义；归档内同规则；`.mf` 是源码，`.epub` 不是阅读器；SVG 直开始终 sandbox CSP。详见 SEC-06、SEC-07。
- **内部 URL**：`/settings?__mirador=settings`、`/_format?__mirador=format`、`/_nav?__mirador=nav`、`/_search?__mirador=search`、`/_archive?__mirador=archive`、`/_assets/<name>?__mirador=asset`；无标记/错误标记是普通文件路径，真实文件/目录优先，缺失 404。详见 SEC-05、BRW-10。
- **目录**：始终列目录，不自动找 `index.html`；缺尾斜杠 301，文件带尾斜杠 404；固定五列/排序/行操作/空态/返回定位见 BRW-01..06。目录列表与导航树默认显示全部条目（不隐藏、不过滤 `SKIP_DIRS`/`.DS_Store`；符号链接/特殊条目按文件行或文件节点显示，导航不展开链接目录；懒加载 `dir=` 只展开真实目录）。**全局搜索**（BRW-10/11/12）：搜索范围与目录列表一致（隐藏/生成目录纳入；符号链接/特殊条目/归档/二进制/媒体/PDF 仅按路径命中，文本文件不限大小读内容）；单一 NDJSON 流式 API `GET /_search?__mirador=search&q=…&scope=name|content`（名称范围全树排名、内容范围行级 hit；无分页/预算/自动停）；前端双范围独立结果页、显式提交（Enter/搜索按钮/重试）、两范围窗口化、切标签中止并保留已收结果、两页结果跨关闭/跳转保留、无键盘选行；`--max-preview` 超限行 `locate:false`。完整行为、边界与测试矩阵以 [`BRW-10`](docs/features/browse/search/BRW-10.md)、[`BRW-11`](docs/features/browse/search/BRW-11.md)、[`BRW-12`](docs/features/browse/search/BRW-12.md) 为准。
- **源码/大文件**：>256 KB 且 >500 行才按 500 行分块；`--max-preview` 超限只给轻量源码（Markdown 直接源码、HTML 正常渲染而源码页轻量）；高亮每轮空闲只处理一个块、单块 >256K 字符交 Worker（无固定超时；Worker 报错回落纯文本，导出取消可中止）；`content-visibility` 必须与 `contain-intrinsic-*` 放在 `@supports` 中。详见 SRC-01..04。
- **压缩包**：虚拟路径第一个真实压缩包段是最外层，按需逐层进入，默认最多 2 层（1–5 可配）；每层独立预算；ZIP/tar/7z；加密密码只经 POST 体、不进入 URL/日志/配置/Cookie（Cookie 只存不透明会话）；相对且不越出归档根的软链接可物化浏览，绝对/越界链接与特殊条目跳过计数，硬链接只指向归档根内已解压普通文件；预算超限统一 `TooLarge`/413 并保留具体上限，内存/解码错误 400，不回显底层 decoder 文本；`.tar.xz` 与 7z 高字典有 128 MiB 解码内存限制；预算必须 >0。详见 ARC-01..06。
- **编码**：BOM → 无 BOM UTF-16 启发式 → UTF-8 → chardetng；UTF-32 BOM 按二进制；HTML/XHTML 顶层/下载不转码、不强制 charset；非 HTML 文本 raw/下载用检测 charset；标签写“检测编码”。详见 ENC-01..02。
- **中文 Markdown 扩展**：只有 `.md`/`.markdown` 渲染；`.mdx` 是源码；`<s>` 不是 `<del>`；表格对齐用 `style="text-align:…"`；front matter 空块消费为空；引用块首末元素收边距。详见 MD-01..04。
- **Chromium 111 + Material 3 单一风格**：CSS/JS 构建 target 固定 `chrome111`；`color-mix()` 派生 token 限 `@supports`，`dvh` 前保留 `vh`；六套色板、系统/浅色/深色，深色只在 `@media screen`；打印/导出回落浅色。详见 UI-04、UI-09、DLV-03。
- **资源与图标**：highlight 资产只在源码页或含 `<pre>` 的文档加载；字体/图标全部内嵌，资产 URL 带 marker 与版本；新增图标需同步 UI 子集与选择器（工具脚本见 UI-10）。文件类型（语言标签、highlight.js 语言名、文件图标、文本判定与匹配键）与扩展分类（Markdown/HTML 家族/图片音视频媒体/PDF：`class_for_name`、`media_kind`、`is_image_extension`、`is_html_extension`、`html_mime_for_ext`）统一来自 `src/core/file_types.rs` 单一登记表；`src/core/file_icons.rs` 只保留 40 个内嵌 SVG 资产与图标查找，未知类型回退 `draft`。
- **弹窗与设置表单**：弹窗校验/提交错误必须显示在当前弹窗内并保持打开；设置页字段具备输入/失焦/提交校验，首个错误展开定位；大小字段拆数值+单位；端口/整数/路径/TLS 校验与 revision 冲突见 SET-07、SET-08、SET-10。
- **架构分层与依赖**：`src/` 五层（core/domain/runtime/http/composition）+ `test_support` 与 `web/src/` 分层（root/shell/global-search/islands/format/ui/contracts/styles）由 `tests/check-architecture.mjs` 强制，零违规、无基线/无例外/无警告放行；新增文件必须归类，不引入兄弟环、禁止反向边、生产 glob 导入或内部转口 facade；`web/src/contracts/` 是叶子层（DOM 结构选择器与 `data-*` 共享词汇登记在 `web/src/contracts/dom.ts`；R-VOCAB-04 强制所有字面 class/id/data-* 选择器与 `data-*` 属性名登记、禁止直接 `dataset.*` 访问），CSS 只由 `web/src/app.ts` 按固定顺序导入且 `roots.css` 最后。结构、共享单一来源与行为边界见 [`docs/architecture.md`](docs/architecture.md)。
- **CSS 级联与声明所有权**：18 个 authored 样式表固定顺序（markdown → highlight → tokens → … → roots 最后），在线 head、离线包与单文件导出同序；每个 `(上下文, 选择器, 属性)` 只能有一个有效声明（零跨文件/同文件覆盖，无预算；仅允许同文件 `vh→dvh` 兼容回退）；无死 token；vendored `assets/markdown.css` 只保留渲染器可达规则。由 `tests/check-css-baseline.mjs` 严格强制。
- **代码规模**：生产文件（`src/**/*.rs`、`build.rs`、`web/src/**/*.{ts,tsx,css}`、`assets/*.css`）≤1000 行；测试文件（`tests/**`，不含 `fixtures/`）≤1500 行；生产函数 ≤150 行；超限直接失败（无基线、无更新/增长开关）。超限先拆分（测试场景拆同目录 `_` helper，由 runner 与 feature-map 跳过），不要删断言、压缩可读性或放宽阈值；`node tests/check-code-standards.mjs` 与 CI/run-all 都直接失败。
- **对话与测试环境**：测试不写仓库、不把固定 sleep 当同步手段、不假设旧夹具路径；并行测试用临时配置目录/随机端口；TTY 测试用 `expect`（本地 macOS/Linux）；CI 的 Windows job 不跑功能集成、性能与产物冒烟（这些在 Linux job），详见「验收与 CI」。

## 常用命令

```bash
npm --prefix web ci
npm --prefix web run typecheck
cargo fmt --all --check
cargo clippy --all-targets --locked --features test-support -- -D warnings
cargo test --locked --features test-support
cargo test --test unit_runtime --locked --features test-support   # 单个大类
node tests/run-feature.mjs --list
node tests/run-feature.mjs RUN-10       # 单个功能
node tests/run-feature.mjs runtime      # 单个大类
node tests/run-feature.mjs PLG-06 ARC-03 ARC-06 --jobs 1
node tools/graph/arch-index/query.mjs feature BRW-10   # 功能点四件套
node tools/graph/arch-index/query.mjs source src/http/search/mod.rs  # 源码反查关联功能/测试
node tools/graph/arch-index/css-map.mjs usages gs-flat-row  # CSS 类/变量使用点
bash scripts/dev-fast.sh BRW-10         # 本地快速循环：静态门禁 + 受影响单测/集成（不替代全量）
node tests/check-feature-map.mjs        # 校验追踪
node tests/check-feature-map.mjs --write
node tests/check-doc-consistency.mjs    # 文档计数/版本/示例/遗留措辞一致性
node tests/check-source-contracts.mjs   # 跨层源码契约（跨平台）
node tests/check-architecture.mjs       # 架构规则（分层/依赖/环/共享词汇；零违规）
node tests/support/harness-selftest.mjs  # harness 协议/布局离线自测
node tests/check-doc-links.mjs
node tests/check-doc-drift.mjs   # 文档引用漂移门禁（需 Repowise；本机 ~/.local/bin）
node tools/graph/arch-index/selftest.mjs             # 映射 + CSS 表自检
bash scripts/install-git-hooks.sh                    # 安装仓库 git hooks
node tests/check-css-baseline.mjs
node tests/check-js-baseline.mjs
node tests/check-code-standards.mjs       # 超限直接失败（无基线/更新开关）
node tests/baseline-probe.mjs --profile=111
node tests/perf-source.mjs
node tests/perf-search.mjs              # BRW-10 流式搜索压测（小根/5,200 文件全量流、首条延迟/耗时/中断/内存；独立脚本，不接入全量门禁）
node tests/visual-story.mjs --out <目录>  # 仅用户明确要证据时；缺省写临时目录
bash tests/smoke-artifact.sh target/release/mirador
cargo audit
cargo deny check advisories licenses bans sources
MIRADOR_USER_ACCEPTED=1 bash tests/run-all.sh  # 仅用户验收通过且明确要求全量验收或准备合并/发布时（脚本门禁）
```

`scripts/git-hooks/post-merge` 在合并或 `git pull` 后当 `target/debug` 超过阈值（默认 2048 MB，`MIRADOR_CLEAN_THRESHOLD_MB` 可调）时清理它；同一 `core.hooksPath`（`scripts/git-hooks/`）下的 `post-commit`/`post-merge`/`post-rewrite` 还会自动运行 Repowise 增量更新（见 [`tools/graph/repowise/README.md`](tools/graph/repowise/README.md)）。`bash scripts/install-git-hooks.sh` 设置 hooksPath；`MIRADOR_NO_AUTO_CLEAN=1` 只关闭清理，不关闭 Repowise 更新。重跑 `repowise hook install` 会重写 hooks，需重新检查本机路径与 post-merge 顺序修正。`target/`、`web/dist/`、`web/node_modules/`、`.chrome-for-testing/` 是本地副产物，不交付。
