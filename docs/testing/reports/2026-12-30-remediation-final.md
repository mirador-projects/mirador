# 2026-12-30 全量审计整改最终验收：独立复审闭环、故障注入与全量回归

## 1. 范围与结论

用户要求：对全部 93 个功能文档的测试用例、夹具、规范与架构做全量审查，完整修复后**再次独立审核**，直到原审计问题清零。Wave 1–4 已按 `.logs/audit/REMEDIATION-PLAN.md` 完成测试基础设施/真实化、已知缺陷 D1–D8/D12、设置进程清理、架构收口（后端/前端/测试基础设施）与 A7 解耦；本报告完成 Wave 5 的**独立复审闭环、故障注入、稳定性复跑与最终验收**。

**最终结论**：

- 原 165 条审计 finding + Lead 新增条目，共 **168 条 BACKLOG**：**166 条 `fixed+verified`、2 条 `accepted-boundary`（均含理由与保护手段）、0 条 `open`**。
- 8 名全新独立复审员（`audit2-*`，不复用原审查/修复身份）按原 8 个功能域 + 后端/前端架构逐条复核，并在修复后完成第二轮复核：**8/8 域无遗留 P0/P1/P2**；所有新发现的 P2（14 条）已修复并有回归/探针证据；P3 已修复或逐项登记为 accepted-boundary。
- 故障注入验证确认关键修复的测试会真正变红（固化缺陷、安全边界、flaky 常量、空壳/架构门禁四类，6 项注入全部按预期失败并恢复）。
- 最终全量 `bash tests/run-all.sh` 连续两轮通过；曾 flaky 场景（BRW-08、UI-03）10 次复跑全过，SET-02/SET-06 5 次复跑全过。
- 工作树含全部改动；验收时未 commit/push；随后按用户指令从 `main` 拉分支提交 PR 并 squash 合并到 `main`（交付检查见 §6.2）。

## 2. 独立复审结果（8 域 + 架构）

复审输入：原 8 份审计报告、`REMEDIATION-PLAN.md`、`BACKLOG.md`、Wave 1–4 报告/日志/证据；复审方式：独立阅读当前代码/测试/夹具/规范 + 定向真实运行 + 故障/负例探针；复审报告在本地 `.logs/audit/reaudit-*.md`（不入库；已复制为证据 [`reaudit/`](../evidence/2026-12-30/final-acceptance/reaudit/)）。

| 独立复审员 | 范围 | 原 finding | 首轮 | 第二轮复核结论 |
|---|---|---|---|---|
| `audit2-runtime` | RUN-01..11、DLV-01..05、harness | 25 | PASS-with-minor（2 P2 + 8 P3） | **PASS**：N-01..N-10 修复/登记；25/25 通过，无 P0/P1/P2；残余 P3 已修（见 §3） |
| `audit2-settings` | SET-01..11、PLG-01..10 | 17 | PASS-with-minor（2 P2 + 6 P3） | **PASS**：N-01..N-08 修复/登记；17/17 通过，无 P0/P1/P2；N-08 弱断言已加强 |
| `audit2-security` | SEC-03..10、BRW-01..09 | 10 | PASS-with-minor（1 P2 + 3 P3） | **PASS**：N-01 修复；N-02 部分加强 + 边界、N-03 登记；10/10 通过，无 P0/P1/P2 |
| `audit2-content` | MD-01..07、SRC-01..04、ENC-01..02 | 13 | PASS-with-minor（3 P2 + 7 P3） | **PASS**：N-01/N-02/N-11 修复；N-03 交付检查、N-04..N-10 登记；13/13 通过，无 P0/P1/P2 |
| `audit2-archives` | ARC-01..06、MED-01..03、EXP-01..05 | 19 | FAIL（2 P2 + 7 P3） | **PASS-with-minor → 清零**：N-1/N-2 修复、N-3..N-9 修复；19/19 通过，无 P0/P1/P2；R-2..R-4 登记 |
| `audit2-ui` | UI-01..07、UI-09..13、UI-A1..A6 | 50 | PASS-with-minor（5 P3） | **PASS**：N2/N3/N5 关闭，N1/N4 完成；50/50 通过，无 P0/P1/P2 |
| `audit2-backend-arch` | arch-backend F-01..F-16、runtime F-11/F-23/F-24、settings A-*、SB-10、测试基建 | 25 | FAIL（2 P2 + 9 P3） | **PASS-with-minor → 清零**：N-01/N-02 修复、N-03/N-06/N-09/N-10/N-11 修复；25/25 通过，无 P0/P1/P2；N-04/N-07/N-08 登记 |
| `audit2-frontend-arch` | arch-frontend F1..F15、UI-A*、A7 前端契约、F-15 | 23 | PASS-with-minor（2 P2 + 7 P3） | **PASS**：N1/N2 关闭、N4 修复；23/23 通过，无 P0/P1/P2；N3/N5–N9 登记 |

