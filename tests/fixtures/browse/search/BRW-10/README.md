# BRW-10 全局搜索夹具

小型静态样例，`root/` 可直接作为 `--root` 启动：`_search` 真实文件（无标记时普通文件优先）、`docs/guide.md`、`page.html`、`plain/note.txt`、`scripts/example.rs`、隐藏文件 `.env`、隐藏目录 `.hidden/`、生成目录 `node_modules/` 与 `target/`、中文路径 `中文 目录/说明.md` 以及仅路径命中的 `星舟-笔记.txt`。

**搜索范围与目录页一致**：隐藏目录（`.hidden/`）与生成目录（`node_modules/`、`target/`）里的文件同样进入搜索，不再按名字跳过任何目录；符号链接、FIFO/socket、归档容器、二进制/媒体/PDF/超大文件只按路径命中（不读内容、不进入归档内部）；非 UTF-8 名/含反斜杠或 NUL 的路径仍排除。目录名本身也会命中（见 BRW-11）。静态样例只保留小文件；大目录（50/51/120 个命中文件用于分页与结果上限）、多根临时根、真实 ZIP、2 MiB 边界、GBK/UTF-16/UTF-32、符号链接/FIFO/socket 与 `--verbose` 日志均在集成/单元测试的临时目录中现场生成，不提交大文件或生成物。

分页场景动态生成：单元/HTTP 用 51、55、100、120 个命中文件验证 50+1、50+5、50+50、50/50/20 续扫、恰好到底、匹配行 200 条上限与游标错误；浏览器用 55 个文件（`m-00.txt` 含 5 行匹配，其余各 1 行）验证第一页 50 条「已显示 50 个结果」且无「加载更多」按钮、滚动到底自动加载到 55 条「已显示全部 55 个结果」、默认 3 行 +「展开全部/收起」、加载中（无按钮）、失败重试、新查询/路由变化中止与移动端；「0 条 + hasMore」与「加载额外空页 + hasMore」用页面内 `fetch` 合成响应探针验证。文件头点击/Enter 打开父目录列表（`/`、`/docs/`），只有内容行打开源码页行；无「N 行」徽标。结果摘要用「个结果」（文件与目录都计入）。

查询词 `星舟` 在 `root/` 中命中 10 个文件（1 个路径命中 + 9 个内容命中，含 `.hidden/secret.md`、`node_modules/pkg/index.js`、`target/build.txt`）；该查询一次到底（`hasMore=false`、`nextCursor=null`），摘要「找到 10 个结果」，无分页状态行/「加载更多」按钮。

运行：

```bash
cargo test --test unit_browse --locked search::
node tests/run-feature.mjs BRW-10 --jobs 1
node tests/perf-search.mjs   # 含 120 文件三页与 5,200 文件预算续页基准（独立脚本）
```

规范见 [`docs/features/browse/search/BRW-10.md`](../../../../../docs/features/browse/search/BRW-10.md)。

内容行链接（2027-01-01）带首次命中字符范围 `#L<n>C<start>-<end>`（1 基含首尾、显示物理行含前导空白）；静态小文件覆盖短行，前导空白/Unicode/CRLF/5000 字符长行由单元测试动态生成。
