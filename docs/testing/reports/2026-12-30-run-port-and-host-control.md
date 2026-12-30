# 2026-12-30 运行单元取消自动端口与设置页监听范围单选组

## 范围与用户需求

用户确认三项调整：

1. 运行单元（`run`）不再支持 `port=0` 自动端口；设置页进程仍保留系统临时端口。
2. 设置页「监听范围」由下拉框改为三选一单选组（仅本机 / 对外开放 / 自定义地址）+ 自定义地址条件输入；旧「当前命令行值（{host}）」选项删除。实现前已提交原型与文案清单审核（见证据目录）。
3. 旧配置 `port=0` 可手动修改；设置页是否必须依赖运行单元启动作为设计问题先回答、不自动实现。

**本机旧配置检查**：读取 `~/Library/Application Support/mirador/instances/{local,large-test,preview}/settings.toml`，端口分别为 `8000` / `8010` / `8000`，**未发现 `port=0`**，无需手动修改；用户正在运行的 `local`（`127.0.0.1:8000`）未被触碰。

本次不提交、不推送；改动留在工作树。额外 `.gitignore` 变更（追加 `/.cocoindex_code/`）不是本批改动。

## 行为变更

### 运行单元端口 1–65535

- `src/cli.rs` 新增共享文案常量 `RUN_PORT_RANGE_MESSAGE = "监听端口必须是 1–65535 的整数"` 与 `parse_run_port`；`--port` 用 `value_parser` 拒绝 `0`/越界/非数字，clap 退出 2（`ValueValidation`）；`--port` 帮助改为「监听端口（1–65535）」，默认值仍 `8000`。
- `src/main.rs` 在应用已存标量并报告运行中之后、根集合校验之前兜底拒绝 `port == 0`：已存 `settings.toml` 的 `port = 0` 未显式传 `--port` 时退出 1 并报同一文案，原配置不变、不产生运行记录；显式 `--port` 可覆盖已存 `0`。`port = "not-a-port"` 仍按非根字段容错告警丢弃。
- `src/server/boot.rs::bind_main_listener` 增加 `port == 0` 启动防护；`settings_runtime.rs` 删除 `startup_port`/`actual_port` 自动端口逻辑，表单/运行状态的端口直接取保存/启动端口；设置页帮助备注改为「取值范围 1–65535（小于 1024 通常需要管理员权限）；0 不是有效端口。」。
- 设置页服务端 `form.rs` 与客户端 `settings-validation.ts` 统一拒绝 `0`（范围 1–65535，文案同上）；`validate_listen_preflight` 不再对 0 放行。设置页进程自身仍绑定 `--host:0` 系统临时端口（`settings-link` / `--global`），不受运行单元端口规则影响。

### 设置页监听范围单选组 + 自定义地址

- `page_form.rs`：`select[name=host]` 改为 `host_choice` 三选一单选组（`127.0.0.1` / `0.0.0.0` / `custom`，`role=radiogroup`），并保留始终提交的 `host` 输入；自定义模式下显示输入（占位 `例如 192.168.1.20 或 localhost`，`aria-label="自定义监听地址"`）；已存 host 非两个预设时回显 `custom` 选中 + 输入值；错误重渲染保留 custom 选中与转义后的输入值。
- `editor.rs` 新增 `host_is_custom`；`page_form.rs` 用 `checked()` 输出单选属性。
- 新增 `web/src/islands/settings-host.ts::bindHostControl` 并在 `settings-controller.ts` 挂载：选预设写入预设地址并隐藏自定义输入；选「自定义地址」时（当前为预设/空）清空预设值、显示并聚焦输入；切回自定义会清空预设值；触发 `host` 的 `input` 事件以走既有校验/差异收集。`settings-fields.ts` 将 `host_choice` 加入 `IGNORED_FIELD_NAMES`，`fieldDisplay` 对 `host` 输出 `仅本机（127.0.0.1）`、`对外开放（0.0.0.0，局域网可访问）`、`自定义地址`、`自定义地址（{host}）`，确认弹窗修改清单沿用该显示。
- `settings_help.rs` 监听范围说明追加「「自定义地址」只监听填写的主机名或 IP。」；`settings.css` 新增单选卡片与条件输入样式（含 `:has(input:checked)`、`:focus-visible`）。
- 服务端解析/基线/确认清单/已删除字段判断只认 `host`；`host_choice` 仅用于界面联动，不进入载荷、差异或保存逻辑。

