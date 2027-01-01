---
id: SET-10
fixture: tests/fixtures/settings/page/SET-10
unit: tests/unit_settings.rs::page::set_10_tls_editor_https
integration: tests/integration/settings/page.mjs
---

# SET-10 TLS 配置编辑、证书上传与生效

## 行为

「TLS 与诊断」组包含证书/私钥两个共用的 `.path-picker` 一格一值选择器：`tls_cert_path`/
`tls_key_path` 是路径输入（在已上传态同时是带 `data-uploaded="1"` 的隐藏托管路径输入），
各自配对 `tls_cert_file`/`tls_key_file` 文件选择；另有可选 `tls_clear` 与 `verbose`。字段
标题为 `TLS 证书`/`TLS 私钥`，路径输入占位 `/path/to/cert.crt`、`/path/to/key.key`，按钮
`上传文件` 的 `title` 为 `选择本机证书上传（会替换路径）`/`选择本机私钥上传（会替换路径）`。

`.path-picker` 三态：

- **路径**：输入框 + 「上传文件」；只有路径（或空）提交 `*_path`。
- **已选（待保存）**：清空并收起输入框（`value=""`，只提交 file），显示 `已选：{文件名}` +
  「更换文件」（`title` `重新选择文件（会替换当前文件）`）+「移除」（`title`
  `移除后可改填服务器路径`，`aria-label` `移除 TLS 证书`/`移除 TLS 私钥`）。
- **已上传**：当前值等于 `<实例目录>/tls/cert.pem`/`key.pem` 时，隐藏路径输入保留托管路径并
  带 `data-uploaded="1"`，显示 `已上传` 芯片（`title` `已保存到配置目录，保存修改后生效`）+
  「更换文件」+「移除」；不显示托管路径。外部路径仍渲染路径输入，空值为未配置。
- 移除后回到空路径输入并聚焦；从已上传移除后保存提交空路径（配置清除/回退）。选中 0 字节
  文件提示 `这个文件是空的，请重新选择。`，不进入已选（路径态保留原路径）。

TLS 分组**不渲染**「当前监听：…」状态行（运行态、停止态都不显示）；`tls_clear` 仅在
`settings.toml` 已保存 TLS 证书与私钥时出现，并带帮助触发器。TLS 证书/私钥的表单值与基线以
**已保存的 `settings.toml`** 为准（`editor_setup` 使用 stored 的 TLS 字段，包括清除为 `None`），
不读取运行记录里的 TLS 值。因此清除 TLS 待重启期间重新运行 `settings-link` 启动设置页，
证书/私钥仍为空且没有 `tls_clear`，不会从运行记录重播旧证书；直接保存并重启后切回 HTTP。
保存新的 TLS 配置但未重启时，页面只回显已保存的证书/私钥字段（不再有「待切换/待移除」状态
文案）；保存并重启后主服务按新配置切换协议。

客户端勾选 `tls_clear` 会禁用证书/私钥路径与文件输入、芯片的「更换文件」「移除」及
`.path-picker`（`is-disabled`）；取消勾选恢复。勾选期间确认清单与分组摘要只把
`移除 TLS 配置（改回 HTTP）` 算一项，不列出被禁用的上传/路径变化。

