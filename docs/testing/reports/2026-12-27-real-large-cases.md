# 2026-12-27 真实大文件用例补齐与 7z 预算错误修复

> 后续补充 UI-07 文件夹打包 120 秒超时用例后，当前全量更新为 578 项 Rust 测试 / 93 features 9146 assertions / 1468 分支行，见 [UI-07 超时用例报告](2026-12-27-ui-07-folder-zip-timeout.md)。本报告中的 9142 条断言与 1467 条分支行是该批次当时的验收结果。

## 1. 范围与背景

用户指出此前的“大文件”用例存在模拟成分：PLG-06 用 42 B 的 `big.rs` + 假 rustfmt 追加 5400 个空行；压缩包大文件预算用极小阈值/截断头，没有真实多 MB 归档、大条目预览或真实大文件夹打包。

本批次补齐两块真实大文件用例，并修复真实 7z 用例触发的生产缺陷：

- PLG-06：真实大 Rust 源（输入约 411 KiB、5403 行）+ 真实 `rustfmt` 的端到端大文件格式化；全部 5400 条代码行故意未规范化，验证整份文件被重排而非只改首行。
- ARC-03/ARC-06：运行时生成真实多 MB ZIP / tar.gz、真实大条目、真实大文件夹，使用测试配置压低上限触发预算。
- ARC-03：真实大 7z；修复 7z 单条目/解压总量/条目数预算错误被归为 `Other` 的问题。

大文件仍按仓库约定在测试运行时写入临时目录，不提交进仓库（`tests/`、`docs/` 无新增 >1 MB 文件）。

## 2. 真实数据与测试配置

### 2.1 PLG-06 真实大文件格式化

| 项 | 值 |
|---|---|
| 输入 | 运行时生成 `large.rs`：5403 行非空 Rust 代码，421,361 B（约 411 KiB），含 5400 条故意未规范化的 `pub   const   ITEM_xxxx : &str ="…" ;` 代码行、未格式化的 `fn main(){…}` 与末尾 `// LARGE_FORMAT_END_MARKER` |
| 格式化器 | 真实 `rustfmt` 1.12.0-stable，默认配置（无 `rustfmt.toml`）；`system-rustfmt` 调用 `rustfmt --emit stdout --edition 2024`（失败回退 2021） |
| 输出 | 5408 行、394,409 B（约 385 KiB），无空行；头部函数与全部 5400 条 `ITEM_*` 均被规范化（无 `pub   const` 残留），结束标记保留；输出中与输入完全不同的行 >5000（实测 5406） |
| 阈值 | **不压低阈值**：输出自然同时满足 `> 256 KiB` 与 `> 5000 行`；`>/= 500` 行/块，共 11 块（首块 500 行、末块 408 行） |
| 验证 | `/_format` 直调断言两个阈值与整份文件重排（规范化 `ITEM_*` 恰 5400 条、中段 `ITEM_2700` 已重排、输入 5400 条均为未规范化行、输出无 `pub   const` 残留）；真实 Chrome 源码页验证 `system-rustfmt` 入口、`.source-format-view.source-chunked`、分块/gutter、完整结束标记、DOM 与 `/_format` 结果完全一致且中段/末段均为规范化内容、`data-source-formatted="1"`、无加载遮罩闪现、minimap 刷新、切回原文保留未格式化原文且无新请求 |
| 测试 | `tests/integration/plugins/_format-06-large.mjs`（335 行）由 `format.mjs` 的 PLG-06 调用；旧 `*BIG*` 假分支与 `big.rs` 已删除 |

真实 rustfmt 缺失时测试显式失败并提示安装 Rust 工具链的 `rustfmt`，不会静默跳过或退回假工具。

### 2.2 ARC-03 真实大归档预算与下载

生成数据与配置（全部运行时写入临时 root）：

