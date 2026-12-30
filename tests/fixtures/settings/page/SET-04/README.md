# SET-04 · 设置链接交换、会话 Cookie 与 lock/ping

本夹具只提供最小可浏览 root（`doc.md`、`notes.txt`）。链接、会话 Cookie、运行记录与
过期时间都由集成场景在临时 `MIRADOR_CONFIG_DIR` 下通过真实二进制生成，夹具不保存
动态运行状态或令牌。

## 覆盖分支

- `GET /settings?__mirador=settings&access=<token>` → 303 到干净 URL；Cookie 名
  `mirador_settings_session_<hash>`、`Path=/settings`、`HttpOnly`、`SameSite=Strict`，
  HTTP 下不带 `Secure`，`Referrer-Policy: no-referrer`。
- 链接 TTL 内可重复打开；新链接替换旧链接后旧 access 与旧会话都失效。
- 错误 access、过期 access（临时改写 `settings-link.toml` 的 `expires_unix`）、无 Cookie
  访问的 404 结束页与运行单元/全局文案；`?ping=1` 的 200/404 与 `text/plain`。
- `/settings/lock`：无 Cookie 204、非 POST 405、150ms 内忽略、空闲后 300ms 延迟删除会话。
- 前端 `pagehide`/`sendBeacon` 离开锁定、reload 保留会话、`pageshow persisted` 触发 reload、
  会话到期计时 UI、保存成功/失败与取消、校验失败后离开的会话锁定：`keepUnlocked` 只在真正提交保存请求期间为真；取消确认、客户端校验失败或服务端保存错误后离开页面会锁定会话。

## 动态内容

- 每个场景用夹具 `root/` 启动真实运行单元，再 `mirador settings-link <名字>` 生成链接。
- 过期链接通过临时配置目录里的 `instances/<名字>/settings-link.toml` 写入过去的
  `expires_unix` 生成，不改仓库夹具。
- 浏览器会话与 Node 会话是两份独立 Cookie；lock 断言通过浏览器再次访问干净 URL 验证。

## 运行

```bash
node tests/run-feature.mjs SET-04
cargo test --test unit_settings set_04
```

规范：[`docs/features/settings/page/SET-04.md`](../../../../../docs/features/settings/page/SET-04.md)。
