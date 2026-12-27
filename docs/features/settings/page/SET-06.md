---
id: SET-06
fixture: tests/fixtures/settings/page/SET-06
unit: tests/unit_settings.rs::page::set_06_global_page
integration: tests/integration/settings/page.mjs
---

# SET-06 全局设置页字段、格式化器与工具上传

## 行为

`mirador settings-link --global` 启动独立全局设置进程（HTTP，`127.0.0.1:0` 临时端口），
与运行单元无关；页面同样使用设置外壳（`<title>全局设置 · mirador</title>`、`<h1>全局设置</h1>`、
`data-islands="settings"`、无全站顶栏、严格 CSP + `frame-ancestors 'none'`/XFO/Referrer/no-store/nosniff）。

页面包含：

- 「配置文件位置」卡：`settings-plugins-path`、`settings-tools-path` 两行与
  `data-copy-config` 复制按钮（带 `aria-label`/`title`）；不再有 Trust 路径行。
- 「格式化器与工具」组（默认展开）：固定 9 个系统 formatter 路径输入
  `formatter_path_<command>`（`biome`、`rustfmt`、`gofmt`、`ruff`、`clang-format`、`shfmt`、
  `fish_indent`、`stylua`、`tombi`），各自配对 `formatter_file_<command>` 文件上传与
  `.path-picker-label`；以及 `format_max_upload_bytes` 数值+单位字段（默认 256 MB）和帮助。
- 没有「Trust 与安全级别」组/列表/空态/添加按钮/行模板/帮助，也没有 `trust_revision` 隐藏
  字段；替换旧 Trust 失败语义的是普通 formatter 路径校验（见 SET-07）。
- 底部只有一个「保存」按钮；确认弹窗 `#settings-confirm-dialog` 带
  `#settings-confirm-restart`「保存不影响正在运行的实例，重启后生效。」与
  「确认后保存到全局配置。」；表单隐藏 `csrf`、`plugins_revision`。

全局页不渲染运行单元字段（`settings_revision`、`max_preview*`、`host`/`port`/`root`、
`html_port`/`safe`、插件开关、TLS 路径/`tls_clear`、`settings-unit-baseline`），也没有插件
卡片/插件提供者区块；帮助集合只有 `format_max_upload_bytes`（1 个触发器/面板）。

保存行为（`POST /settings?__mirador=settings`，Accept JSON 或普通表单）：

- 校验 `plugins_revision` 非空（缺失 400）、CSRF（403）、Origin 同源（403）、会话
  （404 / 结束页）；`format_max_upload_bytes` 必须 >0；`formatter_path_*` 仅允许受支持工具、
  绝对路径、无 NUL/换行且 ≤4096 字符；整体替换 formatter 路径（空值省略）。
- 工具上传 `formatter_file_<command>`：仅受支持命令；非空且带文件名的字节写入
  `config_dir/tools/<command>-<sha256 前 6 字节>`（内容寻址、0755），并在同次保存内覆盖
  对应 formatter 路径；上传大小受 `format_max_upload_bytes` 限制（413
  「可执行文件超过上传上限（N 字节）」）；空文件忽略；未知工具命令 400。
- 提交与回滚：先校验上传上限/路径，锁定并检查插件 revision，暂存新配置，再快照
  `plugins.toml`、写入工具文件并在锁内写配置；配置提交失败会恢复 `plugins.toml` 快照、删除
  本次新建工具并清理临时文件（详见 SET-02）。revision 冲突或校验失败都不写工具/配置；
  成功 JSON 返回 `{ok:true, action:"save", redirect, plugins_revision}`（无
  `settings_revision`/`trust_revision`），普通表单 303 + 一次性 flash「全局设置已保存。」。
  保存不改变正在运行实例的插件/格式化器行为，重启或新启动的单元生效。

