# 2026-12-29 顶栏「运行信息」+ 全局设置保存时格式化器身份校验

## 1. 范围与用户需求

本轮包含两个用户确认的改动，以及一条明确的“不做”：

1. **顶栏「实例信息」改名「运行信息」**：只改顶部岛按钮/浮层的文案；设置页的「实例信息」卡片、
   `mirador instances` CLI 与运行记录均不动。用户要求只做文案改动，不跑全量测试也可以；实际仍随
   本轮全量一起验收。
2. **全局设置保存时的格式化器身份校验**：用户确认“只做保存时校验”。最终方案：
   - 9 个受支持格式化器**所有非空字段**一起校验（不是只验改动的字段，也不是遇错即停）；
   - 上传文件必验；服务端已存在路径探测；不存在的路径跳过并仍允许保存（维持旧的运行时提示语义）；
   - 最多同时 4 个探测、单字段 2 秒预算；先 `--version`，再 `--help`，再 `-h`；
   - 任一失败都不写任何工具文件或 `plugins.toml`；校验通过后才走原有 revision 检查与写入事务；
   - 进度用真实流式回传，显示 `正在校验格式化器…（done/total）`，不是假动画；
   - 多错误一次性全部列出，并一次性把所有失败字段标红、加行内错误；
   - 每行“定位”按钮复用现有 `.action settings-dialog-goto`（30px 小胶囊、内嵌 2px 焦点环），
     不再自绘外扩焦点环；保存中不提供取消。
3. **符号链接越出 root 403**：用户明确表示“先想想，先不做”。本轮**完全未改**
   `src/server/{paths,nav,archive,offline}.rs` 的相关逻辑，SEC-04/SEC-10 测试未动。

## 2. 实现改动

### 2.1 顶栏文案

- `src/server/page.rs`：`#instance-toggle` 的 `aria-label`/`data-tip`、`#instance-pop` 的
  `role=dialog` `aria-label`、`.instance-title` 四处「实例信息」→「运行信息」。
- 同步 `UI-01`/`UI-04`/`UI-09`/`UI-11` 规范、`UI-01` 夹具 README、`docs/architecture.md`；
  `unit_ui` 与 UI-01 集成断言更新。

### 2.2 后端：探测与保存事务

- 新增 `src/plugin/identity.rs`（经 `src/plugin.rs` 导出）：
  - `formatter_probe_marker(command)`：9 个工具对应小写标记；非受支持命令返回 `None`。
  - `verify_formatter_identity(command, program)`：按 `--version` → `--help` → `-h` 依次探测，
    整格 2 秒预算；stdout 与 stderr 各最多 64 KiB；环境只保留 `PATH`/`HOME`/Windows `SystemRoot`
    与固定 `NO_COLOR`/`TERM`/`CLICOLOR`，tombi 另加 `TOMBI_OFFLINE=true`；输出忽略大小写包含
    工具名才算通过。
- 新增 `src/server/settings_ui/formatter_validate.rs`：
  - `collect_formatter_targets`：按 `PluginHost::formatter_tool_commands()` 顺序收集所有非空
    字段；有上传时把字节写到配置目录下的 `.mirador-probe-<command>-*`（`TempPath`，Unix 0755，
    Windows `.exe`；写临时文件失败也算无效上传）；无上传但路径是已存在文件时探测该路径；
    不存在路径跳过；空值跳过。
  - `validate_formatter_targets`：`JoinSet` + `Semaphore(4)` 并发，每个字段完成回调进度，
    收集全部 `FormatterIssue` 后按命令顺序返回。所有临时文件由 `TempPath` 自动清理。
  - 文案：上传 `上传的文件不是 {工具} 格式化器，请选择对应的可执行文件。`；路径
    `这个路径不是 {工具} 格式化器，请查看后重填。`；汇总 `有 N 个格式化器未通过校验。`。
    工具短名取标签 ` · ` 后半段（Biome、rustfmt、gofmt、Ruff、clang-format、shfmt、
    fish_indent、StyLua、Tombi）。