> 注：复审中两个“FAIL”均为当时存在 1–2 条新 P2（archives 的加密包误报密码/构造名泄漏、backend 的 glob 门禁绕过/矩阵虚标），修复后复审员复核为无 P0/P1/P2。所有原始 finding 无 `open`、无无声消失。

## 3. 复审新发现与处置

### 3.1 P2（全部修复并回归/负例验证）

| 来源 | 编号 | 问题 | 修复与验证 |
|---|---|---|---|
| archives | N-1 | 加密 ZIP/7z 的路径安全/文件目录冲突被误报“密码不正确”（401） | 新增 `ArchiveErrorKind::EntryRead`（`write_file` 读写分离，仅负载读取失败）；ZIP/7z 仅加密场景的 `EntryRead` 映射 BadPassword；7z `MaybeBadPassword` 的 `NotADirectory/IsADirectory/AlreadyExists/PermissionDenied` 归写/路径错误（库的 safe_join 在回调前把冲突包成该错误）。集成加密冲突 ZIP/7z 正确密码 400 非 401；ARC-03 167/0、ARC-05 165/0；复审黑盒复现 `enc-conflict.*` 400、`enc-sym.zip` 400 路径不安全、错误密码仍 401 |
| archives | N-2 | 7z 构造条目名含“超过/上限”触发 `is_limit` 文本启发式，回显 decoder 原文+临时路径 | `copy()` 删除“超过+上限”文本启发式（预算只认 `TooLarge`/内存诊断）；原始 decoder 文本只在内部 `raw_decoder` 字段，页面/JSON 永不回显；`leak.7z`（symlink `超过上限`+child）GET 400 且无资源限制/decoder/临时路径/条目名；ARC-03 167/0 |
| security | N-01 | 仅含子目录的目录页仍列 `more` 岛，运行时 `more: island root is missing` 报错 | `Page.dir_has_files`（browse 按 `entries.any(!is_dir)`），`page_islands` 仅 `!has_island_head && dir_has_files` 加 `more`；UI-03 单测 + BRW-03 浏览器 `errors:[]`；BRW-03 101/0、UI-03 30/0；复审探针覆盖仅子目录/仅文件/混合/多根/归档/空目录 |
| runtime | N-01 | harness `stop()` 重启后仍用旧运行 code，当前设置进程未被停止 | stop 时刷新运行记录并读取 `server.runtimeCode`；`waitForSettingsProcessesGone` 按 unit/global 分锁等待；探针复现重启 code1→code2 后 stop 清理当前 code2 锁 |
| runtime | N-02 | harness 默认写 unit+global stop，RUN-08 的 unit stop 提前停全局、掩盖全局 stop 测试；F-09 部分通过 | `stop()` 默认 `writeStopFile=false`；`stopGlobalSettings` 取 `server.globalSettingsActive`；RUN-07 显式写 unit stop；RUN-08 unit stop 后新增“全局仍 303”断言（118/0），随后显式写 global stop 才退出 |
| settings | N-01 | noSettings 场景 stop 不等待全局设置进程，遗留 `__settings-serve-global` 孤儿到 10 分钟 TTL | `newSettingsLink`/`newGlobalSettingsLink` 记录 active；stop 对 active global 写 global stop 并等待；SET-06/09/10/11 复跑后 `__settings-serve*` 0 个（复审独立复跑同结果） |
| settings | N-02 | TLS prune 按词法路径比较，symlink/`..` 别名引用托管文件时被误删（数据丢失）；prune 在 settings 写入前 | `prune_managed_tls_files` 按文件身份（canonical + Unix dev/ino + 词法回退）保留仍被引用的托管文件；prune 移到 `write_lock.write` 成功之后；新增 `tls_prune_keeps_managed_files_referenced_through_path_aliases`（`..` 与 symlink 别名→200 且文件保留→再次保存 200→切外部后清理）；`unit_settings` 79/1 ignored、SET-10 112/0 |
| backend | N-01 | ARCH glob 门禁只匹配 `use super::*;`，可被 `crate::server::*`/`super::state::*`/brace glob 等绕过 | 剥离注释/字符串后禁止 `src/server/**` 任意 `use ... * ...;`；当前 0 glob；复审负例（`use super::*;`、`crate::server::*;`、`super::state::*;`、`super::super::*;`、brace 具名 glob、多行）均 FAIL |
| backend | N-02 | A7 瘦身后 14+ 行矩阵仍虚标“跨层契约脚本”；`contractHasFeature` 把注释中的 ID 当契约组 | `contractHasFeature` 只认真实 `group/check/includes/excludes/cssChecks/cssBlockChecks('ID'...)` 调用（先剥离整行注释/块注释）；收紧 EXP-02/03/04、PLG-04/06/07、MED-03、UI-10 等行；负例 PLG-09 注释/加声明已 FAIL；feature-map 1605 行 OK；复审逐行核对无当前行级虚标 |
| frontend | N1 | 源码字面量契约“换地方回填”（`ui_12_shell_contract.rs` 5 源码测试/51 断言、contracts 存量接线/公式）；文档绝对声称“不再锁实现” | `tests/README.md`/`docs/testing/README.md`/脚本头改为“原则上不新增，存量逐条登记”：列出 8 组接线/公式例外与 `ui_12_shell_contract` 源码级测试；HTTP/浏览器断言保留；未回退安全/CSP/常量/ARCH 门禁 |
| frontend | N2 | 文档仍称 `ui_13` 锁 15 项导入顺序，A7 已删该测试 | `check-source-contracts.mjs` CSS 组补 15 项完整导入顺序断言；architecture/Wave4 报告/BACKLOG 改指 contracts + check-css-baseline；复审变异（交换 format/media）FAIL |
| content | N-01 | F-08 残句“当前命中居中滚动”无断言 | `_view-src04.mjs` 增加长文件查找 `value_690` 滚动/居中（中心偏差 ≤35% 卡片高、`scrollTop>100`、视口内）；SRC-04 113/0 ×3（随后按 N-11 删除 1 条重复断言，最终 112/0）；复审移除 `scrollIntoView`/改 `block` 会红 |
| content | N-02 | `_view-src02.mjs` 一处恒超时死等待 | L4→L3 并断言；另补 gutter 全量对齐轮询；SRC-02 64/0（单跑 8.8s，修复前 11.2s）；裸等待全量迁移/allowlist 登记 accepted-boundary（tests/README） |
| content | N-03 | CRLF 夹具工作树 CRLF 但 index 仍 LF（验收时未提交/未暂存） | 交付边界：提交前 `git add -A` 后核对 `git ls-files --eol` 为 `i/crlf w/crlf attr/-text`；本 PR 已核对 3 个 `*crlf*` 夹具均为 `i/crlf w/crlf attr/-text`，`.gitattributes -text` 保证工作树字节原样入 index；tests/README 与 §6.2 记录 |

