# RUN-07 · settings-link 运行单元链接

夹具 root 含 `doc.md` 与 `notes.txt`。运行单元、设置进程、链接文件、会话 Cookie 与第二个运行单元均在临时配置目录动态生成。

## 覆盖内容

- 不存在/未运行的运行单元报错；无效名字同样找不到实例。
- 链接输出格式、10 分钟 TTL、哈希落盘（0600，不保存明文 token）、`settings_origin`/`settings_port` 写回。
- 重复打开链接、会话 Cookie 属性、设置页独立外壳与运行单元名隔离。
- 重新生成链接替换旧设置进程与旧链接；旧会话失效。
- 配置隔离：两个运行单元的链接、设置进程 origin 与会话互不通用。
- 过期链接被拒绝并清理链接文件（设置进程启动 TTL 的 600 秒自然关闭不在自动化内，属真实时长边界）。
- 失败路径：旧设置进程 3 秒未退出、设置进程经 ready 文件报告 `ERROR:`、设置进程在写 ready 前/写 ready 失败时退出（ready 路径被目录占用）均使 `settings-link` 非 0 退出；提前退出/ready 失败后不残留链接、设置 origin 或 `.toml.tmp`（`SettingsStartupCleanup` + `write_ready_error` 清理）；等待 ready 的 5 秒超时分支未自动化。

## 运行

```bash
node tests/run-feature.mjs RUN-07
cargo test --test unit_runtime run_07_settings_link
```

规范：[`docs/features/runtime/ops/RUN-07.md`](../../../../../docs/features/runtime/ops/RUN-07.md)。
