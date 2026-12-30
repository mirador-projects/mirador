# SET-03 · plugins.toml 共享、诊断与 revision

本夹具提供最小可启动 root（`doc.md`、`script.js`、`data.json`），用于观察格式化器提供者与
工具配置效果。`plugins.toml`、`plugins.lock`、`tools/`、运行单元与全局设置进程都在临时
`MIRADOR_CONFIG_DIR` 下生成；工具可执行文件与上传内容由场景动态写入临时目录。

## 覆盖分支

- 缺省/缺失 `plugins.toml`、`formatter_paths` 未知工具诊断、空路径忽略且无诊断；旧文件里的
  `[plugins]` 表（含非法值类型）被静默忽略、不产生诊断，也不影响其余字段。
- 损坏 TOML、非 UTF-8、非法/0 上传上限回退默认值并产生诊断；合法路径 trim 与诊断顺序。
- `plugin_config_revision` 原始字节 SHA-256 与缺文件空 hash；`prepare_plugin_config_update`
  锁内 revision 校验、只暂存不落盘、commit 才写、失败/丢弃释放锁。
- 全局保存写入新形状（`format_max_upload_bytes`、`[formatter_paths]`，不再写 `[plugins]`）；
  旧 `[plugins]` 表被静默忽略且下次保存自然清理；宿主只消费运行单元 `settings.toml` 的 overrides。
- `formatter_paths` 与上传上限的共享/生效时机（宿主启动时读取；上传上限每次保存读取）。
- 内容寻址工具文件名 `tools/<command>-<sha256 前 12 位>`、0755 权限、同字节复用、旧文件保留。
- 双值规则：新路径 + 文件 400 `格式化器 biome 不能既填路径又上传文件，请刷新页面后重试。`
  且不写配置/工具；当前已保存路径 + 文件按旧页面回显上传替换。
- 上传上限测试使用 128B 基础上限与 200B 探针脚本（假工具响应 `--version` 工具名）；同次
  提高到 1024B 后通过并落盘；校验顺序为先身份探测再 revision 409（有效上传 + 过期 revision
  仍 409，错文件 + 过期 revision 先 400）。

## 运行

```bash
cargo test --test unit_settings config::set_03_plugins_shared_diagnostics_and_revision
node tests/run-feature.mjs SET-03
```

规范：[`docs/features/settings/config/SET-03.md`](../../../../../docs/features/settings/config/SET-03.md)。
