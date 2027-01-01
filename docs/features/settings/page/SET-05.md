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

表单 `POST /settings?__mirador=settings`（`multipart/form-data`）包含 7 个默认收起的
`details.settings-group`：服务、内容与预览、导出、资源限制、连接与并发、TLS 与诊断、插件与能力。
字段全集：`host`/`port`（监听范围为三选一单选组 `host_choice`：`127.0.0.1`/`0.0.0.0`/`custom`，
仅用于界面联动，不参与服务端解析；`host` 始终是实际提交值）/根列表配对行 `root_name_{id}`/`root_path_{id}`（根列表编辑器与
字段/错误契约见 SET-11）；`max_preview`（隐藏基值 + `max_preview_value`/`_unit`）、
`archive_max_depth`；导出 `export_max_bytes`（隐藏 + 值/单位）、
`export_max_pages`、`export_max_depth`；8 项资源限制（大小项同样拆值/单位）；连接与并发 7 项
（`max_connections`、`connection_read_timeout_secs`、`archive_extract_concurrency`、
`search_concurrency`、`package_concurrency`、`task_queue_limit`、`task_wait_timeout_secs`，
单行整数输入，不含 per-IP 字段/帮助）；TLS 证书/私钥
的 `.path-picker`（标题 `TLS 证书`/`TLS 私钥`，路径输入占位 `/path/to/cert.crt`/`/path/to/key.key`，
`上传文件` 按钮与 `移除 TLS 证书`/`移除 TLS 私钥` 动作）、`verbose`；每个非核心（格式化器）
插件开关、`plugins_form`、`csrf`、`settings_revision`、`restart_code`（渲染时在线运行码；
未运行时为空；仅服务端用于匹配登录目标，客户端差异/校验/确认清单忽略它）；
操作按钮：运行中为「保存」（`action=save`）与「保存并重启」（`action=restart`），**未运行时只有
「保存」**（不渲染 `保存并重启`，也不提供「保存并启动」）。运行单元页**不渲染**
`html_port`、`safe`、`trusted`、`security_level`、Trust 路径/编辑器、`formatter_path_*`、
`format_max_upload_bytes`、`port_tries`、`settings_port`、`profile_name`、
`plugins_revision`/`trust_revision`、已移除的 `no_search` 与 5 个搜索限制字段、插件提供者区块。`tls_clear` 仅在配置了 TLS 证书与私钥时
出现（状态见 SET-10）。

「监听范围」单选组为三张单选卡片：`仅本机（127.0.0.1）`、`对外开放（0.0.0.0，局域网可访问）`、
`自定义地址`；选预设时隐藏自定义输入并写入预设地址，选「自定义地址」时显示并聚焦 `host` 文本输入
（占位 `例如 192.168.1.20 或 localhost`，`aria-label="自定义监听地址"`），从预设切入自定义时清空
预设值。帮助说明追加「「自定义地址」只监听填写的主机名或 IP。」。`host_choice` 只做前端联动，
服务端/基线/确认清单/已删除字段判断均只认 `host`。

服务摘要为「监听地址、端口与根目录」，内容与预览摘要为「预览上限与压缩包嵌套深度」。
「连接与并发」位于「资源限制」之后、「TLS 与诊断」之前，摘要为「连接数、读超时与重任务并发；修改后需保存并重启生效」；
组内子标题为「连接保护」（最大连接数、连接读超时（秒））与「重任务并发」（压缩包解压并发、搜索并发、
打包与离线导出并发、重任务等待队列、最长排队等待（秒））。7 个字段标签不带括号范围；初始值取
`limits.rs` 的实测默认常量（256 / 15 / 4 / 4 / 1 / 16 / 15），帮助面板「默认」为对应实测值；
校验错误才写明 `1–4294967295` / `0–4294967295` 范围。
页面输出「实例信息」卡（运行单元、配置目录、共享配置的插件与格式化器路径及复制按钮，无
Trust 行）与单列的「运行状态」卡：第一行 `状态` 为绿点 `运行中` 或红点 `未运行`（每次页面渲染
实时检测在线实例），第二行 `根目录` 始终展示 `settings.toml` 中的根目录（单根路径 / 多根名称 chip
+ 路径，均带复制按钮）；**不再显示监听端口**，无 HTML 第二 origin 行。表单初值、根目录、基线
全部以 `settings.toml` 为唯一来源，文件缺失的字段用内置默认值（正常 `run` 启动已写完整配置；
停止态由 `settings-link` 打开可解析的配置）；运行记录/运行快照只用于在线状态与重启目标，
不再用于表单或根目录显示。**不再渲染**「已保存待重启」卡与任何端口/根目录保存值对比。
`host` 不是 `127.0.0.1`/`0.0.0.0` 时回显为「自定义地址」选中并显示输入值；端口为 1–65535 的保存值，
`host` 不是 `127.0.0.1`/`0.0.0.0` 时回显为「自定义地址」选中并显示输入值；端口为 1–65535 的保存值，
不再有 `port=0` 自动端口回显（设置页进程自身的临时端口不属于该字段）；
TLS 证书/私钥与基线以已保存配置为准（含清除待移除，见 SET-10）；TLS 与诊断分组**不再渲染**
「当前监听：…」状态行（运行态、停止态都不显示），TLS 配置字段/上传/移除/校验不变。
`#settings-unit-baseline` 输出硬编码 HTML 转义的 JSON 基线（含连接与并发 7 项，不含 `html_port`/`safe`、已移除的搜索键
与根列表）；根列表单独输出有序的 `#settings-roots-baseline`（`[{name,path}]`，见 SET-11），
用于确认清单判断是否真的改动。普通表单保存走 303 + 一次性 flash「设置已保存。」；JSON 保存不写
页面 flash，由前端原地 Toast。会话失效时返回 404 结束页。