保存校验（`resolve_tls_settings`；`tls_clear` 先于双值判断，revision 顺序不变）：
`tls_clear` 与上传同时提交报 `不要同时选择 TLS 文件和移除配置`；保存后按最终
`tls_cert`/`tls_key` 清理不再被引用的托管文件：清除或清空会删除实例 `tls/` 下的托管
`cert.pem`/`key.pem`（含 `.tmp`），切到外部路径或混合保存时也会删除不再被引用的那一格
托管文件（外部路径文件始终保留，`tls/` 目录仅在为空时删除）；设置保存的 multipart 请求体不继承 axum 默认 2 MiB 上限，证书/私钥各按 1 MB 校验（双文件合计超过 2 MiB 仍可上传）；上传文件 >1MB 在解析阶段 413
`TLS 文件不能超过 1 MB`；手动路径必须是绝对路径；证书与私钥必须成对（只给一方报
`启用 TLS 需要同时提供证书和私钥`）；**双值规则**：同一格同时提交非空路径与新文件时，路径
等于当前已保存值（旧页面/无 JS 的回显）则按上传替换；路径是不同新值则 400
`TLS 证书不能既填路径又上传文件，请刷新页面后重试。`/`TLS 私钥不能既填路径又上传文件，请刷新页面后重试。`，
不写任何文件或配置，两条错误映射到 `tls_cert_path`/`tls_key_path`；上传/混合组合会写入
`tls/cert.pem.tmp`/`key.pem.tmp`，用 `load_tls` 校验证书链与私钥匹配（不匹配/损坏报
`TLS 配置无效：…`）后原子改名为 `cert.pem`/`key.pem`；失败清理临时文件且不写
`settings.toml`。托管文件权限 0600、目录 0700；混合时证书可上传而私钥用外部绝对路径，反之
亦然。

原地 `action=save` JSON 增加 `uploaded` 映射（只列本次真正上传的字段，值为托管路径，如
`{"tls_cert_path":"…/tls/cert.pem"}`）；前端据此把「已选：x」切为「已上传」、把隐藏路径值
设为托管路径、清空 file input 并刷新基线。非 JS/303 刷新由服务端直接渲染「已上传」；再次
保存提交隐藏托管路径（等于当前值），不会丢配置。

TLS 只写入配置，不切换当前监听：保存后主 origin 保持原协议，设置页与其链接始终是 HTTP（默认仅本机回环，可用 `settings-link --host` 暴露 LAN），页面仅回显已保存字段；「保存并重启」后主进程重新读取配置：

- 启用 TLS：主 origin 切到 HTTPS；TLS 端口上的明文 HTTP 请求返回 308 到 `https://`；
  HTML/XHTML 仍直接从主 origin 以原字节返回（无第二 origin/302）。设置进程默认只监听本机回环，
  设置页与设置链接默认是 `http://127.0.0.1:<设置端口>`（不随主 origin 切 HTTPS，Cookie 不追加
  `Secure`，避免自签证书在回环地址触发浏览器“不安全”提示；`settings-link --host 0.0.0.0` 时输出本机 IPv4，仍 HTTP 且不追加 `Secure`）；页面不显示「当前监听」状态行。
- 移除 TLS：重启后主 origin 切回 HTTP，设置链接仍是 HTTP（默认 `http://127.0.0.1:<设置端口>`），页面证书/私钥为空且无 `tls_clear`。
- 全局设置进程独立于运行单元，始终 HTTP 且 Cookie 不带 `Secure`。
- 外部 TLS 路径（不在实例 `tls/` 下）不随配置复制；`--from` 复制后页面继续显示共享的外部
  证书/私钥绝对路径（不显示监听状态行）。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 编辑器状态与清除条件 | HTTP/HTTPS × 已配置/未配置 | 不渲染「当前监听：…」状态行；`tls_clear` 仅在已配置时出现 | 单元 + 集成 |
