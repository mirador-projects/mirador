# 上传组件一格一值互斥 · 证据（2026-12-28）

范围：设置页 TLS 证书/私钥 2 个 + 全局设置页 9 个格式化器，共 11 个 `.path-picker` 的三态
（路径/已选/已上传）、确认清单、双值 400、已上传回显与状态行、`tls_clear` 联动、移动端换行、
帮助新文案。实现与测试见任务 `task-4`；测量原始数据见
[`upload-measurements.json`](upload-measurements.json)。

环境：本地 `target/release/mirador`（真实二进制，临时配置目录与随机端口）+ 真实 Chrome
（`tests/support/harness.mjs` CDP，1440×900；移动端 390×844）；自签证书由 `openssl` 在临时
目录生成；`certs-a`/`certs-b`、`tools/`、`plugins.toml`、`settings.toml` 均在临时目录生成，
场景结束清理。截图脚本位于 `/tmp/upload-evidence.mjs`（不写入仓库）。

## 截图

| 文件 | 状态 | 实测要点（均取自 `upload-measurements.json`） |
|---|---|---|
| [`upload-01-global-path-mode-1440.png`](upload-01-global-path-mode-1440.png) | 全局页·路径模式 | 9 个 `.path-picker` 均为 `data-state="path"`；标题去「路径」（首项 `Web/JSON/文档/配置 · Biome`）；占位 `不填则自动查找`；按钮 `上传文件`；`title` `选择本机可执行文件上传（会替换路径）`；分组说明新文案；外层为 `div` 且输入保留 `aria-label`。 |
| [`upload-02-global-selected-1440.png`](upload-02-global-selected-1440.png) | 全局页·已选 `fake-biome` | 状态 `selected`；输入 `value=""`、宽度 0（收起）；芯片 `已选：fake-biome`；按钮 `更换文件`、`title` `重新选择文件（会替换当前文件）`；`移除` 可见；摘要 `已修改 1 项`。 |
| [`upload-03-global-confirm-1440.png`](upload-03-global-confirm-1440.png) | 全局确认弹窗 | 描述 `共 1 项修改，确认后保存到全局配置。`；分组 `格式化器与工具` `1 项`；清单 `Web/JSON/文档/配置 · Biome → 上传 fake-biome`。 |
| [`upload-04-global-uploaded-1440.png`](upload-04-global-uploaded-1440.png) | 原地保存后·已上传 | 状态 `uploaded`；芯片 `已上传`（`title` `已保存到配置目录，保存修改后生效`）；隐藏输入值为 `tools/biome-<12hex>` 托管路径且 `data-uploaded="1"`；file input 已清空；摘要标记消失；`plugins.toml` 指向托管路径；再保存无改动时 `dialogOpened:false`、`plugins.toml` 字节不变、仍为 `uploaded`。 |
| [`upload-05-global-mobile-uploaded-390.png`](upload-05-global-mobile-uploaded-390.png)、[`upload-06-global-mobile-selected-390.png`](upload-06-global-mobile-selected-390.png) | 390×844 已上传/已选文件条 | `docWidth=390` 无横向溢出；芯片与按钮不同行（`sameRow:false`、`wrapped:true`）：已上传 `chip=[69,329,400,420]`、按钮行 `[69,271,428,460]`、`移除 [279,329,428,460]`；已选 `chip=[69,329,656,676]`、按钮行 `[69,271,684,716]`；均 `inside:true`。 |
| [`upload-07-global-0byte-1440.png`](upload-07-global-0byte-1440.png) | 0 字节文件 | 错误 `这个文件是空的，请重新选择。`；仍为 `path`、输入可见且值不变、file 清空、无摘要改动。 |
| [`upload-08-global-confirm-removed-1440.png`](upload-08-global-confirm-removed-1440.png) | 移除已上传项确认 | 移除后回到空路径输入并聚焦（`inputFocused:true`）；确认清单 `Web/JSON/文档/配置 · Biome → 已移除`、`共 1 项修改…`。 |
| [`upload-09-tls-path-mode-1440.png`](upload-09-tls-path-mode-1440.png) | TLS·路径模式 | 标题 `TLS 证书`/`TLS 私钥`；占位 `/path/to/cert.crt`、`/path/to/key.key`；按钮 `上传文件`；`title` `选择本机证书上传（会替换路径）`/`选择本机私钥上传（会替换路径）`；`移除 TLS 证书`/`移除 TLS 私钥`，`title` `移除后可改填服务器路径`。 |
| [`upload-10-tls-help-1440.png`](upload-10-tls-help-1440.png) | TLS 证书帮助 | `HTTPS 证书链文件。填服务器上的路径，或上传本机文件，只留一种。`；备注 `选了文件会替换路径；移除文件后可改填路径。证书和私钥要一起配。`；无「同时提供时上传优先」。 |
| [`upload-11-system-tool-help-1440.png`](upload-11-system-tool-help-1440.png) | 系统工具帮助（临时 PATH 注入假 `biome`） | 默认 `启用；不填路径也不上传时从 PATH 自动查找`；备注 `下方可填路径或上传文件，只留一种；找不到可执行文件时不生效。` |
| [`upload-12-tls-selected-1440.png`](upload-12-tls-selected-1440.png) | TLS·已选两文件 | 两格均 `selected`；芯片 `已选：cert.pem`/`已选：key.pem`；动作 `更换文件`；输入清空收起；摘要 `已修改 2 项`。 |
| [`upload-13-tls-after-remove-1440.png`](upload-13-tls-after-remove-1440.png) | TLS·移除证书后 | 证书恢复空路径输入并聚焦（`inputFocused:true`、`action=上传文件`）；私钥仍 `已选：key.pem`；摘要 `已修改 1 项`。 |
| [`upload-14-tls-confirm-1440.png`](upload-14-tls-confirm-1440.png) | TLS 确认弹窗 | `共 2 项配置将写入运行单元配置，确认后立即保存。`；`TLS 与诊断` `2 项`：`TLS 证书 → 上传 cert.pem`、`TLS 私钥 → 上传 key.pem`。 |
| [`upload-15-tls-uploaded-1440.png`](upload-15-tls-uploaded-1440.png) | TLS·原地保存后已上传 | 两格 `uploaded`、芯片 `已上传`、`data-uploaded="1"`、隐藏值为 `tls/cert.pem`/`key.pem` 托管路径、file 清空、摘要清空；`settings.toml` 指向托管路径、`tls/` 仅 `cert.pem`/`key.pem`。 |
| [`upload-16-tls-clear-disabled-1440.png`](upload-16-tls-clear-disabled-1440.png) | 勾选「移除 TLS 配置」 | 芯片「更换文件」「移除」的 `removeDisabled:true`，picker 加 `is-disabled`，路径/文件输入 `disabled:true`；摘要只算 1 项（勾选本身）。 |
| [`upload-17-tls-clear-confirm-1440.png`](upload-17-tls-clear-confirm-1440.png) | tls_clear + 已选文件确认 | 先选证书文件再勾选时，确认只列 `移除 TLS 配置（改回 HTTP） → 开启`、`1 项`，不含 `上传 cert.pem`。 |
| [`upload-18-tls-mixed-https-1440.png`](upload-18-tls-mixed-https-1440.png) | HTTPS 生效·混合 | 状态行 `当前监听：HTTPS。证书已上传，私钥 <外部路径>。`；证书格 `uploaded` + `data-uploaded="1"`，私钥仍为路径输入。 |
| [`upload-19-tls-managed-https-1440.png`](upload-19-tls-managed-https-1440.png) | HTTPS 生效·双托管 | 状态行 `当前监听：HTTPS。证书和私钥已上传。`；两格均 `uploaded`。 |

## 真实 HTTP 实测（`upload-measurements.json`）

- **双值 400**：当前为已上传托管配置时，提交新证书路径 `/tmp/evidence-new-cert.pem` + 证书文件
  → `400`、`error="TLS 证书不能既填路径又上传文件，请刷新页面后重试。"`、`field="tls_cert_path"`；
  `settingsUnchanged:true`、`tlsFilesUnchanged:true`。
- **当前值回显替换**：提交表单回显的当前托管路径 + 新证书/私钥文件
  → `200`、`uploaded` 含 `tls_cert_path`/`tls_key_path`、`settings.toml` 仍指向托管路径、
  `cert.pem`/`key.pem` 字节均已替换为新对。
- **确认清单含上传/已移除**：见上表 `upload-03`、`upload-08`、`upload-14`、`upload-17`。
- **保存后再保存不丢**：TLS 重新加载后 `reloadResave` 为 `uploaded`/`data-uploaded="1"`，
  `dialogOpened:false`、`settingsUnchanged:true`；全局页 `resave` 为 `dialogOpened:false`、
  `pluginsUnchanged:true`。
- **帮助新文案**：`tls.help.tlsCert` 与 `tls.help.systemBiome` 原始文本见 JSON。
