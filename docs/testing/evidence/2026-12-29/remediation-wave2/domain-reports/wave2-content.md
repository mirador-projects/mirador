# Wave 2 content 域修复报告（markdown + source + encoding）

- 执行时间：2026-12-29
- 范围：`MD-01..07`、`SRC-01..04`、`ENC-01..02` 的规范、夹具、单元测试、集成测试；根 `.gitattributes` 的 CRLF/编码夹具规则。
- 约束遵守：未修改生产代码（`src/**`、`web/**`）及其他域文件；未修改 `tests/support/harness.mjs`、`tests/check-*.mjs`、`tests/run-feature.mjs`、`tests/feature-taxonomy.json`、`docs/architecture.md`、`docs/testing/**`、`CHANGELOG.md`、`AGENTS.md`、`tests/README.md`、其他 `.logs/audit` 文件；仅写本报告。
- 基线：Lead 审计报告 `.logs/audit/content.md`（finding F-01..F-13），对应 `BACKLOG.md` 中 `content | F-*` 条目。

## 1. 修复映射总表

| Finding | 状态 | 修复摘要 | 验证 |
|---|---|---|---|
| content F-01 | fixed+verified | 三个 `*crlf*` 夹具写入真实 CRLF；`.gitattributes` 加 `-text`；集成先断言字节含 `\r\n` 再请求并断言输出无 `\r` | MD-01/MD-04 集成 PASS；`git ls-files --eol` 显示 `w/crlf attr/-text` |
| content F-02 | fixed+verified | `.gitattributes` 旧 `tests/fixtures/encoding/root/*` 规则迁到 `tests/fixtures/encoding/detect/*/root/* binary`，并保护 SRC-03/04 的 GBK/UTF-16 与 MD-01 NUL 夹具 | `git check-attr` 确认 binary/new paths；ENC-01/02 集成 PASS |
| content F-03 | fixed+verified | MD-06 嵌套列表等待结果纳入断言并断言选中 `UL`；每一步断言 `.line-target` 数量；引用/代码锚点偏移加上界；补充 front matter 物理行与 TOC 不写 hash | MD-06 集成 PASS=75（原 59，+16） |
| content F-04 | fixed+verified | MD-01 单元在 128 个填充后断言 target 仍命中，再验证第 129 个填充清空；集成清空测试移入独立 server（空缓存），断言 128 后仍旧、129 后刷新 | unit_markdown 74 passed（render::md_01 16 passed）；MD-01 集成 PASS=119 |
| content F-05 | fixed+verified | MD-05 正文宽度收紧到 `1150..1201`（780px 回退会失败）；>256K 复制改为与页面代码全文逐字相等并断言末行 | MD-05 集成 PASS=121（原 114） |
| content F-06 | fixed+verified | 通过补集成断言（MD-01 BOM/三连 dash、MD-03 extra-links、MD-04 BOM/空标题/三连 dash/HTML export/raw md、MD-06 front matter、ENC-01 剩余样例/xhtml 源码/symlink/归档）或校正矩阵自动化列（MD-01 任务列表、MD-03 data 行、MD-04 slug 行、SRC-02/04 目标行为、ENC-01 归档行）消除虚标 | 相关集成全部 PASS；`node tests/check-feature-map.mjs` OK |
| content F-07 | fixed+verified | 新增 `toc-auto.md` 验证无 id 裸标题生成 `toc-2`、冲突 `toc-3-2`；断言 TOC 点击不写 hash；手动滚动 scroll-spy 更新 active | MD-05 集成 PASS（新增 7 条断言） |
| content F-08 | fixed+verified | SRC-04 新增文档页（`.markdown-body`）查找、查询 trim、busy 重复点击忽略、轨道滑块拖动；集成运行期生成 `find-doc.md` | SRC-04 集成 PASS=108（原 99） |
| content F-09 | fixed+verified | MD-03 `alt` 规范改为“被拒图片 alt 纯文本；仅被拒链接标签保留行内 Markdown”，同步 known boundary 与断言名 | MD-03 集成 PASS=148；release 二进制探针复核 |
| content F-10 | fixed+verified | MD-05 规范明确 `data-table-layout`/`data-table-cols`/`data-table-nowrap` 为可观察 DOM 契约，与集成及 `check-source-contracts` CSS 固定一致 | 文档核对；无需改共享契约脚本 |
| content F-11 | fixed+verified | 修正 6 份夹具 README 的旧夹具路径；SRC-01 README “动态生成：无”改为真实临时生成清单与自包含说明 | `grep` 确认旧路径为 0；check-doc-links 2327 ok |
| content F-12 | fixed+verified | 删除未用夹具 `MD-01/simple.md`、`SRC-02/small.rs`/`longline.txt`、`ENC-02/empty.txt`；ENC-01 全部 33 个 fixture 均被集成引用（新增样例矩阵/归档/symlink）；ENC-02 `noext_utf16/32` 改为“夹具自带”；SRC-01 单元夹具补 `config.repo` 并测试 | ENC-01/02、SRC-01/02 测试 + 引用扫描 |
| content F-13 | fixed+verified | SRC-04 README 改为“仅直接改 `data-palette` 不重绘；UI 切色板/主题会重绘”，与规范和集成一致 | 文档/集成核对 |