| 托管上传 | 有效配对上传 | `tls/cert.pem`/`key.pem` 0600、目录 0700、无 tmp；TOML 指向托管路径 | 单元 + 集成 |
| 已选/更换/移除 | 选文件、再选、移除、0 字节 | `已选：x` 芯片、路径清空、移除恢复空输入并聚焦；0 字节提示不进入已选 | 集成 |
| 已上传回显与再保存 | 上传保存后刷新/再次保存 | 隐藏输入带托管路径 + `data-uploaded="1"` + 已上传芯片；原地保存切已上传并清 file；再保存不丢配置 | 单元 + 集成 |
| 双值规则 | 新路径+文件；当前值+文件 | 前者 400 精确文案且不写文件/配置（字段映射）；后者按上传替换 | 单元 + 集成 |
| 混合 TLS 回显 | 上传证书 + 外部私钥 / 外部证书 + 上传私钥 | 字段与已上传标记正确；不渲染状态行 | 单元 + 集成 |
| 确认清单含上传 | 选证书/私钥后确认 | 各一格一项：`TLS 证书 → 上传 cert.pem`、`TLS 私钥 → 上传 key.pem`；移除已上传显示 `已移除` | 集成 |
| 保存不切换 | 仅保存 TLS | 主/设置仍 HTTP；页面无状态文案、仍回显已保存字段；HTML 仍由主 origin 原字节返回 | 单元 + 集成 |
| 手动配对 | 两个外部绝对路径 | 保存外部路径；不复制文件；删除旧托管 `cert.pem`/`key.pem` 与空 `tls/` 目录 | 单元 + 集成 |
| 混合 | 上传证书 + 手动私钥 | 证书托管、私钥外部；内容校验通过；不再被引用的旧托管文件被删除 | 单元 + 集成 |
| 成对/1MB/清除冲突 | 仅证书/仅私钥；>1MB；clear+上传 | 400 成对文案；413；400 冲突；无临时残留 | 单元 + 集成 |
| 不匹配/损坏 | 证书与私钥不匹配/坏 PEM | 400 `TLS 配置无效：…`，清理 tmp，不写配置 | 单元 + 集成 |
| tls_clear 联动 | 勾选/取消（含已选文件/已上传） | 路径/文件输入、芯片按钮与 path-picker 禁用/恢复；确认只算 1 项 | 集成 |
| 清除托管 | 勾选 tls_clear 保存 | 删除托管 cert/key 与空 tls 目录；外部文件保留 | 单元 + 集成 |
| 重启启用 HTTPS | 保存并重启 | 主 origin 切 HTTPS；308 明文跳转；设置链接/设置页默认仍为回环 HTTP；设置 Cookie 无 Secure；HTML 主 origin 原字节 | 集成 |
| 重启移除 HTTPS | HTTPS 下清除并重启 | 主 origin 回 HTTP；设置链接默认仍为回环 HTTP；无 Secure | 集成 |
| TLS 主实例的设置链接 | 运行单元启用 TLS 时执行 `settings-link` / `instances` | 默认链接为 `http://127.0.0.1:<设置端口>`（`--host 0.0.0.0` 时为 `http://<本机 IPv4>:<端口>`）；设置页经 HTTP 打开；Cookie 无 Secure；不渲染「当前监听」状态行 | 集成 |
| 全局页 HTTP | 运行单元已启用 TLS | 全局链接仍 http，会话 Cookie 无 Secure | 集成 |
| `--from` 边界 | 手动外部 TLS 路径复制 | 新单元页面显示相同外部路径（无状态行）；不复制外部文件 | 集成 |
| 新设置进程待移除 | 清除待重启期间重新生成链接 | 新进程证书/私钥为空且无 `tls_clear`，不渲染状态行；直接重启后主 origin 回 HTTP，`settings.toml` 不写回 `tls_cert`/`tls_key` | 集成 |

## 验证映射

- 夹具：[`tests/fixtures/settings/page/SET-10/README.md`](../../../../tests/fixtures/settings/page/SET-10/README.md)。
- 单元测试：`tests/unit_settings.rs::page::set_10_tls_editor_https`（配置状态/转义/
  `tls_clear` 条件、上传校验与临时文件清理、托管上传/手动/混合/清除生命周期与权限、
  `uploaded` JSON 映射、已上传回显/基线标记、不渲染状态行与双值规则）。
- 集成测试：`tests/integration/settings/page.mjs` 的 `SET-10`（自签证书真实 TLS、浏览器
  `ignoreCertificateErrors`、已选/移除/上传/原地已上传/再保存、确认清单含上传、
  `tls_clear` 联动芯片与单选一项、双值 400 与当前值回显替换、上传与清除、重启后主 origin/
  设置/全局协议切换（含主 origin HTML 直出，无第二 origin）、
  `--from` 外部路径边界、切换外部/混合路径后的托管文件清理与新设置进程待移除重启；不渲染「当前监听」状态行）。
