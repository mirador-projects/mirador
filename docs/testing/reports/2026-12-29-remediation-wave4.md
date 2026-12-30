# 2026-12-29 全量审计整改 Wave 4：架构收口（后端/前端/测试基础设施）+ D13/A-03 + 自动化列门禁

## 1. 范围与用户需求

延续 2026-12-29 全量审计（8 份报告、165 条 finding）与用户要求“完整修复、修复后再次审核直到问题清零、架构问题不能排在最后”。Wave 1–3 已完成测试基础设施/真实化、已知缺陷 D1–D8/D12 与设置进程清理；本轮 Wave 4 关闭**架构与测试解耦**项，并处理 Wave 2/3 遗留的协议清理与门禁：

- **后端边界**：A2b（`settings_ui` 显式导入、asset_routes↔settings_ui 解环、AppState 封装、配置字段守卫）、A3b（render/offline 相对链接收敛 path_policy）、F-05（文件类型/媒体/HTML/MIME 扩展名单一登记表）、F-06（服务端 URL 编码/UrlSpace helper 单出口）、F-07（plugin→settings/cli 反向依赖解除）、F-10（typed revision conflict）、F-08/F-09（global.rs 拆分、main.rs settings-link 分支合并、导出路由拆出、共享会话/进程 helper）。
- **前端边界**：F1 错误页唯一真源、F2 页面外壳 chrome 契约、F3 跨语言规则收敛（部分接受边界）、F5 island root 语义、F6 资产/内部 URL helper、F4 媒体 opener 显式协议、F8 CSS 分层与死规则清理、UI-A2/A3/A5/A6、F15 ripple、F11/F13 共享工具与单例清理。
- **缺陷与设置**：D13/A-01 删除 `plugins.toml` `[plugins]` 死覆盖；PLG-01/02 F-04 Blocked/Failed 行为测试 seam；A-03 服务端错误字段定位补齐；A-05 glob/global.rs 拆分。
- **测试与门禁**：A7 源码契约瘦身（475→64）与源码字符串单测去除、行为迁移；test-harness 拆分与运行时协议集中；check-feature-map 自动化列受控词表与可验证映射；runtime 测试去重。

所有代码改动保持用户可见行为/文案不变（D13 新增一条忽略诊断见 §3），未 commit/push，改动留在工作树。

## 2. 逐项结果

### 2.1 后端架构与设置/插件

