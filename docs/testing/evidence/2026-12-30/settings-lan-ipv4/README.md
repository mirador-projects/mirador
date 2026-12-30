# 证据：settings-link LAN 监听与 0.0.0.0 输出 IPv4

日期：2026-12-30

## 文件

- [`copy-checklist.md`](copy-checklist.md)：用户确认的文案清单（CLI 帮助/错误/警告）。
- [`manual-smoke.txt`](manual-smoke.txt)：真实发布二进制在临时目录、真实本机 IPv4 上的输出摘录（run / settings-link / instances / 实际 HTTP 访问）。

## 定向与全量结果

- 新增单元：`tests/unit/runtime/cli/run_06_listen_ports.rs` 5 项（IPv4 选择分层/默认路由/回退/仅回环失败、`0.0.0.0` 重写与非回环判定、共享错误文案）；`tests/unit/runtime/cli/run_01_cli_topology.rs` 增加 `settings-link --host` 解析与帮助断言。
- 定向集成（真实二进制 + 真实 HTTP + 真实设置进程 + 真实 PTY）：RUN-06 PASS=61、RUN-11 PASS=256、RUN-07 PASS=150、RUN-08 PASS=131、RUN-10 PASS=193，FAIL=0。
- 全量：`bash tests/run-all.sh` → `ALL LOCAL CHECKS PASSED`，`EXIT:0`；Rust 626 passed / 0 failed / 1 ignored；93 features / 10446 assertions；分支行 1612；源码契约 67；文档链接 2573；生产 195 / 测试 289 / 生产函数 2387，超限 0。
- 全量日志保留在 `.logs/run-all.log`（不入库，按仓库约定）；`/tmp` 中的验收摘录仅供本地复核。

## 覆盖要点

- `run --host 0.0.0.0`：banner、`main_origin`、`instances` 主地址、重复运行提示均为本机非回环 IPv4；banner 与记录不含 `0.0.0.0`；通过解析出的 IPv4 与回环均可访问；`settings.toml` 仍保存 `0.0.0.0`。
- `settings-link <unit> --host 0.0.0.0`：stdout 链接、ready、`settings_origin`、`instances` 设置页地址均为同一 IPv4；经 IPv4 打开返回 303 并加载页面；stderr 有网络暴露警告；指定本机 IPv4 按原值绑定/输出；未分配地址失败。
- `settings-link --global --host 0.0.0.0`：全局链接使用本机 IPv4，经 IPv4 打开/换取会话；停止文件退出并清理链接/锁。
- 默认缺省：`settings-link` 仍输出 `http://127.0.0.1:<port>`，无网络警告；`run` 默认仍 `127.0.0.1`。
- 警告文案：`run` 的 `0.0.0.0`/`::` 均为 `warning: listening on all interfaces …`；设置页 LAN 警告带 `plain HTTP` 提示。

## 无 IPv4 分支

- 真实二进制在“只有回环/没有 IPv4”主机上的失败路径未在本机自动化（需隔离网络命名空间）；`select_ipv4` 的分层/回退/仅回环返回 None、`NoIpv4` 共享错误文案由单元测试覆盖。`run` 在写配置/绑定前调用 `resolve_output_host`，`settings-link` 父进程在停止旧进程/生成链接前预检、子进程在生成链接前再次解析；两处使用同一模块。
- 报告中已列为已知边界；如需补真实二进制覆盖，可在 Linux CI 用隔离网络命名空间补场景。

## 页面/UI

本次没有新增或改动设置页/主站页面组件、布局、控件或样式，因此没有原型图或截图证据；仅新增/调整 CLI 帮助、错误与警告文案（见文案清单）并同步 Markdown 规范与 README。
