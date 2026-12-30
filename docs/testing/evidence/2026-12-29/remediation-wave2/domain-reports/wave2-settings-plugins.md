# Wave 2 settings + plugins 域修复报告

- 执行时间：2026-12-29
- 范围：`SET-01..SET-11`、`PLG-01..PLG-10` 的测试、夹具与规范；对应 Lead 审计报告 `.logs/audit/settings-plugins.md`（F-03..F-12，F-01/F-02 属 Wave 3，A-01..A-05 属 Wave 4）与 `BACKLOG.md` 中 `settings-plugins | F-*` 条目。
- 约束遵守：未修改生产代码（`src/**`、`web/**`）；未修改共享文件 `tests/support/harness.mjs`、`tests/check-*.mjs`、`tests/run-feature.mjs`、`tests/feature-taxonomy.json`、`docs/architecture.md`、`docs/testing/**`、`CHANGELOG.md`、`AGENTS.md`、`tests/README.md`、其他域文件、其他 `.logs/audit` 文件；仅写本报告。测试运行日志用后已删除，仅摘要留存在本报告。未做 git 操作，未跑 `tests/run-all.sh`（Lead 负责）。

## 1. 修复映射总表

| Finding | 状态 | 修复摘要 | 验证 |
|---|---|---|---|
| F-03 | fixed+verified | SET-03 集成新增“旧 revision + 错文件 → 身份校验 400 先于 409”“缺 revision + 错文件 → 缺版本 400 先于身份校验”，断言不写 `plugins.toml`/`tools/`；SET-06 单元新增 `global_save_checks_formatter_identity_before_plugins_revision`（覆盖旧/缺 revision + 错文件 + 旧 revision 有效路径 409）；SET-03/SET-06 规范行与验证映射同步 | SET-03 集成 PASS=58（+4）；SET-06 单元新测试 PASS；`unit_settings` 63 passed / 1 ignored |
| F-04 | partially-fixed（文档+文案/序列化；行为覆盖 blocked-on-seam） | PLG-01/PLG-02 规范与夹具 README 删除“缺失核心能力的单元构造场景使依赖插件 Blocked / 依赖判定逻辑由单元覆盖”等失实表述；新增五态 `PluginStatus` snake_case 序列化断言；明确 `Blocked`/`Failed` 生产分支未触发，并记录所需最小生产 seam（见 §4）。未改生产 | PLG-01 单元 PASS=40、PLG-02 PASS=57；`grep` 核对规范/README 与实际一致 |
| F-05 | fixed+verified | SET-07 集成与单元都以真实 POST 携带 `html_port`/`safe`/`trusted`/`security_level`/`no_search`/`search_scan_files`/`search_scan_time_ms`/`search_max_groups`/`search_max_hits`/`search_hits_per_file`，断言 200 且 `settings.toml` 不写回这些键；SET-07 规范/夹具 README 同步 | SET-07 集成 PASS=54（+1）；`unit_settings` PASS（新断言在单元 set07 首个测试内） |
| F-06 | fixed+verified | 新增 `tests/integration/plugins/_format-09-pure.mjs`，用真实 esbuild 加载的 `web/src/format/content.ts` 执行 `contentFamily` 的 parser→17 家族矩阵（52 个 token 用例、大小写归一 `YAML`/`TSX`、未知→generic）与端到端门禁用例；PLG-09 规范验证映射/跨层说明更新 | PLG-09 集成 PASS=247（原 192，+55） |
| F-07 | fixed+verified | 逐项消除虚标：SET-11 补帮助文案与零根/旧 `root` 集成断言；SET-06 补 revision 单元覆盖；PLG-02/03/10 自动化列按实际层级改写；PLG-06 单元补 `demo.rs` → `system-rustfmt` 候选；PLG-10 单元补并发门槛测试、集成补 CLI 拒绝不产生运行记录 | SET-11 PASS=66（+8）；SET-06 PASS=128（+1）；PLG-09/10 见上；`unit_plugins` 65 passed |
| F-08 | fixed+verified | 修正 SET-07 README（去掉不存在的 `small.txt`；`sub/alt.md` 改为真实“根路径指向文件”夹具）、PLG-07 README（5ms→立即拒绝）、PLG-03 README（补 `demo.rel`）、PLG-04 规范（`format_max_upload_bytes` 键名、重启后卡片刻度措辞）、SET-11 图标数字（64 个/56,532 字节）；清理未用夹具文件（见 §3）；PLG-02 README 内置功能与 `pixel.png` 表述按实际覆盖收窄 | 对应 README/规范 `grep` 核对；`node tests/check-doc-links.mjs` 0 missing（2329 checked） |
| F-09 | fixed+verified | PLG-01..10 集成把自建 `tempDir()` 全部迁到 `ctx.fixtureTempDir` 子目录（runner 清理）；删除 `_support.mjs` 的 `tempDir` helper 及未用 `mkdtemp`/`tmpdir` 导入 | 两轮 21 场景运行前后系统临时目录 `mirador-plg*` 数量均为 1162（无新增泄漏） |
| F-10 | fixed+verified | SET-04：节流 lock 改为紧跟链接交换发送（窗口内不再插入 ping），去掉 180ms 与两处 650ms 固定 sleep，离页/保存后的 lock 删除改为 `?ping=1` 同源轮询 + 打开干净 URL 断言结束页；SET-09 README 修正“不使用固定 sleep”表述（注明哪些受控等待用于“超过 grace 仍保持打开”）；`_page-set06-validate.mjs` 删除 250/120ms sleep 与死 helper，改用 MutationObserver 记录进度/焦点/Toast；Toast 上界 SET-06 1300→2000、SET-08 1350→2000ms；SET-04/SET-08 规范同步 | SET-04 PASS=61（-1，删除与后续断言重复的“starts valid”，见 §5）；SET-06 连续 2 次 PASS=128；SET-08 PASS=75；SET-09 PASS=47 |
| F-11 | fixed+verified | `format.mjs:1180` `t.includes([..],[..])` → `t.eq`；删除 `document.body !== null` 恒真等待；删除只测 harness helper 的 `set05` 单元测试；删除 `_page-set06-validate`/`_page-helpers` 未用 helper 与 `viaBrowser` 参数；`config.mjs` 去重复 `rustPath`、替换 `[formatter_paths]\n\n` 脆弱断言；`_page-set05` 改读真实 `settings.toml`；修正 `page.rs`/`harness.rs`/`_page-helpers` 过期“SET-04..SET-10”注释 | 相关集成/单元全 PASS；`rustfmt --edition 2024 --check` 对全部改动 `.rs` 通过 |
| F-12 | fixed+verified | 新增断言：SET-02/SET-03 集成 `tools/` 目录 0755 + 成功后 `plugins.lock` 保留；PLG-10 集成 `tools/` 0755 + `plugins.lock`；`set_02`/`set_03` 单元 commit 后 `plugins.lock` 存在 | SET-02 PASS=43（+2）；SET-03 PASS=58（+4）；PLG-10 PASS=52（+3）；`unit_settings` PASS |
| F-01 / F-02 | 未动（Wave 3） | SET-04 keepUnlocked 缺陷固化、SET-10 TLS 重播缺陷固化按指示保留原状，未按缺陷修改测试、未改生产 | — |
| A-01..A-05 | 未动（Wave 4） | 未改生产代码；仅记录，见 §4 | — |

