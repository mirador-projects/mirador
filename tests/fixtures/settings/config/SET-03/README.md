# SET-03 · plugins.toml 共享、诊断与 revision

本夹具提供最小可启动 root（`doc.md`、`script.js`、`data.json`），用于观察格式化器提供者与
工具配置效果。`plugins.toml`、`plugins.lock`、`tools/`、运行单元与全局设置进程都在临时
`MIRADOR_CONFIG_DIR` 下生成；工具可执行文件与上传内容由场景动态写入临时目录。

## 覆盖分支

- 缺省/缺失 `plugins.toml`、`formatter_paths` 未知工具诊断、空路径忽略且无诊断。
- 损坏 TOML、非 UTF-8、非法/0 上传上限回退默认值并产生诊断；合法路径 trim 与诊断顺序。
- `plugin_config_revision` 原始字节 SHA-256 与缺文件空 hash；`prepare_plugin_config_update`
  锁内 revision 校验、只暂存不落盘、commit 才写、失败/丢弃释放锁。
- 全局保存写入形状（`format_max_upload_bytes`、`[plugins]`、`[formatter_paths]`），
  `[plugins]` 映射被保留但不被宿主消费（宿主只消费传入的 overrides）。
- `formatter_paths` 与上传上限的共享/生效时机（宿主启动时读取；上传上限每次保存读取）。
- 内容寻址工具文件名 `tools/<command>-<sha256 前 12 位>`、0755 权限、同字节复用、旧文件保留。

## 运行

```bash
cargo test --test unit_settings config::set_03_plugins_shared_diagnostics_and_revision
node tests/run-feature.mjs SET-03
```

规范：[`docs/features/settings/config/SET-03.md`](../../../../../docs/features/settings/config/SET-03.md)。
