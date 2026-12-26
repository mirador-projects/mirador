---
id: SET-10
fixture: tests/fixtures/settings/page/SET-10
unit: tests/unit_settings.rs::page::set_10_tls_editor_https
integration: tests/integration/settings/page.mjs
---

# SET-10 TLS 配置编辑、证书上传与生效

## 行为

「TLS 与诊断」组包含证书/私钥的服务器路径输入（`tls_cert_path`/`tls_key_path`）、对应
`tls_cert_file`/`tls_key_file` 上传控件、可选 `tls_clear` 与 `verbose`。状态文案由
已保存 TLS 配置与当前监听协议共同决定：

1. 未配置且 HTTP：`当前监听：HTTP。未配置 TLS。`，无 `tls_clear`。
2. 已配置且 HTTPS：`当前监听：HTTPS。已配置证书 <cert>，私钥 <key>。`，出现
   `tls_clear` 及帮助触发器。
3. 已配置但 HTTP（保存待切换）：`当前监听：HTTP。TLS 配置已保存，重启后切换为 HTTPS。`
4. 未配置但 HTTPS（保存待移除）：`当前监听：HTTPS。TLS 配置已保存为移除，重启后切换为 HTTP。`

客户端勾选 `tls_clear` 会禁用证书/私钥路径与文件输入及 `.path-picker`；取消勾选恢复。
保存校验（`resolve_tls_settings`）：`tls_clear` 与上传同时提交报
`不要同时选择 TLS 文件和移除配置`；清除会清空配置并删除实例 `tls/` 下的托管
`cert.pem`/`key.pem`（含 `.tmp`）；上传文件 >1MB 在解析阶段 413
`TLS 文件不能超过 1 MB`；手动路径必须是绝对路径；证书与私钥必须成对（只给一方报
`启用 TLS 需要同时提供证书和私钥`）；上传/混合组合会写入 `tls/cert.pem.tmp`/`key.pem.tmp`，
用 `load_tls` 校验证书链与私钥匹配（不匹配/损坏报 `TLS 配置无效：…`）后原子改名为
`cert.pem`/`key.pem`；失败清理临时文件且不写 `settings.toml`。托管文件权限 0600、目录
0700；上传优先于同名字段，混合时证书可上传而私钥用外部绝对路径。

TLS 只写入配置，不切换当前监听：保存后主 origin 与设置页保持原协议，页面
显示待切换状态；「保存并重启」后主进程重新读取配置：

- 启用 TLS：主 origin 与设置页全部切到 HTTPS；设置链接为
  `https://`，Cookie 追加 `Secure`；TLS 端口上的明文 HTTP 请求返回 308 到 `https://`；
  HTML/XHTML 仍直接从主 origin 以原字节返回（无第二 origin/302）。
- 移除 TLS：重启后主 origin 与设置页切回 HTTP，新链接为 `http://`，Cookie 不再
 带 `Secure`，页面回到未配置状态。
- 全局设置进程独立于运行单元，始终 HTTP 且 Cookie 不带 `Secure`。
- 外部 TLS 路径（不在实例 `tls/` 下）不随配置复制；`--from` 复制后页面继续显示共享的外部
  证书/私钥绝对路径及其 HTTPS 运行状态。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 四种编辑器状态 | HTTP/HTTPS × 已配置/未配置 | 四段固定文案；`tls_clear` 仅在已配置时出现 | 单元 + 集成 |
| 托管上传 | 有效配对上传 | `tls/cert.pem`/`key.pem` 0600、目录 0700、无 tmp；TOML 指向托管路径 | 单元 + 集成 |
| 保存不切换 | 仅保存 TLS | 主/设置仍 HTTP；状态文案提示重启；HTML 仍由主 origin 原字节返回 | 单元 + 集成 |
| 手动配对 | 两个外部绝对路径 | 保存外部路径；不复制文件 | 单元 + 集成 |
| 混合 | 上传证书 + 手动私钥 | 证书托管、私钥外部；内容校验通过 | 单元 + 集成 |
| 成对/1MB/清除冲突 | 仅证书/仅私钥；>1MB；clear+上传 | 400 成对文案；413；400 冲突；无临时残留 | 单元 + 集成 |
| 不匹配/损坏 | 证书与私钥不匹配/坏 PEM | 400 `TLS 配置无效：…`，清理 tmp，不写配置 | 单元 + 集成 |
| tls_clear 联动 | 勾选/取消 | 路径/文件输入与 path-picker 禁用/恢复 | 集成 |
| 清除托管 | 勾选 tls_clear 保存 | 删除托管 cert/key 与空 tls 目录；外部文件保留 | 单元 + 集成 |
| 重启启用 HTTPS | 保存并重启 | 主 origin/设置 HTTPS；308 明文跳转；Secure Cookie；HTML 主 origin 原字节 | 集成 |
| 重启移除 HTTPS | HTTPS 下清除并重启 | 主/设置回 HTTP；新链接 http；无 Secure | 集成 |
| 全局页 HTTP | 运行单元已启用 TLS | 全局链接仍 http，会话 Cookie 无 Secure | 集成 |
| `--from` 边界 | 手动外部 TLS 路径复制 | 新单元页面显示相同外部路径与 HTTPS 状态；不复制外部文件 | 集成 |
| 新设置进程重播 | 清除待重启期间重新生成链接 | 新进程重新显示已配置 TLS 并把字段视为改动（见已知边界） | 集成 |

