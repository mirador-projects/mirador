# 2026-12-29 全量审计整改 Wave 3：已知缺陷修复（D1–D8、D12）+ 设置进程失败清理

## 1. 范围与用户需求

延续 2026-12-29 全量审计（8 份报告、165 条 finding）与用户要求“完整修复、修复后再次审核直到问题清零、架构问题不能排在最后”。Wave 2 已完成 6 域测试/夹具/规范真实化与架构第一批（A1/A2/A3a/A5a/A6a/A6b/A6c）；本轮 Wave 3 关闭**被测试固化为绿色预期的已知产品缺陷**，并处理 Wave 2 暴露的设置进程清理与探测预算问题：

- **D1** SET-04 取消/校验失败后离开不锁定会话（settings-plugins F-01）
- **D2** SET-10 新设置进程从运行记录重播 TLS，清除待重启被静默撤销（settings-plugins F-02）
- **D3** MED-01 文本样音视频被当源码页（archives-media-export F-03）
- **D4** ARC-03 ZIP 重复路径与不支持压缩方法分类（archives-media-export F-03）
- **D5** EXP-03 单文件导出根 Markdown 原始媒体/iframe 未绝对化（archives-media-export F-03）
- **D6** UI-04 minimap 切色板不重绘（UI-A1）
- **D7** SET-10 切换手动/混合 TLS 后旧托管证书/私钥残留（F-02 并列边界）
- **D8** 空目录页 `dirrows` 仍挂载并消费返回记录（security-browse SB-04）
- **D12** ARC-03 7z 高字典改用真实归档（archives-media-export F-17）
- **W2-SET02-TIMING** 格式化器身份探测预算 2s → 5s
- **W2-READY-FAIL** 设置链接生成后 ready 失败/子进程提前退出的清理（`SettingsStartupCleanup` + `write_ready_error`）

本报告不宣称审计问题已清零：D13、PLG F-04、A3b/A4/A5b/A6d/A7 与剩余架构项进入 Wave 4/5，最终以独立复审为准。

## 2. 逐项修复与测试映射

