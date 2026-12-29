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
  6 个折叠组初始收起；TLS 未配置时不渲染 `tls_clear`；TLS 两个 `.path-picker` 标题为
  `TLS 证书`/`TLS 私钥`，路径态渲染输入框 +「上传文件」+ 移除动作。
- 实例信息卡（无 Trust 行）、运行状态卡（监听端口与根目录，无 HTML 第二 origin 行）、
  已保存待重启卡（根目录与监听端口）、baseline JSON、页面字段回显、普通保存 flash、
  JSON 保存无页面 flash。
- 会话结束页；表单错误回填与 HTML 转义（`root_path_0`/自定义 host 注入 `<script>`）；错误
  重渲染的 `data-open-confirm`（根行错误字段 `root_path_0`，根列表契约见 SET-11）。

## 动态内容

- 运行单元名、端口、临时配置目录由集成场景生成；`alt/` 等额外 root 目录在临时副本中创建。
- 待重启用例保存新的根目录但不重启，验证运行卡保留旧值、待重启卡只列根目录。

## 运行

```bash
node tests/run-feature.mjs SET-05
cargo test --test unit_settings set_05
```

规范：[`docs/features/settings/page/SET-05.md`](../../../../../docs/features/settings/page/SET-05.md)。