### 3.2 P3 处置摘要

- **runtime**：N-03 DLV-04 门禁说明已改；N-04 DLV-05 README/RUN-11/tests README/RUN-07 已改；N-05 注释 ID 不再算契约；N-06 RUN-10 30 列输出==40 列且存在 >30 列行，ioctl/100 回退来源登记边界；N-07 DLV-05 补类别/小类 `--list` 过滤（41/0）；N-08 `launchBrowser` 加 child error 处理；N-09 harness-selftest 接入 run-all/CI（74 项）；N-10 `instances --json` 协议错误纳入清理。R-1..R-6 已修（stop 先刷新记录、文档、RUN-08 全局存活断言、DLV-05/RUN-09/RUN-10 文案、quality 提示、selftest 接入）；ioctl 回退来源为接受边界（RUN-10 已知边界/最终报告）。
- **settings**：N-03 `PROBE_BUDGET=5s` 入 SET-06 契约组；N-04 早期 multipart/TLS>1MB/请求级错误 field:null 入 SET-07 已知边界；N-05 architecture stream 200 NDJSON/commit 409/500 已改；N-06 陈旧 Wave 3 注释已清；N-07 SET-10 README/SET-04 措辞已改；N-08 SET-11 持久化根断言精确解析 `[roots]` 路径/顺序，legacy root 成功路径改用不同目录并精确断言（66/0）。
- **security**：N-02 `_http-06` 隐藏路径加强为 200+非空+非错误页；`boundary.mjs` 的 SEC-03 “无 safe 拦截”/目录 zip status-only 与 `_boundary-10` status-only 行（随后均有内容断言）登记为接受边界；N-03 D8 空目录 SPA 行为经复审探针验证正确（不挂 dirrows、不消费记录、errors=[]），仅自动化仅覆盖整页导航，登记接受边界；N-04 契约“18 个岛”已修。
- **content**：N-04 SRC-04 README `≤900`/矩阵 600ms 已修；N-05 MD-05 resize 重排归 EXP-03；N-06 TOC 落点/spy 由 UI-05 交叉覆盖（登记边界）；N-07 A3b 委托契约未新增（行为测试充分，登记边界）；N-08 MD-05 复制=DOM innerText+末行（登记边界）；N-09 SRC-02 打印静态契约（登记边界）；N-10 feature-map 仅 token/模块级校验（登记边界）；N-11 重复断言已删（SRC-04 112）。
- **archives**：N-3 矩阵收紧、N-4 ARC-03:24、N-5 MED-03:78、N-6 MED-01 措辞、N-7 EXP README、N-8 tests/README+AGENTS 增加 `7z`/expect 前置、N-9 ARC-03 边界/测试名/evil-nested 均已修；R-1 ARC-03 新行自动化列改 `集成`；R-3 夹具 README 补运行时生成加密/构造包；R-4 `leak.7z` symlink 加 Windows 守卫并显式记录跳过；R-2 decoder 原文参与多卷/不支持/损坏子串标题分类（固定文案、无原文/路径泄漏）登记接受边界。
- **ui**：N1 矩阵行（UI-01/12/13/MED-03）已改；N2 顺序已由 contracts 锁并修正文档；N3 safe-area 入 UI-13 契约组（四种 `env(safe-area-inset-*, 0px)`），UI-13 50/50；N4 `visual-capture.mjs` 改为仓库相对路径/随机临时目录与端口/当前 release 或 `MIRADOR_BIN`，README 如实记为“当前复跑 13/15 逐像素一致，设置两页含随机路径/端口；历史 before/after 15/15 证据有效”；N5 css-stats 删除伪条目 `to`；N10 UI-10 immediate cleanup 措辞已改。
- **backend-arch**：N-03 selftest 接入；N-05 architecture URL/stream 映射与 `http.rs` 注释已改；N-06 PLG-09/06/10 旧契约表述已改；N-09 `_runtime-helpers` TOML 解析迁入 `runtime-contract.mjs`；N-10 ui_12 源码测试与 8 处接线例外已登记；N-11 settings.rs 注释已改；N-04/N-07/N-08 及 F-06 残余 URL 字面量登记接受边界（见 §7 第 11 项）。
- **frontend-arch**：N1/N2 已关闭；N4 陈旧注释已修（UI-10/SRC-02/roots.ts/limits.ts/contract 18 岛）；N3（离线/源码大文件 256K 与 server/loading 场景枚举无 parity）、N5（错误页 fallback 的 `data-current-path` 差异）、N6（`bootStandalone` 保留导航加载、仅 UI-07 人工注入标记验证）、N7（`markError` 与 `IslandRuntime.report` 两份同格式诊断、`app.ts` 丢弃文档级服务 cleanup）、N8（594 条跨层覆盖/四层未收敛/JS↔CSS 状态属性无共享声明）、N9（`chrome.ts` 标题 `h1` 硬编码）逐项登记为接受边界（见 §7 第 8/11/12 项）。

