# SET-07 · 设置表单解析与两端字段校验

夹具 root 提供 `doc.md` 与 `sub/alt.md`，用于服务端解析与浏览器校验的保存目标
（`sub/alt.md` 作为“根路径指向普通文件”的真实夹具）。非法输入、占用端口与临时文件都由场景即时生成。

## 覆盖分支

- 服务端解析：host/port/root、大小 `_value`/`_unit` 与旧 flat 字段、导出页数/深度、
  资源限制（8 项默认/覆盖/零值/越界）、连接与并发 7 项（默认/覆盖/边界 1 与 4294967295、队列/等待 0、
  空值/正数项 0/负数/非整数/超 u32 的字段映射与文案）、`archive_max_depth` 1–5、格式化器插件开关与保留语义；
  已删除的 `html_port`/`safe`/`trusted`/`security_level` 与 `no_search`/`search_*` 键被忽略且不写回。
- 监听预检：host 不可解析、在线主端口被占用返回 400 并映射字段；端口等于当前在线主端口时跳过绑定，未运行或端口不同时试绑定；不再有 `html_port` 预检。隐藏字段 `restart_code` 被客户端忽略、不参与解析与差异。
- 端口范围：`port` 文本、`0`、70000 统一报「监听端口必须是 1–65535 的整数」；占用主端口仍映射 `port`。
- 监听范围浏览器交互：初始仅本机且自定义输入隐藏；切「自定义地址」显示空输入并聚焦；空值提交报
  「监听地址不能为空」、聚焦输入且不弹确认、不写配置；输入自定义地址后确认清单显示
  「监听范围 / 自定义地址（192.168.1.20）」；确认保存后重载仍为 `custom` 选中并回填值；切「对外开放」隐藏输入并写入 `0.0.0.0`；切回自定义清空预设并聚焦；切回仅本机保存写回 `host = "127.0.0.1"`。
- 浏览器校验：输入/失焦/提交时校验、数值+单位同步隐藏字段、兼容的 `settings_port`
  跨端口校验、首个错误字段展开折叠组并聚焦、TLS 路径绝对性差异（客户端接受 Windows
  盘符，Unix 服务端拒绝）；连接与并发 7 项失焦校验（`max_connections` 0/4294967296/空、
  `connection_read_timeout_secs` 非整数、`task_queue_limit` 0 合法、`task_wait_timeout_secs` -1）；
  无 Trust 行校验、无 HTML 端口校验。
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