## 2. 关键细节与证据

### 2.1 F-03 校验顺序（SET-03/06）
- 新增集成断言位于 `tests/integration/settings/config.mjs` SET-03 的 `3b)` 块：
  - 旧 `plugins_revision` + 错上传（`#!/bin/sh` 输出 `not a formatter`）→ 400，响应含 `有 1 个格式化器未通过校验。` 与 `上传的文件不是 Biome 格式化器`，`plugins.toml` 字节不变、`tools/` 不存在。
  - 缺 `plugins_revision` + 错上传 → 400，响应含“全局设置页缺少配置版本”，不写盘。
- 新增单元测试 `tests/unit/settings/page/set06.rs::global_save_checks_formatter_identity_before_plugins_revision`：旧 revision + 错上传 → 400 JSON `errors` 精确结构；缺 revision + 错上传 → 400 缺版本；旧 revision + 不存在服务器路径（不探测）→ 409。三处均断言 `plugins.toml` 与 `tools/` 不变。
- 规范同步：`SET-03.md` 身份校验顺序行与验证映射；`SET-06.md` 对应两行、验证映射与新增“校验顺序”已知边界。

### 2.2 F-04 Blocked/Failed（文档真实性 + 最小 seam 提案）
- 修改：`docs/features/plugins/host/PLG-01.md`（分支矩阵“激活失败回滚/状态机文案”行、验证映射、两条已知边界）、`PLG-02.md`（内置功能常开行、Blocked 段落、两条已知边界）、`tests/fixtures/plugins/host/PLG-02/README.md`；`tests/unit/plugins/host/plg_01_host_composition_effects_state.rs` 增加五态 serde 断言（`active/disabled/blocked/unavailable/failed`）。
- 现状（确认）：公开 API 无法注入自定义 `Plugin` 或缺少核心能力的初始 `Context`；`compose` 为私有函数，`PluginHost` 的 `format_gate`/`formatter_env` 私有，无法从外部构造带 Blocked/Failed 记录的宿主。测试只覆盖 label、descriptor `requires`、五态 serde 与默认组合无 Blocked/Failed；`缺少依赖: …` 判定与 `Failed` 回滚分支无行为测试。
- **最小生产 seam 提案（Wave 4/A7 或 A5 候选，不改行为）**：
  - 在 `src/plugin.rs` 增加一个测试支持的组合入口，例如 `#[doc(hidden)] pub fn compose_with_plugins(plugins: Vec<Box<dyn Plugin>>, overrides: &BTreeMap<String, bool>) -> PluginHost { compose(plugins, Vec::new(), Vec::new(), Vec::new(), overrides) }`（或 `PluginHost::compose_test`）。这样 `tests/unit_plugins.rs` 可构造：
    1. 一个 `requires: ["missing.cap"]` 的 fake `Plugin`，断言 `Blocked` + 原因 `缺少依赖: missing.cap` 且不注册 provider；
    2. 一个在 `activate` 中先 register provider/capability 再返回 `Err` 的 fake `Plugin`，断言 `Failed` + 上下文快照恢复无残留（真正覆盖 `compose` 的 `:423-426` 分支）。
  - 不建议用 `#[cfg(test)]`（集成测试 crate 编译 lib 时不启用），也不要为了测试让 `compose` 直接 `pub`；`#[doc(hidden)]` 或 Cargo feature（仅 dev/test）均可，由架构工作流决定。已移交 Lead/BACKLOG。

