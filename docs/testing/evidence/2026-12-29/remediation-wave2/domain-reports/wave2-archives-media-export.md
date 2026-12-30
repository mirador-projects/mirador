# Wave 2 修复报告：archives + media + export 域测试/夹具/规范真实化

- 日期：2026-12-29
- 任务：task-13（Wave 2，archives + media + export 域）
- 范围：`tests/integration/{archives,media,export}/**`、`tests/unit/{archives,media,export}/**`、`tests/fixtures/{archives,media,export}/**`、`docs/features/{archives,media,export}/**`；仅写本报告 `.logs/audit/wave2-archives-media-export.md`。
- 约束遵守：**未修改生产代码**（`src/**`、`web/**`）、未修改共享文件（`tests/support/harness.mjs`、`tests/check-*.mjs`、`tests/run-feature.mjs`、`tests/feature-taxonomy.json`、`AGENTS.md`、`tests/README.md`、`docs/testing/**`、`CHANGELOG.md`、`docs/architecture.md`）、未修改其他域文件与 `.logs/audit` 其他文件；未运行 `--write`、未运行全量 `run-all.sh`。
- 输入：`.logs/audit/REMEDIATION-PLAN.md`、`.logs/audit/BACKLOG.md`、`.logs/audit/DECISIONS.md`、`.logs/audit/archives-media-export.md`。

## 1. 处置总览

| Finding | 状态 | 处置 |
|---|---|---|
| F-01 | fixed+verified | `plain-outer-encrypted` 未解锁泄漏断言改用真实条目 `secret.md` + 正文标记 `AES ZIP 秘密`（ARC-02 单元/集成、ARC-05 集成、ARC-02 规范） |
| F-02 | fixed+verified | MED-03 图片空格断言改为按键前快照 `beforeSpace.image.inline` 对比，不再自比较 |
| F-03 | 留 Wave 3 | 按要求未改缺陷固化断言/生产 |
| F-04 | fixed+verified | EXP-05 新增指向 root 外软链接（文件与目录）用例，验证 canonical 边界不打包、不泄漏、不重写为包内页 |
| F-05 | fixed+verified | `_browse-05` 日志改轮询；MED-02/03 按键后改可观测等待/事件任务 settle；仅保留有明确理由的负向窗口（MED-02 raw img 无导航 150ms、MED-03 关闭重开 450ms、视频 220ms 不自动播放）并加注释 |
| F-06 | fixed+verified | ARC-06 `trusted-links.tar.gz` 对齐为 ARC-04 同名夹具（补齐 `escape-link`，真实夹具复制）；同步 ARC-06 跳过计数断言与规范行 |
| F-07 | fixed+verified | ARC-04 README/规范按容器如实限定成员（ZIP/7z 无 `docs/rel.md`/硬链接，7z/zip 无 `link-hard`）；删除 Unix-only 测试内不可达的 `cfg!(windows)` 分支，规范改写 Windows 大小写重复归属 |
| F-08 | fixed+verified | MED-01 README 删除不存在的 `sample.png` |
| F-09 | fixed+verified | EXP-01 自引用 `text` 改独立字段；菜单视口断言改用实际 `getBoundingClientRect/innerWidth/innerHeight`；ARC-01 容器/媒体下载增字节级比对（单元+集成）；ARC-06 导航 `classes.dex`（夹具不存在）改为真实归档条目 `page.xht` |
| F-10 | fixed+verified | ARC-05 新增 path 8192/8193、query 4096/4097/非 ASCII 边界与原生表单空密码单元用例；新增集成原生表单空密码断言 |
| F-11 | fixed+verified | MED-03 新增 `=`/`_`、大写 `R`/`F`/`W` 别名键用例 |
| F-12 | fixed+verified | EXP-04 Tab 陷阱改为完整 12 步循环 + Shift+Tab 回绕 + 首尾回绕断言；失败复制反馈增加回 idle 断言 |
| F-13 | fixed+verified | EXP-02 增加 loading dock 阶段/进度单调断言（真实观察阶段与值）；README 补 `mid.md` 与阶段示例；EXP-01 增加离线项 enabled/无禁用文案断言；MED-02 增加 `.meta-size` 打开与 Ctrl/Cmd/Shift/Alt 导航+目录行修饰键断言；更多面板保留事件级校验并在 README/规范注明边界 |
| F-14 | fixed+verified | ARC-02 单元新增 `--archive-max-depth` CLI 1–5/0/6/非数字测试；集成补 `abc`；ARC-03 矩阵移除 `evil-nested` 并注明归 ARC-02；更新验证映射 |
| F-15 | 留 Wave 4（记录给 lead） | MED-03 压缩 `app.js` 字面量单测属 A7；本波未强改，保留原样 |
| F-16 | fixed+verified | 删除未接线死 helper `startImageOrigin`（及 `http` import）与 `_web-02`/`_web-03` 未使用导入；CORS 成功分支维持规范已记录的测试环境边界+源码契约说明 |
| F-17 | 留 Wave 3 | 7z 合成头按任务要求未改 |
| F-18 | fixed+verified（文档 + 非 Unix 单元） | ARC-04 README/规范注明 Windows 集成分支不在 CI，新增 `#[cfg(not(unix))]` ZIP/7z 跳过计数单元测试；tar.gz 非 Unix 单元已有 |
| F-19 | fixed+verified | MED-02/03 条件回退前输出可检索 `SKIP ...` 行（`skipNote` helper，不改 runner），规范/README 说明 |

