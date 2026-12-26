# SEC-07 · 子资源 MIME、SVG sandbox 与安全响应头

夹具以一小套静态站点覆盖 `fetch_kind` 兜底与安全头矩阵：

- 旧式/现代子资源扩展名：`docs.js`、`module.mjs`、`script.cjs`、`UPPER.JS`、`UPPER.MJS`、`UPPER.CJS`、`style.css`、`UPPER.CSS`、`data.json`、`UPPER.JSON`、`data.map`、`UPPER.MAP`、`site.webmanifest`、`UPPER.WEBMANIFEST`、`feed.xml`、`UPPER.XML`、`data.wasm`、`image.png`。
- 边界文件：`note.txt`、`guide.md`（legacy `*/*` 不能把 `.txt`/`.md` 当成子资源）；`manifest.mf`、`page.xhtml`、`page.xht`、`index.html`、`legacy.html`、`svg-host.html`。
- 大文件：`big.css`、`big.js`、`big.json`（均大于 `--max-preview` 小阈值，验证子资源不受预览上限限制、直接导航走轻量源码页）。
- SVG：`evil.svg`（内联脚本探针）与 `svg-host.html`（`<img>` 嵌入探针）。
- 浏览器探针：`index.html` + `app.js`/`module.js`/`sw.js`/`data.json` 验证主 origin 子资源与存储；`svg-host.html` 验证 `<img>` 嵌入 SVG。

证书、settings 链接均在集成场景中动态生成。

## 覆盖分支

- `fetch_kind` 优先级：`Sec-Fetch-Dest`（document/iframe/frame/object/embed/其它）、`Sec-Fetch-Mode: navigate`、`Accept`（text/html vs css/js/json vs `*/*`）、无 `Accept` vs 空 `Accept`、legacy 扩展名白名单与大小写、`.md`/`.txt` 边界。
- 主 origin 子资源 raw MIME/charset（CSS/JS/JSON/map/webmanifest/XML/WASM/图片/MD/TXT）、直接导航仍是源码页、`?download=1` 优先、`--max-preview` 不限制子资源。
- HTML/XHTML 即使被标记为子资源（`Sec-Fetch-Dest: script` 等）也保持主 origin 原字节顶层文档，无 CSP/无重定向。
- SVG 直开/图片/fetch/download 均带 `Content-Security-Policy: sandbox allow-top-navigation-by-user-activation`；直开脚本不执行、`<img>` 嵌入正常。
- 安全响应头差异：主页面 CSP/nonce、raw 无 CSP、JSON/纯文本头、HTML 文档无 CSP、SVG sandbox、设置页 XFO/frame-ancestors/referrer。

## 运行

```bash
node tests/run-feature.mjs SEC-07
cargo test --test unit_security http::sec_07
```

规范：[`docs/features/security/http/SEC-07.md`](../../../../../docs/features/security/http/SEC-07.md)。
