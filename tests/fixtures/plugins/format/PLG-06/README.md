# PLG-06 源码页格式化入口与临时格式化 UI

- 规范：[`docs/features/plugins/format/PLG-06.md`](../../../../../docs/features/plugins/format/PLG-06.md)
- 运行：`cargo test --test unit_plugins plg_06`、`node tests/run-feature.mjs PLG-06`

## 夹具内容

`root/` 包含 `demo.rs`（普通多行源码）、`slow.rs`（含 `// SLOW` 标记，假 rustfmt 延迟响应以观察 180ms 加载层）、
`fail.rs`（含 `// FAIL` 标记，假 rustfmt 失败以验证失败弹窗与重试）、`demo.py`（普通缩进的 Python 源码）、
`dedent.py`（假 ruff 去掉行首缩进，验证 Python 没有缩进敏感的二次校验、外部输出被直接采用）、`notes.md`（PATH biome + Prettier 候选入口）与 `plain.txt`（无 provider）。

大文件不写入仓库：PLG-06 集成场景（`tests/integration/plugins/_format-06-large.mjs`）在运行时于临时 root 生成真实大 Rust 源，并用本机/CI Rust 工具链自带的真实
`rustfmt` 端到端格式化（`PATH` 指向真实 rustfmt，`.rs` 只匹配 `system-rustfmt`）。假 `rustfmt`、假 `biome`、假 `ruff`、manifest 与临时设置由
集成场景生成，只服务 `SLOW`/`FAIL`/`demo`/`dedent`/`notes` 等小文件场景，不参与大文件用例。

## 运行时大文件（真实数据，非空行填充）

- 生成位置：临时 root 的 `large.rs`（集成场景运行时写入，不进仓库）。
- 输入：5403 行非空真实 Rust 代码，421,361 字节（约 411 KiB）。全部 5400 条
  `pub   const   ITEM_xxxx : &str ="large-format-fixture-item-xxxx-0123456789" ;` 都是故意未格式化的真实代码行，
  头部 `fn main(){let first=ITEM_0001;println!("{first}");}` 也未格式化，结尾为唯一标记 `// LARGE_FORMAT_END_MARKER`。
- 格式化器：真实 `rustfmt`（本机实测 1.12.0-stable，默认配置、无 `rustfmt.toml`），由 `system-rustfmt` 候选以
  `rustfmt --emit stdout --edition 2024` 调用（服务端解析失败时回退 `--edition 2021`）。
- 输出：5408 行、394,409 字节（约 385 KiB），无空行；头部函数被重排为多行，**全部 5400 条 `ITEM_*` 均被规范化为
  `pub const ITEM_xxxx: &str = "…";`**（不再含 `pub   const` 原样），结尾 `// LARGE_FORMAT_END_MARKER` 保留。
  输出自然同时满足 `> 256 KiB` 与 `> 5000 行` 两个分块阈值，测试未压低阈值、未注入空行、未伪造头部。
- 变化范围：`/_format` 直调断言输出中与输入完全不同的行 >5000、规范化后的 `ITEM_*` 行恰为 5400 条、中间条目
  `ITEM_2700` 已重排；格式化视图 DOM 同样验证中段/末段规范化内容，原文视图与切回后仍保留未格式化的
  `pub   const   ITEM_5400 : &str =` 原文，证明格式化作用于整份文件而不只是第一行。
- 大视图锚点：格式化视图为 5408 行全部预生成 gutter `<a id="L<n>" href="#L<n>">`（首块 `L1`…`L500`、`data-gutter-ready="1"`）；
  设置 `#L2700` 后 `L2700` 获得 `.target`、分块 `data-start=2501` 出现 `.source-target-line`；再次真实点击 `.source-format-view .gutter a#L2700` 反选：hash 空、无 `target`/覆盖层/`a:target`，滚动、历史、焦点不变、无刷新标记、格式化视图保持；重设 `#L2700` 后切回原文，同一 hash 由原文分块行定位重新解析，
  `L2700` target 与覆盖层回到原文视图。范围目标 `#L2700C1-2` 为一次性：落地去 hash、蓝带+命中黄底、2.4 秒后自动清除、切回原文不重播；普通 `#L2700` 仍保留 hash 并定位。

