# ARC-04 · 链接、特殊条目与根内边界

`root/` 可直接作为 `--root` 启动。夹具包含：

- `links.tar.gz`、`links.tar.xz`、`links.zip`、`links.7z`：`docs/ok.md`、`docs/note.txt` + 绝对宿主链接（`link-sym`/`leak -> /etc/passwd`）、越界相对链接 `escape-link -> ../outside-secret`、tar 硬链接 `link-hard -> docs/ok.md`、FIFO/字符/块设备；7z 使用 Unix `st_mode` 高 16 位表示 `leak` 软链接与 `pipe` FIFO，且不含硬链接条目。
- `trusted-links.tar.gz`、`trusted-links.tar.xz`：根内相对/目录软链接（`alias.md -> docs/ok.md`、`docs/rel.md -> ok.md`、`docs/sub-link -> sub`）、包内硬链接 `hard-copy.md -> docs/ok.md`、缺失目标硬链接 `missing-hard`、绝对宿主链接 `host-link -> /etc/passwd`、越界相对链接 `escape-link -> ../outside-secret`、设备/FIFO/块设备。
- `trusted-links.zip`：根内相对/目录软链接 `alias.md`、`docs/sub-link`（无 `docs/rel.md`；ZIP 不保存硬链接，故无 `hard-copy.md`/`missing-hard`）、`host-link`、`escape-link`、设备/FIFO/块设备/socket。
- `trusted-links.7z`：根内相对/目录软链接 `alias.md`、`docs/sub-link`（无 `docs/rel.md`；7z 夹具无硬链接条目）、`host-link`、`escape-link`、FIFO `pipe`。
- `nested-links.zip`：外层 `outer-link -> /etc/passwd` + 内层 `inner-links.zip`（`ok.md`、`leak -> /etc/passwd`、`pipe` FIFO），用于跨层跳过计数合并。
- `all-notices.zip`：外层 `outer-link` + `inner.zip`（`ok.md`、`inner-link`、`inner-pipe`、`next.zip`），在默认深度 2 下同时产生跳过与深度两种提示合并。

## 覆盖内容

- 统一链接规则：没有 Trust/Skip 开关。根内相对目标且以条目父目录为基准、词法归一化后不越出归档根的软链接物化并可浏览；绝对、越界相对、非法目标与设备/FIFO/socket 跳过并计数，不拒整包。
- 夹具计数（Unix）：`links.tar.gz/.tar.xz/.zip` 条目 8、跳过 5（链接文件 2、特殊文件 3）；`links.7z` 条目 5、跳过 3（链接文件 2、特殊文件 1）；`trusted-links.tar.gz` 条目 15 / `.tar.xz` 条目 13、跳过 6（链接文件 3、特殊文件 3）；`trusted-links.zip` 条目 12、跳过 6（链接文件 2、特殊文件 4）；`trusted-links.7z` 条目 10、跳过 3（链接文件 2、特殊文件 1）。Windows 无 Unix 符号链接，`trusted-links.*` 的软链接全部跳过，跳过计数相应增加（见规范）。
- 根内链接可读：所有容器的 `alias.md`、`docs/sub-link/`、`docs/sub-link/x.md` 在虚拟路径下可渲染/列目录/读取；`docs/rel.md` 仅 tar 容器；`hard-copy.md`/`link-hard` 仅带硬链接的 tar 容器（`trusted-links.tar.gz/.tar.xz`、`links.tar.gz/.tar.xz`），`links.zip` 无 `link-hard`。绝对/越界链接与特殊条目全部 404，不读取 `/etc/passwd`，页面不出现宿主路径。
- 非跟随列表：归档目录中的目录软链接行不带尾斜杠；无尾斜杠 URL 301 到带斜杠目录页。
- 写入防护：父路径经过已物化根内软链接时，普通文件/目录 → 400“经过软链接”（整包拒绝），硬链接/软链接条目 → 跳过计数；同名后续条目先被重复路径守卫拒绝；大小写别名在大小写不敏感文件系统上触发最终目标 symlink 拒绝（单元按平台断言）。
- 提示：只有 `archive-notice`（跳过）与 `archive-depth-notice`（深度）合并到右上角单个 `details`；不再有 `archive-link-notice` 或“链接文件已按信任模式处理”。`all-notices.zip` 内层为 2 项（跳过 + 深度）。
- 文件夹打包与预检：从缓存子树打包时跳过软链接（包括目录软链接与越界链接），物化后的包内硬链接作为普通文件包含；打包始终可用。`/?download=zip&check=1` 只列缓存中物化的软链接（`trusted-links.*` 的 `alias.md`、`docs/rel.md`（仅 tar.gz/tar.xz）、`docs/sub-link`，相对路径、按 path 排序、目录链接无尾斜杠）；`links.tar.gz` 的解压阶段已跳过链接/特殊条目，预检为空数组；`trusted-links.tar.gz/docs/` 相对虚拟目录列出 `rel.md`、`sub-link`。Windows 无物化软链接，预检为空数组。
- 浏览器：根内软链接 Markdown 渲染、目录软链接进入列目录、合并提示气泡展开（Windows 跳过软链接部分，只验证跳过计数与硬链接）。

## 动态生成与临时目录

- 单元在临时目录生成 tar.gz/zip 样例：父目录基准的 `../` 归一化、多级越界、反斜杠、空/NUL/超长 ZIP 软链接、后置/缺失/越界硬链接、父路径与最终目标穿过软链接、大小写别名，以及 `sub/up -> ..` + `peek -> sub/up/..` 间接越界与解压根父目录宿主文件的 walk 拒绝场景；不写入夹具。
- `links.*` 与 `trusted-links.*` 在旧夹具基础上追加了 `escape-link -> ../outside-secret` 越界相对链接（tar/zip 重写成员列表，7z 追加条目）；其余成员与旧夹具一致。
- 旧夹具二进制按功能复制/规范化到本目录；`links.tar.xz`、`trusted-links.tar.xz`、`all-notices.zip` 为新生成的 xz/zip 样例。
- 浏览器验证的根内目标来自解压缓存，不读取宿主文件。

## 运行

```bash
node tests/run-feature.mjs ARC-04
cargo test --test unit_archives arc_04_links_containment
```

规范：[`docs/features/archives/browse/ARC-04.md`](../../../../../docs/features/archives/browse/ARC-04.md)。
