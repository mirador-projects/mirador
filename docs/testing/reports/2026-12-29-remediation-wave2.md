# 2026-12-29 全量审计整改 Wave 2：6 域测试/夹具/规范真实化 + 架构并行收口（第一批）

## 1. 范围与用户需求

延续 2026-12-29 全量审计（8 份报告、165 条 finding）与用户要求“完整修复、修复后再次审核直到问题清零、架构问题不能排在最后”。Wave 1 已完成测试基础设施/flaky/架构第一刀；本轮包含：

1. **Wave 2（6 个功能域并行）**：空壳/恒真/弱断言、死分支、关键覆盖缺口、夹具 README/内容、规范矩阵/验证映射/矛盾项的真实化；不改生产行为（已知缺陷留 Wave 3）。
2. **架构并行（A1/A2/A3a/A5a/A6a/A6b/A6c）**：服务端模块边界与循环依赖、配置 overlay 单一来源、路径安全策略、格式化器清单/环境、settings-session 拆分、island 事件常量、导航拦截/加载判定单一化；全部行为保持。
3. 合流全量验证与证据登记。

仍未完成（后续 Wave 3–5）：D1–D15 已知缺陷修复（含 SET-04/SET-10/SET-06 等）、SB-04/D8、F-03/F-17、A3b/A4/A5b/A6d/A7 架构、最终独立复审。

## 2. 分域修复结果（Wave 2）

| 域 | 关闭 finding | 主要结果 | 该域测试结果 |
|---|---|---|---|
| runtime + delivery | F-01..F-06、F-08..F-10、F-12..F-22、F-25（21 条；F-07 规范侧已校准、F-11/23/24 留 Wave 4） | RUN-09 主锁失效/SIGKILL 设置进程退出、`--from` 损坏/旧格式残留、旧运行记录清理、RUN-10 边界/COLUMNS、多根+TLS 顺序、DLV-01 第 10 产物 `tablelayout.js`、DLV-05 失败处理/隔离、RUN-04 恒真单测替换；夹具/规范过期修正 | `unit_runtime` 85、`unit_delivery` 16；RUN-01..11 1433；DLV-01/02/03 102、DLV-05 35 全过 |
| content（MD/SRC/ENC） | F-01..F-13（13 条） | CRLF 夹具真实 CRLF + `.gitattributes -text` + 字节断言；编码夹具 binary 保护迁到新路径；MD-06/MD-01/MD-05 弱断言与清空阈值；TOC 自动 id/hash/滚动；SRC-04 文档页查找/trim/busy/拖动；MD-03 alt 规范修正；未用夹具清理 | 集成 1952（1777→1952，+175）；unit_markdown 74 / unit_source 16 / unit_encoding 18 |
| security + browse | SB-01..SB-03、SB-05..SB-09（8 条；SB-04/D8、SB-10 留 Wave 3/4） | BRW-03 不可读根按启动失败断言并删死 403 分支；BRW-01 真实浏览器 app-shell + `?download=1` 直出双路径；SEC-09 过期 HTTPS/Secure/308 清理；矩阵虚标校正；跨类别 ARC-05 夹具解耦；弱断言/条件断言/固定等待修复 | 集成 2507（2480→2507，+27）；unit_security 30 / unit_browse 56；分支行净 +1 |
| archives + media + export | F-01、F-02、F-04..F-14、F-16、F-18、F-19（16 条；F-03/F-17 留 Wave 3、F-15 留 A7） | 加密内层泄漏断言改用真实 `secret.md`；MED-03 变换自比较改快照对比；EXP-05 root 外软链接离线安全；固定 sleep → 可观测等待；ARC-04/06 同名夹具与规范对齐；MED-01 README；ARC-05 边界；MED-03 键位别名；EXP-04 焦点/失败恢复；条件性播放 SKIP 说明 | ARC-01..06 942；MED-01..03 653；EXP-01..05 281；unit_archives 53（+2）、unit_export 16 |
| settings + plugins | F-03、F-05..F-12（9 条；F-04 文档已校正、行为测试待生产 seam；F-01/F-02 留 Wave 3） | 校验顺序（错文件+旧/缺 revision）；SET-07 已删字段真实 POST；PLG-09 contentFamily 52 token 行为矩阵；矩阵虚标校正；夹具 README/未用夹具；PLG 临时目录迁入 fixtureTempDir；固定 sleep/紧窗口改为轮询/观察者；tools 目录 0755 与 plugins.lock 断言 | 集成 1643（1570→1643，+73）；unit_settings 68（+5）、unit_plugins 65（+1） |
| ui | 42 条（UI-01..13 除架构/已知缺陷项；UI-A1 留 Wave 3、UI-A2..A6 留 Wave 4） | UI-05 页底真实断言；UI-13 blur→focus→blur 真实流程；UI-06 层栈契约扩展并明确 Node 降级边界；UI-01 tooltip 关闭路径/阴影/无根页无 nav；UI-03 同页 resize/精确几何；UI-04 读取异常动态测试；UI-07 修饰键/非左键/data-loading 退出；UI-10 三个点文件夹具；UI-11 取消保存验证配置未变；UI-12/13 矩阵项；固定 sleep 清理 | 集成 636（573→636，+63）；unit_ui 78（+2） |