| 工作流 | 结果 | 关键证据 |
|---|---|---|
| A2b / F-01 / F-02 / A-05 / W2-A1-REMAIN | `src/server/**` `use super::*` **33→0**；`settings_ui.rs` 仅模块树+5 公开导出；`asset_routes` 不再依赖 `settings_ui`；新增 `src/server/state.rs`（`MarkdownCache`/`ZipTokenPool` + AppState 方法 + poison 恢复）；ARCH 门禁 4 项（无 glob、顶层无环、21 条禁止反向边、cache/zip_tokens 只经 state.rs）；`field_completeness` 3 测试守卫 20 字段 | `.logs/audit/wave4-backend-log.md`；`unit_settings` 78 |
| A3b / F-04 / F-05 | `path_policy::resolve_doc_link`（`LinkRules::MARKDOWN/OFFLINE`）统一文档链接解析，`render.rs` 525→428、`offline.rs` 删 `normalize_relative`；`file_types.rs` 成为 `FileClass`/`class_for_name`/`media_kind`/`is_image_extension`/`is_html_extension`/`html_mime_for_ext` 唯一查询；`server.rs::IMAGE_EXT`、`mime.rs::image_mime` 删除，`mime/html_files/media_files/nav` 全委托；表驱动测试 | `.logs/audit/arch-a3b-log.md`；新增 5 Rust 测试 |
| D13 / A-01 + PLG F-04 | 删除 `PluginConfig.overrides` 与 `[plugins]` 写回；旧 `[plugins]` 表读取时给忽略诊断；新保存形状不再写 `[plugins]`；运行单元 `settings.toml [plugins]` 仍是唯一生效开关；新增 `PluginHost::compose_for_test` 窄 seam + PLG-01/02 5 个行为测试（Blocked/Failed/回滚/依赖顺序/核心覆盖） | `.logs/audit/wave4-settings-log.md`；`unit_plugins` 70；SET-03 60、PLG-01 40、PLG-02 57、PLG-04 78 |
| F-06 / F-10 | 服务端 `encode_segment/encode_path` 单一实现迁 `server/url.rs`（旧输出逐字节一致表驱动测试）；URL helper/常量集中（`root_selector_href`/`archive_target_path`/`asset_route_path`/`asset_href`/`SETTINGS_PATH`/`SETTINGS_LOCK_PATH`/`SETTINGS_CLEAN_URL`/`INTERNAL_QUERY_KEY`）；`PluginConfigError::{RevisionConflict,Other}` typed 映射 409/500，移除文案判型 | `.logs/audit/wave4b-backend-log.md`；`unit_security` 32、SET-02/03 适配 |
| F-07 残留 | `parse_size_for` 迁 `src/limits.rs`（cli re-export）；`config_dir*` 迁 `src/config_dir.rs`（settings re-export）；`src/plugin/**` 不再依赖 `crate::cli`/`crate::settings` | `.logs/audit/wave4b-plugins-log.md` |
| A-03 | 服务端错误字段结构化：`SettingsFormError { message, field }`；9 个大小字段 `*_value`、4 个计数/深度字段、TLS 路径/成对/上传、全局 formatter 路径（`formatter_path_<command>`）/双值/上传超限均返回字段；`limits_error_field` 按顺序回填零值字段；`settings_error_field` 返回 `Option<String>`；SET-06/07 单测与集成断言从 `null` 改为具体字段 | `.logs/audit/wave4b-validation-log.md`；SET-06 128、SET-07 61 |
| F-08 / F-09 / runtime F-11 | `main.rs` 两套 settings-link 分支合并为 `SettingsLinkScope::{RunUnit,Global}` + 单一 `settings_link_command`（删除 `settings_link_global_command`）；`global.rs` 928→31 行 facade，拆 `global/{app,commit,page,process,save,stream}.rs`；共享 `shell.rs`/`session.rs`/`settings_shutdown_loop`；`offline_package*` 迁 `server/export_route.rs`（`content.rs` 442→348）；`editor.rs` 515→406 | `.logs/audit/wave4b-settings-process-log.md`；`unit_settings` 78、`unit_runtime` 85、`unit_export` 17、`unit_archives` 53 |
| runtime F-07 / F-23 / F-24 | `check-feature-map` 自动化列门禁（4 列表头/转义、受控词表+括号限定、单元模块测试数/集成场景 browser/契约 ID 组可验证映射）；30 条违规修正（31 行/19 规范）；`_shared.rs` 集中 sha256/RUN-05/09 断言、TTY 表格/宽度 helper 与 RecordSpec builder；断言取并集不减少 | `.logs/audit/wave5-runtime-log.md`；`unit_runtime` 85；负例临时镜像 exit 1 |

### 2.2 前端与 UI