## 4. 故障注入（反向验证测试会红）

在 `/tmp/mirador-fault` 独立副本（不修改主工作树）逐项注入后恢复，结果见 [`fault-injection.txt`](../evidence/2026-12-30/final-acceptance/fault-injection.txt)：

| 类别 | 注入 | 预期/结果 |
|---|---|---|
| 固化缺陷（D2） | 删除 `editor_setup` 的 stored TLS 覆盖 | `unit_settings tls_pending_removal` **FAILED**（1 failed） |
| 固化缺陷（D3） | `mime.rs` 将 audio/video 归文本 | `unit_media plain_text_in_audio_video` **FAILED** |
| 固化缺陷（D8） | `page_islands` 恢复空目录 dirrows | `unit_ui every_page_kind...` **FAILED** |
| 安全边界 | `path_policy::is_contained` 恒 true | `unit_security` **FAILED**（2 failed：SEC-04 越界链接、SEC-10 跨根/软链接） |
| flaky 常量/契约 | `HOVER_DELAY 150→100` | `check-source-contracts` **FAILED**（BRW-08 hover preheat delay） |
| 空壳/架构门禁 | `src/server/url.rs` 加 `use super::*;` | `check-source-contracts` **FAILED**（ARCH glob） |

结论：关键修复的测试不是恒绿；安全/架构门禁可拦截回归。（故障注入执行时源码契约为 64 项；后补 CSS 顺序/安全区与 SET-06 探测预算 3 项后为 67，见 §3.2。）

