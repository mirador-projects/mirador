# MD-03 · 链接/图片 URL 重写、协议白名单与自动链接

本夹具覆盖 `rewrite_target` 唯一管线、`is_safe_link` 白名单、linkify、图片 zoom 包装与裸 HTML 旁路。`root/` 可直接作为 `--root` 启动。

## 覆盖内容

- `links.md`、`sub/links.md`：相对/根相对/越根、`.`/空段/`..` 折叠、`%20`/`%2520`/`%23`/`%3F`/`%25`/`%2B`、中文与空格、query/fragment 保留、query-only 保留当前文档路径、空目标、协议相对、外链 scheme；子目录文档验证从父目录解析。
- `bad-links.md`：`javascript:`/`vbscript:`/`file:`/`vscode:`/`vscode-insiders:`/非图片 `data:` 拒绝后只留标签文本或 alt 纯文本（标签内强调仍渲染，alt 始终纯文本）；`data:image/*;` 放行与大小写边界；混淆 scheme 变成内部路径；反例含强调标签。
- `extra-links.md`：空/空白/尖角目标、data 图片子类型（gif/webp/avif/参数/无 payload/大写 PNG）与大小写拒绝、前导空格 `javascript:` 拒绝、大写 scheme、7 种全角句读与尾部 ASCII 标点、围栏代码不 linkify。
- `autolinks.md`：http/https、www.、邮箱、ASCII 与全角句读截断、U+3000、angle autolink、CJK 路径、括号/查询/实体、代码/显式链接/图片 alt 不链接、标题/表格内链接、`<a b.md>` accepted deviation。
- `zoom.md`：内联/引用/标题/data URI 包装，`a.zoom` 的 href 与 img src 逐字节相同，链接内徽章不包装（普通与强调），各块级上下文、代码内不包装。
- `raw-bypass.md`：裸 HTML `<a>`/`<img>` 不走重写与协议检查（安全边界是页面 CSP，见 MD-04）。
- `img.png`、`img/a.png`、`guide.md`、`sub/b.md`、`doc.md`、`a#b.md`、`中文目录/说明.md`、`中文.png`：链接目标；图片与 `guide.md` 为本夹具自带输入。

协议/编码/越根等不落在仓库内的 target 在 `links.md`、`sub/links.md`、`bad-links.md` 中用引用式定义（`[label][id]` + `[id]: target`）书写，避免文档链接门禁把测试 URL 当成真实文档链接；渲染结果与内联写法共用同一套 `rewrite_target`/`is_safe_link` 管线，内联 dest 分支由 `tests/unit_markdown.rs::render::md_03_links_images_autolinks` 覆盖。

## 运行

```bash
node tests/run-feature.mjs MD-03
cargo test --test unit_markdown render::md_03
```

规范：[`docs/features/markdown/render/MD-03.md`](../../../../../docs/features/markdown/render/MD-03.md)。