- 实现入口：[`src/http/settings_ui/form.rs`](../../../../src/http/settings_ui/form.rs) 的
  `resolve_tls_settings`/`prune_managed_tls_files`、
  [`save_form.rs`](../../../../src/http/settings_ui/save_form.rs)、
  [`save.rs`](../../../../src/http/settings_ui/save.rs)、
  [`page_form.rs`](../../../../src/http/settings_ui/page_form.rs) 的 `tls_editor_state`、
  [`editor.rs`](../../../../src/http/settings_ui/editor.rs) 的 `editor_setup`（TLS 基线以已保存配置为准）、
  [`process.rs`](../../../../src/http/settings_ui/process.rs)（设置进程启动失败清理）、
  [`src/http/tls.rs`](../../../../src/http/tls.rs)、
  [`src/composition/entry.rs`](../../../../src/composition/entry.rs) 的 `copy_tls_for_run_unit`。

## 行为边界

- **设置页 TLS 基线与状态文案**：TLS 证书/私钥的表单值与基线只从 `settings.toml` 的已保存
  （或模板默认）值构造，不读取运行记录的 TLS 值；TLS 分组不再显示「当前监听」状态行。
  HTTPS 运行中保存清除 TLS 后，无论在同一设置进程还是重新运行 `settings-link` 启动新进程，
  页面证书/私钥为空且无 `tls_clear`；直接「保存并重启」切回 HTTP 且不回写 `tls_cert`/`tls_key`
  （集成覆盖同进程与新进程两条路径）。保存新的 TLS 配置但未重启时，页面只回显已保存字段，
  主服务协议在保存并重启后切换。
- **托管文件清理**：切换到手动外部路径时删除旧托管 `cert.pem`/`key.pem` 与空 `tls/` 目录；
  混合保存（上传证书 + 手动私钥）只保留被引用的托管文件，不再被引用的托管文件立即删除；
  外部路径文件始终保留。目录仅在为空时删除。
- 已选/已上传/移除以 `.path-picker` 一格一项计入确认清单与分组摘要；仅选择文件也会弹确认。
  勾选 `tls_clear` 时只算 `移除 TLS 配置（改回 HTTP）` 一项，被禁用的证书/私钥上传或路径
  变化不列出。
- 非 JS/普通表单错误重渲染会丢已选文件（同 SET-08 边界）：已选态只在 JS 页面内保留，
  服务端回显只能表示路径或已上传。`移除` 是 JS 按钮，无 JS 时没有移除入口；旧页面/无 JS
  继续提交当前已保存路径 + 新文件时按上传替换，提交不同新路径 + 文件时 400。
- 0 字节文件由客户端提示 `这个文件是空的，请重新选择。`，不进入已选（路径态保留原路径、
  已上传态保留托管值）；服务端仍忽略空上传。保存后只显示「已上传」，不保留原文件名
  （托管文件固定为 `tls/cert.pem`/`key.pem`）。
- `tls_clear` + 文件上传在 UI 中因输入被禁用而不可同时提交；服务端仍以 400 防御。
- 1MB 以上 TLS 上传为请求级 413，错误 `field` 为 `null`，弹窗只显示文案；成对/路径/不匹配错误结构化映射到 `tls_cert_path`/`tls_key_path`。
- 任何保存都只删除实例 `tls/` 下不再被引用的托管文件，外部路径证书/私钥始终保留；目录仅在为空时删除。
- 启用 TLS 后明文 HTTP 访问 TLS 端口返回 308（保留 Host/路径/查询串）；没有第二 origin。
- 设置页与设置链接始终是 HTTP（默认绑定 `127.0.0.1`；`settings-link --host 0.0.0.0` 或指定本机地址时可 LAN 访问，但不使用 TLS）；只有主 origin 按 TLS 使用 HTTPS。默认回环访问不出现自签证书警告，设置会话 Cookie 始终不带 `Secure`。
- 证书/私钥路径在设置页保存时不做 canonicalize，按用户输入的合法绝对路径字符串保存与回显；`--from` 以 canonicalize 后的源 `tls/` 目录判定托管文件并复制到目标 `tls/`（源配置字符串保留），指向其他单元 `tls/` 或单元外路径按外部路径共享；CLI 可用 `--tls-cert ""`/`--tls-key ""` 清除已存 TLS 槽，两侧同空回到 HTTP（设置页仍用 `tls_clear` 或清空路径）。