> 各域详细逐条证据见 [`evidence/2026-12-29/remediation-wave2/domain-reports/`](../evidence/2026-12-29/remediation-wave2/domain-reports/)；BACKLOG 中对应条目标记 fixed+verified（F-07 的 `check-feature-map` 自动化列门禁与保留的 Wave 4 项除外）。

## 3. 架构并行成果（行为保持）

| 工作流 | 改动 | 结果/验证 |
|---|---|---|
| A1 服务端边界 | 新增 [`src/server/file_service.rs`](../../../src/server/file_service.rs)、[`archive_access.rs`](../../../src/server/archive_access.rs)、[`archive_walk.rs`](../../../src/server/archive_walk.rs)、[`addr.rs`](../../../src/server/addr.rs)；21 个非 settings_ui 文件显式导入，`use super::*` 33→12（剩余全在 settings_ui）；`routing↔content`、`routing↔browse`、`browse↔archive_unlock` 三组循环消除；仍有 `asset_routes↔settings_ui` 预存环待后续 | `cargo check/clippy` 通过；13 个单元目标全过；日志 [`arch-a1-log.md`](../evidence/2026-12-29/remediation-wave2/architecture-logs/arch-a1-log.md) |
| A2 配置 overlay | [`src/settings.rs`](../../../src/settings.rs) 新增 `overlay_scalar_fields`/`EffectiveSettings::overlay_stored`/`StoredSettings::with_defaults`/`scalar_settings!` 宏；`save.rs`/`form_helpers.rs` 删除手写字段表；新增全字段往返测试 [`overlay_roundtrip.rs`](../../../tests/unit/settings/config/overlay_roundtrip.rs)（5 测试，20 字段） | 新增字段改动点 5 文件/11 处 → 3 文件/6 处；`unit_settings` 68+1 ignored；D2 语义未动（Wave 3 处理） |
| A3a 路径策略 | 新增 [`src/path_policy.rs`](../../../src/path_policy.rs)（`normalize_rel`/`resolve_under*`/`archive_entry_path`/`is_contained`/`symlink_target_within_root`）；`paths`/`archive_walk`/`archive_access`/`nav`/`archive_unlock`/`extract`/`offline` 接入；合并 `safe_entry_path`/`entry_relative_path` 重复 | 单元 security 30 / browse 56 / archives 53 / export 16 全过；规则对照表见 [`arch-a3-path-log.md`](../evidence/2026-12-29/remediation-wave2/architecture-logs/arch-a3-path-log.md)；相对链接重写留 A3b |
| A5a 格式化器清单/环境 | `SYSTEM_TOOLS.probe_marker` 唯一派生 marker；`apply_formatter_env` 共享子进程环境；`verify_formatter_identity_with_env` 接受显式 `PluginHostEnv`，`formatter_validate` 用批次快照；保留旧包装 | `unit_plugins` 65 / `unit_settings` 68 全过；日志 [`arch-a5-formatter-log.md`](../evidence/2026-12-29/remediation-wave2/architecture-logs/arch-a5-formatter-log.md)；plugin→settings/cli 反向依赖留 A5b |
| A6a settings-session 拆分 | `settings-session.ts` 975→426 行，新增 `settings-dom/fields/size/validation/confirm/session-lock.ts`；删除死 import；`resolveSettingsDom(root)` 注入；文案/选择器/行为不变 | 类型检查与 web 构建通过；全量集成通过；日志 [`arch-a6-session-log.md`](../evidence/2026-12-29/remediation-wave2/architecture-logs/arch-a6-session-log.md) |
| A6b island 事件常量 | 新增 [`web/src/islands/island-events.ts`](../../../web/src/islands/island-events.ts)（`SOURCE_FORMAT_CHANGE_EVENT`/`HIGHLIGHTED_EVENT`/`ROUTE_CHANGE_EVENT`/`pageHasIsland`）；派发/监听全部引用常量；`source-softwrap` 改显式 `syncSourceLineTargets()`，不再伪造 `hashchange` | 事件名/时机/detail 不变；契约 471 项过；日志 [`arch-a6-events-log.md`](../evidence/2026-12-29/remediation-wave2/architecture-logs/arch-a6-events-log.md) |
| A6c 导航判定 | 新增 [`web/src/ui/navigation-intent.ts`](../../../web/src/ui/navigation-intent.ts)（`resolveAnchorIntent`/`resolveFormIntent`，router/overlay 差异参数化）；`app-shell.ts` 629→563、`loading.ts` 444→403；共享 `loadingSceneMessage`/`resolveLoadingScene`/`NAVIGATION_DELAY` | 行为矩阵 3864 锚点 + 1512 表单逐项对比 0 差异；全量集成通过；日志 [`arch-a6-navigation-log.md`](../evidence/2026-12-29/remediation-wave2/architecture-logs/arch-a6-navigation-log.md) |

