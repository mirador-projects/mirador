---
id: SET-04
fixture: tests/fixtures/settings/page/SET-04
unit: tests/unit_settings.rs::page::set_04_link_session_lock
integration: tests/integration/settings/page.mjs
---

# SET-04 设置链接交换、会话 Cookie 与 lock/ping

## 行为

设置页面只存在于按需启动的设置 origin；主 origin 没有 `/settings` 与 `/settings/lock`
路由（缺失文件路径 404，POST 走普通路由方法检查 405）。链接由
`mirador settings-link <运行单元名>` 生成，`GET /settings?__mirador=settings&access=<token>`
校验后返回 303 到干净 URL `?__mirador=settings`，同时设置会话 Cookie 并带
`Referrer-Policy: no-referrer`。Cookie 名为
`mirador_settings_session_<运行单元码 sha256 前 6 字节>`，`Path=/settings`、`HttpOnly`、
`SameSite=Strict`；设置进程默认以本机回环 HTTP 提供设置页（`settings-link --host` 可绑定 LAN），Cookie 不追加 `Secure`（即使主实例启用 TLS 或设置页监听 LAN）。

链接在 10 分钟 TTL 内可重复交换，每次交换产生独立会话，旧会话在链接未替换前继续有效。
重新生成链接会替换 `settings-link.toml` 的哈希并重启设置进程，旧 access 与旧会话都失效；
校验时错误 token 不消费链接，过期链接会删除链接文件并使已有会话失效。没有有效会话时：
`?ping=1` 返回 404；普通 GET 返回 404 结束页，文案为
`设置链接已失效，请重新运行 mirador settings-link <运行单元> 生成新链接。`，页面不渲染表单。
有效会话的 `?ping=1` 返回 200 `text/plain` `ok`。

`POST /settings/lock?__mirador=settings` 只接受 POST（其它方法 405，无标记 404，无 Cookie
仍返回 204 且不影响其它会话）。带会话时每个显式 lock 都安排约 300ms 后删除会话；但若该会话已服务过页面且距上次页面 GET（`last_seen`）不足 150ms，则视为旧页面的 pagehide 竞态而忽略本次 lock（避免 reload 误杀新页面）；300ms 延迟窗口内的新页面 GET 会刷新 `last_seen` 并取消待移除状态。前端在 `pagehide` 用
`navigator.sendBeacon`（退化 `fetch keepalive`）调用 lock；reload 保留会话并跳过锁定；
`pageshow.persisted` 触发 reload；会话计时到 `data-session-ms` 时把页面替换为结束卡片；
仅在通过客户端校验与确认、真正发出保存请求期间禁止锁定；取消确认框、客户端校验失败或
服务端返回保存错误后都恢复可锁定（离开页面仍发送 lock），普通保存成功后恢复锁定，保存并
重启由服务端撤销链接并清空会话。打开确认框本身不抑制 lock。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 链接交换 | 有效 access，GET | 303 到干净 URL；Cookie 属性完整；HTTP 无 Secure；链接保留 | 单元 + 集成 |
| 重复打开 | 同一链接二次 GET | 两次 303，各发独立会话，两个 Cookie 都可用 | 单元 + 集成 |
| 新链接替换 | 重新生成链接 | 旧 access 404、旧会话 404，新链接/会话可用 | 单元 + 集成 |
| 错误/过期 access | 错 token / 过期记录 | 错误 token 404 且链接保留；过期 404 且链接被删除 | 单元 + 集成 |
| 无会话访问 | 无 Cookie 或旧 Cookie | 404 结束页、运行单元命令文案、无表单 | 单元 + 集成 |
| ping | 有/无会话、带/不带标记 | 200 `ok`（`text/plain`、nosniff、长度 2）/ 404 | 单元 + 集成 |
| lock 竞态 | 页面 GET 后 <150ms 收到旧页 pagehide lock | 204，lock 被忽略，会话仍有效（新页面 GET 后的保存/交互不丢会话） | 集成 |
| lock 生效 | 未加载页面的立即 POST；空闲后 POST；lock 后 300ms 内 GET | 204；无后续 GET 时约 300ms 后会话失效、页面 404；延迟内的 GET 取消移除、会话继续有效 | 集成 |
| lock 边界 | 无 Cookie、非 POST、无标记、带会话 POST | 无 Cookie 204 不影响其它会话 / 405 / 404 / 带会话 204 + nosniff + no-store | 单元 + 集成 |
| TLS 主实例的会话 Cookie | 主实例 HTTPS 监听 | 设置链接/设置页默认仍为本机回环 HTTP（`--host 0.0.0.0` 为 IPv4 HTTP）；`Set-Cookie` 不含 `Secure` | 单元 + 集成 |
| 浏览器生命周期 | reload、离开、bfcache、计时到期 | reload 保留；离开锁定；persisted pageshow reload；到期显示结束卡片 | 集成 |
| keepUnlocked（保存成功） | 保存成功后离开 | 恢复锁定；离开发送 lock，重新打开显示会话结束页 | 集成 |
| keepUnlocked（取消/校验失败/服务端错误） | 取消确认框、客户端校验失败、服务端保存错误后分别离开 | 不抑制 pagehide lock；离开发送 lock，重新打开显示会话结束页 | 集成 |

## 验证映射

