# Repowise（架构/影响/文档漂移）

本仓库用 Repowise 作为代码图、历史、风险与文档漂移的主工具，替代 CocoIndex / SCIP / preflight。它**不替代**功能四件套、测试、源码契约与 `tests/run-all.sh` 门禁；字面检索继续用 `rg`，CSS/HTML 使用表与功能反查在 [`tools/arch-index/README.md`](../arch-index/README.md)。

## 安装与初始化（本机）

```bash
uv tool install --python 3.12 repowise==0.66.0   # 固定版本；CLI 与 MCP 共用
repowise telemetry disable
repowise init --yes --no-prose --no-editor-setup --no-save-key --no-agents --no-claude-md --no-distill-hook
repowise hook install                           # --no-editor-setup 会跳过 hooks，需单独装
```

- 生成物 `/.repowise/` 不入库（约 170MB；首次索引约 1 分钟，之后 `repowise update` 约 3 秒）。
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
- 工作目录留空；保存时确认“运行本地命令”，可用页面上的“测试连接”确认（当前返回 10 个工具）

`--tools standard` 才有 `get_overview`/`get_risk`/`get_health`/`get_change_risk`/`get_dead_code`；`get_context`/`get_risk` 是硬门禁必需。MCP 工具在**新会话**中生效；刚切换后当前会话没有 `mcp__repowise__*` 时重开新会话即可。
- 改文件前的强制门禁：`tools/dsh-arch-guard/`（见该目录 README）。它按会话记住 `get_context`/`get_risk` 查过的路径；未覆盖的写文件会被拒绝；提交后自动重置；`ask_user_question` 说明阻塞可豁免。

## 日常用法（AI）

- **改前**：`get_overview` → `search_codebase`/`get_context`（含 callers/references/doc_drift）→ `get_risk`/`risk --target` 找复用、边界与影响；涉及界面时查 `tools/arch-index/css-map.mjs`（16 个 CSS 类选择器与 `--*` 变量）+ `rg`；改源码前用 `node tools/arch-index/query.mjs source <path>` 找关联功能与四个产物；写 brief。
- **改后**：hooks 已更新（或 `repowise update`）→ `get_change_risk`/`get_risk(changed_files)` → `doc-drift` 与 `get_context(..., include=["doc_drift"])` 反查相关规范 → `node tools/arch-index/query.mjs source <path>` 找四件套/集成测试 → `dev-fast.sh`/测试 → 验收。
- **文档**：`repowise doc-drift --check` 读工作树（path/link/anchor/command，无需索引；退出 1 即失败）；`doc-drift --kind symbol` 需要索引与完整历史。示例/历史路径用 `<!-- repowise-drift-ignore -->` 或基线；真实过期引用必须修复。
- **证据规则**：现状结论以 Repowise 查询/代码行/测试结果为准；规范与 `docs/architecture.md` 是意图与验收，不是运行时证据；冲突先读代码/跑测试再修。`doc-drift` 只校验可解析引用，不证明散文为真；不做周期人工审计。

## 边界

- AGPL-3.0-or-later；本地工具使用。
- 不解析 CSS；无 `.mjs` 集成测试到 Rust 源码的语法边（由 `tools/arch-index` 的功能映射连接）。
- 生成的架构/健康/风险结论是证据与线索，不是最终判断；`impacted-tests` 无覆盖率时只是推断；`next` 可能把浏览器集成测试标成“无测试到达”。
- 当前只在本机验证；换机按本节安装 Repowise、在 Connectors 直连 MCP，并安装 hooks 与 guard（见 `tools/dsh-arch-guard/README.md`）。MCP 由 DSH Connectors 直接管理，没有本地 MCP 配置包。