## 5. 稳定性与全量回归

- **曾 flaky 场景复跑**：`BRW-08 + UI-03` `--jobs 1` **10/10** 通过；`SET-02 + SET-06` `--jobs 1` **5/5** 通过（日志 `.logs/audit/flaky/`，摘要见证据 `flaky-summary.txt`）。
- **全量 `bash tests/run-all.sh`**：最终代码/文档状态下连续通过（见 §8 最终计数与证据 `run-all-1-summary.txt`、`run-all-2-summary.txt`）。全量包含 typecheck、fmt、clippy、cargo test、feature traceability、source contracts、harness selftest、doc links、CSS/JS 基线、代码规模、audit/deny、release 构建、93 功能集成、baseline-probe 111、源码性能、产物冒烟。
- **复审过程中发现并修复的测试问题（非产品回归）**：
  - SRC-04 新增长文件查找测试改变了后续 target 居中测试的页面状态；已调整顺序并增加可观测居中等待；修复后 SRC-04 113/0 连续 3 次；按复审 N-11 删除 1 条重复断言后 112/0，最终两轮全量通过。
  - RUN-08 新增“unit stop 后全局仍运行”断言误用无 cookie clean URL 404 语义；改为重新交换全局链接 303；RUN-08 118/0。
  - 首轮 Wave 4 全量发现 DLV-05 runner-probe 缺 `mkdir` 与 PLG-10 旧 `field:null` 期望，均属测试适配并已修复（记录在 Wave 4 报告）。
- **复审员独立实跑**：runtime 25 条/16 场景 1608 断言；settings 12 场景 1113 断言；ui 50/50 + UI 12 场景 655 断言；content 13 条 + 9 场景 1547 断言；archives 19 条 + 14 场景 1909 断言；security 10 条 + 17 场景 2509 断言；backend-arch 25 条 + 6 场景 757 断言；frontend-arch 23 条 + 7 场景 562 断言；均 0 failed（各自报告）。

## 6. 最终计数与交付状态

### 6.1 计数（最终全量）

- Rust：**621 passed / 0 failed / 1 ignored**（`cargo test --locked`；`--list` 622）。
- 功能集成：**93 features / 10401 assertions / 0 failed / 0 zero-assertion**。
- 分支行：**1605**；源码契约：**67** 项；文档链接：**2540**（最终报告/证据/索引登记后）；harness selftest：**74**。
- 代码规模：生产 **194** 文件 / 测试 **289** 文件 / 生产函数 **2375**，超限 0；CSS 17 stylesheets / 594 overrides within budget；JS baseline ok。
- BACKLOG：168 条 = 166 fixed+verified + 2 accepted-boundary + 0 open；Wave 5 复审新发现表见 `.logs/audit/BACKLOG.md` 末尾。
- **后续调整**：2026-12-30 用户要求移除旧共享 `[plugins]` 忽略诊断并改为静默忽略；本报告计数（含 10401 断言、2540 文档链接）为当时总数，当前文档链接总数更新为 2547（其余计数不变），见 [`2026-12-30-legacy-plugins-silent-ignore.md`](2026-12-30-legacy-plugins-silent-ignore.md)。

### 6.2 交付清单（未提交状态）

- 工作树：**605** 个文件（410 修改、19 删除、176 新增；不含 `target/`、`web/dist/`、`web/node_modules/`、`.chrome-for-testing/`、`.logs/`）；验收时未 commit/push，随后按用户指令以独立分支 PR 提交并 squash 合并到 `main`；未打 tag、未发 Release。
- 提交前检查：
  1) 已核对：`git add -A` 后 3 个 `*crlf*` 夹具 `git ls-files --eol` 均为 `i/crlf w/crlf attr/-text`（`.gitattributes -text` 保证入 index 时保持字节）；
  2) `git status --short` 复核新增夹具/测试/文档与预期一致（不含 `target/`、`web/dist/`、`web/node_modules/`、`.chrome-for-testing/`、`.logs/`）；
  3) 提交信息按 AGENTS 约定（中文、`fix:` 等前缀），以独立分支 PR 合并到 `main`；是否发版按用户后续指令。
