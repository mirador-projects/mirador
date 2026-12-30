# RUN-11 · 多根 `--root`、`[roots]` 持久化与严格加载

夹具 `root/` 只含最小可浏览文件（`hello.md`、`notes.txt`），供多根场景在临时目录复制出两个根目录（如 `docs/` 与 `design/`）；需要区分根内内容、旧格式 `settings.toml`、`[roots]` 配置、运行记录与自签证书时，都在临时目录动态生成，不写入仓库。

## 覆盖内容

- `--root` 值语法：单根裸路径（保存为 `default`）、单根 `name:path`、多根 `name:path`（一次多值或重复 `--root`）、多根裸路径/空名/空路径报错、相对冒号路径（`./foo:bar` 与 `foo:bar`）、`dir/file:part`、绝对路径含冒号、Windows 盘符路径；`--root` 声明顺序即持久化与显示顺序。
- `[roots]` 持久化：只写 `[roots]` 名称→路径表（保留声明顺序）、不再写 `root`；显式 `--root` 整体替换已存根集合；无显式 `--root` 沿用已存 `[roots]`；首次无参使用当前目录为 `default`；`--from` 复制 `[roots]`。
- 旧配置严格失败：顶层 `root` 启动失败并提示把 `root` 改为 `[roots]` 表；整份 TOML 损坏启动失败且不改原文件、不写运行记录；`[roots]` 结构错误、空 `[roots]`、已存根名/路径非法在选中时报错；显式 `--root` 可覆盖非法已存根；已存 `port = 0`（类型合法但超出 1–65535）在启动时退出 1 报「监听端口必须是 1–65535 的整数」，原配置不变、不产生运行记录；非根字段（未知键、旧 `safe`/`html_port`/`no_search`、非法字段）仍容错并写回丢弃。
- 运行记录：新记录写 `[[roots]] name/path`（无 `root` 字段），`effective.roots` 与 `[[roots]]` 同序、`default_root` 为启动 cwd；旧单根记录不兼容，被视为无效并在启动/`instances` 时清理（旧记录清理另见 RUN-03/RUN-05 集成）。
- 启动 banner：单根 `root:` 行不变；多根 `roots: N 个` 加逐行 `  根名: 路径`；`--host 0.0.0.0` 输出本机 IPv4、`::` 保持 `[::]`；两者共用 `listening on all interfaces …` 警告。
- `instances`：单根 `root` 为路径并新增 `roots`；多根 `root: null` 与完整 `roots`；TTY/TSV 根目录列多根为 `N 个根：名称1、名称2…`，五列结构不变（多根 TTY 宽终端列由 RUN-10 集成覆盖，窄终端由 RUN-11 单元覆盖）；根显示名规则（单根 `default` → 目录 basename，其它 → 根名）。

## 动态生成

- 临时 `MIRADOR_CONFIG_DIR`、随机空闲端口与两个根目录（复制夹具 `root/`）。
- 旧格式 `settings.toml`、损坏 TOML、`[roots]` 各种非法值、运行记录（含旧格式记录）、自签 TLS 证书，均在测试临时目录生成。

## 运行

```bash
node tests/run-feature.mjs RUN-11
cargo test --test unit_runtime run_11_multi_root_cli
```

规范：[`docs/features/runtime/cli/RUN-11.md`](../../../../../docs/features/runtime/cli/RUN-11.md)。