### 2.3 F-05 已删除表单字段
- 集成：`tests/integration/settings/_page-set07.mjs` HTTP 段在 partial payload 后提交携带 10 个已删键的有效表单，断言 `[status, ok, persistedRemovedKeys] = [200, true, []]`。
- 单元：`tests/unit/settings/page/set07.rs::parses_service_sizes_legacy_flat_fields_and_rejects_bad_input` 在 both 用例后增加同一表单提交，断言 `ok:true` 且 `settings.toml` 不含任何 `key = `。
- 规范/夹具：`SET-07.md` 矩阵、验证映射、已知边界；`SET-07/README.md` 已删除 `small.txt` 并把 `sub/alt.md` 作为真实文件路径夹具；`_page-set07.mjs` 的“根路径指向文件”改用 `join(ctx.fixtureRoot, 'sub', 'alt.md')`（不再动态建临时文件）。

### 2.4 F-06 contentFamily 行为矩阵
- 新 helper `tests/integration/plugins/_format-09-pure.mjs`（36 行）导出 `assertContentFamilyMatrix(t, pure)`：52 个 parser token 覆盖 17 家族（babel/js/mjs/cjs/jsx/typescript/ts/tsx/TSX、java、json/json5/jsonc、css/scss/less、html/htm/xhtml/xht/vue/svelte、xml/xsd/xsl/xslt/dtd、yaml/yml/YAML、dot-properties/properties/env/toml、ini/cfg/conf/editorconfig、markdown/md/mdx、graphql/gql、sh/bash/zsh/fish/ksh/shell、unknown-tool/rs/plaintext→generic），并断言家族集合恰为 17 个、`preservesContent` 经 `yml`/`jsonc` 端到端生效。
- `format.mjs` 通过 import 调用该 helper，避免 1500 行上限（当前 1494 行；helper 36 行）。
- `PLG-09.md` 验证映射与已知边界不再把 `contentFamily` 映射表述为“仅跨层源码字符串固定”，明确由集成纯函数矩阵执行覆盖。

