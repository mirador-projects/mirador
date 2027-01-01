# Repowise（架构/影响/文档漂移）

本仓库用 Repowise 作为代码图、历史、风险与文档漂移的主工具，替代 CocoIndex / SCIP / preflight。它**不替代**功能四件套、测试、源码契约与 `tests/run-all.sh` 门禁；字面检索继续用 `rg`，CSS/HTML 使用表与功能反查在 [`tools/graph/arch-index/README.md`](../arch-index/README.md)。

## 安装与初始化（本机）

```bash
uv tool install --python 3.12 repowise==0.66.0   # 固定版本；CLI 与 MCP 共用
repowise telemetry disable
repowise init --yes --no-prose --no-editor-setup --no-save-key --no-agents --no-claude-md --no-distill-hook \
  --exclude "tests/fixtures/" --exclude "docs/testing/evidence/" --exclude "docs/testing/reports/" \
  --exclude "vendor/" --exclude "examples/" --exclude "format-tools/"
repowise hook install                           # --no-editor-setup 会跳过 hooks，需单独装
```

- 生成物 `/.repowise/` 不入库（约 165MB；首次索引约 45 秒，之后 `repowise update` 约 3 秒）。
- 排除项：上面六条 `--exclude` 把夹具（`tests/fixtures/`）、历史证据/报告（`docs/testing/evidence/`、`docs/testing/reports/`）、`vendor/`、`examples/`、`format-tools/` 排除出索引；`init` 会把它们写入 `.repowise/config.yaml` 的 `exclude_patterns`，后续 `repowise update` 沿用。别漏掉任一项，否则夹具与历史证据会把概览和健康分搅成测试噪声、拖慢刷新。
- 健康规则 `.repowise/health-rules.json`（仓库浏览器测试跨进程，Repowise 不接覆盖率时会把正常代码误报成没有测试到达；先关掉两个假阳性指标再重建；入库种子见本目录 [`health-rules.json`](health-rules.json)，重建前复制到 `.repowise/health-rules.json`）：
  ```json
  {"profile":"small-team","disabled_biomarkers":["untested_hotspot","untested_complexity"]}
  ```
  修改 `health-rules.json` 后要重建/更新索引（`repowise init ...` 或 `repowise update`）才生效。
- 重建前检查 `.repowise/.commit_health.lock`：若残留锁的 pid 已退出（例如 `update --full` 超时后），先删除该锁再 `init/update`，不要带着死锁重建。
- 仓库设置 `core.hooksPath=scripts/git-hooks`；Repowise hooks 写入 `scripts/git-hooks/{post-commit,post-merge,post-rewrite}` 并入库。已做两处手工修正，重跑 `init`/`hook install` 后需重新检查：
  1. 不写本机绝对路径：优先 `$HOME/.local/bin/repowise`，其次 `command -v repowise`。
  2. `post-merge` 的 Mirador 清理逻辑已函数化，避免提前 `exit 0` 跳过末尾的 Repowise 更新块。
- 提交、合并/拉取、rebase 后 hooks 后台自动更新；未提交改动期间 `doc-drift --check` 直接读工作树，其余查询若提示索引过期，按需运行 `repowise update`。

## DSH 接入（直连，不需要本地插件或配置包）

本机 DSH `0.4.1-alpha.1` 用内置 **Plugins → 连接器 → 添加 MCP 服务器** 直连 Repowise；当前 profile 中的行是 `mcp-server-repowise`，**没有** `@local/dsh-repowise-mcp` 之类的配置包，也没有自写 MCP 实现。

- 名称：`repowise`（因此工具名是 `mcp__repowise__*`）
- 连接方式：本地命令
- 启动命令：`/Users/hpy/.local/bin/repowise`（换机改成本机 `$HOME/.local/bin/repowise`）
- 参数按行：`mcp`、`<仓库绝对路径>`、`--transport`、`stdio`、`--tools`、`standard`
- 环境变量：`REPOWISE_TELEMETRY_DISABLED=1`、`REPOWISE_OFFLINE=1`（可选；关闭遥测/联网）
- 工作目录留空；保存时确认“运行本地命令”，可用页面上的“测试连接”确认（当前返回 10 个工具）。profile 行模板见本目录 [`mcp-server-repowise.example.yml`](mcp-server-repowise.example.yml)（占位路径，不含本机绝对路径）

`--tools standard` 才有 `get_overview`/`get_risk`/`get_health`/`get_change_risk`/`get_dead_code`；`get_context`/`get_risk` 是硬门禁必需。MCP 工具在**新会话**中生效；刚切换后当前会话没有 `mcp__repowise__*` 时重开新会话即可。
- **MCP 工具没出现时**：先看连接器页面“测试连接”是否成功、以及 Host 是否有常驻 `repowise mcp` 子进程（如 `pgrep -fl 'repowise mcp'`）。测试连接成功但无常驻子进程，说明活实例已退出或重连预算耗尽（旧插件移除、索引更新/超时等都可能触发）。在连接器页关闭再启用 `repowise`（或 `plugin_manager` 对 `include:mcp-server-repowise` 先 `set_plugin enabled:false` 再 `true`）重建该行；子进程恢复后新会话即拿到工具。
- 改文件前的强制门禁：`tools/graph/arch-guard/`（见该目录 README）。它按会话记住 `get_context`/`get_risk` 以及成功的命令行 `repowise context`/`repowise risk --target` 查过的路径；未覆盖的写文件会被拒绝；提交后自动重置；`ask_user_question` 说明阻塞可豁免。

