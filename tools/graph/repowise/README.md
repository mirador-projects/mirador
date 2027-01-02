# Repowise（代码图/影响面/文档漂移）

本仓库用 Repowise 作为**开发辅助工具**：代码图、符号/调用、历史、影响面、风险、死代码与文档引用漂移。它**不是架构门禁或验收依据**，也不替代功能四件套、测试、源码契约与确定性门禁；架构是否合格由 `tests/check-architecture.mjs`、严格静态门禁与测试回答。字面检索继续用 `rg`，CSS/HTML 使用表与功能反查在 [`tools/graph/arch-index/README.md`](../arch-index/README.md)。图谱工具按需使用。

## 安装与初始化（本机）

```bash
uv tool install --python 3.12 repowise==0.66.0   # 固定版本；CLI 与 MCP 共用
repowise telemetry disable
repowise init --yes --no-prose --no-editor-setup --no-save-key --no-agents --no-claude-md --no-distill-hook \
  --exclude "tests/fixtures/" --exclude "vendor/" --exclude "examples/" --exclude "format-tools/"
repowise hook install                           # --no-editor-setup 会跳过 hooks，需单独装
```

- 生成物 `/.repowise/` 不入库（约 170MB、随索引变化；首次索引约 45 秒）。`repowise update` **不是 3 秒**：2027-01-01 实测约 8.9–45 秒（本次 44.9 秒，随改动面、钩子与并发查询波动）；`repowise update --full` 重建 stale 页更慢：2027-01-01 实测 **331.7 秒（约 5 分 34 秒，306 页，health 阶段占大头）**，期间 `get_context`/`get_health` 仍可用。
- 排除项：上面四条 `--exclude` 把夹具（`tests/fixtures/`）、`vendor/`、`examples/`、`format-tools/` 排除出索引；`init` 会把它们写入 `.repowise/config.yaml` 的 `exclude_patterns`，后续 `repowise update` 沿用。别漏掉任一项，否则夹具与历史证据会把概览和健康分搅成测试噪声、拖慢刷新。当前 `.repowise/config.yaml` 只保留这四个仍存在的排除项；已不存在的 `docs/testing/evidence/`、`docs/testing/reports/` 已清理，不要恢复不存在路径（`repowise doctor` 只校验配置形状，不校验路径是否存在）。
- 重新包含规则：仓库根 `.repowiseIgnore` 已入库，内容是 `!docs/features/delivery/build/`（配注释说明）。Repowise 会把 `build`/`coverage`/`dist`/`target` 目录名当作输出目录剪枝，即使目录里只有 Markdown；根 `.repowiseIgnore` 的 `!` 取反规则会重新包含该目录。`repowise init`/`update` 自动读取，无需额外参数，不要删除该文件；修改或新增规则后提交并运行 `repowise update`（post-commit hook 会自动执行），再用 `node tools/graph/repowise/check-coverage.mjs` 核对覆盖。
- 健康规则 `.repowise/health-rules.json`（仓库浏览器测试跨进程，Repowise 不接覆盖率时会把正常代码误报成没有测试到达；先关掉两个假阳性指标再重建；入库种子见本目录 [`health-rules.json`](health-rules.json)，重建前复制到 `.repowise/health-rules.json`）：
  ```json
  {"profile":"small-team","disabled_biomarkers":["untested_hotspot","untested_complexity"]}
  ```
  修改 `health-rules.json` 后要重建/更新索引（`repowise init ...` 或 `repowise update`）才生效。
- 重建前检查 `.repowise/.commit_health.lock`：若残留锁的 pid 已退出（例如 `update --full` 超时后），先删除该锁再 `init/update`，不要带着死锁重建。
- 仓库设置 `core.hooksPath=scripts/git-hooks`；Repowise hooks 写入 `scripts/git-hooks/{post-commit,post-merge,post-rewrite}` 并入库。已做两处手工修正，重跑 `init`/`hook install` 后需重新检查：
  1. 不写本机绝对路径：优先 `$HOME/.local/bin/repowise`，其次 `command -v repowise`。
  2. `post-merge` 的 Mirador 清理逻辑已函数化，避免提前 `exit 0` 跳过末尾的 Repowise 更新块。
