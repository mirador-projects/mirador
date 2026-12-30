# SEC-05 · 内部 URL 标记与真实文件优先

夹具保持干净的最小根（无名为 `search`、`_nav`、`_search`、`_format`、`_archive`、`_assets`、`settings` 的文件/目录），用于验证带 `__mirador` 标记的内部路由与已移除搜索页的普通路径语义。真实文件/目录抢占内部路径（含真实 `_search`）、`asset` 白名单、设置页 origin 与 export/offline 入口的消歧在集成场景的独立临时根中生成，避免夹具互相干扰。

## 覆盖内容

- `/_nav?__mirador=nav`、`/_search?__mirador=search&q=...`（单根；多根根作用域见 BRW-10/SEC-10）、`/_assets/<name>?__mirador=asset`、`/_format?__mirador=format`、`/_archive?__mirador=archive`、`/settings?__mirador=settings` 的标记路由；`/search` 是普通文件路径（缺失 404、真实 `search` 文件优先、旧搜索 marker 与查询参数被忽略）。
- 无标记/错误标记回退真实文件/目录或 404；真实文件、目录与真实 `_assets` 抢占内部路径；未知 marker 值；标记在普通路径上被忽略。
- `/_assets` 白名单与 `v=` 版本参数；未知 asset 名不冒充内部资产。
- `POST` 无标记内部路径、设置页独立 origin 的标记/会话要求。
- HTML/Markdown 的 `__mirador=export` / `offline` 入口消歧（只受 Markdown 类型限制，不再有 trust/safe/open 门禁）与非 Markdown 404。

## 运行

```bash
node tests/run-feature.mjs SEC-05
cargo test --test unit_security sec_05
```

规范：[`docs/features/security/boundary/SEC-05.md`](../../../../../docs/features/security/boundary/SEC-05.md)。
