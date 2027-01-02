# mirador 文档

本文件是文档总索引。主流程与人工确认入口见 [AGENTS.md](../AGENTS.md)；各专题按其唯一来源文档维护，其余文档按需阅读。文档只写当前有效状态，过时内容直接删除，追溯看 Git 历史。

| 入口 | 内容 |
|---|---|
| [`features/README.md`](features/README.md) | 唯一功能台账：13 个功能大类、22 个功能小类、97 个功能点；每个功能点链接到规范、夹具、单元测试与集成场景 |
| [`architecture.md`](architecture.md) | 代码结构、分层依赖、共享单一来源、行为边界与非目标 |
| [`testing/README.md`](testing/README.md) | 测试分层、验收准备与验收步骤、按需全量验收、性能压测、环境与 CI |
| [`audit/README.md`](audit/README.md) | 代码/文档规范、收尾审计、PR 前全量审计、智能体分工、人工与 Goal 门禁 |
| [`release/README.md`](release/README.md) | 发版流程、发布前全量审计、`CHANGELOG.md` 更新时机、PR/CI 节奏 |
| [`graph/troubleshooting.md`](graph/troubleshooting.md) | 图谱排障 |
| [`../tools/graph/README.md`](../tools/graph/README.md) | 代码图谱工具：Repowise 与轻量功能映射/CSS 表的用法、初始化与索引更新 |
| [`../tests/README.md`](../tests/README.md) | 功能测试目录约定、集成脚本/夹具/单元测试规则、工程门禁 |
| [`research/2027-01-02-feedback-prototypes/index.html`](research/2027-01-02-feedback-prototypes/index.html) | 2027-01-02 反馈批次已验收原型（打包预检、媒体提示与 Markdown 行定位参考；源码页行号反选原型已随功能移除；不参与产品运行与测试） |
| [`../README.md`](../README.md) | 产品说明、安装运行、设置页与运行单元、交叉编译 |
| [`../AGENTS.md`](../AGENTS.md) | 主流程（方案确认、分支与提交、开发与验收、测试/PR/发布、界面审核、人工确认）与文档入口 |

## 维护规则

1. 方案确认后，改行为先找 [`features/README.md`](features/README.md) 的对应功能点，更新规范、夹具、单元测试、集成场景，再改代码；运行 `node tests/check-feature-map.mjs`。
2. 方案确认后，新增功能点：先更新 [`tests/feature-taxonomy.json`](../tests/feature-taxonomy.json)，补四份产物，再 `node tests/check-feature-map.mjs --write` 重建功能目录；不按日期/版本/Issue 命名。
3. 架构级取舍写进对应功能规范或 [`architecture.md`](architecture.md)。主流程与方案确认只在 `AGENTS.md`；代码/文档规范与审计在 `docs/audit`；发布/PR/CI 与 `CHANGELOG.md` 在 `docs/release`；测试与验收在 `docs/testing`；入口只链接不抄写。
4. 功能目录由脚本生成，不手改；测试规则以 [`tests/README.md`](../tests/README.md) 为准。
