---
id: ARC-04
fixture: tests/fixtures/archives/browse/ARC-04
unit: tests/unit_archives.rs::browse::arc_04_links_containment
integration: tests/integration/archives/browse.mjs
---

# ARC-04 链接、特殊条目与根内边界

## 行为

归档内链接只有一条规则：**相对目标且以条目父目录为基准、词法归一化后不越出归档根**的软链接可以物化并浏览；硬链接只能指向归档根内已解压的普通文件；其余链接与设备/FIFO/socket 跳过并计数。不存在 Trust/Skip 双策略，也不再有任何“可读宿主路径”的特例；缓存键不包含链接策略。

**软链接（仅 Unix）**：tar 软链接、ZIP/7z 软链接（目标字节存于条目内容）统一进入 `write_symlink(root, rel, target)`：
- 目标必须非空、不含 NUL、长度 ≤ 4096 字节；含反斜杠、绝对路径或带盘符前缀的目标拒绝。
- 以条目父目录为基准做词法归一化：`docs/sub-link -> sub`、`docs/rel.md -> ok.md`、`docs/up.md -> ../alias.md` 等落在归档根内的目标通过；`../outside-secret`（根下）、`../../outside-secret`（子目录下）、`/etc/passwd` 等越出归档根的目标拒绝。
- 父路径必须是真实目录（`ensure_real_parent`），不能穿过已物化的软链接；目标字节按归档原样创建，不重写。成功创建才不计数，失败（越界/非法/平台不支持/路径冲突）一律计入 `skipped.symlinks`。
- 非 Unix 平台无法创建 Unix 符号链接：所有软链接条目按失败计入 `skipped.symlinks`，不会导致整包失败。

**硬链接**：`write_hardlink(root, rel, target)` 先 canonicalize 解压根与目标，只有目标已在解压根内、是普通文件（不是目录/软链接/设备）、且条目父路径安全时才创建；目标尚未解压、缺失、为目录、绝对越界或经软链接解析到根外时计入 `skipped.hardlinks`。物化后的硬链接是普通文件（同一 inode），目录列表/文件夹打包/预览按普通文件处理。ZIP/7z 没有硬链接条目，`skipped.hardlinks` 恒为 0。

**特殊条目**：字符/块设备、FIFO、socket 无论何种容器都跳过并计入 `skipped.special`；7z 通过 Unix `st_mode` 高 16 位（且 `0x8000` 属性标记）识别软链接与特殊类型，ZIP 通过 Unix mode 识别。

**计数与提示**：`SkippedEntries`（symlinks/hardlinks/special）跨嵌套层合并，目录页在右上角一个 `details` 气泡中作为 `archive-notice`（“已跳过部分条目”）展示：“已跳过 N 个无法处理的文件（链接文件 x、特殊文件 y）；其余内容可正常预览。” 越界/绝对/非法软链接与硬链接错误计入“链接文件”，设备/FIFO/socket 计入“特殊文件”。不再有 `FollowedLinks` 计数或 `archive-link-notice`/“链接文件已按信任模式处理”提示；干净归档不渲染提示标记。嵌套深度提示与跳过提示在同一气泡合并（见 ARC-02）。

**入口与浏览**：
- 归档虚拟目录使用非跟随 metadata 列目录（与真实目录一致）：指向目录的软链接行不带尾斜杠、不显示为目录行；访问无尾斜杠 URL 时 301 到带斜杠路径后按目录列表。软链接 Markdown 通过行链接正常渲染，目录软链接可进入并保留虚拟前缀；`alias.md`、`docs/sub-link/`、`docs/rel.md` 等在根内目标可读。
- `walk_archive` 对每个路径段 canonicalize 目标后，始终检查它是否落在当前层解压根（先 canonicalize）内；越界返回 403 Forbidden 且不泄漏宿主内容。即使归档同时含 `sub/up -> ..` 与 `peek -> sub/up/..` 这类词法在根内、内核解析却落到解压根父目录的链接，walk 仍以 canonical 检查拒绝，宿主文件不会被读取。
- 指向根外宿主路径的条目（绝对链接、越界相对链接）在提取阶段就不存在，因此任何虚拟路径访问都返回 404；宿主 `/etc/passwd` 等路径不可读。

