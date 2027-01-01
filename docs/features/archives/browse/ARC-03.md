---
id: ARC-03
fixture: tests/fixtures/archives/browse/ARC-03
unit: tests/unit_archives.rs::browse::arc_03_budget_cache_errors
integration: tests/integration/archives/browse.mjs
---

# ARC-03 安全、预算、解压缓存与错误分类

## 行为

每次解压应用一组进程级预算：容器大小默认 200 MB、解压总量 1 GB、条目数 20000、单条目 100 MB、解压缓存 4 GB；分别由 `--archive-max-bytes`、`--archive-max-extracted-bytes`、`--archive-max-entries`、`--archive-max-entry-bytes`、`--archive-cache-bytes` 配置并可在设置页持久化。所有值必须大于 0；CLI 启动时拒绝 0 并在错误中点名对应字段。预算在每层独立计算。

提取前先检查容器大小，再逐条目检查条目数、单条目声明大小与累计解压总量；写入时按 `min(声明大小, ...)` 读取实际字节并再次检查单条与总量。条目计数包括普通文件、显式目录条目、软/硬链接、设备/FIFO 等可处理条目；归档根目录 `./`（目录）不计数，GNU longname/longlink 与 PAX global/local 扩展头不计入，7z anti-item 与空名跳过。重复路径由 `Budget` 去重集合拒绝（大小写键仅在 Windows 小写化）。声明与实际大小不一致时由解码器先报错（ZIP 的 `File is larger than its declared uncompressed size`、截断 tar 的声明超限等），解压目录被删除且不会返回部分内容。

提取结果保存在进程私有临时根下的 `0700` 每归档目录，键为（归档路径, mtime 秒+纳秒, size, 密码 SHA-256 指纹）；链接处理统一按归档根内规则，缓存键不再包含链接策略。命中复用同一 `Arc<Extracted>`；归档改写、mtime/size 变化、缓存 root 被删除、内层归档文件变化都会重新提取。缓存总量超过 `cache_bytes` 时按 LRU 淘汰，但跳过仍被调用方 `Arc` 持有的条目（活跃 reader/祖先链保护）；仅剩一个条目时即使超过缓存上限也保留。进程临时根使用 `.mirador-owner.lock` 独占锁；首次创建临时根前清理系统临时目录中超过 24 小时且无活跃 owner lock 的 `mirador-archive-*` 目录。首次提取由进程内互斥锁串行化，并发调用共享同一结果。

错误按用户文案分类：
- `TooLarge`（HTTP 413）：容器/条目/条目数/总量预算超限，保留具体上限（如“压缩包单个条目超过 100 MB 上限”）。ZIP、tar 与 7z 走同一分类：7z 回调保留原始 `ArchiveError`（含 `TooLarge`），`seven_z_error` 把 `EntryLimitExceeded`/`TotalSizeLimitExceeded` 映射为 `压缩包条目超过 N 个`/`压缩包解压后超过 X 上限`，不再把预算错误压成 `Other` 或 `7z 解压失败:` 包装文本；`MaxMemLimited` 仍归入下方的内存限制文案（`Other`、400）。
- 分卷：含 `Multi-disk` 的 ZIP EOCD 错误 → “暂不支持分卷压缩包”。
- 路径不安全：越界路径、非法路径、空路径、重复路径、经过软链接的路径 → “压缩包内路径不安全”。
- 不支持：`unsupported` 或消息含“不支持”（如 7z 主版本不受支持）→ “暂不支持这种压缩格式”。
- 损坏：`invalid/corrupt/unexpected eof/failed to fill/truncated/格式错误/无法解析` → “压缩包已损坏或不完整”。
- 其它：垃圾 7z、大小声明不一致等 → “无法预览压缩包”；ZIP 不支持的压缩方法归“暂不支持这种压缩格式”。
- `PasswordRequired`/`BadPassword`：仅由加密条目或密码校验产生，不用于分卷/损坏/格式错误。

