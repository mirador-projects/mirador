# Wave 2 修复记录：security + browse 域测试/夹具/规范真实化

- 任务：共享 `task-11`（Wave 2 · C 批 security + browse）
- 依据：`.logs/audit/security-browse.md`、`.logs/audit/REMEDIATION-PLAN.md`、`.logs/audit/BACKLOG.md`、`.logs/audit/DECISIONS.md`
- 范围：`tests/integration/{security,browse}/**`、`tests/unit/{security,browse}/**`、`tests/fixtures/{security,browse}/**`、`docs/features/{security,browse}/**`；只写本文件
- 约束遵守：未改生产代码（`src/**`、`web/**`）、未改共享文件（`tests/support/harness.mjs`、`tests/check-*.mjs`、`tests/run-feature.mjs`、`tests/feature-taxonomy.json`、`docs/architecture.md`、`docs/testing/**`、`CHANGELOG.md`、`AGENTS.md`、`tests/README.md` 及其他域文件）；未 `--write` feature map；保留 Wave 1 对 `browse/_helpers.mjs` 与 `_nav-08.mjs` 的修复（`readNavTimeLog`、悬停时间戳断言原样保留）。
- 说明：工作区同时有其他域 Wave 2 改动；下文测试结果均为本域定向结果，跨域检查的失败另行标注。

## 1. Finding 处置总览

| 编号 | 级别 | 处置 | 状态 | 摘要 |
|---|---|---|---|---|
| SB-01 | 高 | 保留 Wave 1 修复 | fixed（Wave 1） | 未重做；`_nav-08.mjs` 悬停时间戳、`_helpers.mjs` `readNavTimeLog` 原样保留 |
| SB-02 / D11 | 高 | 修测试 + 规范 + 夹具 README | fixed+verified | BRW-03 不可读根改为真实二进制启动失败；删死 403 根分支；集成不再误报 skip |
| SB-03 / D10 | 中 | 修测试 + 规范 + 夹具 README | fixed+verified | BRW-01 区分真实浏览器 app-shell 与 `?download=1`/非导航直出首屏 |
| SB-04 / D8 | 中 | 本波不改，记录 | deferred → Wave 3 | 空目录 `dirrows` 仍挂载/消费记录；需生产修复，规范暂保留（待 Wave 3 对齐） |
| SB-05 / D15 | 中 | 清理过期文档 + 补测 | fixed+verified | SEC-09 删除设置 HTTPS/Secure/设置端口 308 过期声明；补空 Host/相对目标/非法 Host 字符测试 |
| SB-06 | 中 | 校正矩阵/验证映射 + 补测 | fixed+verified | SEC-03/06/07、BRW-09 自动化列按实际覆盖校正；SEC-06 补 `?open=` 单元断言 |
| SB-07 | 中低 | 修夹具 README/注释 + 清未用夹具 | fixed+verified | BRW-02 `.page-actions`/media 路径、BRW-05/06/07/09 说明、SEC-09 README；删除 2 个未用夹具文件 |
| SB-08 | 低 | 修弱/条件/恒真断言 + 时序清理 | fixed+verified（时序常量见待办） | `brw_06` `//sub` 改为无条件；`sec_09` 恒真改 Cookie 结构断言；devnull/SVG 负向断言可证伪；BRW-02/04 负向等待改 `settle` |
| SB-09 | 低 | 去跨类别夹具耦合 + helper/契约串收敛 | fixed+verified | SEC-10/BRW-09 加密 ZIP 由本域 helper 现场生成 ZipCrypto；HTML/nav helper 与 SVG CSP 常量收敛 |
| SB-10 | 低 | 记录，不改 | deferred → Wave 4 | `app_shell` 与 `routing/content` 重复分类属架构工作流；BRW-08 CSS 字符串契约仍存 |

## 2. 逐条修复说明

### SB-02（D11）BRW-03 不可读根：启动失败替代死 403 分支