- `src/server/settings_ui/global.rs`：
  - `Accept: application/x-ndjson` 时返回 HTTP 200 的 NDJSON：前置校验（会话/CSRF/路径/
    上传上限/双值）通过后，起始和每个字段完成发送 `{"progress":{"done":…,"total":…}}`，最后
    发送成功或错误载荷；校验失败以最终事件返回（流内错误），不写盘。
  - 非流式 JSON 请求在校验失败时返回 400
    `{ok:false,error:"有 N 个格式化器未通过校验。",field:"<首个失败字段>",dialog:"confirm",errors:[{field,message}…]}`；
    普通表单把汇总与全部原因拼进错误文案。
  - 校验顺序：路径校验 → 上传上限 413 → 双值 400 → 身份校验 400 → 插件 revision 409 →
    写工具/提交。流式任务在校验通过后才获取 `save_lock` 并复用原有 `prepare_global_plugins`/
    `write_global_settings` 事务。
  - `start_streaming_global_save` 参数收进 `StreamingGlobalSave` 结构，满足 clippy
    `too_many_arguments`。
- `src/server/settings_ui/page_form.rs`：抽出 `accepts_media`；新增
  `wants_ndjson_response`；共享等待行 `CONFIRM_BUSY_ROW`（`settings-confirm-busy`、spinner、
  `role=status` 文本、`role=progressbar` 进度条）；`SaveErrorDialog::name` 改 `pub(super)`。
- `src/server/settings_ui.rs`：声明 `formatter_validate` 模块。
- `Cargo.toml`/`Cargo.lock`：新增 `futures-core = "0.3"`（`Cargo.lock` 原本已有该传递依赖）。
- 顶栏：`src/server/page.rs` 文案。

### 2.3 前端：流式等待、多错误与行内错误

- 新增 `web/src/islands/settings-errors.ts`：
  - `setInlineFieldError`：保留 `settings-error-<name>`/`role=alert`，加 error 图标；给最近
    `.path-picker` 加/去 `is-invalid`；清空时移除子节点并隐藏。
  - `focusFieldTarget`：已选/已上传态聚焦文件选择控件，路径态聚焦输入框。
  - `renderConfirmErrors`：生成 `#settings-confirm-errors` 汇总 + 可滚动行列表 + 每行
    `class="action settings-dialog-goto"`「定位」按钮（`aria-label="定位到「{label}」"`）；
    返回首个定位按钮；隐藏旧单错误行与旧定位按钮。
  - `clearConfirmErrors`：重新提交时清掉旧列表。
- 新增 `web/src/islands/settings-transport.ts`：`postSettingsSave` 统一 JSON 与 NDJSON 传输；
  全局表单发 `Accept: application/x-ndjson`，逐行解析进度与最终载荷；兼容 JSON 早期错误与旧
  兜底响应，保留 404 设置链接失效与连接失败提示。
- `web/src/islands/settings-controller.ts`：保存开始设置 `aria-busy`、禁用按钮；150ms 后显示
  等待行（普通保存 `正在保存设置…`；全局流式进度 `正在校验格式化器…`，`total>1` 显示
  `（done/total）` 与进度条，`total=1` 只显示文字与旋转指示）；完成后隐藏等待行并恢复按钮。
  **保存开始时先把焦点移到弹窗宿主**（运行时 `tabindex=-1`，弹窗自身不画焦点环），再禁用
  按钮，避免可滚动的变更清单在按钮禁用后继承焦点并出现蓝色焦点框；清单正常的键盘焦点环保留。
- `web/src/islands/settings-session.ts`：`SaveErrorPayload` 增加 `errors`；`setFieldError` 委托
  新函数；`handleServerError` 遇到 `errors` 时一次性应用全部行内错误，弹窗内渲染多行列表并
  聚焦首个定位；无弹窗时走页面错误；旧单错误协议保持不变。
