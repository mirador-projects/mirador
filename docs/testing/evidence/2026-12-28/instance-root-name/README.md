# 顶栏「实例信息」增加「目录」行：证据索引（2026-12-28）

范围：主站顶栏「实例信息」浮层（信息图标）在「运行单元」行后新增「目录」行，显示当前页面所在根的名称；
用户确认标签为「目录」（不叫「当前根」）。规范见 [`docs/features/ui/shell/UI-01.md`](../../../../features/ui/shell/UI-01.md)，
报告见 [`docs/testing/reports/2026-12-28-instance-info-directory.md`](../../../reports/2026-12-28-instance-info-directory.md)。

| 产物 | 路径 | 说明 |
|---|---|---|
| 文案清单（已确认） | [`copy-checklist.md`](copy-checklist.md) | 新增一行 `目录`；取值规则与不改动项。 |
| 开发前原型（已确认） | [`prototype/README.md`](prototype/README.md) | 6 张原型图（多根、单根 `default`、24 字符长名、深色、移动端、未知根无目录行）；通过真实页面 DOM 注入模拟，非实现后截图。 |
| 实现后截图 | [`implementation/README.md`](implementation/README.md) | 6 张真实页面截图（无 DOM 注入），在最终 release 与真实 `demo`/临时多根实例上拍摄。 |

验证环境：macOS 27.2.1、Rust 1.101.0、Node v22.22.3、Google Chrome 159.0.8154.113；真实 release 二进制 +
真实配置目录 + 真实 HTTP/Chrome，临时根目录与随机端口，不写仓库。全量验收见报告。
