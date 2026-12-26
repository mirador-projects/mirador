# SET-06 · 全局设置页字段、格式化器与工具上传

夹具 root 提供 `doc.md` 与 `small.txt`。全局设置页由 `mirador settings-link --global`
按需启动，不依赖运行单元；工具上传与 `plugins.toml` 都在临时配置目录生成。

## 覆盖分支

- 页面外壳与标题「全局设置 · mirador」、`data-islands="settings"`、路径卡与两个复制按钮
  （plugins/tools，无 Trust 行）、9 个 formatter path + path picker + `formatter_file_*`、
  `format_max_upload_bytes` 数值+单位、唯一帮助 `format_max_upload_bytes`。
- 无 Trust 列表/模板/空态/添加/帮助/`trust_revision`；无运行单元字段、无插件提供者区块、
  无废弃 `settings_revision`。
- 全局确认弹窗分组清单与「保存不影响正在运行的实例，重启后生效。」；`plugins_revision`
  与保存后刷新；确认后原地 Toast、保持 DOM/滚动。
- 工具上传：内容寻址文件名、`tools/` 权限、上传上限（默认 256M / 同次保存提高上限）、
  超限 413 不落盘、未知命令 400；`formatter_paths` 绝对路径/未知工具/换行校验与整体替换。
- 旧 revision 409 时不上传工具、不改插件配置；成功 JSON 200 只返回 `plugins_revision`、
  普通表单 303 + flash；窄屏无横向溢出。

## 动态内容

- 配置目录由集成场景创建；`plugins.toml` 与工具可执行文件在测试中即时生成，不写入仓库。
- 上传工具文件位于临时目录并在 `finally` 清理；不创建或读取 `trust.toml`。

## 运行

```bash
node tests/run-feature.mjs SET-06
cargo test --test unit_settings set_06
```

规范：[`docs/features/settings/page/SET-06.md`](../../../../../docs/features/settings/page/SET-06.md)。