- 环境：macOS 27.2.1（arm64）、Rust 1.101.0、Node v22.22.3、Chrome for Testing、系统 `7z`（p7zip 26.06 / CI 使用 p7zip-full）与 `expect`。

## 7. 接受边界（逐项登记）

以下为复审确认的经确认边界；均有规范/README/测试或门禁保护，不阻断清零。完整理由见对应最新日志、`reaudit-*.md` 与 Wave 4 报告 §6。

1. **arch F-03**：配置/CLI/overlay 单点 + 20 字段完整性守卫；设置页可见字段仍逐字段映射（漏映射由 `field_completeness` 红灯）。
2. **arch F-04**：`offline::doc_kind` 打包后缀规则、Markdown/离线两套输出编码器、`file_link_scene` vs `nav_link_scene` 图标差异保留；核心路径/词法规则已单点，A3b 差分验证无隐藏行为差异。
3. **arch F-08/F-09 / runtime F-11**：`archive_unlock.rs`/`browse.rs` 大拆分与 `content.rs` 渲染/流式再拆未做；run-unit/global 保存成功/重启/失败响应、校验/回滚范围、runtime 构造保留差异（共享 shell/session/process/helper）；生命周期协议仍跨 main/instance/process/save/boot，由 RUN-07/08/09 覆盖。
4. **arch F-10**：错误响应 envelope 未统一；12 处 not-found 文案常量未抽；revision 冲突已 typed。设置页早期 multipart 4 类/TLS>1MB/请求级错误 `field:null` 已登记。
5. **arch F-12**：生产 `RunningState/RuntimeSnapshot/RuntimeSettings` 字段与 `AppState` 少数测试字段仍 `pub`（共享 `tests/support/runtime_fixture.rs` 已抽公共构造；后续可用 `test-support` feature 收敛公开面）。
6. **arch F-13**：`instances --json` 缺 `pid/code/profile/config_id/settings_path` 等私有字段时由 `runtime-contract.mjs` 集中补读 TOML；`settings-link` 无 `--json`、无停止子命令；停止协议由 `runtime-contract.mjs` 命名。
7. **arch F-15**：`ArchiveStore` 使用 `tempfile` 进程私有 `mirador-archive-*` 根 + owner lock + 24h 清理，解压目录 0700（`arc_03` 单测锁定）；未加 temp base 注入。
8. **arch-frontend F3/F11/F12/F13（含复审 N3/N6/N7）**：跨语言 roots/format/loading 场景双份（共享 TS 模块 + parity/集成/契约）；`nav.tsx`/`archive.ts`/`app-shell.ts` fetch/超时未统一；hlworker 内联生成与高亮多份（需改 build.rs/assets/offline，后续任务）；app-shell 模块级 boot 生命周期未显式 cleanup。复审 N3：共享 256K 常量已由 `source.ts`/`code.tsx`/导出复用，但 `src/offline.rs` 内联 256K 与 `source.ts` 另一处 256K 常量尚未回填共享值，server 场景字面量（`browse/rows.rs`、`browse.rs`、`page/error.rs` 等）与客户端 `LOADING_SCENES` 枚举无 parity（当前服务端值 ⊆ 客户端集合、未知回落 generic；场景文案/行为由 UI-05/UI-12 覆盖）。复审 N6：`bootStandalone` 仍安装 `installNavigationLoading`，其 `data-loading-scene` 仅由 UI-07 人工注入链接验证，产品 settings/roots 页面无 `data-loading-*` 标记（UI-12 结构断言锁定独立页不装 table-layout/history-back）。复审 N7：`app-shell.ts::markError` 与 `IslandRuntime.report` 各自生成 `${name}: ${message}`/`[mirador] island … failed` 两份同格式诊断；`app.ts` 丢弃 `mountMediaViewer()`/`mountTitleTooltip()` 返回的 cleanup（两者为文档级服务，不随页面清理）。以上均登记为接受边界，不影响行为/安全。
9. **测试与契约**：`ui_12_shell_contract.rs` 5 个源码级测试/51 断言 + contracts 8 组存量接线/公式例外（tests/README 列表）；UI-02..05 authored CSS 与 `ui_06/09/10/12` `app_css()` 压缩串断言；MED-03 2 个窄控制协议契约；EXP-03 CORS 成功分支用 `_web-pure.mjs` Node 桩网络断言（无头 Chrome 不可达）；裸 `await page.waitFor` 全量迁移/静态 allowlist 未落地（约 846 处裸等待/31 `mustWaitFor`，`_view-src02` 死等待已修）；feature-map 行级映射校验仅到 token/模块/场景级；MD-05 >256K 复制与 DOM innerText 比对、SRC-02 打印静态契约、A3b 委托契约未新增（行为测试充分）。
10. **设置/插件**：Windows 盘符平台权威差异、客户端/服务端校验双份、全局 formatter 错误字段文案模式兜底、`save_form` 早期 multipart 字段:null、`compose_for_test` 为 `#[doc(hidden)]` 测试 seam、全局设置页不展示共享配置诊断；旧共享 `[plugins]` 表已按用户要求改为静默忽略（不再产生/展示忽略诊断，2026-12-30 后续调整见 [`2026-12-30-legacy-plugins-silent-ignore.md`](2026-12-30-legacy-plugins-silent-ignore.md)）。
11. **架构残余（含复审 N4/N5/N7/N8/N9）**：`settings_ui` 内部 7 文件 SCC（ARCH 按顶层组聚合）；`RuntimeSettings`/`location` 14 处直接 `lock().unwrap()`；`settings_link` access URL、`archive_access` marker、`tls` 重定向少量字面量；`app_shell.rs` 手写 `.md` 骨架判断（隐藏 `.md` 骨架 Doc vs `mime` Binary，`src_01` 锁定）；`chrome.ts` 标题 `h1` 硬编码（复审 N9：`SHELL_CHROME_CREATE` 只声明 tag/class/id/label，直出页 `topbar_title_html` 为 `<div class="topbar-title"><h1>…</h1></div>`，`ui_12` 仅断言 create.title 的 tag/class）；复审 N8：CSS 仍保留 594 条跨层覆盖预算与 m3/base/shell 四层（预算=当前值，任何新增重复即失败；`css-stats-after.json` 1268→594/7956→7282），`data-nav-open`/`data-has-toc`/`data-table-layout` 等 JS↔CSS 状态由 BRW-08/MD-05/UI-02 规范声明而无共享常量，ownership 门禁只覆盖 settings/format/media/archive 四文件；复审 N5：直出/服务端错误页 `data-current-path=""`，浏览器网络/解析失败走 `app-shell.ts` `fallbackPayload` 时写入尝试路径（UI-12 断言 fallback `currentPath === "home.md"`），`ui_12_shell_contract` 只比对模板/body/岛清单、不比对该属性，属仅展示性差异。
12. **安全/UI/归档/内容边界**：`boundary.mjs` SEC-03 “无 safe 拦截”/目录 zip status-only 与 `_boundary-10` status-only 行（随后有内容断言）；D8 空目录仅整页导航自动化、SPA 行为复审探针验证正确；`archives R-2` raw decoder 原文参与多卷/不支持/损坏子串标题分类（固定文案、无原文/路径泄漏）与 `leak.7z` Windows symlink 跳过；视觉证据当前脚本复跑 13/15（设置两页随机路径/端口），历史 before/after 15/15 有效；UI-13 无头 Chrome `env(safe-area-inset)=0`，env 偏移由契约固定；RUN-10 无效/缺失 `COLUMNS` 的 ioctl/100 回退来源仍为弱断言（30 列钳制已强断言：30 列输出与 40 列完全一致且存在 >30 列行），登记为接受边界。
13. **交付边界**：CRLF 夹具 index 待 `git add` 后核对（见 §6.2）；未提交/未发版符合用户当前授权。