### 测试与文档同步

- 单元：CLI 端口边界与 0 拒绝、有效端口设置往返、帮助文案；设置页单元新增监听范围单选/自定义输入/错误回填断言；`Harness` 使用有效端口并补 `selected_radio` 辅助；SET-08 revision 测试显式改动一个字段以保持冲突路径有效。
- 集成：RUN-01/06/11 更新端口断言并新增 `--port 0` 与已存 `port = 0` 拒绝；SET-05/07/09/11、SET-01/02/03、RUN-01..05、BRW-03/07、PLG-05..10 中所有用作运行端口的 `--port 0` 改为 `freePort()` 固定端口；SET-07 新增真实浏览器监听范围 17 条断言（初始、切换、空值错误、确认清单、保存、重载、切回预设）；SET-09 窄屏帮助点击前先滚动 `port` 触发点到视口（监听范围控件变高导致原坐标越界）；SET-11 文案同步。
- 文档：README、`docs/architecture.md`、RUN-01/06/11、SET-05/07 规范与夹具 README、RUN-01/06/11 与 SET-05/07 夹具 README；新增证据 README、实现截图与浏览器验证日志；更新 `docs/testing/README.md`、`docs/testing/reports/README.md`、CHANGELOG、AGENTS 基线。

## 功能点与测试映射

| 功能点 | 变化 | 规范/夹具 | 单元 | 集成 |
|---|---|---|---|---|
| RUN-01 | `--port` 1–65535、0 拒绝、帮助文案 | [`RUN-01`](../../features/runtime/cli/RUN-01.md) / [`README`](../../../tests/fixtures/runtime/cli/RUN-01/README.md) | `run_01_cli_topology`：端口 1/65535 通过，0 为 `ValueValidation` 且含文案；帮助含「监听端口（1–65535）」 | `_cli-run01.mjs`：run 帮助文案（PASS=235） |
| RUN-06 | 固定端口绑定、`--port 0` 拒绝、启动顺序与文档 | [`RUN-06`](../../features/runtime/cli/RUN-06.md) / [`README`](../../../tests/fixtures/runtime/cli/RUN-06/README.md) | `run_06_listen_ports`：0 拒绝、有效端口设置往返/显式覆盖、`Cli::try_parse_from` 9000 | `_cli-run06.mjs`：固定空闲端口绑定/记录/banner；`--port 0` 退出 2、文案、无 settings/运行记录（PASS=65） |
| RUN-11 | 已存 `port = 0` 启动拒绝 | [`RUN-11`](../../features/runtime/cli/RUN-11.md) / [`README`](../../../tests/fixtures/runtime/cli/RUN-11/README.md) | 端口 9000 设置/记录往返；`port = 0` 不再作为合法存储样本 | `_cli-run11.mjs`：stored `port = 0` 退出 1、文案、原配置不变、无运行记录（PASS=260） |
| SET-05 | 监听范围单选组/自定义输入/帮助/错误转义；端口帮助与回显 | [`SET-05`](../../features/settings/page/SET-05.md) / [`README`](../../../tests/fixtures/settings/page/SET-05/README.md) | `set_05_page_fields_shell`、`field_completeness`、`set_07_form_validation` 相关断言 | `_page-set05.mjs`：`host_choice` 单选/自定义输入/错误回填实体编码/帮助文案/端口帮助（PASS=116） |
| SET-07 | 端口 1–65535、客户端/服务端校验、浏览器监听范围交互 | [`SET-07`](../../features/settings/page/SET-07.md) / [`README`](../../../tests/fixtures/settings/page/SET-07/README.md) | `set_07_form_validation` 端口文本/越界/0 文案 | `_page-set07.mjs`：0 无效用例 + 17 条浏览器监听范围断言（PASS=79） |
| SET-08 | 保存确认与 revision 冲突回归（原始 POST 端口用实际端口；首次保存显式改字段） | [`SET-08`](../../features/settings/page/SET-08.md) | `set_08_save_confirm_feedback` | `_page-set08.mjs`（PASS=75） |
| SET-09 | 窄屏帮助定位回归（监听范围控件变高） | [`SET-09`](../../features/settings/page/SET-09.md) | 既有帮助单元 | `_page-set09.mjs`（PASS=47） |
| SET-11 | 端口文案同步（`0` 拒绝） | [`SET-11`](../../features/settings/page/SET-11.md) | `set_11_root_list_editor` | `_page-set11.mjs`（PASS=66） |
| SET-01 | 已存配置样本使用有效端口（保持原错误矩阵） | [`SET-01`](../../features/settings/config/SET-01.md) | 既有配置单元 | `config.mjs`（PASS=52） |
| SET-02/03、RUN-02..05、BRW-03/07、PLG-05..10 | 运行端口由 0 改为 `freePort()`，断言不变 | 对应规范 | 既有单元 | 对应集成全部通过（见证据 README 计数） |