- **测试** `tests/integration/browse/_directory-03.mjs`
  - 新增 `spawnSync`（`:2`）；`lockedRoot` 真正 `chmod 000`（`:97`，此前漏写导致分支永不执行）；删除 `withServer({ root: lockedRoot })` 死分支。
  - 新增真实二进制启动断言（`:291-311`）：`run brw03-locked-root --root <lockedRoot> --port 0` 非零退出，stderr 含 `根目录无法读取（权限不足）`；非 root 下实际执行（`[ok] BRW-03 unreadable root fails CLI startup`、`[ok] ... reports the permission error`），root 用户下用准确的 skip 文案。
- **规范** `docs/features/browse/directory/BRW-03.md`
  - 行为（`:22`）：子目录 000 → 403；根 000 → 真实二进制启动失败（与 BRW-07/RUN-02 一致），进程内单元仍覆盖 403。
  - 分支矩阵（`:38-39`）：拆成「`read_dir` 失败（子目录）| 单元 + HTTP」与「不可读根 | 单元 + 集成（启动失败）」。
  - 验证映射与已知边界（`:50`、`:55`）同步。
- **夹具 README** `tests/fixtures/browse/directory/BRW-03/README.md:9`：补充 `root-locked/`（临时配置 + 权限 000 → CLI 启动失败，不是 403 页面）及 `root-link` 无障碍说明。

### SB-03（D10）BRW-01：真实浏览器 app-shell vs 直出首屏

- **测试** `tests/integration/browse/_directory-01.mjs`（`:704-748`）
  - 阻断 `app.js` 后先真实导航 `/`：断言 `data-app-shell="1"`、`data-islands=""`，再断言 `{skeleton:'dir', rows:0, toolbar:false}`（新增 2 条断言）。
  - 再导航 `/?download=1`：保留原有移动工具栏/默认摘要/disabled/服务端顺序断言，并把文案从 "without JS ..." 改为 "direct SSR first paint (?download=1) ..."。
  - 清理未使用导入 `sleep`、`sleepMs`；`_directory-04.mjs` 清理未使用 `waitBack`。
- **规范** `docs/features/browse/directory/BRW-01.md`
  - 行为（`:22`）明确：服务端直出页无 JS 时是默认顺序 + 禁用按钮 + 默认摘要；真实浏览器顶层导航先命中应用壳（UI-12，无 JS 降级已移除）。
  - 分支矩阵（`:48-49`）：`无 JS 首屏` 拆为「真实浏览器导航（含阻断 app.js）→ 应用壳」与「直出首屏（`?download=1`/非导航 HTTP）→ 完整服务端直出」。
  - 验证映射（`:62`）与已知边界（`:76`）同步 D10 口径。
- **夹具 README** `tests/fixtures/browse/directory/BRW-01/README.md:9,11` 同步更新。

### SB-05（D15）SEC-09：清理设置 HTTPS/Secure/设置端口 308 过期声明并补边界测试

