# 架构索引与开发流程分析证据（Issue #284）

日期：2026-12-30 分析；2026-12-31 刷新与固化；2026-12-31 晚 复核修正

本目录保存 Issue #284 的架构影响分析、开发流程分析、索引查询与健康快照，以及 2026-12-31 晚对索引工作流的复核修正记录；本地索引本体在 `.cocoindex_code/`（gitignore，不入库），工具与配置模板在 [`tools/graph/arch-index/`](../../../../../../tools/graph/arch-index/README.md)。

> **先读这里**：`arch-impact-284.md` 是**人工直接阅读源码/规范**完成的影响分析，**没有**使用 CocoIndex/SCIP；`query.mjs`/健康快照的查询是**实现完成后**补的。此前“索引驱动工作流已落地并验证”的表述过度，详见下方「2026-12-31 晚 复核修正」。

## 文件清单

- [`arch-impact-284.md`](arch-impact-284.md)：实现前架构影响分析（服务端/前端改动形状、跨切面约束、旧负向契约、四产物与风险）。写于基线 `49467c7`、前端尚未实现时；文中行号与“当前 594/67/15 项”等是当时状态，保留为决策记录。**方法：直接阅读源码/规范，非索引驱动（见复核修正）。**
- [`workflow-analysis.md`](workflow-analysis.md)：开发流程耗时与瓶颈分析（本地全量/功能集成/release 构建/CI 各 job/文档计数同步的真实数据与优化清单）。数据来自 2026-12-30 的本地日志与 GitHub Actions API；文中“建议新增”的项部分已在本次落地（见下）。
- [`health-snapshot.md`](health-snapshot.md)：`scip-cli analyze` 对 Rust + TS 的架构健康快照（文件环、dead exports、coupling、hotspots 等静态线索；需回到源码核对）。
- [`feature-brw10.txt`](feature-brw10.txt)：`node tools/graph/arch-index/query.mjs feature BRW-10` 输出（规范/夹具/单元/集成/23 个规范提及的源文件，产物检查全部 OK）。
- [`impact-global-search.txt`](impact-global-search.txt)：`node tools/graph/arch-index/query.mjs impact web/src/global-search/index.ts`（反向依赖 `web/src/app.ts`，出向 `view.ts`/`modal.ts`/`island-events.ts`/`layers.ts`）。
- [`impact-server-search.txt`](impact-server-search.txt)：`node tools/graph/arch-index/query.mjs impact src/server/search.rs`（7 个常量与 handler/安全路径、反向依赖单元/子模块/`server.rs`）。
- [`code-search-pilot.txt`](code-search-pilot.txt)：2026-12-31 晚索引范围修正后的真实查询记录（旧/新索引构成、10 组英文查询 top-5、中文负对照、#284 集成点回放、`feature`/`impact`/`rdeps` 与查询耗时）。

## 2026-12-31 晚 复核修正

用户复核时发现“`ccc search` 搜出来大多是文档/测试”，进一步核对后确认：

- **索引范围过宽**：旧 CocoIndex 索引 713 文件 / 11,590 chunks 中，测试 6,946（60.0%）、文档 1,782（15.4%），生产代码仅 2,654（22.9%）；默认搜索自然被文档/测试占据。
- **语言不匹配**：全局 embedding 为英文模型 `Snowflake/snowflake-arctic-embed-xs`；中文查询会退化到中文帮助文案/文档，即使 `--path 'src/**'` 也全部命中 `settings_help.rs`。
- **#284 实际使用情况**：实现前没有用 CocoIndex/SCIP——`arch-impact-284.md` 是直接阅读分析；`feature`/`impact`/健康快照是完成后补的证据；此前把“工具能运行”当成“流程已验证”，不准确。
- **修正**：`tools/graph/arch-index/cocoindex.settings.yml` 改为**只索引生产/工具代码**（`src/**/*.rs`、`build.rs`、`web/src/**/*.{ts,tsx,css}`、`web/build.mjs`、`scripts/**`、`tools/**/*.{mjs,py,sh}`）→ 212 文件 / 2,736 chunks（rust 1,378、typescript 850、css 359、tsx 72、javascript 60、bash 10、python 5、text 2）；`ccc index` 3s 重建并移除旧文档/测试 chunk；不改 embedding 模型，**固定用英文/代码关键词查询**（不需要用户参与）。
- **验证结果**：10 组英文查询 top-5 全为生产代码且相关（见 `code-search-pilot.txt`）；中文三组负对照退化到无关文件，确认固定英文查询；#284 集成点回放命中 `web/src/ui/modal.ts`、`web/src/ui/layers.ts`、`web/src/app.ts`、`src/server/page.rs`、`src/server/url.rs`、`web/src/global-search/index.ts` 等；路由/符号类概念语义搜索不够精确，需配合 `query.mjs impact/rdeps/refs/symbol` 或 `rg`（如 `internal marker route fallback` 落到 `asset_routes.rs`）。
- **仍然待验证**：这套流程在下一个真实改动中的端到端收益（是否真的减少通读/grep、是否漏影响面）。后续在真实任务中按 [tools/graph/arch-index/README.md](../../../../../../tools/graph/arch-index/README.md) 的“推荐开发循环”使用并记录；若无增益则降级/移除 CocoIndex，保留 SCIP + 功能关系库 + `rg`。

