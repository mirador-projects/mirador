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
`port`（u16，0–65535）、根列表行（`root_name_{id}`/`root_path_{id}`：名称按共享
`RootName::parse`、路径非空且 canonicalize 后必须是可读目录；行排序、空行/至少 1 根、
重名与结构化首错见 SET-11）、大小字段、导出页数/
深度、8 项资源限制、嵌套深度、格式化器插件开关、TLS 路径/上传。已删除的 `html_port`/`safe` 与
`no_search`/`search_*` 搜索表单键被忽略，不参与解析也不写回。大小字段优先读取 `{field}_value` + `{field}_unit`（值必须全
数字，单位 `B/K/M/G`，`0` 仅对 `max_preview`/`export_max_bytes` 合法）；没有 `_value` 时兼容
旧 flat 字段（如 `max_preview=11K`），两者同时存在时 `_value` 优先。缺失的资源限制字段与
`archive_max_depth` 回退内置默认值（兼容旧表单），显式空/非法值仍拒绝。`max_preview`/
`export_max_bytes` 拼成规范字符串（如 `20M`、`0`），其余大小保留 `150M` 形态。

资源限制必须 >0（0 不表示不限制）：数量项为空/非正整数拒绝；`format_max_concurrency`
1–16；`archive_max_depth` 1–5；导出页数/深度为 u32 整数。监听预检：`lookup_host` 失败
返回 `监听地址无法解析：<host>`；主端口非 0 且不等于当前运行主端口时试绑定，占用返回
`无法监听 <host>:<port>，端口可能被占用`。没有第二 origin，因此不再有 `html_port` 预检或
端口冲突规则。

错误返回统一映射：Accept JSON 时返回 `{ok:false, error, field, dialog:"confirm"}`；普通表单
返回 400 页面并保留值、错误与 `data-open-confirm`（根行首错另带行输入 `aria-invalid` 与
`settings-error-{field}`，见 SET-11）。字段映射覆盖 host/port、根列表动态字段
（`root_name_{id}`/`root_path_{id}`/`root_rows`，结构化返回，不靠文案子串）、全局格式化器身份校验失败使用结构化 `errors:[{field,message}]` 数组与 `field`（首个失败字段，按 SET-06 规则定位/汇总）、大小字段
（`--max-preview`、`--export-max-bytes`）、`archive_max_entries`、并发、导出页/
深度、嵌套深度、TLS 路径、TLS 双值冲突（`TLS 证书不能既填路径又上传文件，请刷新页面后重试。`→
`tls_cert_path`、`TLS 私钥不能既填路径又上传文件，请刷新页面后重试。`→`tls_key_path`）等；
不再映射 `html_port`/`security_level`。格式化器双值错误没有字段映射（全局页只在确认弹窗内
显示文案）。

### 客户端校验

`SettingsController`/`SettingsSession` 在输入（字段已标错时）、`change`、`focusout` 与提交
时校验：host 非空/无空白；端口 0–65535；`port_tries`/`settings_port`（兼容代码，页面当前
不渲染）；大小值正整数/`0` 规则、单位 B/K/M/G、BigInt 溢出；正整数项与并发 1–16；导出页/
深度非负整数；`archive_max_depth` 1–5；TLS 路径必须 `/` 或 Windows 盘符开头；格式化器路径
绝对。不再校验 `html_port`、`trust_revision`、Trust 行或安全级别。`syncSizeInputs` 把值+单位
合并写回隐藏基值；`validateAll` 追加兼容的 `settings_port == port` 跨端口校验（不再有
`html_port == port` 或 HTML-设置端口冲突），展开首个错误所在的折叠组、滚动并聚焦；
`revealFieldGroup`/`applyServerFieldError` 用于服务端字段错误定位。`tls_clear` 勾选时
`syncTlsClearState` 禁用证书/私钥的路径与文件输入、芯片的「更换文件」「移除」及
`.path-picker`（`is-disabled`），并把被禁用的 TLS 选择器从摘要/确认计算中排除（只算
`移除 TLS 配置（改回 HTTP）` 一项）。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| host | 空/空白/不可解析域名 | 400 字段 host 与对应文案（空白 vs 解析失败） | 单元 + 集成 |
| port | 文本、越界、占用主端口 | 400 字段 port；主端口占用预检失败 | 单元 + 集成 |
| 已删除字段 | 表单含 `html_port`/`safe`/`trusted`/`security_level`/`no_search`/`search_*` | 服务端忽略且不写回；客户端不渲染也不校验 | 单元 + 集成 |
| 根列表路径 | 空、不存在、是文件（权限不足见 SET-11） | 400 字段 `root_path_0` 与设置页文案，不写配置 | 单元 + 集成（名称/重名/空行/零根见 SET-11） |
| 大小 `_value/_unit` | 20+m、0+G、非法文本、空、非法单位 | 规范化值；非法 400 字段 `*_value` | 单元 + 集成 |
| 旧 flat 字段 | 无 `_value`，`max_preview=11K` | 正常解析；与 `_value` 并存时 `_value` 优先 | 单元 + 集成 |
| 导出/嵌套深度 | 页数/深度非整数；depth 0/6/abc/缺省 | 400 或回退默认 2 | 单元 + 集成 |
| 资源限制 | 缺省、全覆盖、零、并发 17、数量空 | 缺省=默认；合法值入 TOML；非法 400 | 单元 + 集成 |
| 格式化器插件开关 | `plugins_form` 有/无、勾选/取消、core | 未勾=禁用；勾选=移除覆盖；无表单保留快照；core 跳过；只收集真实插件记录，不产生 `ext-*` 覆盖 | 单元 |
| TLS 绝对性 | `certs/...`、Windows 盘符 | 客户端接受盘符；Unix 服务端拒绝并回填字段 | 单元 + 集成 |
| TLS 成对/材料 | 仅证书/仅私钥/不存在/坏文件 | 400 对应字段与「启用 TLS…」「TLS 配置无效」 | 单元 |
| TLS 双值 | 新路径+文件；当前值+文件 | 前者 400 精确文案映射到 `tls_cert_path`/`tls_key_path` 且不写文件；后者上传替换 | 单元 + 集成 |
| 字段标题/帮助 | TLS 证书/私钥 | 标题 `TLS 证书`/`TLS 私钥`（无「服务器路径」）；帮助说明二选一与替换/移除；`定位到「TLS 证书」` | 单元 + 集成 |
| 输入/失焦/提交 | 首次非法、修正、折叠组内错误 | 失焦显示、输入清错；提交展开组并聚焦首个错误 | 集成 |
| 大小同步 | 改值/改单位 | 隐藏基值即时更新；错误跟随值输入 | 集成 |

