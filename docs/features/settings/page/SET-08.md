---
id: SET-08
fixture: tests/fixtures/settings/page/SET-08
unit: tests/unit_settings.rs::page::set_08_save_confirm_feedback
integration: tests/integration/settings/page.mjs
---

# SET-08 保存确认、revision 冲突、错误恢复与反馈

## 行为

前端保存拦截 `form.settings-form` 提交：先 `syncSizeInputs` + `validateAll`，通过后与
`#settings-unit-baseline` 及根列表的 `#settings-roots-baseline` 基线比较收集最终改动
（根列表作为「服务」分组的一项 `根目录`，值为按顺序的 `名称：路径`、多项用 `；` 连接，见
SET-11；修改/新增/删除/重排都计入）。无改动时直接按被点击的按钮提交（`save` 或
`restart`），不打开确认弹窗；有改动时打开 `#settings-confirm-dialog`：展示按折叠组标题
分组的清单（每组「N 项」，含「连接与并发」等全部折叠组）、字段标签与格式化后的值（复选框 开启/关闭、下拉选项文本、大小
「20 MB」/「0（不限制）」、路径选择器一格一项：`上传 {文件名}` / `已上传` / `已移除` /
`（空）`）、长路径加 `.is-path` 并以 `<wbr>` 断行；描述为「共 N 项配置将
写入运行单元配置，确认后立即保存。」；确认按钮随按钮文案切换「确认保存」/「确认保存并
重启」。取消/Escape 关闭且不保存（保留编辑）；`pendingSubmitter` 重置；重复打开文案恢复。

确认后通过 `fetch` POST（运行单元页 `Accept: application/json`；全局设置页用
`Accept: application/x-ndjson` 流式进度，见 SET-06；`cache: no-store`）：

- 保存中弹窗 `aria-busy=true`，确认/取消/定位按钮全部 disabled 并变淡；Escape 与取消均不能关闭。
  保存开始时焦点移到弹窗宿主（`tabindex=-1`，弹窗不画焦点环），避免可滚动变更清单在按钮禁用后
  继承焦点显示蓝框；失败/完成后由既有逻辑聚焦首个定位或确认按钮。
  请求开始约 150ms 后仍未完成时，在提示条与按钮之间显示等待行（`.settings-confirm-busy`，
  `role=status`/`aria-live=polite`）：16px 旋转指示 + `正在保存设置…`（`prefers-reduced-motion`
  时停止旋转）；全局页校验格式化器时同一等待行显示 `正在校验格式化器…` 与进度（见 SET-06）；
  保存成功/失败后等待行隐藏、按钮恢复。
- 200 且 `{ok:true}`：保存按钮 → 关闭弹窗、写回响应中的 revision、清空/刷新基线（初始字段与
  baseline 均为当前值）、更新分组“已修改”标记、原地 `showToast("保存成功", 1000)`，保持
  DOM 节点与滚动位置，不显示页面顶部成功提示；重启按钮 → `window.location.assign` 跳到
  干净 URL，服务端已撤销链接并清空会话，旧会话显示结束页。
- 非成功：`{ok:false,error,field,dialog}` 留在弹窗内（`role=alert`，优先于页面顶部提示），
  应用字段错误（`aria-invalid`、字段下错误文本）、展开所在折叠组、聚焦确认按钮；有字段映射
  时显示 `定位到「字段」` 按钮，点击关闭弹窗、展开组、滚动并聚焦该字段。
- 错误映射：400（字段/大小/根目录/TLS 等）、403（CSRF/跨站）、404（会话失效，提示
  `设置链接已失效，本次保存未执行…`）、409（`保存设置失败：配置已被其他实例修改，请刷新
  设置页后重试`）、413（`TLS 文件不能超过 1 MB`）、500（`请求重启服务失败：…`）、网络
  失败（`无法连接设置服务，请检查服务是否仍在运行后重试。`），以及非 JSON 的 HTTP 兜底
  `保存设置失败（HTTP N），请重试。`。根列表行级错误使用结构化动态字段
  `root_name_{id}`/`root_path_{id}`/`root_rows`（普通 POST 为 `data-confirm-field`，见
  SET-11），非根字段仍按既有映射；错误后按钮恢复可用，可修正后再次确认重试。

