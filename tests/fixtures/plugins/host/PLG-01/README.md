# PLG-01 插件宿主组合、依赖、Effect 回滚与状态机

- 规范：[`docs/features/plugins/host/PLG-01.md`](../../../../../docs/features/plugins/host/PLG-01.md)
- 运行：`cargo test --test unit_plugins plg_01`、`node tests/run-feature.mjs PLG-01`

## 夹具内容

`root/` 是可直接作为 `--root` 启动的最小站点：`data.json`、`demo.md`、`demo.rs`、`note.html`、`plain.txt`。
夹具只提供被插件开关影响的内容文件；系统工具、外部 manifest、禁用/核心 override 配置都在
临时配置目录生成，不依赖本机安装的格式化器。

## 覆盖分支

- 内置组合：7 个核心 + 8 个 `ext-*` + 2 个 Prettier provider 的顺序、类型、provides/requires 与 Active 状态。
- 覆盖：禁用 `ext-markdown`/`ext-source`/`ext-html` 后 `ext-export`/`ext-highlight` 进入 Blocked 及原因；核心 `core-fs` 关闭请求被忽略并产生诊断，仍为 Active。
- 校验：缺失命令的 manifest 与缺失可执行文件的系统工具进入 Unavailable；禁用插件进入 Disabled；provider 不注册。
- Effect：`Context::register_*` / `revert` / `extend` 的逐项回滚、`format` 与会话能力清除、快照回滚语义。
- 集成：真实二进制加载 fake PATH、manifest 与 `settings.toml` 覆盖后，设置页状态/原因/诊断与页面行为一致。
