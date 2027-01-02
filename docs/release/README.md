# 发版、PR 与发布前审计

本文件是 PR/CI 节奏、发版流程、发布前全量审计与 `CHANGELOG.md` 更新时机的唯一来源。主流程见 [AGENTS.md](../../AGENTS.md)；PR 前全量审计与代码/文档规范见 [docs/audit/README.md](../audit/README.md)；测试与验收见 [docs/testing/README.md](../testing/README.md)；工具链与 CI 矩阵见 [DLV-02](../features/delivery/build/DLV-02.md)。

## CHANGELOG.md 与计数更新时机

- **只在发布批量或用户明确要求时更新**；普通 PR 不更新 `CHANGELOG.md`，也不改全量计数。
- 发布批量：随 release PR 一次更新版本号、`CHANGELOG.md` 与全量计数（功能点/断言/Rust 测试/分支行/文档链接）；历史批次保留当时数值。
- 用户明确要求更新时：随对应 PR 一次准备好；之后不要在同一 PR 追加无关的纯文档/计数提交。
- 验收通过前默认不写 `CHANGELOG.md`；发布批量或用户明确要求随对应 PR 准备的除外（按本文件规则执行）；全量验收与门禁结果只写验收说明或提交信息。

## 发布前全量审计（硬性）

在发布阶段开始前（发 release PR / 打 tag / 发布前）完成，覆盖**本次发布全部改动**：

- **范围**：上次发布 tag 之后（或本次待发布）的全部提交与需求；逐项核对需求与边界完成情况、收尾审计与失败/复跑记录、规范/文档/`CHANGELOG.md` 同步、全量测试与门禁结果、图谱索引（Repowise/arch-index）已更新到最新、工作树 clean。
- **执行者**：独立子智能体执行（发布批次大时优先）或自行逐项核对，不得省略；发布 PR 可在 push/开 PR 前把「PR 前全量审计」范围扩到本次待发布全部改动，一轮同时满足两门，否则两门分别执行。
- **结论与修复**：结论写入发布 PR/发布说明；发现问题回开发阶段修复，重新跑全量测试与全量审计，清零后才能进入发布阶段。

## 发版流程

- 累计一组 feature/fix 后，用户明确要求发布时发 release PR：更新版本号、`CHANGELOG.md`（发布前完成上述审计）。
- 合并后打 annotated tag，tag 必须与 `Cargo.toml` 版本一致；Release workflow 构建目标、生成 `SHA256SUMS` 并使用 GitHub 生成式 release notes 发布（目标与流程细节见 DLV-02）。
- 发布能力与环境准备只在对应文档维护；AGENTS 不复制版本号、工具路径或 CI 矩阵。

## PR / CI 节奏（方案确认后，仅在用户明确要求时）

- 方案确认后，需求先建 Issue；分支按「分支先行」命名并从最新 `main` 创建；PR 描述写 `Closes #N`、受影响功能点与测试映射、验收准备与 PR 前全量审计结论。
- 一轮交付的代码/测试修复、规范/夹具、按本文件规则更新的 `CHANGELOG.md`/计数与按需的 `AGENTS.md` 必须在本地一次准备完成：代码类改动先跑 `MIRADOR_USER_ACCEPTED=1 bash tests/run-all.sh` 与 `node tests/check-doc-links.mjs`，文档类修改按 [docs/audit/README.md](../audit/README.md)「文档类修改」只跑文档检查；随后在待推送的最终提交（将作为 PR head）上完成 PR 前全量审计，审计修复、测试复跑与文档/计数更新全部在 push 前收口；通过后只做一次 push，让 PR 最终 head 只触发一轮 CI。
- CI 失败时：修复、失败/根因/复跑记录与计数更新放进**同一个 commit** 再 push；若修复改变 PR 的代码/测试/文档内容，重新跑受影响的全量测试/文档检查并重做 PR 前全量审计；不要先推修复、等 CI 绿后再追加文档/计数 commit。
- 若旧 head 的 CI 仍在运行：尽快把包含最终修复与文档的 commit 推上去，利用 `.github/workflows/ci.yml` 的 `concurrency: cancel-in-progress: true` 取消旧 run，只保留最终 head 一轮。
- 合并时机：最终 head 全绿后立即 squash 合并；本仓库未开启 auto-merge，需要自行等绿，但不要在 PR 上追加无关的纯文档 commit。若代码已合并后确实只需补文档，另开 docs-only PR；合并前按 [tools/graph/README.md](../../tools/graph/README.md)「图谱索引更新」确认并更新涉及索引。
- 不要用跳过/禁用必需检查（如 `[skip ci]`）、绕过门禁或单纯重试来省时间；失败根因必须修复并留记录。
