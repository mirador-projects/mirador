---
id: SET-06
fixture: tests/fixtures/settings/page/SET-06
unit: tests/unit_settings.rs::page::set_06_global_page
integration: tests/integration/settings/page.mjs
---

# SET-06 全局设置页字段、格式化器与工具上传

## 行为

`mirador settings-link --global` 启动独立全局设置进程（HTTP，默认 `127.0.0.1:0` 临时端口；`--host` 可改为 LAN 地址），
与运行单元无关；页面同样使用设置外壳（`<title>全局设置 · mirador</title>`、`<h1>全局设置</h1>`、
`data-islands="settings"`、无全站顶栏、严格 CSP + `frame-ancestors 'none'`/XFO/Referrer/no-store/nosniff）。

页面包含：

- 「配置文件位置」卡：`settings-plugins-path`、`settings-tools-path` 两行与
  `data-copy-config` 复制按钮（带 `aria-label`/`title`）；不再有 Trust 路径行。
- 「格式化器与工具」组（默认展开）：标题为 `{label}`（去「路径」后缀），固定 9 个系统
  formatter 一格一值 `.path-picker`（`biome`、`rustfmt`、`gofmt`、`ruff`、`clang-format`、
  `shfmt`、`fish_indent`、`stylua`、`tombi`），各自配对 `formatter_path_<command>` 路径输入与
  `formatter_file_<command>` 文件上传：路径态为输入框（占位 `不填则自动查找`）+「上传文件」
  （`title` `选择本机可执行文件上传（会替换路径）`）；选中文件后收起输入框并显示
  `已选：{文件名}` +「更换文件」+「移除」（`title` `移除后可改填服务器路径`，`aria-label`
  `移除 {工具名} 上传文件`）；值位于 `<配置目录>/tools/` 且以 `<command>-` 开头时渲染
  `已上传` 芯片（隐藏输入保留托管路径并带 `data-uploaded="1"`）。外层是
  `<div class="settings-field">`，输入保留 `aria-label="{label}"`；以及
  `format_max_upload_bytes` 数值+单位字段（默认 256 MB）和帮助。分组说明为
  `没填路径也没上传时，自动查找 PATH 或使用内置格式化器`。
- 没有「Trust 与安全级别」组/列表/空态/添加按钮/行模板/帮助，也没有 `trust_revision` 隐藏
  字段；替换旧 Trust 失败语义的是普通 formatter 路径校验（见 SET-07）。
- 底部只有一个「保存」按钮；确认弹窗 `#settings-confirm-dialog` 带
  `#settings-confirm-restart`「保存不影响正在运行的实例，重启后生效。」与
  「确认后保存到全局配置。」；表单隐藏 `csrf`、`plugins_revision`。

全局页不渲染运行单元字段（`settings_revision`、`max_preview*`、`host`/`port`/`root`、
`html_port`/`safe`、插件开关、TLS 路径/`tls_clear`、`settings-unit-baseline`），也没有插件
卡片/插件提供者区块；帮助集合只有 `format_max_upload_bytes`（1 个触发器/面板）。

保存行为（`POST /settings?__mirador=settings`，Accept `application/json`、`application/x-ndjson` 或普通表单）：

- 校验 `plugins_revision` 非空（缺失 400）、CSRF（403）、Origin 同源（403）、会话
  （404 / 结束页）；`format_max_upload_bytes` 必须 >0；`formatter_path_*` 仅允许受支持工具、
  绝对路径、无 NUL/换行且 ≤4096 字符；整体替换 formatter 路径（空值省略）。校验顺序为
  路径校验 → 上传上限 413 → 双值 400 → 格式化器身份校验 400 → 插件 revision 409 → 写工具/提交。
- 工具上传 `formatter_file_<command>`：仅受支持命令；非空且带文件名的字节写入
  `config_dir/tools/<command>-<sha256 前 6 字节>`（内容寻址、0755），并在同次保存内替换
  对应 formatter 路径；上传大小受 `format_max_upload_bytes` 限制（413
  「可执行文件超过上传上限（N 字节）」）；设置保存的 multipart 请求体不继承 axum 默认 2 MiB 上限，因此默认 256MB 范围内的大文件（>2 MiB）也可上传；空文件忽略；未知工具命令 400。
- 双值规则：同一格同时提交非空路径与新文件时，若路径等于 `plugins.toml` 中当前已保存值
  （旧页面/无 JS 的回显）则视为回显并由上传替换；若是不同新路径则 400
  `格式化器 {command} 不能既填路径又上传文件，请刷新页面后重试。`，不写工具与配置
  （该错误映射到 `formatter_path_<command>`，可在确认弹窗内定位）。
