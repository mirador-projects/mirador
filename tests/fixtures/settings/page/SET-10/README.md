# SET-10 · TLS 配置编辑、证书上传与生效

夹具 root 提供 `doc.md`、`small.txt` 与 `page.html`（HTML 统一由主 origin 原字节返回）。
自签证书、私钥与不匹配密钥对由 `createSelfSignedCert` 在临时目录生成，不写入仓库。

## 覆盖分支

- TLS 编辑器状态：HTTP 未配置、HTTPS 已配置（双托管/混合/双外部路径）、保存待切换为 HTTPS、保存待移除 TLS；**不渲染「当前监听」状态行**；`tls_clear` 仅在已保存 TLS 时出现且帮助触发器同现；未配置/待移除时证书/私钥为空。
- 选择器三态：`TLS 证书`/`TLS 私钥` 路径态、选文件后 `已选：x` + 更换/移除（输入清空收起）、
  保存/刷新后 `已上传` 芯片（隐藏托管路径 + `data-uploaded="1"`）；0 字节提示且不进入已选；
  移除恢复空输入并聚焦；确认清单按一格一项列出 `上传 cert.pem`/`上传 key.pem`，移除已上传
  项列 `已移除`；原地保存切已上传并清 file；再保存不丢配置。
- 手动路径、上传（`tls/cert.pem`/`key.pem`，0700/0600、无 `.tmp` 残留）、混合（上传证书 +
  手动密钥，或反之）、清除（删除托管文件并清空配置）；成对、绝对路径、1MB 上传、不匹配
  校验；新路径 + 文件 400 精确文案与字段映射、不落盘；当前值 + 文件回显替换。
- `tls_clear` 联动：路径/文件输入、芯片「更换文件」「移除」与 `.path-picker` 禁用/恢复；
  勾选期间确认清单只算 `移除 TLS 配置（改回 HTTP）` 一项（已选文件不列出）。
- 服务端保存 TLS 不立即切换：主/设置页仍为 HTTP，页面只回显已保存字段（无待切换/待移除状态文案）；重启后主 origin 切换 HTTPS，设置链接/设置页仍为本机回环 HTTP 且 Cookie 不带 `Secure`。HTML 始终由主 origin 原字节返回，不再有第二 origin。清除 TLS 后重新生成设置链接，新设置页证书/私钥为空且无 `tls_clear`（不回写 TLS），无「当前监听」状态行；切换手动/混合路径或清除后只清理不再被引用的托管 `cert.pem`/`key.pem`/`.tmp`，外部文件（含通过符号链接/`..` 别名仍被引用的托管文件）保留。
- 全局设置页始终 HTTP（即使运行单元已配置 TLS）；TLS 路径边界与 `--from` 后的页面显示
  （仅验证页面相关，不重复运行单元复制规则）。

## 动态内容

- 证书用 `openssl` 生成到临时目录；浏览器以 `ignoreCertificateErrors: true` 启动（仅本
  场景）；Node 侧 HTTPS 断言使用 `node:https` 忽略证书校验。
- 配置目录、`tls/` 文件与重启后的新链接均在场景内生成并清理。

## 运行

```bash
node tests/run-feature.mjs SET-10
cargo test --test unit_settings set_10
```

规范：[`docs/features/settings/page/SET-10.md`](../../../../../docs/features/settings/page/SET-10.md)。