### 2.5 F-10 等待与时间窗口
- `_page-set04.mjs`：
  - 节流段改为交换后立即 POST lock（不再先 `lockPing` 占用 150ms 窗口）；等待 420ms 后 ping=200 证明节流且会话有效；`ping` 不刷新 `last_seen`，随后不额外 sleep 立即 `idle lock` 被接受；`waitUntil` 轮询 404 验证约 300ms 延迟删除。删除了与后续断言重复的 `lock session starts valid`（故 SET-04 断言 62→61，覆盖语义未减：节流后 ping=200 即证明起始有效）。
  - 新增 `waitForLockedPage(page, clean)`：先打开 `?ping=1`（同源、不刷新 `last_seen`），在页面内 `fetch(ping)` 轮询直到 404，再打开干净 URL 断言结束页；替换 beacon 与 save-only 两处 `sleepFor(650)`。实测直接轮询干净 URL 会刷新 `last_seen` 并取消 pending lock（首版实现曾因此失败 2 条），最终采用 ping 轮询解决。
  - 保留 `sleepFor(420)`（证明 150ms 窗口已过）与 Wave 3 `keepUnlocked` 区块的 650ms 等待（该区块归 Wave 3，本次未改语义）。
- `_page-set06-validate.mjs`：
  - 删除 `openGlobal`/`openConfirmAndSubmit` 死 helper、`fillPaths` 120ms、两处 250ms sleep。
  - 首轮全量并发负载下暴露原“轮询 `（4/9）` 文本”竞态（进度过快时等待落空、焦点/Toast 断言在保存结束后采样而失败）；改为在点击确认前安装 MutationObserver：每个 busy 行快照记录 `activeId`/`dialogOutline`/`listOutline`/`listFocusVisible`，并记录 `__sawIntermediate` 与 `__saveToastSeen`；断言改为对这些记录求值（`entries>0`、唯一 activeId 为 dialog、无焦点环、Toast 曾出现）。连续 2 次独立 SET-06 均 PASS=128（+1 条中间进度断言）。
- Toast 上界：`_page-set06.mjs` 1300→2000ms、`_page-set08.mjs` 1350→2000ms（下界仍 850ms）；`SET-08.md` 已知边界记录该余量。
- `SET-09/README.md` 修正固定 sleep 表述（“打开/关闭用时间线+轮询；约 170ms grace 的‘仍保持打开/不打开’等待超过 grace 后断言；滚动稳定两帧 rAF+80ms”）。

### 2.6 F-11 卫生项
见 §1 F-11 行；另 `_page-helpers.mjs` 删除 `openRunPageHtml`、`jsClick`、`readTomlLines`、`listFiles`、`joinPath`、`newRunLink`、`viaBrowser` 参数；`openRunSession` 不再接受忽略参数；`_format-09-pure.mjs` 为新增合法 `_` helper。

### 2.7 F-12 权限/锁
- `config.mjs` SET-02：`modeOf(toolsDir)==0o755`、`exists(plugins.lock)`；SET-03 上传后同两项。
- `format.mjs` PLG-10：`tools/` 0755（非 win32）+ `plugins.lock` 存在。
- `set_02_global_save_transaction.rs`：两处 commit 后 `plugins.lock` 存在；`set_03_plugins_shared_diagnostics_and_revision.rs`：defaults commit 与主 commit 后存在。

## 3. 改动文件清单

### 规范（docs/features/settings、plugins）
- `docs/features/settings/config/SET-03.md`
- `docs/features/settings/page/SET-04.md`、`SET-06.md`、`SET-07.md`、`SET-08.md`、`SET-11.md`
- `docs/features/plugins/host/PLG-01.md`、`PLG-02.md`、`PLG-03.md`、`PLG-04.md`
- `docs/features/plugins/format/PLG-05.md`、`PLG-06.md`、`PLG-09.md`、`PLG-10.md`

### 夹具（tests/fixtures/settings、plugins）
- README：`SET-07/README.md`、`SET-09/README.md`、`PLG-01/README.md`、`PLG-02/README.md`、`PLG-03/README.md`、`PLG-07/README.md`、`PLG-10/README.md`
- 删除未用文件：`PLG-01/root/plain.txt`、`PLG-02/root/plain.txt`、`PLG-03/root/plain.txt`、`PLG-03/root/deploy.sh`、`PLG-04/root/plain.txt`、`PLG-05/root/clean.ts`、`PLG-05/root/config.yaml`、`PLG-09/root/plain.txt`、`PLG-10/root/plain.txt`
- `SET-07/root/sub/alt.md`：保留并改为被集成真实引用（根路径指向普通文件）
- 其余夹具 root 未改动；README 与 root 现已一致（PLG-01/03/10/SET-07 等）。

