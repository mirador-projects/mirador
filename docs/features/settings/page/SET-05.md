---
id: SET-05
fixture: tests/fixtures/settings/page/SET-05
unit: tests/unit_settings.rs::page::set_05_page_fields_shell
integration: tests/integration/settings/page.mjs
---

# SET-05 运行单元设置页字段与页面外壳

## 行为

`/settings` 路由只注册在独立设置 origin；主 origin 的 `/settings?__mirador=settings` 是普通
文件路径 404，`POST /settings/lock?__mirador=settings` 只得到普通路由的 405。设置 origin
上无内部标记的 `/settings` 返回 404，`/settings` 只接受 GET/HEAD 与 POST（保存），其它
方法 405；HEAD 返回空 body 并保留与 GET 等长的 `Content-Length`。

页面外壳是独立文档：`<title>设置 · mirador</title>`、`noindex,nofollow`、
`<html class="settings-standalone-html js">`、`body[data-page=settings][data-islands=settings]`、
独立 `<h1>设置</h1>` 与 `#settings-page` 卡片，不含全站顶栏、导航或站点外壳；资源全部是带
`__mirador=asset&v=` 的内嵌资产。响应带固定严格 CSP + `frame-ancestors 'none'`、
`X-Frame-Options: DENY`、`Referrer-Policy: same-origin`、`Cache-Control: no-store`、
`nosniff`；不再有安全级别或可放宽等级。无 JS 降级已移除：页面以 `settings-standalone-html js`
输出，不再保留 `no-js` 类或降级样式。

表单 `POST /settings?__mirador=settings`（`multipart/form-data`）包含 6 个默认收起的
`details.settings-group`：服务、内容与预览、导出、资源限制、TLS 与诊断、插件与能力。
字段全集：`host`/`port`/根列表配对行 `root_name_{id}`/`root_path_{id}`（根列表编辑器与
字段/错误契约见 SET-11）；`max_preview`（隐藏基值 + `max_preview_value`/`_unit`）、
`archive_max_depth`；导出 `export_max_bytes`（隐藏 + 值/单位）、
`export_max_pages`、`export_max_depth`；8 项资源限制（大小项同样拆值/单位）；TLS 证书/私钥
的 `.path-picker`（标题 `TLS 证书`/`TLS 私钥`，路径输入占位 `/path/to/cert.crt`/`/path/to/key.key`，
`上传文件` 按钮与 `移除 TLS 证书`/`移除 TLS 私钥` 动作）、`verbose`；每个非核心（格式化器）
插件开关、`plugins_form`、`csrf`、`settings_revision`；
操作按钮「保存」（`action=save`）与「保存并重启」（`action=restart`）。运行单元页**不渲染**
`html_port`、`safe`、`trusted`、`security_level`、Trust 路径/编辑器、`formatter_path_*`、
`format_max_upload_bytes`、`port_tries`、`settings_port`、`profile_name`、
`plugins_revision`/`trust_revision`、已移除的 `no_search` 与 5 个搜索限制字段、插件提供者区块。`tls_clear` 仅在配置了 TLS 证书与私钥时
出现（状态见 SET-10）。

服务摘要为「监听地址、端口与根目录」，内容与预览摘要为「预览上限与压缩包嵌套深度」。
页面输出「实例信息」卡（运行单元、配置目录、共享配置的插件与格式化器路径及复制按钮，无
Trust 行）、「运行状态」卡（实际监听端口与根目录，无 HTML 第二 origin 行）与条件性的「已保存
待重启」卡（根目录、监听端口；无 HTML 端口）。表单初值按“当前运行值 + 已保存 profile”回显；
TLS 证书/私钥与基线以已保存 profile 为准（含清除待移除，见 SET-10），运行记录只提供「当前监听」协议。
`#settings-unit-baseline` 输出硬编码 HTML 转义的 JSON 基线（不含 `html_port`/`safe`、已移除的搜索键
与根列表）；根列表单独输出有序的 `#settings-roots-baseline`（`[{name,path}]`，见 SET-11），
用于确认清单判断是否真的改动。普通表单保存走 303 + 一次性 flash「设置已保存。」；JSON 保存不写
页面 flash，由前端原地 Toast。会话失效时返回 404 结束页。