## 日常用法（AI）

- **改前**：`get_overview` → `search_codebase`/`get_context`（含 callers/references/doc_drift）→ `get_risk`/`risk --target` 找复用、边界与影响；涉及界面时查 `tools/graph/arch-index/css-map.mjs`（16 个 CSS 类选择器与 `--*` 变量）+ `rg`；改源码前用 `node tools/graph/arch-index/query.mjs source <path>` 找关联功能与四个产物；写 brief。
- **改后**：hooks 已更新（或 `repowise update`）→ `get_change_risk`/`get_risk(changed_files)` → `doc-drift` 与 `get_context(..., include=["doc_drift"])` 反查相关规范 → `node tools/graph/arch-index/query.mjs source <path>` 找四件套/集成测试 → `dev-fast.sh`/测试 → 验收。
- **文档**：`repowise doc-drift --check` 读工作树（path/link/anchor/command，无需索引；退出 1 即失败）；`doc-drift --kind symbol` 需要索引与完整历史。示例/历史路径用 `<!-- repowise-drift-ignore -->` 或基线；真实过期引用必须修复。
- **证据规则**：现状结论以 Repowise 查询/代码行/测试结果为准；规范与 `docs/architecture.md` 是意图与验收，不是运行时证据；冲突先读代码/跑测试再修。`doc-drift` 只校验可解析引用，不证明散文为真；不做周期人工审计。

### 两条查法（避免误判）

- **健康分固定 `production`**：`get_health` 传 `scope: "production"`（CLI `repowise health --scope production`，单文件加 `--file <path>`）。`all` 会混入测试、工具与薄门面；结果里跳过这些十几行薄门面：`web/src/islands/export.ts`、`src/server/settings_ui.rs`、`src/server/settings_ui/global.rs`、`src/server/media_files.rs`、`tests/support/harness.mjs`——它们是转发/再导出/薄封装，churn 与健康分被行数放大，不代表真实实现。
- **`query.mjs source` 查不到时先找上一层入口**：先用 `get_context` 看 callers 找调用它的入口文件（或入口集成测试），再对入口反查四件套。例如 `web/src/islands/source-highlight.ts` 无直接命中（`query.mjs source` 退出 2），callers 为 `web/src/islands/source.ts` 与 `web/src/islands/source-softwrap.ts`；对入口 `source.ts` 反查得到 PLG-06/PLG-09、SRC-02/03/04、UI-07，对入口集成 `tests/integration/source/view.mjs` 反查得到 SRC-01..04。详见 [`tools/graph/arch-index/README.md`](../arch-index/README.md)。

### 命令行等价与 guard 覆盖

- 常用等价：`repowise context <path> [<path>...]`（位置参数即 targets）≈ `get_context`；`repowise risk --target <path>`（`-t`，可重复）≈ `get_risk`；`repowise health --scope production [--file <path>]` ≈ `get_health(scope: "production")`；改后复核用 `repowise risk --full --format json`（不带 REVSPEC，评未提交变更）≈ `get_change_risk`。
- arch-guard 对成功的命令行查询同样记录覆盖：仅成功的前台 `bash` 执行（`exitCode === 0`、未超时/中止）才记录；内置识别 `repowise`（含绝对路径、`env`/`sudo`/`bash -c` 包装与命令链，嵌套最多 4 层），无需配置开关。`repowise context <targets...>` 取位置参数 targets；`repowise risk --target`/`-t <path>` 与 `--changed-file <path>` 都记录，**裸 `repowise risk`（只评分变更、无显式路径）不授予覆盖，必须带 `--target`/`-t`**；无有效目标不记录。归一化与 MCP 完全一致：`path::Symbol` 取 path、`module:`/`package:` 取路径前缀、`component:`/`change:` 忽略、相对 workspace 根解析、目录覆盖其下文件、工作区外忽略。失败、后台执行不记录；`git commit` 成功后与 MCP 查询一样重置。细节以 [`tools/graph/arch-guard/README.md`](../arch-guard/README.md) 为准。

验证命令（仓库根执行，结果见行内注释）：

```bash
repowise health --scope production --format json                            # scope=production
repowise health --scope production --file web/src/islands/export.ts --format json
repowise context web/src/islands/source-highlight.ts                        # callers: source.ts / source-softwrap.ts
node tools/graph/arch-index/query.mjs source web/src/islands/source-highlight.ts  # 退出 2（无直接命中）
node tools/graph/arch-index/query.mjs source web/src/islands/source.ts            # 6 个功能点
node tools/graph/arch-index/query.mjs source tests/integration/source/view.mjs    # SRC-01..04
repowise risk --target web/src/islands/source.ts                            # CLI 等价（guard 记录覆盖）
```

## 边界

- AGPL-3.0-or-later；本地工具使用。
- 不解析 CSS；无 `.mjs` 集成测试到 Rust 源码的语法边（由 `tools/graph/arch-index` 的功能映射连接）。
- 生成的架构/健康/风险结论是证据与线索，不是最终判断；`impacted-tests` 无覆盖率时只是推断；`next` 可能把浏览器集成测试标成“无测试到达”。
- 当前只在本机验证；换机按本节安装 Repowise、在 Connectors 直连 MCP，并安装 hooks 与 guard（见 `tools/graph/arch-guard/README.md`）。MCP 由 DSH Connectors 直接管理，没有本地 MCP 配置包。
