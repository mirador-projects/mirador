//! MD-05: document page shell, head metadata, action order, TOC placeholders
//! and the server-side markup that the code-bar / zoom islands enhance.

use super::common::*;
use mirador::server::app;

const DOC_MD: &str = "\
# 文档页布局

Intro paragraph with `inline code` and a [guide](guide.md).

## Section A

> 引用第一段
>
> 引用最后段落

| 列一 | 列二 |
|------|------|
| 值一 | 值二 |

<div class=\"raw-box\">裸 HTML 块</div>

<table id=\"raw-table\">
<tr><th>裸表头</th></tr>
<tr><td>裸表体</td></tr>
</table>

<h2 id=\"custom-raw\">裸 HTML 已有 id 标题</h2>

```python
def greet(name):
    return f\"hi {name}\"
```

```
plain fence without language
```

<pre><code>raw pre code</code></pre>

![像素](pixel.svg)

<img src=\"pixel.svg\" alt=\"裸像素\">

End section marker DOC_END.
";

fn doc_root() -> tempfile::TempDir {
    let dir = temp_root();
    let root = dir.path();
    write_text(root, "doc.md", DOC_MD);
    write_text(root, "doc.markdown", DOC_MD);
    write_text(
        root,
        "plain.md",
        "# Plain\n\nNo fenced or indented code here.\n",
    );
    write_text(root, "notoc.md", "Plain paragraph without headings.\n");
    write_text(root, "guide.md", "# Guide\n");
    write_text(
        root,
        "pixel.svg",
        "<svg xmlns=\"http://www.w3.org/2000/svg\"/>\n",
    );
    dir
}

#[tokio::test]
async fn doc_page_shell_head_and_toc_placeholders() {
    let dir = doc_root();
    let app = app(state(dir.path(), 0));
    let (status, _, html) = get(&app, "/doc.md").await;
    assert_eq!(status, 200);

    assert!(
        html.contains("<html lang=\"zh-CN\" class=\"no-js\" data-palette=\"tide\">"),
        "{html}"
    );
    assert!(html.contains("<title>doc.md · mirador</title>"), "{html}");
    assert!(
        html.contains(
            "<body data-totop=\"1\" data-page=\"doc\" data-islands=\"appearance nav search islandhead more totop scrollbar filetools toc code linetarget media export\" data-current-path=\"doc.md\" data-current-dir=\"0\">"
        ),
        "{html}"
    );
    assert!(
        html.contains("<div class=\"gap-crumb\"><nav class=\"crumbs\""),
        "{html}"
    );
    assert!(
        html.contains("<div class=\"topbar-title\"><h1>doc.md</h1></div>"),
        "{html}"
    );
    assert!(
        html.contains("<div class=\"shell has-toc\" id=\"shell\">"),
        "{html}"
    );
    assert!(
        html.contains("<main class=\"main\"><article class=\"content-card doc-card\">"),
        "{html}"
    );
    assert!(
        html.contains("<div class=\"island-head\" data-has-meta=\"1\">"),
        "{html}"
    );

    // Inline TOC placeholder is always server-rendered; the TOC island fills it
    // or hides it when there are no headings.
    assert!(
        html.contains(
            "<div class=\"toc-inline\" id=\"toc-slot\"><details class=\"toc\"><summary>本页目录</summary><nav class=\"toc-list\" aria-label=\"本页目录\"></nav></details></div>"
        ),
        "{html}"
    );
    assert!(
        html.contains("<aside class=\"toc-rail\" id=\"toc-rail\" aria-label=\"本页目录\"></aside>"),
        "{html}"
    );
    assert!(
        html.contains("<div class=\"doc-prose\"><article class=\"markdown-body\">"),
        "{html}"
    );
    // Sourcepos anchors are rendered by the server for line targeting.
    assert!(html.contains("data-sourcepos="), "{html}");
    assert!(html.contains("class=\"src-line\" id=\"L1\""), "{html}");
    assert!(html.contains("DOC_END."), "{html}");

    // A document without headings still ships the placeholders and toc island;
    // the client adds `no-toc` and hides them.
    let (_, _, notoc) = get(&app, "/notoc.md").await;
    assert!(notoc.contains("id=\"toc-slot\""), "{notoc}");
    assert!(notoc.contains("id=\"toc-rail\""), "{notoc}");
    assert!(notoc.contains("data-islands=\"appearance nav search islandhead more totop scrollbar filetools toc code linetarget media export\""), "{notoc}");
    assert!(notoc.contains("class=\"shell has-toc\""), "{notoc}");
}

