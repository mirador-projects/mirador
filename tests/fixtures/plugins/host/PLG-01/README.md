# PLG-01 插件宿主组合、依赖、Effect 回滚与状态机

- 规范：[`docs/features/plugins/host/PLG-01.md`](../../../../../docs/features/plugins/host/PLG-01.md)
- 运行：`cargo test --test unit_plugins plg_01`、`node tests/run-feature.mjs PLG-01`

## 夹具内容

`root/` 是可直接作为 `--root` 启动的最小站点：`data.json`、`demo.md`、`demo.rs`、`note.html`。
夹具只提供格式化器与页面行为样例；系统工具、外部 manifest、禁用/核心 override 配置都在临时配置目录生成，不依赖本机安装的格式化器。

## 覆盖分支

- 内置组合：6 个核心记录 + 2 个 Prettier 插件（`format-prettier`、`format-prettier-java`）的顺序、类型、provides/requires、Active 状态与 19 个 format provider。
- 覆盖：格式化器禁用进入 Disabled（原因「插件配置中已关闭」）；核心 `core-fs` 关闭请求被忽略并产生诊断，仍为 Active；已移除的 `ext-*` 覆盖被静默忽略、不产生记录。
- 校验：缺失命令的 manifest 与缺失可执行文件的系统工具进入 Unavailable；不注册 provider。
- Effect：`Context::register_format_provider` / `revert` / `extend` 的逐项回滚、`format` 与 `format:<plugin>` 能力清除、快照回滚语义。
- 组合 seam（单元）：`PluginHost::compose_for_test` 注入自定义 `Plugin` 覆盖缺失 `requires` 能力 → `Blocked`、`activate` 返回错误 → `Failed` 且 provider/能力/诊断整体回滚并阻塞后续依赖者、依赖顺序正确时的能力发布与 provider 注册、核心插件 `false` 覆盖诊断；生产不调用该 seam。
- 集成：真实二进制加载 fake PATH、manifest 与 `settings.toml` 覆盖后，设置页状态/原因/诊断与格式化行为一致。
