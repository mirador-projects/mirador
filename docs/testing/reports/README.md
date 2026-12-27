# 验收报告索引

每次功能/fix 全量测试通过后，按 [`docs/testing/README.md`](../README.md) 记录截图/GIF 证据并写一份日期报告；纯文档改动可只跑文档检查。

| 日期 | 主题 | 报告 | 证据 |
|---|---|---|---|
| 2026-12-26 | 功能维度重建 + instances 排版 + 工具链对齐 | [2026-12-26-feature-rebuild.md](2026-12-26-feature-rebuild.md) | [evidence/2026-12-26/](../evidence/2026-12-26/) |
| 2026-12-26 | 高/中高严重度修复批次（SEC-06 / SET / ARC-06 / EXP-05 / RUN-05/09） | [2026-12-26-fix-batch.md](2026-12-26-fix-batch.md) | [evidence/2026-12-26/fix-batch/](../evidence/2026-12-26/fix-batch/) |
| 2026-12-27 | 简化：移除 Trust / 安全级别 / safe / HTML 第二 origin / 归档 Trust 双策略 | [2026-12-27-simplify-trust-removal.md](2026-12-27-simplify-trust-removal.md) | [evidence/2026-12-27/simplify/](../evidence/2026-12-27/simplify/) |
| 2026-12-27 | 真实大文件用例补齐 + 7z 预算错误修复 | [2026-12-27-real-large-cases.md](2026-12-27-real-large-cases.md) | [evidence/2026-12-27/real-large/](../evidence/2026-12-27/real-large/) |
| 2026-12-27 | UI-07：文件夹打包下载 120 秒超时用例 + 全量偶发失败修复 | [2026-12-27-ui-07-folder-zip-timeout.md](2026-12-27-ui-07-folder-zip-timeout.md) | [evidence/2026-12-27/ui-07-zip-timeout/](../evidence/2026-12-27/ui-07-zip-timeout/) |
| 2026-12-27 | Markdown 表格列宽规则与共享运行时（预览/离线 HTML/离线包/PDF/PNG） | [2026-12-27-table-width.md](2026-12-27-table-width.md) | [evidence/2026-12-27/table-width/](../evidence/2026-12-27/table-width/) |
| 2026-12-27 | 移除全文搜索（保留主岛页内查找） | [2026-12-27-remove-search.md](2026-12-27-remove-search.md) | [evidence/2026-12-27/remove-search/](../evidence/2026-12-27/remove-search/) |
| 2026-12-27 | 单元测试去耦、显式环境注入与静态契约治理 | [2026-12-27-unit-test-decoupling.md](2026-12-27-unit-test-decoupling.md) | [evidence/2026-12-27/unit-test-decoupling/](../evidence/2026-12-27/unit-test-decoupling/) |

## 报告格式

每份报告至少包含：

1. 范围与用户需求；
2. 功能大类/功能小点或变更点及对应测试；
3. 环境（Rust、Node、浏览器、OS）；
4. 命令与结果（单元、集成、工程门禁、全量）；
5. 截图/GIF 证据索引；
6. 已知边界、未覆盖项与后续建议。