#[tokio::test]
async fn doc_page_meta_and_action_order() {
    let dir = doc_root();
    let root = dir.path();
    let app = app(state(root, 0));
    let (_, _, html) = get(&app, "/doc.md").await;
    let source = std::fs::read_to_string(root.join("doc.md")).unwrap();
    let lines = source.split('\n').count();
    let bytes = source.len();

    assert_eq!(
        action_labels(&html),
        vec![
            "在文件中搜索",
            "复制全文",
            "下载",
            "源码",
            "导出图片",
            "导出 PDF",
            "导出 HTML",
        ]
    );
    // Actions are wired to their endpoints/behaviour hooks.
    assert!(html.contains("id=\"find-open\""), "{html}");
    assert!(html.contains("id=\"copy-file\""), "{html}");
    assert!(html.contains("data-charset=\"UTF-8\""), "{html}");
    assert!(html.contains("href=\"/doc.md?download=1\""), "{html}");
    assert!(
        html.contains("href=\"/doc.md?raw=1\" data-loading-scene=\"preview\""),
        "{html}"
    );
    assert!(html.contains("id=\"export-png\""), "{html}");
    assert!(html.contains("data-export-name=\"doc\""), "{html}");
    assert!(html.contains("id=\"export-pdf\""), "{html}");
    assert!(html.contains("id=\"export-html\""), "{html}");
    assert!(
        html.contains("data-export-max-bytes=\"52428800\""),
        "{html}"
    );
    assert!(html.contains("data-export-max-pages=\"200\""), "{html}");
    assert!(html.contains("data-export-max-depth=\"16\""), "{html}");
    assert!(html.contains("data-export-follow-links=\"1\""), "{html}");
    assert!(
        html.contains("data-export-offline-url=\"/doc.md?__mirador=offline\""),
        "{html}"
    );
    assert!(!html.contains("data-export-offline-disabled"), "{html}");

    let labels = meta_labels(&html);
    assert_eq!(labels[0], "Markdown");
    assert_eq!(labels[1], if bytes < 1024 { "&lt;1 KB" } else { "<1 KB" });
    assert_eq!(labels[2], "UTF-8");
    assert_eq!(labels[3], format!("{lines} 行"));
    assert!(labels.len() >= 5, "{labels:?}");
    assert!(
        html.contains("class=\"island-meta-item doc-kind meta-chip meta-chip--primary\""),
        "{html}"
    );
    assert!(
        html.contains("class=\"island-meta-item doc-encoding meta-chip\""),
        "{html}"
    );
    assert!(html.contains("title=\"检测编码：UTF-8\""), "{html}");
    // The find panel is server-rendered for the filetools island.
    assert!(html.contains("id=\"find-panel\""), "{html}");
    assert!(html.contains("id=\"find-input\""), "{html}");
    assert!(html.contains("id=\"find-count\""), "{html}");
}

#[tokio::test]
async fn doc_page_highlight_assets_only_when_body_has_pre() {
    let dir = doc_root();
    let app = app(state(dir.path(), 0));
    let (_, _, with_code) = get(&app, "/doc.md").await;
    assert!(with_code.contains("markdown.css"), "{with_code}");
    assert!(with_code.contains("app.css"), "{with_code}");
    assert!(with_code.contains("highlight.css"), "{with_code}");
    assert!(with_code.contains("highlight.js"), "{with_code}");
    assert!(with_code.contains("app.js"), "{with_code}");
    assert!(with_code.contains("nonce=\""), "{with_code}");

    let (_, _, plain) = get(&app, "/plain.md").await;
    assert!(plain.contains("markdown.css"), "{plain}");
    assert!(plain.contains("app.css"), "{plain}");
    assert!(plain.contains("app.js"), "{plain}");
    assert!(!plain.contains("highlight.css"), "{plain}");
    assert!(!plain.contains("highlight.js"), "{plain}");
    assert!(!plain.contains("<pre"), "{plain}");
}

