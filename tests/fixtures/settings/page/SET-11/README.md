# SET-11 · 设置页根列表编辑器与多根运行状态

夹具 `root/` 可直接作为单根 `--root` 启动：包含 `doc.md`、`small.txt`、`sub/inside.md`，
以及嵌套目录 `alt/doc.md`、`second/notes.md`（作为新增/第二个根的路径来源）。

## 覆盖分支

- 单根编辑器：一行根列表、列头与占位符「名称」「目录路径」、删除按钮禁用、
  `aria-label="删除根目录 default"` / `title="删除根目录"`、「添加根目录」带 `add` 图标。
- 运行状态卡固定两行：`状态`（绿点 `运行中` / 红点 `未运行`，实时检测）与 `根目录`（始终取 `settings.toml` `[roots]`，不显示监听端口）；多根 `根目录` 标签只在首行，每行根名 chip + 路径 + 复制按钮，`title="复制根目录路径"`，`aria-label="复制「{根名}」的根目录路径"`；单根保持路径行 + `复制根目录路径`，无 chip。
- 行级校验与首错：名称空、`.`/`..`、>24 字符、`/`、`\`、`:`、控制字符、其它字符（emoji）、
  保留名 `_assets`/`_format`/`_nav`/`_archive`/`_search`、trim 后重名只报后出现行；路径空、不存在、
  不是目录、权限不足；完全空的新增行按行级错误处理（名称错误在前），不静默忽略；
  服务端独立强制至少 1 根（`root_rows` 组级错误）。
- 表单契约：`root_name_{id}` / `root_path_{id}` 按数字 id 升序读取（与 multipart 顺序无关）；
  新行 id 递增且不复用已删除的 id；旧表单只有 `root` 时兼容为单根 `default`，新旧共存时新字段优先。
- 错误定位：JSON `{ok:false,error,field,dialog}` 的 `field` 为 `root_name_{id}` /
  `root_path_{id}` / `root_rows`；普通 POST 重渲染带 `data-confirm-field`、`aria-invalid`、
  `settings-error-{field}`，首错展开「服务」并聚焦；`root_rows` 聚焦「添加根目录」。
- 确认弹窗与基线：`#settings-roots-baseline` 保存有序 `{name,path}` 行快照；`根目录` 作为
  「服务」分组的一项，值为按配置顺序的 `名称：路径`（多项 `；` 连接）；单根改名也能检测修改；
  修改/新增/删除/重排都计入该项。
- 保存但不重启：save-only 只更新已保存列表与 `snapshot.effective.roots`，运行中根集合/路由
  不变；仅改名、改路径、改顺序后页面不再显示「已保存待重启」或保存根行，运行状态卡根目录立即跟随文件新值、表单回显保存值；保存并重启后 1→2 根出现前缀与选择页、
  2→1 根恢复单根直达；配置只写 `[roots]` 表且保持行顺序，不再写 `root`。
- 帮助：根目录帮助的多根语义、默认名称 `default`、每根独立只读资料目录、目录选择页与
  24 字符/保留名规则；监听范围备注为「可读取所有根目录」。

## 动态内容

- 第二个根目录、缺失路径、普通文件路径与权限不足目录都在临时副本中动态创建；
  浏览器会话链接由 `settings-link` 生成。不写仓库。
- 多根运行状态使用 `withServer({ roots: [...] })` 启动真实二进制（`--root name:path`）。

## 运行

```bash
node tests/run-feature.mjs SET-11 --jobs 1
cargo test --test unit_settings set_11
```

规范：[`docs/features/settings/page/SET-11.md`](../../../../../docs/features/settings/page/SET-11.md)。
