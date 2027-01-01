# PLG-03 系统工具探测、外部 manifest 与插件目录

- 规范：[`docs/features/plugins/host/PLG-03.md`](../../../../../docs/features/plugins/host/PLG-03.md)
- 运行：`cargo test --test unit_plugins plg_03`、`node tests/run-feature.mjs PLG-03`

## 夹具内容

`root/` 提供 `demo.rs`、`data.json`、`demo.toml` 与 `demo.lua` 作为探测结果的目标文件（`relfmt`/`upper` manifest 分别声明 `toml`/`lua` 扩展名，家族映射为 `toml`/`lua`，因此源页暴露 provider 与 `data-format-family`；未知家族 manifest 仍可经 `/_format` 按 provider id 调用，但不会出现在源页候选/入口中）。
可执行假工具（`rustfmt`、`biome`、`shfmt`、`fakefmt`、`relfmt` 等）、`plugins/` 目录下的 manifest
与 `plugins.toml` 都在测试临时目录生成，测试设置受控 PATH，不依赖本机安装的可选工具。

## 覆盖分支

- `SYSTEM_TOOLS` 10 个规格 / 9 个 command、扩展名与顺序、`is_supported_system_tool` 白名单。
- 可执行路径解析：配置绝对路径优先于 PATH；相对/不存在/不可执行路径回退 PATH；PATH 中非可执行文件被忽略；缺失工具进入 Unavailable。
- 插件目录：可执行文件同级 `plugins/` 与配置目录 `plugins/` 去重；`.toml`/`.TOML` 大小写；文件排序；坏 TOML、API 版本不匹配、非法 id、重复 id、空扩展、空 `file_names` 的诊断与跳过。
- manifest：相对命令相对清单目录解析、裸命令回退 PATH、绝对命令；多扩展名/文件名规范化；`timeout_ms` 默认 5000 与 100–60000 clamp。
- 执行契约：`{filename}` 只替换 basename、`env_clear` 后仅保留 PATH/HOME/NO_COLOR/TERM/CLICOLOR 与工具环境（`TOMBI_OFFLINE`）、rustfmt edition 2024→2021 回退。