**写入防护**：
- 普通文件/目录写入若父组件是已物化的软链接或非目录 → 整包拒绝（400“压缩包包含经过软链接的路径”），不会写到解压根外；硬链接/软链接条目的父路径经过软链接时作为该条目跳过（不拒整包）。
- 最终目标已是软链接时，普通文件/目录写入由 `existing_symlink` 拒绝；同名后续条目更早被重复路径守卫拦截，大小写别名仅在大小写不敏感文件系统上可达最终目标守卫。
- 硬链接目标经软链接解析到根外（如 `out` 指向根外被跳过后 `out/passwd`）因目标不存在被拒绝并计硬链接跳过；父路径或最终目标为既有软链接的硬链接/软链接条目由文件系统失败并计跳过，不替换原链接。

**文件夹打包与预检（与 ARC-06 共享）**：从解压缓存子树构建 ZIP 时 `WalkDir` 不跟随软链接，软链接（含目录软链接）不会进入打包；物化后的硬链接是普通文件，会被包含。文件夹打包始终可用，不再有 trusted/safe 门禁。`?download=zip&check=1` 预检与打包共用跳过判定，只列出缓存中已被物化的软链接（相对虚拟所选文件夹、按 `path` 排序、目录链接不带尾斜杠）：`trusted-links.*` 在 Unix 上分别列出 `alias.md`、`docs/rel.md`（仅 tar.gz/tar.xz）与 `docs/sub-link`；解压阶段已被拒绝的越界/绝对链接与特殊条目不在缓存中，仍只计入 `archive-notices`，不会重复出现在预检 `skipped` 中（`links.tar.gz` 预检为空数组）。物化硬链接是普通文件，不出现在 `skipped` 且仍进入 ZIP。浏览器可浏览根内软链接（Markdown 渲染、目录软链接进入列目录）并看到跳过提示气泡。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 统一链接规则 | 任意根（无 Trust/safe 开关） | 根内相对/目录软链接物化；绝对/越界/非法与特殊条目跳过计数；无 link notice | 单元 + 集成 |
| 夹具计数（links.*） | `links.tar.gz/.tar.xz/.zip`、`links.7z` | tar/zip：条目 8，跳过 5（链接 2、特殊 3）；7z：条目 5，跳过 3（链接 2、特殊 1）；tar/zip 的 `link-hard` 可读（7z 无硬链接条目） | 单元 + 集成 |
| 夹具计数（trusted-links.*） | `trusted-links.tar.gz/.tar.xz/.zip/.7z` | tar.gz/xz：条目 15/13，跳过 6（链接 3、特殊 3）；zip：条目 12，跳过 6（链接 2、特殊 4）；7z：条目 10，跳过 3（链接 2、特殊 1） | 单元 + 集成 |
| 根内软链接可读 | `trusted-links.tar.gz/.tar.xz` 的 `alias.md`、`docs/rel.md`、`docs/sub-link`、`docs/sub-link/x.md`；ZIP/7z 的 `alias.md`、`docs/sub-link`、`docs/sub-link/x.md`（无 `docs/rel.md`） | `read_link` 等于存储目标；Markdown 渲染；目录软链接列出并读取目标；无尾斜杠 301 | 单元 + 集成 |
| 硬链接限制 | `trusted-links.tar.gz/.tar.xz` 的 `hard-copy.md`、`links.tar.gz/.tar.xz` 的 `link-hard`；动态 tar 的缺失/后置/绝对/经链接越界目标 | 仅已解压根内普通文件成功；其余计硬链接跳过；物化后是普通文件；ZIP/7z 无硬链接条目 | 单元 + 集成 |
| 绝对/越界目标 | `host-link -> /etc/passwd`、`link-sym`、`leak`、`escape-link -> ../outside-secret` | 不物化、不可读（404）；页面无 `/etc/passwd`；根外无文件生成 | 单元 + 集成 |
| tar 目标归一化 | 动态 tar：`docs/rel.md -> ok.md`、`docs/up.md -> ../alias.md`、`nested/up -> ..`、`dot-link -> .`；`host-link`、`escape-root -> ../outside-secret`、`sub/escape -> ../../outside-secret`、`backslash -> ..\\outside-secret` | 根内按父目录归一化通过并原样存储目标；绝对/越界/反斜杠拒绝并计软链接跳过 | 单元 |
| ZIP 目标校验 | 动态 zip：`alias.md`、`dotdot-ok -> ./docs/../docs/ok.md`、`/etc/passwd`、`../`、`../../`、`sub/../../`、反斜杠、空目标、NUL、4097 字节、socket | 根内 2 个物化；8 个软链接跳过；socket 计特殊；`hardlinks=0` | 单元 |
| 7z 属性识别 | `links.7z`、`trusted-links.7z` | Unix `st_mode` 软链接走统一 `write_symlink`；FIFO 计特殊 | 单元 + 集成 |
| 跨层计数合并 | `nested-links.zip`、`all-notices.zip` | 外层跳过 1（链接 1）；内层跳过 3（链接 2、特殊 1）；`all-notices` 内层提示 2 项（跳过+深度），顺序 skip→depth；无 link notice | 单元 + 集成 |
| 非 Unix 平台 | Windows 无 Unix symlink | 软链接全部计跳过（`skipped.symlinks`），硬链接仍物化普通文件；整包不失败 | 单元 + 集成 |
| 父路径穿软链接（文件/目录） | tar `out -> docs` 后 `out/evil.txt` 或 `out/evil-dir/` | 400“压缩包包含经过软链接的路径”，根内无写入 | 单元 |
| 父路径穿软链接（硬/软链接条目） | `out -> docs` 后 `out/evil-hard`、`out/evil-link` | 对应条目计跳过；整包成功；`out` 本身仍物化 | 单元 |
| 最终目标既有软链接/同名 | 同名后续条目；大小写别名 | 同名先被重复路径拒绝；大小写不敏感 FS 上“经过软链接”；Linux 独立文件；Windows 大小写重复由 ARC-03 重复路径单元用例覆盖，软链接别名分支仅在非 Windows 执行 | 单元 |
| walk canonical 包含检查 | 动态 tar：`sub/up -> ..`、`peek -> sub/up/..` + 解压根父目录宿主文件 | `/peek/`、`/peek/<宿主文件>` 均为 403 且无宿主内容；`/sub/up/` 与根内文档 200 | 单元 |
| 列表非跟随 metadata | 归档目录中的目录软链接行 | 行 href 无尾斜杠；无尾斜杠 URL 301 到带斜杠目录页 | 单元 + 集成 |
| 文件夹打包跳过链接 | `trusted-links.tar.gz/?download=zip`、`links.tar.gz/?download=zip` | 软链接/目录软链接/越界链接不进 ZIP；物化硬链接作为普通文件包含 | 单元 + 集成 |
| 文件夹打包预检 | `trusted-links.*/?download=zip&check=1`、`trusted-links.tar.gz/docs/?download=zip&check=1`、`links.tar.gz/?download=zip&check=1` | 仅列缓存中物化的软链接（相对路径、`docs/rel.md` 仅 tar.gz/tar.xz、目录链接无尾斜杠、按 path 排序）；解压阶段跳过的链接/特殊文件不出现，`links.tar.gz` 为空数组；Windows 无物化链接为空数组 | 单元 + 集成 |
| 浏览器根内浏览 | 点击 `alias.md`、`docs/sub-link`；提示气泡 | 软链接 Markdown 渲染；目录软链接进入列目录；提示列出 1 项跳过并可展开 | 集成（Windows 跳过软链接部分） |

