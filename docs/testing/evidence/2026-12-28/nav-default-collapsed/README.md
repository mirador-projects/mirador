# 导航岛目录默认收起：证据索引（2026-12-28）

范围：导航岛目录**不再默认展开**——打开导航时所有目录收起（不自动展开当前路径祖先或当前目录自身）；
展开状态只是当前文档的一次性会话状态：手动展开/收起后，只要不刷新页面（含应用壳客户端换页）就保持不变；
整页刷新后全部收起。不读写 `localStorage`，旧的 `mirador-nav-expanded` 键（及多根命名空间键）被忽略。
规范见 [`BRW-08.md`](../../../../features/browse/nav/BRW-08.md)、[`BRW-09.md`](../../../../features/browse/directory/BRW-09.md)、
[`UI-06.md`](../../../../features/ui/interaction/UI-06.md)；报告见
[`docs/testing/reports/2026-12-28-nav-default-collapsed.md`](../../../reports/2026-12-28-nav-default-collapsed.md)。

| 产物 | 路径 | 说明 |
|---|---|---|
| 开发前原型 | [`prototype/README.md`](prototype/README.md) | 3 张原型图（默认全收起、手动展开当前目录后高亮、移动端默认收起）；基于真实页面 DOM 模拟，非实现后截图。 |
| 实现后截图 | [`implementation/README.md`](implementation/README.md) | 5 张真实页面截图（无 DOM 注入）：默认全收起、手动展开后 active、移动端默认收起、SPA 换页保持展开、整页刷新后收起。 |
| 文案 | —— | 无文案变化（未新增/修改/删除任何界面文案）；无需文案清单。 |

验证环境：macOS 27.2.1、Rust 1.101.0、Node v22.22.3、Google Chrome 159.0.8154.113；真实 release 二进制 +
真实配置目录 + 真实 HTTP/Chrome，临时根目录与随机端口，不写仓库。全量验收见报告。
