# 图谱（Repowise + 轻量映射 + DSH 写入守卫）

图谱是本仓库开发流程的**底座 + 门禁**：它不是六步流程之外单独的一步，而是贯穿需求分析 → 方案确认 → 开发验证 → 验收门 → 提交的支撑层。

- **改前**：查图谱，定位代码/规范/测试、复用与影响面，写架构 brief。
- **写时**：`arch-guard` 要求本会话已查过将写入的路径；否则拒绝写入。
- **改后**：用图谱复核新增风险/健康分、文档漂移、关联四件套与测试。
- **提交后**：Repowise hooks 自动增量更新图谱；守卫覆盖重置。

图谱相关的说明、规则与配置模板全部归档在本目录；旧的图谱工具目录已移除，需要追溯时看 Git 历史。

## 在开发流程中的位置

```text
六步开发流程                         图谱在这里
1 需求分析    ── 查图谱：overview / context / risk + source + css-map
2 方案确认    ── 用图谱写架构 brief（影响面、复用、需要同步的文档）
3 开发验证    ── 写前守卫（查过图才放行）；改后 get_change_risk / doc-drift / 四件套反查
4 验收门      ── 交付图谱复核与测试结果，等用户验收
5 提交        ── commit 后 hooks 自动更新图谱
6 发布/全量   ── 按需；图谱不参与发布动作
```

图谱自身还有维护回路：本地索引重建、健康规则/排除项、守卫测试与插件升级。

## 组件地图

| 组件 | 位置 | 作用 |
|---|---|---|
| Repowise 说明 | [`repowise/README.md`](repowise/README.md) | 安装/初始化、排除项、`health-rules.json`、两条查法、CLI 等价、MCP 排障 |
| 健康规则种子 | [`repowise/health-rules.json`](repowise/health-rules.json) | 复制到 `.repowise/health-rules.json`；关闭跨进程浏览器测试的两个假阳性指标 |
| DSH 连接器模板 | [`repowise/mcp-server-repowise.example.yml`](repowise/mcp-server-repowise.example.yml) | profile 行 `mcp-server-repowise` 的占位模板（不含本机路径） |
| DSH 写入守卫 | [`arch-guard/README.md`](arch-guard/README.md) | 插件源码/测试/安装与升级；写文件前强制先查后写 |
| 轻量功能映射与 CSS 表 | [`arch-index/README.md`](arch-index/README.md) | 确定性功能映射、CSS 类/变量使用表、`source` 反查四件套 |
| 本地索引（不入库） | `.repowise/`、`.arch-index/` | 生成物；换机器可按本文重建 |
| 自动更新 hooks | [`scripts/git-hooks/`](../../scripts/git-hooks/) | commit/merge/rebase 后自动 `repowise update` |
| 文档漂移门禁 | [`tests/check-doc-drift.mjs`](../../tests/check-doc-drift.mjs)、[`.github/workflows/ci.yml`](../../.github/workflows/ci.yml) | 改后检查文档引用是否过期 |
| 四件套权威门禁 | [`tests/check-feature-map.mjs`](../../tests/check-feature-map.mjs) | 功能点 ↔ 规范/夹具/单元/集成映射；`arch-index` 只做只读映射辅助 |

## 核心规则（必须遵守）

- **改前**：`get_overview` → `search_codebase`/`get_context`/`get_risk`（或 CLI 等价）看全局、复用与影响面；涉及界面查 `node tools/graph/arch-index/css-map.mjs` + `rg`；用 `node tools/graph/arch-index/query.mjs source <path>` 找关联四件套；读规范/夹具/测试后写架构 brief。
- **写时门禁**：写文件前，本会话必须已用 `mcp__repowise__get_context` / `mcp__repowise__get_risk`，或带 `--format json` / `--full` 的成功命令行 `repowise context <path>` / `repowise risk --target <path>` 查过对应路径，**且返回结果确认该目标已解析**；目录/模块 target 覆盖其下文件，`path::Symbol` 只记 path。查询成功但目标不存在、`resolved:false`、被 exclude 且未返回条目、或 stdout 不是完整 JSON 时不会记录覆盖；被 `exclude_patterns` 排除的 `tests/fixtures/**` 与 private path（`.repowise/**`）在显式查询并收到对应 error 后计为覆盖例外（改夹具前先查夹具路径；详见 [`arch-guard/README.md`](arch-guard/README.md)）。否则 `write` / `edit` / `apply_patch` 及可识别 shell 写仓命令被 `arch-guard` 拒绝。工具/索引不可用时用 `ask_user_question` 说明阻塞原因并等待，不得绕过。已查路径在会话内保留，**`git commit` 成功后自动重置**；不按用户消息重置。
  - **迁移命令例外**：工作树干净（`git status --porcelain --untracked-files=normal` 为空，含已暂存/未暂存/未跟踪改动）时，`git switch` 与 `git cherry-pick` 直接放行、不要求路径覆盖；脏工作树返回 `ARCH_GUARD_DIRTY_WORKTREE` 并提示清理/提交或提问豁免，探针失败按不干净处理（fail closed）。这只放宽这两条命令；`git checkout <branch>`、`merge`、`rebase`、`reset --hard`、`clean`、`stash` 等仍拒绝，同一命令里的其他写目标仍需覆盖。细节见 [`arch-guard/README.md`](arch-guard/README.md)。
