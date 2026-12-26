# ARC-05 · 加密压缩包、密码弹窗与解锁会话

`root/` 可直接作为 `--root` 启动。测试密码均为公开测试值：

| 夹具 | 加密方式 | 密码 | 说明 |
|---|---|---|---|
| `encrypted.zip` | ZipCrypto | `secret` | 仅 `secret.txt`（`secret payload`） |
| `encrypted-aes.zip` | AES-256 ZIP | `aes-pass` | `secret.md`（相对图片 `pic.png`）、`pic.png`、`docs/page.html` + `style.css`、`docs/note.txt` |
| `encrypted.7z` | 7z AES-256，文件头加密（`-mhe=on`） | `7z-pass` | 无密码时连条目列表都不可见 |
| `encrypted-data.7z` | 7z AES-256，仅数据加密（`-mhe=off`） | `7z-data-pass` | 文件头明文，仍先弹窗、不提前泄漏 |
| `partial-encrypted.zip` | ZipCrypto 部分加密 | `partial-pass` | `locked.txt` 加密；`plain.txt`、`docs/plain.md` 明文 |
| `plain-outer-encrypted.zip` | 外层明文 ZIP（`outer.txt`）+ 内层 `encrypted-aes.zip` | 内层 `aes-pass` | 外层不弹窗，进入内层才询问 |
| `double-encrypted.zip` | 外层 AES `outer-pass`；`inner.zip` AES `inner-pass`；`inner.7z` 头加密 `inner-7z-pass` | 见左 | 嵌套逐层询问 |
| `encrypted-multidisk.zip` | EOCD 磁盘号/中央目录起始盘改为 1 的 AES ZIP | — | 显示“暂不支持分卷压缩包”，不误报密码 |
| `encrypted-corrupt.zip` | 截断到 60% 的 AES ZIP | — | 显示“压缩包已损坏或不完整”，不误报密码 |

另有 `sample.zip`（明文归档零接触）、`plain.md`（真实文件）、`high-dict.tar.xz` 与 `garbage.7z`（解锁端点错误信封）。

## 覆盖内容

- 提示页：`<dialog open>`、`data-archive-unlock`、`/_archive?__mirador=archive` 表单、密码输入框 `type=password`/`maxlength=512`/`autocomplete=off`/`aria-required=true` 且无原生 `required`；挂载 `archive` 岛；不出现条目名/正文/密码。
- POST 契约：JSON `{status: ready|need|error}`、错误标题/消息/建议/layer/archive；空密码与超过 1024 字节的校验错误；原生表单成功 303、失败 200 重渲染；路径/查询字段校验与 64 KiB 请求体上限；多卷/损坏/高字典/垃圾包错误信封。
- 会话：不透明 64 位十六进制 `mirador_archive_unlock` Cookie，`Path=/; HttpOnly; SameSite=Lax`（HTTP 无 `Secure`，TLS 带 `; Secure`）；一次性 unlock pass、归档内 Referer 复用、刷新（`Cache-Control: max-age=0`）与直接重入撤销并清 Cookie；会话上限 32（单元）。
- 浏览器：模态弹窗与焦点、空密码内联错误、错误密码留弹窗且不改 URL/不泄漏条目、正确密码进入、归档内链接与图片子资源、刷新重问、嵌套逐层弹窗、取消返回父/外层、无 JS 原生表单。
- 加密 HTML/XHTML 与 Markdown 一样留在主 origin：解锁后带会话读取原字节（无 CSP/无外壳/无重定向），`?raw=1` 同源源码页；加密容器 `?download=1` 不需密码仍是原字节附件；加密目录打包使用同一会话；直接重入无 Referer 时重新询问且不泄漏内容。
- 方法/插件顺序：带 marker 的 GET 恒先返回 405；`ext-archive = false` 时 POST 404、GET marker 405，容器仅作为普通文件可达。
- 日志/配置：`--verbose` 日志含 `POST /_archive?__mirador=archive` 但不含密码/请求体；配置目录（profile、运行记录）扫描不含任何密码。密码不入 URL、HTML、JSON、Cookie 或缓存路径。

## 动态生成与临时目录

- 浏览器流程、无 JS 流程、TLS 服务器（自签证书放临时目录）、插件关闭配置（临时配置目录写入 `settings.toml`）、`--verbose` 日志探针密码（`log-probe-9f3c-secret`）均在集成场景动态生成并在结束时清理。
- 会话 30 分钟 TTL 由实现常量约束，自动化不等待 30 分钟；32 个会话上限在单元通过公共 `ArchiveUnlocks` API 覆盖。
- 加密二进制夹具从旧夹具按功能复制，不引用旧路径。

## 运行

```bash
node tests/run-feature.mjs ARC-05
cargo test --test unit_archives arc_05_encrypted_unlock
```

规范：[`docs/features/archives/browse/ARC-05.md`](../../../../../docs/features/archives/browse/ARC-05.md)。