| 数据 | 真实内容 | 测试配置 | 断言 |
|---|---|---|---|
| `big.zip` | stored ZIP，2×约 1.5 MiB 真实高熵文本（总解压约 3.00 MiB，各带 END 标记） | `--archive-max-bytes 2M` | 真实容器超限 → 413 `压缩包超过 2 MB 上限` |
| 同上 | 同上 | `--archive-max-entry-bytes 1M` | 真实单条目超限 → 413 `压缩包单个条目超过 1 MB 上限` |
| 同上 | 同上 | `--archive-max-extracted-bytes 2M` | 真实累计解压超限 → 413 `压缩包解压后超过 2 MB 上限` |
| `many.zip` | 24 个真实 `notes/note-NN.txt`（约 0.7 KiB/条） | `--archive-max-entries 20` | 真实条目数超限 → 413 `压缩包条目超过 20 个` |
| `big.tar.gz` | 手写 ustar + gzip，2×约 1.75 MiB 真实文本（容器约 2.44 MiB） | 2M / 1M / 2M 同上 | 真实 tar.gz 解压路径同样 413 与具体文案 |
| 容器/条目下载 | 真实 ZIP / tar.gz / 1.5 MiB 条目 | `Accept-Encoding: identity` + 默认编码 | 状态 200、Content-Length 等于磁盘/条目大小、逐字节一致；默认压缩响应解码后一致 |
| 真实缓存 | 1.5 MiB ZIP 条目、1.75 MiB tar.gz 条目 | `--archive-cache-bytes 1` | 两次读取均 200、逐字节一致、精确 Content-Length |

现有极小阈值（100/30/300 字节）、`nested-budget.zip/big.tar` 截断头声明 100 MB、高字典合成头等仍保留，作为边界/防御用例。

### 2.3 ARC-06 真实大条目与真实大文件夹打包

| 数据 | 真实内容 | 测试配置 | 断言 |
|---|---|---|---|
| `large-entries.zip` 的 `docs/large.md` | 338,351 B、617 行真实 Markdown，含 `LARGE_MD_END_MARKER` | 默认 `--max-preview 20M` | 正常渲染 `<article>` 且结束标记完整；下载逐字节一致 |
| 同上 `docs/large.txt` | 379,580 B、601 行真实文本，含 `LARGE_TXT_END_MARKER` | 默认 | 源码页真实分块 `source-chunked`（500 行/块），结束标记完整；下载逐字节一致 |
| 同上两个条目 | 同上 | `--max-preview 100K` | 均进入 `data-source-lite="1"`（Markdown 无 `<article>`），结束标记完整；下载仍原字节 |
| `large-folder/` | `big.txt` 3,145,779 B（约 3.00 MiB）+ `second.txt` 1,048,641 B（约 1.00 MiB），真实文本 + END | `--folder-zip-max-bytes 2M` | 直接 413 HTML、`prepare=1` 413 JSON（真实 ZIP 实测约 2.62 MiB） |
| 同上 | 同上 | `--folder-zip-max-bytes 8M` | 200 `large-folder.zip`；ZIP 条目 `large-folder/`、`big.txt`、`second.txt` 的大小/字节/结束标记逐一校验；只含该子树 |

现有 `--max-preview 20 --folder-zip-max-bytes 1` 小目录用例保留。

### 2.4 真实大 7z 与生产缺陷修复

真实大 7z 由 Rust 单元测试用 `sevenz_rust2` writer（COPY，不新增依赖、不依赖系统 7z）生成：2×约 1.55 MiB 真实文本（各 50,000 行 + END），容器约 3.1 MB、解压总量 3,100,024 B。

发现并修复的生产缺陷（`src/archive/extract.rs`）：

1. `extract_7z` 回调把 `write_file`/`add_entry`/`create_dir_entry` 的 `ArchiveError` 包成 `sevenz_rust2::Error::Other`，导致 `TooLarge` 丢失，HTTP 400、页面/JSON 出现 `7z 解压失败: Other("压缩包单个条目…")`。
2. `seven_z_error` 未识别 `EntryLimitExceeded` / `TotalSizeLimitExceeded`；解压总量超限落成 400「无法预览压缩包」。

修复：回调保留原始 `ArchiveError` 并在解压停止后优先返回；`seven_z_error` 新增 `EntryLimitExceeded` → `压缩包条目超过 N 个`、`TotalSizeLimitExceeded` → `压缩包解压后超过 <size> 上限`，均为 `TooLarge`。`MaxMemLimited` 仍按原规范 400 + 内存提示。

