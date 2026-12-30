# SEC-10 · 多根前缀路由、根名解析与跨根隔离

夹具提供多根路由与跨根边界所需的最小内容：`doc.md`（含根相对/相对 Markdown 链接、图片与原始 HTML 边界）、`sub/child.md`、`secret.txt` 与 `pic.png`。多根配置、跨根目录、越界符号链接、加密归档与共享物理目录都在单元/集成测试的临时目录中动态生成并清理，不把第二根、链接或归档写进仓库。

## 覆盖内容

- 入口：多根 `/` 独立选择页；`/<name>` 301 保留 query；`/<name>/...` 根内页面（`rel` 根内相对）；未知首段根 404 无根导航；根名按解码后的首段精确比较（中文、空格、`-_.`、大小写与不归一化）；保留名拒绝。
- 安全边界：根内 `..`/编码 `..` 越界 403、顶层 `..` 不落到任一根（404）；跨根 symlink/路径不可读且不泄漏字节；`%5C`/`%00`/非法 UTF-8 400；单根完全不解析根名。
- 端点：多根 origin 级 `/_nav`、`/_archive`、`/_search` 404（`/_search` 与 `/_nav` 的非 GET/HEAD 为框架 405）；`/<name>/_nav`、`/<name>/_archive`、`/<name>/_search` 根作用域；真实文件/目录与 marker 的优先级；`/_assets`、`/_format` 始终 origin 级。
- 状态隔离：Markdown 缓存按 (根名, 物理路径) 隔离（同一物理目录双挂载各自前缀正确）；folder zip/offline 一次性 token 绑定根名 + rel，跨根使用 410 且不消耗原 token；归档解锁授权按根隔离（同 Cookie 在根 A 解锁同一物理归档，根 B 仍要求密码）；Referer/cancel/redirect 带根前缀。
- 页面 API：`X-Mirador-Page` 对 `/` 返回 `{kind:"document"}` + `mirador_shell_bypass` Cookie；根页面 payload 的 `rootName/rootPrefix/rootHome/multiRoot/navApi`（无 `homeHref`）与 301 重定向；错误页无根导航，根内错误页首页/fallback 指向根首页并显示 `#roots-back`，未知根错误页首页 `/` 且无 `#roots-back`。

## 动态生成与临时目录

- 第二根、共享物理目录双挂载、越界兄弟目录、根外 symlink、`_nav`/`_archive` 真实文件与真实目录在临时目录生成；加密 ZIP（密码 `secret`，条目 `secret.txt`）在单元测试用 `zip` 写加密条目，集成测试用本域 helper 现场写出真实 ZipCrypto 归档到临时根（不引用其他功能点夹具），结束后清理。
- 单元测试的夹具与请求 helper 拆在同目录 `tests/unit/security/boundary/_sec_10_support.rs`（`_` 前缀 helper），使 `sec_10_multi_root_boundary.rs` 保持 ≤1500 行；集成场景的动态目录/链接/归档 helper 位于 `tests/integration/security/_boundary-10.mjs`。
- 根级与嵌套加密归档（`encrypted.zip`、`sub/encrypted.zip`）用于校验根作用域取消/重定向/Referer；`zipdir/` 与 `sub/` 用于 folder zip token 跨根绑定。

## 运行

```bash
cargo test --test unit_security sec_10
node tests/run-feature.mjs SEC-10 --jobs 1
```

规范：[`docs/features/security/boundary/SEC-10.md`](../../../../../docs/features/security/boundary/SEC-10.md)。
