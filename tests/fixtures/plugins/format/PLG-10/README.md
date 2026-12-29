# PLG-10 格式化输出、并发、超时与上传限制

- 规范：[`docs/features/plugins/format/PLG-10.md`](../../../../../docs/features/plugins/format/PLG-10.md)
- 运行：`cargo test --test unit_plugins plg_10`、`node tests/run-feature.mjs PLG-10`

## 夹具内容

`root/` 提供 `data.json`、`tiny.json`（≤8 字节，用于 `--max-preview 8` 下的源码入口）、`demo.rs` 与 `plain.txt`。假格式化器（输出超限、慢速占满并发）、临时运行单元配置、
全局 `plugins.toml` 与上传可执行文件均在测试临时目录生成。

## 覆盖分支

- CLI 校验：`format_max_output_bytes` > 0；`format_max_concurrency` 1–16；保存后重启生效。
- 运行期：输出超限 422、并发满 `busy`、超时；默认 32M/2，CLI/设置页写入 `settings.toml`。
- 全局上传：`format_max_upload_bytes` 默认 256M、>0；超限 413 且不写 `tools/`；同次保存调高上限后允许上传（假上传脚本带 `--version` 工具名以通过保存时身份校验）；写入 `plugins.toml` 并生成内容哈希工具文件；新路径 + 文件 400 且不写配置/工具。
- 边界区分：`--max-preview`、32 MiB 请求体、输出上限、上传上限互不替代；`--from` 继承开关但不继承全局工具路径。
