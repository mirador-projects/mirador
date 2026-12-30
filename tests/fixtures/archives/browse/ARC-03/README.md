# ARC-03 · 安全、预算、解压缓存与错误分类

`root/` 可直接作为 `--root` 启动。仓库内的夹具仍是小体积边界样例（最大约 15 KB），集中了预算、损坏、格式错误与路径安全样例：

- 预算：`sample.zip`（5 条目、877 字节解压量）、`nested-budget.zip`（内层 `big.tar` 头声明 100 MB + 1 的截断包）、`links.tar.gz`（统一链接规则下的缓存复用样例：绝对软链接与特殊条目跳过、根内硬链接物化）。
- 加密错误分类：`encrypted.zip`（ZipCrypto）、`encrypted-aes.zip`、`encrypted-multidisk.zip`、`encrypted-corrupt.zip`；密码分别为 `secret`、`aes-pass`（仅前者用于本类错误/预算断言）。
- 路径与重复：`evil.zip`（`../escape.txt`）、`duplicate.tar`/`duplicate.zip`（重复路径拒绝，400）。
- 其他失败：`unsupported-method.zip`（ZIP 压缩方法 99）、`unsupported-version.7z`（7z 主版本 1）、`garbage.7z`、`broken.zip`、`broken.tar.gz`、`underdeclared.zip`（声明解压大小小于实际数据）、`high-dict.tar.xz`（xz 解码内存超 128 MiB 上限）。
- 运行时生成（不提交）：`_browse-03.mjs` 在临时 root 用系统 `7z` 生成加密 `enc-conflict.zip`/`enc-conflict.7z`（文件/目录冲突）与 symlink 条目名 `超过上限` 的 `leak.7z`，验证加密包不误报密码、构造名不触发资源限制/不泄漏 decoder 文本（Windows 无 symlink 权限时 `leak.7z` 分支显式记录跳过）。

## 覆盖内容

- 默认预算（容器 200M、解压总量 1G、条目 20000、单条 100M、缓存 4G）与可配置边界；CLI 对五个大小/数量参数取 0 的启动拒绝；`--archive-max-bytes/entries/entry-bytes/extracted-bytes` 各自触发 413 与具体上限文案；`--archive-cache-bytes 1` 下单条仍可服务。
- 解压缓存键：路径、mtime、size、密码指纹（不含链接策略）；同一归档统一按根内规则解压并复用 Arc、文件改写/内外层归档变更失效、缓存 root 被删重解、LRU 与活跃 reader 保护、单条超缓存上限保留、0700 解压根、owner lock 与 24h 清理、并发首次提取、锁 poison 恢复（实现层防御，见规范已知边界）。
- 错误分类：`TooLarge`（413）、分卷、损坏、路径不安全、不支持、其它、`PasswordRequired`、`BadPassword`；HTML 错误页与解锁 JSON 错误信封两种呈现，均不泄露底层 decoder 原文。
- 条目计数：目录/链接/FIFO 计入条目，归档根 `./` 与 GNU longname/longlink、PAX global/local 扩展头不计入。
- 嵌套预算与越界只在进入内层时触发；外层仍可预览。
- 写入穿过已物化根内软链接父路径时归入“路径不安全/经过软链接”（单元临时 tar 生成，根外不落文件）。
- 单元在临时目录生成：两文件 ZIP、GNU/PAX 元数据 tar、大小写重复 tar、并发/缓存/清理样例；真实高字典 7z 由集成在临时目录用系统 `7z` 生成。
- **真实大归档预算/下载/缓存（集成运行时生成，不提交）**：`_browse-03.mjs` 在临时 root 生成三份真实归档（生成器见 `tests/integration/archives/_browse-large-fixtures.mjs`）：
  - `big.zip`：stored ZIP，`big-a.txt` + `big-b.txt` 各约 1.5 MiB（约 3.0 MiB 容器），真实高熵文本、行号与结束标记（`END BIG_A_END`/`END BIG_B_END`）。压低阈值验证：`--archive-max-bytes 2M` → 413 `压缩包超过 2 MB 上限`；`--archive-max-entry-bytes 1M` → 413 `压缩包单个条目超过 1 MB 上限`；`--archive-max-extracted-bytes 2M` → 413 `压缩包解压后超过 2 MB 上限`。
  - `many.zip`：stored ZIP，24 个真实 `notes/note-NN.txt`（每个约 0.7 KiB、含各自 `END NOTE_NN_END`）；`--archive-max-entries 20` → 413 `压缩包条目超过 20 个`；默认预算下 `notes/note-24.txt?download=1` 与生成字节一致。
  - `big.tar.gz`：手写 ustar 头 + `zlib.gzipSync`（不依赖系统 tar/7z），`tar-a.txt` + `tar-b.txt` 各约 1.75 MiB（gzip 容器约 2.44 MiB）；同样 `2M`/`1M`/`2M` 阈值分别 413，覆盖 tar.gz 解码路径的容器/单条目/解压总量预算（文案同上）。
  - 下载：`big.zip?download=1`、`big.tar.gz?download=1`、`big.zip/big-a.txt?download=1`、`many.zip/notes/note-24.txt?download=1` 均 200 附件；`Accept-Encoding: identity` 下 `Content-Length` 等于磁盘/条目字节数，响应字节与磁盘/生成数据逐字节一致（默认压缩传输解码后字节同样一致）。
  - 缓存：`--archive-cache-bytes 1` 下两次读取约 1.5 MiB 的 `big.zip/big-a.txt`、再读取约 1.75 MiB 的 `big.tar.gz/tar-a.txt`，均 200 且逐字节一致、`Content-Length` 精确；归档目录仍 200。
