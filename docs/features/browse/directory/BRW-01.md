---
id: BRW-01
fixture: tests/fixtures/browse/directory/BRW-01
unit: tests/unit_browse.rs::directory::brw_01_listing_columns_sort
integration: tests/integration/browse/directory.mjs
---

# BRW-01 目录列表、排序与行布局

## 行为

目录页始终列出当前目录的直接子项，不自动寻找 `index.html`，不分页、不按游标截断。服务端按固定五列输出：图标、名称、大小、修改时间、操作（`.dir-head` 与 `.dir-row` 共享五列网格）。目录行带 `data-kind="dir" data-name="<名称>" data-mtime="<秒>"`，大小列固定显示 `—`，操作列为始终可用的 `?download=zip` 文件夹打包入口与 `data-zip="1"`；文件行带 `data-file="<名称>" data-kind="file" data-size="<字节>" data-mtime="<秒>"`，大小列使用 1024 进制、KB 起步的 `format_size` 文本。行名与属性值都做 HTML 转义。

服务端顺序固定为：目录优先，其次按名称 `to_lowercase()` 升序；默认不按名称过滤任何真实条目：`.DS_Store`、隐藏目录（如 `.hidden/`）、隐藏文件（如 `.env`）与 `SKIP_DIRS` 名称（`.git`/`.svn`/`.hg`/`.idea`/`.vscode`/`node_modules`/`__pycache__`）都作为普通目录行或文件行显示；只有条目 `metadata` 读取失败才计入过滤（空态见 BRW-03）。符号链接（文件或目录）、FIFO 与 socket 等非真实目录条目也以文件行显示（`data-kind="file"`、`data-file`），不跟随链接、不展开；文件夹打包下载仍按 BRW-05 跳过链接与特殊文件。归档虚拟目录复用同一列表模板与排序，行链接与 `data-loading-scene` 使用 `extract`；真实目录名恰好以 `.zip` 结尾时仍按真实目录遍历，不进入归档分支。

表头三个排序按钮服务端输出 `disabled` 与 `aria-sort="none"`，在 `dirrows` 岛挂载前保持服务端顺序。`dirrows` 岛挂载后：
- 首次点击「名称」进入降序，首次点击「大小」或「修改时间」进入升序；同键再次点击翻转；换键一律先升序。
- 组内文件夹始终排在文件之前；名称比较大小写不敏感（`toLowerCase()` 后按 JS 码元）；大小/时间比较相同以及大小排序下的全部文件夹，都回退为名称升序（降序也不反转回退）。
- 只更新当前排序列的 `aria-sort`（其余回 `none`）；不修改 URL、不写 localStorage/sessionStorage；刷新后恢复服务端初始顺序。
- DOM 重排会改变依赖行序的消费者（媒体播放列表顺序）。