- 提交、合并/拉取、rebase 后 hooks 尝试后台自动更新（仅本地存在 `.repowise/state.json` 且 repowise 可执行时生效；GitHub 合并/拉取后可能未触发，按 `repowise status`/`doctor` 检查并手动 `repowise update`）；未提交改动期间 `doc-drift --check` 直接读工作树，其余查询若提示索引过期，按需运行 `repowise update`。
- Repowise 会索引文档：`AGENTS.md`、`docs/`、`tools/graph/` 等 Markdown 以可检索的**文档 section** 进入索引（`file_page` 只给代码且并非所有代码文件都生成 file page，Markdown 不是 file page）。**输出目录剪枝与重新包含**：目录名属于 `build`/`coverage`/`dist`/`target` 且无手写源码的目录会被 Repowise 视为输出目录剪枝；本仓库用根 `.repowiseIgnore` 的 `!docs/features/delivery/build/` 重新包含该目录，DLV-01/02/03 已入索引（2027-01-02 在 Repowise 0.66.0 实测 `repowise context` 不再显示 `live_file_without_index_record`，tracked Markdown 116/116、`docs/features` 规范 97/97 入索引）。0.66.0 源码注释仍称 ignore 不能重新包含被剪枝目录，与实测行为不一致；升级 Repowise 后必须运行 `node tools/graph/repowise/check-coverage.mjs` 复验。`repowise status` 的 `Stale pages 0` 不表示文档覆盖完整，覆盖不足时用该脚本定位。
- 文档改动更新索引：每次需求完成后的索引更新范围、时机（全量测试通过后；文档修改在文档检查通过后、提交/合并前；无 PR 的本地任务在提交前后）与 stale 处理见 [tools/graph/README.md](../README.md)「图谱索引更新」。**注意**：`Stale pages 0` 以 HEAD 为基准，不代表未提交文档改动已同步；未提交时运行增量 `repowise update --working-tree` 并核对 `wiki_pages` 中文档 section 的新文案已刷新（2027-01-02 实测仅跑 `--full` 可能只重建页面而不刷新 document section）。

## DSH 接入（直连，不需要本地插件或配置包）

本机 DSH（版本以安装为准）用内置 **Plugins → 连接器 → 添加 MCP 服务器** 直连 Repowise；当前 profile 中的行是 `mcp-server-repowise`，**没有** `@local/dsh-repowise-mcp` 之类的配置包，也没有自写 MCP 实现。

- 名称：`repowise`（因此工具名是 `mcp__repowise__*`）
- 连接方式：本地命令
- 启动命令：`/Users/hpy/.local/bin/repowise`（换机改成本机 `$HOME/.local/bin/repowise`）
- 参数按行：`mcp`、`<仓库绝对路径>`、`--transport`、`stdio`、`--tools`、`standard`
- 环境变量：`REPOWISE_TELEMETRY_DISABLED=1`、`REPOWISE_OFFLINE=1`（可选；关闭遥测/联网）
- 工作目录留空；保存时确认“运行本地命令”，可用页面上的“测试连接”确认（当前返回 10 个工具）。profile 行模板见本目录 [`mcp-server-repowise.example.yml`](mcp-server-repowise.example.yml)（占位路径，不含本机绝对路径）

`--tools standard` 才有 `get_overview`/`get_risk`/`get_health`/`get_change_risk`/`get_dead_code`；`get_context`/`get_risk` 是最常用的定位与影响面工具。MCP 工具在**新会话**中生效；刚切换后当前会话没有 `mcp__repowise__*` 时重开新会话即可。连接器、健康规则、索引滞后等排障见 [docs/graph/troubleshooting.md](../../../docs/graph/troubleshooting.md)。

## 日常用法（AI）