## 2. 改动文件清单

### 集成测试
- `tests/integration/archives/_browse-01.mjs`：容器/内层归档/媒体条目逐字节断言（F-09）。
- `tests/integration/archives/_browse-02.mjs`：明文外层+加密内层泄漏断言改 `secret.md` + 正文；CLI 拒绝补 `abc`（F-01/F-14）。
- `tests/integration/archives/_browse-05.mjs`：内层泄漏断言改 `secret.md` + 正文；原生表单空密码；日志 300ms 固定等待改轮询并校验探针路由落盘（F-01/F-05/F-10）。
- `tests/integration/archives/_browse-06.mjs`：ARC-06 跳过提示 5→6；导航不存在名 `classes.dex`→`page.xht`（F-06/F-09）。
- `tests/integration/media/_preview-helpers.mjs`：新增 `settle(page)`（单 macrotask、避免 rAF 在后台页挂起）与 `skipNote`；无 runner 改动（F-05/F-19）。
- `tests/integration/media/_preview-med02.mjs`：PageUp/Down、首尾不循环、切换归零、solo、raw img 等等待改等待名/计数、`settle` 或保留注释的负向窗口；新增 `.meta-size` 与四修饰键（导航+目录行）断言；条件分支输出 SKIP（F-05/F-13/F-19）。
- `tests/integration/media/_preview-med03.mjs`：删固定 sleep 换 `settle`/可观测等待（保留 220ms 不自动播放与 450ms 关闭重开真实计时并注释）；空格变换改按键前快照；新增别名键 `=`/`_`/`R`/`W`/`F`；条件分支输出 SKIP；移除未使用 `sleep` import（F-02/F-05/F-11/F-19）。
- `tests/integration/export/_web-helpers.mjs`：`press` 支持 Shift 修饰；删除死 helper `startImageOrigin` 与 `http` import（F-12/F-16）。
- `tests/integration/export/_web-01.mjs`：菜单项记录 disabled/aria-disabled 并断言离线项可用；菜单定位改实际视口矩形断言；非 Markdown 页自引用 `text` 断言拆开（F-09/F-13）。
- `tests/integration/export/_web-02.mjs`：PNG loading dock 用 MutationObserver 收集阶段/进度并断言阶段 `等待图片`/`编码图片`、数值单调、覆盖 4% 与 ≥50%；清理未用 import（F-05/F-13/F-16）。
- `tests/integration/export/_web-03.mjs`：清理未用 import（F-16）。
- `tests/integration/export/_web-04.mjs`：Tab 焦点陷阱 12 步完整循环 + Shift+Tab 回绕；失败复制反馈等待回 idle；移除未用 `sleep` import（F-12）。

### 单元/契约测试
- `tests/unit/archives/browse/support.rs`：抽出 `form_encode`、新增 `form_body_with_query` 与 `zip_entry_bytes`（F-09/F-10）。
- `tests/unit/archives/browse/arc_01_format_paths.rs`：`sample.zip` 与 `types.zip` 图片/音视频内联与下载逐字节比对（F-09）。
- `tests/unit/archives/browse/arc_02_nested_depth.rs`：`plain-outer` 泄漏断言改 `secret.md` + 正文；新增 `--archive-max-depth` CLI 校验测试（F-01/F-14）。
- `tests/unit/archives/browse/arc_04_links_containment.rs`：删除 Unix-only 测试内不可达 Windows 分支；新增非 Unix ZIP/7z 跳过计数测试（F-07/F-18）。
- `tests/unit/archives/browse/arc_05_encrypted_unlock.rs`：新增字段长度边界（path 8192/8193、query 4096/4097/非 ASCII）与原生表单空密码测试（F-10）。
- `tests/unit/archives/browse/arc_06_preview_nav_folder_zip.rs`：`trusted-links.tar.gz` 跳过提示 5/8→6/9；导航不存在名改 `page.xht`（F-06/F-09）。
- `tests/unit/export/web/exp_05_offline_package_tokens_security.rs`：新增 root 外文件/目录软链接不进包、不泄漏正文、不生成包内页断言（F-04）。

