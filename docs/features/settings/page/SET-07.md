---
id: SET-07
fixture: tests/fixtures/settings/page/SET-07
unit: tests/unit_settings.rs::page::set_07_form_validation
integration: tests/integration/settings/page.mjs
---

# SET-07 设置表单解析与两端字段校验

## 行为

### 服务端解析

`settings_from_form` 依次解析并校验：`host`（非空、无空白；预检再经系统 `lookup_host`）、
`port`（u16，1–65535；`0`、越界与非数字统一报「监听端口必须是 1–65535 的整数」）、根列表行（`root_name_{id}`/`root_path_{id}`：名称按共享
`RootName::parse`、路径非空且 canonicalize 后必须是可读目录；行排序、空行/至少 1 根、
重名与结构化首错见 SET-11）、大小字段、导出页数/
深度、8 项资源限制、连接与并发 7 项、嵌套深度、格式化器插件开关、TLS 路径/上传。已删除的 `html_port`/`safe` 与
`no_search`/`search_*` 搜索表单键被忽略，不参与解析也不写回。大小字段优先读取 `{field}_value` + `{field}_unit`（值必须全
数字，单位 `B/K/M/G`，`0` 仅对 `max_preview`/`export_max_bytes` 合法）；没有 `_value` 时兼容
旧 flat 字段（如 `max_preview=11K`），两者同时存在时 `_value` 优先。缺失的资源限制字段与
`archive_max_depth` 回退内置默认值（兼容旧表单），显式空/非法值仍拒绝。`max_preview`/
`export_max_bytes` 拼成规范字符串（如 `20M`、`0`），其余大小保留 `150M` 形态。
表单解析只以提交字段为准；隐藏字段 `restart_code` 不参与 `settings_from_form` 与
`settings.toml` 写回，仅由保存处理在 `action=restart` 时与当前在线运行码比对（见 SET-08/RUN-09）。

资源限制必须 >0（0 不表示不限制）：数量项为空/非正整数拒绝；`format_max_concurrency`
1–16；`archive_max_depth` 1–5；导出页数/深度为 u32 整数。连接与并发 7 项只接受纯数字文本：
`max_connections`、`connection_read_timeout_secs`、`archive_extract_concurrency`、`search_concurrency`、
`package_concurrency` 允许 1–4294967295；`task_queue_limit`、`task_wait_timeout_secs` 允许 0–4294967295
（0 表示不排队/不等待）；上限只是 `u32` 存储最大值，没有 2048、16、60 秒等业务小上限。
空值报「<标签>不能为空」；0（正数项）、负数、非整数（含 `+1`）、超过 4294967295 统一报
「<标签>必须是 a–b 的整数」，连接读超时与最长排队等待末尾带「（秒）」。监听预检：`lookup_host` 失败
返回 `监听地址无法解析：<host>`；端口为 0 直接以端口范围文案拒绝；提交时实时检测在线实例，
端口等于当前在线主端口时跳过绑定，未运行或端口不同时试绑定，占用返回
`无法监听 <host>:<port>，端口可能被占用`。没有第二 origin，因此不再有 `html_port` 预检或
端口冲突规则。

错误返回统一映射：Accept JSON 时返回 `{ok:false, error, field, dialog:"confirm"}`；普通表单
返回 400 页面并保留值、错误与 `data-open-confirm`（根行首错另带行输入 `aria-invalid` 与
`settings-error-{field}`，见 SET-11）。**字段由解析/校验现场结构化携带**：`form.rs` 的
`SettingsFormError { message, field }` 为每个可定位错误设置字段，`page_form::respond_field`
直接输出 `field`（不靠文案匹配）——host、port（含监听预检）、根列表动态字段
（`root_name_{id}`/`root_path_{id}`/`root_rows`）、9 个大小字段（`*_value`）、
`archive_max_entries`、`format_max_concurrency`、`export_max_pages`、`export_max_depth`、
连接与并发 7 个字段（`max_connections`、`connection_read_timeout_secs`、`archive_extract_concurrency`、
`search_concurrency`、`package_concurrency`、`task_queue_limit`、`task_wait_timeout_secs`）、
`archive_max_depth`、TLS 路径/成对/材料/双值/写入错误（`tls_cert_path`/`tls_key_path`）。
资源限制 6 个大小零值错误由 `stored.limits()` 报出后经 `limits_error_field` 按同一校验顺序
回填字段。全局格式化器身份校验失败使用结构化 `errors:[{field,message}]` 数组与 `field`
（首个失败字段，按 SET-06 规则定位/汇总）。`page_form::settings_error_field` 仅作无结构化
上下文的兜底（当前主要是全局页 formatter 路径/双值/上传上限消息）：以精确前缀/后缀模式把
路径/双值映射到 `formatter_path_<command>`（仅接受 `[A-Za-z0-9_-]` 命令名再回显）、上传
超限与上传上限消息映射到 `format_max_upload_bytes_value`；不再映射 `html_port`/`security_level`。