- **改前**：`get_overview` → `search_codebase`/`get_context`（默认**不含** callers/references，需要时显式传 `include: ["callers","references"]` 或 `["doc_drift"]`）→ `get_risk`/`risk --target` 找复用、边界与影响；涉及界面时查 `tools/graph/arch-index/css-map.mjs`（16 个 `web/src/styles/*.css` + 2 个 `assets/*.css` 共 18 个样式表的类选择器与 `--*` 变量）+ `rg`；改源码前用 `node tools/graph/arch-index/query.mjs source <path>` 找关联功能与四个产物；写 brief。
- **改后**：hooks 已更新（或 `repowise update`）→ `get_change_risk`/`get_risk(changed_files)` → `doc-drift` 与 `get_context(..., include=["doc_drift"])` 反查相关规范 → `node tools/graph/arch-index/query.mjs source <path>` 找四件套/集成测试 → `dev-fast.sh`/测试 → 验收。
- **文档**：`repowise doc-drift --check` 读工作树（无需索引；退出 1 即失败）；`doc-drift --kind symbol` 需要索引与完整历史。**门禁盲区**：它只检查可解析的文档路径/链接/锚点/命令引用，且只报置信度 ≥0.70 的条目；不检查符号、代码行为或散文真伪（过期数字、错误结论、旧叙述它都发现不了），也不能替代 `check-doc-links` 或人工核对。示例/历史路径用 `<!-- repowise-drift-ignore -->` 或基线；真实过期引用必须修复。
- **证据规则**：现状结论以 Repowise 查询/代码行/测试结果为准；规范与 `docs/architecture.md` 是意图与验收，不是运行时证据；冲突先读代码/跑测试再修。overview 的散文/健康分/发现数、结构化 graph、`get_health` 与 CLI 可能给出不同口径（见下节），以查询工具返回的结构化字段、`get_health` 与实测结果为准；不要引用 overview 散文数字当证据。

### 两条查法（避免误判）

- **健康分固定 `production`**：`get_health` 默认 `scope: "all"`，非法 scope（如 `bogus`）会**静默回退到 all** 并在结果里放 `ignored_arguments`；必须显式传 `scope: "production"`（CLI `repowise health --scope production`，单文件加 `--file <path>`）。`all` 会混入测试、工具与薄门面；结果里跳过这些十几行薄门面：`web/src/islands/export.ts`、`src/http/settings_ui/mod.rs`、`src/http/settings_ui/global/mod.rs`、`src/http/media_files.rs`、`tests/support/harness.mjs`——它们是转发/再导出/薄封装，churn 与健康分被行数放大，不代表真实实现。
- **`query.mjs source` 查不到时先找上一层入口**：先用 `get_context` 看 callers 找调用它的入口文件（或入口集成测试），再对入口反查四件套。例如 `web/src/islands/source-highlight.ts` 无直接命中（`query.mjs source` 退出 2），callers 为 `web/src/islands/source.ts` 与 `web/src/islands/source-softwrap.ts`；对入口 `source.ts` 反查得到 PLG-06/PLG-09、SRC-02/03/04、UI-07，对入口集成 `tests/integration/source/view.mjs` 反查得到 SRC-01..04。详见 [`tools/graph/arch-index/README.md`](../arch-index/README.md)。
- **`get_context` 的 include 语义**：默认只给卡片（type/path/docs/hotspot/fix_history/freshness），不含 callers/references；`include: ["callers","references"]` 才会加调用关系（`references_note` 表示没有/不完整），`include: ["doc_drift"]` 加文档漂移块；`include: ["decisions"]` 当前**无效**（返回与不传时相同，不报错），别把它当决策证据。`get_context` 对 `path::Symbol` 只按 path 解析（不存在的符号名也会返回该文件），符号级查询用 `get_symbol`。
- **`search_codebase` 与 `get_answer` 的降级**：当前 embedder 是 `mock`，`_meta.semantic_search` 为 `false`，**语义检索不可用**；中文自然语言问题可能返回空结果（只给重试提示）。请用标识符/路径/`mode: "symbol"` 或直接 `get_context`；空结果不代表代码不存在。`get_answer` 在无 LLM provider 时返回 `degraded: "no-llm-provider"`、`confidence: "low"` 与 `best_guesses`（可能完全不相关）；只能当文件候选，必须读文件/测试核实。
- **`get_dead_code` 假阳性**：默认只列置信度 ≥0.5 的发现；审计时的 4 条 low `need_a_look` 全是假阳性（esbuild 入口与测试动态使用，如 `web/build.mjs` 不被 esbuild 静态图识别、测试通过动态字符串使用）；不要把 low/需要留意的条当成可删代码，删前用 `rg`、入口与测试复核。
- **`get_change_risk` 与 `risk --full` 不是一回事**：MCP `get_change_risk` 返回 `directive`/`health_delta`/`diff_shape`/`impacted_tests` 等复核结论；CLI `repowise risk --full --format json`（不带 REVSPEC，评未提交变更）返回的是变更排序载荷（`ref`/`working_tree`/`score`/`risk_percentile`/`fix_history`/`drivers` 等），没有 `directive`/`health_delta`，不能当作等价物。改后复核用 MCP `get_change_risk`；CLI 仅在需要排序/percentile 时参考。
- **overview 口径**：`get_overview` 的散文、健康分与发现数可能和结构化 graph、`get_health`、CLI 三套口径不一致（审计实测）；不要跨来源拼数字，需要具体数字时以对应工具的结构化输出/CLI 为准。
- **索引状态与 setup**：`repowise status` 出现 `Stale pages` 或 `Full upgrade: running` 时运行 `repowise update --full`（无模型调用，但可能耗时数分钟；2027-01-01 实测约 331.7 秒完成一次全量升级；完成后用 `repowise status` 确认 `Stale pages` 为 0 且不再 running；之后新提交或索引落后 HEAD 时可能再次出现 stale，`doctor` 的 `Stale pages` 随实际状态变化，不是固定 OK）。`setup` 长期 open 的两项是“接入测试覆盖率报告”与“连接 GitHub/GitLab issues（需要 `REPOWISE_PLUGIN_FORGE_TOKEN`）”，需要账号/覆盖率数据，不是索引或门禁故障；不影响 `update` 与 `doc-drift`，不要为清掉提示而乱跑需要模型的命令。