- 夹具：[`tests/fixtures/settings/page/SET-04/README.md`](../../../../tests/fixtures/settings/page/SET-04/README.md)。
- 单元测试：`tests/unit_settings.rs::page::set_04_link_session_lock`（链接 TTL/替换/过期、
  Cookie 属性与 Secure 开关、路由边界、无 Cookie 锁不影响其它会话、锁响应头、TLS Secure、
  固定严格 CSP + frame 防线）。单元验证确定性路由/响应头与无 Cookie 隔离；墙钟相关的
  旧页 pagehide 竞态（GET 后 <150ms lock 忽略）与约 300ms 延迟删除由真实二进制集成验证。
- 集成测试：`tests/integration/settings/page.mjs` 的 `SET-04`（真实二进制链接、真实浏览器
  `pagehide`/beacon、reload、bfcache 模拟、计时 UI，以及保存成功、取消确认框、客户端校验
  失败与服务端保存错误后的离开锁定），并覆盖真实设置进程的
  页面 GET 后立即 lock 被忽略、随后空闲 lock 生效并轮询到 404；以及立即 lock 后 300ms 内页面 GET
  取消待移除、会话保持 200。
- 实现入口：[`src/runtime/settings_link.rs`](../../../../src/runtime/settings_link.rs)、
  [`src/http/settings_ui/process.rs`](../../../../src/http/settings_ui/process.rs)、
  [`src/http/settings_ui/editor.rs`](../../../../src/http/settings_ui/editor.rs)、
  [`src/http/settings_ui/save.rs`](../../../../src/http/settings_ui/save.rs)、
  [`web/src/islands/settings-session.ts`](../../../../web/src/islands/settings-session.ts)、
  [`web/src/islands/settings-controller.ts`](../../../../web/src/islands/settings-controller.ts)。

- 设置页前端模块（A6a 拆分）：[`web/src/islands/settings.ts`](../../../../web/src/islands/settings.ts)（挂载/help/选择控制器）、[`settings-controller.ts`](../../../../web/src/islands/settings-controller.ts)（组合入口：按 `#global-settings-form` 选择运行单元/全局配置并装配状态、对话框、保存与会话）、[`settings-config.ts`](../../../../web/src/islands/settings-config.ts)（`RUN_SETTINGS_CONFIG`/`GLOBAL_SETTINGS_CONFIG`、确认说明与 `settingsLinkCommand`）、[`settings-types.ts`](../../../../web/src/islands/settings-types.ts)/[`settings-state.ts`](../../../../web/src/islands/settings-state.ts)/[`settings-dialog.ts`](../../../../web/src/islands/settings-dialog.ts)/[`settings-pickers.ts`](../../../../web/src/islands/settings-pickers.ts)/[`settings-save.ts`](../../../../web/src/islands/settings-save.ts)/[`settings-events.ts`](../../../../web/src/islands/settings-events.ts)（类型、表单状态、确认/错误对话框、路径与根编辑器、保存编排、事件绑定）、[`settings-session.ts`](../../../../web/src/islands/settings-session.ts)（`showSessionEnded` 与会话生命周期）、[`settings-dom.ts`](../../../../web/src/islands/settings-dom.ts)（一次解析注入）、[`settings-fields.ts`](../../../../web/src/islands/settings-fields.ts)、[`settings-size.ts`](../../../../web/src/islands/settings-size.ts)、[`settings-validation.ts`](../../../../web/src/islands/settings-validation.ts)、[`settings-confirm.ts`](../../../../web/src/islands/settings-confirm.ts)、[`settings-session-lock.ts`](../../../../web/src/islands/settings-session-lock.ts)、[`settings-transport.ts`](../../../../web/src/islands/settings-transport.ts)、[`settings-errors.ts`](../../../../web/src/islands/settings-errors.ts)、[`settings-roots.ts`](../../../../web/src/islands/settings-roots.ts)、[`settings-help.ts`](../../../../web/src/islands/settings-help.ts)。

## 行为边界

- 设置链接校验/锁定发生在独立设置进程；CLI 重新生成链接时会先停掉旧设置进程，因此“新链接
  使旧会话失效”同时包含内存会话消失与链接哈希不匹配两层原因。单元测试在单进程内直接
  替换 `settings-link.toml` 覆盖了哈希失配路径。
- `?ping=1` 在有效会话下不刷新 `last_seen`，因此不会阻止 lock；页面 GET 会刷新 `last_seen` 并取消待移除。集成通过“lock 后 GET 取消、ping 不取消、空闲 lock 生效”固定该语义。
- **lock 时间窗口只在真实二进制集成验证**：旧页 pagehide 竞态（页面 GET 后 <150ms 的 lock 忽略）与约 `300ms` 延迟删除依赖墙钟，单元测试不等待时间窗口，只保留确定性的路由边界、204 响应头与无 Cookie 锁会话隔离；若调整这两个常量，需同步集成场景与本节说明。显式 lock 在未加载页面时不受 150ms 限制；页面 GET 后 300ms 内到达的新 GET 会取消待移除，因此 reload 两种请求到达顺序都不会误杀新会话。
- lock 的延迟删除是服务端内存行为：进程退出、链接到期或会话过期同样会使 Cookie 失效。
- 会话到期 UI 由前端 `data-session-ms` 计时触发，不额外请求服务端；到期时页面替换为前端
  生成的结束卡片（`.settings-ended-message`，不带服务端 `settings-session-ended` 类）。