| 项 | 根因与修复 | 测试/规范同步 | 结果 |
|---|---|---|---|
| D1 SET-04 | `settings-controller.ts` 在 `bindSubmit` 入口就置 `keepUnlocked=true`，取消/校验失败也阻止离开锁定。改为仅 `submitSettings()` 真正提交时置位，`!outcome`/`outcome.ok===false` 复位；成功仅重启路径保留。 | `_page-set04.mjs`：取消、客户端校验失败（`archive_max_entries=0`，满足原生 pattern 才真正进入岛内校验）、服务端 409 失败后离开均 `waitForLockedPage`；SET-04 规范、夹具 README 删边界 | 集成 SET-04 65 passed |
| D2 SET-10 | `editor_setup` 以 `effective_from_stored` 用 stored 覆盖运行值，但 `None` 无法清除运行中 TLS。现显式以 stored 的 `tls_cert/tls_key` 覆盖快照（含 `None`），`listening_tls` 仍表示当前监听，新设置进程保持“已保存为移除，重启后切 HTTP”。 | `set10.rs` 新增 `tls_pending_removal_survives_a_new_settings_page`；`_page-set10.mjs` 原 observed boundary 改期望流程并保留同进程清除路径；SET-10/SET-05 规范 | `unit_settings` 74 passed / 1 ignored；集成 SET-10 112 passed |
| D3 MED-01 | `mime::classify` 只强制图片扩展二进制，文本字节的音视频被嗅探为源码页。现 `media_files::media_kind(path)` 为 audio/video 时强制 `Kind::Binary` + `guess_binary_mime`。 | `med_01_identity_bytes_mime_security.rs` 改文本字节 mp4/wav 原字节+MIME 断言；`_preview-med01.mjs` 改 raw bytes；MED-01 规范/README | `unit_media` 23 passed；集成 MED-01 458 passed |
| D4 ARC-03 | ZIP 重复名被 `zip` 9 末条覆盖；方法 99 落通用“无法预览”。现 `extract.rs` 提取前 `has_duplicate_names()` → 400“压缩包包含重复路径”；`archive.rs` 错误分类同时匹配 `not supported` → “暂不支持这种压缩格式”，不回显 decoder 文本。 | `arc_03_budget_cache_errors.rs`、`_browse-03.mjs` 改期望；ARC-03 规范矩阵/边界/夹具 README | `unit_archives` 53 passed；集成 ARC-03 151 passed |
| D5 EXP-03 | 根 Markdown 分支未对原始媒体/iframe 调 `absolutizeAttributes`。现在 `embedImages` 后对 `audio/video/source/track/iframe/frame/embed/object/video[poster]` 绝对化。 | `_web-03.mjs` 断言缺失图片与 `anim.gif` 均为服务器绝对 URL；EXP-03 规范/README | `unit_export` 16 passed；集成 EXP-03 45 passed |
| D6 UI-04 | `minimap.ts` 的 `themeObserver` 只监听 `data-theme/data-theme-mode`。现加入 `data-palette`；纯文本 minimap 随色板重绘，高亮 token 固定 `--hl-*` 仅随明暗。 | `_shell-04.mjs` 补纯文本 `minimap.txt`（运行时生成）直接改 `data-palette` 与外观 UI 切色板均重绘；`_view-src04.mjs` 改期望；UI-04/SRC-04 规范、UI-05/SET-08/夹具 README 同步 | 集成 UI-04 35、SRC-04 108 passed |
| D7 SET-10 | 只在完全清除时删托管 TLS；切手动/混合保存会留旧 `cert.pem`/`key.pem`。现 `prune_managed_tls_files` 每次保存后按最终 cert/key 清理未引用托管文件与 `.tmp`，外部文件不删，目录仅空时删。 | `set10.rs` 生命周期/混合/外部文件测试；`_page-set10.mjs` 断言；SET-10 规范 | 同 D2 |
| D8 空目录 `dirrows` | `page_islands` 对所有 Dir 页加 `dirrows`，空态也会挂载并消费返回记录（`dirrows.ts` 无条件 `takeReturnTarget`）。现 `Page.dir_empty`，`browse` 用 `rows.is_empty()`，空目录不加入 `dirrows/dirzip/more`。 | `_directory-03.mjs` 断言空目录不挂载 dirrows 且保留返回记录；`ui_03_scroll.rs` 空目录岛清单改无 dirrows/dirzip；BRW-03/04 规范原本已写对；UI-03 规范一致 | 集成 BRW-03 100 passed；`unit_ui` 78 passed |
| D12 7z 高字典 | 合成 7z 头违反“不得伪造大小头”；小载荷用 `-md=256m` 会被 7z 自动缩到 LZMA2:12。现集成临时生成 200 MiB 真实文本（72 字节重复行 + `HIGH-DICT-7Z-END-MARKER`），`7z a -t7z -m0=lzma2:d=256m -mx=1`，断言 `7z l -slt` 字典 ≥128 MiB（实测 LZMA2:28）、`7z t` 完整，再请求 `/high-dict.7z/` 期望 400 内存提示；删除单元合成头用例。CI Linux job 安装 `p7zip-full`。 | `_browse-03.mjs` 新增真实生成/断言；`arc_03_budget_cache_errors.rs` 删除合成块；ARC-03 规范/README；`.github/workflows/ci.yml` | 集成 ARC-03 151 passed（ARC-03 断言 +5） |
| W2-SET02-TIMING | 单格探测 2s 在并行高负载下可能超时。`PROBE_BUDGET` 2s→5s，并发 4 不变（最坏 9 格 3 轮约 15s），保留真实脚本探测。 | SET-06/PLG-10 规范、`docs/architecture.md` 同步 | 全量连续 2 次通过（本报告与证据登记后再跑第二轮） |
| W2-READY-FAIL | ready 写入失败/提前退出/绑定失败后残留链接、`settings_origin`、ready/stop/tmp。新增 `SettingsStartupCleanup` RAII（run-unit 与 global 复用），失败/正常退出统一撤销链接、清 origin、删 ready/stop/tmp；`main.rs::write_ready_error` 写失败时清理原子 tmp。 | 新增 `tests/unit/settings/page/process_ready_cleanup.rs` 4 测试；`_ops-run07.mjs` 早退断言、`_ops-run08.mjs` blocked ready 场景；RUN-07/08 规范/README | `unit_settings` 74 passed；集成 RUN-07 128、RUN-08 117、RUN-09 93 passed |

## 3. 行为/文案/原型说明

- **无新增或改写用户可见文案**：D1–D8、D12、W2 修复全部复用既有文案（如“当前监听：HTTPS。TLS 配置已保存为移除，重启后切换为 HTTP。”“暂不支持这种压缩格式”“压缩包包含重复路径”）。D4 的方法 99 分类由通用文案改为既有“暂不支持这种压缩格式”，属于错误分类修正而非新文案。
- **无新增页面/布局**：D1/D6/D8 是交互/挂载缺陷修复，不改变页面结构或视觉样式；未新增原型图。D6 仅让 minimap 在色板变化时重绘；D8 让空目录不挂载无行可用的岛；D1 让离开页面时按会话安全边界锁定。若产品希望为这些修正补原型/交互稿，可在后续单独安排。
- 已完成 `npm --prefix web run typecheck`、`npm --prefix web run build:web`（Wave 3 前端改动）与 `cargo fmt --all`/`clippy -D warnings`（全量内执行）。

## 4. 验证与证据

环境：macOS 27.2.1（arm64）、Rust 1.101.0、Node v22.22.3、Chrome for Testing；真实二进制 `target/release/mirador`、真实配置目录、真实 HTTP/PTY/Chrome、真实系统 `7z`。

