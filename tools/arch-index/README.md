# 架构索引与影响分析工具（arch-index）

这是一套本地可复现的“索引辅助开发”工作流，用于在 mirador 这种多模块仓库里**少读代码、快速定位、精确看影响面**；开工先跑 `preflight.mjs`（见“推荐开发循环”），不要先 grep/通读全仓。CocoIndex 只做生产代码的候选召回，精确影响面靠 SCIP/关系库，文档与测试靠功能关系表与 `rg`。所有生成物都在 `.cocoindex_code/`（已 gitignore），不会改变应用构建、CI 或交付产物；本目录只保存可入库的配置模板、脚本与说明。

## 三层索引

| 层 | 位置 | 作用 | 刷新 |
|---|---|---|---|
| CocoIndex（语义检索） | `.cocoindex_code/settings.yml` + `target_sqlite.db` | 英文/代码关键词 → **生产代码候选**（`src/`、`web/src/`、`build.rs`、`web/build.mjs`、`scripts/`、`tools/`；**不含文档、测试、夹具**） | `ccc index`（增量，秒级） |
| SCIP（精确符号） | `.cocoindex_code/rust.scip` + `.cocoindex_code/web.scip` | Rust 与 TS/TSX 的定义、引用、实现、文件依赖；由 `build.mjs` 合并进关系库 | 见“刷新” |
| 功能关系库（确定性） | `.cocoindex_code/architecture/architecture.db` + `features.jsonl` + `ARCHITECTURE_INDEX.md` | 功能点 ↔ 规范/夹具/单元/集成；文件 ↔ 符号/引用/依赖；规范提到的源文件 | `node tools/arch-index/build.mjs` |

**AI 阅读入口**：每次刷新后先读 `.cocoindex_code/architecture/ARCHITECTURE_INDEX.md`（短小、含覆盖边界与查询配方）；需要细节时用 `query.mjs` 查 SQLite，不要把整库内容塞进上下文。`features.jsonl` 每行一个功能点，适合 `rg`/逐行读取。

关系表**不靠语义猜测**：功能点→夹具/单测/集成来自 `tests/feature-taxonomy.json` + 规范 frontmatter + 集成模块导出的 `features` + `tests/support/layout.mjs`（与 `tests/check-feature-map.mjs` 同一套规则）；夹具 `root/` 数据、夹具 README、规范与测试**都不进语义索引**，按关系表路径直接读。

## 2026-12-31 复核修正（重要）