服务端保存失败以 400 重渲染：保留表单值、错误转义、确认弹窗携带 `data-open-confirm`、
`data-confirm-action`、`data-confirm-field`；表单/路径中的 `<`、`&`、`"` 全部实体编码。

### 字体层级

设置页文字（`settings.css`、`settings-help.css` 与格式化器卡片共用的 `loading.css`）使用一套收敛的字号层级：

- **24px / 500**：页面标题「设置」；**22px / 500**：确认保存弹窗标题（仅弹窗出现）。
- **18px / 600**：「实例信息」「运行状态」卡片标题与 7 个折叠组标题（同一级，不再卡片 14、分组 16）。
- **14px**：卡片行标签（次要色、500）与值、表单字段标签/输入/单选/按钮、根目录编辑器、帮助标题/正文/事实值、确认弹窗字段值与操作按钮、共享配置小标题与分组内小标题（600）。
- **13px 等宽**：卡片内路径、运行单元名、插件 ID、插件工具名与格式化器卡片 ID（代码类文字）。
- **12px**：分组说明、卡片徽章/脚注、帮助触发「?」、帮助事实标签/范围/备注、字段错误、根列表列头、摘要「已修改」标记、插件状态/芯片/原因、确认弹窗字段标签与提示。
- 设置页不再使用 11px 正文与 16px 标题（原卡片标题 14、行标签/路径 11、帮助正文/事实值 13 已收敛）；图标字形尺寸不属于文字层级。
- 布局配合：卡片行标签列宽 120px（≤640px 视口 112px）、行高 38px，保证 14px 标签（如「插件与格式化器」）不折行；帮助触发「?」12px（≤720px 视口 14px，插件卡片内 12px）。
- 全局设置页（`settings-link --global`）共用 `settings.css` / `settings-help.css` / `loading.css`，同样使用该层级：页面标题「全局设置」24px，「配置文件位置」卡片与「格式化器与工具」分组标题 18px/600，路径 13px 等宽，行标签/表单 14px，说明/帮助标签/提示 12px（真实 Chrome 验证见证据 `settings-typography/global/`）。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 路由边界 | 主 origin GET/POST lock；设置 origin 无标记、PUT、HEAD | 404/405；HEAD 空 body 且长度正确 | 单元 + 集成 |
| 页面外壳与安全头 | 任意运行单元 | title、`js` 外壳、settings 岛、无顶栏；严格 CSP + `frame-ancestors 'none'`、XFO/Referrer/no-store/nosniff | 单元 + 集成 |
| 字体层级 | 设置页全页（含折叠组、帮助弹层、确认弹窗、插件卡片；真实 Chrome） | 计算字号集合恰为 24/22(仅弹窗)/18/14/13(等宽)/12；卡片与分组标题 18/600；卡片行标签 14、路径 13 等宽、单元名 14；帮助正文/事实值 14、帮助标签 12；插件芯片 12、插件 ID 13 | 集成（SET-05 真实浏览器） |
| 折叠组 | 初始 HTML | 7 组顺序固定（服务、内容与预览、导出、资源限制、连接与并发、TLS 与诊断、插件与能力）、全部收起；插件区 2 个嵌套组（核心能力 6 张只读卡片、格式化器）收起；摘要副标题「核心能力与可选格式化器」 | 单元 + 集成 |
| 连接与并发分组 | 初始 HTML / 已存非默认值 / 基线 JSON | 位于资源限制与 TLS 之间、默认收起；两个子标题；7 个字段标签不带括号范围；无 per-IP 字段/帮助；帮助「默认」为实测值（256 / 15 秒 / 4 / 4 / 1 / 16 / 15 秒）；字段值与基线相等且为纯非负整数（正数项默认 ≥1） | 单元 + 集成 |
| 字段全集/排除 | 渲染字段名集合 | 运行单元字段齐全；插件开关只有格式化器（`format-prettier`/`format-prettier-java` 等），无 `plugin:ext-*`；无 `no_search` 与 5 个搜索限制、无 `html_port`/`safe`/Trust/全局/端口回退/旧字段 | 单元 + 集成 |
| TLS 路径选择器 | 渲染 | 2 个 `.path-picker`（`TLS 证书`/`TLS 私钥`，无「服务器路径」后缀）；路径态渲染输入框 +「上传文件」+ 移除动作；基线 JSON 记录 `tls_*_path` 与已上传标记 | 单元 |
| 实例/运行状态卡 | 运行单元、配置目录、根目录；运行中/停止态 | 卡片与复制目标存在（无 Trust 行）；运行卡只有 `状态`（绿点 `运行中` / 红点 `未运行`）与 `根目录`（带复制按钮）；运行中显示实际服务中的 roots（live 记录），停止后显示 `settings.toml` 中的 roots；无监听端口行 | 单元 + 集成 |
| 文件唯一来源 | 外部改写 `settings.toml` 后刷新；运行中保存新根目录但不重启 | 表单取文件值（缺字段用内置默认）；运行中运行卡显示实际服务中的 roots（新保存根不立即出现在卡上），停止后卡回退到文件 roots；服务仍用旧根直到重启；不渲染保存值/运行值对比 | 单元 + 集成 |
| 动态运行态 | 页面打开时运行/停止，外部启动/停止单元后刷新 | 每次渲染重新读取配置并检测在线状态：`运行中` + `保存`/`保存并重启`；`未运行` + 仅 `保存`；停止态可反复保存；页面在状态变化后整页切换，不新增提示文案 | 单元 + 集成（RUN-07） |
| 监听范围控件 | 已存 host 为 `127.0.0.1` / `0.0.0.0` / 自定义地址；自定义为空或含 `<script>`+空白 | 三选一单选组：预设选中时自定义输入 `hidden`；自定义选中时显示并聚焦输入（值为已存 host）；帮助含「「自定义地址」只监听填写的主机名或 IP。」；自定义错误回填为 `custom` 选中 + 输入值实体编码 | 单元 + 集成（含真实浏览器切换） |
| 端口范围与帮助 | 端口字段初始值/保存值；端口帮助备注 | 端口为 1–65535 的保存值；帮助备注为「取值范围 1–65535（小于 1024 通常需要管理员权限）；0 不是有效端口。」；`0` 保存报「监听端口必须是 1–65535 的整数」 | 单元 + 集成（校验矩阵见 SET-07） |
| 分组摘要 | 服务 / 内容与预览 | 「监听地址、端口与根目录」/「预览上限与压缩包嵌套深度」，无 HTML 第二 origin/安全模式 | 集成（渲染文本） |
| 保存但不重启 | 保存新根目录但不重启 | 运行卡仍显示实际服务中的旧根（状态仍为 `运行中`）；页面不出现「已保存待重启」、`settings-saved-root`/`settings-saved-main-port` 或 HTML 端口行；表单回显保存值；运行服务仍用旧根目录；停止后运行卡回退到文件根 | 单元 + 集成 |
| flash | 普通 POST 保存 / JSON 保存 | 303 后一次性显示「设置已保存。」；JSON 不写 flash | 单元 + 集成 |
| 错误回填与转义 | `root_path_0` 含 `<script>`；自定义 host 含 `<script>`+空白 | 400；值/错误/dialog 全部转义；首错行 `aria-invalid`/`settings-error-{field}`；`data-confirm-field="root_path_0"`；其它编辑保留 | 单元 + 集成 |
| 操作按钮 | 表单底部（运行中 / 未运行） | 运行中两个 submit：`保存` + `保存并重启`；未运行只有 `保存`；无「保存并启动」 | 单元 + 集成 |
| TLS 状态行移除 | TLS 与诊断分组（运行中/停止态、已配置/未配置/待切换/待移除） | 不渲染 `当前监听：…`；TLS 证书/私钥路径、上传/移除、`tls_clear` 条件仍正确 | 单元 + 集成（SET-10） |

