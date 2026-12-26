# PLG-04 插件开关、作用域、设置页卡片与诊断

- 规范：[`docs/features/plugins/host/PLG-04.md`](../../../../../docs/features/plugins/host/PLG-04.md)
- 运行：`cargo test --test unit_plugins plg_04`、`node tests/run-feature.mjs PLG-04`

## 夹具内容

`root/` 提供 `demo.rs`、`data.json`、`demo.md`、`pixel.png`、`plain.txt`：用于观察高亮、格式化入口、
Markdown 渲染和正文搜索在开关保存/重启前后的变化。单实例与 A/B 单元配置、全局 `plugins.toml`、
假工具与 manifest 均在测试临时目录生成。

## 覆盖分支

- 运行单元 `settings.toml [plugins]` 开关写入与重启生效；A/B 单元互不影响。
- 核心插件不可关闭（始终启用 + 诊断）；系统工具、manifest 卡片、状态/原因/alert、依赖 chips、`?` 帮助、插件目录与清单诊断结构。
- 全局 `plugins.toml` 的 `[plugins]` 目前只被读取保留、不参与宿主组合（已知现状）；全局设置页只编辑路径/上传上限。
- 设置页 in-place 保存后卡片状态/依赖状态与主进程行为滞后到重启（已知现状）。
- 设置进程与主进程 PATH 不同导致系统工具卡片可用性与主进程实际能力不一致（已知现状）。
- `--from` 继承运行单元 `[plugins]` 开关但不复制全局 `formatter_paths`；开关保存后需重启生效。