「保存并重启」的目标校验：运行中页面在隐藏字段 `restart_code` 中携带渲染时的在线运行码；
服务端提交时重新读取 `settings.toml` 并检测当前在线实例，只有 `restart_code` 与当前在线 code
一致才写 `run/<code>.restart.toml`。若页面打开后单元已停止或已换成新实例（code 不同），配置照常
保存，不写重启请求、不重启新实例，仍按保存并重启流程撤销链接、清空会话、通知设置页退出并
返回 303（不新增错误分支）；新实例不会读取旧 code 的请求（详见 RUN-09）。

普通 HTML 表单（Accept 非 JSON）失败时服务端重渲染 400 页面：保留值、错误 JSON/
文本、`data-open-confirm="1"`、`data-confirm-action`、`data-confirm-field`；JS 加载后
`restoreDialogState` 自动重开弹窗、回填错误与字段错误、按动作恢复按钮文案；`goto` 可定位。
无 JS 降级已移除：错误恢复依赖脚本加载后自动重开弹窗，不再承诺禁用脚本时的错误可见性。
服务端保存流程持写锁：先比对必需 `settings_revision`（缺 400、过期 409），再应用 TLS、
写 `settings.toml`，最后才处理重启；保存并重启请求失败（500）时配置已写入、链接/会话保留。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 无改动保存 | 未编辑点保存 | 不弹窗，直接 Toast；无页面 flash | 集成 |
| 有改动确认 | 改根列表/preview | 分组清单、计数（`根目录` 值 `名称：路径` 多项 `；`）、路径 `<wbr>`、描述与按钮文案 | 集成 |
| 连接与并发确认 | 修改最大连接数 | 确认清单归入「连接与并发 / 1 项」，字段标签「最大连接数」、值为新数字；确认后写入 `settings.toml` 并刷新基线 | 集成（SET-08） |
| 取消/Escape | 确认框中取消 | 关闭不保存；编辑保留；再次打开文案正确 | 集成 |
| 保存中 | 慢网络 | `aria-busy`、按钮禁用变淡、焦点留在弹窗；约 150ms 后显示 `正在保存设置…` 等待行（旋转指示）；Escape/取消不能关闭；完成后隐藏 | 集成 |
| 保存中·格式化器校验 | 全局页 9 格探测（见 SET-06） | 同一等待行改为 `正在校验格式化器…（done/total）` + 进度条；失败转多错误列表 | 集成（SET-06） |
| 成功反馈 | 确认保存 | Toast ~1s、关弹窗、同节点、保持滚动、revision 更新、基线刷新 | 单元 + 集成 |
| 400 字段错误 | 占用端口 | 弹窗内错误、字段标记、组展开、`定位到「监听端口」` 可跳转聚焦 | 集成 |
| 403 CSRF | 篡改 csrf | 弹窗内错误、无字段定位、文件未改 | 单元 + 集成 |
| 404 会话失效 | 弹窗打开期间 lock | 弹窗内会话失效提示、无定位 | 集成 |
| 409 冲突 | 两标签页旧 revision | 409 留弹窗；文件保留先保存者；刷新后可恢复 | 单元 + 集成 |
| 413 上传 | >1MB TLS 文件 | 弹窗内「TLS 文件不能超过 1 MB」，未写 tls 目录 | 单元 + 集成 |
| 上传/移除计数 | 仅选文件或移除已上传项；tls_clear 勾选 | `.path-picker` 一格一项：`上传 {文件名}`/`已移除` 弹确认；`tls_clear` 只算 1 项 | 集成 |
| 500 重启 | run 目录只读，且目标 code 仍在线 | 弹窗内「请求重启服务失败」，配置已写、链接保留（实测） | 单元 + 集成 |
| 网络失败 | 离线确认 | 连接错误留弹窗、控件恢复；恢复后重试成功 | 集成 |
| data-open-confirm | 原生表单 POST 400（如 `root_path_0` 不存在） | 加载后自动开弹窗、错误/字段/按钮文案/值恢复；行输入 `aria-invalid` 与行下错误；goto 聚焦 | 集成 |
| 保存并重启 | 有改动确认/无改动直接；`restart_code` 与当前在线 code 一致 | 旧链接失效并进入结束页；重启后应用值；无改动不弹窗 | 集成 |
| 陈旧保存并重启 | 页面渲染后单元停止或换成新 code，提交旧页面 | 配置照常保存；不写重启请求、不重启新实例；旧链接失效并进入结束页（不新增错误）；刷新后按最新状态 | 单元 + 集成（RUN-07） |
| 原生保存 | 普通 POST | 303 + 一次性 flash；JSON 不写 flash | 单元 + 集成 |
| 并发保存 | 同 revision 两个请求 | 一个成功一个 409，文件为成功者值 | 集成 |

