# SEC-04 · 路径归一化、符号链接与特殊文件

夹具提供普通文件、子目录、带空格/中文文件名、`index.html` 与深层路径；符号链接（根内、根外、断链、循环）、FIFO、Unix socket、不可读目录与越界兄弟目录都在临时副本中动态生成，不把平台特殊文件写入仓库。

## 覆盖内容

- `resolve_path` 归一化、`..` 越界、根前缀兄弟目录、不存在路径、文件作父路径。
- 根内/根外符号链接、断链、循环链接、符号链接目录；根内链接可访问，越界 403 且不泄露字节。
- URL 只解码一次：空格/中文、编码 `%2F`、`%5C`、`%252e`、非法 UTF-8 与 NUL。
- 文件尾斜杠 404、目录缺尾斜杠 301 保留 query、真实 `index.html` 仍列目录。
- FIFO/socket 请求快速 404 不挂起；不可读目录 403；符号链接/特殊条目在目录列表与 nav 中一致显示为文件行/file 节点（链接目录不展开，lazy `dir=` 对 symlink 404）。

## 运行

```bash
node tests/run-feature.mjs SEC-04
cargo test --test unit_security sec_04
```

规范：[`docs/features/security/boundary/SEC-04.md`](../../../../../docs/features/security/boundary/SEC-04.md)。