## 2. 改动文件

### 规范
- `docs/features/markdown/render/MD-01.md`：缓存 128 清空说明（空缓存/预热门槛）、任务列表自动化列、验证映射（BOM/三连 dash/真实 CRLF）。
- `docs/features/markdown/render/MD-03.md`：被拒图片 alt 纯文本规范 + known boundary；矩阵 data 放行改为“单元全量 + 集成代表”；验证映射补 `extra-links.md`。
- `docs/features/markdown/render/MD-04.md`：标题 slug/行锚点交叉引用；验证映射补 `empty-headings.md`/BOM/三连 dash/真实 CRLF。
- `docs/features/markdown/document/MD-05.md`：TOC 自动 id/不写 hash/scroll-spy；宽度 1150–1201；>256K 复制全文逐字；表格运行时属性契约表述；验证映射。
- `docs/features/markdown/document/MD-06.md`：验证映射补 front matter 物理行、嵌套列表 UL、唯一 `.line-target`、锚点上下界、TOC 不写 hash。
- `docs/features/source/view/SRC-02.md`：分块目标自动化列改为“集成（目标行为）+ 单元（分块标记）”；夹具映射去掉已删除的 `small.rs`/`longline.txt`。
- `docs/features/source/view/SRC-04.md`：小源码/分块定位自动化列改为“集成（目标行为）+ 单元（锚点/分块标记）”；验证映射补文档页查找、trim、busy 重复点击、轨道滑块拖动、`find-doc.md`。
- `docs/features/encoding/detect/ENC-01.md`：归档内文本自动化列升为“单元 + 集成（bundle.zip 样例）”；验证映射补剩余样例、XHTML 源码、symlink。

### 夹具与 `.gitattributes`
- `.gitattributes`：删除旧 `tests/fixtures/encoding/root/*` binary 规则；新增 `tests/fixtures/encoding/detect/*/root/* binary`、`SRC-03/root/gbk-lite.txt binary`、`SRC-04/root/gbk.txt binary`、`SRC-04/root/utf16le.txt binary`、`MD-01/root/nul-char.md binary`；三个 `*crlf*` 夹具加 `-text`。
- 真实 CRLF 写入：`tests/fixtures/markdown/render/MD-01/root/crlf.md`、`MD-01/root/frontmatter-crlf.md`、`MD-04/root/frontmatter-crlf.md`（均实测 0 个裸 LF，全部为 CRLF）。
- 新增夹具：`MD-01/root/frontmatter-bom.md`、`MD-01/root/triple-dash.md`；`MD-03/root/extra-links.md`；`MD-04/root/frontmatter-bom.md`、`MD-04/root/triple-dash.md`、`MD-04/root/empty-headings.md`；`MD-05/root/toc-auto.md`；`MD-06/root/frontmatter.md`。
- 删除未用夹具：`MD-01/root/simple.md`、`SRC-02/root/small.rs`、`SRC-02/root/longline.txt`、`ENC-02/root/empty.txt`。
- README：`MD-01`、`MD-02`、`MD-03`、`MD-04`、`MD-05`、`MD-06`、`SRC-01`、`SRC-02`、`SRC-04`、`ENC-01`、`ENC-02` 的 `README.md` 已同步新夹具、CRLF/BOM 字节约定、动态生成清单、TOC/查找/复制/minimap 行为与旧路径清理。

