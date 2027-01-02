# SEC-06 · HTML/XHTML 顶层、源码、下载与同源交付

本夹具提供四类小型文件：

- HTML/XHTML 家族：`index.html`、`legacy.html`、`other.html`、`page.xhtml`、`page.xht`、`UPPER.HTML`、`UPPER.XHTML`、`space page.html`。
- 子资源与探针：`app.js`、`module.js`、`xhtml.js`、`docs.js`、`sw.js`、`app.css`、`style.css`、`data.json`、`evil.svg`、`guide.md`、`manifest.mf`。`index.html` 与 `page.xhtml` 中的探针验证主 origin 上的模块/经典脚本、storage、同源 fetch 与 CSS MIME。
- 归档样例：`bundle.zip`（含 `docs/page.html`、`docs/page.xhtml`、`docs/style.css`、`docs/evil.svg`、`manifest.mf`）、`reader.epub`（含 `OEBPS/chapter1.xhtml`，用于验证 `.epub` 不是阅读器）、`locked.zip`（ZipCrypto 加密，密码 `secret`，用于验证同源密码弹窗与不泄露内容）。
- 隐藏目录样例：`.hidden/inside.txt`；集成场景还会在临时副本里生成 `.git/config`、`node_modules/pkg.js`、`__pycache__/cached.pyc` 与可见嵌套文件 `visible/nested.txt`，验证主 origin 照常提供这些普通文件（没有第二 origin 隐藏过滤；目录列表与导航也默认全部显示）。

测试用到的 `.git`、`node_modules`、`__pycache__` 与额外隐藏/可见文件在临时副本里动态生成；`root/` 本身可直接作为 `--root` 启动。`space page.html` 用于验证原字节路径与源码入口保留百分号编码。

## 覆盖分支

- 主 origin：`text/html` / `application/xhtml+xml` 原字节顶层返回、无外壳/无 CSP/无强制 charset/无 302；脚本、localStorage、同源 fetch 在浏览器执行；`?view=1` 无独立语义；HTML 可执行 JS。
- 源码页：`?raw=1` 源码页（页面 CSP、行号定位点、同源相对预览链接 `/{encoded}`）；目录给出 `?raw=1` 入口；`.mf` 仅源码；`.epub` 只按归档容器浏览。
- 下载：`?download=1` 原字节附件、无 charset/无 CSP、`download` 优先于 `raw`。
- 归档内 HTML/XHTML 同规则；加密条目渲染同源密码弹窗且不泄露内容；`/locked.zip/` 不 302。
- 无第二 origin：运行记录无 `html_port`，`?open=` 不再拦截 Markdown/HTML，旧 `--trust/--untrusted/--safe/--security-level/--html-port` 已删除。

## 运行

```bash
node tests/run-feature.mjs SEC-06
cargo test --test unit_security http::sec_06
```

规范：[`docs/features/security/http/SEC-06.md`](../../../../../docs/features/security/http/SEC-06.md)。
