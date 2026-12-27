---
id: SEC-04
fixture: tests/fixtures/security/boundary/SEC-04
unit: tests/unit_security.rs::boundary::sec_04_path_normalization_symlinks_special_files
integration: tests/integration/security/boundary.mjs
---

# SEC-04 路径归一化、符号链接与特殊文件

## 行为

服务端路由只对请求路径做**一次** UTF-8 百分号解码：非法 UTF-8 返回 400；路径含 NUL 或反斜杠（含 `%5C`）返回 400「地址格式不正确」。解码后的相对路径按 `/` 分段：空段与 `.` 忽略，`..` 弹出上一段；在根深度遇到 `..` 返回 403；随后拼接根目录并 `canonicalize`，失败返回 404，成功但不在根目录内（`starts_with(root)`）返回 403。`%2F` 解码后作为路径分隔符；`%252e` 只解码为字面 `%2e`，按普通文件名查找（404）；`%20`、UTF-8 字节正常解码为空格/中文文件名。

文件与目录规则：

- 文件路径带尾斜杠（字面 `/` 或 `%2F`）返回 404；不存在路径、以文件为父路径的路径返回 404。
- 目录缺尾斜杠返回 301，`Location` 为补斜杠后的重编码路径并保留原始查询串（如 `/sub?x=1&y=2` → `/sub/?x=1&y=2`，`/dir%20with%20space?q=1` → `/dir%20with%20space/?q=1`）。
- 目录始终列目录，不自动寻找 `index.html`/`index.htm`；根列表包含 `data-file="index.html"`，直接请求 `/index.html` 才返回该文件。
- 根内符号链接：链接文件、链接目录可访问（`/alias.md`、`/aliasdir/child.md`）；链接目录缺尾斜杠同样 301，`Location` 保留别名 URL。
- 根外符号链接（文件、目录、根前缀兄弟目录如 `root-sibling`）返回 403 且不泄漏目标字节；断链与互指循环返回 404；指向 `/dev/null` 的链接返回 403。
- FIFO、Unix socket 请求快速返回 404「这个文件无法预览」，不阻塞；不可读目录（chmod 000，非 root）返回 403「目录加载失败，请稍后重试」。真实设备节点无法在无特权测试中创建；带权限的真实设备条目属于同一 `metadata().is_file()` 404 分支。

目录列表与导航一致：`list_dir` 的条目元数据不跟随符号链接，也不识别特殊文件，因此符号链接（文件/目录）、FIFO、socket 在目录列表里都以文件行出现（`data-file="..."`、`data-kind="file"`），而不是目录行；点击这些行会按上述规则返回内容、403 或 404。`/_nav?__mirador=nav` 同样列出这些条目，作为 `type="file"` 节点（保留 `file_kind`/`media`，不设 `loading_scene`，不展开链接目录）；根内/根外/断链/循环链接的访问行为与上表相同。lazy `dir=` 只展开真实目录：隐藏目录与 `node_modules` 等可加载（见 BRW-07），符号链接目录/文件、FIFO/socket 与普通文件目标仍 404。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 根内归一化 | `/sub/../doc.md`、`/sub/./child.md`、`/deep/one/../one/two/leaf.md`、`/./doc.md` | 200 并返回目标内容 | 单元 + 集成 |
| 越界 `..` | `/../doc.md`、`/%2e%2e/doc.md`、`/..%2F..%2Fetc%2Fpasswd`、`/sub/../../etc/passwd` | 403，不含目标内容 | 单元 + 集成 |
| 根前缀兄弟/symlink 越界 | `escape.md`、`escape-dir/secret.txt`、`escape-prefix`（兄弟目录） | 403，不泄漏 outside/sibling 字节 | 单元 + 集成 |
| 根内符号链接 | `alias.md`、`aliasdir/child.md`、`aliasdir`、`aliasdir/` | 文件 200；目录 301 保留别名 URL；别名目录列表 200 | 单元 + 集成 |
| 断链/循环/设备链接 | `broken.md`、`loop-a`、`devnull` | 断链/循环 404；设备链接 403 | 单元 + 集成 |
| 单次 URL 解码 | `/a%20b.md`、`/%E4%B8%AD%E6%96%87.md`、`/dir%20with%20space/note.md`、`/sub%2Fchild.md` | 200 目标内容 | 单元 + 集成 |
| 二次编码 | `/%252e%252e/etc/passwd`、`/sub%252Fchild.md` | 404（字面路径不存在） | 单元 + 集成 |
| 非法 URL | `/sub%5Cchild.md`、`/doc.md%00.png`、`/%FF`、`/%C3%28` | 400「地址格式不正确」 | 单元 + 集成 |
| 文件作父/不存在 | `/missing.md`、`/doc.md/child.md`、`/sub/child.md/x` | 404「这个文件不存在，或已被移动」 | 单元 + 集成 |
| 文件尾斜杠 | `/doc.md/`、`/doc.md%2F`、`/index.html/` | 404 | 单元 + 集成 |
| 目录缺尾斜杠 | `/sub`、`/sub?x=1&y=2`、`/dir%20with%20space?q=1` | 301；Location 补斜杠、重编码、保留 query | 单元 + 集成 |
| 真实 index.html | 根含 `index.html`；`GET /` 与 `/index.html` | `/` 列目录并含 `data-file="index.html"`；直接请求返回原文 | 单元 + 集成 |
| FIFO | 请求 `/pipe.fifo` | 快速 404「这个文件无法预览」；不阻塞 | 单元 + 集成 |
| socket | 请求 `/sock` | 404「这个文件无法预览」 | 单元 + 集成 |
| 设备条目 | 无法无特权创建真实设备；`/dev/null` 链接 | 链接 403；真实设备条目走 `is_file()` 404 分支 | 集成（Unix） |
| 不可读目录 | chmod 000 目录，`GET /locked/`（非 root） | 403「目录加载失败，请稍后重试」 | 单元 + 集成 |
| 列表与 nav 一致 | 根含别名/FIFO/socket | 列表与 nav 都显示为 file 行/file 节点；链接目录不展开；lazy `dir=` 对 symlink 404 | 单元 + 集成 |

