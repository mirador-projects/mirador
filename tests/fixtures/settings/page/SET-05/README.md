# SET-05 · 运行单元设置页字段与页面外壳

夹具 root 提供 `doc.md`、`small.txt` 与 `sub/inside.md`，可直接作为 `--root` 启动。

## 覆盖分支

- 主 origin 没有 `/settings` 路由：GET `/settings?__mirador=settings` 404、POST
  `/settings/lock?__mirador=settings` 405；设置 origin 的无标记路径 404、GET/HEAD/POST
  与其它方法 405、HEAD 空 body。
- 页面外壳：`<title>设置 · mirador</title>`、`noindex`、`data-islands="settings"`、
  无站点顶栏、独立「设置」页头；固定严格 CSP + `frame-ancestors 'none'`、
  `X-Frame-Options: DENY`、`Referrer-Policy: same-origin`。
- 字段全集与排除项：无 `html_port`/`safe`/`trusted`/`security_level`/Trust 行/安全模式、
  无 `no_search`/`search_*`、无 `settings_port`/`port_tries`/`profile_name`、无全局格式化器路径与上传上限；
  7 个折叠组（服务、内容与预览、导出、资源限制、连接与并发、TLS 与诊断、插件与能力）初始收起；TLS 未配置时不渲染 `tls_clear`；TLS 两个 `.path-picker` 标题为
  `TLS 证书`/`TLS 私钥`，路径态渲染输入框 +「上传文件」+ 移除动作。
- 连接与并发分组：位于资源限制与 TLS 之间，摘要「连接数、读超时与重任务并发；修改后需保存并重启生效」，
  子标题「连接保护」「重任务并发」；7 个字段标签不带括号范围、无 per-IP 字段/帮助；初始值为 `limits.rs`
  实测默认常量（256 / 15 / 4 / 4 / 1 / 16 / 15）并与 baseline 一致（正数项 ≥1）；帮助「默认」为对应实测值。
- 监听范围：三选一单选组 `host_choice`（`127.0.0.1`/`0.0.0.0`/`custom`）+ 条件显示的自定义地址输入
  （占位 `例如 192.168.1.20 或 localhost`、`aria-label="自定义监听地址"`）；预设选中时自定义输入 `hidden`；
  已存自定义 host 回显为 `custom` 选中 + 输入值；错误重渲染时自定义值实体编码、`custom` 保持选中；
  帮助含「「自定义地址」只监听填写的主机名或 IP。」。端口帮助为「取值范围 1–65535（小于 1024 通常需要管理员权限）；0 不是有效端口。」，不再有自动端口回显。
- 实例信息卡（无 Trust 行）、运行状态卡两行（状态：绿点 `运行中` / 红点 `未运行`；根目录：`settings.toml` `[roots]` + 复制按钮；无监听端口、无 HTML 第二 origin 行）、**无「当前监听」TLS 状态行**、无「已保存待重启」卡、baseline JSON、表单/根目录/基线以 `settings.toml` 为唯一来源（缺字段用内置默认）、普通保存 flash、JSON 保存无页面 flash。
- 会话结束页；表单错误回填与 HTML 转义（`root_path_0`/自定义 host 注入 `<script>`）；错误
  重渲染的 `data-open-confirm`（根行错误字段 `root_path_0`，根列表契约见 SET-11）。

## 动态内容

- 运行单元名、端口、临时配置目录由集成场景生成；`alt/` 等额外 root 目录在临时副本中创建。
- 保存但不重启用例保存新的根目录，验证运行卡根目录立即跟随 `settings.toml` 新值、页面不再出现待重启卡、表单回显保存值。
- 动态状态：手动停止单元后刷新变 `未运行` + 只有 `保存`；手动启动新 code 后刷新变 `运行中` + `保存并重启`，`restart_code` 指向新 code。
- 字体层级（真实 Chrome）：全页计算字号集合恰为 24（页标题）/22（确认弹窗标题）/18（卡片与分组标题）/14（卡片行标签与值、表单、帮助正文）/13（等宽路径、单元名、插件 ID）/12（说明、帮助标签与触发、错误、列头、芯片）；卡片行标签 14px 不再折行，帮助正文 14px，无 11px 正文与 16px 标题。

## 运行

```bash
node tests/run-feature.mjs SET-05
cargo test --test unit_settings set_05
```

规范：[`docs/features/settings/page/SET-05.md`](../../../../../docs/features/settings/page/SET-05.md)。