- `web/src/styles/settings.css`：等待行/spinner/进度条/按钮变淡/`prefers-reduced-motion`；
  多错误列表（`max-height:min(30vh,200px)`、`overflow:auto`、预留 padding 与 `scroll-padding`
  防焦点环裁切）；行内错误图标与 `.path-picker.is-invalid` 红描边；弹窗宿主不画焦点环。

### 2.4 文案清单（已按用户确认的原型落库）

| 位置 | 文案 |
|---|---|
| 顶栏按钮 `aria-label`/`data-tip`、浮层标题/`aria-label` | 运行信息 |
| 保存等待行（无进度） | 正在保存设置… |
| 校验等待行（多字段） | 正在校验格式化器…（done/total） |
| 校验等待行（单字段） | 正在校验格式化器… |
| 多错误汇总 | 有 N 个格式化器未通过校验。 |
| 多错误行尾按钮 | 定位（`aria-label="定位到「{字段}」"`） |
| 上传错误 | 上传的文件不是 {工具} 格式化器，请选择对应的可执行文件。 |
| 路径错误 | 这个路径不是 {工具} 格式化器，请查看后重填。 |
| 进度条/错误组无障碍标签 | 格式化器校验进度 / 未通过校验的格式化器 |

“定位”按钮复用 `.action settings-dialog-goto`，与确认保存/取消同为内嵌 2px 焦点环；早期
原型中自绘的 `+2px` 外扩焦点环会被滚动容器裁切，已在实现中放弃。

## 3. 改动 / 测试映射

| 范围 | 单元/契约 | 集成 | 规范/夹具 |
|---|---|---|---|
| 顶栏「运行信息」四处文案 | `unit_ui::ui_01` 文案断言（新增） | UI-01 扩展断言 | UI-01/04/09/11、UI-01 夹具 README、architecture |
| 探测标记顺序与识别 | `unit_settings::set06`：`formatter_probe_markers_cover_every_supported_tool`、`formatter_probe_identifies_scripts_and_rejects_other_programs` | 假工具均改为响应 `--version` | SET-06、PLG-10、SET-03 规范/夹具 |
| 一次收集全部错误、不落盘、不存在路径跳过 | `global_save_collects_every_formatter_identity_error_and_writes_nothing` | SET-06 3 错场景 | SET-06、SET-03、SET-07、PLG-10 |
| 9 格真实流式进度、按钮禁用、焦点 | —（无新单测） | SET-06 `_page-set06-validate.mjs` 场景 1（进度 + 焦点/无焦点环） | SET-06、SET-08 |
| 多错误列表、定位、行内标红、重试/取消 | — | SET-06 场景 2（桌面 1440 + 移动 390） | SET-06、SET-08、SET-03、PLG-10、UI-11 |
| 慢保存等待行、按钮变淡、焦点 | — | SET-08 慢网络（700ms） | SET-08、SET-06 |
| 上传上限/双值/旧 revision 顺序回归 | SET-03 既有 | SET-03 54、PLG-10 49、SET-06 既有 | SET-03、PLG-10、SET-06 |

测试计数变化：

- Rust：**584 → 587 passed**（`unit_settings` 60 → 63 passed / 1 ignored）；`unit_ui` 76、
  `unit_plugins` 64 不变。
- 集成断言：**9580 → 9600**（SET-06 110 → 127，+17；SET-08 72 → 75，+3；其余不变）。
- 分支行：**1582 → 1591**；功能点仍 93、集成场景仍 93。
- 测试文件 267 → 268（新增 `_page-set06-validate.mjs`）；生产文件 152 → 156
  （新增 `src/plugin/identity.rs`、`src/server/settings_ui/formatter_validate.rs`、
  `web/src/islands/settings-errors.ts`、`web/src/islands/settings-transport.ts`）。
- UI 图标子集不变（64 个 / 56,532 字节）。

## 4. 环境

- macOS 27.2.1（arm64）；Rust 1.101.0；Node 22.22.3；Chrome for Testing 159.0.8154.112；
  CSS/JS 构建目标仍为 Chromium 111。
