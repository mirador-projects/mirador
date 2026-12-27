# 测试与验收

功能验收按「功能大类 → 功能小类 → 功能点」组织；功能树、规范与测试映射的唯一入口是 [`docs/features/README.md`](../features/README.md)，测试结构、场景约定与夹具规则见 [`tests/README.md`](../../tests/README.md)。

## 分层

| 层级 | 入口 | 覆盖 |
|---|---|---|
| Rust 单元/契约 | `tests/unit_<category>.rs` → `tests/unit/<category>/<subcategory>.rs` | 纯函数、类型、解析、编码、配置、渲染、插件宿主、静态契约 |
| 功能集成 | `tests/integration/<category>/<subcategory>.mjs` | 真实二进制、真实配置目录、真实 PTY/HTTP/浏览器、真实 Worker/行定位/导出等 |
| 工程门禁 | `tests/run-all.sh` 与 CI | typecheck、fmt、clippy、cargo test、功能追踪、文档链接、CSS/JS 基线、代码规模、依赖审计、基线探针、性能、产物冒烟 |

每个功能点必须有：规范 `docs/features/<category>/<subcategory>/<ID>.md`、夹具 `tests/fixtures/<category>/<subcategory>/<ID>/`、单元模块、集成场景。`node tests/check-feature-map.mjs` 会校验四者一一对应并生成功能目录。

## 运行

```bash
node tests/run-feature.mjs --list        # 查看全部功能点
node tests/run-feature.mjs RUN-10        # 单个功能
node tests/run-feature.mjs runtime/ops   # 单个小类
cargo test --test unit_runtime           # 单一大类单元测试
node tests/check-feature-map.mjs         # 功能追踪
bash tests/run-all.sh                    # 本地全量验收
node tests/visual-story.mjs --out docs/testing/evidence/<YYYY-MM-DD>/<主题>  # 代表性页面/终端截图证据
```

`bash tests/run-all.sh` 在实时输出到终端的同时，把完整日志写入固定的 `.logs/run-all.log`；`.logs/` 已在 `.gitignore` 中排除，验收日志不进入 Git，也不需要复制到证据目录。需要改路径时可设置 `MIRADOR_RUN_ALL_LOG`。

CI 在 PR 上运行 Linux/Windows；Linux 跑浏览器/PTY 集成与全部门禁，Windows 跑 Rust 测试、类型检查与构建。PR 不跑 macOS，macOS 由本地与 Release 构建覆盖；最低 Rust 1.93、固定 Chromium 111/109/105、依赖审计各自是独立 job。

## 全量后的证据与报告

每次功能/fix 全量通过后，用真实浏览器/自动化对本次改动做截图对比；截图无法体现交互/动画时录 GIF。证据放 `docs/testing/evidence/<YYYY-MM-DD>/`，报告放 `docs/testing/reports/<YYYY-MM-DD>-<主题>.md`，并登记到 [`docs/testing/reports/README.md`](reports/README.md)。报告写清：范围、环境（Rust/Node/Chrome/OS）、功能点与测试映射、命令结果、截图/动图索引、已知边界与未覆盖项。

本轮（2026-12-26 功能维度重建 + instances 排版 + 工具链对齐）的报告与证据：

- 报告：[`reports/2026-12-26-feature-rebuild.md`](reports/2026-12-26-feature-rebuild.md)
- 证据：[`evidence/2026-12-26/`](evidence/2026-12-26/)

2026-12-26 后续修复批次（第二 origin 隐藏项、配置备份/容错/0600、归档离线导出、全局保存回滚、重启请求清理）：

- 报告：[`reports/2026-12-26-fix-batch.md`](reports/2026-12-26-fix-batch.md)
- 证据：[`evidence/2026-12-26/fix-batch/`](evidence/2026-12-26/fix-batch/)

2026-12-27 简化批次（移除 Workspace Trust、安全级别、`--safe`、HTML 第二 origin、归档 Trust 双策略；归档链接统一根内边界；设置页/全局页移除对应字段与 Trust 列表；ready 文件原子写入修复）：

- 报告：[`reports/2026-12-27-simplify-trust-removal.md`](reports/2026-12-27-simplify-trust-removal.md)
- 证据：[`evidence/2026-12-27/simplify/`](evidence/2026-12-27/simplify/)

2026-12-27 真实大文件用例批次（PLG-06 真实大 Rust 源 + 真实 rustfmt；ARC-03/06 真实多 MB ZIP/tar.gz、大条目、大文件夹打包、真实大 7z；修复 7z 预算错误分类）：

- 报告：[`reports/2026-12-27-real-large-cases.md`](reports/2026-12-27-real-large-cases.md)
- 证据：[`evidence/2026-12-27/real-large/`](evidence/2026-12-27/real-large/)

2026-12-27 UI-07 文件夹打包下载超时用例 + 全量偶发失败修复（把真实 120000ms 计时器在测试中缩短为 300ms 并挂起 `prepare`；验证错误态文案/关闭/Esc；真实值由单元静态断言固定；同时修复 `browserDownload` 取错 Chrome 组件下载文件与 UI-05 长 TOC 点击时序偶发；不改生产代码）：

- 报告：[`reports/2026-12-27-ui-07-folder-zip-timeout.md`](reports/2026-12-27-ui-07-folder-zip-timeout.md)
- 证据：[`evidence/2026-12-27/ui-07-zip-timeout/`](evidence/2026-12-27/ui-07-zip-timeout/)

2026-12-27 Markdown 表格列宽规则与共享运行时（96px 保底 / 320px 换行阈值；短列不换行、长列分剩余宽度并折行；表格铺满正文，实际总宽超正文才横向滚动；同步预览、离线 HTML、离线包、PDF 与 PNG；表格样式/列宽脚本/打印规则集中共用）：

- 报告：[`reports/2026-12-27-table-width.md`](reports/2026-12-27-table-width.md)
- 证据：[`evidence/2026-12-27/table-width/`](evidence/2026-12-27/table-width/)

2026-12-27 移除全文搜索（保留主岛页内查找；删除 `/search`、顶栏搜索入口、搜索设置/CLI/插件与相关规范/夹具/测试；文档/源码页的 `#find-open` 查找面板保留；`/search` 回到普通文件路径，旧设置键忽略并丢弃）：

- 报告：[`reports/2026-12-27-remove-search.md`](reports/2026-12-27-remove-search.md)
- 证据：[`evidence/2026-12-27/remove-search/`](evidence/2026-12-27/remove-search/)

2026-12-27 单元测试去耦、显式环境注入与静态契约治理（生产侧配置/PATH 显式注入、settings/plugins/设置页测试去环境耦合、SET-04/SEC-09/BRW-05 收口、plugins 超级测试拆分与去重、跨平台 392 项源码契约脚本；含生产代码改动，行为不变）：

- 报告：[`reports/2026-12-27-unit-test-decoupling.md`](reports/2026-12-27-unit-test-decoupling.md)
- 证据：[`evidence/2026-12-27/unit-test-decoupling/`](evidence/2026-12-27/unit-test-decoupling/)

## 旧文档与旧测试

本轮的旧文档（历史 ADR、研究、发布说明、旧手册/参考/报告/证据）与旧测试（按模块聚合的浏览器套件、golden、旧 Rust 集成测试、源码内嵌旧测试、旧夹具）已在新规范、新夹具、新单元测试与新集成测试全部通过后删除；Git 历史保留追溯。当前仓库只保留新功能台账与工程门禁所需的文档；不再维护旧编号和旧测试命令。