### 客户端校验

`SettingsController`/`SettingsSession` 在输入（字段已标错时）、`change`、`focusout` 与提交
时校验：host 非空/无空白；端口 1–65535；`port_tries`/`settings_port`（兼容代码，页面当前
不渲染）；大小值正整数/`0` 规则、单位 B/K/M/G、BigInt 溢出；正整数项与并发 1–16；导出页/
深度非负整数；连接与并发 7 项（`RANGE_INTEGER_FIELDS`：5 个正数项 1–4294967295，队列/等待
0–4294967295；空值「<标签>不能为空」，其余「<标签>必须是 a–b 的整数」，秒项带「（秒）」，
与服务端同一句文案）；`archive_max_depth` 1–5；TLS 与格式化器路径绝对性采用与服务器同一平台规则（来自 metadata manifest `platform`）：Unix 仅 `/…`，Windows 仅盘符/UNC 绝对路径；相对路径或跨平台拼写由客户端预校验报错，服务端仍为权威。不再校验 `html_port`、`trust_revision`、Trust 行或安全级别。`syncSizeInputs` 把值+单位
合并写回隐藏基值；`validateAll` 追加兼容的 `settings_port == port` 跨端口校验（不再有
`html_port == port` 或 HTML-设置端口冲突），展开首个错误所在的折叠组、滚动并聚焦；
`revealFieldGroup`/`applyServerFieldError` 用于服务端字段错误定位。监听范围由
`settings-host.ts::bindHostControl` 绑定三选一单选组 `host_choice`（`127.0.0.1`/`0.0.0.0`/`custom`）：
选预设时写入 `host` 预设值并隐藏自定义输入；选「自定义地址」时（若当前是预设/空）清空 `host`、
显示并聚焦输入框；`host_choice` 不参与字段校验、差异/确认清单或保存载荷（`IGNORED_FIELD_NAMES`）。
`settings-fields.ts::fieldDisplay` 对 `host` 输出 `仅本机（127.0.0.1）`、`对外开放（0.0.0.0，局域网可访问）`、
`自定义地址` 或 `自定义地址（{host}）`，确认弹窗修改清单沿用该显示。`restart_code` 与
`host_choice` 一样列入客户端忽略字段，不参与校验、差异或确认清单；运行中/未运行的按钮与
在线状态由服务端每次渲染检测。`tls_clear` 勾选时
`syncTlsClearState` 禁用证书/私钥的路径与文件输入、芯片的「更换文件」「移除」及
`.path-picker`（`is-disabled`），并把被禁用的 TLS 选择器从摘要/确认计算中排除（只算
`移除 TLS 配置（改回 HTTP）` 一项）。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| host | 空/空白/不可解析域名 | 400 字段 host 与对应文案（空白 vs 解析失败） | 单元 + 集成 |
| 监听范围控件 | 初始仅本机；切自定义；空自定义提交；输入自定义；确认；保存后重载；切对外开放/自定义/仅本机 | 初始自定义输入隐藏；自定义显示空输入并聚焦；空值报「监听地址不能为空」并聚焦、不弹确认、不写配置；确认清单显示「监听范围：自定义地址（192.168.1.20）」；保存后重载回显 `custom` + 输入值；切预设隐藏输入并写入预设，切回自定义清空预设并聚焦；切回仅本机保存写回 `host = "127.0.0.1"` | 集成（真实浏览器） |
| 文件来源/动态状态 | 外部改写 `settings.toml`；运行中/停止态保存；手动启停后刷新 | 表单取文件值（缺字段用内置默认）；运行中运行卡显示实际服务中的 live roots，停止后回退文件 roots；运行中仅 `保存`/`保存并重启`，未运行仅 `保存`；两种状态都能保存；`restart_code` 随在线 code 出现/为空且被客户端忽略 | 单元 + 集成（SET-05/RUN-07） |
| 监听预检端口来源 | 运行中保存同一端口；停止态保存；改端口占用 | 运行中同端口跳过绑定；停止态/新端口试绑定；占用返回 `无法监听 <host>:<port>，端口可能被占用` | 单元 + 集成（SET-07） |
| port | 文本、`0`、越界、占用主端口 | 400 字段 port，`0`/越界/文本同一文案；主端口占用预检失败 | 单元 + 集成 |
| 已删除字段 | 表单含 `html_port`/`safe`/`trusted`/`security_level`/`no_search`/`search_*` | 服务端忽略且不写回；客户端不渲染也不校验 | 单元 + 集成（真实 POST 携带这些键） |
| 根列表路径 | 空、不存在、是文件（权限不足见 SET-11） | 400 字段 `root_path_0` 与设置页文案，不写配置 | 单元 + 集成（名称/重名/空行/零根见 SET-11） |
| 大小 `_value/_unit` | 20+m、0+G、非法文本、空、非法单位 | 规范化值；非法 400 字段 `*_value` | 单元 + 集成 |
| 旧 flat 字段 | 无 `_value`，`max_preview=11K` | 正常解析；与 `_value` 并存时 `_value` 优先 | 单元 + 集成 |
| 导出/嵌套深度 | 页数/深度非整数；depth 0/6/abc/缺省 | 400 或回退默认 2 | 单元 + 集成 |
| 资源限制 | 缺省、全覆盖、零、并发 0/17、数量空/零 | 缺省=默认；合法值入 TOML；非法 400 且 `field` 指向对应 `*_value`/`archive_max_entries`/`format_max_concurrency`（零值也带字段） | 单元 + 集成 |
| 连接与并发限制 | 缺省、合法边界（1 / 4294967295；队列/等待 0 / 4294967295）、空值、正数项 0、负数、非整数（`abc`/`+1`）、超过 u32 | 缺省=默认；合法值入 TOML（队列/等待 0 保留）；非法 400 且 `field` 指向对应字段，文案与《文案清单》一致（两个秒项带「（秒）」）；部分表单缺字段回退默认 | 单元 + 集成 |
| 连接与并发客户端校验 | 失焦/提交：`max_connections` 0、4294967296、空；`connection_read_timeout_secs` `abc`；`task_queue_limit` 0；`task_wait_timeout_secs` -1 | 失焦即显示与服务端相同的字段错误；合法值（含 0 队列）清除错误；提交前阻止非法值 | 集成（真实浏览器） |
| 服务端错误字段定位 | 任一可定位错误（host/port/根行/TLS/大小/计数/深度/连接与并发） | 400 JSON `field` 为对应输入 name（`host`/`port`/`root_*`/`tls_*`/`*_value`/`archive_max_entries`/`format_max_concurrency`/连接与并发 7 字段/`export_max_*`/`archive_max_depth`），`error` 文案不变；普通表单 `data-confirm-field` 同步 | 单元 + 集成 |
| 格式化器插件开关 | `plugins_form` 有/无、勾选/取消、core | 未勾=禁用；勾选=移除覆盖；无表单保留快照；core 跳过；只收集真实插件记录，不产生 `ext-*` 覆盖 | 单元 |
| 路径绝对性 | 相对路径、当前平台绝对路径、跨平台拼写（Unix 的 Windows 盘符、Windows 的 POSIX 路径） | 客户端按 manifest `platform` 与服务端同一规则预校验；服务端拒绝非本平台绝对路径并回填对应 `tls_*_path`/`formatter_path_*` 字段 | 单元 + 集成 |
| TLS 成对/材料 | 仅证书/仅私钥/不存在/坏文件 | 400 对应字段与「启用 TLS…」「TLS 配置无效」 | 单元 |
| TLS 双值 | 新路径+文件；当前值+文件 | 前者 400 精确文案映射到 `tls_cert_path`/`tls_key_path` 且不写文件；后者上传替换 | 单元 + 集成 |
| 字段标题/帮助 | TLS 证书/私钥 | 标题 `TLS 证书`/`TLS 私钥`（无「服务器路径」）；帮助说明二选一与替换/移除；`定位到「TLS 证书」` | 单元 + 集成 |
| 输入/失焦/提交 | 首次非法、修正、折叠组内错误 | 失焦显示、输入清错；提交展开组并聚焦首个错误 | 集成 |
| 大小同步 | 改值/改单位 | 隐藏基值即时更新；错误跟随值输入 | 集成 |

