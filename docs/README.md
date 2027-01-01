# mirador 文档

当前文档保留四块：功能台账、架构说明、图谱、测试与验收。历史 ADR、研究笔记、旧手册、旧发布说明和旧验收报告已在本轮功能维度重建后移除；需要追溯时看 Git 历史。

| 入口 | 内容 |
|---|---|
| [`features/README.md`](features/README.md) | 唯一功能台账：13 个功能大类、22 个功能小类、96 个功能点；每个功能点链接到规范、夹具、单元测试与集成场景 |
| [`architecture.md`](architecture.md) | 当前代码结构、运行单元/配置、服务器与安全边界、内容管线、插件与格式化、测试体系 |
| [`testing/README.md`](testing/README.md) | 测试分层、运行命令、按需全量验收、性能压测与历史证据/报告存档 |
| [`../tools/graph/README.md`](../tools/graph/README.md) | **图谱**：Repowise、轻量功能映射/CSS 表、DSH 写入守卫；开发流程位置、初始化/重建、两条查法、配置模板与排障 |
| [`../tests/README.md`](../tests/README.md) | 功能测试目录约定、集成脚本/夹具/单元测试规则、工程门禁 |
| [`../README.md`](../README.md) | 产品说明、安装运行、设置页与运行单元、交叉编译 |
| [`../AGENTS.md`](../AGENTS.md) | 标准开发流程（先复述理解、需求分析、方案确认、验收门、每要求一次提交、按需全量）、功能点四份产物、跨切面硬约束与代码地图 |

## 维护规则

1. 改行为先找 [`features/README.md`](features/README.md) 的对应功能点，更新规范、夹具、单元测试、集成场景，再改代码；运行 `node tests/check-feature-map.mjs`。
2. 新增功能点：先更新 [`tests/feature-taxonomy.json`](../tests/feature-taxonomy.json)，补四份产物，再 `node tests/check-feature-map.mjs --write` 重建功能目录；不按日期/版本/Issue 命名。
3. 架构级取舍写进对应功能规范或 [`architecture.md`](architecture.md)，不再维护历史 ADR 目录；旧编号与旧文档链接不要恢复。
4. 流程按 [`AGENTS.md`](../AGENTS.md)：**先复述理解（强制，长期生效）** → 需求分析（关联点/人话解释/待确认问题/边界清单）→ 方案确认（含原型/文案）→ 开发与局部验证 → 验收门（等用户验收）→ 每个要求一次 commit（不 push）；全量测试、截图证据、报告、CHANGELOG 与全量计数按需（用户要求或发布前）。纯文档改动至少运行 `node tests/check-doc-links.mjs` 与 `node tests/check-feature-map.mjs`。
5. 图谱（Repowise + 轻量映射 + 写入守卫）的说明、规则与模板统一在 [`tools/graph/`](../tools/graph/README.md)，不要在多处复制或保留旧工具目录。
6. 功能目录由脚本生成，不手改；测试规则以 [`tests/README.md`](../tests/README.md) 为准。