| 工作流 | 结果 | 关键证据 |
|---|---|---|
| F1 错误页 | `src/server/page/error.rs` 唯一提供标题表/错误页正文/`ERROR_NETWORK_MESSAGE`/`error_page_islands`（复用 `page_islands`）与 `<template id="error-page-template">`；外壳下发 `data-error-islands/titles/network-message`；`app-shell.ts` 删除 `ERROR_PAGE_ISLANDS`/本地模板/标题映射/网络文案，改 `shell/error-page.ts` | `.logs/audit/wave4-frontend-log.md`；`unit_ui` 80；UI-12 42 |
| F2 外壳 chrome | `page/chrome.rs` 共享 page_class/root attrs/nav chrome/topbar title/gap crumb/app/shell class；外壳下发 `data-shell-chrome`（selectors/create/states），`shell/chrome.ts` 消费；直出与外壳 topbar/面包屑/8 个 body 属性/多根参数逐项相等（`ui_12_shell_contract.rs` 8 测试） | 同上；新增 `ui_12_shell_contract.rs` |
| F3 / F5 / F6 | `web/src/roots-validation.ts` 共享客户端根名校验；`ui/limits.ts::HIGHLIGHT_SKIP_CHARS` + 导出默认常量 parity；`island-runtime` `root()` 缺失记 `island root is missing` 并跳过（不再回退 body）、单例 cleanup 契约错误、`roots` 非单例、`pagehide` 清理；`ui/asset-url.ts` 统一资产/内部 URL | `.logs/audit/wave4-frontend-log.md`；`_interaction-12.mjs` +5、`_island-runtime.mjs` +4 |
| F4 / MED-02 | 新增 `media-contract.ts`：`data-media`/`data-media-src`/`data-media-name` + `data-media-trigger`（焦点归还）+ `data-media-ignore`；`media-hooks.ts` 不再引用 `.dir-row/.dl/.row-more/.more-panel/.more-btn/.nm`；MED-02 新增 7 断言（行打点、忽略区、非 `.dir-row` 列表复用、Esc 回焦点） | `.logs/audit/wave4-ui-log.md`；MED-01 458、MED-02 107、MED-03 93、BRW-02 74 |
| F8 CSS 分层 | `settings.css` 拆出 `format.css`/`media.css`/`archive.css`；删 222 死规则块（666 选择器-声明）、40 空 `@media`、tokens 3 条；`check-css-baseline` 锁 roots 最后/所有权/跨层覆盖预算 594；15 张截图 before/after 逐像素一致（SHA-256 15/15） | `.logs/audit/wave4-ui-log.md`；证据目录 before/after、`visual-diff.txt`、`css-stats-after.json` |
| UI-A2/A3/A5/F15 | `scroll-rail.ts` 统一 rail owner（`data-rail-owner`）/几何/find/totop/reserve；`action-menu.ts` 唯一写者（`data-menu-open`），`.page-actions`/`.meta-panel-body` 永不隐藏；`check-source-contracts` 锁 15 项完整样式导入顺序 + `check-css-baseline` 锁 roots 最后/所有权；`ripple.ts` 集中选择器 + `[data-ripple]` opt-in | `.logs/audit/wave4-ui-log.md`；UI-03 30、UI-05 45、UI-06 66、UI-07 68、UI-13 75 |
| UI-A6 / F11 / F13 | `bootStandalone` 拆出：settings/roots 只挂岛 + ripple + legacy 导航加载，不安装 table-layout/history-back；`utils.requestControl`/`escapeHtml` 集中；media viewer 幂等+cleanup、dirzip 文档 singleton 契约、title-tooltip/app.ts 清理 | `.logs/audit/wave4-ui-log.md`、`wave4-frontend-log.md` |

### 2.3 测试基础设施与解耦（A7 / Wave 4.6）

- **源码契约瘦身**：`tests/check-source-contracts.mjs` **475 → 64 项**（-86.5%）；A7 后补 CSS 15 项完整导入顺序、UI-13 safe-area `env()` 与 SET-06 探测预算契约后为 **67** 项（以最终验收报告为准）。保留 ARCH 4 项、CSP 5 项、CSS 接线/顺序/`@supports` 回退、真实常量、内部标记/导出字体、MED-02/UI-10 新契约、PLG-10 共享配置所有权；删除私有签名、局部变量、实现表达式、压缩 CSS/模板文案等 411 项，逐组理由见日志 A 节。
- **去源码字符串单测**：`ui_11_copy.rs` 删除 7 个 `include_str!` + loading 源码匹配 + 2 个源码文案测试；`ui_01` -3、`ui_13` -2 个读 TS/CSS 源码测试；`med_03` 删除 4 个压缩 `app.js`/`app.css` 匹配，只留 2 个窄控制协议契约（10 动作名 + 12 可访问标签）；Rust 测试函数 -9。
- **行为迁移（先补后删）**：新增 `tests/integration/export/_web-pure.mjs`（EXP-02 +8、EXP-03 +12：安全名、预算/默认值、MIME 嗅探/CORS 成功回退、脚本转义）；`_format-09-pure.mjs` 增 PLG-09 +72（17 家族真实执行）；MED-03 +2 浏览器焦点环断言；UI-11 扩展隐藏帮助面板文案断言。合计集成断言 +94。
- **test-harness**：`harness.mjs` 883→37 行兼容门面，实现拆 `tests/support/harness/{common,checker,http,proc,runtime,settings,browser,pty,tls}.mjs`；新增 `runtime-contract.mjs` 集中 `instances --json`、TOML、settings-link、stop/lock/ready/restart 协议与 `RuntimeProtocolError`；`startServer`/`refreshServerRecord`/`newSettingsLink` 优先 `instances --json`；新增 `harness-selftest.mjs` 74 项；`layout.mjs` 共享给 `run-feature` 与 `check-feature-map`；`runtime_fixture.rs` 统一 4 个单元 harness 的 snapshot/runtime 构造；各测试辅助迁移到协议模块。
- **check-feature-map**：自动化列受控词表/括号限定/可验证映射（单元模块测试数、集成场景 browser、跨层契约 ID 组）；30 条违规修正；规则写入 `tests/README.md` 与 `docs/testing/README.md`。