### 测试
- `tests/integration/markdown/_render-01.mjs`：CRLF/BOM 夹具字节断言；BOM front matter、三连 dash 集成断言；缓存清空改为独立 server 的“128 仍命中 + 第 129 清空”。
- `tests/integration/markdown/_render-03.mjs`：新增 `extra-links.md` 断言组（空白/尖角目标、data 各类型与大小写、前导空格拒绝、大写 scheme、7 种全角句读/ASCII 标点、围栏不 linkify）；alt 断言名改为 `alt text`。
- `tests/integration/markdown/_render-04.mjs`：CRLF/BOM 字节断言；BOM front matter、三连 dash、三个空标题 `-1/-2/-3`、HTML export 404、`.md?raw=1` 预览与 Markdown 类断言。
- `tests/integration/markdown/_document-05.mjs`：宽度收紧；TOC 点击不写 hash；手动滚动 scroll-spy；`toc-auto.md` 自动 id/冲突 `-2`；>256K 复制全文逐字与末行断言。
- `tests/integration/markdown/_document-06.mjs`：嵌套列表 wait 结果纳入断言 + `UL`；每步 `.line-target` 唯一；quote/code 锚点偏移上下界（+60px）；TOC 不写 hash；`frontmatter.md` 物理行 7 目标。
- `tests/integration/source/_view-src04.mjs`：生成 `find-doc.md` 并覆盖文档页 `.markdown-body` 查找；find 查询 trim；复制 fetch 延迟 600ms 下 busy 期间重复点击仅写一次剪贴板；轨道滑块拖动定位。
- `tests/integration/encoding/_detect-01.mjs`：XHTML `?raw=1` 源码页浏览器断言；剩余 16 个文本编码样例 label/行数矩阵 + 3 个 UTF-32 二进制样例；`bundle.zip` (md/txt/html/raw/download) 归档断言；symlink alias rel 重写。
- `tests/unit/markdown/render/md_01_commonmark_code_lists_quotes.rs`：128 填充后 target 仍命中、第 129 个填充清除。
- `tests/unit/source/view/src_01_source_page_entry_head_actions_line_anchors.rs`：临时夹具补 `config.repo` 并加入页面语言/标签断言。

## 3. 验证结果

环境：macOS，本地工作树（含其他域并行改动）；2026-12-29。

### 集成（真实 release 二进制 / HTTP / headless Chrome）

命令：

```bash
node tests/run-feature.mjs MD-01 MD-02 MD-03 MD-04 MD-05 MD-06 MD-07 \
  SRC-01 SRC-02 SRC-03 SRC-04 ENC-01 ENC-02 --jobs 1
```

结果：`Features: 13 assertions: 1952 passed, 0 failed, 0 with zero assertions, 0 failed`（exit 0）。

| 功能点 | 本次前 | 本次后 | 变化 |
|---|---:|---:|---:|
| MD-01 | 104 | 119 | +15 |
| MD-02 | 119 | 119 | 0 |
| MD-03 | 114 | 148 | +34 |
| MD-04 | 124 | 139 | +15 |
| MD-05 | 114 | 121 | +7 |
| MD-06 | 59 | 75 | +16 |
| MD-07 | 111 | 111 | 0 |
| SRC-01 | 186 | 186 | 0 |
| SRC-02 | 63 | 63 | 0 |
| SRC-03 | 42 | 42 | 0 |
| SRC-04 | 99 | 108 | +9 |
| ENC-01 | 107 | 186 | +79 |
| ENC-02 | 535 | 535 | 0 |
| 合计 | 1777 | 1952 | **+175** |

（各功能点合计与全量集成总断言口径可能还包含其他域/共享场景；本次本域断言净增 175 条。）

### Rust 单元（本域 3 个 target）

命令：

```bash
cargo test --locked --test unit_markdown --test unit_source --test unit_encoding
```

结果：
- `unit_encoding`: 18 passed / 0 failed
- `unit_markdown`: 74 passed / 0 failed（含 `render::md_01` 16 passed）
- `unit_source`: 16 passed / 0 failed（含 `view::src_01` 8 passed）

### 追踪与文档

- `node tests/check-feature-map.mjs`：`feature map OK: 13 categories, 21 subcategories, 93 features, 1594 branch rows, 93 integration scenarios`。
  - 说明：本次未增删分支行；“1594” 是并行其他域改动后的当前总数（审计基线 1591）。