服务端保存失败以 400 重渲染：保留表单值、错误转义、确认弹窗携带 `data-open-confirm`、
`data-confirm-action`、`data-confirm-field`；表单/路径中的 `<`、`&`、`"` 全部实体编码。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 路由边界 | 主 origin GET/POST lock；设置 origin 无标记、PUT、HEAD | 404/405；HEAD 空 body 且长度正确 | 单元 + 集成 |
| 页面外壳与安全头 | 任意运行单元 | title、`js` 外壳、settings 岛、无顶栏；严格 CSP + `frame-ancestors 'none'`、XFO/Referrer/no-store/nosniff | 单元 + 集成 |
| 折叠组 | 初始 HTML | 6 组顺序固定、全部收起；插件区 2 个嵌套组（核心能力 6 张只读卡片、格式化器）收起；摘要副标题「核心能力与可选格式化器」 | 单元 + 集成 |
| 字段全集/排除 | 渲染字段名集合 | 运行单元字段齐全；插件开关只有格式化器（`format-prettier`/`format-prettier-java` 等），无 `plugin:ext-*`；无 `no_search` 与 5 个搜索限制、无 `html_port`/`safe`/Trust/全局/端口回退/旧字段 | 单元 + 集成 |
| TLS 路径选择器 | 渲染 | 2 个 `.path-picker`（`TLS 证书`/`TLS 私钥`，无「服务器路径」后缀）；路径态渲染输入框 +「上传文件」+ 移除动作；基线 JSON 记录 `tls_*_path` 与已上传标记 | 单元 |
| 实例/运行状态卡 | 运行单元、配置目录、端口、根目录 | 卡片与复制目标存在（无 Trust 行）；运行卡只有监听端口与根目录 | 单元 + 集成 |
| 分组摘要 | 服务 / 内容与预览 | 「监听地址、端口与根目录」/「预览上限与压缩包嵌套深度」，无 HTML 第二 origin/安全模式 | 集成（渲染文本） |
| 待重启卡 | 保存新根目录但不重启 | 运行卡保留旧值；待重启卡列保存根目录（不改监听端口）；表单回显保存值；无 HTML 端口行 | 单元 + 集成 |
| flash | 普通 POST 保存 / JSON 保存 | 303 后一次性显示「设置已保存。」；JSON 不写 flash | 单元 + 集成 |
| 错误回填与转义 | `root_path_0` 含 `<script>`；自定义 host 含 `<script>`+空白 | 400；值/错误/dialog 全部转义；首错行 `aria-invalid`/`settings-error-{field}`；`data-confirm-field="root_path_0"`；其它编辑保留 | 单元 + 集成 |
| 保存并重启按钮 | 表单底部 | 两个 submit 按钮 value/text 精确 | 单元 + 集成 |

## 验证映射

- 夹具：[`tests/fixtures/settings/page/SET-05/README.md`](../../../../tests/fixtures/settings/page/SET-05/README.md)。
- 单元测试：`tests/unit_settings.rs::page::set_05_page_fields_shell`（严格 CSP 与 frame 防线、
  shell/字段/排除项（插件区只有核心能力与格式化器两组、无 `plugin:ext-*` 开关、摘要副标题）、运行卡与基线、待重启根目录、flash、转义与错误回填、TLS clear 条件）。
- 集成测试：`tests/integration/settings/page.mjs` 的 `SET-05`（真实二进制路由/HEAD/CSP、
  待重启根目录、含 `&`/`<` 的根路径）。
- 实现入口：[`src/server/settings_ui/editor.rs`](../../../../src/server/settings_ui/editor.rs)、
  [`page_form.rs`](../../../../src/server/settings_ui/page_form.rs)、
  [`../settings_runtime.rs`](../../../../src/server/settings_runtime.rs)、
  [`form.rs`](../../../../src/server/settings_ui/form.rs)、
  [`../settings_help.rs`](../../../../src/server/settings_help.rs)、
  [`web/src/styles/settings.css`](../../../../web/src/styles/settings.css)。

## 已知边界

- 表单错误重渲染把错误放在确认弹窗内（`confirm_error`），页面顶部 `.settings-error` 不再
  输出；由 `data-open-confirm` 在脚本加载后自动重开弹窗（详见 SET-08）。无 JS 降级已移除，
  不再承诺禁用脚本时的错误可见性。
- 已删除的 `html_port`/`safe` 与 `no_search`/`search_*` 搜索字段不再出现在表单、baseline、实例卡、
  运行状态卡或待重启卡；旧表单若仍 POST 这些键会被服务端忽略（见 SET-07）。
- 字段值回显来自 CLI 默认值/启动配置与 profile 合并；`settings_revision` 是磁盘
  `settings.toml` 原始字节的 SHA-256，首启由 `run` 写入初始配置。
- 设置页 CSP 固定为严格策略并追加 `frame-ancestors 'none'`；`X-Frame-Options: DENY`、
  `Referrer-Policy`、`no-store`、`nosniff` 始终发送，不再随安全级别变化。
- 页面外壳的 `data-islands` 只有 `settings`；无全站外观/导航岛，主题首帧脚本仍按 nonce 输出。