- **真实大 7z 条目（单元运行时生成，不提交）**：`real_large_7z_entries_hit_real_budgets_and_read_back` 用现有 `sevenz_rust2::ArchiveWriter`（COPY 模式，无新依赖、无系统 7z）在单元临时目录生成 `real-large.7z`：`seven-a.txt` + `seven-b.txt` 各约 1.55 MB（容器约 3.1 MB、解压总量 3,100,024 字节、含 `END seven-a`/`END seven-b`）。严格断言：容器 `2M` → 413 `压缩包超过 2 MB 上限`；单条目 `1M` → `TooLarge` + 413 HTML/JSON + 精确 `压缩包单个条目超过 1 MB 上限`；总量 `2M` → `TooLarge` + 413 HTML/JSON + 精确 `压缩包解压后超过 2 MB 上限`；真实 2 条目下 `--archive-max-entries 1` → `TooLarge` + 413 HTML/JSON + 精确 `压缩包条目超过 1 个`；均不含 `7z 解压失败`/`Other(` 包装文本；默认预算解压后逐字节与结束标记一致。该预算分类缺陷（原为 400/泄漏包装文本）已修复并覆盖。真实高字典 7z（集成运行时生成，不提交）：`_browse-03.mjs` 在临时目录写入 200 MiB 真实文本载荷（重复行 + `HIGH-DICT-7Z-END-MARKER` 结束标记），用 `7z a -t7z -m0=lzma2:d=256m -mx=1` 生成约 30 KiB 的 `high-dict.7z`；因 `7z` 会按输入大小自动缩小字典，小载荷不会得到 256 MiB 字典，故用例同时断言 `7z l -slt` 的 `LZMA2` 字典 ≥128 MiB（实测 `LZMA2:28`）并先跑 `7z t` 校验归档完整，再请求 `/high-dict.7z/` 断言 400 内存提示；`7z` 缺失或生成失败显式失败（CI Linux job 安装 p7zip-full）。`MaxMemLimited` 保持 400 内存提示。
- **保留的小夹具/边界**：`sample.zip` + `100`/`2`/`30`/`300` 极小阈值、`--archive-cache-bytes 1` 小条目复用；`nested-budget.zip/big.tar`（截断 tar 头声明 100 MB+1，仅用于 `TooLarge` 单条上限与嵌套每层预算）；`high-dict.tar.xz`（内存限制 400）；`underdeclared.zip`、`broken.*`、`duplicate.*`、`encrypted-*` 等错误分类样例。真实高字典 7z 在集成运行时用真实 `7z` 工具生成到临时 root（不写入仓库）。

## 动态生成与临时目录

- 预算与缓存参数通过 `--archive-*` 启动参数传入；0 值拒绝与未知标志由真实二进制的 `run` 子进程验证。
- `encrypted-corrupt.zip` 等多卷/截断样例为仓库内二进制夹具；真实高字典 7z 由集成在 `ctx.fixtureTempDir` 下的临时目录生成（200 MiB 载荷用后即删，归档约 30 KiB），随 fixture 清理删除，不写入夹具。
- 真实大 ZIP/tar.gz 由 `tests/integration/archives/_browse-large-fixtures.mjs` 在 `ctx.fixtureRoot`（runner 复制出的临时目录）内生成，随 fixture 清理删除；真实大 7z 由单元测试在 `tempfile::tempdir()` 内生成；仓库不新增多 MB 二进制。阈值按上表压低到数据附近（容器 2M、单条 1M、总量 2M、条目数 20），不是 100/30/300 字节级极小阈值。

## 运行

```bash
node tests/run-feature.mjs ARC-03
cargo test --test unit_archives arc_03_budget_cache_errors
```

规范：[`docs/features/archives/browse/ARC-03.md`](../../../../../docs/features/archives/browse/ARC-03.md)。
