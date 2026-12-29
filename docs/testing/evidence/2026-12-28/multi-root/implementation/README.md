# 多根模式实现后证据（2026-12-28）

本目录收集多根模式 P1–P4 实现完成后的界面视觉证据；行为由单元/集成断言与全量验收覆盖，
后端与 CLI 证据见报告 [`2026-12-28-multi-root.md`](../../../../reports/2026-12-28-multi-root.md)
与 `.logs/run-all.log`、`/tmp` 下的定向命令输出（不进入仓库）。

| 子目录 | 范围 | 状态/说明 |
|---|---|---|
| [`ui-13/`](ui-13/) | P3 目录选择页（UI-13） | 16 张真实 Chrome 截图（2/3/4/6 根、浅/深/苔绿、hover/focus tooltip、外观浮层、1920/1024/768/844 横屏/390/320/深色移动端/移动端整页滚动），在最终 `web/dist`（20:26:22）与 release（20:27:41）上重拍；说明见 [`ui-13/README.md`](ui-13/README.md)。 |
| [`set-11/`](set-11/) | P4 设置页根列表编辑器与多根运行状态（SET-11） | 7 张真实 Chrome 截图（单根/多根编辑器、重名错误、确认弹窗根列表、多根运行状态、仅改名待重启、移动端），说明见 [`set-11/README.md`](set-11/README.md)。 |
| [`cli-http-evidence.md`](cli-http-evidence.md) | P1/P2 CLI、迁移与路由 | 真实 release 命令输出：迁移预览/`--write`/幂等与保留注释/`[plugins]`、旧 `root` 启动失败且不改文件、选择页/301/根前缀/根作用域 `_nav`/`_archive`/未知根 404 的 HTTP 结果。 |

设计阶段证据（用户已审核，非实现后截图）：

- [`../prototype/`](../prototype/)：选择页与设置页根列表原型截图（含 06 双 tooltip 静态合成说明）与 README。
- [`../copy-checklist.md`](../copy-checklist.md)：界面/CLI 文案逐项清单。
- [`../architecture-plan.md`](../architecture-plan.md)：实现前架构方案（P1–P4 与测试映射）。

验证环境：macOS 27.2.1、Rust 1.101.0、Node v22.22.3、Google Chrome 159.0.8154.113；
真实 release 二进制 + 真实配置目录 + 真实 HTTP/PTY/Chrome，临时根目录与随机端口，不写仓库。