## 验证映射

- 夹具：[`tests/fixtures/settings/page/SET-05/README.md`](../../../../tests/fixtures/settings/page/SET-05/README.md)。
- 单元测试：`tests/unit_settings.rs::page::set_05_page_fields_shell`（严格 CSP 与 frame 防线、
  shell/7 组顺序/字段全集/排除项（插件区只有核心能力与格式化器两组、无 `plugin:ext-*` 开关、摘要副标题）、连接与并发 7 字段标签/默认值与基线、运行卡（状态/运行中 live roots 与停止后文件 roots/无端口）与基线、保存后表单回显与无待重启卡、文件唯一来源与动态状态（set05 动态测试）、flash、转义与错误回填、TLS clear 条件）。
- 集成测试：`tests/integration/settings/page.mjs` 的 `SET-05`（真实二进制路由/HEAD/CSP、
  7 组顺序与连接与并发分组摘要/子标题/标签无范围/初始值等于基线、保存新根目录后表单回显/无待重启卡、含 `&`/`<` 的根路径、监听范围单选组与自定义输入/帮助/错误回填）；
  `SET-05` 的浏览器段还测量全页计算字号集合与关键元素字号（24/22/18/14/13/12 层级）；
  `SET-07` 覆盖真实浏览器下的单选切换、自定义输入聚焦、空值报错、确认清单与保存后重载回显。