## 验证映射

- 夹具：[`tests/fixtures/settings/page/SET-07/README.md`](../../../../tests/fixtures/settings/page/SET-07/README.md)。
- 单元测试：`tests/unit_settings.rs::page::set_07_form_validation`（服务端字段解析/错误映射/
  资源限制/缺省/格式化器插件开关（只收集真实记录、无 `ext-*`）/预检/TLS 路径与成对校验、
  TLS 选择器文案与双值字段映射/当前外部路径回显替换）。
- 集成测试：`tests/integration/settings/page.mjs` 的 `SET-07`（真实二进制 HTTP 解析矩阵、
  浏览器输入/失焦/提交/折叠组聚焦/TLS 盘符差异、已删除字段不渲染）。
- 实现入口：[`src/server/settings_ui/form.rs`](../../../../src/server/settings_ui/form.rs)、
  [`form_helpers.rs`](../../../../src/server/settings_ui/form_helpers.rs)、
  [`page_form.rs`](../../../../src/server/settings_ui/page_form.rs)（`settings_error_field`）、
  [`src/limits.rs`](../../../../src/limits.rs)、
  [`web/src/islands/settings-session.ts`](../../../../web/src/islands/settings-session.ts)、
  [`web/src/islands/settings-controller.ts`](../../../../web/src/islands/settings-controller.ts)。

## 已知边界

- **字段映射缺口（实测）**：六个大小类资源限制的服务端错误报文使用产品文案
  （「压缩包最大体积上限」「压缩包解压后总量上限」「压缩包单条目大小上限」「压缩包解压缓存
  上限」「文件夹打包临时 zip 上限」「格式化输出上限」），而 `settings_error_field` 的匹配键
  是 CLI 标志名（`--archive-max-bytes` 等），因此这些 400 的 JSON `field` 为 `null`，弹窗
  只显示错误文案、没有行级定位。数量项/并发/嵌套深度有正确字段映射。客户端通常会先
  拦截 0/非法大小，正常浏览器流程不常走到该分支。
- **已删除字段忽略**：旧表单或脚本仍提交 `html_port`/`safe`/`trusted`/`security_level` 或
  `no_search`/`search_*` 搜索字段时，服务端不会报错，也不会写入 `settings.toml`；
  `settings_error_field` 不再映射相关错误。
- **TLS 绝对性差异**：客户端 `isAbsPath` 接受 `C:\...`/`C:/...`；Unix 服务端用
  `Path::is_absolute`，只接受 `/...`。提交 Windows 盘符会在服务端 400
  「TLS 证书路径必须是服务器上的绝对路径」并在弹窗内定位；服务端也拒绝相对路径。
- **双值冲突字段映射**：TLS 双值错误映射到 `tls_cert_path`/`tls_key_path`，可在弹窗内
  `定位到「TLS 证书」`/`定位到「TLS 私钥」`；格式化器双值错误无字段映射，只显示文案。
- **0 字节文件**：客户端选中 0 字节文件时提示 `这个文件是空的，请重新选择。` 并留在路径态/
  不进入已选；服务端仍忽略空上传。
- **host 校验依赖系统解析**：服务端只拒绝空/空白，再交给 `lookup_host` + 绑定；实测
  macOS 上带 `<` 的非法主机名（如 `bad<script>host`）被系统解析通过并可保存。主机名不是
  通过白名单枚举校验，重启时仍会按系统解析结果绑定。
- **兼容字段**：客户端仍校验 `port_tries`/`settings_port`，但当前运行单元/全局页面都不渲染
  这两个字段；实际跨端口校验只覆盖 `settings_port == port`，`html_port` 已从字段、校验与
  冲突规则中删除。
- 输入事件只在字段已 `aria-invalid=true` 时即时复验；首次错误在失焦或提交时显示。
- `archive_max_depth` 缺省按 2 处理；旧表单缺少资源限制字段时回退默认值而不是报错。
- 大小字段的隐藏 `name="<field>"` 基值由前端同步；服务端以 `_value` 为准，旧 flat 值仅在
  没有 `_value` 时生效。