- **规范** `docs/features/security/http/SEC-09.md`
  - 删除分支矩阵 `设置端口明文 308` 行；矩阵非法输入补 `\`、控制字符（`:41`）。
  - 已知边界（`:63`）重写为「设置页只报告/回显 TLS 状态，不加载证书」，删除「设置链接 HTTPS 依赖保存的 TLS 配置 / 证书移动导致设置进程启动失败」的过期说法；openssl 边界改为「真实二进制集成（Linux CI 与本地 macOS；Windows 不跑集成）」；Host 边界补「缺失或空 Host 回退」与非法 Host 集合。
- **夹具 README / 注释**
  - `tests/fixtures/security/http/SEC-09/README.md:11,13`：补空 Host/相对目标/`\`/控制字符；设置链接/设置进程改为回环 HTTP + Cookie 无 Secure。
  - `tests/integration/security/_http-09.mjs:1-3` 与 `tests/unit/security/http/sec_09_tls_secure_cookie_and_redirect.rs:1-2` 注释改为 loopback HTTP / never-Secure。
- **补测** `tests/integration/security/_http-09.mjs:254-268,302-303`
  - 新增 `empty Host falls back to listener address`、`relative target gains a leading slash` 两组 `assert308`（各 8 条）；非法 Host 增 `\` 与控制字符（各 3 条）。均通过。

### SB-06 分支矩阵自动化列校正与补测

- **SEC-03** `docs/features/security/boundary/SEC-03.md:37-39,45-46`：`无 safe 拦截`、`无 safe 门禁` 改为「集成」；`HTML 原字节直出` 改为「集成（单元见 SEC-06）」；验证映射移除单元未覆盖的声明，注明 HTML 原字节直出单元见 SEC-06。
- **SEC-06** `docs/features/security/http/SEC-06.md:38,45`
  - `无第二 origin` 自动化改为「集成（运行记录/无 302）+ 跨功能点单元（旧 CLI 参数见 RUN-01/SET-01）」。
  - `无 open 门禁` 保留「单元 + 集成」并在 `tests/unit/security/http/sec_06_html_documents_source_download.rs:55-67` 补 `?open=deadbeef` 的 HTML 原字节（无 CSP）与 Markdown 渲染单元断言；验证映射同步。
- **SEC-07** `docs/features/security/http/SEC-07.md:50,59`：SVG 行改为「直开/图片/下载（归档内 SVG 见 SEC-06）」；验证映射与 `sec_07_subresources_svg_and_headers.rs:484-486` 注释同步（归档内 SVG 由 SEC-06 覆盖）。
- **BRW-09** `docs/features/browse/directory/BRW-09.md:52,75`：`nav 展开状态` 行改测多根默认收起/内存展开/刷新收起；注明 SPA 换页保持与旧 key 忽略的浏览器断言由 BRW-08 单根覆盖；验证映射（`:75`）同步。
- **BRW-06 夹具 README** `tests/fixtures/browse/directory/BRW-06/README.md:10`：`_nav` 目录版本由 BRW-07 单元覆盖（非 BRW-06 单元）。

### SB-07 夹具 README / 注释 / 未用夹具

- `tests/fixtures/browse/directory/BRW-02/README.md:11`：按 `more.ts` 现行行为改写：打开菜单会清除 `.page-actions` 的 `hidden`，第 3 项可见可点，与规范/集成一致。`:18`：删除不存在的 `tests/fixtures/media/root` 引用，改为本夹具 `root/` 自带小样例。
- `tests/fixtures/browse/nav/BRW-07/README.md:10`：不可读根改为「真实二进制启动失败；进程内单元仍覆盖 500」。
- `tests/fixtures/browse/directory/BRW-05/README.md:8-9`：补 `root-link`、`q"x;y`、`nested.zip`。
- `tests/fixtures/browse/directory/BRW-09/README.md:5,13`：加密归档现场生成、SPA/旧 key 交叉引用 BRW-08。
- `tests/integration/browse/_directory-09.mjs:330-333`：删除旧 "namespaced per root" 注释，改为文档级内存会话。
- 删除未用夹具：`tests/fixtures/security/boundary/SEC-03/root/note.markdown`、`tests/fixtures/security/boundary/SEC-04/root/data.bin`；同步 `SEC-03/README.md:5` 与 `docs/features/security/boundary/SEC-04.md:49`。

### SB-08 弱/恒真/条件断言与固定时序

- `tests/unit/browse/directory/brw_06_routes_mime_downloads.rs:65-67`：`//sub` 条件断言改为无条件 `301` + `/sub/`。
- `tests/unit/security/http/sec_09_tls_secure_cookie_and_redirect.rs:180-197`：删除恒真 `!contains("tls")`，改为 Cookie 名 `mirador_settings_session_`、64 位十六进制 token、不泄漏 `unit-csrf` 的结构断言。
- SEC-04 设备链接负向断言可证伪化：
  - `tests/unit/security/boundary/sec_04_...rs:156-163`：`<h1>无法访问</h1>`、`无法打开这个地址`、不泄漏 `/dev/null` 目标路径。
  - `tests/integration/security/boundary.mjs:219-221`：同类 403 错误页 + 不泄漏 `/dev/null`。