## 3. 文案、视觉与原型说明

- **仅 1 条新增用户可见文案（D13）**：位置=运行单元设置页 `ul.plugin-diagnostics`；原文=无；新文=`共享配置 plugins.toml 的 [plugins] 表已不再生效，已忽略；请在运行单元设置中调整插件开关`。全局设置页仍不展示诊断（既有边界）。无删除/改写其它文案；无新增页面或布局。**后续（2026-12-30）**：用户要求移除该忽略诊断，旧共享 `[plugins]` 表改为静默忽略（不产生诊断）；见 [`2026-12-30-legacy-plugins-silent-ignore.md`](2026-12-30-legacy-plugins-silent-ignore.md)。
- **视觉**：CSS 分层/死规则清理前后 15 张截图（目录/媒体查看器/文档/源码+find+format/设置/归档锁/404/多根，1440 与 390）逐像素一致；无视觉变化，未新增原型。
- **交互数据协议**：媒体 opener 由类名探测改为 `data-media-trigger`/`data-media-ignore`（服务端/目录行打点）；菜单由 `data-menu-open` 唯一状态；滚动轨道由 `data-rail-owner`；样式分层与 token 不变。空目录/错误页/设置页交互行为与既有规范一致。
- **错误定位变化（A-03）**：服务端 400 JSON `field` 从 `null` 改为具体字段（如 `formatter_path_biome`、`archive_max_bytes_value`），客户端行为更准确，文案逐字不变；`Windows 盘符` 在 Unix 服务端仍 400（平台权威，客户端预校验差异为 accepted boundary）。
- 无 commit/push；改动全部在工作树。

## 4. 验证与证据

环境：macOS 27.2.1（arm64）、Rust 1.101.0、Node v22.22.3、Chrome for Testing；真实二进制、真实配置目录、真实 HTTP/PTY/Chrome。

- 定向（release 重建后）：`node tests/run-feature.mjs UI-01..13 MED-01..03 BRW-02 SRC-04 EXP-01..05 MD-03 SEC-04/06/07 SET-03/05/08/11 PLG-01/02/04/10 RUN-07/08 --jobs 2` → **36 features / 3253 assertions 0 failed**；SET-05/06/07/08/10/11/PLG-04 debug 回归 638 assertions 0 failed；DLV-05/PLG-10 修复后 87 assertions 0 failed。
- 全量 `bash tests/run-all.sh` → **`ALL LOCAL CHECKS PASSED`**：
  - Rust **620 passed / 0 failed / 1 ignored**（Wave 3 604，+16）
  - **93 features / 10370 assertions**（Wave 3 10240，+130）
  - **1604** 分支行（+9）；源码契约 **64** 项（475→64）；文档链接 **2498**（登记本报告/证据前）
  - 代码规模：生产 **194** 文件 / 测试 **289** 文件 / 生产函数 **2373**，超限 0
  - CSS 基线 17 stylesheets / 594 cross-layer overrides within budget；JS 基线 ok；性能/产物冒烟通过
- 首轮全量发现并修复 2 个**本次测试适配问题**（非 flaky）：DLV-05 runner-probe 复制前缺少 `mkdir(probeRoot)`（`copyFile` ENOENT）；PLG-10 双值冲突仍断言旧 `field:null`（A-03 后应为 `formatter_path_biome`）。修复后复跑 DLV-05 35、PLG-10 52 全过，再跑全量全绿。
- 第二轮全量（登记本报告/证据/索引与计数后）见 §7 与最终验收报告。

## 5. 证据索引

- 全量摘要：[`run-all-1-summary.txt`](../evidence/2026-12-29/remediation-wave4/run-all-1-summary.txt)
- 定向摘要：[`targeted-summary.txt`](../evidence/2026-12-29/remediation-wave4/targeted-summary.txt)
- 工作流日志（12 份，已复制为 .txt）：[`logs/`](../evidence/2026-12-29/remediation-wave4/logs/)（`wave4-backend/frontend/ui/settings/test-contracts`、`wave4b-backend/plugins/settings-process/validation/harness`、`arch-a3b`、`wave5-runtime`）
- 视觉/样式证据：[`evidence/2026-12-29/remediation-wave4/`](../evidence/2026-12-29/remediation-wave4/)（before/after 15 对、sha256、visual-diff、css-stats、visual-capture）
- 台账：`BACKLOG.md` 全部 168 条关闭（166 fixed+verified、2 accepted-boundary）；`DECISIONS.md` D12/D13 更新。