## 设置页与运行单元的依赖（用户提问，待决策）

**现状：运行单元设置页仍必须依赖运行单元已启动。**

- `mirador settings-link <名字>` 通过 `instance::find_live_run_unit` 查找正在运行的实例；找不到时报「找不到运行单元 {名字} 的运行中实例；可用 mirador instances 查看」。设置页按运行记录的 `code` 启动隐藏子命令 `__settings-serve <code>`，并从运行记录还原根集合、TLS、limits、监听端口等生效配置。
- 运行单元设置进程监听主实例锁（`runtime_lock_held`，连续 3 次缺失即退出），并接收保存并重启的 restart 通知；保存并重启依赖主进程的 restart 机制，成功后撤销旧链接并以同一运行单元重启。
- `mirador settings-link --global` 不依赖任何运行单元，始终可用。

**可选方向（本批未实现，需先确认；涉及页面状态与文案，需按仓库流程先提交原型/文案清单）**：

- **方案 A（保持现状）**：设置页只面向运行中的运行单元；停止的单元先 `mirador run <名字>` 启动再改设置。
- **方案 B（停止态可打开设置页）**：`settings-link <名字>` 在无运行记录时按 `instances/<名字>/settings.toml` 打开；运行状态卡显示「未运行」（无端口/根目录运行值）；保存只写配置；「保存并重启」需改为「保存并启动」（或离线时隐藏，提示先运行），设置进程生命周期不再监听主实例锁、只按停止文件/链接过期退出；需要调整 `SettingsLinkScope`、设置运行时快照（按已存配置构造）、进程锁/code 归属、重启/启动流程与 RUN-07/RUN-08/SET-05/SET-06 规范及测试。
- **建议**：若需要离线改配置，选方案 B 并先确认「保存并启动」文案与「未运行」状态卡原型；若只是避免先启动误操作，方案 A 即可。

## 环境

- OS：macOS 27.2.1（本地）；Rust `1.101.0`（`rustc 1.101.0 (4fe83d837 2026-12-22)`）；Cargo `1.101.0`；Node `v22.22.3`；Chrome `HeadlessChrome/159.0.0.0`（本地 `.chrome-for-testing`）；`expect`、`7z`/p7zip、CJK 字体可用。

## 命令与结果