## 验证映射

- 夹具：[`tests/fixtures/settings/page/SET-10/README.md`](../../../../tests/fixtures/settings/page/SET-10/README.md)。
- 单元测试：`tests/unit_settings.rs::page::set_10_tls_editor_https`（四种状态/转义/
  `tls_clear` 条件、上传校验与临时文件清理、托管上传/手动/混合/清除生命周期与权限）。
- 集成测试：`tests/integration/settings/page.mjs` 的 `SET-10`（自签证书真实 TLS、浏览器
  `ignoreCertificateErrors`、上传与清除、重启后主 origin/设置/全局协议切换（含主 origin
  HTML 直出，无第二 origin）、
  `--from` 外部路径边界与重新生成链接边界）。
- 实现入口：[`src/server/settings_ui/form.rs`](../../../../src/server/settings_ui/form.rs) 的
  `resolve_tls_settings`/`remove_managed_tls_files`、
  [`save_form.rs`](../../../../src/server/settings_ui/save_form.rs)、
  [`save.rs`](../../../../src/server/settings_ui/save.rs)、
  [`page_form.rs`](../../../../src/server/settings_ui/page_form.rs) 的 `tls_editor_state`、
  [`process.rs`](../../../../src/server/settings_ui/process.rs)、
  [`src/server/tls.rs`](../../../../src/server/tls.rs)、
  [`src/main.rs`](../../../../src/main.rs) 的 `copy_tls_for_run_unit`。

## 已知边界

- **疑似缺陷（实测）**：在 HTTPS 运行中仅保存清除 TLS（待重启状态）后，如果此时重新运行
  `settings-link` 启动新的设置进程，新进程从运行记录继承主进程的 TLS 生效配置（存储里的
  null 字段不会覆盖），页面重新显示「已配置证书…」且 `tls_clear` 未勾选；其 TLS 字段相对
  “已清除”的基线被识别为改动，点「保存并重启」并确认后会重新写回 TLS 配置并维持 HTTPS。
  在同一个设置进程内（保存 → 刷新显示待移除 → 重启）则正确切回 HTTP。集成测试两条路径都
  有断言。
- **托管文件残留（实测）**：从托管上传切换到手动外部路径时不会删除旧 `cert.pem`/`key.pem`；
  混合保存（上传证书 + 手动私钥）也不会清理之前托管的 `key.pem`，直到清除 TLS 才由
  `remove_managed_tls_files` 一并删除。切换后旧托管文件仍留在实例 `tls/` 目录。
- 仅上传文件不改文本字段时不弹确认、确认清单不列上传文件（同 SET-08）；勾选 `tls_clear`
  本身是表单改动，会弹确认并列入「TLS 与诊断」。
- `tls_clear` + 文件上传在 UI 中因输入被禁用而不可同时提交；服务端仍以 400 防御。
- 1MB 以上 TLS 上传返回 413，错误 `field` 为 `null`（`settings_error_field` 没有
  `TLS 文件` 映射），弹窗只显示文案；成对/路径/不匹配错误映射到 `tls_cert_path`/`tls_key_path`。
- 清除 TLS 只删除实例 `tls/` 托管文件，外部路径证书/私钥始终保留；目录仅在清空后可删除。
- 启用 TLS 后明文 HTTP 访问 TLS 端口返回 308（保留 Host/路径/查询串）；没有第二 origin。
- 证书/私钥路径不做 canonicalize，按用户输入的绝对路径字符串保存与回显；`--from` 只复制
  位于源实例 `tls/` 下的文件，外部路径保持共享。
