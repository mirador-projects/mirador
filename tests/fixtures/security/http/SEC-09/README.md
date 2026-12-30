# SEC-09 · TLS 服务、Secure Cookie 与同端口 308

夹具是 TLS 场景的最小站点：`doc.md`、`index.html`、`app.js`、`module.js`、`sw.js`、`data.json`、`app.css`、`page.xhtml`、`page.xht`、`xhtml.js`、`note.txt`。

自签证书（`openssl req -x509 ... -addext subjectAltName=DNS:localhost,IP:127.0.0.1`）、运行配置目录、settings 链接与空闲/明文/TLS 原始 socket 都由集成场景动态生成；`root/` 可直接作为 `--root` 启动。

## 覆盖分支

- `--tls-cert`/`--tls-key` 成对校验、缺文件、坏 PEM、证书私钥不匹配的启动失败与报错文案。
- TLS 主 origin 的 Markdown/HTML/XHTML 响应：HTML/XHTML 原字节顶层文档（无 CSP、无 302），`?raw=1` 源码页预览为同源相对地址，`?download=1` 为原附件；运行记录无 `html_port`。
- 明文 HTTP 到 TLS 端口 308：保留方法/路径/查询、Host 带/不带端口、IPv6 Host、无 Host/空 Host 回退本地地址、相对目标补 `/`、绝对 URI、非法 Host（含 `/`、空格、`@`、`?`、`#`、`\`、控制字符）静默关闭、无安全/缓存/压缩头、不进入访问日志。
- TLS/明文交错与空闲连接不阻塞（并发原始 socket）。
- 设置链接始终为回环 `http://127.0.0.1:<settings port>/...`，设置进程只监听本机回环 HTTP、不加载证书、不提供 HTTPS；交换链接 303 的会话 Cookie 为 `HttpOnly`/`SameSite=Strict`/`Path=/settings` 且不带 `Secure`；设置页带 XFO/frame-ancestors 等安全头；主实例启用 TLS 时设置页仍报告主 origin 为 HTTPS；非 TLS 对照 Cookie 同样无 `Secure`。

## 运行

```bash
node tests/run-feature.mjs SEC-09
cargo test --test unit_security http::sec_09
```

规范：[`docs/features/security/http/SEC-09.md`](../../../../../docs/features/security/http/SEC-09.md)。
