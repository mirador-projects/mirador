# RUN-06 · 监听绑定、端口规则与启动校验顺序

夹具 root 含 `hello.md` 与 `page.html`，`page.html` 用于验证 HTML 在主 origin 直接交付。监听端口、占用端口、自签证书与临时配置目录在测试中动态生成。

## 覆盖内容

- 固定空闲端口监听，请求端口写入运行记录与 banner；`--port 0` 被拒绝（退出 2、文案「监听端口必须是 1–65535 的整数」、不写 settings、不产生运行记录）；不再有自动分配端口。唯一监听器，无 HTML 第二 origin（默认 8000 与端口边界由 RUN-06 单元及 RUN-01/RUN-03 集成覆盖）。
- 主端口被占用直接报错；主端口 +1 被占用不影响启动；记录不含 `html_port`，banner 无 html/safe/trust/security 行。
- HTML/XHTML 在主 origin 直接返回原文（200，无重定向）；不再有未信任/安全模式分支。
- TLS 下主 origin 使用 `https`；HTML 经 HTTPS 直接交付。
- `0.0.0.0` 解析本机非回环 IPv4 写入 banner/运行记录/`instances`，实际经 IPv4 与回环均可访问，链接与记录不出现 `0.0.0.0`；网络暴露警告为 `listening on all interfaces …`；多根 banner、多根 `0.0.0.0` 与 `::` 由 RUN-11 集成覆盖。
- 无可用 IPv4 的选择器/错误文案由 RUN-06 单元覆盖；真实无 IPv4 主机的二进制路径需要隔离网络命名空间，记为已知边界（见规范）。
- 启动校验顺序与副作用：无效 root/限制/TLS 不写 `settings.toml`、不产生 `trust.toml`；端口冲突发生在配置写入之后、运行记录写入之前。

## 运行

```bash
node tests/run-feature.mjs RUN-06
cargo test --test unit_runtime run_06_listen_ports
```

规范：[`docs/features/runtime/cli/RUN-06.md`](../../../../../docs/features/runtime/cli/RUN-06.md)。