## 刷新记录（2026-12-31 00:28–00:30，本地）

| 步骤 | 命令 | 实测 |
|---|---|---|
| CocoIndex 增量 | `ccc index` | **2s** |
| Rust SCIP | `rust-analyzer scip . --output .cocoindex_code/rust.scip --exclude-vendored-libraries` | **15s**（rust-analyzer 对 `tests/support/runtime_fixture.rs` 打印一条匿名定义告警，退出码 0） |
| TS SCIP | `(cd web && npx --yes @sourcegraph/scip-typescript@0.6.2 index --output ../.cocoindex_code/web.scip --no-progress-bar)` | **4s** |
| 关系库 + AI 入口 | `node tools/graph/arch-index/build.mjs` | **1s**；功能点 94、产物 470、文件 714、符号 7,434、引用 39,571、文件引用边 1,629、警告 0 |
| 健康快照 | `scip-cli reindex` + `node tools/graph/arch-index/health.mjs --limit 20` | reindex **15s** + analyze |

当前索引规模较实现前（708 文件 / 11,480 块 / 7,295 符号 / 39,076 引用 / 1,624 文件边）增长，来自新增前端模块、测试、规范、证据与文档；工具仍只需 1–2s 增量/重建（不含 SCIP 重生）。

**健康快照的主要静态线索**（见 `health-snapshot.md`，均为待核对线索而非结论）：

- Rust 文件环仍为 3 组：`archive.rs ↔ archive/extract.rs`、`offline.rs ↔ offline/rewrite.rs`、`plugin/discovery.rs ↔ plugins/mod.rs`；TS/TSX 无环。
- 热点集中在 `AppState`/`app`、`RuntimeSettings`、`Window`、设置/导出模块的文件对耦合；dead exports/dead files 需按提醒核对动态导入/测试引用。
- `web/src/global-search/index.ts` 的反向依赖只有 `web/src/app.ts`（app 级服务所有权符合预期）；`src/server/search.rs` 的反向依赖为单元测试、4 个子模块与 `server.rs`。

## 本次落地的工作流改进

- **`scripts/dev-fast.sh <feature|category>`**：秒级静态门禁（typecheck、fmt、feature map、source contracts、harness selftest、doc links、CSS/JS baseline、code standards）+ 受影响单测 + 受影响集成，可选 `--build`。实测 `bash scripts/dev-fast.sh BRW-10` → **10s**（BRW-10 94 assertions 6.9s）。
- **`tests/run-all.sh`**：输出总耗时与末段计时，支持 `MIRADOR_FEATURE_JOBS`；`tests/run-feature.mjs` 输出各 feature 耗时。
- **CI 并行度**：`.github/workflows/ci.yml` 功能集成改为 `node tests/run-feature.mjs --jobs 3`（本地以 3 job 验证：94 features、165s 集成、最终全量 191s；首次全绿 212s）；**未 push，CI 实际运行待后续 push 验证**。
- **搜索基准**：`tests/perf-search.mjs`（独立脚本，不入全量门禁）：完整扫描 1,002 文件 cold **28ms** / warm **20ms**；5,000 文件预算 `stop=files` **96ms**；`tookMs=18`；预算内返回。结果见 [`../implementation/perf-search.log`](../implementation/perf-search.log)。
- **架构健康脚本**：`tools/graph/arch-index/health.mjs` 把 `scip-cli analyze` 的 Rust+TS 结果写入 `.cocoindex_code/architecture/ARCHITECTURE_HEALTH.md`。
- **CocoIndex 范围修正（2026-12-31 晚）**：只索引生产/工具代码（212 文件 / 2,736 chunks），查询固定英文/代码关键词；记录见上节与 `code-search-pilot.txt`。
- **未落地/后续建议**：重模块拆分/更细粒度并行、去固定导航等待、单一来源计数回填脚本、CI 计时 artifact、Chromium 缓存等（`workflow-analysis.md` 的 B2/B3/B7 等）。工具机械验证通过：增量索引 2–3s、SCIP 15s+4s、关系库 1s、定向循环 10s、全量 191–212s；**流程收益待下一个真实改动验证**。
- **开发流程分析（真实有效）**：`workflow-analysis.md` 基于全量/CI 数据得出的提速项（dev-fast、计时/并行度、CI `--jobs 3`、perf-search 等）已落地；这部分不依赖 CocoIndex/SCIP，已被实际计时验证。

## 复现与约束

```bash
bash tools/graph/arch-index/setup.sh            # 新机器：安装/重建 CocoIndex + SCIP + 关系库
ccc index                                  # 语义索引增量
rust-analyzer scip . --output .cocoindex_code/rust.scip --exclude-vendored-libraries
(cd web && npx --yes @sourcegraph/scip-typescript@0.6.2 index --output ../.cocoindex_code/web.scip --no-progress-bar)
node tools/graph/arch-index/build.mjs            # 关系库 + .cocoindex_code/architecture/ARCHITECTURE_INDEX.md
node tools/graph/arch-index/health.mjs --limit 20
node tools/graph/arch-index/query.mjs feature BRW-10
```

索引只是本地辅助，不替代四件套、规范与 `bash tests/run-all.sh` 门禁；生成物不入库。
