# SET-08 · 保存确认、revision 冲突、错误恢复与反馈

夹具 root 提供 `doc.md`、`small.txt` 与 `alt/doc.md`（保存 root 变更与重启后验证）。
冲突、网络失败、请求失败与超限上传都在场景中动态制造。

## 覆盖分支

- 有变更才弹确认、无变更直接提交；按钮文字（确认保存/确认保存并重启）；确认清单分组、
  路径 `<wbr>` 换行；保存中禁取消/禁关闭并显示 `aria-busy`。
- 服务端错误映射：400 字段错误（占用端口）留在弹窗并可跳转定位、403 CSRF、404 会话失效、
  409 revision 冲突、413 TLS 上传超限、500 重启请求失败、网络失败后重试恢复。
- `data-open-confirm` 恢复：原生表单 POST 返回 400 后由前端重新打开弹窗、显示错误、回填表单。
- JSON 保存成功：原地 Toast「保存成功」约 1s、关闭弹窗、保持滚动与 DOM 节点、更新
  `settings_revision`、刷新基线；保存并重启导致旧链接失效并恢复服务；旧表单 409 后刷新可恢复。
- 并发保存：两个同 revision 请求只有一个成功，另一个 409，文件保留成功者。
- 无 JS 错误可见性现状：错误仅在未打开的确认弹窗内（记录为已知边界），表单值保留。

## 动态内容

- 两个浏览器页面共享同一链接的独立会话；占用端口、离线网络、只读 `run/` 目录与 >1MB
  上传均在测试内生成/恢复，不写入仓库。

## 运行

```bash
node tests/run-feature.mjs SET-08
cargo test --test unit_settings set_08
```

规范：[`docs/features/settings/page/SET-08.md`](../../../../../docs/features/settings/page/SET-08.md)。