前端：修改才弹确认（分组清单 + 计数 + 说明「共 N 项修改，确认后保存到全局配置。」），
无修改直接提交；确认后关闭弹窗、原地 Toast「保存成功」约 1s、保持 DOM 节点与滚动位置、
更新 `plugins_revision` 并刷新基线；全局页复用 `SettingsController`，仅由
`GlobalSettingsController` 覆盖全局确认说明，不再有 Trust 行增删/校验逻辑。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 页面外壳与标题 | 全局链接打开 | 全局标题、设置岛、无顶栏；严格 CSP + frame 防线 | 单元 + 集成 |
| 路径卡/复制按钮 | 渲染 | 两个路径与两个复制目标存在且有标签；无 Trust 行 | 单元 + 集成 |
| 9 个 formatter 路径 | 渲染 | 9 输入 + 9 文件选择 + 路径选择器单行布局 | 单元 + 集成 |
| 运行单元字段排除 | 字段名集合 | 无 settings_revision/预览/端口/root/html_port/safe/插件开关/TLS/Trust 字段 | 单元 + 集成 |
| Trust 移除 | 渲染与 HTML | 无 Trust 列表/模板/空态/添加/帮助/复制目标/`trust_revision`；无旧 Trust 文案 | 单元 + 集成 |
| 确认清单 | 编辑 formatter 路径 | 分组「格式化器与工具」1 项、字段标签含工具名、值摘要、重启说明 | 集成 |
| 原地保存 | 确认后 | Toast ~1s、同节点、保持滚动、`plugins_revision` 刷新、无页面 flash | 集成 |
| 不影响运行实例 | 全局保存 | `plugins.toml` 更新；不创建 `trust.toml`；运行实例 CSP 不变 | 集成 |
| 工具上传 | 内容寻址、上限、提高上限、未知工具 | 工具文件与 plugins.toml 更新；413/400 不落盘 | 集成 |
| formatter 路径校验 | 未知/相对/换行；整体替换 | 400 错误；只保留提交的非空路径 | 集成 |
| revision 冲突/缺失 | 旧/缺 plugins revision | 409/400；配置与工具均不改 | 单元 + 集成 |
| 事务顺序 | 旧 revision + 上传 | 409，且不写工具、不改配置 | 集成 |
| 响应式 | 768/390/320px | 无横向溢出；formatter 路径控件保持可见 | 集成 |

## 验证映射

- 夹具：[`tests/fixtures/settings/page/SET-06/README.md`](../../../../tests/fixtures/settings/page/SET-06/README.md)。
- 单元测试：`tests/unit_settings.rs::page::set_06_global_page`（全局外壳/路径卡/9 路径/
  无 Trust 结构与隐藏字段/帮助仅有上传上限/确认说明/会话结束文案与全局 Cookie）。
- 集成测试：`tests/integration/settings/page.mjs` 的 `SET-06`（真实全局进程、格式化器改动
  与响应式、确认与原地保存、上传内容寻址/上限/事务、revision 冲突、flash、无 Trust 字段）。
- 实现入口：[`src/server/settings_ui/global.rs`](../../../../src/server/settings_ui/global.rs)、
  [`plugins.rs`](../../../../src/server/settings_ui/plugins.rs)、
  [`save_form.rs`](../../../../src/server/settings_ui/save_form.rs)、
  [`form.rs`](../../../../src/server/settings_ui/form.rs)、
  [`src/plugin/config.rs`](../../../../src/plugin/config.rs)、
  [`web/src/islands/global-settings-controller.ts`](../../../../web/src/islands/global-settings-controller.ts)。

## 已知边界

- **实测行为**：仅选择上传文件而未修改任何文本字段时，前端不弹确认并直接提交；确认清单也
  不列上传文件（与 SET-08/SET-10 的上传边界一致）。修改文本字段后再上传则弹确认，但清单
  仍只列文本改动。
- 全局页的 formatter 路径校验错误（未知/相对/换行）由服务端返回 400，`settings_error_field`
  没有对应字段映射，因此只在确认弹窗内显示文案、没有“定位到字段”按钮；客户端校验主要覆盖
  绝对路径与上传上限。
- 全局保存读写启动时解析出的共享配置目录（`runtime.instance.base_dir`，来自
  `MIRADOR_CONFIG_DIR`/启动配置目录）下的 `plugins.toml`，不再在请求时重读进程环境；多实例同时修改时由 revision
  冲突保护，后提交者得到 409 且不覆盖文件。旧 `trust.toml` 即使存在也不会被读取或改写。
- 回滚是尽力而为：正常写入失败会在锁内恢复 `plugins.toml` 快照并清理本次新建工具与临时
  文件（SET-02）；若回滚写回自身也失败（磁盘/权限故障），只记录 stderr warning，不能保证
  完全恢复。
- 全局页始终是 HTTP（不随运行单元 TLS 切换），Cookie 永远不带 `Secure`（见 SET-10）。
