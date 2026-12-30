# 证据：移除设置页「已保存待重启」卡与旧语义审计

日期：2026-12-30

## 文件

- [`prototype/README.md`](prototype/README.md)：移除前/后的原型（当前带待重启卡 vs 拟议只保留运行状态）。
- `prototype/01-current-with-pending.png`、`prototype/02-proposed-without-pending-card.png`：开发前原型。
- [`implementation/01-runtime-card-after-removal.png`](implementation/01-runtime-card-after-removal.png)：实现后真实页面（保存新端口但不重启，页面不再出现待重启卡）。
- [`copy-checklist.md`](copy-checklist.md)：仅删除「已保存待重启」区块，无新增文案。

## 实现后验证

- 真实 Chrome 打开设置页，先保存新监听端口但不重启：`pendingCopy=false`、`savedIds=0`，运行状态卡仍显示实际运行端口与根目录（`implementation/01-runtime-card-after-removal.png`，脚本输出见报告）。
- 定向：`node tests/run-feature.mjs SET-05 SET-11 SET-08 --jobs 1` → 257 passed / 0 failed；`cargo test --test unit_settings` → 79 passed / 1 ignored。
- 全量：`bash tests/run-all.sh` → `ALL LOCAL CHECKS PASSED`（`EXIT:0`）；Rust 626 passed / 0 failed / 1 ignored；93 features / 10444 assertions；分支行 1612；源码契约 67；文档链接 2595；生产 195 / 测试 289 / 生产函数 2384，超限 0。详见 [`../../../reports/2026-12-30-settings-pending-removal.md`](../../../reports/2026-12-30-settings-pending-removal.md)。

## 旧设计语义审计

审计结果、保留项与两处遗留（自动端口回显、host「当前命令行值」文案）见报告。本次只移除待重启卡，没有改动确认弹窗“已修改/修改清单”和 TLS/根目录/全局设置的保存后说明。
