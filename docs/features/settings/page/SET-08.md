---
id: SET-08
fixture: tests/fixtures/settings/page/SET-08
unit: tests/unit_settings.rs::page::set_08_save_confirm_feedback
integration: tests/integration/settings/page.mjs
---

# SET-08 保存确认、revision 冲突、错误恢复与反馈

## 行为

前端保存拦截 `form.settings-form` 提交：先 `syncSizeInputs` + `validateAll`，通过后与
`#settings-unit-baseline` 基线比较收集最终改动。无改动时直接按被点击的按钮提交（`save` 或
`restart`），不打开确认弹窗；有改动时打开 `#settings-confirm-dialog`：展示按折叠组标题
分组的清单（每组「N 项」）、字段标签与格式化后的值（复选框 开启/关闭、下拉选项文本、大小
「20 MB」/「0（不限制）」）、长路径加 `.is-path` 并以 `<wbr>` 断行；描述为「共 N 项配置将
写入运行单元配置，确认后立即保存。」；确认按钮随按钮文案切换「确认保存」/「确认保存并
重启」。取消/Escape 关闭且不保存（保留编辑）；`pendingSubmitter` 重置；重复打开文案恢复。

确认后通过 `fetch` POST（`Accept: application/json`，`cache: no-store`）：

- 保存中弹窗 `aria-busy=true`，确认/取消/定位按钮全部 disabled；Escape 与取消均不能关闭。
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
  `保存设置失败（HTTP N），请重试。`。错误后按钮恢复可用，可修正后再次确认重试。

普通 HTML 表单（无 JS 或 Accept 非 JSON）失败时服务端重渲染 400 页面：保留值、错误 JSON/
文本、`data-open-confirm="1"`、`data-confirm-action`、`data-confirm-field`；JS 加载后
`restoreDialogState` 自动重开弹窗、回填错误与字段错误、按动作恢复按钮文案；`goto` 可定位。
服务端保存流程持写锁：先比对必需 `settings_revision`（缺 400、过期 409），再应用 TLS、
写 `settings.toml`，最后才处理重启；保存并重启请求失败（500）时配置已写入、链接/会话保留。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 无改动保存 | 未编辑点保存 | 不弹窗，直接 Toast；无页面 flash | 集成 |
| 有改动确认 | 改 root/preview | 分组清单、计数、路径 `<wbr>`、描述与按钮文案 | 集成 |
| 取消/Escape | 确认框中取消 | 关闭不保存；编辑保留；再次打开文案正确 | 集成 |
| 保存中 | 慢网络 | `aria-busy`、按钮禁用；Escape/取消不能关闭 | 集成 |
| 成功反馈 | 确认保存 | Toast ~1s、关弹窗、同节点、保持滚动、revision 更新、基线刷新 | 单元 + 集成 |
| 400 字段错误 | 占用端口 | 弹窗内错误、字段标记、组展开、`定位到「监听端口」` 可跳转聚焦 | 集成 |
| 403 CSRF | 篡改 csrf | 弹窗内错误、无字段定位、文件未改 | 单元 + 集成 |
| 404 会话失效 | 弹窗打开期间 lock | 弹窗内会话失效提示、无定位 | 集成 |
| 409 冲突 | 两标签页旧 revision | 409 留弹窗；文件保留先保存者；刷新后可恢复 | 单元 + 集成 |
| 413 上传 | >1MB TLS 文件 | 弹窗内「TLS 文件不能超过 1 MB」，未写 tls 目录 | 单元 + 集成 |
| 500 重启 | run 目录只读 | 弹窗内「请求重启服务失败」，配置已写、链接保留（实测） | 单元 + 集成 |
| 网络失败 | 离线确认 | 连接错误留弹窗、控件恢复；恢复后重试成功 | 集成 |
| data-open-confirm | 原生表单 POST 400 | 加载后自动开弹窗、错误/字段/按钮文案/值恢复；goto 聚焦 | 集成 |
| 保存并重启 | 有改动确认/无改动直接 | 旧链接失效并进入结束页；重启后应用值；无改动不弹窗 | 集成 |
| 原生保存 | 普通 POST | 303 + 一次性 flash；JSON 不写 flash | 单元 + 集成 |
| 并发保存 | 同 revision 两个请求 | 一个成功一个 409，文件为成功者值 | 集成 |
| 无 JS 失败 | 禁用脚本后提交非法值 | 失败值保留；错误仅在未打开的弹窗内（见已知边界） | 集成 |

