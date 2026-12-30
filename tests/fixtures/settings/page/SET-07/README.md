# SET-07 · 设置表单解析与两端字段校验

夹具 root 提供 `doc.md` 与 `sub/alt.md`，用于服务端解析与浏览器校验的保存目标
（`sub/alt.md` 作为“根路径指向普通文件”的真实夹具）。非法输入、占用端口与临时文件都由场景即时生成。

## 覆盖分支

- 服务端解析：host/port/root、大小 `_value`/`_unit` 与旧 flat 字段、导出页数/深度、
  资源限制（8 项默认/覆盖/零值/越界）、`archive_max_depth` 1–5、格式化器插件开关与保留语义；
  已删除的 `html_port`/`safe`/`trusted`/`security_level` 与 `no_search`/`search_*` 键被忽略且不写回。
- 监听预检：host 不可解析、主端口被占用返回 400 并映射字段；不再有 `html_port` 预检。
- 浏览器校验：输入/失焦/提交时校验、数值+单位同步隐藏字段、兼容的 `settings_port`
  跨端口校验、首个错误字段展开折叠组并聚焦、TLS 路径绝对性差异（客户端接受 Windows
  盘符，Unix 服务端拒绝）；无 Trust 行校验、无 HTML 端口校验。
- TLS 选择器文案：标题 `TLS 证书`/`TLS 私钥`（无「服务器路径」）、帮助说明二选一与替换/
  移除、上传/移除按钮 title 与 aria；`定位到「TLS 证书」`。
- 服务端 400 错误映射回字段、弹窗内错误与“定位到问题字段”；TLS 双值 400 映射
  `tls_cert_path`/`tls_key_path` 且不写文件；当前外部路径 + 文件按回显上传替换。

## 动态内容

- 占用端口用 Node `net` 服务或 Rust `TcpListener` 临时占用；大字段/自定义 root 在临时副本生成。
- 旧 flat 字段与 `_value`/`_unit` 表单通过真实 multipart POST 发送，不 mock 解析。

## 运行

```bash
node tests/run-feature.mjs SET-07
cargo test --test unit_settings set_07
```

规范：[`docs/features/settings/page/SET-07.md`](../../../../../docs/features/settings/page/SET-07.md)。
