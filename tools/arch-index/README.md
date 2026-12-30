# 架构索引与影响分析工具（arch-index）

这是一套本地可复现的“索引驱动开发”工作流，用于在 mirador 这种多模块仓库里**少读代码、快速定位、精确看影响面**。所有生成物都在 `.cocoindex_code/`（已 gitignore），不会改变应用构建、CI 或交付产物；本目录只保存可入库的配置模板、脚本与说明。

## 三层索引

| 层 | 位置 | 作用 | 刷新 |
|---|---|---|---|
| CocoIndex（语义检索） | `.cocoindex_code/settings.yml` + `target_sqlite.db` | 口语化/概念 → 候选代码块；覆盖 Rust、TS/TSX、CSS、JS、文档、测试、夹具 README | `ccc index`（增量，秒级） |
| SCIP（精确符号） | `.cocoindex_code/rust.scip` + `.cocoindex_code/web.scip` | Rust 与 TS/TSX 的定义、引用、实现、文件依赖；由 `build.mjs` 合并进关系库 | 见“刷新” |
| 功能关系库（确定性） | `.cocoindex_code/architecture/architecture.db` + `features.jsonl` + `ARCHITECTURE_INDEX.md` | 功能点 ↔ 规范/夹具/单元/集成；文件 ↔ 符号/引用/依赖；规范提到的源文件 | `node tools/arch-index/build.mjs` |

**AI 阅读入口**：每次刷新后先读 `.cocoindex_code/architecture/ARCHITECTURE_INDEX.md`（短小、含覆盖边界与查询配方）；需要细节时用 `query.mjs` 查 SQLite，不要把整库内容塞进上下文。`features.jsonl` 每行一个功能点，适合 `grep`/逐行读取。

关系表**不靠语义猜测**：功能点→夹具/单测/集成来自 `tests/feature-taxonomy.json` + 规范 frontmatter + 集成模块导出的 `features` + `tests/support/layout.mjs`（与 `tests/check-feature-map.mjs` 同一套规则）；夹具 `root/` 数据不进语义索引，按关系表路径直接读；夹具 README 会进语义索引。

## 前置条件

- Node.js 22+（使用内置 `node:sqlite`、`node:fs`）。
- `cocoindex-code[full]`，提供 `ccc` 命令（首次使用需 `ccc init` 建立全局本地 embedding 设置）。
- Rust 工具链 + `rust-analyzer` 组件（`rustup component add rust-analyzer`）。
- `npx` + `@sourcegraph/scip-typescript`（按需自动下载）。
- 一个 `scip` CLI 二进制：`SCIP_BIN` 可指定；默认查找 `~/.cache/scip-cli/bin/scip` 或 PATH。可用 `uv tool install scip-cli` 后运行一次 `scip-cli reindex`（会下载 scip 二进制）；也可从 SCIP release 安装。
- 可选：`scip-cli` 用于 Rust 侧的 `scip-cli refs` / `rdeps` / `analyze`（不参与 `build.mjs`）。

## 已验证环境

- macOS arm64（Apple Silicon）；Node 22.22.3；Rust 1.101.0 + rust-analyzer 1.101.0。
- cocoindex-code 0.2.45（cocoindex 1.4.1，本地 embedding `Snowflake/snowflake-arctic-embed-xs`）；scip-typescript 0.6.2（命令固定版本）；scip CLI 0.8.1（由 scip-cli 自动下载）；scip-cli 3.4.1。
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
| 改代码/文档/测试 | `ccc index` + `node tools/arch-index/build.mjs` | CocoIndex 增量秒级；关系库约 2–4s，但符号/引用沿用上次 SCIP（新增/改名符号需重生成 SCIP） |
| 改结构、符号、增删文件 | 先重生成 Rust/TS SCIP，再 `node tools/arch-index/build.mjs` | Rust ~37s，TS ~2s；建议在开始架构影响分析/提交前做 |
| 改功能树/规范 frontmatter/夹具/集成模块 | `node tools/arch-index/build.mjs` + `node tests/check-feature-map.mjs` | 关系地图与门禁同源；`build.mjs` 会把不一致写入警告并展示在入口 |
| 只查问题 | `node tools/arch-index/query.mjs ...` | 不修改任何文件 |

## 查询配方

```bash
# 1. 口语化/概念 → 候选（语义）
ccc search "设置页保存并重启" --limit 5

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
```

架构健康/冗余扫描（SCIP 静态线索，需按输出提醒逐条人工核对；Rust 在仓库根运行，TS 在 `web/` 运行）：

```bash
node tools/arch-index/health.mjs            # 写入 .cocoindex_code/architecture/ARCHITECTURE_HEALTH.md
scip-cli analyze --limit 40 --per-check-limit 5
(cd web && scip-cli analyze --limit 20 --per-check-limit 3)
```

`health.mjs` 不会自动重建 scip-cli 查询索引；Rust 在仓库根先跑 `scip-cli reindex`（热缓存约 16–40s），TS 在 `web/` 下运行（首次约 3 分钟）。静态线索只用于发现候选，不是架构结论。

## 覆盖与已知边界

- SCIP 覆盖 Rust（含单元测试目标）与 `web/` TS/TSX；**CSS/HTML/Markdown/JSON 没有符号图**；`tests/integration/*.mjs` 不在 SCIP 中，由 CocoIndex + 功能关系表关联。
- CocoIndex 范围排除了夹具 `root/` 数据、`docs/testing/evidence|reports`、`assets/`、`examples/`、`format-tools/`、`CHANGELOG.md` 等噪声；夹具 README、规范、测试代码在内。
- 文件引用边只统计“本地定义符号”的跨文件引用；不含外部 crate/std、动态调用、宏展开不到的路径。Rust SCIP 生成日志里可能出现匿名定义告警但退出码为 0，关键结论仍要用源码/测试核对。
- 关系库的“规范提到的源文件”来自规范正文中的路径正则，属于提示性线索，不保证完备；权威关系是规范 frontmatter/集成模块/夹具布局与 `check-feature-map`。
- CocoIndex 模型与 SCIP 均在本机运行；`.cocoindex_code/` 不含业务密钥，但包含索引数据，因此不入库；换机按本文重建即可。
- 当前工具仅本地开发辅助；不接入 CI，不替代 `tests/run-all.sh`、`check-feature-map`、`check-source-contracts` 等门禁。

## 与仓库规则的关系

- 遵循 `AGENTS.md`：功能变化仍更新四件套（规范/夹具/单元/集成）、运行局部与全量验收。
- 本工具用于在动手前快速做架构影响分析（找落点、影响面、相关夹具/测试），以及在大改动后快速重建索引地图；不会自动修改代码。