- 错误字段：`formatter_path_*` 的未知工具/相对路径/换行/双值 400 映射到
  `formatter_path_<command>`（命令名仅接受 `[A-Za-z0-9_-]` 再回显）；上传上限解析/零值/
  超限 400/413 映射到 `format_max_upload_bytes_value`；身份校验失败的 `field` 为
  `errors` 数组首个 `formatter_path_<command>`（结构化）；`settings_error_field` 对上述
  formatter 消息采用精确前缀/后缀模式兜底（全局侧仍以消息串传递）。
- **格式化器身份校验（保存时）**：所有非空格式化器格都参与，不只是改动的或第一个出错的：
  上传文件全部校验（字节先写到配置目录下的临时可执行文件 `.mirador-probe-<command>-*`，权限 0755，
  校验后立即删除，不创建 `tools/`、不写最终工具文件）；手填路径中**已存在且是文件**的也校验；
  空值与不存在的路径保持旧规则（不探测、允许保存，运行时提示找不到可执行文件）。
  探测按 `--version` → `--help` → `-h` 顺序运行（每格总预算 5 秒，最多同时 4 个；探测进程启动对瞬态忙错误（Linux `ETXTBSY`/`ExecutableFileBusy`、`Interrupted`、`WouldBlock`）最多重试 9 次、每次间隔 10 ms，与格式化执行路径一致，避免并发 fork/文件写入窗口把有效上传误报为无效；缺失/不可执行等其它启动失败立即判为未通过；环境仅保留
  `PATH`/`HOME`/Windows `SystemRoot` 与固定 `NO_COLOR`/`TERM`/`CLICOLOR`，tombi 另加 `TOMBI_OFFLINE=true`），
  输出（stdout 与 stderr 各最多 64 KiB，合计最多 128 KiB）忽略大小写包含对应工具名才通过：
  `biome`/`rustfmt`/`gofmt`/`ruff`/`clang-format`/`shfmt`/`fish_indent`/`stylua`/`tombi`。
  失败信息逐格返回：上传 `上传的文件不是 {工具} 格式化器，请选择对应的可执行文件。`；
  路径 `这个路径不是 {工具} 格式化器，请查看后重填。`（`{工具}` 用行标签短名：Biome、rustfmt、
  gofmt、Ruff、clang-format、shfmt、fish_indent、StyLua、Tombi）。服务端收集**全部**失败项，
  不因第一个失败而中止；任一失败都不写工具文件或配置，并清理全部临时探测文件。
  非流式 JSON/旧 API 返回 400 `{ok:false, error:"有 N 个格式化器未通过校验。", field:"<首个失败字段>",
  dialog:"confirm", errors:[{field, message}…]}`；`field` 仍是首个失败字段，`errors` 按工具顺序列全。
  普通表单失败重渲染页面时把汇总与全部原因拼在错误提示中（JS 正常走流式/JSON）。
- **流式进度（浏览器全局页）**：前端全局表单用 `Accept: application/x-ndjson` 保存；请求通过前置校验后，
  服务端返回 HTTP 200 的 NDJSON：起始与每个字段完成后发送 `{progress:{done,total}}`，最后发送
  一行与 JSON 模式相同的成功/错误载荷（校验失败也以最终事件返回，HTTP 仍为 200；前置错误如
  CSRF/路径/双值/上传上限仍以 JSON 4xx 返回，前端按 content-type 兼容）。非流式请求保持原 JSON/
  HTML 行为，前端在未收到流式事件时回退为普通 `正在保存设置…` 等待。
- 提交与回滚：先校验上传上限/路径/双值/格式化器身份，再锁定并检查插件 revision，暂存新配置，再快照
  `plugins.toml`、写入工具文件并在锁内写配置；配置提交失败会恢复 `plugins.toml` 快照、删除
  本次新建工具并清理临时文件（详见 SET-02）。revision 冲突或校验失败都不写工具/配置；
  成功 JSON 返回 `{ok:true, action:"save", redirect, plugins_revision, uploaded}`
  （`uploaded` 只列本次真正上传的字段，如 `{"formatter_path_biome":"…/tools/biome-<hash>"}`；
  无上传时为 `{}`；无 `settings_revision`/`trust_revision`），普通表单 303 + 一次性 flash
  「全局设置已保存。」。
  保存不改变正在运行实例的插件/格式化器行为，重启或新启动的单元生效。

