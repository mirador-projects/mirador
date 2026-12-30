# RUN-07 · settings-link 运行单元链接

夹具 root 含 `doc.md` 与 `notes.txt`。运行单元、设置进程、链接文件、会话 Cookie 与第二个运行单元均在临时配置目录动态生成。

## 覆盖内容

- 不存在单元/无效名字报错；已配置但停止的单元（有可解析 `settings.toml`、无在线实例）可打开设置页。
- 链接输出格式、10 分钟 TTL、哈希落盘（0600，不保存明文 token）、`settings_origin`/`settings_port` 写回。
- 重复打开链接、会话 Cookie 属性、设置页独立外壳与运行单元名隔离。
- 重新生成链接替换旧设置进程与旧链接；旧会话失效。
- 配置隔离：两个运行单元的链接、设置进程 origin 与会话互不通用。
- LAN 设置页：`--host 0.0.0.0` 绑定所有 IPv4 网卡，链接/`settings_origin`/`instances` 使用本机非回环 IPv4，可经 IPv4 实际打开并带网络暴露警告；`--host <本机 IPv4>` 按原值绑定/输出；未分配地址绑定失败；默认仍为 `127.0.0.1`。
- 停止态设置页：打开显示红点 `未运行` + 文件根目录 + 仅 `保存`（无 `保存并重启`、无「当前监听」）；保存可重复；停止后旧页面提交「保存并重启」只保存配置、不写重启请求、不重启新实例并按流程撤销链接结束设置页；手动启动新实例后刷新整页变 `运行中`（绿点）+ `保存并重启`，`restart_code` 指向新 code。
- 过期链接被拒绝并清理链接文件（设置进程启动 TTL 的 600 秒自然关闭不在自动化内，属真实时长边界）。
- 失败路径：旧设置进程 3 秒未退出、停止态配置损坏/旧 `root` 经 ready 文件报告 `ERROR:`、设置进程在写 ready 前/写 ready 失败时退出（ready 路径被目录占用）均使 `settings-link` 非 0 退出；提前退出/ready 失败后不残留链接、设置 origin 或 `.toml.tmp`（`SettingsStartupCleanup` + `write_ready_error` 清理）；等待 ready 的 5 秒超时分支未自动化。
- 无可用 IPv4 时父进程预检在停止旧设置进程/生成链接前失败；选择器与错误文案由 RUN-06 单元覆盖，真实无 IPv4 主机路径见规范已知边界。

## 运行

```bash
node tests/run-feature.mjs RUN-07
cargo test --test unit_runtime run_07_settings_link
```

规范：[`docs/features/runtime/ops/RUN-07.md`](../../../../../docs/features/runtime/ops/RUN-07.md)。
