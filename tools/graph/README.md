# 代码图谱工具（Repowise + 轻量映射）

本目录归档**开发辅助工具**，用于代码定位、影响面、风险、死代码、文档引用漂移与功能/CSS 映射。它们**不是架构门禁或验收依据**：架构是否合格由 [`tests/check-architecture.mjs`](../../tests/check-architecture.mjs) 的 18 条规则、严格静态门禁（CSS 级联/声明所有权、源码契约、代码规模、文档一致性）与行为测试（Rust 单测 + 97 个功能集成）回答；Repowise 的健康分/概览与映射结果不进入验收结论。工具按需使用，索引不可用时用 `rg`、功能映射与阅读代码替代。

- **方案确认前（只读）**：查图谱定位代码/规范/测试、复用与影响面，在方案中写清架构 brief。
- **开发中**：字面检索用 `rg`；功能/CSS 用 `arch-index`；Repowise 可选。
- **改后（建议）**：用图谱复核风险与文档漂移；确定性门禁与测试照常运行。
- **提交后**：Repowise hooks 自动增量更新索引。

图谱相关的说明、规则与配置模板全部归档在本目录；历史版本需要追溯时看 Git 历史。

## 在开发流程中的位置

方案确认后按 [AGENTS.md](../../AGENTS.md) 主流程分支先行；方案确认前只读使用图谱。图谱排障见 [docs/graph/troubleshooting.md](../../docs/graph/troubleshooting.md)。

**图谱索引更新（每次完成需求后）**：在 PR 合并到主分支之前判断并更新涉及的索引（无 PR 的本地任务在提交前后完成；提交后由 hook 自动同步的需核对 `repowise status` 已到最新提交且 `Stale pages 0`）。有全量测试的在全量测试通过后执行；文档类修改在文档检查通过后、提交/合并前执行；若在全量测试前已提交，全量测试后再确认/刷新涉及的索引。只更新实际涉及的索引，都不涉及则跳过并说明。

- **Repowise（`.repowise/`）**：索引代码（代码图/符号索引，部分 file page）与文档（`AGENTS.md`、`docs/`、`tools/graph/` 等 Markdown 生成可检索的文档 section，不是 file page；`tests/fixtures/` 被排除；输出目录剪枝与根 `.repowiseIgnore` 重新包含规则见 [`repowise/README.md`](repowise/README.md)）。代码、测试、脚本、配置或文档改动后运行 `repowise update`（未提交改动加 `--working-tree`；`scripts/git-hooks/` 的 commit/merge/rebase hook 也会自动更新）；`repowise status` 显示有 stale pages 时运行 `repowise update --full`，并用 `repowise status` 确认。`Stale pages 0` 以 HEAD 为基准，不代表未提交文档改动已同步，也不表示文档覆盖完整；未提交时用增量 `repowise update --working-tree` 并核对文档 section 新文案已入索引，用 `node tools/graph/repowise/check-coverage.mjs` 核对文档覆盖（见 [`repowise/README.md`](repowise/README.md)）。
- **arch-index（`.arch-index/`）**：索引功能映射与 CSS/HTML 使用表。改动 `tests/feature-taxonomy.json`、`docs/features/**` 规范（frontmatter/正文路径提及）、夹具 `README`/`root` 布局、单元/集成模块导出时运行 `node tools/graph/arch-index/build.mjs`（必要时 `node tools/graph/arch-index/selftest.mjs`）；普通文档或代码改动不涉及。
- 生成物 `.repowise/`、`.arch-index/` 不入库。

图谱自身还有维护回路：本地索引重建、健康规则/排除项、映射自检。

## 组件地图

| 组件 | 位置 | 作用 |
|---|---|---|
| Repowise 说明 | [`repowise/README.md`](repowise/README.md) | 安装/初始化、排除项、`health-rules.json`、两条查法、CLI 等价、DSH 接入 |
| 文档索引覆盖检查 | [`repowise/check-coverage.mjs`](repowise/check-coverage.mjs) | 校验 tracked Markdown 文档 section 覆盖；需本地索引，不替代 `repowise update` 与确定性门禁 |
| 健康规则种子 | [`repowise/health-rules.json`](repowise/health-rules.json) | 复制到 `.repowise/health-rules.json`；关闭跨进程浏览器测试的两个假阳性指标 |
| DSH 连接器模板 | [`repowise/mcp-server-repowise.example.yml`](repowise/mcp-server-repowise.example.yml) | profile 行 `mcp-server-repowise` 的占位模板（不含本机路径） |
| 轻量功能映射与 CSS 表 | [`arch-index/README.md`](arch-index/README.md) | 确定性功能映射、CSS 类/变量使用表、`source` 反查四件套 |
| 本地索引（不入库） | `.repowise/`、`.arch-index/` | 生成物；换机器可按本文重建 |
| 自动更新 hooks | [`scripts/git-hooks/`](../../scripts/git-hooks/) | commit/merge/rebase 后尝试自动 `repowise update`（仅本地 `.repowise/state.json` 存在且 repowise 可执行时生效；GitHub 合并/拉取后可能滞后，按 [排障文档](../../docs/graph/troubleshooting.md) 手动更新） |
| 文档漂移门禁 | [`tests/check-doc-drift.mjs`](../../tests/check-doc-drift.mjs)、[`.github/workflows/ci.yml`](../../.github/workflows/ci.yml) | 改后检查文档引用是否过期；这是确定性门禁，不是图谱结论 |
| 四件套权威门禁 | [`tests/check-feature-map.mjs`](../../tests/check-feature-map.mjs) | 功能点 ↔ 规范/夹具/单元/集成映射；`arch-index` 只做只读映射辅助 |