### 集成测试
- `tests/integration/settings/config.mjs`
- `tests/integration/settings/_page-set04.mjs`
- `tests/integration/settings/_page-set05.mjs`
- `tests/integration/settings/_page-set06.mjs`
- `tests/integration/settings/_page-set06-validate.mjs`
- `tests/integration/settings/_page-set07.mjs`
- `tests/integration/settings/_page-set08.mjs`
- `tests/integration/settings/_page-set11.mjs`
- `tests/integration/settings/_page-helpers.mjs`
- `tests/integration/plugins/format.mjs`
- `tests/integration/plugins/host.mjs`
- `tests/integration/plugins/_support.mjs`
- `tests/integration/plugins/_format-09-pure.mjs`（新增）

### 单元测试
- `tests/unit/settings/config/set_02_global_save_transaction.rs`
- `tests/unit/settings/config/set_03_plugins_shared_diagnostics_and_revision.rs`
- `tests/unit/settings/page/set05.rs`
- `tests/unit/settings/page/set06.rs`
- `tests/unit/settings/page/set07.rs`
- `tests/unit/settings/page.rs`
- `tests/unit/settings/page/harness.rs`
- `tests/unit/plugins/format/plg_06_source_format_entry_contract.rs`
- `tests/unit/plugins/format/plg_10_limits_upload_scope.rs`
- `tests/unit/plugins/host/plg_01_host_composition_effects_state.rs`

## 4. 未完成 / 移交 Lead 处理项