路径与路由：目录缺尾斜杠返回 301，`Location` 对路径逐段百分号编码并保留原 query；文件带字面或编码尾斜杠（`%2f`）返回 404；`?zip=1` 与 `?download=1` 对目录都不触发打包，仍是 200 列表页；只有 `?download=zip` 才返回 `application/zip`（prepare/token 见 BRW-05）。`中文目录/`、`img dir/`、`a#b.md`、`a&b.txt`、`a\"b?c%d.txt` 等可访问，href 不出现 `//`。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 固定五列 | 普通目录 | 表头 5 个单元、行 5 个直接子项；名称/大小/时间列左右对齐 | 单元 + 浏览器 |
| 服务端排序 | 目录 + 文件混合 | 目录优先，组内小写名称升序 | 单元 + HTTP |
| 默认全显示 | 隐藏目录 `.hidden/`、`node_modules/`、`.env`、`.DS_Store` | 全部按普通目录/文件行出现；不跳过、不计数；`metadata` 读取失败才计入过滤 | 单元 + HTTP |
| 目录大小 | 目录行 | `meta-size` 为 `—`，无 `data-size` | 单元 + HTTP |
| 名称排序 | 首次点击名称 | 降序；目录仍在文件前；URL/存储不变 | 浏览器 |
| 大小排序 | 两次点击大小 | 先升序后降序；文件夹名称升序；同值名称升序不反转 | 浏览器 |
| 时间排序 | 固定 mtime + 同值 | 先升序后降序；同值名称升序；目录按 mtime 排序 | 浏览器 |
| 换键 | 时间降序后点名称 | 名称升序，旧列 `aria-sort=none` | 浏览器 |
| 不持久化 | 排序后刷新 | 恢复服务端顺序与 `aria-sort=none` | 浏览器 |
| 初始 HTML 排序控件 | 服务端 HTML | 三个排序按钮 `disabled`、`aria-sort="none"`；行保持服务端顺序 | 单元 + HTTP |
| 移动布局 | 390/320px | 大小/时间与排序控件可见；行操作标签可见；长名称换行；无横向溢出 | 浏览器 |
| 特殊路径 | 中文、空格、`#`、`&`、引号/`?`/`%` | href 正确编码/转义；无 `//`；均可 200 访问 | 单元 + HTTP |
| 重定向 | `/alpha?x=1&y=a%20b` | 301 `Location: /alpha/?x=1&y=a%20b` | 单元 + HTTP |
| 文件尾斜杠 | `/a.md/`、`/a.md%2f` | 404（GET 与 HEAD） | 单元 + HTTP |
| `?zip=1` 假阳性 | `/alpha/?zip=1`、`?download=1` | 200 HTML 列表，非 zip | 单元 + HTTP |
| 归档虚拟目录 | `/bundle.zip/`、`/bundle.zip/docs/` | 复用五列；目录 zip 链接带虚拟前缀；场景为 `extract` | 单元 + HTTP |
| 真实 `*.zip` 目录 | `fake.zip/note.md` | 按真实目录列出与访问，不进入归档 | 单元 + HTTP |
| 无分页 | 60/30 个文件 | 一次输出全部行；无 cursor/分页标记 | 单元 + HTTP |

## 验证映射

- 夹具：[`tests/fixtures/browse/directory/BRW-01/README.md`](../../../../tests/fixtures/browse/directory/BRW-01/README.md)（`root/` 直接可启动）。
- 单元测试：`tests/unit_browse.rs::directory::brw_01_listing_columns_sort`，覆盖五列标记、服务端排序、默认全显示（隐藏目录、`node_modules`、`.DS_Store`）、特殊路径、重定向/尾斜杠、`?zip=1`、归档虚拟目录与真实 `*.zip` 目录、无分页。
- 集成测试：`tests/integration/browse/directory.mjs` 的 `BRW-01`，真实二进制 + HTTP 校验列表/路径/归档，真实 Chrome 校验排序、对齐、粘性表头与移动端。
- 实现入口：[`src/server/browse.rs`](../../../../src/server/browse.rs)（`list_dir_with`、`dir_row_html`、`file_row_html`）、[`src/server/browse/rows.rs`](../../../../src/server/browse/rows.rs)、[`web/src/islands/dirrows.ts`](../../../../web/src/islands/dirrows.ts)（`mountDirSort`）、[`web/src/styles/m3-components.css`](../../../../web/src/styles/m3-components.css)。

## 已知边界

- `?zip=1` 没有任何效果；`?download=1` 对目录也没有效果。文件夹打包只认 `?download=zip`（或 `_prefix_?download=zip&prepare=1`）。
- 目录没有分页或懒渲染；所有行一次性输出，实际渲染量由条目数决定。
- 名称排序使用 `toLowerCase()` 的码元比较，不是 `localeCompare`；中文按 Unicode 码点排序，不按拼音。
- 服务端名称排序使用 Rust `to_lowercase()`，浏览器排序使用 JS `toLowerCase()`；对绝大多数文件名一致，但极少数特殊大小写映射可能不同。
- 大小排序时文件夹的主键恒为 0，因此文件夹始终按名称升序，即使处于降序；时间排序下文件夹按 `data-mtime` 排序，同值回退名称升序。
- 真实 `*.zip` 目录优先于归档识别；但归档虚拟根只能由文件形式的压缩包产生。
- 排序结果不写 URL 或存储；离开页面或刷新即回到服务端顺序。
- HTML 表格里 `&` 以 `&amp;` 出现在属性中，`a#b.md` 的 `#` 编码为 `%23`；这些是浏览器与 `escape_html` 的既有拼写。
- 当前不提供忽略/过滤设置：目录列表与导航树默认显示全部条目，不按隐藏名、`SKIP_DIRS` 或 `.DS_Store` 过滤。
