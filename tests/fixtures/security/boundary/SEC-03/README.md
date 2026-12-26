# SEC-03 · CSP、nonce 与安全响应头

夹具提供一个最小站点，覆盖严格 CSP、nonce 与安全响应头，并验证旧 safe 允许列表已不存在：

- Markdown：`doc.md`（含一条裸 `<script>` 注入）、`note.markdown`、`sub/child.md`。
- HTML/XHTML 家族：`page.html`、`page.htm`、`page.xhtml`、`page.xht`（验证主 origin 原字节直出）。
- 静态资源：`image.png`、`photo.jpg`、`pic.svg`（SVG 直开 sandbox CSP）。
- 旧 safe 列表外类型：`secret.txt`、`notes.log`、`clip.mp4`、`report.pdf`、`report.docx`、`sample.zip` 与 `blocked/`（含 `secret.txt`、`data.bin`），现在都按普通文件/归档正常提供。

## 覆盖内容

- 固定 strict CSP 的精确指令串：`script-src` 只有 per-response nonce，`worker-src 'self'`，`frame-src 'none'`，无 `frame-ancestors`；不存在安全级别或放宽级别。
- 连续请求 nonce 不同；响应带 `X-Content-Type-Options: nosniff` 与 `Cache-Control: no-store`；错误页同样带 CSP，且使用 `.error-icon`。
- 页面只引用同源资产；内联主题启动脚本携带响应 nonce；Markdown 裸 `<script>` 在 DOM 中但不带 nonce，浏览器 CSP 阻止执行。
- SVG 直开/下载带 `sandbox allow-top-navigation-by-user-activation`。
- HTML/XHTML 在主 origin 原字节直出（无 CSP、无外壳），浏览器脚本正常执行。
- 旧 safe 允许列表不再拦截文本/媒体/Office/归档；目录 zip、`?__mirador=export`、`?__mirador=offline` 不再有 trust/safe 门禁；浏览器端格式化器仍返回 400。

## 运行

```bash
node tests/run-feature.mjs SEC-03
cargo test --test unit_security sec_03
```

规范：[`docs/features/security/boundary/SEC-03.md`](../../../../../docs/features/security/boundary/SEC-03.md)。