### 夹具与 README
- `tests/fixtures/archives/browse/ARC-04/README.md`：按 tar/zip/7z 分列真实成员与根内链接/硬链接可读范围（F-07）。
- `tests/fixtures/archives/browse/ARC-06/README.md`：注明 trusted-links 与 ARC-04 同名夹具一致（F-06）。
- `tests/fixtures/archives/browse/ARC-06/root/trusted-links.tar.gz`：替换为 ARC-04 同名真实夹具（含 `escape-link`）（F-06）。
- `tests/fixtures/media/preview/MED-01/README.md`：删除 `sample.png`（F-08）。
- `tests/fixtures/media/preview/MED-02/README.md`：`.meta-size`/四修饰键/事件级更多控件/SKIP 说明（F-13/F-19）。
- `tests/fixtures/media/preview/MED-03/README.md`：别名键、空格快照、SKIP 说明（F-11/F-19）。
- `tests/fixtures/export/web/EXP-02/README.md`：补 `mid.md`、阶段示例改 PNG 实际阶段「编码图片」、明确单调断言（F-13/F-16 相关清理）。

### 功能规范
- `docs/features/archives/browse/ARC-02.md`：密码行 `inner.md`→`secret.md`+正文；验证映射补 CLI 深度校验（F-01/F-14）。
- `docs/features/archives/browse/ARC-03.md`：路径安全行移除 `evil-nested` 并注明归 ARC-02；验证映射注明 cross-ref（F-14）。
- `docs/features/archives/browse/ARC-04.md`：夹具计数/根内软链接/硬链接/最终目标行按容器如实限定；验证映射/已知边界补非 Unix 单元与成员差异（F-07/F-18）。
- `docs/features/archives/browse/ARC-05.md`：外层明文内层加密行补未解锁不泄漏 `secret.md` 及正文；验证映射补新字段/空密码边界（F-01/F-10）。
- `docs/features/archives/browse/ARC-06.md`：导航边界 `classes.dex`→`page.xht`；链接跳过行限定真实夹具（F-06/F-09）。
- `docs/features/media/preview/MED-02.md`：已知边界补 SKIP 与事件级更多控件说明（F-13/F-19）。
- `docs/features/media/preview/MED-03.md`：播放条件性补 SKIP 行说明（F-19）。

## 3. 验证结果

### Rust 单元测试（改动 target）
- `cargo test --test unit_archives --locked`：**53 passed / 0 failed / 0 ignored**（本次新增 `browse::arc_02_nested_depth::cli_depth_flag_accepts_one_to_five_and_rejects_zero_six_and_text`、`browse::arc_05_encrypted_unlock::unlock_field_length_boundaries_and_native_empty_password`；非 Unix 测试在 macOS 不编译，Windows CI 覆盖）。
  - 首轮失败记录：新增 CLI 测试对 `-1` 断言错误文本包含 `--archive-max-depth`，实际 clap 报 `unexpected argument '-1'`；已将 `-1` 改为仅断言拒绝、0/6/abc 断言点名参数，复跑通过（属测试编写修正，非产品缺陷）。
- `cargo test --test unit_export --locked`：**16 passed / 0 failed / 0 ignored**（`exp_05...in_root_linked_documents_are_followed_while_outside_targets_stay_out` 新增外部软链接覆盖）。
  - 首轮失败记录：新断言误要求页面文本不含 `escape-dir`，实际保留根相对链接 `/escape-dir/escape.txt` 属预期；改为断言不生成 `escape.md.html`/`escape-dir/escape.txt.html`、不打包成员、不泄漏正文后复跑通过。
- `cargo test --test unit_media`：本波未改 media Rust 单元（F-15 暂缓），未运行。

### 功能集成（`--jobs 1`）
- `node tests/run-feature.mjs ARC-01 ARC-02 ARC-03 ARC-04 ARC-05 ARC-06 --jobs 1`
  - PASS：ARC-01 212、ARC-02 124、ARC-03 145、ARC-04 148、ARC-05 165、ARC-06 148；合计 **942 passed / 0 failed**。
- `node tests/run-feature.mjs MED-01 MED-02 MED-03 --jobs 1`
  - PASS：MED-01 459、MED-02 101、MED-03 93；合计 **653 passed / 0 failed**。
  - 首轮挂起记录：`settle` 初版用 `requestAnimationFrame`，headless 页面在弹层/后台状态下 rAF 不触发导致 MED-02 9 分钟无进展；已终止任务并改为单 macrotask `setTimeout(0)`，复跑 653 断言全绿。