修复后验证（真实约 3.1 MB 7z）：

- 容器 2M → 413 `压缩包超过 2 MB 上限`；
- 单条目 1M → 413 `压缩包单个条目超过 1 MB 上限`；
- 解压总量 2M → 413 `压缩包解压后超过 2 MB 上限`；
- 条目数 1 → 413 `压缩包条目超过 1 个`；
- 页面/JSON 均无 `7z 解压失败`/`Other(` 泄漏；默认预算逐字节读回 + 结束标记正确。

## 3. 环境

- macOS 27.2.1 arm64
- Rust 1.101.0、rustfmt 1.12.0-stable
- Node.js 22.23.5
- Google Chrome 159.0.8154.113

## 4. 命令与结果

| 验证 | 结果 |
|---|---|
| `cargo test --locked` | **578 passed / 0 failed / 9 ignored**（ARC 单元 51 项，含真实大 7z） |
| `cargo clippy --all-targets --locked -- -D warnings` | 通过 |
| `cargo fmt --all --check` | 通过 |
| `node tests/run-feature.mjs PLG-06 ARC-03 ARC-06 --jobs 1` | **3 features / 410 assertions passed**（PLG-06 105、ARC-03 145、ARC-06 160） |
| `node tests/run-feature.mjs ARC-01..ARC-06 --jobs 1` | 966 passed / 0 failed |
| `node tests/check-feature-map.mjs` | 93 功能点 / **1467** 分支行 / 93 场景 |
| `node tests/check-doc-links.mjs` | **1400** 条通过 |
| `node tests/check-code-standards.mjs` | 生产 135 文件 / 测试 266 文件 / 生产函数 1820；超限 0 |
| 功能集成 | **93 features / 9142 assertions passed / 0 failed / 0 zero-assertion**，120.3s（`--jobs 4`） |
| 源码性能（100KB/1MB/10MB 文本、1MB Rust） | 152 / 79 / 151 / 151 ms，均在预算内 |
| 产物冒烟 | `PASS=7 FAIL=0` |
| 全量 `bash tests/run-all.sh` | **exit 0，`ALL LOCAL CHECKS PASSED`** |

## 5. 证据

证据目录：[`docs/testing/evidence/2026-12-27/real-large/`](../evidence/2026-12-27/real-large/)。

- [large-cases.txt](../evidence/2026-12-27/real-large/large-cases.txt)：PLG-06 / ARC-03 / ARC-06 的 410 条真实大文件断言明细。
- [large-7z-unit.txt](../evidence/2026-12-27/real-large/large-7z-unit.txt)：真实大 7z 单元测试通过记录。
- [run-all-summary.txt](../evidence/2026-12-27/real-large/run-all-summary.txt)：全量验收摘要（exit 0 / ALL LOCAL CHECKS PASSED）。

## 6. 已知边界与未覆盖项

- **大文件不落库**：上述大归档、大源文件、大文件夹均在测试运行时生成，仓库未新增多 MB 文件；这符合现有测试约定。需要手动预览时，可用真实文件与测试中的配置复现。
- **7z 真实大条目仅在 Rust 单元/进程内路由覆盖**：Node 侧没有 7z writer，未加入真实二进制集成；7z 高字典（128 MiB）仍是用合成头验证的边界；`MaxMemLimited` 仍为 400 内存提示（按 ARC-03 规范）。
- `--archive-max-bytes`/单条目/解压总量/条目数/文件夹 zip 上限均通过测试参数压低到真实数据附近触发，不是默认上限（默认 200 MB/1 GB/20000 等不会在测试中实际分配）。
- 其他大文件相关用例：源码分块/轻量、大 Markdown/大代码块、编码大文件、媒体大图、性能预算使用真实生成数据；导出 `huge-code.md` 使用 50,000 行真实文本。本批次未改动它们的生产逻辑。
- 本轮生产改动仅 `src/archive/extract.rs` 的 7z 预算错误分类；没有 UI 布局变化，无新增截图；页面 413/文案通过真实路由断言与单元测试覆盖。