## 验证映射

- 夹具：[`tests/fixtures/security/boundary/SEC-04/README.md`](../../../../tests/fixtures/security/boundary/SEC-04/README.md)（`doc.md`、`sub/child.md`、`deep/.../leaf.md`、`a b.md`、`中文.md`、`dir with space/note.md`、`index.html`、`data.bin`；符号链接/FIFO/socket/不可读目录/越界目录在临时副本动态生成）。
- 单元测试：`tests/unit_security.rs::boundary::sec_04_path_normalization_symlinks_special_files`，通过 Router/in-process 覆盖归一化、越界、单次解码与错误、尾斜杠与目录重定向、`index.html`、根内/根外/断链/循环链接、FIFO/socket/不可读目录、列表与 nav 一致的 file 行/file 节点及 lazy `dir=` 拒绝。
- 集成测试：[`tests/integration/security/boundary.mjs`](../../../../tests/integration/security/boundary.mjs) 的 `SEC-04`，用原始 HTTP 请求（绕过 fetch 的 URL 归一化）逐字发送 `..`、`%2e%2e`、`%2F`、`%5C`、`%00`、非法 UTF-8、双重编码与兄弟目录符号链接路径。
- 实现入口：[`src/server/paths.rs`](../../../../src/server/paths.rs)（`resolve_path`、`directory_redirect_location`、`decoded_path_ends_with_slash`；`ServeMode` 与第二 origin 隐藏规则已删除）；[`src/server/routing.rs`](../../../../src/server/routing.rs)（解码、NUL/反斜杠拒绝、归档探测顺序、目录 301/列表、尾斜杠）；[`src/server/browse.rs`](../../../../src/server/browse.rs)（`list_dir`、不可读目录 403）；[`src/server/nav.rs`](../../../../src/server/nav.rs)（链接/特殊文件作为 file 节点列出、不展开；lazy `dir=` 仅真实目录）；[`src/server/mime.rs`](../../../../src/server/mime.rs)（`classify`）。

## 已知边界

- 符号链接目录在目录列表与导航中都显示为文件行/file 节点（`data-file`/`type="file"`，非 `data-kind="dir"`、不展开）；直接访问别名 URL 会按 canonical 目标工作并返回别名拼写的 301/目录页，lazy `dir=` 对链接目录仍 404。这是当前实测行为，不是「链接目录正常显示为目录」。
- FIFO、socket、设备节点不能被预览或下载，统一返回 404「这个文件无法预览」；它们仍会出现在目录列表与导航树（作为 file 行/file 节点，不设 `loading_scene`），点击后才失败。
- 根外符号链接返回 403，而不是 404，且错误页不回显目标；根前缀兄弟目录依赖 `starts_with` 的路径组件语义与 canonicalize 结果。
- 真实设备节点（字符/块设备）需要特权才能创建，自动化未创建；`/dev/null` 符号链接覆盖了「设备目标不属于根」的 403 分支。FIFO/socket 请求不挂起由单次请求耗时上限断言（<1.5s）。
- 目录不可读 403 依赖非 root 运行；以 root 运行的单元测试跳过该断言，集成在 `getuid() === 0` 时记录跳过。Unix-only 的符号链接/FIFO/socket/权限分支在 Windows 集成套件中不运行（Windows 整体跳过集成套件），单元测试用 `cfg(unix)` 保护。
- URL 只解码一次；`%2F` 解码后等同路径分隔符，字面 `%2F`/`%2e%2e` 文件名不可达（双重编码请求为 404）。原始 `..` 在真实浏览器/fetch 中会被客户端先归一化，集成测试使用原始 HTTP 客户端发送。
- 目录重定向的 `Location` 保留原始查询串（不做查询参数重编码）；路径部分会重新编码。`//sub` 等双斜杠开头的协议相对地址不属于本规范强制覆盖范围。