- `tests/integration/security/_http-07.mjs:274-285`：SVG 直开负向断言改为可观测文档状态：`image/svg+xml` + `readyState=complete` + 内联探针脚本仍在 DOM + `dataset.x` 未产生（替换固定 1200ms 负向等待）。
- 固定 sleep 清理：
  - 新增 `settle(page)`（`tests/integration/browse/_helpers.mjs:322`，等待两个 rAF，用于负向结果断言）。
  - `_directory-04.mjs` 4 处负向等待改为 `settle`（`:118,224,235,240`），移除 `sleep` 导入与未用 `waitBack`。
  - `_directory-02.mjs` 7 处负向等待改为 `settle`（`:167,190,196,202,232,340,438`），移除未用 `sleepMs`；保留的触屏按压/提示 short wait 已加注释说明其观察真实 UX 定时器（450ms 按压、hover-only 提示），不是同步手段。
  - `_directory-03.mjs`、`_directory-01.mjs`、`_directory-05.mjs`、`_directory-06.mjs`、`_directory-09.mjs` 无固定 sleep。
  - `_nav-08.mjs` 的 Wave 1 时间戳断言未动；其余短等待（hover/touch/加载探测）属真实时序语义，保留。

### SB-09 跨类别夹具耦合、契约串与 helper 重复

- **加密 ZIP 去 ARC-05 耦合**：
  - `tests/integration/browse/_helpers.mjs:370-501` 新增纯 JS ZipCrypto（PKZIP classic，stored + bit 3 data descriptor）`makeEncryptedZip`/`writeEncryptedZip`；使用 `Math.imul` 保证 key 更新 32 位乘法精确（已验证 `unzip -P secret -t` 通过、错密码拒绝）。
  - `_directory-09.mjs:18-19,49-52` 与 `_boundary-10.mjs:6,30-33` 改为本域现场写出 `encrypted.zip`/`sub/encrypted.zip`（密码 `secret`，条目 `secret.txt`），删除 `ENCRYPTED_ZIP`/`copyFile`/`HERE`/`fileURLToPath` 与 ARC-05 路径引用。
  - 同步 `tests/fixtures/security/boundary/SEC-10/README.md:15` 与 `tests/fixtures/browse/directory/BRW-09/README.md:5`。
- **HTML/nav helper 收敛**：`_helpers.mjs` 新增 `parseJson`、`navNode`、`navNodePath`、`navHrefs`、`emptySection`；`_directory-09.mjs`、`_boundary-10.mjs`、`_directory-03.mjs` 删除本地重复实现并改用共享 helper。`_boundary-10.mjs` 导入 `../browse/_helpers.mjs`（security/browse 同属本审计域；仅余这一处 security→browse helper 依赖，已在脚本中说明理由）。
- **SVG CSP 单一常量**：
  - 集成：`tests/integration/security/_http-helpers.mjs:19` 导出 `SVG_SANDBOX_CSP`；`_http-06/07/08.mjs`、`boundary.mjs` 删除本地副本/字面量；browse `_helpers.mjs:8` 导出 `SVG_SANDBOX_CSP`，`_directory-06.mjs:6,132,173` 改用。
  - 单元：`tests/unit/security/http/common.rs:24` 与 `tests/unit/browse/common.rs:93` 各定义 `SVG_SANDBOX_CSP`；`sec_07`、`sec_08`、`brw_06` 删除本地字面量/常量。
- 保留：严格 CSP 精确串在 JS 集成与 Rust 单元各自保留（跨语言无法共享；属 SB-10/Wave 4 关联项）。

### SB-04（D8，deferred）空目录 `dirrows` 与返回记录

- 未修改 `src/**`、`web/**`，也未把错误行为写入新规范；`BRW-03.md:22,59` 与 `BRW-04.md:56` 原文保留，`_directory-03.mjs` 空态页 `waitForMounted(page, 'dirrows')` 保留。
- 待 Wave 3 按 D8 修生产（空目录不挂载/不消费记录）后，再同步 BRW-03/BRW-04 规范、补空目录返回记录浏览器断言；本报告不将其计为已关闭。

### SB-10（deferred）架构：`app_shell` 与 `routing/content` 重复分类

- 未改生产。仍待 Wave 4 A1/A4 收敛服务端分类源；本轮仅通过 SB-03 修正了测试/规范对入口的口径。BRW-08 单元对压缩 CSS 子串的静态契约（`brw_08_nav_shell_contract.rs:156-201`）也留待 Wave 4 处理。

## 3. 验证记录

**命令与结果（2026-12-29，工作区并行改动中）**

