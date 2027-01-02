# mirador 文档

当前文档入口如下（四类正文：功能台账、架构说明、代码图谱工具、测试与验收；另列入测试、产品、已验收原型与改动指南入口）。历史 ADR、研究笔记、旧手册、旧发布说明、旧报告/证据和旧测试/夹具已删除，需要追溯时看 Git 历史；用户审核通过并保留的原型入口列在下表。文档只描述当前有效状态：过时、被替代或不再成立的说明与副本直接删除，不保留旧链接/旧路径。

| 入口 | 内容 |
|---|---|
| [`features/README.md`](features/README.md) | 唯一功能台账：13 个功能大类、22 个功能小类、97 个功能点；每个功能点链接到规范、夹具、单元测试与集成场景 |
| [`architecture.md`](architecture.md) | 当前代码结构：Rust 五层（core/domain/runtime/http/composition）与前端分层（contracts/format/global-search/shell/islands/ui）、运行单元与配置、安全与内容管线、共享单一来源、行为边界/非目标、测试体系 |
| [`testing/README.md`](testing/README.md) | 测试分层、运行命令、按需全量验收与性能压测说明 |
| [`../tools/graph/README.md`](../tools/graph/README.md) | **代码图谱工具**：Repowise（代码图/影响面/风险/死代码/文档引用漂移）与轻量功能映射/CSS 表；工具定位、开发流程位置、初始化/重建、两条查法、配置模板与排障 |
| [`../tests/README.md`](../tests/README.md) | 功能测试目录约定、集成脚本/夹具/单元测试规则、工程门禁 |
| [`research/2027-01-02-feedback-prototypes/index.html`](research/2027-01-02-feedback-prototypes/index.html) | 2027-01-02 反馈批次已验收原型（文件夹打包预检确认、媒体不支持/失败提示、源码行号反选与 Markdown 现状；含状态/深色切换与重拍截图），不参与产品运行与测试 |
| [`../README.md`](../README.md) | 产品说明、安装运行、设置页与运行单元、交叉编译 |
| [`../AGENTS.md`](../AGENTS.md) | 标准开发流程（分支先行、先复述理解、需求分析、方案确认、开发与局部验证、收尾审计、提交（开发阶段可随时）、验收准备、验收、按需全量、PR 前全量审计、提 PR、发布前全量审计、发布、智能体分工、代码与文档规范、文档类修改、图谱索引更新）、功能点四份产物、跨切面硬约束与代码地图 |

## 维护规则

1. 改行为先找 [`features/README.md`](features/README.md) 的对应功能点，更新规范、夹具、单元测试、集成场景，再改代码；运行 `node tests/check-feature-map.mjs`。
2. 新增功能点：先更新 [`tests/feature-taxonomy.json`](../tests/feature-taxonomy.json)，补四份产物，再 `node tests/check-feature-map.mjs --write` 重建功能目录；不按日期/版本/Issue 命名。
3. 架构级取舍写进对应功能规范或 [`architecture.md`](architecture.md)，不再维护历史 ADR 目录；旧编号与旧文档链接不要恢复。
4. 流程按 [`AGENTS.md`](../AGENTS.md)：**动手改文件前先按「分支先行」从最新 `main` 建分支；先复述理解** → **开发阶段**：需求分析（关联点/人话解释/待确认问题/边界清单）→ 方案确认（含界面/文案审核）→ 开发与局部验证 → 收尾审计（按实际状态自行分配处理：子智能体或自行核对；按「代码与文档规范（审计基准）」核对）→ 可随时 commit（不 push；不逐次等待用户“执行/验收”确认）→ **验收准备**（测试夹具 + 用户验收步骤）→ **验收阶段**（等用户验收）→ **测试阶段**（用户验收通过/明确要求后跑全量测试）→ **PR 前全量审计**（最高级别、独立子智能体、覆盖本 PR 全部改动；文档类修改在文档检查通过后同样执行）→ **提 PR/合并**（按用户明确要求）→ **发布前全量审计**（覆盖本次发布全部改动）→ **发布阶段**（按需）。提交后保持 **clean** 状态（过时信息与临时产物不保留，工作树无未提交改动）；只读任务不改动既有工作树。需要用户决定时停下确认：需求歧义/边界变化、界面文案与原型审核、无法实现/越界、验收、全量测试、push/PR/合并、发布。代码规范、文档规范与审计判据见 AGENTS.md「代码与文档规范（审计基准）」。文档类修改（所有 `*.md`、`docs/` 与 `tests/fixtures/**` 夹具数据）不跑全量测试，整篇通读、去重并删除过时信息，只跑文档检查（`node tests/check-doc-links.mjs`、`node tests/check-doc-consistency.mjs`、`node tests/check-feature-map.mjs`、`node tests/check-doc-drift.mjs`）、走 CI docs-only，并同样通过 PR 前全量审计中的文档核对；每次需求完成后在 PR 合并前（无 PR 的本地任务在提交前后）按「图谱索引更新」判断并刷新涉及的 Repowise / arch-index。全量测试、截图证据、报告、CHANGELOG 与全量计数按需（用户要求或发布前）；默认不留截图/证据/报告，历史存档已删除（追溯看 Git 历史）。
5. 代码图谱工具（Repowise + 轻量映射）的说明、规则与模板统一在 [`tools/graph/`](../tools/graph/README.md)，不要在多处复制或保留旧工具目录。图谱工具只作开发辅助，不是架构门禁或验收依据。
6. 功能目录由脚本生成，不手改；测试规则以 [`tests/README.md`](../tests/README.md) 为准。