## 使用建议

- **方案确认前**：`get_overview` → `search_codebase`/`get_context`/`get_risk`（或 CLI 等价）看全局、复用与影响面；涉及界面查 `node tools/graph/arch-index/css-map.mjs` + `rg`；用 `node tools/graph/arch-index/query.mjs source <path>` 找关联四件套；读规范/夹具/测试后，在方案中写清架构 brief。
- **改后**：hooks 已更新（或 `repowise update`）→ MCP `get_change_risk` / `get_risk(changed_files)`（CLI `risk --full --format json` 只是变更排序载荷，不等价）→ `node tests/check-doc-drift.mjs` 必须通过（只查可解析的 path/link/anchor/command 引用，不查符号与散文真伪）→ `query.mjs source` 找四件套/测试 → 更新规范/文档或说明不涉及 → 跑受影响的测试。每次需求完成后的索引更新范围与时机见本文「图谱索引更新」。
- **两条查法**：
  1. 健康分固定 `scope: "production"`（CLI `repowise health --scope production`）；`get_health` 默认是 `all`，非法 scope 会静默回退到 `all` 并返回 `ignored_arguments`，不能靠默认值或拼错 scope。并跳过十几行薄门面文件（`web/src/islands/export.ts`、`src/http/settings_ui/mod.rs`、`src/http/settings_ui/global/mod.rs`、`src/http/media_files.rs`、`tests/support/harness.mjs`）：它们是转发/再导出/薄封装，churn 与健康分被行数放大。
  2. `query.mjs source <path>` 查不到时，先用 `get_context` 看 callers 找上一层调用它的入口文件/入口集成测试，再对入口反查四件套。例如 `web/src/islands/source-highlight.ts` → `web/src/islands/source.ts` → `node tools/graph/arch-index/query.mjs source web/src/islands/source.ts`。
- **字面检索**仍用 `rg`；Repowise 不解析 CSS、`arch-index` 不做调用图，二者都不替代四件套、测试与确定性门禁。
- **分工边界**：Repowise 负责代码图、符号/调用/依赖、影响面、风险、死代码、git 历史与文档引用漂移；`arch-index` 负责功能四件套映射与 CSS 类/变量使用表；`tests/check-architecture.mjs` 负责架构结构约束；行为与安全边界由 Rust 单测与功能集成负责。

## 初始化 / 重建（新机器）

```bash
# 1) 安装 Repowise（版本固定，CLI 与 MCP 共用）
uv tool install --python 3.12 repowise==0.66.0
repowise telemetry disable

# 2) 写入健康规则种子，再带全部排除项重建索引
mkdir -p .repowise
cp tools/graph/repowise/health-rules.json .repowise/health-rules.json
repowise init --yes --no-prose --no-editor-setup --no-save-key --no-agents --no-claude-md --no-distill-hook \
  --exclude "tests/fixtures/" --exclude "vendor/" --exclude "examples/" --exclude "format-tools/"

# 3) 安装自动更新 hooks（仓库自带的修正版）
bash scripts/install-git-hooks.sh
repowise update

# 4) 重建轻量功能映射（taxonomy/规范/夹具/集成变化后）
node tools/graph/arch-index/build.mjs
```

- **索引刷新耗时（本机实测）**：`repowise update --index-only --defer-docs --working-tree` 约 **76 秒**（734 个文件变更；12,682 节点 / 36,592 边；索引约 188MB），只刷新代码图/死代码/文档漂移并保留文档页 stale；`repowise update --full` 约 5–6 分钟（刷新 165 页，含 health 阶段）。`node tools/graph/arch-index/build.mjs` 约 **0.14 秒**（97 功能、485 产物映射、1359 条提及）。日常增量可在提交后由 hooks 自动更新，或手动 `repowise update`（约 9–45 秒）。
- 自动更新 hooks 还会在合并/拉取后清理 `target/debug`：默认阈值 2048 MB，可用 `MIRADOR_CLEAN_THRESHOLD_MB` 调整；`MIRADOR_NO_AUTO_CLEAN=1` 只关闭清理，不关闭 Repowise 更新（细节见 [`scripts/git-hooks/`](../../scripts/git-hooks/)）。
- 索引重建前若 `.repowise/.commit_health.lock` 残留且 pid 已退出，先删锁再重建。
- 换机只需要 Repowise（可选）+ arch-index 脚本，无需安装任何本地 DSH 插件。
- 仓库根 `.repowiseIgnore` 已入库（`!docs/features/delivery/build/`），`repowise init`/`update` 自动读取，无需额外参数；首次建索引或升级 Repowise 后运行 `node tools/graph/repowise/check-coverage.mjs` 复验文档覆盖（当前 tracked Markdown 116/116、`docs/features` 规范 97/97）。

## 归档边界

- **入库**：`tools/graph/`（本目录，含说明、健康规则/连接器模板与映射脚本）、仓库根 `.repowiseIgnore`、`scripts/git-hooks/`、`tests/check-doc-drift.mjs`、CI 文档漂移 job、`AGENTS.md` 与 `docs/README.md` 的入口。
- **不入库**：`.repowise/` 索引/缓存/锁、`.arch-index/` 生成物、DSH profile 与本机路径；它们由本目录的种子文件与初始化步骤重建。

## 验证

```bash
node tools/graph/arch-index/selftest.mjs             # 映射 + CSS 表自检
node tests/check-doc-links.mjs
node tests/check-doc-drift.mjs
node tests/check-feature-map.mjs
node tools/graph/repowise/check-coverage.mjs     # 文档 section 覆盖（需本地索引；覆盖不足退出 1，环境/调用错误退出 2）
repowise health --scope production --format json
```
