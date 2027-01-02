# AGENTS.md —— mirador 改动指南

`mirador` 是单文件、离线、零外部请求的只读目录/工作区浏览服务器。本文件只保留主流程与文档入口；细节按需阅读对应文档。

## 文档入口

| 文档 | 内容 |
|---|---|
| [docs/README.md](docs/README.md) | 全部文档索引 |
| [docs/architecture.md](docs/architecture.md) | 架构、分层、共享单一来源、行为边界 |
| [docs/features/README.md](docs/features/README.md) | 功能台账；每个功能点四件套 |
| [tests/README.md](tests/README.md) | 测试与夹具约定、运行命令、工程门禁 |
| [docs/testing/README.md](docs/testing/README.md) | 测试分层、验收准备与验收步骤、压测、环境与 CI |
| [docs/audit/README.md](docs/audit/README.md) | 代码/文档规范、收尾审计、PR 前全量审计、人工门禁 |
| [docs/release/README.md](docs/release/README.md) | 发版流程、发布前全量审计、CHANGELOG 时机、PR/CI |
| [tools/graph/README.md](tools/graph/README.md) | 图谱工具用法与索引更新 |
| [docs/graph/troubleshooting.md](docs/graph/troubleshooting.md) | 图谱排障 |
| [README.md](README.md) | 产品说明 |

## 主流程

**方案确认门（任何文件改动前）**

1. 先只读分析：先按 [tools/graph/README.md](tools/graph/README.md) 做只读影响检查（Repowise、功能映射/CSS 使用表；索引不可用时用 `rg`/阅读代码），扫出关联点：相关功能点/规范、代码落点、测试与夹具、共享模块与跨层契约、相邻功能与文档；再读 [docs/architecture.md](docs/architecture.md) 与对应的 [docs/features/](docs/features/README.md) 规范，用简明语言给出方案：目的与用户可见变化、做什么/不做什么、改动范围、取舍与风险、边界、验证方式；分析产出写明关联点、待确认问题与边界清单；只改用户点名的范围，发现相邻问题先报告、不顺手扩展；架构 brief 写清关联模块、复用取舍、是否抽公共/跨模块、影响与需同步文档、明确不做；有多个方案或需要拍板时给编号选项。
2. 用当前环境的提问/确认功能给出明确选项，等待用户确认；当前环境无法使用提问功能时退回普通对话文字询问并等待明确回复。
3. 用户确认前不建分支、不改文件、不跑会改状态的命令、不提交。只有用户明确说“直接做/不用确认”，或对同一已确认方案直接续做时，才可跳过重复确认；方案/边界变化重新确认。
4. 开头直接给结论或方案，不做例行需求复述；只在有歧义时问缺失点。用户只问原因或可行性时只回答，不自动开发。

**分支与提交**

- 方案确认后，动手前从最新 `main` 新建分支（`feat/`、`fix/`、`docs/`、`refactor/`、`style/`、`test/`、`chore/`、`release/`）。
- 达到可验证状态即可本地提交；一个需求可多次 commit，不逐次等待验收确认。
- 只提交本次范围；提交信息用中文 + `feat:`/`fix:`/`docs:`/`refactor:`/`style:`/`test:`/`chore:` 前缀，正文写清改动、边界、定向验证结果与收尾审计结论（性能敏感附压测数据）。
- 只本地 commit，不 push、不开 PR、不打 tag、不发 Release，除非用户明确要求。提交后工作树 clean；只读任务不改文件、不暂存或提交，结束时保持开始时的既有工作树状态。

**开发与验收**

- 边界、实现与测试按方案执行；代码/文档标准见 [docs/audit/README.md](docs/audit/README.md)，测试与夹具见 [docs/testing/README.md](docs/testing/README.md) 与 [tests/README.md](tests/README.md)。
- 开发与局部验证后先做收尾审计（见 [docs/audit/README.md](docs/audit/README.md)），再完成验收准备：测试夹具 + 用户验收步骤（见 [docs/testing/README.md](docs/testing/README.md)），随验收说明交付。
- 验收阶段硬停：交付改动、收尾审计结论、验收准备、边界/非目标与未覆盖项；验收准备不齐不得进入验收。用户验收通过或明确要求前，不运行全量测试、不生成证据/报告、不 push/开 PR/合并/发布；也不得用自动续跑机制越过（见 [docs/audit/README.md](docs/audit/README.md)）。
- 用户验收提出修改：已确认方案内的修正，修复并重新收尾审计后可继续本地提交；涉及方案或边界变化，先重新确认方案。

**测试、PR 与发布**

- 测试阶段按 [docs/testing/README.md](docs/testing/README.md)；通过后、push/提 PR 前完成 PR 前全量审计。
- PR 前全量审计（最高级别）：由未参与实现的独立子智能体只读执行，覆盖本 PR 全部改动及影响面，逐项 PASS/FAIL、任一 FAIL 阻断；结论写入 PR 描述。细则见 [docs/audit/README.md](docs/audit/README.md)。
- push、PR、合并与发布按 [docs/release/README.md](docs/release/README.md)：PR 前审计通过且用户明确要求才 push/开 PR；CI 全绿后 squash 合并。
- 发布前按 [docs/release/README.md](docs/release/README.md) 完成发布前全量审计；发版流程与 `CHANGELOG.md` 更新时机统一见该文档。
- 文档类改动只跑文档检查，不跑全量测试；规则见 [docs/audit/README.md](docs/audit/README.md)「文档类修改」。
- 需求完成后按 [tools/graph/README.md](tools/graph/README.md) 判断并更新图谱索引；排障见 [docs/graph/troubleshooting.md](docs/graph/troubleshooting.md)。

**界面审核**

- 新增页面、区块/布局、控件或交互变更：先给原型图（含关键状态）交用户审核，通过后再落代码；不得用实现后的截图代替原型审核；与界面文案同时触发时一起提交原型与文案清单。纯视觉微调（颜色、间距、字号、圆角、阴影、图标等，不改变布局结构/控件/交互）免原型，直接列改动点。
- 界面文案改动仍先提交逐项清单（位置、原文、新文或删除项）给用户审核，通过后再落代码。

**人工确认**

- 方案确认、界面文案/页面原型审核、验收、全量测试、push/PR/合并、发布等需要用户确认的节点必须停下等待，用当前环境的提问/确认功能给出选项；人工确认与自动续跑约定见 [docs/audit/README.md](docs/audit/README.md)。
