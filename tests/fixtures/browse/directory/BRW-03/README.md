# BRW-03 · 空目录四态与读取边界

本夹具提供可复现的空态输入。由于 git 不跟踪空目录，真正的空目录、`.DS_Store` 目录、不可读目录与不可 stat 条目的目录都在集成/单元测试的临时目录中生成；`root/` 本身可直接启动。

## 覆盖内容

- 四态：`root`（根目录为空）、`shallow`（根的直接子目录为空）、`deep`（更深空目录）、`filtered`（过滤后为空）。
- 夹具稳定内容：`filled/a.md`（有行不显示空态）、`only-hidden-file/.env`（隐藏文件可见，不是空目录）、`filtered/`（`.hidden` + `node_modules`，2 项过滤）、`skipped-only/`（只有 `node_modules`，1 项过滤）、`parent/keep.md`（父目录落点）、`中文 目录/说明.md`。
- 集成场景在临时副本中创建：`empty/`、`parent/child-empty/`、`中文 目录/空/`（真正空目录）、`ds-store-only/`（只含 `.DS_Store`）、`ds-hidden/`（`.DS_Store` + `.hidden` 目录）、`nostats/`（目录权限 0444，read_dir 成功但逐条 metadata 失败，计入过滤）、`locked/`（权限 000，read_dir 失败 → 403 错误页）、`index-only/`（含 `index.html`，验证不自动提供 index）、空根（由独立临时根启动服务器）。
- 归档空态：临时生成的 `arch.zip` 包含空目录与嵌套空目录，验证归档虚拟根/子目录复用空态与父链。

## 运行

```bash
cargo test --test unit_browse directory::brw_03_empty_states
node tests/run-feature.mjs BRW-03
```

规范：[`docs/features/browse/directory/BRW-03.md`](../../../../../docs/features/browse/directory/BRW-03.md)。
