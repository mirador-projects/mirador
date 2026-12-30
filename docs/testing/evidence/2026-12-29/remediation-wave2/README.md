# 2026-12-29 全量审计整改 Wave 2 + 架构并行成果证据

对应报告：[`docs/testing/reports/2026-12-29-remediation-wave2.md`](../../../reports/2026-12-29-remediation-wave2.md)。

- [`run-all-1-summary.txt`](run-all-1-summary.txt)：合流后第一次 `bash tests/run-all.sh` 摘要（`ALL LOCAL CHECKS PASSED`；93 features / 10211 assertions；Rust 598 passed / 0 failed / 1 ignored；源码契约 471；分支行 1594；生产 170 文件 / 测试 270 文件 / 生产函数 2275；登记本报告/证据后文档链接 2438）。
- [`run-all-2-summary.txt`](run-all-2-summary.txt)：合流后第二次 `bash tests/run-all.sh` 摘要（同样 `ALL LOCAL CHECKS PASSED`；93 features / 10211 assertions；文档链接 2438）。
- [`domain-reports/`](domain-reports/)：6 个功能域 Wave 2 详细修复记录（runtime-delivery、content、security-browse、archives-media-export、settings-plugins、ui）。
- [`architecture-logs/`](architecture-logs/)：架构并行工作流日志（A1 服务端边界、A2 配置 overlay、A3a 路径策略、A5a 格式化器清单/环境、A6a settings-session 拆分、A6b island 事件、A6c 导航判定）。
- 详细命令/断言/失败复跑记录见各域报告；本目录仅保存合流全量与分域证据，不保存临时配置目录/构建产物。