## 验证映射

- 夹具：[`tests/fixtures/settings/page/SET-07/README.md`](../../../../tests/fixtures/settings/page/SET-07/README.md)。
- 单元测试：`tests/unit_settings.rs::page::set_07_form_validation`（服务端字段解析/错误映射/
  资源限制与连接/并发限制（7 字段默认/覆盖/边界/空值/0/负数/non-digit/超 u32）、缺省/格式化器插件开关（只收集真实记录、无 `ext-*`）/预检/TLS 路径与成对校验、
  TLS 选择器文案与双值字段映射/当前外部路径回显替换；提交含已删除字段的表单返回 200 且
  `settings.toml` 不写回这些键）。
- 集成测试：`tests/integration/settings/page.mjs` 的 `SET-07`（真实二进制 HTTP 解析矩阵（含连接/并发 7 字段非法值与覆盖落盘、缺字段回退默认）、
  浏览器输入/失焦/提交/折叠组聚焦（含连接与并发客户端校验文案）、TLS 盘符差异、监听范围单选组与自定义输入/空值报错/确认清单/
  保存后重载/预设切换、已删除字段不渲染、真实 POST 携带已删除字段被忽略且不写回、根路径指向
  真实夹具文件 `sub/alt.md` 被拒）。
- 实现入口：[`src/http/settings_ui/form.rs`](../../../../src/http/settings_ui/form.rs)、
  [`form_helpers.rs`](../../../../src/http/settings_ui/form_helpers.rs)、
  [`page_form.rs`](../../../../src/http/settings_ui/page_form.rs)（`settings_error_field`
  兜底映射、`SaveFailure::respond_field`）、
  [`src/core/limits.rs`](../../../../src/core/limits.rs)、
  [`web/src/islands/settings-session.ts`](../../../../web/src/islands/settings-session.ts)、
  [`web/src/islands/settings-controller.ts`](../../../../web/src/islands/settings-controller.ts)。