- 最终二进制：`target/release/mirador`，SHA-256
  `5fc98a68d5d2ee6e8a254c92a5b835f9a5a0b2d1b7c53ce6ee5f595de3b1fd9a`
  （安装到 `~/.local/bin/mirador` 后重启本地 8000/8001/8002 实例）。
- 集成测试全部使用真实二进制、真实 HTTP、真实 Chrome 与临时配置目录；假格式化器只是把
  `--version` 输出工具名的测试替身，不代表真实工具版本输出。

## 5. 命令与结果

- `npm --prefix web run typecheck`：通过。
- `cargo fmt --all --check`：通过。
- `cargo clippy --all-targets --locked -- -D warnings`：通过（修复流式函数 8 参数超限）。
- `cargo test --locked`：**587 passed / 0 failed / 1 ignored**。
- `cargo test --locked --test unit_settings`：**63 passed / 0 failed / 1 ignored**；
  `unit_ui` 76、`unit_plugins` 64。
- 定向集成：`node tests/run-feature.mjs SET-06 SET-08 --jobs 1` → **127 + 75 = 202 passed**；
  `SET-03 PLG-10` → **54 + 49 = 103 passed**；`node tests/run-feature.mjs settings plugins`
  （在新增最终 3 条断言前）→ 21 features / 1550 passed。
- 全量：`bash tests/run-all.sh` → `ALL LOCAL CHECKS PASSED`；Rust **587 passed / 0 failed /
  1 ignored**；**93 features / 9600 assertions**；**1591** 分支行；源码契约 **465** 项；
  文档链接 **2298**；代码规模 生产 **156** 文件 / 测试 **268** 文件 /
  生产函数 **2209**，超限 0。
- 说明：首次全量功能套件在 `cargo fmt` 前运行，唯一失败是 DLV-04 的 `cargo fmt --check`
  （本次新代码未格式化）；`cargo fmt --all` 后 DLV-04 27 passed，最终全量全绿；不是产品行为
  或偶发失败。全量后新增焦点修复与 3 条断言，重新跑了 SET-06/SET-08 与最终 `run-all.sh`。
- **PR #283 首轮 CI**：
  - Windows `test (windows-latest)` 的 clippy `-D warnings` 暴露 3 处仅 Unix 使用的测试代码：
    `sec_10_multi_root_boundary.rs` 的 `Path` 导入、`_sec_10_support.rs` 的 `Fixture.outside`/
    `sibling` 字段、`run_02_run_unit_config.rs` 的 `RootSet` 导入。已分别用 `#[cfg(unix)]`
    与 `#[cfg_attr(not(unix), allow(dead_code))]` 限定；macOS 上 clippy 与 `unit_security`/
    `unit_runtime` 复跑通过。
  - Windows 第二轮 `unit_settings` 暴露 3 个上传组件测试使用了 Unix 绝对路径（`/opt/...`、
    `/tmp/...`），在 Windows 被路径校验拒绝（`set06`/`set07`/`set10`）；改为基于测试临时目录的
    平台无关绝对路径。`set06` 中依赖可运行 shell 脚本的上传成功/替换/托管冲突块以 `#[cfg(unix)]`
    限定（Windows 仍覆盖纯路径保存、双值冲突、相对路径与上传上限顺序），相应 helper 与
    `Path`/`PathBuf` 导入同步限定。
  - Linux `test (ubuntu-24.04)` 的 feature 集成首轮 8 条失败，均为测试写法对字体/耗时敏感，
    不是产品行为回退：UI-01/UI-13 改为断言锚定/截断/换行 CSS，不依赖 CJK 字体实际宽度与行数；
    SET-06 去掉 `listScrollable` 平台相关条件（保留焦点在弹窗、无焦点环）；MED-03 使用 refit
    等待后的新快照；EXP-02 用 MutationObserver 从 done-lock 开始时计时。
  - 第二轮 Linux 又出现 PLG-09 `semi.js` 请求计数 2 与 PLG-08 JSON/Java 命中 `/_format` 1 次；
    根因相同：`fetchLog` 统计的是全部 `window.fetch`，导航岛空闲预取 `/_nav` 在慢机上叠进计数。
    新增 `formatFetchLog` 只统计 `/_format` 请求，PLG-06/08/09 复跑 **419 passed / 0 failed**；
    这是测试统计口径问题，不改变产品行为。断言总数不变（9600）。

