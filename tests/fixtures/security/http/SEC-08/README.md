# SEC-08 · 路由方法、错误页、状态码、缓存与压缩

夹具专门用于状态码与响应头矩阵：

- 真实文件：`search` 始终按普通文件路径返回（旧 `__mirador=search` 标记被忽略）；`_nav`、`_search`、`_format`、`_archive`、`_assets/app.css`、`_assets/app.js` 无标记时真实文件优先、标记存在时内部路由优先；`_assets/highlight.js` 不存在，用于验证缺失 404。
- 文件/目录：`doc.md`、`note.txt`（短响应）、`big.txt`（>32 字节可压缩）、`big.css`（>32 字节）、`image.png`（>32 字节但为图片，不压缩）、`evil.svg`（SVG 压缩例外）、`page.html`、`docs/a.md`、`docs/b.txt`（目录 301、文件夹打包与上限）、`报告 2024.txt`（RFC 5987 下载名）。
- 归档：`plain.zip`（1 个条目，用于坏归档路径 400 与缺失条目 404）、`many.zip`（2 个条目，配合 `--archive-max-entries 1` 触发 413 预算错误）、`locked.zip`（密码 `secret`，用于 `401` JSON、`413` 超大解锁请求体与 HTML 表单边界）。
- 测试期间动态生成：带引号/CR/LF 的文件名（验证 `Content-Disposition` 注入防护）、`gofmt` 假系统格式化器（422 分类错误）、临时移动 root 目录（500 导航错误）。

## 覆盖分支

- GET/HEAD/POST/OPTIONS 对 `/search`（普通文件路径/fallback 405）、`/_nav`、`/_search`（GET 成功为 NDJSON 流：名称 `kind=file|dir`、内容行级 `kind="line"` 含 `text`/`href`/`locate`；无查询长度上限/无 `query_too_long`，400 仅 `empty_query`/`invalid_query`/`invalid_scope`；HEAD 成功为 NDJSON 头、错误为 400 JSON 头，均 `Content-Length: 0`）、`/_assets`、`/_format`、`/_archive` 与 fallback 的行为：框架 405（`Allow: GET,HEAD`、空 body、无安全/缓存头）与自有 405（`text/plain` + `no-store`/`nosniff`，或 HTML 错误页）差异。
- 400（坏百分号编码、NUL、反斜杠、坏归档路径、表单/JSON 体）、401（错误密码 JSON）、403（路径穿越）、404（缺失、文件带尾斜杠）、405、410（目录 zip 单次 token）、413（解锁请求体过大、文件夹打包超限）、422（系统格式化器失败 JSON）、500（导航时 root 不可读）。
- 响应头矩阵：页面/raw/下载/子资源/HTML 原字节文档/JSON/纯文本/资产 `immutable`/301 无 Cache-Control/303 设置交换/Content-Disposition ASCII+RFC5987+CRLF 与引号注入/Content-Length 与 HEAD 保留头。
- 压缩：gzip/br/identity/Vary、<32 字节小响应、图片不压缩、SVG 压缩例外、HEAD、错误页、主 origin HTML 与设置 origin。
- 文件夹打包始终可用（无 trust/safe 403）；HTML 不再 302 到第二 origin。

## 运行

```bash
node tests/run-feature.mjs SEC-08
cargo test --test unit_security http::sec_08
```

规范：[`docs/features/security/http/SEC-08.md`](../../../../../docs/features/security/http/SEC-08.md)。
