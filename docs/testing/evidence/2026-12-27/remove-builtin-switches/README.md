# 内置功能固定启用、仅保留格式化器可选开关：实现证据（2026-12-27）

本目录是真实实现后的浏览器截图（`target/release/mirador` + headless Chrome，1440×900/1100）；目标状态原型见 [`../plugin-switch-removal-prototype/`](../plugin-switch-removal-prototype/)。

- `01-settings-two-groups.png`：设置页「插件与能力」展开后的实际状态：只有「核心能力」（6 项只读）与「格式化器」（11 项，含 2 个 Prettier + 系统工具/外部工具）两个嵌套分组，摘要副标题为「核心能力与可选格式化器」；没有「内容与预览」「界面与工具」插件分组与 12 个 `ext-*` 卡片；顶层运行设置分组「内容与预览」仍保留。
- `02-source-page-global-media-viewer.png`：源码页 `/tests/fixtures/media/preview/MED-03/root/readme.md?raw=1`（`data-page="source"`，`data-islands` 不含 `media`）从全站导航点击 `d-extreme.png` 打开媒体查看器；URL 不变、导航关闭、`hosts=1`、`window.__miradorIslands.errors=[]`。媒体查看器是启动时初始化的全局服务，不再是页面岛，也不再需要临时挂载/换页销毁。
- `03-directory-no-media-island-in-manifest.png`：`/assets/file-icons/` 目录页 `data-islands="appearance nav dirrows dirzip more totop scrollbar"`（不含 `media`），启动后 `.media-viewer-host` 已存在（1 个），`errors=[]`。

复现：在仓库根启动 `./target/release/mirador run <单元> --root "$PWD" --port <端口>`，用设置页链接查看插件区；或运行 `node tests/run-feature.mjs PLG-01 PLG-02 PLG-04 UI-12 MED-02 MED-03 BRW-07 BRW-08 --jobs 1`。相关规范：[`PLG-01`](../../../../../docs/features/plugins/host/PLG-01.md)、[`PLG-02`](../../../../../docs/features/plugins/host/PLG-02.md)、[`PLG-04`](../../../../../docs/features/plugins/host/PLG-04.md)、[`MED-02`](../../../../../docs/features/media/preview/MED-02.md)；验收报告：[`2026-12-27-remove-builtin-switches.md`](../../../reports/2026-12-27-remove-builtin-switches.md)。