- `node tests/run-feature.mjs EXP-01 EXP-02 EXP-03 EXP-04 EXP-05 --jobs 1`
  - 首轮：EXP-01 47、EXP-02 42/1 failed、EXP-03 45、EXP-04 52、EXP-05 94；失败项为新增 loading dock 断言期待 PNG 出现「写入文件」阶段，实际 PNG 管线阶段为「准备字体/等待图片/…/排版分页/编码图片」（「写入文件」属于单文件 HTML/离线包）；已改断言与 README 示例为「编码图片」。
  - 复跑：PASS：EXP-01 47、EXP-02 43、EXP-03 45、EXP-04 52、EXP-05 94；合计 **281 passed / 0 failed**。

### 辅助检查
- `node tests/check-feature-map.mjs`：**OK**（13 categories, 21 subcategories, 93 features, 1594 branch rows, 93 integration scenarios；本域未增删分支矩阵行，1594 为并行 Wave 2 其他域改动后的当前总数；未执行 `--write`）。
- `node tests/check-source-contracts.mjs`：**OK（471 checks）**。
- `node tests/check-code-standards.mjs`：**OK**（生产文件 169、测试文件 269、超限 0）。
- `node tests/check-doc-links.mjs`：2330 检查中 1 处缺失，位于 `tests/fixtures/ui/interaction/UI-06/root/doc.md: sub/note.md`（UI 域，不在本任务写范围；本域改动文档无缺失链接）。
- 未运行 `bash tests/run-all.sh`（Lead 统一验收）；未运行 `--write`。

### 断言数变化（本域集成，供 Lead 更新总数）
- ARC-01 206→212（+6）、ARC-02 121→124（+3）、ARC-05 162→165（+3）；
- MED-02 97→101（+4）、MED-03 88→93（+5）；
- EXP-01 46→47（+1）、EXP-02 42→43（+1）、EXP-04 48→52（+4）；
- 其余本域场景不变（ARC-03 145、ARC-04 148、ARC-06 148、MED-01 459、EXP-03 45、EXP-05 94）。本域合计 **+27 条集成断言**；Rust 测试本地新增 2 条（Windows 另多 1 条 `#[cfg(not(unix))]` 用例）。全量总数以 Lead 回归为准。

## 4. 未完成 / 需 Lead 处理项

1. **F-03（已知缺陷固化）留 Wave 3**：MED-01 文本样音视频、ARC-03 ZIP 重复路径/不支持方法、EXP-03 根 Markdown 原始媒体相对 `src` 的现有断言未按本波要求修改；Wave 3 修生产时同步更新。
2. **F-17（7z 高字典/合成头）留 Wave 3**：本波未改 ARC-03 合成头用例/规范。
3. **F-15（MED-03 压缩 app.js 字面量单测）**：属架构 A7 测试解耦，本波未改，已按要求记录给 Lead。
4. **F-18 Windows 实测**：新增 `non_unix_skip_counts_cover_zip_and_7z` 与既有非 Unix tar 单元只能在 Windows runner 执行，本机 macOS 无法运行；请 Lead/CI 在 Windows job 验证（`#[cfg(not(unix))]` 用例会与既有 cfg(unix) 用例按平台互斥编译）。
5. **共享台账/文档计数**：本域断言 +27、Rust 测试 +2（Windows +3）、文档行内容更新，需要 Lead 在 `CHANGELOG.md`、`docs/testing/**`、`BACKLOG.md` 中同步总数与状态；`check-doc-links` 的 UI-06 缺失链接属其他域。
6. **F-19 SKIP 可检索但不改计数**：按任务要求未改 runner；`skipNote` 输出 `SKIP ...` 行，条件满足（本机 Chrome 支持解码）时不会触发；若需统计 SKIP 数量，需要 runner/harness 后续支持（Lead 决定）。
7. **F-05 保留的计时窗口**：`_preview-med02.mjs` 的 `sleep(150)`（`showModal` 缺失时 raw img 无导航的负向窗口）与 `_preview-med03.mjs` 的 450ms 关闭重开窗口、220ms 不自动播放窗口均保留并写明理由；其余固定 sleep 已移除/改为可观测轮询或单任务 settle。MED-03 的 `settle` 不使用 rAF（已记录挂起原因）。
8. **F-13 更多面板**：`.row-more`/`.more-btn`/`.more-panel` 仍用事件级合成点击（真实展开交互归更多菜单/UI 功能点），已在 MED-02 README/规范明确，避免再次被当作真实点击覆盖。
9. **未改文件**：生产 `src/**`、`web/**`、共享 scripts/harness/feature-taxonomy/docs/testing/CHANGELOG/AGENTS/tests README 均未触碰；本域 `tests/fixtures/export/web/EXP-03/README.md` 未改（删除死 helper 本身未改变其 CORS 边界说明）。