## 6. 证据索引

证据目录：[`docs/testing/evidence/2026-12-29/format-validation-and-running-info/`](../evidence/2026-12-29/format-validation-and-running-info/)。

- `01-validating-9-1440.png`：9 格流式校验 `（4/9）`、进度条、按钮变淡、焦点在弹窗；
- `02-running-info-1440.png`、`07-running-info-390.png`：本地实例顶栏「运行信息」浮层；
- `03-multi-error-dialog-1440.png`：3 错汇总、3 行错误与“定位”按钮；
- `04-multi-field-errors-1440.png`：定位后 3 格同时行内标红、已选保留、焦点在 rustfmt；
- `05-multi-error-dialog-390.png`、`06-multi-field-errors-390.png`：窄屏多错误与行内错误；
- `validation-measurements.json`、`running-info-measurements.json`：实测数值（含焦点/无焦点环、
  无临时文件残留、失败不写盘）；
- 证据 README：复现要点、环境、过程中发现的焦点框问题与修正。

开发前原型与文案清单在 `.logs/triage/format-validation/`（临时目录，不入 Git）。原型阶段
“定位”按钮沿用自绘 `+2px` 焦点环，实测发现焦点环被滚动容器裁切且样式与 `.action` 不一致，
最终改为复用 `.action settings-dialog-goto`；该结论已反映在规范、实现、测试与证据里。

## 7. 已知边界与未覆盖项

- **不存在的路径不校验**：仍允许保存，运行时再报找不到可执行文件（用户确认的旧语义）。路径存在
  但不是可执行文件/探测失败时按“不是该格式化器”报错。
- **探测预算与并发**：9 格并发 4、单格 2 秒，最坏约 6 秒；保存中无取消。探测运行的是上传/已
  存在的本地可执行文件，信任模型与后续格式化执行一致；工具名匹配可被故意伪造，不构成安全边界。
- **探测环境**：仅保留 `PATH`/`HOME`/Windows `SystemRoot` 与固定 `NO_COLOR`/`TERM`/`CLICOLOR`，
  tombi 加 `TOMBI_OFFLINE=true`；真实工具若只在不常见的参数下输出版本/工具名可能被误判。
- **平台覆盖**：执行探测的单元测试与全部浏览器集成在 macOS 上执行，探测测试为 `#[cfg(unix)]`；
  Windows 分支（`.exe` 临时文件、`SystemRoot`）只由跨平台编译与标记覆盖，未在 Windows 实机运行。
- **窄屏多错误列表**：390 宽时列表最高 200px，3 行需在列表内滚动，汇总仍显示总数；未在 390 宽
  同屏展开全部行。
- **普通表单（无 JS）**：多错误只拼进汇总文案，不渲染多行列表/多个定位按钮；浏览器正常路径
  使用流式 + 多错误列表。
- **顶栏改名范围**：只改顶栏按钮/浮层，设置页“实例信息”卡片与 `instances` CLI 未动（用户要求）。
- **符号链接越出 root**：按用户决定未改动，相关测试与行为保持原状。
- **Git**：按要求未 commit、未 push；改动全部留在工作树。

## 8. 交付状态

- 本地服务：8000（`demo`）、8001（`multi`）、8002（`archive-demo`，大压缩包测试）均已换用新
  二进制并返回 200；`.logs/mirador-*.pid` 已更新。
- 功能目录：`node tests/check-feature-map.mjs --write` 重建；规范、夹具、单元、集成与报告、
  证据、CHANGELOG、AGENTS 基线同步为最终数字。