- **旧配置的问题**：最初 CocoIndex 把 `**/*.md`、`tests/**`、夹具 README 也纳入，索引 713 文件 / 11,590 chunks 中测试占 6,946（60.0%）、文档占 1,782（15.4%）、生产代码仅 2,654（22.9%）；且全局 embedding 是英文模型（`Snowflake/snowflake-arctic-embed-xs`），中文查询会退化到中文帮助文案/文档。结果默认 `ccc search` 大多是文档/测试，中文查询基本不可用。
- **#284 实际使用情况**：实现前的 [`arch-impact-284.md`](../../docs/testing/evidence/2026-12-30/global-search/architecture-index/arch-impact-284.md) 是**直接阅读源码/规范**完成的人工分析，没有使用 CocoIndex/SCIP；索引查询（`feature`/`impact`/健康快照）是完成后补的证据。此前“索引工作流已落地并验证”的表述过度：只验证了工具能建/能查（机械验证），没有验证流程真的驱动了开发。
- **修正**：`cocoindex.settings.yml` 收窄为**只索引生产/工具代码**（`src/**/*.rs`、`build.rs`、`web/src/**/*.{ts,tsx,css}`、`web/build.mjs`、`scripts/**`、`tools/**/*.{mjs,py,sh}`）→ **212 文件 / 2,736 chunks**；不改 embedding 模型，**查询固定用英文/代码关键词**（中文查询不用；不需要用户参与）。
- **验证**：10 组英文查询（search/scan、settings save rollback、topbar tooltip、root validation、media viewer、archive unlock、island runtime、dirzip、format route、highlight css）top-5 全部是生产代码且相关；中文负对照（全局搜索/设置 保存 回滚/顶栏 提示）退化到无关文件，故固定英文查询；#284 集成点回放能命中 `modal.ts`/`layers.ts`、`app.ts`、`page.rs`、`url.rs`、`global-search/index.ts` 等（路由/符号类需配合 `query.mjs`/`rg`）。原始输出见 [`code-search-pilot.txt`](../../docs/testing/evidence/2026-12-30/global-search/architecture-index/code-search-pilot.txt)。
- **仍然待验证**：这套流程在下一个真实改动中的端到端效果（是否真的减少通读/grep、是否漏影响面）。下一次真实改动按下面“推荐开发循环”使用并记录；若语义搜索仍无增益，就降级/移除 CocoIndex，保留 SCIP + 功能关系库 + `rg`。
- **2026-12-31 晚：强制触发机制**。用户复核发现 Markdown 改动仍用 `grep -rn` 翻代码：因为流程被写成“本地可选/自用”、缺少单命令入口和记录、主工作流程未强制，默认习惯回潮。已新增 `preflight.mjs` 作为开工第一条命令并写入 `.logs/workflow-usage.log`；AGENTS 工作流程新增第 10 条「索引预检（开发/调查前必须）」；报告/CHANGELOG 的「流程」必须记录查询与结论。若仍不触发，下一步把预检接入本地脚本/钩子强制。
- **2026-12-31 深夜（分页搜索首轮真实使用）**：按 preflight 开工，随后用 `query.mjs feature BRW-10`（规范/夹具/单测/集成 + 23 个规范提及源文件）与 `query.mjs impact src/server/search.rs`、`impact web/src/global-search/index.ts`（反向依赖/相关功能点）直接锁定 `search.rs`/`scan.rs`/`view.ts`/`index.ts` 等候选，配合 `rg` 做精确测试断言盘点；有效、无漏项。摩擦：`ccc search "search pagination cursor load more results append"` 把 `view.ts` 高亮函数的局部变量 `cursor` 排到前二（语义召回被常见变量名带偏），对分页实现无帮助；预检日志也会因 impact/ccc 原文较长而膨胀。改进：`preflight.mjs` 新增 `--no-ccc`（feature/impact 已给候选或 ccc 噪声大时跳过语义召回，日志记录 `skipped: --no-ccc`，不静默跳过），AGENTS 第 10 条与「推荐开发循环」第 0 步同步；本次另跑 `--no-ccc` 验证（`.logs/preflight-pagination-noccc.out`）。结论：`feature`/`impact`/`rg` 是本仓库主力，`ccc` 只在完全不知落点时做候选召回；下一次若 ccc 仍无增益，考虑默认跳过而在需要时显式 `--ccc`。

## 前置条件

- Node.js 22+（使用内置 `node:sqlite`、`node:fs`）。
- `cocoindex-code[full]`，提供 `ccc` 命令（首次使用需 `ccc init` 建立全局本地 embedding 设置）。
- Rust 工具链 + `rust-analyzer` 组件（`rustup component add rust-analyzer`）。
- `npx` + `@sourcegraph/scip-typescript`（按需自动下载）。
- 一个 `scip` CLI 二进制：`SCIP_BIN` 可指定；默认查找 `~/.cache/scip-cli/bin/scip` 或 PATH。可用 `uv tool install scip-cli` 后运行一次 `scip-cli reindex`（会下载 scip 二进制）；也可从 SCIP release 安装。
- `ripgrep`（`rg`，本机已装 16.0.0）：精确字面量/文档/测试文本检索；缺失时可用 `grep -r` 替代。
- 可选：`scip-cli` 用于 Rust 侧的 `scip-cli refs` / `rdeps` / `analyze`（不参与 `build.mjs`）。

## 已验证环境

- macOS arm64（Apple Silicon）；Node 22.22.3；Rust 1.101.0 + rust-analyzer 1.101.0。
- cocoindex-code 0.2.45（cocoindex 1.4.1，本地 embedding `Snowflake/snowflake-arctic-embed-xs`——英文模型，**查询用英文/代码关键词**）；scip-typescript 0.6.2（命令固定版本）；scip CLI 0.8.1（由 scip-cli 自动下载）；scip-cli 3.4.1。
- `setup.sh` 以 Node 22+ 的 `node:sqlite` 建关系库；Linux/Windows 同样只需替换 `scip` 二进制。

