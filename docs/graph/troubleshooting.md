# 图谱排障

图谱工具用法与索引更新见 [tools/graph/README.md](../../tools/graph/README.md)；Repowise 安装、连接与工具语义见 [tools/graph/repowise/README.md](../../tools/graph/repowise/README.md)；arch-index 见 [tools/graph/arch-index/README.md](../../tools/graph/arch-index/README.md)。

- **新会话没有 `mcp__repowise__*`**：先看连接器页“测试连接”是否返回 10 个工具、Host 是否有常驻 `repowise mcp` 子进程（`pgrep -fl 'repowise mcp'`）。测试成功但无常驻进程说明活实例已退出或重连预算耗尽；在连接器页关闭再启用 `repowise`（或 `plugin_manager` 对 `include:mcp-server-repowise` 先禁用再启用）重建该行，然后新开会话。
- **健康规则不生效**：确认 `.repowise/health-rules.json` 已写入；修改后重新 `repowise init` 或 `repowise update`。
- **索引滞后 / Full upgrade 卡住**：提交/合并后 hooks 尝试自动更新（仅本地 `.repowise/state.json` 存在且 repowise 可执行时生效；GitHub 合并/拉取后可能滞后，按 `repowise status`/`doctor` 实际状态判断）；提示 stale 或 `Full upgrade: running` 时手动 `repowise update --full`（无模型调用；耗时随仓库与机器变化），结束后用 `repowise status` 确认 `Stale pages` 为 0 且不再 running；若仍有 stale 继续处理。
- **文档未入索引 / 覆盖不足**：运行 `node tools/graph/repowise/check-coverage.mjs` 列出缺失文档与 `index_status`（`live_file_without_index_record` 表示文件存在但未入索引）；确认仓库根 `.repowiseIgnore` 存在且含 `!docs/features/delivery/build/`（原因见 [`repowise/README.md`](../../tools/graph/repowise/README.md)），提交后运行 `repowise update`。`repowise status` 的 `Stale pages 0` 不表示文档覆盖完整；升级 Repowise 后也要复验。
- **工具误判**：`get_context` 默认不含 callers/references，需要时传 `include`；`include: ["decisions"]` 无效；`search_codebase` 语义检索不可用（mock embedder），中文自然语言可能空；`get_answer` 无模型时只给 `best_guesses`；`get_dead_code` 的 low 条目有假阳性；`setup` 长期 open 是覆盖率/forge 账号未接，不影响更新与 `doc-drift`。详见 [`repowise/README.md`](../../tools/graph/repowise/README.md)。
- **映射自检**：`node tools/graph/arch-index/selftest.mjs` 已接入 `tests/run-all.sh` 与 CI `test` job（Ubuntu + Windows）。
- **DSH 连接器**：在 DSH **Plugins → 连接器 → 添加 MCP 服务器** 按 [`repowise/README.md`](../../tools/graph/repowise/README.md) 填写，或参考 [`mcp-server-repowise.example.yml`](../../tools/graph/repowise/mcp-server-repowise.example.yml)；MCP 工具在新会话生效。

环境与安装细节（工具版本、本机路径、连接器参数）统一在 [tools/graph/repowise/README.md](../../tools/graph/repowise/README.md)，不在主流程文档复制。