呈现方式：归档错误统一返回 HTML 错误页（`<title>标题 · mirador</title>`、`<h1>`、说明 `<p>`、`error-advice`，413 保留返回上一页/首页操作）；`/_archive?__mirador=archive` 的 JSON 错误返回 `{status:"error", title, message, advice}`（413 仅用于 `TooLarge`，其余 400）。所有页面/JSON 都不回显 `mem_limit`、`Multi-disk`、`EOCD`、`UnsupportedVersion`、`BadSignature`、`compression method` 等底层 decoder 文本；路径安全与预算文案只保留产品自己的说明与具体上限。`.tar.xz` 解码内存上限 128 MiB、7z 内存上限 128 MiB（高字典拒绝）均归入资源限制文案；它们属于 `Other`（`is_too_large=false`），HTTP 状态为 400 而非 413。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 默认预算 | `mirador` 默认参数 | 200M / 1G / 20000 / 100M / 4G；深度 2 | 单元 + 集成 |
| 0 值拒绝 | 五个 `--archive-*` 上限各传 0 | CLI 退出非 0，错误点名对应字段（压缩包最大体积/解压后总量/最多条目数/单条目大小/解压缓存） | 单元 + 集成 |
| 容器大小超限 | `--archive-max-bytes 100` 打开 `sample.zip` | 413；`压缩包超过 100 字节 上限` | 单元 + 集成 |
| 条目数超限 | `--archive-max-entries 2` | 413；`压缩包条目超过 2 个` | 单元 + 集成 |
| 单条目超限 | `--archive-max-entry-bytes 30` | 413；`压缩包单个条目超过 30 字节 上限` | 单元 + 集成 |
| 解压总量超限 | `--archive-max-extracted-bytes 300` | 413；`压缩包解压后超过 300 字节 上限` | 单元 + 集成 |
| 真实大归档预算（ZIP） | 临时生成 stored `big.zip`：`big-a.txt` + `big-b.txt` 各约 1.5 MiB（~3.0 MiB 容器，真实文本、行号与结束标记）；`--archive-max-bytes 2M` / `--archive-max-entry-bytes 1M` / `--archive-max-extracted-bytes 2M` | 均 413；分别 `压缩包超过 2 MB 上限` / `压缩包单个条目超过 1 MB 上限` / `压缩包解压后超过 2 MB 上限` | 集成 |
| 真实大归档预算（tar.gz） | 临时生成 `big.tar.gz`（手写 ustar + `zlib.gzipSync`）：`tar-a.txt` + `tar-b.txt` 各约 1.75 MiB（gzip 容器约 2.44 MiB，真实文本与结束标记）；同上 2M/1M/2M | 均 413；同三条具体上限文案（走 tar.gz 解码路径） | 集成 |
| 真实多条目预算 | 临时生成 stored `many.zip`：24 个真实 `notes/note-NN.txt`（每个约 0.7 KiB，含各自结束标记）；`--archive-max-entries 20` | 413 `压缩包条目超过 20 个`；条目名不进入错误页；默认预算下单条目下载与原字节一致 | 集成 |
| 真实大容器/条目下载 | `big.zip`（~3.0 MiB）、`big.tar.gz`（~2.44 MiB）、`big.zip/big-a.txt`（~1.5 MiB）、`many.zip/notes/note-24.txt` 的 `?download=1` | 200 附件；`Accept-Encoding: identity` 下 `Content-Length` 等于磁盘/生成字节数，响应字节与磁盘/生成数据逐字节一致；默认压缩传输解码后字节同样一致 | 集成 |
| 真实大条目缓存 | `--archive-cache-bytes 1` 下两次读取 `big.zip/big-a.txt`（~1.5 MiB），再读 `big.tar.gz/tar-a.txt`（~1.75 MiB） | 200 两次逐字节一致、`Content-Length` 精确；归档目录仍 200（单条超缓存预算保留） | 集成 |
| 加密路径错误 / 构造条目名 | 集成用 `7z` 生成加密 ZIP/7z（正确密码但含文件/目录冲突）与条目名含“超过上限”的 7z | 加密包正确密码返回 400 产品错误，不返回 401“密码不正确”；构造名不得落入资源限制文案、不回显 decoder 文本/临时路径/条目名 | 集成 |
| 真实大 7z 条目（单元） | 单元临时用 `sevenz_rust2::ArchiveWriter`（COPY 模式，不新增依赖）生成 `real-large.7z`：`seven-a.txt` + `seven-b.txt` 各约 1.55 MB（容器约 3.1 MB、解压总量 3,100,024 字节，含结束标记） | 容器 `max_bytes 2M` → `TooLarge` / 页面 413 `压缩包超过 2 MB 上限`；单条目 `max_entry_bytes 1M` → `TooLarge` / 413 HTML 与 413 JSON，精确文案 `压缩包单个条目超过 1 MB 上限`；总量 `max_extracted_bytes 2M` → `TooLarge` / 413 HTML 与 413 JSON，精确文案 `压缩包解压后超过 2 MB 上限`；真实 2 条目下 `max_entries 1` → `TooLarge` / 413 HTML 与 413 JSON，精确文案 `压缩包条目超过 1 个`；均不含 `7z 解压失败`/`Other(` 包装文本；默认预算逐字节读回并保留结束标记 | 单元 |
| 声明 vs 实际 | `nested-budget.zip/big.tar`（声明 100 MB+1、文件截断）；`underdeclared.zip`（声明 2 实际 20） | 前者 `TooLarge` 单条上限；后者解码器报错归“无法预览压缩包”，无部分文件 | 单元 |
| 条目计数差异 | tar `./` + 目录 + 文件 + 软/硬链接 + FIFO；GNU longname/longlink；PAX global/local；ZIP 显式目录 | 根 `./` 与扩展头不计数；目录/链接/FIFO 计数；7z 目录计入 | 单元 |
| 重复路径（tar/ZIP） | `duplicate.tar`/`duplicate.zip` 两条 `dup.txt` | 400“压缩包包含重复路径”；路径不安全标题 | 单元 + 集成 |
| 大小写重复 | tar `Case.txt` + `case.txt` | Windows 拒绝重复；大小写不敏感 FS 后者覆盖；大小写敏感 FS 两个文件 | 单元 |
| 每层预算 | `nested-budget.zip/big.tar/` | 内层 413；外层仍 200 | 单元 + 集成 |
| 路径安全 | `evil.zip`（`../escape.txt`）、写入穿过已物化根内软链接父路径（单元临时生成 through-symlink；嵌套 `evil-nested` 见 ARC-02）；加密包中的文件/目录冲突与软链接路径 | 400/错误分类“压缩包内路径不安全”或产品路径/写错误（加密包不得误报密码不正确）；越界/经过软链接文案；不暴露条目名、不写到根外 | 单元 + 集成 |
| 分卷/损坏 | `encrypted-multidisk.zip`、`encrypted-corrupt.zip`、`broken.zip`、`broken.tar.gz` | 400；分卷/损坏标题；不误报密码、不弹密码框、不回显 decoder 原文 | 单元 + 集成 |
| 不支持格式与其它 | `unsupported-version.7z`（主版本 1）、`garbage.7z`、`unsupported-method.zip` | 7z 主版本/方法 99 → 暂不支持这种压缩格式；垃圾 7z → 无法预览；无原始错误 | 单元 + 集成 |
| 高内存/高字典 | `high-dict.tar.xz`；集成运行时由真实 `7z` 生成的 256 MiB 字典 7z（200 MiB 文本载荷，`LZMA2:28`） | 400；标题“压缩包超出资源限制”；说明“解压所需的内存超过了当前限制”；不出现 `mem_limit`/`MemLimited` | 单元 + 集成 |
| HTML/JSON 呈现 | 上述错误在页面与解锁 JSON 两种入口 | HTML 标题+说明+建议；JSON `{status,title,message,advice}`；均无 decoder 原文 | 单元 + 集成 |
| 缓存命中与失效 | 未变请求；mtime/size/路径变化；归档改写；内层归档改写；root 被删 | 未变复用 `Arc`；任一项变化重解；root 缺失时重解并重建目录 | 单元 |
| 缓存键/密码 | `links.tar.gz` 统一规则复用；`encrypted.zip` 正确/错误密码；同密码再取 | 同一归档只有一棵解压树；密码作用域不共享；同键复用；错误密码不污染缓存；密码不进入 root 路径/错误消息 | 单元 |
| LRU/活跃 reader/超缓存 | `cache_bytes=20` 三条约 10 字节；`cache_bytes=1` 单条 | 淘汰 LRU 未持有条目；活跃 Arc 保护；单条超预算仍保留并复用；加入第二条时淘汰旧条 | 单元 |
| 0700 与清理 | 每归档解压根权限；owner lock；48h 锁住/未锁目录、新鲜目录 | 解压根 0700；owner lock 被占用；锁住与新鲜的 24h 旧目录保留，未锁旧目录删除 | 单元 |
| 并发首次提取 | 8 线程 barrier 同时 `get` | 全部成功且 `Arc::ptr_eq` 同一解压树 | 单元 |
| 极小缓存真实服务 | `--archive-cache-bytes 1` 打开 `sample.zip/docs/a.md` 两次 | 200 渲染，第二次仍可用 | 集成 |