## 8. 证据与最终全量

- 独立复审报告（8 份）：[`reaudit/`](../evidence/2026-12-30/final-acceptance/reaudit/)（由 `.logs/audit/reaudit-*.md` 原样复制为 `.txt`）。
- 故障注入：[`fault-injection.txt`](../evidence/2026-12-30/final-acceptance/fault-injection.txt)（隔离副本；主工作树未变）。
- 当前全量摘要：[`run-all-1-summary.txt`](../evidence/2026-12-30/final-acceptance/run-all-1-summary.txt)、[`run-all-2-summary.txt`](../evidence/2026-12-30/final-acceptance/run-all-2-summary.txt)；曾 flaky 复跑：[`flaky-summary.txt`](../evidence/2026-12-30/final-acceptance/flaky-summary.txt)；定向复跑（去重前 113/0 ×3）：[`src04-recheck-1.log`](../evidence/2026-12-30/final-acceptance/src04-recheck-1.log)、[`src04-recheck-2.log`](../evidence/2026-12-30/final-acceptance/src04-recheck-2.log)、[`src04-recheck-3.log`](../evidence/2026-12-30/final-acceptance/src04-recheck-3.log)；证据索引：[`README.md`](../evidence/2026-12-30/final-acceptance/README.md)。
- Wave 4 报告与证据：[`2026-12-29-remediation-wave4.md`](2026-12-29-remediation-wave4.md)、[`evidence/2026-12-29/remediation-wave4/`](../evidence/2026-12-29/remediation-wave4/)；Wave 1–3 报告见 [`reports/README.md`](README.md)。
- **最终两轮全量**（本报告、证据、索引与计数全部登记后的当前状态）：连续两轮 `bash tests/run-all.sh` 均 `ALL LOCAL CHECKS PASSED`；Rust **621 passed / 0 failed / 1 ignored**；93 features / **10401 assertions** / 0 failed / 0 zero-assertion；分支行 **1605**；源码契约 **67**；文档链接 **2540**；代码规模 194/289/2375 超限 0；harness-selftest **74**；性能与产物冒烟通过。两轮均无失败、无重试。摘要见 `run-all-1-summary.txt`、`run-all-2-summary.txt`。
- **CI 交付修正（PR 阶段）**：首次 PR CI 在干净检出环境发现 2 处指向本地 `.logs/audit/` 的 Markdown 链接（Wave 2 报告 BACKLOG 与最终验收报告复审输入）；已改为本地台账代码路径并链接入库 `reaudit/` 证据。`tests/check-doc-links.mjs` 跳过本地 `.logs` 与 `format-tools` 子模块（均非主仓库文档），本地与 CI 扫描一致；入库文档链接最终为 **2547**（历史计数 2540 保留于本轮验收记录）。第二轮 CI：Windows `unit_plugins` 因 `overrides` 测试辅助被误标 `#[cfg(unix)]` 编译失败，已改为跨平台；Linux 功能集成 4 条中文长名布局断言因缺少 CJK 字体的回退字形度量失败，CI Linux job 安装 `fonts-noto-cjk`，并在 `tests/README.md`、UI-02/UI-13 规范与 CI 步骤登记。第三轮 CI：Windows `unit_ui` 多根契约测试因 fixture 根未 canonicalize（Windows `\\?\` 前缀导致包含判断失败）失败，已在 `multi_state` 规范化；Linux 安装 CJK 字体后 UI-01/UI-02/UI-13 长名断言通过，余 2 条失败：MED-03 快速连按 PageDown 的索引闭包竞态（产品修复：媒体播放列表 hook 用同步 ref 推进索引；集成改为同一任务内连续 3 次事件确定性覆盖）与 UI-13 根目录行渲染等待（测试补齐同步），两场景定向均通过（MED-03 95/0、UI-13 75/0）。第四轮 CI：Windows 全部通过（`overrides` 跨平台与 UI-12 根规范化生效）；Ubuntu `unit_settings` 的 SET-06 上传探测偶发失败——Linux 并发 fork/写入窗口的 ETXTBSY 瞬态启动错误被误判为“不是该格式化器”；身份探测已加入与格式化执行一致的瞬态 spawn 重试（`ExecutableFileBusy`/`Interrupted`/`WouldBlock` 最多 9 次、每次 10ms），SET-06 规范同步，本地 `unit_settings set_06` 7/0。

## 9. 后续建议

- 按用户指令走 PR 合并流程（本报告随 PR 提交）；是否发版/打 tag 按后续指令；提交前 CRLF 核对已完成。
- 非阻断后续任务（可选）：hlworker 迁移为 TS Worker 入口并共享高亮规则；`archive_unlock`/`browse`/`content` 继续按职责拆分；`global.rs` 之外错误 envelope/文案常量统一；harness `test-support` feature 收敛公开面；裸等待静态 allowlist；`check-feature-map` 行级断言映射增强；补齐 MED-03/MD-05/SRC-02 等少量 P3 测强项。