## 验证映射

- 夹具：[`tests/fixtures/settings/page/SET-08/README.md`](../../../../tests/fixtures/settings/page/SET-08/README.md)。
- 单元测试：`tests/unit_settings.rs::page::set_08_save_confirm_feedback`（JSON 保存形状/
  revision/CSRF/Origin/会话错误、保存并重启撤销链接、重启失败 500 与配置已提交、陈旧/换新 code
  页面不写重启请求且不重启新实例、刷新后匹配新 code、孤立重启请求清理、普通表单 flash 与 JSON 无 flash）。
- 集成测试：`tests/integration/settings/page.mjs` 的 `SET-08`（含慢速保存的等待行文案/显示时机/按钮变淡/完成隐藏；无改动/有改动确认、清单分组（含连接与并发字段归组与标签）与
  路径断行、保存中禁用、400/403/404/409/413/500/离线/重试、`data-open-confirm` 恢复、
  保存并重启、无改动重启与并发保存）。
- 实现入口：[`src/http/settings_ui/save.rs`](../../../../src/http/settings_ui/save.rs)、
  [`save_form.rs`](../../../../src/http/settings_ui/save_form.rs)、
  [`page_form.rs`](../../../../src/http/settings_ui/page_form.rs)、
  [`editor.rs`](../../../../src/http/settings_ui/editor.rs) 的
  `settings_dialogs_html`、[`web/src/islands/settings-session.ts`](../../../../web/src/islands/settings-session.ts)、
  [`web/src/islands/settings-controller.ts`](../../../../web/src/islands/settings-controller.ts)、
  [`src/domain/settings/store.rs`](../../../../src/domain/settings/store.rs)（`SettingsWriteLock`）。

- 设置页前端模块（A6a 拆分）：[`web/src/islands/settings.ts`](../../../../web/src/islands/settings.ts)（挂载/help/选择控制器）、[`settings-controller.ts`](../../../../web/src/islands/settings-controller.ts)（组合入口：按 `#global-settings-form` 选择运行单元/全局配置并装配状态、对话框、保存与会话）、[`settings-config.ts`](../../../../web/src/islands/settings-config.ts)（`RUN_SETTINGS_CONFIG`/`GLOBAL_SETTINGS_CONFIG`、确认说明与 `settingsLinkCommand`）、[`settings-types.ts`](../../../../web/src/islands/settings-types.ts)/[`settings-state.ts`](../../../../web/src/islands/settings-state.ts)/[`settings-dialog.ts`](../../../../web/src/islands/settings-dialog.ts)/[`settings-pickers.ts`](../../../../web/src/islands/settings-pickers.ts)/[`settings-save.ts`](../../../../web/src/islands/settings-save.ts)/[`settings-events.ts`](../../../../web/src/islands/settings-events.ts)（类型、表单状态、确认/错误对话框、路径与根编辑器、保存编排、事件绑定）、[`settings-session.ts`](../../../../web/src/islands/settings-session.ts)（`showSessionEnded` 与会话生命周期）、[`settings-dom.ts`](../../../../web/src/islands/settings-dom.ts)（一次解析注入）、[`settings-fields.ts`](../../../../web/src/islands/settings-fields.ts)、[`settings-size.ts`](../../../../web/src/islands/settings-size.ts)、[`settings-validation.ts`](../../../../web/src/islands/settings-validation.ts)、[`settings-confirm.ts`](../../../../web/src/islands/settings-confirm.ts)、[`settings-session-lock.ts`](../../../../web/src/islands/settings-session-lock.ts)、[`settings-transport.ts`](../../../../web/src/islands/settings-transport.ts)、[`settings-errors.ts`](../../../../web/src/islands/settings-errors.ts)、[`settings-roots.ts`](../../../../web/src/islands/settings-roots.ts)、[`settings-help.ts`](../../../../web/src/islands/settings-help.ts)。