## 验证映射

- 夹具：[`tests/fixtures/archives/browse/ARC-03/README.md`](../../../../tests/fixtures/archives/browse/ARC-03/README.md)（预算、加密/分卷/损坏、路径/重复、方法/版本/垃圾包、高字典与缓存策略样例）。
- 单元测试：`tests/unit_archives.rs::browse::arc_03_budget_cache_errors`，覆盖预算与 0 值、条目计数、声明/实际、重复与大小写、缓存键/失效/LRU/活跃 reader/超缓存/0700/24h 清理/并发、错误分类与 HTML/JSON 呈现；临时归档在单元临时目录生成，真实高字典 7z 由集成在临时目录用系统 `7z` 生成。嵌套 `evil-nested` 越界路径的断言由 ARC-02 单元/集成覆盖（见 ARC-02 分支矩阵与 `arc_02_nested_depth.rs`），本模块不重复。真实大 7z 用例 `real_large_7z_entries_hit_real_budgets_and_read_back` 用 `sevenz_rust2::ArchiveWriter` 在单元临时目录生成两个 ~1.55 MB 真实文本条目（不新增依赖、不提交大文件），验证真实容器预算、条目/总量预算拒绝与默认解压逐字节读回。
- 真实大 7z 预算分类（**已修复并覆盖**）：早先真实大 7z 的单条目/解压总量预算会丢失 `TooLarge`（`extract_7z` 把 `write_file` 的预算错误包成 `sevenz_rust2::Error::Other`，`ExtractLimits::max_total_size` 的 `TotalSizeLimitExceeded` 也未识别），表现为 400，且单条目超限的页面/JSON 回显 `7z 解压失败: Other("…")` 包装文本。现 `extract_7z` 保留原始 `ArchiveError`，`seven_z_error` 识别 `EntryLimitExceeded`/`TotalSizeLimitExceeded`；`real_large_7z_entries_hit_real_budgets_and_read_back` 严格断言单条目/总量/真实条目数均为 `TooLarge`、HTML 413 与 JSON 413、精确干净文案且无包装泄漏，容器 `2M` 仍 413，默认预算逐字节/结束标记读回。`MaxMemLimited`（7z 128 MiB 高字典）仍按原规范为 `Other`/400 内存提示。
- 集成测试：[`tests/integration/archives/browse.mjs`](../../../../tests/integration/archives/browse.mjs) 的 `ARC-03`（`browser:false`），真实二进制验证页面/JSON 错误呈现、四组极小预算 413、0 值拒绝、极小缓存与路径/重复/分卷/损坏/内存限制；真实 7z 高字典（200 MiB 文本载荷 + 结束标记、`-m0=lzma2:d=256m`，先由 `7z t` 校验归档完整且字典 ≥128 MiB）在临时目录生成后请求返回 400 内存提示；另在临时 root 由 `_browse-large-fixtures.mjs` 生成真实大归档（ZIP 两个 ~1.5 MiB 条目、tar.gz 两个 ~1.75 MiB 条目、24 条目 ZIP），验证真实容器/单条目/解压总量/条目数 413、大容器与大条目下载的 `Content-Length`/字节一致性，以及 `--archive-cache-bytes 1` 下真实多 MB 条目仍可读写。
- 实现入口：[`src/domain/archive/mod.rs`](../../../../src/domain/archive/mod.rs)（`ArchiveError::copy`、`ArchiveStore`、`CacheState`、`evict`、`cleanup_stale_in`、`create_private_dir`、`Budget`）；[`src/domain/archive/extract.rs`](../../../../src/domain/archive/extract.rs)（`write_file`、`extract_zip/tar/7z`、内存上限常量、`seven_z_error`）；[`src/http/archive_walk.rs`](../../../../src/http/archive_walk.rs)（`archive_error_response`、`load_archive`）、[`src/http/browse/mod.rs`](../../../../src/http/browse/mod.rs)（`archive_offline` 门禁）；[`src/http/archive_unlock.rs`](../../../../src/http/archive_unlock.rs)（JSON 错误信封）；[`src/runtime/cli.rs`](../../../../src/runtime/cli.rs) 与 [`src/core/limits.rs`](../../../../src/core/limits.rs)（参数、默认值与校验）。