#[tokio::test]
async fn doc_page_ships_only_server_markup_for_client_islands() {
    let dir = doc_root();
    let app = app(state(dir.path(), 0));
    let (_, _, html) = get(&app, "/doc.md").await;

    // The code bar/copy button are client-side only; the server emits plain
    // <pre><code> blocks that the code island wraps. The zoom anchor around
    // Markdown images is server-rendered; click interception is client-side.
    assert!(!html.contains("class=\"code-block\""), "{html}");
    assert!(!html.contains("class=\"code-bar\""), "{html}");
    assert!(!html.contains("copy-btn"), "{html}");
    assert!(html.contains("<pre data-sourcepos="), "{html}");
    assert!(
        html.contains(
            "<a class=\"zoom\" href=\"/pixel.svg\"><img src=\"/pixel.svg\" alt=\"像素\" /></a>"
        ),
        "{html}"
    );
    // A raw HTML image is neither wrapped nor rewritten by the renderer.
    assert!(
        html.contains("<img src=\"pixel.svg\" alt=\"裸像素\">"),
        "{html}"
    );
    assert!(
        !html.contains("class=\"zoom\" href=\"/pixel.svg\"><img src=\"/pixel.svg\" alt=\"裸像素\""),
        "{html}"
    );
    // Markdown tables get the scroll wrapper at render time; raw HTML tables
    // are wrapped by the shared table layout runtime on boot.
    assert!(
        html.contains("<div class=\"table-scroll\"><table>"),
        "{html}"
    );
    assert!(html.contains("<table id=\"raw-table\">"), "{html}");
    assert!(
        !html.contains("<div class=\"table-scroll\"><table id=\"raw-table\">"),
        "{html}"
    );
    // Existing raw heading ids pass through untouched.
    assert!(
        html.contains("<h2 id=\"custom-raw\">裸 HTML 已有 id 标题</h2>"),
        "{html}"
    );
    // TOC rail starts empty; the island fills it from rendered headings.
    assert!(
        html.contains("<aside class=\"toc-rail\" id=\"toc-rail\" aria-label=\"本页目录\"></aside>"),
        "{html}"
    );
    // Export buttons exist server-side and are hidden by CSS when JS is off.
    assert!(html.contains("id=\"export-png\""), "{html}");
    assert!(html.contains("id=\"export-pdf\""), "{html}");
    assert!(html.contains("id=\"export-html\""), "{html}");
    // No external resources are referenced from the document shell.
    assert!(
        !html.contains("http://") && !html.contains("https://"),
        "external resource in shell"
    );
}

#[tokio::test]
async fn doc_page_export_stem_and_extension_scope() {
    let dir = doc_root();
    let app = app(state(dir.path(), 0));
    let (_, _, md) = get(&app, "/doc.md").await;
    assert!(md.contains("data-export-name=\"doc\""), "{md}");
    let (_, _, markdown) = get(&app, "/doc.markdown").await;
    assert!(markdown.contains("data-export-name=\"doc\""), "{markdown}");
    assert!(
        markdown.contains("data-export-offline-url=\"/doc.markdown?__mirador=offline\""),
        "{markdown}"
    );
    assert!(
        markdown.contains("href=\"/doc.markdown?raw=1\""),
        "{markdown}"
    );

    // `.mdx` is not a doc page, so no export or document actions.
    write_text(dir.path(), "comp.mdx", "# MDX\n\n<Component />\n");
    let (_, _, mdx) = get(&app, "/comp.mdx").await;
    assert!(!mdx.contains("data-page=\"doc\""), "{mdx}");
    assert!(!mdx.contains("id=\"export-png\""), "{mdx}");
    assert!(!mdx.contains("id=\"toc-rail\""), "{mdx}");
}

#[tokio::test]
async fn missing_document_is_a_not_found_page() {
    let dir = doc_root();
    let app = app(state(dir.path(), 0));
    let (status, _, html) = get(&app, "/missing.md").await;
    assert_eq!(status, 404);
    assert!(!html.contains("class=\"markdown-body\""), "{html}");
    assert!(html.contains("这个文件不存在，或已被移动"), "{html}");
}

#[test]
fn table_width_rules_and_runtime_are_shared_in_one_place() {
    let css = mirador::assets::app_css();
    for needle in [
        ".markdown-body .table-scroll{display:block;width:100%;max-width:100%;margin:12px 0 18px;overflow-x:auto;",
        ".markdown-body table[data-table-layout]{table-layout:fixed!important;min-width:0!important;max-width:none!important;overflow:visible!important}",
        ".markdown-body table[data-table-layout] th[data-table-nowrap],.markdown-body table[data-table-layout] td[data-table-nowrap]{white-space:nowrap;overflow-wrap:normal;word-break:normal}",
        ".markdown-body .table-scroll{overflow:visible!important;background:transparent!important}",
        ".markdown-body col{width:auto!important}",
        ".markdown-body th,.markdown-body td{width:auto!important;min-width:0!important;",
    ] {
        assert!(css.contains(needle), "missing shared table CSS: {needle}");
    }
    let runtime = include_str!("../../../../web/src/table-layout.ts");
    for needle in [
        "export const TABLE_MIN_COL_PX = 96;",
        "export const TABLE_WRAP_LIMIT_PX = 320;",
        "export function installTableLayout(): void",
        "export function layoutMarkdownTables(root: ParentNode = document): void",
        "export function expandTablesForImage(root: HTMLElement, baseWidth: number): number",
        "parent.classList.contains('table-scroll')",
    ] {
        assert!(
            runtime.contains(needle),
            "missing table runtime contract: {needle}"
        );
    }
    let build = include_str!("../../../../web/build.mjs");
    assert!(build.contains("entryPoints: ['src/table-layout-entry.ts']"));
    assert!(build.contains("entryNames: 'tablelayout'"));
}
