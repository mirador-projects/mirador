# SET-06 · 全局设置页字段、格式化器与工具上传

夹具 root 提供 `doc.md` 与 `small.txt`。全局设置页由 `mirador settings-link --global`
按需启动，不依赖运行单元；工具上传与 `plugins.toml` 都在临时配置目录生成。

## 覆盖分支

- 页面外壳与标题「全局设置 · mirador」、`data-islands="settings"`、路径卡与两个复制按钮
  （plugins/tools，无 Trust 行）、9 个 formatter `.path-picker`（`div` 外层、标题去「路径」、
  `aria-label` 保留、占位 `不填则自动查找`、上传/更换/移除按钮文案与 title/aria）+
  `formatter_file_*`、`format_max_upload_bytes` 数值+单位、唯一帮助 `format_max_upload_bytes`。
- 无 Trust 列表/模板/空态/添加/帮助/`trust_revision`；无运行单元字段、无插件提供者区块、
  无废弃 `settings_revision`。
- 全局确认弹窗分组清单与「保存不影响正在运行的实例，重启后生效。」；已选文件一格一项
  `上传 {文件名}`，移除已上传项为 `已移除`；`plugins_revision` 与保存后刷新；确认后原地
  Toast、保持 DOM/滚动。
- 选择器三态：路径 / 已选（`已选：x`+更换/移除、输入清空收起）/ 已上传（`已上传` 芯片、
  隐藏托管路径 + `data-uploaded="1"`）；0 字节提示 `这个文件是空的，请重新选择。` 且留在
  路径态；≤560px 文件条换行（芯片一行、按钮一行）；保存后原地切已上传、清 file、刷新基线，
  再保存不丢路径。
- 工具上传：内容寻址文件名、`tools/` 权限、上传上限（默认 256M / 同次保存提高上限）、
  超限 413 不落盘、未知命令 400；`formatter_paths` 绝对路径/未知工具/换行校验与整体替换；
  新路径 + 文件 400 精确文案且不写盘；当前已保存路径 + 文件按旧回显上传替换。
- 旧 revision 409 时不上传工具、不改插件配置；成功 JSON 200 返回 `plugins_revision` 与
  `uploaded` 映射（只列本次上传字段），普通表单 303 + flash；窄屏无横向溢出。
- 保存时格式化器身份校验（9 格全部非空参与）：上传临时可执行文件 / 已存在路径运行
  `--version`→`--help`→`-h` 查工具名（假脚本需响应工具名）；错误收集全部并返回 400
  `有 N 个格式化器未通过校验。` + `errors[{field,message}]`；上传/路径文案；不写工具/配置、
  清理 `.mirador-probe-*`；不存在路径跳过仍可保存。
- 流式进度（9 格场景，假脚本 sleep 约 140ms）：等待行 `正在校验格式化器…（0/9）…（9/9）` +
  `role=progressbar`，按钮禁用变淡，焦点留在弹窗、可滚动变更清单不显示焦点环（按钮禁用后不会
  继承焦点），完成后隐藏并成功；9 格 3 错时弹窗汇总/3 行错误/定位按钮
  （`.action settings-dialog-goto` 内嵌焦点环）/焦点首个定位；所有失败字段即时行内错误、
  error 图标与红描边、已选文件保留；点定位关闭并聚焦对应字段；重试仍报 3 错且不写盘。

## 动态内容

- 配置目录由集成场景创建；`plugins.toml` 与工具可执行文件在测试中即时生成，不写入仓库。
- 上传工具文件位于临时目录并在 `finally` 清理；不创建或读取 `trust.toml`。

## 运行

```bash
node tests/run-feature.mjs SET-06
cargo test --test unit_settings set_06
```

规范：[`docs/features/settings/page/SET-06.md`](../../../../../docs/features/settings/page/SET-06.md)。