- 实现入口：[`src/http/settings_ui/editor.rs`](../../../../src/http/settings_ui/editor.rs)、
  [`page_form.rs`](../../../../src/http/settings_ui/page_form.rs)、
  [`../settings_runtime.rs`](../../../../src/http/settings_runtime.rs)、
  [`form.rs`](../../../../src/http/settings_ui/form.rs)、
  [`../settings_help.rs`](../../../../src/http/settings_help.rs)、
  [`web/src/styles/settings.css`](../../../../web/src/styles/settings.css)。

## 行为边界

- 表单错误重渲染把错误放在确认弹窗内（`confirm_error`），页面顶部 `.settings-error` 不再
  输出；由 `data-open-confirm` 在脚本加载后自动重开弹窗（详见 SET-08）。无 JS 降级已移除，
  不再承诺禁用脚本时的错误可见性。
- 已删除的 `html_port`/`safe` 与 `no_search`/`search_*` 搜索字段不再出现在表单、baseline、实例卡、
  运行状态卡或确认弹窗；旧表单若仍 POST 这些键会被服务端忽略（见 SET-07）。
- 「已保存待重启」卡已移除；运行状态卡为「状态 + 根目录」，不再显示监听端口：运行中根目录取实际服务中的 live roots，停止后取 `settings.toml` 中的文件 roots。保存但不重启后表单显示新保存值，运行卡继续显示旧的服务根，直到重启（页面用“表单 vs 运行卡”直接呈现差异，不新增对比文案）。上一批遗留的自动端口 `port=0` 回显与「当前命令行值（{host}）」下拉项已清理：运行单元端口必须 1–65535（见 RUN-01/RUN-06），自定义 host 由单选组「自定义地址」+ 输入框编辑、确认清单显示「自定义地址（{host}）」。
- 字段值回显只来自 `settings.toml`（缺字段用内置默认值），不再用运行快照补齐；`settings_revision` 对可读文件是原始字节的 SHA-256，缺失/不可读分别为 `missing`/`unreadable`（三态与空文件哈希可区分），首启由 `run` 写入初始配置。
- 设置页 CSP 固定为严格策略并追加 `frame-ancestors 'none'`；`X-Frame-Options: DENY`、
  `Referrer-Policy`、`no-store`、`nosniff` 始终发送，不再随安全级别变化。
- 页面外壳的 `data-islands` 只有 `settings`；无全站外观/导航岛，主题首帧脚本仍按 nonce 输出。
- 连接与并发 7 项的默认值是 `limits.rs` 中由 2C/2G 最低支持配置压测回填的实测常量（`DEFAULT_*`）；帮助面板「默认」同步展示这组值。标签不带范围，范围只在校验错误与帮助备注中说明。
