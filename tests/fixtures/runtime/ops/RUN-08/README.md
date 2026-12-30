# RUN-08 · settings-link --global 与全局设置进程

夹具 root 含 `doc.md`。全局配置目录 `global-settings/`、运行中的运行单元与全局设置进程均在临时配置目录动态生成。

## 覆盖内容

- 无需运行单元即可生成全局链接；`name + --global` 与缺少 name 的参数拒绝。
- 全局设置进程启动、链接输出、会话 Cookie、独立设置页（无运行单元字段）与浏览器挂载。
- 全局页不包含 Trust 列表、Trust 字段或 `trust_revision`，全局进程不创建也不修改 `trust.toml`。
- `instances` 与 `--json` 不列出 global，也不生成 `run/<code>.toml`。
- 重新生成全局链接替换旧进程、旧链接与旧会话；保存停止文件后进程退出并清理链接与锁。
- 过期全局链接被拒绝并移除，既有会话随之失效；错误 token 与无会话访问均提示 `--global`。
- 全局设置进程与运行单元设置进程的链接/会话互相隔离。
- LAN 全局设置页：`--host 0.0.0.0` 输出本机非回环 IPv4 链接、可经 IPv4 打开/换取会话、带设置页网络警告，停止文件退出并清理链接/锁；默认仍为 `127.0.0.1`。

## 运行

```bash
node tests/run-feature.mjs RUN-08
cargo test --test unit_runtime run_08_global_settings
```

规范：[`docs/features/runtime/ops/RUN-08.md`](../../../../../docs/features/runtime/ops/RUN-08.md)。