前端：修改才弹确认（分组清单 + 计数 + 说明「共 N 项修改，确认后保存到全局配置。」），
无修改直接提交；`.path-picker` 按一格一项计入摘要与清单：已选文件值为 `上传 {文件名}`，
移除已上传项为 `已移除`，清空手填路径为 `（空）`，已上传态与基线由
`data-uploaded` + 隐藏托管路径记录（初开不脏、保存不丢）；确认后关闭弹窗、原地 Toast
「保存成功」约 1s、保持 DOM 节点与滚动位置、更新 `plugins_revision`、把本次上传的格子切为
`已上传`（隐藏输入写托管路径、清空 file input）并刷新基线；全局页复用 `SettingsController`，仅由
全局设置页使用 `GLOBAL_SETTINGS_CONFIG`（`settings-config.ts`）把确认说明覆盖为「确认后保存到全局配置。」，不再有 Trust 行增删/校验逻辑。

**保存等待与校验错误展示（共享确认弹窗）**：确认保存后弹窗保持打开并写 `aria-busy=true`，确认/取消/
定位按钮禁用并变淡（`.settings-profile-actions .action` opacity 0.55），Esc/取消/遮罩不能关闭；
请求开始约 150ms 后若仍未完成，在提示条与按钮之间显示等待行（`.settings-confirm-busy`：16px 旋转
环 + 文字，`role=status`/`aria-live=polite`；`prefers-reduced-motion` 时不旋转），没有格式化器
校验时文字为 `正在保存设置…`。全局页收到流式进度后文字为 `正在校验格式化器…`（total>1 时带
`（done/total）` 与 `role=progressbar` 的进度条，`aria-valuenow/max/valuetext` 同步；total=1 时
只显示旋转环与文字），完成即隐藏等待行；保存中不提供取消（写入事务已开始）。保存期间焦点移到
弹窗宿主（运行时 `tabindex=-1`，弹窗自身不画焦点环）：按钮禁用后不会让可滚动的变更清单继承焦点
并显示蓝色焦点框；清单正常的键盘焦点环保留（仅 Tab 聚焦时出现）。校验失败时弹窗保持
打开、按钮恢复可用，在提示条下显示多错误列表（`#settings-confirm-errors`）：汇总 `有 N 个格式化器
未通过校验。`（`role=status`）+ 可滚动行列表（`role=group`，`aria-label="未通过校验的格式化器"`，
`max-height: min(30vh,200px)`，预留 5–6px 内边距与 `scroll-padding` 防止 `.action` 焦点环被裁）；
每行是红色 `role=alert` 错误条（error 图标 + 文案）加一个复用现有样式的
`class="action settings-dialog-goto"`「定位」按钮（`aria-label="定位到「{字段}」"`，焦点环与
确认保存/取消一致为内嵌 2px）；焦点落在第一个「定位」。服务端结果应用时即**一次性把所有失败字段**
标成字段错误（`aria-invalid=true`、带 error 图标的 `.settings-field-error`、`.path-picker.is-invalid`
红色描边；已选/已上传文件条同样标红，`已选：{文件名}` 保留）；点任意「定位」关闭弹窗、展开分组、
滚动并聚焦该字段（已选/已上传态聚焦文件选择控件，路径态聚焦输入框），所有行内错误与红描边保持。
关闭/取消弹窗后行内错误保留；修正后再次保存会重新校验所有非空格式化器格；仅单错误且无 `errors`
数组的旧协议仍走原有单条错误 + `定位到「…」` 行为。`定位`/等待行/多错误列表样式与脚本在
`web/src/islands/settings-errors.ts`、`settings-transport.ts`、`settings-controller.ts`、
`settings.css`。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 页面外壳与标题 | 全局链接打开 | 全局标题、设置岛、无顶栏；严格 CSP + frame 防线 | 单元 + 集成 |
| 路径卡/复制按钮 | 渲染 | 两个路径与两个复制目标存在且有标签；无 Trust 行 | 单元 + 集成 |
| 9 个 formatter 路径选择器 | 渲染 | 9 个 `.path-picker`（`div` 外层、无「路径」后缀、`aria-label` 保留、占位 `不填则自动查找`、上传按钮/移除按钮 title 与 aria） | 单元 + 集成 |
| 已选/更换/移除/0 字节 | 选文件、再选、移除、0 字节 | `已选：x` +「更换文件」+「移除」，路径清空收起；移除恢复空输入并聚焦；0 字节提示且留在路径态 | 集成 |
| 已上传回显与再保存 | 上传保存后原地/刷新/再保存 | `uploaded` 映射驱动 `已选`→`已上传`、隐藏输入托管路径、清 file、基线刷新；刷新后服务端渲染已上传；再保存不丢路径 | 单元 + 集成 |
| 双值规则 | 新路径+文件；当前值+文件 | 前者 400 精确文案且 `field=formatter_path_<command>`，不写工具/配置；后者按上传替换 | 单元 + 集成 |
| 身份校验·上传/路径 | 上传错误文件；路径指向错误程序；9 格全填 | 上传/路径各自精确文案；收集全部失败；400 汇总 + `errors` 数组；不写工具/配置；临时探测文件清理 | 单元 + 集成 |
| 身份校验·通过 | 9 格有效：`--version`、`--help`、`-h` 回退；有效上传；不存在路径 | 全部通过后写路径/工具（不存在路径不探测仍保存）；工具文件字节/权限不变 | 单元 + 集成 |
| 等待/进度 | 9 格校验（约 150ms 延迟的假工具） | 弹窗保持打开、按钮禁用变淡、焦点留在弹窗且可滚动清单无焦点环；等待行 `正在校验格式化器…（0/9）…（9/9）` + 进度条；完成后隐藏、关闭、成功 toast | 集成 |
| 等待·无校验 | 慢速普通保存（SET-08 网络延迟） | 约 150ms 后出现 `正在保存设置…` 等待行，保存完成隐藏并恢复按钮 | 集成（SET-08） |
| 多错误展示/定位 | 9 格中 3 格失败（上传+路径） | 弹窗内汇总 `有 3 个格式化器未通过校验。`、3 行错误与「定位」按钮；焦点首个定位；全部字段即时标红/行内错误；点定位关闭并聚焦对应字段；失败不落盘、临时文件清理；重试仍 3 错 | 集成 |
| 无效文件(0B)/超限 | 0 字节、超过上限 | 前端 0 字节提示不进入已选；413 先于身份校验且 `field=format_max_upload_bytes_value`；均不写盘 | 集成 |
| 运行单元字段排除 | 字段名集合 | 无 settings_revision/预览/端口/root/html_port/safe/插件开关/TLS/Trust 字段 | 单元 + 集成 |
| Trust 移除 | 渲染与 HTML | 无 Trust 列表/模板/空态/添加/帮助/复制目标/`trust_revision`；无旧 Trust 文案 | 单元 + 集成 |
| 确认清单 | 编辑 formatter 路径 / 选文件 | 分组「格式化器与工具」一格一项、字段标签含工具名（无「路径」）、值摘要、上传值 `上传 {文件名}`、重启说明 | 集成 |
| 原地保存 | 确认后 | Toast ~1s、同节点、保持滚动、`plugins_revision` 刷新、无页面 flash | 集成 |
| 不影响运行实例 | 全局保存 | `plugins.toml` 更新；不创建 `trust.toml`；运行实例 CSP 不变 | 集成 |
| 工具上传 | 内容寻址、上限、提高上限、未知工具 | 工具文件与 plugins.toml 更新；413/400 不落盘；上传超限 `field=format_max_upload_bytes_value`、未知工具 `field=formatter_path_<command>` | 集成 |
| 大文件上传 | 同一保存把上限调为 4M、上传 2.5 MiB 工具 | 303；工具写入且字节一致；不触发默认 2 MiB 请求体限制 | 集成（SET-03） |
| formatter 路径校验 | 未知/相对/换行；整体替换 | 400 错误；只保留提交的非空路径 | 集成 |
| revision 冲突/缺失 | 旧/缺 plugins revision | 旧 revision 409；缺 revision 400；配置与工具均不改（单元覆盖两类，集成在 SET-02/03） | 单元 + 集成 |
| 事务顺序 | 旧 revision + 有效上传（当前值回显 / 无冲突路径） | 身份校验通过后 409，且不写工具、不改配置 | 集成 |
| 旧/缺 revision + 错文件 | 旧 revision 且上传错误文件；缺 revision 且上传错误文件 | 旧 revision：身份校验先失败 400 + `errors` 汇总；缺 revision：缺版本 400 先于身份/上传校验；均不写盘 | 单元（SET-06）+ 集成（SET-03） |
| 响应式 | 768/390/320px | 无横向溢出；formatter 路径控件与已上传文件条保持可见；≤560px 文件条换行（芯片一行、按钮一行） | 集成 |

