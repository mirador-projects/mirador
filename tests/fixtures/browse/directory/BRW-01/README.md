# BRW-01 · 目录列表、排序与行布局

本夹具提供一个可直接作为 `--root` 启动的目录根，用于验证目录列表的固定五列、文件夹优先名称升序、特殊路径、默认全显示（隐藏目录/`node_modules`/`.DS_Store`）、目录大小占位与归档虚拟目录。

## 覆盖内容

- 固定五列表头（图标 / 名称 / 大小 / 修改时间 / 操作）与 SSG 行标记：目录 `data-kind="dir" data-name`、文件 `data-file data-kind="file" data-size data-mtime`；目录大小固定为 `—`。
- 服务端排序：目录优先，其次按名称小写升序；初始名称列 `aria-sort="ascending"` 与移动摘要「名称 · 升序」对齐；隐藏目录 `.hidden`、`node_modules`、隐藏文件 `.env` 与 `.DS_Store` 都作为普通目录/文件行显示（不跳过、不计入过滤计数）；`.DS_Store` 由单元夹具与集成临时副本生成，不写入夹具根。
- 手机 ≤720 排序：表头隐藏；服务端输出吸顶工具栏（「当前排序：名称 · 升序」+ 初始 `disabled` 的 44px `swap_vert`「排序」按钮）与隐藏的底部面板骨架（`排序` 标题、`关闭排序`、`排序依据`/`排列顺序`、`名称：A → Z`、`完成`）；集成验证打开/Esc/遮罩/关闭按钮/完成、实时重排与共享桌面 `aria-sort`、重开回显、焦点回退到「排序」、320 无横滚与最长摘要、列表回顶、吸顶、桌面 >720 表头不变；阻断 app.js 时真实浏览器导航 `/` 得到应用壳骨架（`data-app-shell="1"`、无目录行/工具栏），`/?download=1` 得到完整服务端直出页（按钮保持禁用、默认顺序与摘要）。
- 特殊路径：`中文目录/`、`img dir/`、`a#b.md`、`a&b.txt`、`带 空格.png`，以及超长文件名行。
- 排序大小键的同值用例：`a.md` 与 `a&b.txt` 同为 4 字节，`tie-a.txt` 与 `tie-b.txt` 同为 11 字节；集成场景在临时副本里用 `utimes` 固定 mtime，验证时间排序与同值回退名称升序；阻断 `app.js` 后，真实浏览器导航 `/` 走 app-shell 骨架（无 JS 降级已移除，见 UI-12），`/?download=1` 跳过应用壳快路径渲染完整服务端直出目录页（直出首屏，不是无 JS 首屏）。
- 无分页：集成场景在临时根生成 30 个文件，验证一次返回全部行、没有分页/游标链接。

## 动态生成内容

- `.DS_Store`、`alpha/bundle.zip`（归档虚拟目录）、真实目录 `fake.zip/`（真实目录优先于归档识别）、`alpha/many/`（30 个文件）与固定 mtime 在集成场景的临时副本中生成，不写入仓库。
- 归档 zip 由集成脚本的 stored ZIP 写入器在临时根生成；单元测试用 `zip` crate 在临时目录生成同类样例。

## 运行

```bash
cargo test --test unit_browse directory::brw_01_listing_columns_sort
node tests/run-feature.mjs BRW-01
```

规范：[`docs/features/browse/directory/BRW-01.md`](../../../../../docs/features/browse/directory/BRW-01.md)。