## 覆盖分支

- 无 provider：不显示格式化按钮与“缺少格式化器”提示；轻量源码（`data-source-lite="1"`）无格式化/查找入口。
- 有 provider：按钮、`data-format-*` 属性（含 `data-format-family` 与候选 `family`）、原文/格式化视图切换、缓存不重复请求、按钮 busy、锚点/查找/minimap 与 `mirador:source-format-change`。
- 加载层：180ms 延迟防闪，慢任务显示“正在格式化…”与默认未聚焦的「取消」；取消 Worker/系统工具后静默恢复并可重试，系统工具取消会结束服务端外部进程（集成在临时 root 生成 `cancel.rs` 与带完成标记的假 rustfmt 验证）；大结果 >256K 字符或 >5000 行按 500 行分块。
- 大结果：真实大 Rust 源经真实 `rustfmt` 输出 >256KiB 且 >5000 行，源码页暴露 `system-rustfmt`（`family=rust`）与「格式化」按钮；
  点击后出现 `.source-format-view.source-chunked`，500 行/块、首块 gutter 500 个锚点、全部格式化行均有锚点、完整结束标记与真实内容、
  `data-source-formatted="1"`、无加载遮罩闪现、minimap 刷新、`#L2700` 目标在格式化视图与切回原文后都可定位、再次点击 `#L2700` 反选清 hash/高亮并保持滚动与格式化视图、重设 `#L2700` 后 `#L2700C1-2` 范围目标一次性（去 hash、蓝带+命中黄底、2.4 秒自动清除）且随后普通 `#L2700` 切回原文仍定位、切回原文正常；
  `/_format` 直调同时断言两个阈值，并验证 5400 条代码行整体重排（不是只改首行）。
- 一次性范围目标：小格式化视图 2.4 秒内继承原文 `#L2C5-9` 的范围高亮（hash 保持空），2.4 秒后切回原文自动清除；大格式化视图 `#L2700C1-2` 去 hash + 蓝带/命中黄底、2.4 秒自动清除，随后 plain `#L2700` 切回原文仍定位；普通 `#L` 保持 hash 与刷新定位；格式化是临时视图、刷新回原文（`demo.rs` 格式化后点击 `#L3` 整页刷新，回到原文视图且 `#L3` 仍定位），格式化行号按格式化文本计数，刷新后原文存在的行仍定位、格式化后新增行号越界不定位（`format.mjs` 的 `demo.rs` 与 SRC-04 `_view-src04.mjs` 的 `format.json` 覆盖）。
- 行号反选（2027-01-02）：大格式化视图 `#L2700` 再次真实点击反选（hash 空、无 `target`/覆盖层/`a:target`、滚动/历史/焦点不变、无刷新标记、格式化视图保持激活），重设 `#L2700` 后切回原文恢复目标；小格式化视图反选由 SRC-04 `_view-src04.mjs` 的 `format.json` 覆盖，`format.mjs` 保留原有锚点/查找/缓存/一次性范围回归。
- Python 无缩进门：`demo.py` 经假 ruff 保持缩进并成功显示格式化视图（输出与原文一致）；`dedent.py` 假 ruff 去掉缩进并成功退出，
  其输出被直接采用并显示在格式化视图，无失败弹窗与内容失败文案，切回原文后仍保留带缩进的原文。
- 失败：弹窗只提供「确定」（无「简单格式化」/保守动作）、保留原文、不显示原始 stderr、焦点回到按钮、可重试；失败不缓存。
- 外部优先、内置 Prettier 兜底：系统工具/外部 manifest 排在 Prettier 之前，均携带服务端给出的 `family`。

找不到真实 `rustfmt` 时该用例显式失败并提示安装 Rust 工具链的 `rustfmt`，不会静默跳过或退回假工具。Python 场景依赖服务端输出 `family=python` 与 `system-ruff` 候选（契约见 PLG-05）。
