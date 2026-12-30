# RUN-04 · --from 复制运行单元与托管 TLS

夹具 root 含 `hello.md` 与 `page.html`，用于验证复制后的运行单元可正常服务（同源复制分支直接请求夹具 `page.html` 验证 HTML 在主 origin 直接交付）。自签证书、源/目标运行单元、外部证书目录、符号链接别名、多根源配置与失败残留（含旧格式/损坏/非法根源配置）均在临时目录动态生成。

## 覆盖内容

- `--from` 复制源 `settings.toml` 并叠加显式 CLI；`[plugins]` 格式化器开关（`format-prettier = false`）继承。
- 多根源 + 托管 TLS：`--from` 保留源 `[roots]` 声明顺序并改写 TLS 路径到目标 `tls/`；显式多根 `--root` 整体替换并保持新顺序。
- 不写 `trust.toml`，settings 与运行记录不含旧 `safe`/`html_port`/`trusted`/`security_level` 字段；目标主 origin 直接返回 HTML 原文（200，无重定向）。
- 托管 TLS（位于源单元 `tls/` 内）复制文件并把路径改写为目标单元路径，目标可 HTTPS 启动。
- 外部 TLS 路径不复制、保持原路径。
- 非规范路径（`/var` 与 `/private/var`、符号链接别名）：仅词法上位于源 `tls/` 下的路径被视为托管，别名/非规范拼写按外部路径保留。
- 目标已存在、源不存在、源=目标、无效源名；复制失败后目标目录残留 `run.lock`（不写 `settings.toml`）。
- 源配置为旧顶层 `root`、损坏 TOML、`[roots]` 结构错误或已存根路径不存在：副本先写入目标 `settings.toml` 再严格加载/校验失败；目标保留复制字节与 `run.lock`、无 `.bak`、无运行记录，且无法再用 `--from` 重试（D14）。

## 运行

```bash
node tests/run-feature.mjs RUN-04
cargo test --test unit_runtime run_04_from_copy
```

规范：[`docs/features/runtime/cli/RUN-04.md`](../../../../../docs/features/runtime/cli/RUN-04.md)。
