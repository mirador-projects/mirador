# PLG-04 插件开关、作用域、设置页卡片与诊断

- 规范：[`docs/features/plugins/host/PLG-04.md`](../../../../../docs/features/plugins/host/PLG-04.md)
- 运行：`cargo test --test unit_plugins plg_04`、`node tests/run-feature.mjs PLG-04`

## 夹具内容

`root/` 提供 `demo.rs`、`data.json`、`demo.md`、`pixel.png`：用于观察格式化入口与
内置页面功能（源码/高亮、JSON 格式化、Markdown 渲染、媒体预览）在保存/重启前后的变化。
单实例与 A/B 单元配置、全局 `plugins.toml`、假工具、外部 manifest 均在测试临时目录生成。

## 覆盖分支

- 运行单元 `settings.toml [plugins]` 只控制格式化器（Prettier/系统工具/外部 manifest）开关，保存并重启后生效；A/B 单元互不影响。
- 旧 `ext-*` 覆盖（`ext-markdown`/`ext-media`/`ext-appearance` 等）被忽略，不产生记录/卡片/诊断，内置功能始终启用。
- 设置页插件区：核心能力（6 项只读）+ 格式化器（Prettier/系统工具/外部 manifest）两组；摘要副标题「核心能力与可选格式化器」；无「内容与预览」「界面与工具」插件分组与 12 张 `ext-*` 卡片/帮助。
- 核心记录不可关闭（始终启用 + 诊断）；格式化器卡片状态/原因/告警、依赖 chips、`?` 帮助、插件目录与清单诊断结构。
- 共享 `plugins.toml` 的旧 `[plugins]` 表不再生效：读取时静默忽略、不产生诊断
  （运行单元设置页也不显示旧表诊断）；不参与宿主组合，运行不重写该文件，下次全局保存后该表被清理。
  全局设置页只编辑格式化器路径/上传上限，不显示插件开关。
- 运行单元 `settings.toml [plugins]` 的显式 overrides 仍生效（A/B 单元隔离）；共享 `formatter_paths` 仍生效。
- 设置页 in-place 保存后卡片状态/依赖状态与主进程行为滞后到重启（已知现状）。
- 设置进程与主进程 PATH 不同导致系统工具卡片可用性与主进程实际能力不一致（已知现状）。
- `--from` 继承运行单元 `[plugins]` 格式化器开关但不复制全局 `formatter_paths`；开关保存后需重启生效。
