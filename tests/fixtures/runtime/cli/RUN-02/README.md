# RUN-02 · 运行单元命名、目录与配置持久化

夹具 root 含 `hello.md` 与 `sub/guide.md`，后者用于验证相对 `--root` 解析与已存 root 的优先级。真实配置目录、插件配置、损坏的 `settings.toml`、符号链接配置目录与临时 HOME 在测试中动态生成。

## 覆盖内容

- 运行单元名裁剪、字符集、长度（64 字节）、`.`/`..`/尾点、系统保留名（CON/PRN/AUX/NUL/COM1–9/LPT1–9）与边界名。
- `instances/<名字>/` 布局、`settings.toml`/`run.lock`/`tls/` 路径。
- 首次运行写入默认值，之后 stored 值与显式 CLI 参数的优先级、`--flag=value` 形式。
- `[plugins]` 格式化器开关保留、未知字段与旧 `safe`/`html_port`/`no_search`/`search_*` 键忽略并在下次写回时丢失；整份损坏 TOML、旧顶层 `root` 与 `[roots]` 结构错误按严格加载失败并保持原文件不变，只有非根字段类型非法才告警丢弃并备份 `.bak`；不产生也不改写 `trust.toml`。
- 无效的已存资源限制阻断启动；越界的已存 `archive_max_depth` 回落默认值。
- `MIRADOR_CONFIG_DIR` 显式指定、符号链接规范化、空环境变量回退到平台配置目录（临时 HOME）。
- 根目录解析：默认当前目录、相对 `--root`、符号链接根目录、缺失/非目录根目录。

## 运行

```bash
node tests/run-feature.mjs RUN-02
cargo test --test unit_runtime run_02_run_unit_config
```

规范：[`docs/features/runtime/cli/RUN-02.md`](../../../../../docs/features/runtime/cli/RUN-02.md)。