- 设置页前端模块（A6a 拆分）：[`web/src/islands/settings.ts`](../../../../web/src/islands/settings.ts)（挂载/help/选择控制器）、[`settings-controller.ts`](../../../../web/src/islands/settings-controller.ts)（组合入口：按 `#global-settings-form` 选择运行单元/全局配置并装配状态、对话框、保存与会话）、[`settings-config.ts`](../../../../web/src/islands/settings-config.ts)（`RUN_SETTINGS_CONFIG`/`GLOBAL_SETTINGS_CONFIG`、确认说明与 `settingsLinkCommand`）、[`settings-types.ts`](../../../../web/src/islands/settings-types.ts)/[`settings-state.ts`](../../../../web/src/islands/settings-state.ts)/[`settings-dialog.ts`](../../../../web/src/islands/settings-dialog.ts)/[`settings-pickers.ts`](../../../../web/src/islands/settings-pickers.ts)/[`settings-save.ts`](../../../../web/src/islands/settings-save.ts)/[`settings-events.ts`](../../../../web/src/islands/settings-events.ts)（类型、表单状态、确认/错误对话框、路径与根编辑器、保存编排、事件绑定）、[`settings-session.ts`](../../../../web/src/islands/settings-session.ts)（`showSessionEnded` 与会话生命周期）、[`settings-dom.ts`](../../../../web/src/islands/settings-dom.ts)（一次解析注入）、[`settings-fields.ts`](../../../../web/src/islands/settings-fields.ts)、[`settings-size.ts`](../../../../web/src/islands/settings-size.ts)、[`settings-validation.ts`](../../../../web/src/islands/settings-validation.ts)、[`settings-confirm.ts`](../../../../web/src/islands/settings-confirm.ts)、[`settings-session-lock.ts`](../../../../web/src/islands/settings-session-lock.ts)、[`settings-transport.ts`](../../../../web/src/islands/settings-transport.ts)、[`settings-errors.ts`](../../../../web/src/islands/settings-errors.ts)、[`settings-roots.ts`](../../../../web/src/islands/settings-roots.ts)、[`settings-help.ts`](../../../../web/src/islands/settings-help.ts)。