## 行为边界

- **真实高字典 7z**：`7z` 会按输入大小自动缩小字典（小载荷即使 `-md=256m` 也只写入 `LZMA2:12`），因此集成在临时目录生成 200 MiB 真实文本载荷（72 字节重复行 + `HIGH-DICT-7Z-END-MARKER` 结束标记，不写入仓库），用 `7z a -t7z -m0=lzma2:d=256m -mx=1` 生成约 30 KiB 的 `high-dict.7z`（`LZMA2:28` = 256 MiB 字典），并断言归档方法字典 ≥128 MiB、`7z t` 完整性通过，再验证服务端 128 MiB 解码内存上限的 400 内存提示。`7z` 缺失或生成失败时用例显式失败（CI Linux job 安装 p7zip-full），不再使用合成 7z 头。
- **真实大用例的数据与阈值**：仓库夹具仍只有小归档（`sample.zip` 等），极小阈值/截断/高内存边界用例（`sample.zip` + 100/30/300 字节、`nested-budget.zip/big.tar` 声明 100 MB 的截断包、`high-dict.tar.xz` 高内存 xz 样例）全部保留；真实多 MB 归档与高字典 7z 仅在测试运行时生成到临时 root（不提交、不写仓库），数据大小与压低后的阈值见上表及夹具 README。
- **大响应的 `Content-Length`**：服务端会对大响应做透明 HTTP 压缩，压缩传输会省略 `Content-Length`；集成用 `Accept-Encoding: identity` 断言服务端自身的精确 `Content-Length` 与磁盘/生成字节一致，并用默认编码请求断言解码后的字节仍与磁盘一致。
- **ZIP 重复路径**：`zip` 9 读取中央目录时会按名称去重，因此提取前检查 `ZipArchive::has_duplicate_names()` 并返回 400“压缩包包含重复路径”；与 tar 的重复路径拒绝语义一致。
- **ZIP 不支持的压缩方法**：解码器报 `compression method not supported`，错误分类同时匹配 `unsupported`/`not supported`/中文“不支持”，统一归入“暂不支持这种压缩格式”，不回显底层英文文本。
- 内存限制类错误（`.tar.xz` 128 MiB、7z 128 MiB 高字典）是 `Other` 且 `is_too_large=false`：HTTP/JSON 状态为 400，只有文案归“压缩包超出资源限制”。不要用 413 断言这两类。
- **错误分类边界**：预算只按 `ArchiveErrorKind::TooLarge` 与解码器内存诊断判定，不再用 `超过`+`上限` 文本启发式；原始 decoder 文本（可能含临时路径或构造条目名）只保留在内部诊断字段（`raw_decoder`），页面/JSON 永不回显。加密包只有条目负载读取失败（`EntryRead`）才映射为 BadPassword；路径安全/文件冲突/写失败保持产品错误。
- 声明大小与实际大小不一致由各解码器先拒绝（ZIP 报 `File is larger than its declared uncompressed size`、截断 tar 先触发声明超限）；`write_file` 读取后的“实际写入”二次检查是防御性路径，当前公开 API 无法绕过解码器直接触达，因此没有单独的“实际>声明但被写入检查拦下”的自动化样例。实测的错配结果是“无法预览压缩包”，无部分文件泄漏。
- 大小写重复只在 Windows 以小写键判定为重复；在 macOS 等大小写不敏感文件系统上，非 Windows 路径会写入同一文件（后条覆盖）；在大小写敏感文件系统上是两个独立文件。平台分支在单元中按运行期探测断言。
- 本功能点不测试缓存 TTL/定时清理（没有）；24h 清理只在首次创建临时根时执行。进程临时根由 `tempfile::tempdir()` 创建，在 macOS 默认 umask 下实测为 0755；每个归档解压目录由 `create_private_dir` 创建为 0700，owner lock 位于临时根内。
- 锁 poison 恢复（`lock_recover`）是内部防御路径：公开 API 无法在持有缓存/临时根锁时制造 panic，因此没有直接自动化用例，由代码审阅与旧内部测试线索覆盖；单元改为验证并发首次提取与活跃 reader 保护。
- 缓存上限淘汰只保证 `total_bytes <= cache_bytes` 或只剩一个条目；单条超过缓存预算的归档会保留到出现第二条可淘汰条目。
- 错误文案中的“路径不安全/重复路径”与预算具体上限属于产品文案，允许出现在页面上；只有底层 decoder 的英文/技术文本被隐藏。Path-safety 错误不暴露条目文件名（`escape.txt`/`dup.txt` 不出现）。写入穿过已物化根内软链接的路径安全样例在单元临时 tar 中生成（`out -> docs` 后 `out/evil.txt`），根外不落文件。
- 文件夹打包 413 与真实目录打包边界属 ARC-06；加密预算与密码分类的完整流程属 ARC-05。