### 命令行等价

- 常用等价：`repowise context <path> [<path>...] --format json`（位置参数即 targets）≈ `get_context`；`repowise risk --target <path> --format json`（`-t`，可重复）≈ `get_risk`；`repowise health --scope production [--file <path>]` ≈ `get_health(scope: "production")`。改后复核用 MCP `get_change_risk`（CLI `risk --full --format json` 只是变更排序载荷，不等价，见上节）。

验证命令（仓库根执行，结果见行内注释）：

```bash
repowise health --scope production --format json                            # scope=production
repowise health --scope production --file web/src/islands/export.ts --format json
repowise context web/src/islands/source-highlight.ts --include callers --format json  # callers: source.ts / source-softwrap.ts
node tools/graph/arch-index/query.mjs source web/src/islands/source-highlight.ts  # 退出 2（无直接命中）
node tools/graph/arch-index/query.mjs source web/src/islands/source.ts            # 6 个功能点
node tools/graph/arch-index/query.mjs source tests/integration/source/view.mjs    # SRC-01..04
repowise risk --target web/src/islands/source.ts --format json              # CLI 等价
```

## 边界

- AGPL-3.0-or-later；本地工具使用。
- 不解析 CSS；无 `.mjs` 集成测试到 Rust 源码的语法边（由 `tools/graph/arch-index` 的功能映射连接）。
- 生成的架构/健康/风险结论是证据与线索，不是最终判断；`impacted-tests` 无覆盖率时只是推断；`next` 可能把浏览器集成测试标成“无测试到达”。
- `repowise doctor` 会报 `Oversize sources` 警告（`assets/highlight.min.js`，约 1,064 KB，超过无 parser 文件的大小上限，因此没有符号/页）——它本来就不参与符号图，不是故障；`setup` 的 2 项 open 同理（见上）。此外索引落后 HEAD 时还会出现 `Index freshness` / `Stale pages` 警告（例如 2027-01-01 审计时 `doctor` 为 3 warnings、93 stale）；`doctor` 退出 0 不代表索引最新，以 `repowise status` 与 `doctor` 实际输出为准。
- 当前只在本机验证；换机按本节安装 Repowise、在 Connectors 直连 MCP，并安装 hooks。MCP 由 DSH Connectors 直接管理，没有本地 MCP 配置包。