1. `cargo test --test unit_security --locked` → **30 passed / 0 failed**（`finished in 0.67s`）
2. `cargo test --test unit_browse --locked` → **56 passed / 0 failed**（`finished in 0.60s`）
3. `node tests/run-feature.mjs security browse --jobs 1` → **17 features / 2507 passed / 0 failed / 65.3s**
   - BRW-01 128、BRW-02 73、BRW-03 99、BRW-04 52、BRW-05 66、BRW-06 112、BRW-09 166、BRW-07 68、BRW-08 62
   - SEC-03 63、SEC-04 96、SEC-05 141、SEC-10 239、SEC-06 148、SEC-07 294、SEC-08 461、SEC-09 239
4. 关键新增断言的实际命中确认：`node tests/run-feature.mjs BRW-01 BRW-03 --jobs 1` → BRW-01 128/0、BRW-03 99/0；日志含 `BRW-01 real browser navigation with app.js blocked receives the app-shell`、`BRW-01 direct SSR first paint (?download=1) ...`、`BRW-03 unreadable root fails CLI startup`、`BRW-03 unreadable root reports the permission error`（非 skip）。
5. `node tests/check-feature-map.mjs` → `feature map OK: 13 categories, 21 subcategories, 93 features, 1592 branch rows, 93 integration scenarios`（未 `--write`）。
6. `node tests/check-doc-links.mjs` → `doc links: ok (2327 checked)`。
7. `rustfmt --edition 2024 --check`（本域修改的 8 个 Rust 测试文件）→ 通过。
8. `node tests/check-code-standards.mjs` → 本域无超限；当前全仓唯一问题为 `tests/integration/plugins/format.mjs:1 文件 1522 行 > 1500`（其他域并行改动，不在本任务范围）。
9. `node tests/check-source-contracts.mjs` → 运行时出现 **1 条其他域失败**：`[PLG-06] format change event is dispatched: web/src/islands/source.ts 缺少 "new CustomEvent(\"mirador:source-format-change\")"`；本域未改源码契约/生产代码，属 plugins 域并行改动，需由 lead 复跑确认。

**计数影响（供 Lead 同步 CHANGELOG/报告/证据）**
- 本域集成断言：2480 → **2507（+27）**。分项：BRW-01 +2、BRW-03 +1、SEC-04 +1、SEC-07 +1、SEC-09 +22（2 组 `assert308` 各 8 条 + 2 个非法 Host 标签各 3 条）；其余不变。
- 本域分支行：**净 +1**（BRW-01 拆 1 行为 2 → +1；BRW-03 拆 1 行为 2 → +1；SEC-09 删除过期「设置端口明文 308」行 → −1）；当前 `check-feature-map` 输出 1592（= 基线 1591 + 1，工作区含其他域并行改动）。
- Rust 测试数量：不变（`unit_security` 30、`unit_browse` 56；未新增测试函数，仅增强断言）。
- 文档链接：本域未新增/删除文档链接；当前 `check-doc-links` 2327 通过。

## 4. 改动文件清单（本域）

**规范**
- `docs/features/browse/directory/BRW-01.md`、`BRW-03.md`、`BRW-09.md`
- `docs/features/security/boundary/SEC-03.md`、`SEC-04.md`（仅夹具列表去 `data.bin`）
- `docs/features/security/http/SEC-06.md`、`SEC-07.md`、`SEC-09.md`

**夹具**
- `tests/fixtures/browse/directory/BRW-01/README.md`、`BRW-02/README.md`、`BRW-03/README.md`、`BRW-05/README.md`、`BRW-06/README.md`、`BRW-09/README.md`
- `tests/fixtures/browse/nav/BRW-07/README.md`
- `tests/fixtures/security/boundary/SEC-03/README.md`、`SEC-10/README.md`
- `tests/fixtures/security/http/SEC-09/README.md`
- 删除：`tests/fixtures/security/boundary/SEC-03/root/note.markdown`、`tests/fixtures/security/boundary/SEC-04/root/data.bin`

