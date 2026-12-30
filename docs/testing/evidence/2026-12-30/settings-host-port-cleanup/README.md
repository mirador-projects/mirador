# 证据：运行单元取消自动端口 + 设置页监听范围单选组

日期：2026-12-30

## 文件

- [`copy-checklist.md`](copy-checklist.md)：用户确认的文案清单（端口范围/帮助/README、监听范围单选组/自定义输入/帮助/确认清单）。
- [`prototype/README.md`](prototype/README.md)、`prototype/01-host-radio-local.png`、`prototype/02-host-radio-custom.png`：实现前原型（三选一单选组 + 自定义地址条件输入）。
- `implementation/01-host-radio-local.png`：实现后初始状态（仅本机选中、自定义输入隐藏、端口帮助已更新）。
- `implementation/02-host-radio-custom-empty.png`：切到「自定义地址」后显示空输入并聚焦。
- `implementation/03-host-custom-empty-error.png`：空自定义提交被拦截，错误「监听地址不能为空」显示在输入框下方并聚焦，确认弹窗未打开。
- `implementation/04-host-confirm-custom.png`：确认弹窗修改清单显示「监听范围 / 自定义地址（192.168.1.20）」。
- `implementation/05-host-custom-saved.png`：保存并重载后仍为「自定义地址」选中并回填 `192.168.1.20`。
- `implementation/06-host-radio-open.png`：切到「对外开放」后自定义输入隐藏、`host` 写入 `0.0.0.0`。
- [`implementation/host-control-verification.txt`](implementation/host-control-verification.txt)：真实发布二进制 + 真实 Chrome 的 11 项交互/保存/重载验证输出（`HOST CONTROL VERIFICATION OK`）。

## 定向与全量结果

- 新增/调整单元：`unit_runtime` 90 passed、`unit_settings` 79 passed / 1 ignored；`cargo test --locked` 全部 Rust 测试 626 passed / 1 ignored。
- 定向集成（`--jobs 1`）：RUN-01 235、RUN-06 65、RUN-11 260、SET-01 52、SET-05 116、SET-07 79（含 17 条新增浏览器监听范围断言）、SET-08 75、SET-09 47、SET-11 66，FAIL=0。
- 端口替换回归：RUN-02 142、RUN-03 82、RUN-04 103、RUN-05 47、SET-02 43、SET-03 60、BRW-03 101、BRW-07 68、PLG-05 29、PLG-06 105、PLG-07 76、PLG-08 122、PLG-09 319、PLG-10 52，FAIL=0。
- 全量：`bash tests/run-all.sh` → `ALL LOCAL CHECKS PASSED`，`EXIT:0`；Rust 626 passed / 0 failed / 1 ignored；93 features / 10471 assertions；分支行 1618；源码契约 67；文档链接 2626；生产 196 / 测试 289 / 生产函数 2388，超限 0。
- 全量日志重定向时末尾 `ui/shell` 段（UI-01..05、UI-13）与汇总行因 runner 的 `process.exit` 截断未写入；单独复跑 `node tests/run-feature.mjs ui/shell --jobs 1` → 6 features / 294 assertions 全部通过（UI-01 70、UI-02 39、UI-03 30、UI-04 35、UI-05 45、UI-13 75）；其余 87 features / 10177 assertions 见全量日志，合计 93 features / 10471 assertions。
- 全量日志保留在 `.logs/run-all.log`（不入库，按仓库约定）。

## 覆盖要点

- 运行单元 `--port`：1/65535 接受；`0`/65536/负数/非数字由 clap 以 `ValueValidation` 拒绝（退出 2），错误含「监听端口必须是 1–65535 的整数」；`run --help` 含「监听端口（1–65535）」。
- 旧配置：`settings.toml` 的 `port = 0` 在未显式传 `--port` 时退出 1、报同一文案、原配置不变、不产生运行记录（RUN-11）；`port = "not-a-port"` 仍按非根字段容错告警丢弃；显式 `--port` 可覆盖已存 `0`（SET-01 TLS 用例）。
- 设置页端口：表单/服务端/客户端均拒绝 0，文案统一；端口帮助为「取值范围 1–65535（小于 1024 通常需要管理员权限）；0 不是有效端口。」；不再有 `startup_port`/`actual_port` 自动端口回显。
- 监听范围：默认仅本机、自定义输入隐藏；切自定义显示空输入并聚焦；空值报「监听地址不能为空」、聚焦输入、不弹确认、不写配置；输入后确认清单显示「自定义地址（192.168.1.20）」；确认保存写入 `host = "192.168.1.20"`；重载回显 `custom` + 输入值；切「对外开放」隐藏输入并写入 `0.0.0.0`；切回自定义清空预设并聚焦；切回仅本机保存写回 `host = "127.0.0.1"`。
- 错误回填/转义：自定义 host 含 `<script>`+空白时 400 重渲染为 `host_choice=custom` 选中 + 输入值实体编码；确认清单/基线与「已删除字段」判断只认 `host`（`host_choice` 被客户端忽略）。
- 设置页进程：仍由系统分配临时端口（`--host:0`），运行单元 `--port` 限制不涉及设置页进程；`settings-link --global` 仍独立于运行单元。

## 已知边界

- 设置页与运行单元的依赖关系本批未改：`settings-link <名字>` 仍要求该单元正在运行。是否支持停止态打开设置页见报告「设置页与运行单元的依赖」一节，待用户确认后另批实现。
- 浏览器验证脚本为本地一次性脚本（`.logs/verify-host.mjs`，不入库）；长期回归由 SET-05（HTML/HTTP）与 SET-07（真实浏览器）承担。
- 本机只检查了 `local`/`large-test`/`preview` 三个运行单元配置（8000/8010/8000），未发现 `port=0`；其他机器上的旧配置需自行检查/修改。