## 快速开始（另一台机器）

```bash
# 1) 安装/确认工具（按需）
uv tool install --upgrade 'cocoindex-code[full]'
rustup component add rust-analyzer

# 2) 仓库内一键准备（幂等；全量生成 SCIP + 索引 + 关系库）
bash tools/arch-index/setup.sh
```

`setup.sh --quick` 跳过 SCIP 重新生成，只做增量 CocoIndex 与关系库重建（已有 `.scip` 时用）。

已有旧范围 `.cocoindex_code/settings.yml`（含文档/测试）的机器：`FORCE_CONFIG=1 bash tools/arch-index/setup.sh --quick`（或手动 `cp tools/arch-index/cocoindex.settings.yml .cocoindex_code/settings.yml && ccc index`）；`ccc index` 会移除旧文档/测试 chunks。

## 手动步骤（与 setup.sh 等价）

```bash
# 全局 embedding 设置只做一次（若尚未设置）；随后安装调优后的 CocoIndex 范围
ccc init
cp tools/arch-index/cocoindex.settings.yml .cocoindex_code/settings.yml

# SCIP（Rust ~37s；TS ~2s）
rust-analyzer scip . --output .cocoindex_code/rust.scip --exclude-vendored-libraries
(cd web && npx --yes @sourcegraph/scip-typescript@0.6.2 index --output ../.cocoindex_code/web.scip --no-progress-bar)

# 语义索引（增量）
ccc index

# 关系库 + AI 入口
node tools/arch-index/build.mjs
```

## 日常刷新

| 改动类型 | 建议命令 | 说明 |
|---|---|---|
| 改生产/工具代码 | `ccc index` + `node tools/arch-index/build.mjs` | CocoIndex 只索引生产/工具代码，增量秒级；关系库约 1–4s，符号/引用沿用上次 SCIP（新增/改名符号需重生成 SCIP） |
| 只改文档/测试/规范 | 无需 `ccc index`（不在语义索引）；必要时 `node tools/arch-index/build.mjs` | 文档/测试通过功能关系表、`query.mjs feature/impact`、`rg` 定位；改规范 frontmatter/夹具/集成导出时重建关系库 |
| 改结构、符号、增删文件 | 先重生成 Rust/TS SCIP，再 `node tools/arch-index/build.mjs` | Rust ~37s，TS ~2s；建议在开始架构影响分析/提交前做 |
| 改功能树/规范 frontmatter/夹具/集成模块 | `node tools/arch-index/build.mjs` + `node tests/check-feature-map.mjs` | 关系地图与门禁同源；`build.mjs` 会把不一致写入警告并展示在入口 |
| 只查问题 | `node tools/arch-index/query.mjs ...` | 不修改任何文件 |

## 推荐开发循环（AI 自用）

0. **开工第一条命令（必须）**：`node tools/arch-index/preflight.mjs --feature <ID> --query "<英文/代码关键词>" --path <已知文件/符号>`；它依次跑 `query.mjs feature`、`ccc search`、`query.mjs impact` 并把记录追加到 `.logs/workflow-usage.log`；已知落点或 feature/impact 已给候选时可加 `--no-ccc` 跳过 ccc（日志记录 skipped）。不要先用 grep/通读全仓。
1. **需求 → 功能点**：`node tools/arch-index/query.mjs feature <ID>`，直接拿到规范、夹具、单测、集成与规范提及源文件，不凭记忆猜。
2. **不知道落在哪个文件 → 语义候选**：`ccc search "<英文/代码关键词>" --limit 5`（只返回生产代码；当前英文模型，中文查询不可用；已知范围时加 `--path`/`--lang`）。
3. **已知文件/符号 → 精确影响面**：`query.mjs impact <path|symbol>`、`rdeps`、`refs`、`symbol`、`symbols`（SCIP + 功能关系，含测试与规范关联）。
4. **精确字面量 / 旧 token / 文档与测试文本**：用 `rg`；规范先 `query.mjs feature` 定位再读，语义搜索不负责精确。
5. **只读候选文件**，与规范/测试对照，不通读全仓。
6. **改完刷新**：`ccc index`（增量）+ `build.mjs`；改符号/结构时重生成 SCIP；跑局部与全量门禁。
7. **诚实记录**：在真实任务里记录“索引是否找到候选、是否漏、耗时”；无效的工具项降级或移除，不写“已验证”。