架构文档 [`docs/architecture.md`](../../architecture.md) 已同步新模块、路径策略、事件/导航/设置拆分与格式化端点；功能规范实现入口已同步 A1/A5a/A6a/A6b/A6c 的主要路径（少量残余由后续复审巡检）。

## 4. 合流全量验证

- `cargo fmt --all`、`cargo check --all-targets --locked`、`npm --prefix web run typecheck`：通过。
- `bash tests/run-all.sh` → **`ALL LOCAL CHECKS PASSED`**：Rust **598 passed / 0 failed / 1 ignored**（较基线 587 +11：runtime +1、archives +2、plugins +1、ui +2、settings +5）；**93 features / 10211 assertions**（较基线 9602 +609）；**1594** 分支行（+3）；源码契约 **471** 项（+3）；文档链接 **2438**（登记本报告/证据前 2410）；代码规模 生产 **170** 文件 / 测试 **270** 文件 / 生产函数 **2275**，超限 0。
- 各域定向结果见 §2 表与证据目录；全量前运行中一次 SET-02 并行高负载探测超时（期望 409/500 实得 400）已记录为 Wave 3 待评估项（随后 4 次同配置复跑与合流全量均通过）。
- 第二轮全量复跑（登记本报告与证据后）：`bash tests/run-all.sh` → 再次 `ALL LOCAL CHECKS PASSED`，93 features / 10211 assertions，文档链接 2438；证据见 [`run-all-2-summary.txt`](../evidence/2026-12-29/remediation-wave2/run-all-2-summary.txt)。最终稳定性/独立复审见后续 Wave 报告。

## 5. 已知边界与未完成项

- Wave 3 待修：D1 SET-04 keepUnlocked、D2 SET-10 TLS 重播、D3 MED-01 文本样音视频、D4 ARC-03 重复路径/方法 99、D5 EXP-03 导出媒体绝对化、D6 UI-04 minimap 色板重绘、D7 SET-10 托管文件残留、D8 空目录 dirrows、D12 7z 真实高字典、D13 `[plugins]` overrides、PLG-01/02 Blocked/Failed 生产 seam、SET-02 探测预算评估、设置进程 ready 失败残留（runtime F-01 新发现）、Wave 4/5 架构（A3b/A4/A5b/A6d/A7、依赖门禁与 `check-feature-map` 自动化列）。
- `use super::*` 仍有 12 处（settings_ui）待 A2b/后续；`asset_routes↔settings_ui` 环保留；UI-09 打印遮罩仅静态 CSS 契约、UI-13 tooltip 水平夹取为防御边界、UI-06 层栈 Node fake DOM 降级边界；若干 A7 源码字面量断言保留待解耦。
- 最终独立复审尚未开始；[`BACKLOG`](../../../.logs/audit/BACKLOG.md) 中 Wave 3/4/5 项保持 open；本报告不宣称审计问题已清零。