- **改后**：hooks 已更新（或 `repowise update`）→ MCP `get_change_risk` / `get_risk(changed_files)`（CLI `risk --full --format json` 只是变更排序载荷，不等价）→ `doc-drift`（`node tests/check-doc-drift.mjs` 必须通过；只查可解析的 path/link/anchor/command 引用，不查符号与散文真伪）→ `query.mjs source` 找四件套/测试 → 更新规范/文档或说明不涉及 → 跑受影响的测试。
- **两条查法**：
  1. 健康分固定 `scope: "production"`（CLI `repowise health --scope production`）；`get_health` 默认是 `all`，非法 scope 会静默回退到 `all` 并返回 `ignored_arguments`，不能靠默认值或拼错 scope。并跳过十几行薄门面文件（`web/src/islands/export.ts`、`src/server/settings_ui.rs`、`src/server/settings_ui/global.rs`、`src/server/media_files.rs`、`tests/support/harness.mjs`）：它们是转发/再导出/薄封装，churn 与健康分被行数放大。
  2. `query.mjs source <path>` 查不到时，先用 `get_context` 看 callers 找上一层调用它的入口文件/入口集成测试，再对入口反查四件套。例如 `web/src/islands/source-highlight.ts` → `web/src/islands/source.ts` → `node tools/graph/arch-index/query.mjs source web/src/islands/source.ts`。
- **字面检索**仍用 `rg`；Repowise 不解析 CSS、`arch-index` 不做调用图，二者都不替代四件套、测试与 `tests/run-all.sh`。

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

- DSH 守卫：用 `plugin_manager` 安装（`target` 指向本仓库 `tools/graph/arch-guard` 绝对路径）或在 DSH **Plugins → 添加插件** 选择该目录；需要 DSH `^0.4.1-alpha.1`。
- Repowise MCP：在 DSH **Plugins → 连接器 → 添加 MCP 服务器** 按 [`repowise/README.md`](repowise/README.md) 填写，或参考 [`mcp-server-repowise.example.yml`](repowise/mcp-server-repowise.example.yml)。MCP 工具在新会话生效。
- 索引重建前若 `.repowise/.commit_health.lock` 残留且 pid 已退出，先删锁再重建。

## 排障

- **新会话没有 `mcp__repowise__*`**：先看连接器页“测试连接”是否返回 10 个工具、Host 是否有常驻 `repowise mcp` 子进程（`pgrep -fl 'repowise mcp'`）。测试成功但无常驻进程说明活实例已退出或重连预算耗尽；在连接器页关闭再启用 `repowise`（或 `plugin_manager` 对 `include:mcp-server-repowise` 先禁用再启用）重建该行，然后新开会话。
- **健康规则不生效**：确认 `.repowise/health-rules.json` 已写入；修改后重新 `repowise init` 或 `repowise update`。
- **索引滞后 / Full upgrade 卡住**：提交/合并后 hooks 自动更新；提示 stale 或 `Full upgrade: running` 时手动 `repowise update --full`（无模型调用；2027-01-01 实测 331.7 秒/约 5 分 34 秒，`repowise update` 实测约 8.9–45 秒，不是旧文档的 3 秒）。结束后用 `repowise status` 确认 `Stale pages 0` 且不再 running。
- **工具误判**：`get_context` 默认不含 callers/references，需要时传 `include`；`include: ["decisions"]` 无效；`search_codebase` 语义检索不可用（mock embedder），中文自然语言可能空；`get_answer` 无模型时只给 `best_guesses`；`get_dead_code` 的 low 条目有假阳性；`setup` 长期 open 是覆盖率/forge 账号未接，不影响门禁。详见 [`repowise/README.md`](repowise/README.md)。
- **守卫与 selftest 门禁**：`node --test tools/graph/arch-guard/test/*.test.mjs` 与 `node tools/graph/arch-index/selftest.mjs` 已接入 `tests/run-all.sh` 与 CI `test` job（Ubuntu + Windows）。更多细节见 [`repowise/README.md`](repowise/README.md) 与 [`arch-guard/README.md`](arch-guard/README.md)。

## 归档边界

- **入库**：`tools/graph/`（本目录，含说明、规则/连接器模板、守卫源码与测试、映射脚本）、`scripts/git-hooks/`、`tests/check-doc-drift.mjs`、CI 文档漂移 job、`AGENTS.md` 与 `docs/README.md` 的入口。
- **不入库**：`.repowise/` 索引/缓存/锁、`.arch-index/` 生成物、DSH profile 与本机路径；它们由本目录的种子文件与初始化步骤重建。
- 历史说明与旧工具不再保留副本；Git 历史可追溯。

## 验证

```bash
node --test tools/graph/arch-guard/test/*.test.mjs   # 守卫逻辑与 Host 接线
node tools/graph/arch-index/selftest.mjs             # 映射 + CSS 表自检
node tests/check-doc-links.mjs
node tests/check-doc-drift.mjs
node tests/check-feature-map.mjs
repowise health --scope production --format json
```
