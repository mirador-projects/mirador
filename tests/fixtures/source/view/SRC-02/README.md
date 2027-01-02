# SRC-02 大文件分块、Worker 高亮与软换行

- 规范：[`docs/features/source/view/SRC-02.md`](../../../../../docs/features/source/view/SRC-02.md)
- 运行命令：
  - `cargo test --test unit_source src_02`
  - `node tests/run-feature.mjs SRC-02`
- 夹具根：`tests/fixtures/source/view/SRC-02/root/`；可直接作为 `--root` 启动。大文件由测试在夹具临时副本中生成（不会写入仓库）。

## 覆盖分支

- 分块阈值：`size > 256 KB` 且物理行数 > 500（结尾换行不额外算一行；空文件 1 行）；`>256 KB` 但 ≤500 行、>500 行但 ≤256 KB、恰好 256 KB、500 行带尾换行（按 500 行计、不分块）与 499 行/500 行无尾换行的边界；`data-source-lines`/gutter/锚点均无末尾空行，软换行包装数与锚点数一致。
- 分块标记：每 500 行 `<section class="source-chunk" data-start data-rows style="--rows:...">`，`<pre class="gutter">` 无锚点、`<pre class="code">`，完整文本不截断与分块提示。
- 客户端：懒生成 gutter 锚点、`content-visibility`/`contain-intrinsic` 的 `@supports` 回退、按请求空闲逐块高亮、快速跳转跳过非邻接块、>256K 字符块交 Worker（成功/静默等待不超时/错误回落纯文本）、Markdown 按行高亮、软换行（`data-soft-wrap=1`、span 闭合重开、gutter 等高、`#L` 覆盖层、resize 重排）、范围目标一次性（落地去 hash、2.4 秒清高亮、刷新不重播、2.4 秒内 resize 继续）。
- 浏览器：分块懒加载、可见块高亮、无横向溢出、行号对齐、`#L` 定位。

## 夹具文件

- `soft.rs`：首行 >4096 字符且含跨行块注释，用于软换行拆行与 hljs span 闭合重开。
- `emphasis.md`：按行高亮 Markdown 的对照样例。
- 测试期临时生成：`chunk.txt`、`exact500.txt`、`lines499.txt`、`lines500-nonl.txt`、`large450.txt`、`smallmany.txt`、`exact256k.txt`、`exact256k-plus.txt`、`idle-big.rs`、`worker-big.rs`、`tall.txt` 等。

行目标范围/超高行降级（2027-01-01）：`_view-src02.mjs` 在临时根生成 `tall.txt`（30,000 字符行）与 `chunk-long.txt`（600 行含 30,000 字符行），验证 `#L<n>C<a>-<b>` 蓝带 + 命中黄底、直接 `#L` 超高行只亮 21px 行号小条、短行/包裹行/分块与 resize 重排；**范围目标一次性**：落地立即去地址栏 hash、2.4 秒后蓝带/黄底自动清除且滚动不变、刷新不重播、2.4 秒内 resize 重排继续对齐、同页新范围 `hashchange` 重置计时；普通 `#L750` 回归保持 hash、持续高亮、刷新仍定位。

搜索侧：未超 `--max-preview` 的内容行（行级 flat 行）使用同一 `#L<n>C<a>-<b>` 形式，`_search-10-ui.mjs` 验证点击后源码页蓝带 + 命中黄底与 21px 行盒，并立即去地址栏 hash、2.4 秒后高亮自动清除且滚动稳定、刷新不重播（`_search-12-ui.mjs` 覆盖 flat 行数据与 href，不重复源码页跳转）；超过 `--max-preview` 的搜索内容行改为普通文件页（无 `?raw/#L`、`locate:false`），打开轻量源码页顶部不定位（轻量页保持无锚点/无 source 岛，见 SRC-03）；搜索行级 flat 行/窗口化/记录恢复见 BRW-10；本夹具只覆盖源码页自身。