## 验证映射

- 夹具：[`tests/fixtures/settings/page/SET-06/README.md`](../../../../tests/fixtures/settings/page/SET-06/README.md)。
- 单元测试：`tests/unit_settings.rs::page::set_06_global_page`（全局外壳/路径卡/9 个选择器
  与文案/title/aria、无 Trust 结构与隐藏字段/帮助仅有上传上限/确认说明/会话结束文案与全局
  Cookie；双值顺序 400、当前值回显替换、已上传回显、JSON `uploaded`、移除清空；9 个命令的
  probe marker、脚本身份探测与拒绝无关程序、全部失败汇总与 `errors` 数组、无落盘/无临时文件、
  `--help`/`-h` 回退、有效上传与不存在路径保存；旧/缺 `plugins_revision` 的 409/400、旧
  revision + 错文件身份校验 400 先于 409、缺 revision + 错文件缺版本 400 先于身份校验）。
- 集成测试：`tests/integration/settings/page.mjs` 的 `SET-06`（真实全局进程、格式化器改动
  与响应式/移动端换行、确认与原地保存、已选/移除/0 字节、已上传回显与再保存、上传内容
  寻址/上限/事务、双值 400 与当前值回显、revision 冲突、flash、无 Trust 字段；
  `_page-set06-validate.mjs`：9 格有效时的真实流式进度、9 格 3 错的汇总/定位/行内错误/
  重试，不写盘与临时文件清理；>2 MiB 的上传在 SET-03 覆盖）。
