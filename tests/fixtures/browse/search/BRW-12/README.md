# BRW-12 搜索范围（名称 / 内容）夹具

静态 `root/` 可直接作为 `--root` 启动：`fixture/readme.md`、`tests/fixtures/a.txt`、`docs/guide.md`、`notes.md`。用于验证两条范围与单一 NDJSON 流（内容为行级）的差异：

- **名称范围**（默认；只走路径、全树排名后连续发）：搜 `fixture` → `fixture/`（名称完全匹配，第 1 条）、`tests/fixtures/`（名称前缀）、`fixture/readme.md`、`tests/fixtures/a.txt`（仅路径命中，按 depth/小写路径），共 4 个结果；**不含** `notes.md`（只有内容命中）与 `docs/guide.md`。搜 `内容关键词` → 空流（无 `hit`，直接 `done`），无结果。名称范围视觉/计数/父目录定位不变，但同样窗口化（只渲染视口 ±6 行 + 选中行、固定行高 44/48、DOM 恒定；名称行 `a.gs-item.gs-name-row.gs-file`/`gs-dir`，无 `.gs-group`/`.gs-section`；记录按 `items` 数据快照重建、不重搜）。
- **内容范围**（行级；按 walk 发现顺序、文件内行号升序、命中即发）：搜 `fixture` → `notes.md` 第 1 行（`fixture 只在内容里。`，`/notes.md?raw=1#L1C1-7`）、`tests/fixtures/a.txt` 第 1 行（`fixture 内容。`，`/tests/fixtures/a.txt#L1C1-7`）共 **2 条行级匹配**，完成摘要「找到 2 条匹配」；**不含**目录行、文件头、`fixture/readme.md`（内容不含）与 `docs/guide.md`。搜 `内容关键词` → `docs/guide.md` 第 1 行（`内容关键词在这里。`，`/docs/guide.md?raw=1#L1C1-5`），摘要「找到 1 条匹配」；名称范围无结果。
- **没有 `all` 兼容模式**：`scope=all`（及空/未知）→ 400 JSON `invalid_scope`；请求缺省 `scope` 时按 `name` 处理；`cursor` 被忽略，响应无 `items`/`hasMore`/`nextCursor`/`partial`/页大小/偏移；查询长度无上限（无 `query_too_long`）。

单元/HTTP/压测还在临时目录中动态生成：单元/HTTP 的 55 个文件名/内容（名称与内容全量流一次返回、无分页/游标）、120 行级命中、多根前缀与 `scope` 错误、`--max-preview` 小阈值下的 `locate:false` 内容行；`tests/perf-search.mjs` 的 `many` 5,200 文件行级流（无自动停、`progress` 每 500 普通文件、耗时曲线/中断/内存）；浏览器流式 UI 的切范围（「已找到 0 条匹配」+ 固定 loading 行 + 临时 `min-height`、中止旧流、清 `min-height`）、命中不自动选中与 Enter 语义（无显式选中立即重搜当前查询、`↑`/`↓` 选中后 Enter 打开、空查询无动作、恢复记录 `explicitSelection=false` 先 Enter 仍搜索、键盘提示文案不变）、内容 flat 行固定三列（桌面 220/56/16、移动 104/40/8；snippet `minmax(0,1fr)`、`.gs-meta display:contents`、文件名右对齐 ellipsis、行号右对齐 tabular）与窗口化、记录按数据快照恢复（`rows`/`items` + 选中 + `scrollTop` + 阶段）、追加不顶/底部固定行/失败整体重试；不提交大文件或生成物。

运行：

```bash
cargo test --test unit_browse --locked search::brw_12
node tests/run-feature.mjs BRW-12 --jobs 1
```

规范见 [`docs/features/browse/search/BRW-12.md`](../../../../../docs/features/browse/search/BRW-12.md)。

切换稳定性（2027-01-01）：标签 `mousedown` 不抢焦点（焦点环不闪）与流式期间保持弹窗高度（临时 `min-height` 在结束/无结果/失败时清除）由 `_search-12-ui.mjs` 覆盖；内容行 `href` 带命中范围与源码页局部高亮见 BRW-10/SRC-01/SRC-02；超 `--max-preview` 的内容行打开普通文件页不定位（`locate:false`）见 BRW-10/SRC-03。