## 验证映射

- 夹具：[`tests/fixtures/archives/browse/ARC-04/README.md`](../../../../tests/fixtures/archives/browse/ARC-04/README.md)（links.*、trusted-links.*、nested-links.zip、all-notices.zip；`links.*`/`trusted-links.*` 均含 `escape-link -> ../outside-secret` 越界相对链接）。
- 单元测试：`tests/unit_archives.rs::browse::arc_04_links_containment`，覆盖统一计数与提示、tar 父目录基准归一化、硬链接顺序/越界、ZIP 目标校验、写入穿软链接/最终目标/大小写别名、walk canonical 拒绝间接越界、非跟随列表、文件夹打包链接跳过、非 Unix 平台分支（`trusted-links.tar.gz` 与 ZIP/7z 的跳过计数均由非 Unix 单元直接断言）；BRW-05 单元另有归档虚拟目录 check 用例（物化链接被列出、解压阶段跳过的链接不重复出现、Windows 为空数组）。
- 集成测试：[`tests/integration/archives/browse.mjs`](../../../../tests/integration/archives/browse.mjs) 的 `ARC-04`，真实二进制验证统一页面/计数/提示、根内软/硬链接读取、绝对与越界链接 404、文件打包、`trusted-links.*` 虚拟目录预检（物化链接列表、相对虚拟目录路径）、`links.tar.gz` 预检空数组、嵌套与合并提示、Chrome 根内软链接导航（Windows 仅验证跳过计数、硬链接与空预检）。
- 实现入口：[`src/domain/archive/mod.rs`](../../../../src/domain/archive/mod.rs)（`SkippedEntries`、缓存键、`ArchiveStore::get`）；[`src/domain/archive/extract.rs`](../../../../src/domain/archive/extract.rs)（`write_symlink`、`write_hardlink`、`ensure_real_parent`、`existing_symlink`、`read_link_target`、`unix_special_kind`、`seven_z_special_kind`、`follow_tar_link`）、[`src/core/path_policy.rs`](../../../../src/core/path_policy.rs)（`symlink_target_within_root`）；[`src/http/archive_walk.rs`](../../../../src/http/archive_walk.rs)（`walk_archive` canonical 包含检查）、[`src/http/browse/mod.rs`](../../../../src/http/browse/mod.rs)（`archive_view_for` 合并计数、非跟随目录列表）、[`src/http/browse/archive_notices.rs`](../../../../src/http/browse/archive_notices.rs)（跳过/深度提示合并）；[`src/http/dirzip.rs`](../../../../src/http/dirzip.rs)（`build_dir_zip` 跳过链接、`preflight_dir_zip`/`check_dir_zip` 预检）。