- 实现入口：[`src/http/settings_ui/global/mod.rs`](../../../../src/http/settings_ui/global/mod.rs)（facade 与 `global/{app,commit,page,process,save,stream}.rs`）、
  [`plugins.rs`](../../../../src/http/settings_ui/plugins.rs)、
  [`save_form.rs`](../../../../src/http/settings_ui/save_form.rs)、
  [`form.rs`](../../../../src/http/settings_ui/form.rs)、
  [`src/domain/plugin/config.rs`](../../../../src/domain/plugin/config.rs)、[`src/domain/plugin/identity.rs`](../../../../src/domain/plugin/identity.rs)（`verify_formatter_identity_with_env` 显式 `PluginHostEnv` 快照探针）、
  [`web/src/islands/settings-controller.ts`](../../../../web/src/islands/settings-controller.ts)（统一运行单元/全局设置控制器）。

- 设置页前端模块（A6a 拆分）：[`web/src/islands/settings.ts`](../../../../web/src/islands/settings.ts)（挂载/help/选择控制器）、[`settings-controller.ts`](../../../../web/src/islands/settings-controller.ts)（组合入口：按 `#global-settings-form` 选择运行单元/全局配置并装配状态、对话框、保存与会话）、[`settings-config.ts`](../../../../web/src/islands/settings-config.ts)（`RUN_SETTINGS_CONFIG`/`GLOBAL_SETTINGS_CONFIG`、确认说明与 `settingsLinkCommand`）、[`settings-types.ts`](../../../../web/src/islands/settings-types.ts)/[`settings-state.ts`](../../../../web/src/islands/settings-state.ts)/[`settings-dialog.ts`](../../../../web/src/islands/settings-dialog.ts)/[`settings-pickers.ts`](../../../../web/src/islands/settings-pickers.ts)/[`settings-save.ts`](../../../../web/src/islands/settings-save.ts)/[`settings-events.ts`](../../../../web/src/islands/settings-events.ts)（类型、表单状态、确认/错误对话框、路径与根编辑器、保存编排、事件绑定）、[`settings-session.ts`](../../../../web/src/islands/settings-session.ts)（`showSessionEnded` 与会话生命周期）、[`settings-dom.ts`](../../../../web/src/islands/settings-dom.ts)（一次解析注入）、[`settings-fields.ts`](../../../../web/src/islands/settings-fields.ts)、[`settings-size.ts`](../../../../web/src/islands/settings-size.ts)、[`settings-validation.ts`](../../../../web/src/islands/settings-validation.ts)、[`settings-confirm.ts`](../../../../web/src/islands/settings-confirm.ts)、[`settings-session-lock.ts`](../../../../web/src/islands/settings-session-lock.ts)、[`settings-transport.ts`](../../../../web/src/islands/settings-transport.ts)、[`settings-errors.ts`](../../../../web/src/islands/settings-errors.ts)、[`settings-roots.ts`](../../../../web/src/islands/settings-roots.ts)、[`settings-help.ts`](../../../../web/src/islands/settings-help.ts)。

