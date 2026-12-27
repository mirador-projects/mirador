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
| 2026-12-27 | 前端应用壳、客户端路由、首访加载与可插拔能力改造（移除无 JS；UI-12/PLG/UI/BRW/ARC 同步） | [2026-12-27-frontend-app-capabilities.md](2026-12-27-frontend-app-capabilities.md) | [evidence/2026-12-27/frontend-app-capabilities/](../evidence/2026-12-27/frontend-app-capabilities/) |
| 2026-12-27 | 全站导航媒体文件接入媒体岛（导航 `media` 字段、查看器复用/临时挂载、修饰键与能力关闭回退） | [2026-12-27-nav-media-preview.md](2026-12-27-nav-media-preview.md) | [evidence/2026-12-27/nav-media-preview/](../evidence/2026-12-27/nav-media-preview/) |
| 2026-12-27 | 媒体查看器工具栏：网页全屏改用独立图标 `open_in_full`（适应窗口保留 `fit_screen`；重建 UI 图标子集） | [2026-12-27-media-toolbar-icons.md](2026-12-27-media-toolbar-icons.md) | [evidence/2026-12-27/media-toolbar-icons/](../evidence/2026-12-27/media-toolbar-icons/) |
| 2026-12-27 | 移除内置功能开关、仅保留格式化器可选（内置功能常开、媒体查看器全局单例、设置页两组） | [2026-12-27-remove-builtin-switches.md](2026-12-27-remove-builtin-switches.md) | [evidence/2026-12-27/remove-builtin-switches/](../evidence/2026-12-27/remove-builtin-switches/) |
| 2026-12-27 | 岛运行时收敛与清单契约（共享挂载器、懒挂载/取消、未知岛名诊断、注册表交叉校验、重复断言收敛） | [2026-12-27-island-runtime-contract.md](2026-12-27-island-runtime-contract.md) | [evidence/2026-12-27/island-runtime-contract/](../evidence/2026-12-27/island-runtime-contract/) |
| 2026-12-27 | 岛运行时 P2：archive 显式页面标记 + export 拆分（facade + standalone/confirm/render/menu） | [2026-12-27-island-runtime-p2.md](2026-12-27-island-runtime-p2.md) | [evidence/2026-12-27/island-runtime-p2/](../evidence/2026-12-27/island-runtime-p2/) |
| 2026-12-27 | 构建脚本格式化与特殊文件名高亮修复（JS/TS 尾逗号内容门、build.mjs 回归、.gitignore/.gitmodules/Cargo.lock 映射） | [2026-12-27-format-highlight-fixes.md](2026-12-27-format-highlight-fixes.md) | [evidence/2026-12-27/format-highlight-fixes/](../evidence/2026-12-27/format-highlight-fixes/) |
| 2026-12-27 | 统一文件类型元数据（标签/高亮/图标/文本判定单一登记表）与内容保持门结构（共享尾逗号分析、按家族等价规则、5 组候选） | [2026-12-27-file-type-registry-content-gate.md](2026-12-27-file-type-registry-content-gate.md) | [evidence/2026-12-27/file-type-registry-content-gate/](../evidence/2026-12-27/file-type-registry-content-gate/) |
| 2026-12-27 | 默认全显示与导航一致性（移除隐藏/SKIP/.DS_Store 过滤；链接/特殊文件导航与列表一致；git gc；架构与性能分析） | [2026-12-27-default-show-all-navigation.md](2026-12-27-default-show-all-navigation.md) | [evidence/2026-12-27/default-show-all-nav/](../evidence/2026-12-27/default-show-all-nav/) |
| 2026-12-28 | PLG-07 系统格式化器瞬态启动失败修复（Linux ETXTBSY 重试 + 定向测试） | [2026-12-28-plg07-startup-retry.md](2026-12-28-plg07-startup-retry.md) | [evidence/2026-12-28/plg07-startup-retry/](../evidence/2026-12-28/plg07-startup-retry/) |

## 报告格式

每份报告至少包含：

1. 范围与用户需求；
2. 功能大类/功能小点或变更点及对应测试；
3. 环境（Rust、Node、浏览器、OS）；
4. 命令与结果（单元、集成、工程门禁、全量）；
5. 截图/GIF 证据索引；
6. 已知边界、未覆盖项与后续建议。