## 验证映射

- 夹具：[`tests/fixtures/settings/page/SET-08/README.md`](../../../../tests/fixtures/settings/page/SET-08/README.md)。
- 单元测试：`tests/unit_settings.rs::page::set_08_save_confirm_feedback`（JSON 保存形状/
  revision/CSRF/Origin/会话错误、保存并重启撤销链接、重启失败 500 与配置已提交、普通表单
  flash 与 JSON 无 flash）。
- 集成测试：`tests/integration/settings/page.mjs` 的 `SET-08`（无改动/有改动确认、清单分组与
  路径断行、保存中禁用、400/403/404/409/413/500/离线/重试、`data-open-confirm` 恢复、
  保存并重启、无改动重启、并发保存、无 JS 错误可见性）。
- 实现入口：[`src/server/settings_ui/save.rs`](../../../../src/server/settings_ui/save.rs)、
  [`save_form.rs`](../../../../src/server/settings_ui/save_form.rs)、
  [`page_form.rs`](../../../../src/server/settings_ui/page_form.rs)、
  [`editor.rs`](../../../../src/server/settings_ui/editor.rs) 的
  `settings_dialogs_html`、[`web/src/islands/settings-session.ts`](../../../../web/src/islands/settings-session.ts)、
  [`web/src/islands/settings-controller.ts`](../../../../web/src/islands/settings-controller.ts)、
  [`src/settings.rs`](../../../../src/settings.rs)（`SettingsWriteLock`）。

## 已知边界

- **无 JS 错误可见性现状（实测）**：原生表单保存失败返回 400 页面时，错误只写入未打开的
  确认弹窗（`data-open-confirm="1"` 与 `#settings-confirm-error`），页面顶部不渲染
  `.settings-error`，折叠组也不展开；禁用 JS 时用户看不到错误文案，只能看到表单值保留。
  有 JS 时 `restoreDialogState` 会打开弹窗并展示错误与字段定位。
- **上传文件不计入改动（实测）**：仅选择 `/` 上传文件但未改任何文本字段时，`collectFinalChanges`
  为空 → 不弹确认直接提交；确认清单也不列文件上传/移除文件项。上传与文本改动同时存在时，
  弹窗只列文本改动，但提交仍包含文件。
- **重启失败已写配置（实测）**：500 来自 `finish_restart` 写入重启请求失败；此时
  `settings.toml` 已在同一保存中提交，且链接/会话未撤销。用户修正后再次保存/重试可能应用
  已保存值。
- 弹窗打开后取消/离开不锁定会话（见 SET-04 已知边界）；`data-open-confirm` 重开弹窗会恢复
  `restart` 动作文案，但不会自动重新提交。
- 保存成功后的 Toast 时长固定约 1000ms；验证以 DOM 出现/移除时间差衡量，未依赖固定等待。
- 前端字段错误与确认弹窗错误分离：弹窗打开时错误只进弹窗（`showConfirmError`），不显示
  页面顶部条；弹窗关闭后的服务端错误才落到 `#settings-inline-error`。
- 并发保存由服务端 `save_lock` 串行化 + revision 检查保证一成一败；顺序由到达锁的顺序决定。
- 确认清单只收集当前表单字段；已删除的 `safe`/`html_port` 不再出现。全局设置页复用同一控制器，确认说明由 `GlobalSettingsController` 覆盖为「确认后保存到全局配置。」（见 SET-06）。