## 行为边界

- **路径选择器按一格一项计数**：已选文件值为 `上传 {文件名}`、移除已上传项为 `已移除`、
  清空手填路径为 `（空）`；基线记录 `data-uploaded` + 隐藏托管路径，上传后原地切为
  `已上传` 并刷新基线，再次保存不会丢配置。`tls_clear` 勾选时被禁用的证书/私钥选择器不计入，
  只列 `移除 TLS 配置（改回 HTTP）` 一项。
- **非 JS 错误重渲染丢已选文件**：已选（待保存）文件只在 JS 页面内保留；普通表单错误
  重渲染后只能回显路径/已上传状态（JSON 流程保留 DOM 与已选文件）。
- **重启失败已写配置（实测）**：500 来自 `finish_restart` 写入重启请求失败；此时
  `settings.toml` 已在同一保存中提交，且链接/会话未撤销。用户修正后再次保存/重试可能应用
  已保存值。
- **陈旧保存并重启不报错**：页面渲染后单元停止/换新 code，配置照常保存，重启请求因目标不匹配
  不写入，旧页面仍按保存并重启流程结束（撤销链接、进入失效页）。若需要保存后留在页面，应先
  刷新页面（此时变为 `未运行`，只剩「保存」）；旧页面与新实例之间的竞态不会导致新实例被重启。
- 弹窗打开后取消/离开会按 SET-04 行为锁定会话（`keepUnlocked` 仅在真正提交保存请求期间为真）；`data-open-confirm` 重开弹窗会恢复 `restart` 动作文案，但不会自动重新提交。
- 保存成功后的 Toast 时长固定约 1000ms；验证以 DOM 出现/移除时间差衡量，未依赖固定等待（上界留 2000ms 调度余量，避免重载机器误报，下界 850ms 拒绝瞬时隐藏）。
- 前端字段错误与确认弹窗错误分离：弹窗打开时错误只进弹窗（`showConfirmError`），不显示
  页面顶部条；弹窗关闭后的服务端错误才落到 `#settings-inline-error`。
- 并发保存由服务端 `save_lock` 串行化 + revision 检查保证一成一败；顺序由到达锁的顺序决定。
- 确认清单收集当前表单字段与根列表一项；保存成功后刷新扁平基线、根列表基线（当前行成为新基线）与「已修改」计数；已删除的 `safe`/`html_port` 不再出现。全局设置页复用同一控制器，确认说明由 `GLOBAL_SETTINGS_CONFIG`（`settings-config.ts`）覆盖为「确认后保存到全局配置。」（见 SET-06）。
- 扁平基线包含连接与并发 7 项（`max_connections`、`connection_read_timeout_secs`、`archive_extract_concurrency`、
  `search_concurrency`、`package_concurrency`、`task_queue_limit`、`task_wait_timeout_secs`）；它们是普通单行数字字段，确认清单沿用字段标签（秒项带「（秒）」），不新增弹窗文案。
