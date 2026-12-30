# BRW-03 · 空目录四态与读取边界

本夹具提供可复现的空态输入。由于 git 不跟踪空目录，真正的空目录、不可读目录与不可 stat 条目的目录都在集成/单元测试的临时目录中生成；`root/` 本身可直接启动。

## 覆盖内容

- 四态：`root`（根目录为空）、`shallow`（根的直接子目录为空）、`deep`（更深空目录）、`filtered`（`metadata` 读取失败导致的过滤后为空；默认不再按名称过滤）。
- 夹具稳定内容：`filled/a.md`（有行不显示空态）、`only-hidden-file/.env`（隐藏文件可见，不是空目录）、`filtered/`（`.hidden` + `node_modules`，历史名；现在默认全部显示为两个目录行）、`skipped-only/`（只有 `node_modules`，历史名；现在列出目录行）、`parent/keep.md`（父目录落点）、`中文 目录/说明.md`。
- 集成场景在临时副本中创建：`empty/`、`parent/child-empty/`、`中文 目录/空/`（真正空目录）、`ds-store-only/`（只含 `.DS_Store`，现在是普通列表）、`ds-hidden/`（`.DS_Store` + `.hidden` 目录，现在是普通列表）、`hidden-dir-only/`（只有 `.hidden` 目录，现在是普通列表）、`nostats/`（唯一的 `filtered` 空态来源：目录权限 0444，read_dir 成功但逐条 metadata 失败，2 项未显示）、`locked/`（权限 000，read_dir 失败 → 403 错误页）、`root-locked/`（配合临时配置目录启动真实二进制，权限 000，验证 CLI 启动失败「根目录无法读取（权限不足）」——与 BRW-07/RUN-02 一致，不返回 403 页面）、`index-only/`（含 `index.html`，验证不自动提供 index）、空根（由独立临时根启动服务器）、仅含 `.DS_Store` 的根（现在是普通列表）。
- 归档空态：临时生成的 `arch.zip` 包含空目录与嵌套空目录，验证归档虚拟根/子目录复用空态与父链。

## 运行

```bash
cargo test --test unit_browse directory::brw_03_empty_states
node tests/run-feature.mjs BRW-03
```

规范：[`docs/features/browse/directory/BRW-03.md`](../../../../../docs/features/browse/directory/BRW-03.md)。
