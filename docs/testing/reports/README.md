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
| 2026-12-28 | 多根模式：根模型/CLI/迁移、前缀路由与跨根隔离、目录选择页、设置页根列表（RUN-11/SEC-10/BRW-09/UI-13/SET-11） | [2026-12-28-multi-root.md](2026-12-28-multi-root.md) | [evidence/2026-12-28/multi-root/](../evidence/2026-12-28/multi-root/) |
| 2026-12-28 | 顶栏「实例信息」增加「目录」行（当前根名称；UI-01） | [2026-12-28-instance-info-directory.md](2026-12-28-instance-info-directory.md) | [evidence/2026-12-28/instance-root-name/](../evidence/2026-12-28/instance-root-name/) |
| 2026-12-28 | 导航岛目录默认收起（文档级会话状态：SPA 换页保持、刷新后收起、不读写 localStorage；BRW-08/BRW-09） | [2026-12-28-nav-default-collapsed.md](2026-12-28-nav-default-collapsed.md) | [evidence/2026-12-28/nav-default-collapsed/](../evidence/2026-12-28/nav-default-collapsed/) |
| 2026-12-28 | 移除配置迁移脚本（旧 `root` 失败改为手动改为 `[roots]` 提示）+ `--from` 多根覆盖本地实例验证 | [2026-12-28-remove-migration-script.md](2026-12-28-remove-migration-script.md) | [evidence/2026-12-28/remove-migration-script/](../evidence/2026-12-28/remove-migration-script/) |
| 2026-12-28 | 根内首页回根目录 + 顶栏「返回目录页」按钮（`/` 仅作选择页入口；移除 `homeHref`/`data-home-href`；移动端多根顶栏不换行） | [2026-12-28-root-home-and-roots-entry.md](2026-12-28-root-home-and-roots-entry.md) | [evidence/2026-12-28/root-home-and-roots-entry/](../evidence/2026-12-28/root-home-and-roots-entry/) |
| 2026-12-28 | 顶栏主页按钮 hover 提示 + `house` 图标（`data-tip="返回首页"` 左对齐 tooltip；错误页/空态仍 `home`；UI 子集 63 图标） | [2026-12-28-home-button-tooltip-icon.md](2026-12-28-home-button-tooltip-icon.md) | [evidence/2026-12-28/home-button-tooltip-icon/](../evidence/2026-12-28/home-button-tooltip-icon/) |
| 2026-12-28 | 用户测试反馈第一批修复（移动导出父子菜单、导出原生滚动、设置链接 HTTP、`.repo` INI 高亮、主岛阴影统一） | [2026-12-28-tester-feedback-batch1.md](2026-12-28-tester-feedback-batch1.md) | [evidence/2026-12-28/tester-feedback-batch1/](../evidence/2026-12-28/tester-feedback-batch1/) |
| 2026-12-28 | 用户测试反馈第二批修复（顶栏文件名/手机完整名、手机目录排序、上传组件一格一值互斥、压缩包提示与缓存帮助；2026-12-29 实测修正：更多菜单重绑后可见、排序改为点「完成」生效） | [2026-12-28-tester-feedback-batch2.md](2026-12-28-tester-feedback-batch2.md) | [evidence/2026-12-28/tester-feedback-batch2/](../evidence/2026-12-28/tester-feedback-batch2/) |
| 2026-12-29 | 顶栏「运行信息」+ 全局设置保存时格式化器身份校验（9 格全验、流式进度、多错误列表与定位、保存中焦点） | [2026-12-29-format-validation-and-running-info.md](2026-12-29-format-validation-and-running-info.md) | [evidence/2026-12-29/format-validation-and-running-info/](../evidence/2026-12-29/format-validation-and-running-info/) |
| 2026-12-29 | 全量审计整改 Wave 1：断言诊断参数、等待/停止协议、BRW-08+UI-03 flaky、HOVER_DELAY 契约、format_route 拆出（routing↔content 解环） | [2026-12-29-remediation-wave1.md](2026-12-29-remediation-wave1.md) | [evidence/2026-12-29/remediation-wave1/](../evidence/2026-12-29/remediation-wave1/) |
| 2026-12-29 | 全量审计整改 Wave 2：6 域测试/夹具/规范真实化（+609 断言）+ 架构并行 A1/A2/A3a/A5a/A6a/A6b/A6c | [2026-12-29-remediation-wave2.md](2026-12-29-remediation-wave2.md) | [evidence/2026-12-29/remediation-wave2/](../evidence/2026-12-29/remediation-wave2/) |
| 2026-12-29 | 全量审计整改 Wave 3：已知缺陷 D1–D8/D12 修复 + 设置进程失败清理 + 探测预算 5s（Rust 604；10240 断言；契约 471；分支行 1595） | [2026-12-29-remediation-wave3.md](2026-12-29-remediation-wave3.md) | [evidence/2026-12-29/remediation-wave3/](../evidence/2026-12-29/remediation-wave3/) |
| 2026-12-29 | 全量审计整改 Wave 4：后端/前端/测试基础设施架构收口 + D13/A-03 + 自动化列门禁（Rust 620；10370 断言；契约 64；分支行 1604） | [2026-12-29-remediation-wave4.md](2026-12-29-remediation-wave4.md) | [evidence/2026-12-29/remediation-wave4/](../evidence/2026-12-29/remediation-wave4/) |
| 2026-12-30 | 全量审计整改最终验收：8 域独立复审闭环 + 复审 14 条新 P2 修复 + 故障注入 + 连续两轮全量（Rust 621；10401 断言；契约 67；分支行 1605；文档链接 2540） | [2026-12-30-remediation-final.md](2026-12-30-remediation-final.md) | [evidence/2026-12-30/final-acceptance/](../evidence/2026-12-30/final-acceptance/) |
| 2026-12-30 | 旧共享 `plugins.toml [plugins]` 表改为静默忽略（移除 D13 忽略诊断与专门检测；旧表不生效、不写回、下次保存清理；Rust 621；10401 断言；契约 67；分支行 1605） | [2026-12-30-legacy-plugins-silent-ignore.md](2026-12-30-legacy-plugins-silent-ignore.md) | [evidence/2026-12-30/legacy-plugins-silent-ignore/](../evidence/2026-12-30/legacy-plugins-silent-ignore/) |
| 2026-12-30 | `settings-link --host` 与 `0.0.0.0` 输出 IPv4（运行单元/设置页 LAN 链接/无 IPv4 失败；运行单元与全局设置页；Rust 626；10446 断言；契约 67；分支行 1612） | [2026-12-30-settings-lan-ipv4.md](2026-12-30-settings-lan-ipv4.md) | [evidence/2026-12-30/settings-lan-ipv4/](../evidence/2026-12-30/settings-lan-ipv4/) |
| 2026-12-30 | 移除设置页「已保存待重启」卡 + 旧设计语义审计（save-only 只写配置；确认清单/TLS 未生效说明保留；自动端口回显与 host「当前命令行值」列为遗留；Rust 626；10444 断言；契约 67；分支行 1612；文档链接 2595） | [2026-12-30-settings-pending-removal.md](2026-12-30-settings-pending-removal.md) | [evidence/2026-12-30/settings-pending-removal/](../evidence/2026-12-30/settings-pending-removal/) |
| 2026-12-30 | 运行单元取消 `port=0` 自动端口 + 设置页监听范围单选组/自定义地址（端口 1–65535、0 与已存 `port=0` 报错；`host_choice` 三选一 + 条件输入；Rust 626 passed / 0 failed / 1 ignored；10471 断言；契约 67；分支行 1618；文档链接 2626） | [2026-12-30-run-port-and-host-control.md](2026-12-30-run-port-and-host-control.md) | [evidence/2026-12-30/settings-host-port-cleanup/](../evidence/2026-12-30/settings-host-port-cleanup/) |
| 2026-12-30 | 运行单元设置页动态状态与文件唯一来源（停止态可打开/只保存；设置进程不监听主锁；`restart_code` 防误重启；TLS「当前监听」状态行移除；Rust 628 passed / 0 failed / 1 ignored；10517 断言；契约 67；分支行 1628） | [2026-12-30-settings-offline-lifecycle.md](2026-12-30-settings-offline-lifecycle.md) | [evidence/2026-12-30/settings-offline-lifecycle/](../evidence/2026-12-30/settings-offline-lifecycle/) |
| 2026-12-30 | 设置页字体层级重设计（方案 B：24/22/18/14/13/12；卡片/分组标题 18/600、卡片行标签 14、路径 13 等宽、帮助正文/事实值 14、次要信息 12；SET-05 新增真实浏览器字号断言；Rust 628 passed / 0 failed / 1 ignored；10520 断言；契约 67；分支行 1629） | [2026-12-30-settings-typography.md](2026-12-30-settings-typography.md) | [evidence/2026-12-30/settings-typography/](../evidence/2026-12-30/settings-typography/) |
| 2026-12-30 | PR #288 CI 修复：PLG-09 失败根因为 `source` 岛 `when: visible` 异步挂载、`clickFormat` 早于处理器绑定；`clickFormat` 先等 `window.__miradorIslands.mounted.includes('source')`（plugins 910/0；CI 重跑全绿；Rust 628；10520 断言；分支行 1629） | [2026-12-30-pr-ci-fixes.md](2026-12-30-pr-ci-fixes.md) | [evidence/2026-12-30/pr-ci-fixes/](../evidence/2026-12-30/pr-ci-fixes/) |
| 2026-12-31 | 全局搜索 Issue #284（BRW-10 服务端+前端+浏览器集成）+ 索引工具链与开发流程提速（Rust 645/1 ignored；94 features / 10621 assertions；契约 69；分支行 1660；文档链接 2782；全量 198s/3 jobs（Markdown 内容行定位到源码页调整后最终复跑；首轮 191s；见报告第 8 节）；索引流程复盘修正见报告第 7 节） | [2026-12-31-global-search.md](2026-12-31-global-search.md) | [evidence/2026-12-30/global-search/](../evidence/2026-12-30/global-search/) |
| 2026-12-31 | 全局搜索分页（BRW-10 每页 50 命中文件；无状态不透明游标 `hasMore`/`nextCursor`、`invalid_cursor`、每页独立 5000 文件/3000ms 预算续扫；前端滚到底自动加载 + 固定 footer「加载更多」与加载中/失败重试/到底、摘要三态、焦点/选择/滚动保持、0 条+hasMore 续取；旧 partial 文案退休；`perf-search` 分页基准；`run-feature` 日志刷写修复与 `preflight --no-ccc`；Rust 650 passed / 0 failed / 1 ignored；94 features / 10656 assertions；契约 69；分支行 1663；全量 200s/3 jobs） | [2026-12-31-global-search-pagination.md](2026-12-31-global-search-pagination.md) | [evidence/2026-12-31/global-search-pagination/](../evidence/2026-12-31/global-search-pagination/) |
| 2026-12-31 | 全局搜索分页交互调整（用户复核：去掉「加载更多」按钮只靠滚动加载、去掉「N 行」徽标、匹配行默认 3 行 +「展开全部/收起」（后端最多 200 行）、文件头→父目录页/内容行→源码页行；证据 `final/` 9 张/14 检查；`RUN-09` 暂停窗口断言竞态修复；Rust 651 passed / 0 failed / 1 ignored；94 features / 10,660 assertions；契约 69；分支行 1663；文档链接 2895；全量 192s/3 jobs；见报告 §7） | [2026-12-31-global-search-pagination.md](2026-12-31-global-search-pagination.md) | [evidence/2026-12-31/global-search-pagination/final/](../evidence/2026-12-31/global-search-pagination/final/) |

## 报告格式

每份报告至少包含：

1. 范围与用户需求；
2. 功能大类/功能小点或变更点及对应测试；
3. 环境（Rust、Node、浏览器、OS）；
4. 命令与结果（单元、集成、工程门禁、全量）；
5. 截图/GIF 证据索引；
6. 已知边界、未覆盖项与后续建议。