- `node tests/check-doc-links.mjs`：`doc links: ok (2327 checked)`。
- `git check-attr`（抽查）：ENC-01 `gbk.md`、ENC-02 `noext_nul_at_511`、SRC-04 `gbk.txt`、SRC-03 `gbk-lite.txt`、MD-01 `nul-char.md` 均为 `binary: set`；CRLF 夹具为 `text: unset`。
- 未运行 `bash tests/run-all.sh`（Lead 统一做全量）；未执行 commit/push。

## 4. 未完成 / 需 Lead 处理项

1. **BACKLOG 状态**：请把 `.logs/audit/BACKLOG.md` 中 `content | F-01..F-13` 全部更新为 `fixed+verified`（本任务不允许改其他 audit 文件）。证据可引用本报告路径与测试输出。
2. **全量计数同步**：本域集成断言 +175（总计 1952；各功能点见上表）；Rust 测试函数数未变（本域 108 个 target 通过）；`check-feature-map` 当前 1594 分支行（并行其他域改动所致，非本次 content 改动）；`check-doc-links` 2327 OK。请按 Wave 2 汇总更新 `CHANGELOG.md`、`docs/testing/**` 与最终报告的总数。
3. **Git 暂存/提交前检查 CRLF 夹具**：当前 `tests/fixtures/markdown/render/MD-01/root/crlf.md`、`MD-01/root/frontmatter-crlf.md`、`MD-04/root/frontmatter-crlf.md` 工作树已是 CRLF，`.gitattributes` 已加 `-text`；`git ls-files --eol` 在未暂存时显示 `i/lf w/crlf attr/-text`。请 `git add` 后确认它们变为 `i/crlf w/crlf attr/-text`，避免提交时把旧 LF index 带入。
4. **新夹具未跟踪**：新增 8 个夹具文件为 untracked（`MD-01/frontmatter-bom.md`、`MD-01/triple-dash.md`、`MD-03/extra-links.md`、`MD-04/frontmatter-bom.md`、`MD-04/triple-dash.md`、`MD-04/empty-headings.md`、`MD-05/toc-auto.md`、`MD-06/frontmatter.md`）；删除的 4 个夹具已从工作树移除，请按暂存一并处理。
5. **已知工具噪声**：`git diff --check` 会对三个 CRLF 夹具报 “trailing whitespace”（CR 字符），这是有意保留的 `\r`；CI/run-all 未使用 `git diff --check`。请勿在提交前用会规范化行尾的编辑器/工具重写它们。
6. **无需共享契约脚本改动**：F-10 通过把 `data-table-layout`/`data-table-cols`/`data-table-nowrap` 明确为可观察 DOM 契约解决；`tests/check-source-contracts.mjs` 现有选择器断言与之匹配。F-06 未改 `tests/check-*.mjs`；矩阵自动化列目前仍是自由文本，若后续要加门禁（计划 Wave 5），可把本次校正后的受控词表作为输入。
7. **F-04 说明**：MD-01 集成清空测试现在使用独立 server（空缓存），因此 `_render-01.mjs` 运行时间增加约一次启动（实测从 ~0.6s 到 ~0.8s）；两次启动均用同一临时根，不写仓库。
8. **未做的相邻项（非本任务范围）**：`MD-06` 首跳片段滚动竞态仍按规范 known boundary 保留；`SRC-04` minimap 8 tile 淘汰、文档页查找的“当前命中居中滚动”未在本次补测；`MD-05` 规范仍保留无头 `<dialog>` 环境假象说明。以上在审计报告中标为低优先级/已知边界，供 Lead 决定是否进入 Wave 3。

## 5. 备注

- 本次未改生产代码；所有新增断言均在当前生产实现上通过，未发现需要转入 Wave 3 的新产品缺陷。
- `MD-03/root/extra-links.md` 的尖角目标用引用式定义 `[angle-trim]: < a >`，避免 `check-doc-links` 把测试目标当成真实文档链接（沿用 MD-03 README 约定）。
- ENC-01 的新样例矩阵全部在当前 release 二进制上实测通过：`bom_utf8_only.txt`→UTF-8 BOM、`bom_utf16_only.txt`→UTF-16LE BOM、`nobom_le/be`→UTF-16LE/BE、`nobom_cn`→windows-1252、`gbk.js/json/xml`→GBK、`utf32*.{txt,css}`→二进制等。