**单元测试**
- `tests/unit/security/boundary/sec_04_path_normalization_symlinks_special_files.rs`
- `tests/unit/security/http/common.rs`、`sec_06_html_documents_source_download.rs`、`sec_07_subresources_svg_and_headers.rs`、`sec_08_methods_errors_cache_and_compression.rs`、`sec_09_tls_secure_cookie_and_redirect.rs`
- `tests/unit/browse/common.rs`、`directory/brw_06_routes_mime_downloads.rs`

**集成测试**
- `tests/integration/browse/_helpers.mjs`、`_directory-01.mjs`、`_directory-02.mjs`、`_directory-03.mjs`、`_directory-04.mjs`、`_directory-06.mjs`、`_directory-09.mjs`（`_nav-08.mjs` 仅保留 Wave 1 改动，本波未再修改）
- `tests/integration/security/_http-helpers.mjs`、`_http-06.mjs`、`_http-07.mjs`、`_http-08.mjs`、`_http-09.mjs`、`_boundary-10.mjs`、`boundary.mjs`

**本报告**：`.logs/audit/wave2-security-browse.md`（唯一新增审计文件）

## 5. 未完成 / 需 Lead 处理项

1. **SB-04（D8）→ Wave 3**：空目录 `dirrows` 仍挂载并消费返回记录；需生产修复后更新 BRW-03/BRW-04 known boundaries 并补空目录返回记录断言。本波未改，避免把错误行为写进规范。
2. **SB-10 → Wave 4**：`app_shell` / `routing` / `content` 重复分类；以及 BRW-08 单元 CSS 压缩子串契约（`brw_08_nav_shell_contract.rs:156-201`）。
3. **计数同步**：请把本域集成断言 +27、分支行净 +1 同步到 `CHANGELOG.md`、Wave 2 报告与证据；本任务禁止改共享文件，未代劳。
4. **时序常量契约**：`RETURN_FLASH_MS = 2200`、`more.ts` 下载关闭 650ms、`dirrows.ts` 按压清除 450ms 仍未加入 `tests/check-source-contracts.mjs`（该文件为共享文件，本波无权修改；Wave 1 只新增了 `HOVER_DELAY = 150` 契约）。相关测试保留真实时序断言，未用探针掩盖。
5. **跨域检查复跑**：并行工作区中 `check-source-contracts` 的 `PLG-06` 失败与 `check-code-standards` 的 `tests/integration/plugins/format.mjs` 超限属其他域；请在全部 Wave 2 合流后统一复跑。
6. **可选后续**：
   - `SEC-09` 的 feature title（taxonomy）仍为“Secure Cookie”，标题来源是共享 `tests/feature-taxonomy.json`，未改；如要更名需在 taxonomy/文档层统一。
   - `BRW-09` 未复制 BRW-08 的多根 SPA 展开保持/旧 key 断言，而是按计划“跨功能点明确交叉引用”校正矩阵；如要求 BRW-09 自持该覆盖，可在 Wave 5 前补充。
   - `SEC-03` 的“无 safe 拦截/门禁”仍无本功能点单元断言（已改矩阵为「集成」）；若要求单元也覆盖，可后续补。

## 6. 摘要（本域 Wave 2）

已按 D10/D11/D15 与本域审计完成 SB-02/03/05/06/07/08/09：BRW-03 不可读根改为真实 CLI 启动失败断言并删死分支；BRW-01 区分真实浏览器 app-shell 与 `?download=1`/非导航直出；SEC-09 清除设置 HTTPS/Secure/设置端口 308 过期文档并补空 Host/相对目标/非法字符测试；按实际覆盖校正 SEC-03/06/07、BRW-06/09 矩阵并补 `?open=` 单元断言；修正 BRW-02/05/06/07/09 夹具 README 与未用夹具；修掉条件/恒真/弱断言并把 BRW-02/04 负向等待改为 `settle`；SEC-10/BRW-09 用本域 helper 现场生成真实 ZipCrypto 加密 ZIP，收敛 nav/HTML helper 与 SVG CSP 常量。SB-04/10 分别留 Wave 3 D8 与 Wave 4。验证：`unit_security` 30/0、`unit_browse` 56/0、security+browse 集成 17 features / 2507 passed / 0 failed（`--jobs 1`，65.3s）。