- 定向（lead）：`node tests/run-feature.mjs SET-02 SET-04 SET-06 SET-07 SET-08 SET-10 SET-11 RUN-07 RUN-08 RUN-09 UI-04 UI-05 SRC-04 MED-01 ARC-02 ARC-03 EXP-03 BRW-03 BRW-04 --jobs 2` → 首轮 1991 passed / 6 failed（ARC-03 4、BRW-03 1、SET-04 1，均为测试夹具/期望问题，非生产回归）；修复后复跑 ARC-03/BRW-03/SET-04 → 316 passed / 0 failed（见 [`targeted-summary.txt`](../evidence/2026-12-29/remediation-wave3/targeted-summary.txt)）。
- 全量第一轮（`bash tests/run-all.sh`）：首次因 D8 波及 `unit_ui::ui_03_scroll::every_page_kind_mounts_totop_and_scrollbar_islands`（空目录仍期望 dirrows/dirzip）失败；更新该单测后重跑 **`ALL LOCAL CHECKS PASSED`**：
  - Rust **604 passed / 0 failed / 1 ignored**（Wave 2 598，+6：settings +6）
  - **93 features / 10240 assertions**（Wave 2 10211，+29）
  - **1595** 分支行（+1：SET-04 分支矩阵 keepUnlocked 拆分）
  - 源码契约 **471** 项；文档链接 **2439**（登记本报告/证据前）
  - 代码规模：生产 **170** 文件 / 测试 **271** 文件 / 生产函数 **2278**，超限 0
  - 摘要：[`run-all-1-summary.txt`](../evidence/2026-12-29/remediation-wave3/run-all-1-summary.txt)
- 定向单元：`unit_media` 23、`unit_archives` 53、`unit_browse` 56、`unit_export` 16、`unit_ui` 78、`unit_settings` 74 passed / 1 ignored、`unit_plugins` 65、`unit_runtime` 85、`unit_security` 30、`unit_markdown` 74。
- 第二轮全量（登记报告/证据与索引后）：见 §7 追加记录；预期文档链接计数随登记增加。
- 域执行日志：[`wave3-frontend-log.md`](../evidence/2026-12-29/remediation-wave3/wave3-frontend-log.md)（D1/D6）、[`wave3-backend-log.md`](../evidence/2026-12-29/remediation-wave3/wave3-backend-log.md)（D2/D7/W2）。

## 5. 证据索引

- 全量摘要：[`run-all-1-summary.txt`](../evidence/2026-12-29/remediation-wave3/run-all-1-summary.txt)
- 定向摘要：[`targeted-summary.txt`](../evidence/2026-12-29/remediation-wave3/targeted-summary.txt)
- 前端/后端执行日志：[`wave3-frontend-log.md`](../evidence/2026-12-29/remediation-wave3/wave3-frontend-log.md)、[`wave3-backend-log.md`](../evidence/2026-12-29/remediation-wave3/wave3-backend-log.md)
- 证据目录：[`evidence/2026-12-29/remediation-wave3/`](../evidence/2026-12-29/remediation-wave3/)

## 6. 已知边界与未完成项

- **D13/A-01** `plugins.toml` 的 `[plugins]` 死字段、**PLG F-04** Blocked/Failed 行为测试：进入 Wave 4（已派任务，新诊断文案将在 Wave 4 报告列清单）。
- **Wave 4 架构**：A2b（settings_ui 显式导入/asset_routes↔settings_ui 环/AppState）、A3b（render/offline 相对链接 + 媒体/HTML 扩展表单源）、A4/A5b/A6d、前端 F1/F2/F3/F5/F6 与 UI 耦合/CSS 分层、A7 测试解耦；本 Wave 未改。
- **已记录的产品边界（未改）**：设置进程被 SIGKILL 极端窗口可能残留 ready/stop 到下次清理；SET-08 重启失败 500 时配置已写入；`/_nav` JSON 无 `nosniff`；MED-01 不支持 `Range`；`jobs` 等待 5s 超时分支未自动化；6 个以上 minimap tile 的淘汰路径未覆盖；`--max-preview` 轻量源码与高亮阈值；`--from` 损坏源的不可重试语义。以上均在各功能规范“已知边界”与夹具 README 中记录，后续 Wave 5 复审逐条确认或修复。
- 最终独立复审尚未开始；BACKLOG 中 Wave 4/5 项保持 open；本报告不宣称审计问题已清零。

## 7. 第二轮全量（登记后）

登记本报告、证据与索引后执行 `bash tests/run-all.sh` → 再次 **`ALL LOCAL CHECKS PASSED`**：Rust **604 passed / 0 failed / 1 ignored**；**93 features / 10240 assertions**；**1595** 分支行；源码契约 **471** 项；文档链接 **2458**（含本报告/证据/索引与 CHANGELOG/AGENTS 登记；第一轮为登记前 2439）；代码规模 生产 170 / 测试 271 / 生产函数 2278。摘要见 [`run-all-2-summary.txt`](../evidence/2026-12-29/remediation-wave3/run-all-2-summary.txt)。