## 行为边界

- **已删除字段忽略**：旧表单或脚本仍提交 `html_port`/`safe`/`trusted`/`security_level` 或
  `no_search`/`search_*` 搜索字段时，服务端不会报错，也不会写入 `settings.toml`；
  `settings_error_field` 不再映射相关错误。SET-07 单元与集成均以真实 POST 携带这些键验证
  200 与不写回。
- **平台路径规则统一**：服务端 `core::path_policy::is_server_absolute_path` 是唯一绝对路径规则（Unix 仅 `/…`；Windows 仅盘符/UNC 绝对路径，`Path::is_absolute`）；设置元数据 manifest 输出 `platform`（`unix`/`windows`），客户端按同一规则预校验，不再无条件接受 Windows 盘符。服务端仍为权威：提交非本平台绝对路径返回 400、对应 `field`（`tls_cert_path`/`tls_key_path`/`formatter_path_<command>`）并在弹窗内定位；不把跨平台路径规范化成另一平台路径。`plugins.toml` 加载层使用同一规则丢弃并诊断无效路径。
- **双值冲突字段映射**：TLS 双值错误映射到 `tls_cert_path`/`tls_key_path`，可在弹窗内
  `定位到「TLS 证书」`/`定位到「TLS 私钥」`；全局页格式化器双值错误映射到
  `formatter_path_<command>`，同样可定位。
- **客户端/服务端校验双份（行为边界）**：客户端预校验负责输入体验与提交前定位，服务端
  `settings_from_form`/监听预检是权威校验；除共享 roots 规则外，两端不使用同一规则引擎，
  由本规范、SET-07 单元（服务端矩阵）与集成（客户端矩阵）的 parity 断言保持同步；新增/调整
  字段时需同时更新两端。
- **全局 formatter 错误字段结构化**：全局页 formatter 路径/双值/上传超限与身份校验均返回结构化 `field`/`errors`（`formatter_path_<command>` 或 `format_max_upload_bytes_value`），确认弹窗可定位；请求级错误（缺 revision/revision 冲突/不可读配置/会话）`field` 为 `null`。
- **请求级错误不带字段（行为边界）**：早期 multipart 解析错误（不支持的格式化工具上传、TLS 文件不能超过 1 MB、表单格式/无法读取上传文件）、TLS 1 MB 上传 413（见 SET-10）、CSRF/Origin/会话过期/revision 缺失/不可读或冲突/保存/锁/重启失败等请求级错误不定位到单个表单控件，JSON `field` 保持 `null`；可定位的字段/解析/校验错误均返回具体 `field`。
- **0 字节文件**：客户端选中 0 字节文件时提示 `这个文件是空的，请重新选择。` 并留在路径态/
  不进入已选；服务端仍忽略空上传。
- **host 校验依赖系统解析**：服务端只拒绝空/空白，再交给 `lookup_host` + 绑定；实测
  macOS 上带 `<` 的非法主机名（如 `bad<script>host`）被系统解析通过并可保存。主机名不是
  通过白名单枚举校验，重启时仍会按系统解析结果绑定。
- **自定义地址不做网卡归属校验**：自定义 host 可为任意可解析的主机名或 IP；只有新端口与当前
  运行主端口不同时预检才按新 `host:port` 试绑定，同端口改 host 只做系统解析；实际绑定在
  「保存并重启」/下次启动时由主进程完成，绑定失败按启动错误处理。
- **兼容字段**：客户端仍校验 `port_tries`/`settings_port`，但当前运行单元/全局页面都不渲染
  这两个字段；实际跨端口校验只覆盖 `settings_port == port`，`html_port` 已从字段、校验与
  冲突规则中删除。
- 输入事件只在字段已 `aria-invalid=true` 时即时复验；首次错误在失焦或提交时显示。
- `archive_max_depth` 缺省按 2 处理；旧表单缺少资源限制字段时回退默认值而不是报错。
- 连接与并发 7 项与旧字段一致：旧表单缺少这些键时回退默认值，不报错；显式空值/0/非整数仍拒绝。
  两端文案由 SET-07 单测（服务端矩阵）与集成（客户端矩阵）保持同步；新增/调整字段时需同时更新两端。
- 大小字段的隐藏 `name="<field>"` 基值由前端同步；服务端以 `_value` 为准，旧 flat 值仅在
  没有 `_value` 时生效。