1. **F-01 / SET-04 keepUnlocked 固化**、**F-02 / SET-10 TLS 重播固化**：按要求未动（Wave 3；D1/D2/D7）。SET-04 `observed boundary` 区块及其 650ms 等待原样保留。
2. **F-04 行为覆盖**：`Blocked`/`Failed`/`依赖判定` 仍无行为测试，需要生产 seam（见 §2.2）；请 Lead 决定放入 Wave 4 A7/A5 或 Wave 3 决策。当前文档已改为如实描述，不再虚标。
3. **A-01..A-05**：未改生产（Wave 4）；`[plugins]` 双来源、运行中 effective 合并、双端校验映射、identity 探针环境、`settings_ui` 扁平命名空间均保持现状。
4. **共享台账/总数**：`check-feature-map` 当前输出 13 类/21 小类/93 功能点/**1594** 分支行/93 场景（本域 21 个文件仍为 290 行，+3 来自其他域并行改动）；`check-source-contracts` 471 checks；代码规模生产 170 文件/测试 269 文件；`doc links` 2329 项 0 missing（本轮其他域曾短暂出现 UI-06 缺链，现已恢复）。这些总数与 CHANGELOG/报告登记需由 Lead 统一同步。
5. **SET-02 负载敏感观测**：在并行编译/高负载期间的第一轮全量本域运行中，SET-02 有 3 条断言失败（旧 revision 期望 409 实得 400、`plugins.toml` 目录提交失败期望 500 实得 400）；同一二进制与测试随后连续 4 次单独运行均 PASS=43，第二轮全量 21 场景全绿。失败形态符合“上传脚本身份探测 2 秒预算在 CPU 争用下超时→提前 400”，属于生产探测预算/测试环境耦合的既有偶发风险，不是本次测试改动引入（新增的 `tools/`/`plugins.lock` 断言在失败轮次也均通过）。建议 Lead 评估是否 Wave 3 调大探测预算或 Wave 2 测试侧减少对实时探针的依赖。
6. **未覆盖/未改**：已删除未用夹具 `PLG-05/root/clean.ts`、`config.yaml` 与各 `plain.txt`/`deploy.sh` 等（见 §3）；`SET-05/06/10` 等夹具中仅作 `--root` 站点的普通文件仍保留（README 已列）；PLG-07/08 的大文件/真实 rustfmt 场景未改（本来真实）。`F-07` 中未列出的其他域虚标不属于本域。

## 5. 验证命令与结果（2026-12-29 本轮）

### 集成（真实二进制 + Chrome，全部 `--jobs 1`）
```bash
node tests/run-feature.mjs SET-01 SET-02 SET-03 SET-04 SET-05 SET-06 SET-07 SET-08 SET-09 SET-10 SET-11 \
  PLG-01 PLG-02 PLG-03 PLG-04 PLG-05 PLG-06 PLG-07 PLG-08 PLG-09 PLG-10 --jobs 1
```
结果（第二轮全量；退出码 0）：
```
Features: 21  assertions: 1643 passed, 0 failed, 0 with zero assertions, 0 failed
Elapsed: 101.1s
PLG-05=29 PLG-06=105 PLG-07=76 PLG-08=122 PLG-09=247 PLG-10=52 PLG-01=40 PLG-02=57 PLG-03=32 PLG-04=76
SET-01=52 SET-02=43 SET-03=58 SET-04=61 SET-05=118 SET-06=128 SET-07=54 SET-08=75 SET-09=47 SET-10=105 SET-11=66
```
- 本域基线（Wave 0 `.logs/run-all.log`）：1570 assertions；现 1643（**+73**），无场景零断言。逐项变化：SET-02 +2、SET-03 +4、SET-04 −1（删除与“节流后 ping=200”重复的 `lock session starts valid`，语义未减）、SET-06 +1、SET-07 +1、SET-11 +8、PLG-09 +55、PLG-10 +3；其余持平。
- 稳定性复跑：SET-06 单独连续 2 次 PASS=128；SET-02 单独连续 4 次 PASS=43；SET-04 首版轮询失败后修复并复跑 PASS=61。
- 临时目录：`mirador-plg*` 在系统临时目录的数量运行前后均为 1162（历史遗留，本轮无新增）；PLG 集成不再在 `os.tmpdir()` 创建顶层目录。
- 首轮全量（并行编译高负载）曾出现 SET-06 validate 2 条竞态失败（已用 MutationObserver 修复）与 SET-02 3 条负载敏感失败（见 §4.5），第二轮全绿。

### 单元（Rust）
```bash
cargo test --test unit_settings
# test result: ok. 63 passed; 0 failed; 1 ignored; 0 measured; 0 filtered out
cargo test --test unit_plugins
# test result: ok. 65 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out
```
- 本域 Rust 计数净变化：`unit_settings` 删除 `has_input_helper_checks_field_names`（只测测试 helper，-1）并新增 `global_save_checks_formatter_identity_before_plugins_revision`（+1）→ 总数不变（63 passed +1 ignored）；`unit_plugins` 新增 `configured_gate_applies_the_configured_concurrency_limit`（+1）→ 65 passed。
- 格式：`rustfmt --edition 2024 --check` 对全部改动的 `.rs` 文件通过；JS 改动 `node --check` 全部通过。

### 检查脚本（只读）
- `node tests/check-feature-map.mjs` → `feature map OK: 13 categories, 21 subcategories, 93 features, 1594 branch rows, 93 integration scenarios`（本域分支行数未变：290）。
- `node tests/check-code-standards.mjs` → `ok（生产文件170个、测试文件269个、生产函数2272个；超限文件0项、超限函数0项，与基线一致）`；`format.mjs` 1494 行（<1500），新 helper 36 行。
- `node tests/check-doc-links.mjs` → `doc links: ok (2329 checked)`。
- `node tests/check-source-contracts.mjs` → `source contracts OK (471 checks)`。
- 以上含其他域并行改动导致的全局数字变化，非本域单独贡献。

## 6. 备注/边界

- `SET-04` 集成从 62→61 条断言是去重，不是删覆盖：原 `lock session starts valid` 在节流 lock 之前单独 ping；现由 `throttled lock did not remove the session`（节流 lock 后 420ms ping=200）同时证明初始有效与节流不删除。
- `SET-06` validate 的进度/焦点/Toast 断言改为基于 MutationObserver 记录的时序快照，不再依赖“轮询到某一帧中间文本”；该修复同时消除原有快速保存下漏采样的潜在假绿/假红。
- `SET-04` 的 `waitForLockedPage` 使用同源 `fetch(ping)` 轮询：`ping` 不刷新 `last_seen`，因此不会像重载干净 URL 那样取消 pending lock；该行为已写入 `SET-04.md` 已知边界。
- 本轮未新增分支矩阵行（本域仍 290 行）；规范中仅修改既有行的自动化列/期望/验证映射与已知边界，避免额外总数漂移。
