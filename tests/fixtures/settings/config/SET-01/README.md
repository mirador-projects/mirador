# SET-01 · settings.toml 优先级、容错与原子保存

本夹具只提供最小可启动 root（`doc.md`、`notes.txt`）。`settings.toml` 位于运行单元配置目录
`instances/<名字>/settings.toml`，所有动态配置（含损坏文件、stored 值、混合 TLS 来源、
非法上限、权限/锁/修订）都由集成场景在临时 `MIRADOR_CONFIG_DIR` 下生成，夹具不保存运行状态。

## 覆盖分支

- `MIRADOR_CONFIG_DIR` 的创建、符号链接 canonicalize 与空值回退 ProjectDirs。
- `settings.toml` 的缺省/空文件/未知字段/类型不符/损坏/非 UTF-8 回退，以及启动后的规范写回与覆盖。
- stored 值与显式 CLI（含 `--port=...`、`--archive-max-depth=...`）的优先级、布尔不可反向关闭、
  旧 `safe`/`html_port`/`no_search`/`search_*` 键被忽略且不再写回、`archive_max_depth` 越界忽略、TLS 证书/私钥混合来源。
- 连接与并发 7 项：stored 合法值（含队列/等待 0）规范写回；`max_connections = 0` 启动前失败并报
  「最大连接数必须是 1–4294967295 的整数」；超 `u32`/负数按字段类型不符丢弃并提示 warning、回落默认。
- 0600 私有写入（含已有文件收紧）、损坏配置的 `.bak` 原始字节备份与连续备份不覆盖、`settings.toml.lock` 生命周期、`settings_revision` 原始字节
  SHA-256、锁内 revision 校验、并发保存、失败注入与 temp 清理（单元测试覆盖）。

## 运行

```bash
cargo test --test unit_settings config::set_01_settings_priority_tolerance_and_atomic_save
node tests/run-feature.mjs SET-01
```

规范：[`docs/features/settings/config/SET-01.md`](../../../../../docs/features/settings/config/SET-01.md)。