## 行为边界

- **同名最终目标**：归档内第二个同名条目（`alias` 后再 `alias`/`alias/`）会先触发 `Budget` 的重复路径错误（400“压缩包包含重复路径”），不会到达 `existing_symlink` 的“经过软链接”分支。最终目标 symlink 守卫只在条目名大小写不同但文件系统不区分大小写时可达（macOS 实测“经过软链接”；Windows 以小写键判重复；Linux 当作两个独立文件正常提取）。规范与单元按平台实测断言。
- 硬链接/软链接条目的父路径经过已物化软链接时是“计跳过”而非整包拒绝；普通文件/目录才是整包 400。父路径经过普通文件（非目录）也是硬错误（“无法创建解压目录: 路径已被普通文件占用”）。
- 软链接的创建期校验是**词法**校验（以条目父目录为基准）。它不尝试解析目标当时是否存在；读路径的硬边界是 `walk_archive` 的 canonical 包含检查——即使词法在根内但经嵌套软链接在解析时落到解压根外，虚拟路径访问仍返回 403。`peek -> sub/up/..` 这一场景由单元动态生成验证；夹具不包含此类间接越界。
- 夹具中的越界链接只有 `escape-link -> ../outside-secret` 这一种相对越界形态（加绝对 `/etc/passwd` 与缺失硬链接目标）；多级 `../../`、反斜杠、空/NUL/超长目标与间接越界由单元动态生成覆盖。
- `links.tar.xz`/`trusted-links.tar.xz` 由 tar.xz 生成时没有显式目录条目；`trusted-links.tar.gz` 原始夹具含 `docs/`、`docs/sub/` 两条目录条目，因此 tar.gz `entries=15`、tar.xz `entries=13`（新增 `escape-link` 后各 +1）。这是夹具结构差异，不是计数规则差异（目录条目计入条目数）。
- ZIP 不保存硬链接类型，`skipped.hardlinks` 对 ZIP 恒为 0；7z 夹具也无标准硬链接条目。`docs/rel.md` 仅存在于 `trusted-links.tar.gz/.tar.xz`（ZIP/7z 无此成员），`hard-copy.md`/`missing-hard` 仅存在于 tar 容器；`links.7z` 无 `link-hard`。
- Windows 上无法创建 Unix 符号链接：软链接条目失败并计为跳过，因此 `trusted-links.*` 的跳过计数与 Unix 不同（tar.gz/xz 为 9、zip 为 8、7z 为 5），集成按平台断言；但 Windows job 不跑功能集成，Windows 的 tar.gz 与 ZIP/7z 跳过计数由单元 `non_unix_skips_symlinks_but_keeps_in_root_hardlinks` / `non_unix_skip_counts_cover_zip_and_7z` 直接断言；`links.*` 只含绝对/越界软链接与硬链接，跳过计数与 Unix 相同。
- 浏览器提示气泡的展开交互在集成中只验证点击展开与条目数量/文案；悬停/键盘焦点/动画细节属 UI 相关功能点。
- 混合链接/特殊条目的归档不因链接条目拒绝整包；只有路径穿越（父路径穿过已物化软链接）与重复路径等路径安全错误会 400。
- 预检只扫描解压缓存子树：解压阶段被拒绝的越界/绝对/非法软链接、硬链接错误与特殊条目不会出现在缓存里，因此不在 `skipped` 中重复列出（它们只通过 `archive-notices` 提示）；只有本次打包实际会跳过的物化软链接（含目录软链接）会被列出。Windows 无法物化 Unix 软链接，所以 `trusted-links.*` 的预检 `skipped` 为空数组，与 ARC-06 的打包跳过行为一致。
