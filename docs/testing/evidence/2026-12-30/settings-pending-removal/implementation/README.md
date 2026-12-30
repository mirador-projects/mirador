# 实现后截图：运行状态卡不再显示已保存待重启（2026-12-30）

![实现后：仅运行状态](01-runtime-card-after-removal.png)

真实二进制 + 真实 Chrome（1440×900）：先保存一个新的监听端口（仅保存、不重启），重新打开设置页；页面不再出现「已保存待重启」或 `settings-saved-*`，只显示运行中的监听端口与根目录。DOM 检查输出：`pendingCopy=false`、`savedIds=0`。
