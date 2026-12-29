# 多根模式 CLI / 迁移 / 路由真实命令证据（2026-12-28）

在最终 release 二进制（`target/release/mirador`）上执行的真实命令输出摘录，临时配置目录与随机端口，
不写仓库。可复现脚本思路与下方命令一致；完整断言见 RUN-11、SEC-10、BRW-09 的场景。

## 1. 迁移脚本（预览 / `--write` / 幂等 / 保留注释与 `[plugins]`）

输入 `instances/demo/settings.toml`：

```toml
# 保留我的注释
root = "/Users/example/docs"
host = "127.0.0.1"
port = 8080

[plugins]
format_on_save = false
```

```text
$ node scripts/migrate-roots.mjs --config-dir <tmp>/migrate
将迁移 <tmp>/migrate/instances/demo/settings.toml：root → [roots] default
预览完成：将迁移 1 个，跳过 0 个，失败 0 个。加 --write 执行迁移。
--- 预览未改文件：第 2 行仍为 root = "/Users/example/docs" ---

$ node scripts/migrate-roots.mjs --write --config-dir <tmp>/migrate
已迁移 <tmp>/migrate/instances/demo/settings.toml：root → [roots] default（备份：<tmp>/migrate/instances/demo/settings.toml.bak）
迁移完成：迁移 1 个，跳过 0 个，失败 0 个。
--- 迁移后 settings.toml ---
# 保留我的注释
host = "127.0.0.1"
port = 8080

[roots]
default = "/Users/example/docs"

[plugins]
format_on_save = false
--- backup exists: yes ---

$ node scripts/migrate-roots.mjs --write --config-dir <tmp>/migrate   # 幂等
迁移完成：迁移 0 个，跳过 1 个，失败 0 个。
```

## 2. 旧 `root` 配置启动失败且不改原文件

```text
$ MIRADOR_CONFIG_DIR=<tmp>/legacy target/release/mirador run legacy
exit=1
Error: 运行单元配置仍是旧格式（root 字段），请先运行迁移脚本 scripts/migrate-roots.mjs 迁移后重试：<tmp>/legacy/instances/legacy/settings.toml
file unchanged: yes
```

## 3. 真实多根服务：选择页 / 301 / 根前缀 / 根作用域端点

启动（两个根：`文档`、`Design 2026`；真实夹具根）：

```text
$ MIRADOR_CONFIG_DIR=<tmp>/run target/release/mirador run multi --host 127.0.0.1 --port 59414 \
    --root "文档:<fixture>/BRW-09/root" --root "Design 2026:<fixture>/UI-13/root"
banner:
  roots:       2 个
  文档: <fixture>/BRW-09/root
  Design 2026: <fixture>/UI-13/root
  listen:      http://127.0.0.1:59414
```

请求结果（`curl`，状态码 / 标记命中）：

| 请求 | 结果 |
|---|---|
| `GET /` | 200，含 `data-page="roots"`（独立选择页） |
| `GET /文档` | 301 → `/文档/` |
| `GET /文档/?x=1` | 301，`location: /%E6%96%87%E6%A1%A3/?x=1`（百分号编码并保留查询串） |
| `GET /文档/` | 200，含 `data-root-name="文档"` |
| `GET /文档/guide.md` | 200，渲染文档内容 |
| `GET /nope/` | 404（未知根） |
| `GET /文档/_nav?__mirador=nav` | 200，根作用域导航 JSON 含 `"root":"文档"` |
| `GET /_nav?__mirador=nav` | 404（多根 origin 级不再提供） |
| `GET /_archive?__mirador=archive` | 404（多根 origin 级不再提供） |

迁移脚本不迁移运行记录；旧运行记录在下一次启动/`instances` 时按无效记录清理（RUN-11 断言覆盖）。
