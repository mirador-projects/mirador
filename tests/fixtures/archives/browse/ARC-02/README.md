# ARC-02 · 嵌套深度、惰性展开与页面提示

`root/` 可直接作为 `--root` 启动。`nested.zip` 是 6 层链：`nested.zip → inner.zip → deep.zip → deeper.zip → deepest.zip → beyond.zip`；默认 `--archive-max-depth 2` 时最外层算第 1 层，第 3 层 `deep.zip` 回到普通文件。

## 覆盖内容

- 深度 1–5 与默认 2：每层虚拟根、边界归档按普通文件（内联 ZIP、`?download=1` 附件、无 extract loading scene）、边界后的 `/` 与更深条目 404、目录页 `archive-depth-notice`（“已达到压缩包最大嵌套层数（N 层）”）以及 `at_limit` 行的 `data-loading-scene`。
- 惰性展开：`lazy-broken.zip` 外层列出损坏的 `bad.zip` 与正常 `inner.zip`，外层始终可预览；只有进入 `bad.zip/` 时才返回分类损坏错误。
- 嵌套方向：`nested-tar.zip`（ZIP → tar.gz）、`sample.tar/inner.zip`（tar → ZIP）；嵌套 Markdown 相对图片/链接与 `../` 回链、面包屑、下载文件名、归档内文件夹打包。
- 每层独立边界：`nested-budget.zip`（内层 tar 单条 100 MB 声明 → 413）、`evil-nested.zip`（内层越界路径 → 400，外层仍可预览）、`nested-links.zip`（越界链接与 FIFO 的跳过计数跨层合并，无链接提示、不读宿主文件）、`plain-outer-encrypted.zip`（外层明文不弹窗，进入内层才询问，取消回外层根）。
- 归档内搜索 scope：`dir=nested.zip/inner.zip` 等虚拟目录触发 302 到全局搜索；归档页面无 `name="dir"` 输入。
- CLI：`--archive-max-depth 0` / `6` 被拒绝并指名参数；服务端用 `--archive-max-depth 1/3/4/5` 启动验证边界。
- 集成另在单元层验证祖先树在极小 `--archive-cache-bytes` 下存活（活跃 reader 保护）。

## 动态生成与临时目录

- 各深度服务使用临时配置目录与随机端口；CLI 拒绝场景也使用临时配置目录。
- `lazy-broken.zip` 等新样例为仓库内二进制夹具；其余缓存/祖先树场景在单元临时目录生成归档。

## 运行

```bash
node tests/run-feature.mjs ARC-02
cargo test --test unit_archives arc_02_nested_depth
```

规范：[`docs/features/archives/browse/ARC-02.md`](../../../../../docs/features/archives/browse/ARC-02.md)。