## 行为边界

- 已选/已上传/移除以 `.path-picker` 一格一项计入分组摘要与确认清单；仅选择文件也会弹确认，
  移除已上传项显示 `已移除`。0 字节文件由客户端提示 `这个文件是空的，请重新选择。` 且不进入
  已选（路径态保留原路径、已上传态保留托管值）；服务端仍忽略空上传。
- 已选态只在 JS 页面内保留；非 JS/普通表单错误重渲染会丢已选文件（服务端回显只能表示路径
  或已上传）。托管工具固定为 `tools/<command>-<hash>`，保存后只显示「已上传」，不保留原
  文件名。
- **校验顺序**：缺 `plugins_revision` 在入口即返回缺版本 400（先于路径/上传/身份校验）；
  旧 revision 与身份校验失败同时出现时，身份校验 400 先于 revision 409（单元 SET-06 与
  集成 SET-03 均覆盖），两者都不写工具/配置。
- **身份校验范围**：不存在/不可执行的服务器路径不探测（沿用旧规则保存，运行时提示找不到/
  不可用）；上传文件必须能在当前平台执行并通过工具名探测（跨平台可执行文件对应平台）；包装
  脚本需能把 `--version`/`--help`/`-h` 转给真实工具或自行输出工具名，否则会被拒绝。
- **探测执行**：校验会在设置页进程短暂运行上传文件（或已存在的路径）最多 5 秒；环境仅保留
  `PATH`/`HOME`/Windows `SystemRoot` 与固定项，但被探测程序仍是本地管理员上传的可执行文件，
  与后续格式化执行的信任模型一致。9 格并发 4，最坏 3 轮共 15 秒；等待中不提供取消；每个文件只保留
  stdout 与 stderr 各保留最多 64 KiB 输出用于匹配；探测超时/无法启动都按“不是该格式化器”报错。
  单格 5 秒预算覆盖高负载下首次执行较慢的真实工具，同时保持对挂起程序的有界等待；正常探测在
  毫秒级完成。
- **普通表单（无 JS）多错误**：只把汇总与全部原因拼在弹窗错误文案中，不渲染多行列表/多个
  定位按钮；浏览器正常路径使用流式/JSON 得到完整列表。
- **流式进度**：仅全局保存使用 NDJSON；校验失败等业务错误在流内以最终事件返回（HTTP 200），
  前置错误（CSRF/路径/双值/超限）仍为 JSON 4xx；运行单元保存仍为 JSON。
- 无 JS 时没有「移除」入口；旧页面/无 JS 提交当前已保存路径 + 新文件按上传替换，提交不同
  新路径 + 文件则 400 精确文案且不落盘。
- 全局页 formatter 路径/双值/上传上限错误均由结构化 `SettingsFormError` 带字段，可在确认弹窗内“定位到字段”（见 SET-07）。
- **客户端/服务端校验双份（行为边界）**：客户端预校验 formatter 路径绝对性与上传上限等，
  服务端（`formatter_paths_from_form`、`validate_formatter_upload_sizes` 与身份校验）为
  权威；两端规则由单元/集成 parity 断言保持同步。全局 formatter 路径的绝对性采用与 SET-07 相同的单一平台规则（manifest `platform` 供客户端对齐：Unix 只接受 `/…`，Windows 只接受盘符/UNC）。
- 全局保存读写启动时解析出的共享配置目录（`runtime.instance.base_dir`，来自
  `MIRADOR_CONFIG_DIR`/启动配置目录）下的 `plugins.toml`，不再在请求时重读进程环境；多实例同时修改时由 revision
  冲突保护，后提交者得到 409 且不覆盖文件。旧 `trust.toml` 即使存在也不会被读取或改写。
- 成功提交后会回收未被 `formatter_paths` 引用的内容寻址工具文件（`<command>-<12hex>`）；失败提交不回收旧文件。
- 回滚是尽力而为：正常写入失败会在锁内恢复 `plugins.toml` 快照并清理本次新建工具与临时
  文件（SET-02）；若回滚写回自身也失败（磁盘/权限故障），只记录 stderr warning，不能保证
  完全恢复。
- 全局页始终是 HTTP（不随运行单元 TLS 切换），Cookie 永远不带 `Secure`（见 SET-10）。
