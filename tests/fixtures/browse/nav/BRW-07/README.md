# BRW-07 · 导航分层预载、脊柱与安全校验

本夹具提供一个五层目录树（`l1/l2/l3/l4/deep.md` 与 `l4/.env`）、隐藏目录、`node_modules`、普通文件与媒体/PDF/HTML/二进制样例，用于验证 `/_nav` JSON 结构、预载层级、active 脊柱、默认全显示与逐段安全校验。

## 覆盖内容

- `/_nav?__mirador=nav`：JSON 结构 `{root, partial, tree}`、`no-store`、目录优先小写名称排序；隐藏目录（`.hidden-dir`/`.other-hidden`）、`node_modules`、`.DS_Store` 与隐藏文件 `.env`/`l4/.env` 都正常出现；符号链接（文件/目录）与特殊文件作为 file 节点出现且不展开。
- 预载 3 层：根 → `l1` → `l2` → `l3` 占位（无 `children`），`l4` 与 `deep.md` 不预载；`dir=l1/l2/l3` 只返回直接子项且 `l4` 仍为占位；`dir=l1/l2/l3/l4` 返回 `deep.md` 与 `.env`；隐藏目录与 `node_modules` 可正常懒加载（`dir=.hidden-dir`、`dir=node_modules`、`dir=node_modules/pkg` 均 200）。
- active 脊柱：深层 `active=l1/l2/l3/l4/deep.md`、隐藏文件 `active=l1/l2/l3/l4/.env` 与隐藏目录 `active=l1/l2/.hidden-deep/secret.md`（超预载深度）展开到当前项；off-spine 兄弟目录保持占位；非法 active 被忽略；4096 长度上限。
- 安全校验：`..`、绝对路径、反斜杠、NUL、普通文件、符号链接目录/文件（临时生成）全部 404；隐藏目录与 `node_modules` 不再被名称规则拒绝；不可读目标 500；不可读隐藏目录会让根树 partial 且该节点无 children、`dir=` 500；不可读根在真实二进制启动阶段失败（`根目录无法读取（权限不足）`），进程内单元仍覆盖 `/_nav` 的 500「导航加载失败」；canonicalize 出根 403 由单元测试以非规范根路径覆盖。
- 固定场景：真实普通文件的 file kind 与 loading_scene 按文件类型固定：doc/text/image/pdf/media → preview，archive → extract，binary 无 scene；媒体节点始终带 `media`（image/video/audio），无插件开关；符号链接与特殊文件保留 `file_kind`/`media`，但不设 `loading_scene`。
- 真实文件优先：临时副本中放入真实 `_nav` 文件（单元测试另有真实 `_nav` 目录），无 marker/错误 marker 回退真实文件/目录；`/_nav/` 忽略 marker。
- `.DS_Store`、`l1/l2/.hidden-deep/`、归档 `archive.zip`、symlink、空目录 `empty-dir/` 与不可读隐藏目录在临时副本中生成，不写入仓库；隐藏目录与 `node_modules` 作为可见且可懒加载的目录；空目录用于验证 `children: []` 与占位节点缺失 `children` 的区别。

## 运行

```bash
cargo test --test unit_browse nav::brw_07_nav_payload_security
node tests/run-feature.mjs BRW-07
```

规范：[`docs/features/browse/nav/BRW-07.md`](../../../../../docs/features/browse/nav/BRW-07.md)。