## 查询配方

```bash
# 1. 英文/代码关键词 → 生产代码候选（语义；当前英文模型，中文查询不可用）
ccc search "settings save rollback" --limit 5
ccc search "topbar title tooltip" --path 'web/src/**' --limit 5

# 2. 文件影响面（正/反向引用、定义符号、相关功能点）
node tools/arch-index/query.mjs impact src/server/url.rs
node tools/arch-index/query.mjs rdeps src/server/url.rs
node tools/arch-index/query.mjs deps src/server/routing.rs

# 3. 符号定义/引用（Rust + TS 合并视图）
node tools/arch-index/query.mjs symbol UrlSpace
node tools/arch-index/query.mjs refs resolve_route
node tools/arch-index/query.mjs symbols web/src/app.ts

# 4. 功能点 ↔ 规范/夹具/单测/集成
node tools/arch-index/query.mjs feature BRW-10
node tools/arch-index/query.mjs fixture tests/fixtures/browse/search/BRW-10
node tools/arch-index/query.mjs artifact tests/integration/browse/search.mjs

# 5. 任意 SQL / JSON 输出
node tools/arch-index/query.mjs sql "SELECT id,title FROM features WHERE category='browse'"
node tools/arch-index/query.mjs impact src/server/url.rs --json

# 6. 文档/测试文本与精确字面量（CocoIndex 不含文档/测试）
rg -n "根保留名|_search" docs/features tests | head
```

架构健康/冗余扫描（SCIP 静态线索，需按输出提醒逐条人工核对；Rust 在仓库根运行，TS 在 `web/` 运行）：

```bash
node tools/arch-index/health.mjs            # 写入 .cocoindex_code/architecture/ARCHITECTURE_HEALTH.md
scip-cli analyze --limit 40 --per-check-limit 5
(cd web && scip-cli analyze --limit 20 --per-check-limit 3)
```

`health.mjs` 不会自动重建 scip-cli 查询索引；Rust 在仓库根先跑 `scip-cli reindex`（热缓存约 16–40s），TS 在 `web/` 下运行（首次约 3 分钟）。静态线索只用于发现候选，不是架构结论。

## 示例：反向找“软链接”相关影响面（2026-12-31 试跑）

场景：如果以后要支持/改变软链接行为，先找出所有涉及点，而不是全仓 grep/rg 通读。流程是四步组合，**不是一条命令自动出结论**：

```bash
# 1) 关键词/API 盘点（完整性底线；rg 已装，缺失时用 grep -r 替代）
rg -l -i 'symlink|symbolic link|read_link|follow_links|is_symlink|junction|reparse|软链接|符号链接' src web/src tools scripts -g '!*.md'
rg -l -i 'canonicalize|symlink_metadata|WalkDir::new|read_dir\(' src -g '*.rs'      # 隐式 symlink 敏感 API
rg -l -i 'symlink|软链接|符号链接' docs/features tests/unit tests/integration | sort
# 2) 语义召回（英文/代码关键词；只返回生产代码）
ccc search "symlink follow links skip" --limit 5
ccc search "symbolic link root containment boundary" --limit 5
ccc search "archive symlink materialize read link" --limit 5
ccc search "directory listing symlink file type" --limit 5
ccc search "folder zip skip symlink directory" --limit 5
ccc search "config directory canonicalize symlink identity" --limit 5
# 3) 边界 helper 的精确调用方 / 影响面（SCIP + 功能关系）
node tools/arch-index/query.mjs refs is_contained
node tools/arch-index/query.mjs refs symlink_target_within_root
node tools/arch-index/query.mjs refs resolve_under_async
node tools/arch-index/query.mjs refs read_link_target
node tools/arch-index/query.mjs impact src/path_policy.rs
# 4) 功能/规范/测试映射：对 docs/features 命中的 ID 逐个查询
node tools/arch-index/query.mjs feature SEC-04    # 以及 ARC-03/04/06、BRW-01/05/07/10、ENC-01、EXP-04/05、MD-01、RUN-02/04、SEC-08/10、SET-01
```