- 单元：`cargo test --test unit_runtime` → **90 passed**；`cargo test --test unit_settings` → **79 passed / 1 ignored**；`cargo test --locked` 全部 Rust 测试 → **626 passed / 0 failed / 1 ignored**。
- 定向集成（`--jobs 1`）：RUN-01 **235**、RUN-06 **65**、RUN-11 **260**、SET-01 **52**、SET-05 **116**、SET-07 **79**、SET-08 **75**、SET-09 **47**、SET-11 **66**，FAIL=0（9 features / 995 assertions）。
- 端口替换回归（`--jobs 1/2`）：RUN-02 142、RUN-03 82、RUN-04 103、RUN-05 47、SET-02 43、SET-03 60、BRW-03 101、BRW-07 68、PLG-05 29、PLG-06 105、PLG-07 76、PLG-08 122、PLG-09 319、PLG-10 52，FAIL=0。
- 真实浏览器：`node .logs/verify-host.mjs` → 11 项全部 PASS，`HOST CONTROL VERIFICATION OK`（输出存 [`host-control-verification.txt`](../evidence/2026-12-30/settings-host-port-cleanup/implementation/host-control-verification.txt)）。
- 全量：`bash tests/run-all.sh` → `ALL LOCAL CHECKS PASSED`（`EXIT:0`）；Rust **626 passed / 0 failed / 1 ignored**；功能 **93**、断言 **10471**；分支行 **1618**；源码契约 **67**；文档链接 **2626**；代码规模 生产文件 **196** / 测试文件 **289** / 生产函数 **2388**，超限 0。注：全量日志重定向时 runner 末尾的 `ui/shell` 段与汇总行未落入日志（`node` 以 `process.exit` 结束时管道输出尾部被截断，全量退出码仍为 0）；已单独复跑 `node tests/run-feature.mjs ui/shell --jobs 1` → UI-01/02/03/04/05/13 共 294 assertions 全部通过，与全量日志中其余 87 features / 10177 assertions 合计 **93 features / 10471 assertions**。
- `node tests/check-feature-map.mjs` → `feature map OK: 13 categories, 21 subcategories, 93 features, 1618 branch rows, 93 integration scenarios`。

## 证据

- [`evidence/2026-12-30/settings-host-port-cleanup/README.md`](../evidence/2026-12-30/settings-host-port-cleanup/README.md)
- 文案清单：[`copy-checklist.md`](../evidence/2026-12-30/settings-host-port-cleanup/copy-checklist.md)
- 原型：[`prototype/README.md`](../evidence/2026-12-30/settings-host-port-cleanup/prototype/README.md)（`01-host-radio-local.png`、`02-host-radio-custom.png`）
- 实现后截图与验证：[`implementation/`](../evidence/2026-12-30/settings-host-port-cleanup/implementation/)（6 张截图 + `host-control-verification.txt`）
- 上一批遗留（自动端口回显、host「当前命令行值」）在本批清理；历史报告 [`2026-12-30-settings-pending-removal.md`](2026-12-30-settings-pending-removal.md) 保留当时结论。

## 已知边界与未覆盖项

- **设置页仍依赖运行中的单元**：本批只回答与评估，未解耦；`settings-link --global` 仍独立。方案见上一节，待用户确认。
- **旧配置 `port=0`**：启动时先报端口错误（早于根/大小/限制/TLS 校验）；本机三个运行单元无此值；其他机器需手动改为固定端口或显式 `--port`。
- **自定义 host**：只要求可解析，不校验是否本机网卡；仅当新端口不同于当前运行主端口时预检按 `host:port` 试绑定，同端口改 host 只在重启时真正绑定；绑定失败按主进程启动错误处理（详见 SET-07 边界）。
- **设置页进程临时端口**：`settings-link`/`--global` 仍由系统分配 `--host:0` 临时端口，不在 `--port 1–65535` 约束内；未改设置页进程监听/生命周期。
- **浏览器覆盖**：浏览器断言在 Chromium 159 桌面视口执行，交互通过原生 `.click()`/事件触发；窄屏布局与帮助点击由 SET-09 覆盖；未新增移动端监听范围专门视觉回归。
- **全量日志**：保存在 `.logs/`（不入库）；本报告与证据 README 记录最终总数。

## 后续建议

- 请确认设置页是否按方案 B 支持停止态打开（需先原型/文案审核）；确认后再另批实现并更新 RUN-07/RUN-08/SET-05/SET-06。
- 无需其他端口改动；如希望旧配置自动迁移而非报错，需另行设计（当前按“手动改”决策实现为报错）。