## 6. 接受边界与未完成项

**已明确接受并记录（详见对应日志与规范）**：

1. **arch F-03**：配置/CLI/overlay 单点（3 文件/6 处）+ 20 字段完整性守卫；设置页可见字段（`editor.rs`/`page_form.rs`/`form_helpers.rs`）仍逐字段（新增字段漏映射由守卫红灯），未做 UI 表驱动。
2. **arch F-04**：`offline::doc_kind` 打包后缀规则、Markdown/离线两套输出编码器、`file_link_scene` vs `nav_link_scene` 非媒体图标差异保留；核心路径/词法规则已单点。
3. **arch F-08/F-09 / runtime F-11**：`archive_unlock.rs`/`browse.rs` 大拆分与 `content.rs` 渲染/流式再拆未做；run-unit 与 global 的保存成功/重启/失败响应、校验/回滚范围、runtime 构造保留差异（共享 shell/session/process/helper 已抽）；生命周期协议仍跨 main/instance/process/save/boot，由 RUN-07/08/09 覆盖。
4. **arch F-10**：错误响应 envelope 未统一；12 处 not-found 文案常量未抽；revision 冲突已 typed。
5. **arch F-12/F-13/F-15**：生产字段/18 模块公开面与 test-support feature 未做（库公开面为集成测试设计，已文档化）；harness 仍补读私有运行记录 TOML 字段（`instances --json` 缺 pid/code/profile/config_id/settings_path），`settings-link` 无 `--json`、无停止子命令；`ArchiveStore` 仍用系统临时目录（进程私有唯一根 + 0700 解压目录 + owner lock + 24h 清理）。
6. **arch-frontend F3/F11/F12/F13**：跨语言 roots/format/loading 场景仍在 Rust/TS 双份（共享 TS 模块 + parity/集成/契约）；`nav.tsx`/`archive.ts`/`app-shell.ts` fetch/超时未统一；hlworker 内联生成与高亮多份（需改 build.rs/assets/offline，留后续任务）；app-shell 模块级 boot 生命周期未收进显式 cleanup。
7. **测试侧**：`common.rs` 的 authored CSS 断言（UI-02..05）与 `ui_06/09/10/12` 的 `app_css()` 压缩串断言保留为 accepted-boundary（浏览器行为 + CSS gate 保护）；MED-03 保留 2 个窄控制协议契约；`ui_12_shell_contract.rs` 纯源码断言后续可迁契约；EXP-03 CORS 成功分支以 Node 桩网络断言（无头 Chrome 不可达）。
8. **设置/插件**：Windows 盘符平台权威差异、客户端/服务端校验双份保留；全局 formatter 错误字段映射仍以精确文案模式兜底（结构性透传建议见日志）；`save_form.rs` 早期 multipart 3 类错误仍 `field:null`；`compose_for_test` 为 `#[doc(hidden)]` 测试 seam（仅测试调用）；全局设置页不展示共享配置诊断。

**后续**：Wave 5 最终验收（独立复审、故障注入、flaky 10 次复跑、全量连续复跑、计数与报告收尾）见 `docs/testing/reports/2026-12-30-remediation-final.md`；本报告中的 Rust 620 / 10370 / 1604 / 契约 64 / 文档链接 2498 / 函数 2373 为 Wave 4 当时总数。

## 7. 第二轮全量（登记后）

登记本报告、证据、索引及 CHANGELOG/AGENTS 计数后的全量结果与后续复审修复后的最终两轮全量由最终验收报告登记：Rust **621 passed / 0 failed / 1 ignored**；**93 features / 10401 assertions**；**1605** 分支行；源码契约 **67** 项；文档链接 **2540**；代码规模 生产 **194** / 测试 **289** / 生产函数 **2375**，超限 0；`ALL LOCAL CHECKS PASSED`（详见 `docs/testing/reports/2026-12-30-remediation-final.md` §6/§8）。
