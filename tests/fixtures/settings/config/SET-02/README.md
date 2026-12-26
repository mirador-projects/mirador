# SET-02 · 全局设置保存事务与回滚

本夹具提供最小可启动 root（`doc.md`、`notes.txt`），作为全局设置页保存时 `plugins.toml`
与上传工具文件的事务测试目标。`plugins.toml`、`plugins.lock`、`tools/`、上传的工具与全局
设置进程都在临时 `MIRADOR_CONFIG_DIR` 下生成；旧 `trust.toml` 只在单元测试中作为“不被读取/
改写”的静态文件出现。

## 覆盖分支

- 全局页只有插件/格式化器配置与 `tools/`：无 Trust 行、组、列表、模板、帮助与
  `trust_revision`；隐藏字段只有 `csrf`、`plugins_revision`。
- 成功保存：上传工具写入 `tools/<command>-<12hex>`（0755、内容寻址），`plugins.toml`
  0600 并指向该路径；不创建 `trust.toml`。
- JSON 成功只返回 `plugins_revision`（无 `settings_revision`/`trust_revision`）；普通表单
  303 + 一次性 flash。
- revision 冲突（409）与缺 revision（400）不写工具、不改配置；上传超限/未知命令/非法路径
  在写入前拒绝。
- 提交失败回滚：`plugins.toml` 为目录导致写入失败时返回 500，快照/临时文件/本次新工具
  回滚，既有工具保留；恢复配置后同一会话可再次保存成功。
- 库层（单元）：`prepare_plugin_config_update` 持有 `plugins.lock`、暂存不落盘、revision
  冲突、drop 释放锁、写入 0600 与无 `.tmp` 残留、目录目标写失败、旧 `trust.toml` 不变。

## 运行

```bash
cargo test --test unit_settings config::set_02_global_save_transaction
node tests/run-feature.mjs SET-02
```

规范：[`docs/features/settings/config/SET-02.md`](../../../../../docs/features/settings/config/SET-02.md)。