试跑结果（候选清单，不等于“未处理点”的最终结论）：

- **直接提到链接/软链接的 9 个生产文件**：`src/archive.rs`、`src/archive/extract.rs`、`src/config_dir.rs`、`src/path_policy.rs`、`src/server/dirzip.rs`、`src/server/nav.rs`、`src/server/search/scan.rs`、`src/server/settings_ui/form.rs`、`src/server/settings_ui/global_tx.rs`。
- **语义查询 + 调用方/API 盘点补出的隐式 symlink 敏感点**：`src/offline.rs`（canonicalize/read_dir）、`src/server/archive_walk.rs`（canonicalize + `is_contained`）、`src/server/browse.rs`（`read_dir` + `DirEntry::metadata` 判目录，符号链接按文件行）、`src/server/browse/rows.rs`（`metadata.is_file()` 决定 preview/loading）、`src/server/paths.rs`（`resolve_under_async`，请求路径入口）、`src/instance.rs`/`src/server/boot.rs`（配置目录 canonicalize 身份）。
- **语义误召回需人工剔除**：`src/server/root_page.rs`、`src/server/media_files.rs`（查询命中但未发现 symlink 相关代码）。
- **规范涉及 17 个功能点**：ARC-03、ARC-04、ARC-06、BRW-01、BRW-05、BRW-07、BRW-10、ENC-01、EXP-04、EXP-05、MD-01、RUN-02、RUN-04、SEC-04、SEC-08、SEC-10、SET-01；**31 个测试文件**提到 symlink（`rg -l` 计数，更新时逐个看断言）。
- **覆盖边界**：CocoIndex 对隐式 API 敏感点召回不稳定（`browse.rs`/`rows.rs`/`paths.rs` 不在语义查询 top-k，必须靠 API 盘点/调用方补齐）；SCIP 只覆盖本地符号，std API（`symlink_metadata`、`canonicalize`、`WalkDir::follow_links`、`DirEntry::metadata`）和 `.mjs` 测试不在图内；“哪些点算未处理”最终要逐项读源码 + 对照规范/测试确认。

## 覆盖与已知边界

- SCIP 覆盖 Rust（含单元测试目标）与 `web/` TS/TSX；**CSS/HTML/Markdown/JSON 没有符号图**；`tests/integration/*.mjs` 不在 SCIP 中，由功能关系表关联。
- CocoIndex **只覆盖生产/工具代码**（`src/`、`web/src/`、`build.rs`、`web/build.mjs`、`scripts/`、`tools/`）；文档（`docs/**`、`**/*.md`）、测试（`tests/**`）、夹具 README 一律不进语义索引，由功能关系表 + `query.mjs feature/impact` + `rg` 覆盖。
- 语义搜索只负责“候选”；精确符号/引用/影响面走 SCIP（`query.mjs`），精确字面量与文档/测试文本走 `rg`。中文查询在当前英文 embedding 下不可用，固定用英文/代码关键词。
- 文件引用边只统计“本地定义符号”的跨文件引用；不含外部 crate/std、动态调用、宏展开不到的路径。Rust SCIP 生成日志里可能出现匿名定义告警但退出码为 0，关键结论仍要用源码/测试核对。
- 关系库的“规范提到的源文件”来自规范正文中的路径正则，属于提示性线索，不保证完备；权威关系是规范 frontmatter/集成模块/夹具布局与 `check-feature-map`。
- CocoIndex 模型与 SCIP 均在本机运行；`.cocoindex_code/` 不含业务密钥，但包含索引数据，因此不入库；换机按本文重建即可。
- 当前工具仅本地开发辅助；不接入 CI，不替代 `tests/run-all.sh`、`check-feature-map`、`check-source-contracts` 等门禁。

## 与仓库规则的关系

- 遵循 `AGENTS.md`：功能变化仍更新四件套（规范/夹具/单元/集成）、运行局部与全量验收。
- 本工具用于在动手前找落点、影响面与相关夹具/测试，以及在大改动后重建索引地图；不会自动修改代码。
- 2026-12-31 复核后：不再把“工具能运行”写成“流程已验证”；CocoIndex 代码专用范围与英文查询已实测，端到端开发流程收益待下一个真实改动检验（见“2026-12-31 复核修正”）。
