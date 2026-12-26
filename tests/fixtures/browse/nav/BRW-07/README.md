# BRW-07 · 导航分层预载、脊柱与安全校验

本夹具提供一个五层目录树（`l1/l2/l3/l4/deep.md` 与 `l4/.env`）、隐藏目录、`node_modules`、普通文件与媒体/PDF/HTML/二进制样例，用于验证 `/_nav` JSON 结构、预载层级、active 脊柱与逐段安全校验。

## 覆盖内容

- `/_nav?__mirador=nav`：JSON 结构 `{root, partial, tree}`、`no-store`、目录优先小写名称排序、隐藏目录与 `node_modules` 不出现、隐藏文件 `.env` 与 `l4/.env` 可出现。
- 预载 3 层：根 → `l1` → `l2` → `l3` 占位（无 `children`），`l4` 与 `deep.md` 不预载；`dir=l1/l2/l3` 只返回直接子项且 `l4` 仍为占位；`dir=l1/l2/l3/l4` 返回 `deep.md` 与 `.env`。
- active 脊柱：深层 `active=l1/l2/l3/l4/deep.md` 与隐藏文件 `active=l1/l2/l3/l4/.env` 展开到当前文件；off-spine 兄弟目录保持占位；非法 active 被忽略；4096 长度上限。
- 安全校验：`..`、绝对路径、反斜杠、NUL、隐藏目录、`SKIP_DIRS`、非目录、符号链接（临时生成）全部 404；不可读子目录 partial 且无 children；不可读目标 500；不可读根 500；canonicalize 出根 403 由单元测试以非规范根路径覆盖。
- 插件与场景：file kind 与 loading_scene：doc/text/image/pdf/media → preview，archive → extract，binary 无 scene；关闭 Markdown/Archive 预览插件只移除对应场景，节点仍保留。
- 真实文件优先：临时副本中放入真实 `_nav` 文件（单元测试另有真实 `_nav` 目录），无 marker/错误 marker 回退真实文件/目录；`/_nav/` 忽略 marker。
- `.DS_Store`、归档 `archive.zip`、symlink、空目录 `empty-dir/` 与不可读目录在临时副本中生成，不写入仓库；空目录用于验证 `children: []` 与占位节点缺失 `children` 的区别。

## 运行

```bash
cargo test --test unit_browse nav::brw_07_nav_payload_security
node tests/run-feature.mjs BRW-07
```

规范：[`docs/features/browse/nav/BRW-07.md`](../../../../../docs/features/browse/nav/BRW-07.md)。
