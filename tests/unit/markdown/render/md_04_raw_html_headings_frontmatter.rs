//! MD-04: raw HTML passthrough under CSP, heading ids/anchors, front matter
//! and the markdown extension routing contract.

use super::common::*;
use axum::http::Method;
use mirador::render::{render_markdown, render_markdown_with_sourcepos};
use mirador::server::app;

fn r(src: &str) -> String {
    render_markdown(src, "docs/a.md")
}

fn anchor_for(id: &str, text: &str) -> String {
    format!(
        "<a href=\"#{id}\" aria-label=\"Link to heading '{text}'\" data-heading-content=\"{text}\" class=\"anchor\"></a>"
    )
}

#[test]
fn raw_html_passes_through_outside_code() {
    for src in [
        "<script>alert(1)</script>",
        "<div class=x>raw</div>",
        "<iframe src=\"https://e.com\"></iframe>",
        "<table><tr><td>raw</td></tr></table>",
        "<img src=\"p.png\" onerror=\"x\">",
        "<a href=\"javascript:alert(1)\">raw</a>",
        "a <b>c</b> d",
    ] {
        assert!(r(src).contains(src), "raw HTML rewritten: {src}");
    }
    // Raw content is not given sourcepos or rewritten URLs.
    let out = r("<a href=\"sub/b.md\">raw rel</a>\n");
    assert!(out.contains("href=\"sub/b.md\""), "{out}");
    assert!(!out.contains("/docs/sub/b.md"), "{out}");
    let located = render_markdown_with_sourcepos("<div>raw</div>\n", "docs/a.md");
    assert!(!located.contains("data-sourcepos"), "{located}");
    assert_eq!(located, "<div>raw</div>\n");

    // Raw HTML inside a link label is passed through too (the page CSP is the boundary).
    assert!(r("[a<b>c](u.md)").contains("<a href=\"/docs/u.md\">a<b>c</a>"));
    assert!(r("[<script>alert(1)</script>](u.md)").contains("<script>alert(1)</script>"));
    assert!(
        r("[**粗**<script>x</script>](u.md)").contains("<strong>粗</strong><script>x</script>")
    );
}

#[test]
fn code_spans_and_fences_escape_raw_html() {
    assert!(r("`<script>`").contains("<code>&lt;script&gt;</code>"));
    let fenced = r("```html\n<script>alert(1)</script>\n```\n");
    assert!(!fenced.contains("<script"), "{fenced}");
    assert!(
        fenced.contains("&lt;script&gt;alert(1)&lt;/script&gt;"),
        "{fenced}"
    );
    let indented = r("    <img src=x>\n");
    assert!(!indented.contains("<img"), "{indented}");
    assert!(indented.contains("&lt;img src=x&gt;"), "{indented}");
    let inline = r("`<img src=x onerror=1>`\n");
    assert!(
        inline.contains("<code>&lt;img src=x onerror=1&gt;</code>"),
        "{inline}"
    );
}

#[test]
fn headings_have_ids_and_anchor_links_for_h1_h6() {
    for level in 1..=6u8 {
        let hashes = "#".repeat(level as usize);
        let out = r(&format!("{hashes} 标题{level}\n"));
        let id = format!("标题{level}");
        assert!(
            out.starts_with(&format!("<h{level} id=\"{id}\">")),
            "level {level}: {out}"
        );
        assert!(
            out.contains(&anchor_for(&id, &format!("标题{level}"))),
            "level {level}: {out}"
        );
        assert!(
            out.contains(&format!("</h{level}>\n")),
            "level {level}: {out}"
        );
    }
    // ATX closing hashes are not part of the heading text/id.
    let out = r("# a #\n");
    assert!(out.contains("<h1 id=\"a\">a"), "{out}");
    assert!(!out.contains("a #"), "{out}");
    // Setext headings get the same ids/anchors.
    let out = r("文字\n===\n");
    assert!(out.contains("<h1 id=\"文字\">文字"), "{out}");
    assert!(out.contains(&anchor_for("文字", "文字")), "{out}");
}

#[test]
fn heading_ids_stay_unique_and_follow_comrak_rules() {
    // Duplicate ids get `-1`, `-2`; an explicit `a-1` heading reserves that id.
    let out = r("## a\n## a-1\n## a\n");
    assert!(out.contains("id=\"a\""), "{out}");
    assert!(out.contains("id=\"a-1\""), "{out}");
    assert!(out.contains("id=\"a-2\""), "{out}");
    let mut ids: Vec<&str> = out
        .split(" id=\"")
        .skip(1)
        .map(|rest| rest.split('"').next().unwrap())
        .collect();
    let count = ids.len();
    ids.sort_unstable();
    ids.dedup();
    assert_eq!(ids.len(), count, "duplicate heading ids: {out}");

    // Empty headings still get unique ids (`-1`, `-2`, ...).
    let out = r("#\n\n# \n");
    assert!(out.contains("<h1 id=\"-1\">"), "{out}");
    assert!(out.contains("<h1 id=\"-2\">"), "{out}");
    assert!(out.contains("aria-label=\"Link to heading ''\""), "{out}");

    // CJK, emoji and punctuation follow comrak's GitHub-style slug.
    assert!(r("# 中文标题\n").contains("<h1 id=\"中文标题\">"));
    assert!(r("# 🚀 Hello! World?\n").contains("<h1 id=\"-hello-world\">"));
    assert!(r("# a_b.c/d e f\n").contains("<h1 id=\"a_bcd-e-f\">"));
    let out = r("## 见 https://e.com/a\n");
    assert!(out.contains("id=\"见-httpsecoma\""), "{out}");
}

#[test]
fn heading_inline_content_ids_and_existing_ids() {
    let out = r("# **粗** `code` [链接](u.md)\n");
    assert!(out.contains("id=\"粗-code-链接\""), "{out}");
    assert!(out.contains("<strong>粗</strong>"), "{out}");
    assert!(out.contains("<code>code</code>"), "{out}");
    assert!(out.contains("<a href=\"/docs/u.md\">链接</a>"), "{out}");
    // The anchor's content is derived from the rendered text, not raw Markdown.
    assert!(
        out.contains(&anchor_for("粗-code-链接", "粗 code 链接")),
        "{out}"
    );

    // Explicit `{#custom}` ids are not supported: the text stays and comrak slugs it.
    let out = r("# x {#custom}\n");
    assert!(out.contains("id=\"x-custom\""), "{out}");
    assert!(out.contains("x {#custom}"), "{out}");
    // A raw HTML heading keeps its own id and gets no renderer anchor.
    let out = r("# Md\n\n<h2 id=\"raw-id\">Raw H2</h2>\n");
    assert!(out.contains("<h2 id=\"raw-id\">Raw H2</h2>"), "{out}");
    assert!(out.contains("id=\"md\""), "{out}");

    // A heading whose text is `L1` slugs to lowercase `l1`, so it cannot collide
    // with the uppercase `#L1` line-target hash.
    let out = r("# L1\n");
    assert!(out.contains("<h1 id=\"l1\">"), "{out}");
    assert!(!out.contains("id=\"L1\""), "{out}");
}

#[test]
fn front_matter_is_consumed_without_breaking_source_lines() {
    let located = render_markdown_with_sourcepos(
        "---\ntitle: FM\n---\n\n# FM Heading\n\nbody\n",
        "docs/a.md",
    );
    assert!(!located.contains("title: FM"), "{located}");
    assert!(
        located.contains("<h1 id=\"fm-heading\" data-sourcepos=\"5:1-5:12\">"),
        "{located}"
    );
    assert!(
        located.contains("<span class=\"src-line\" id=\"L5\"></span>FM Heading"),
        "{located}"
    );
    assert!(
        located.contains(
            "<p data-sourcepos=\"7:1-7:4\"><span class=\"src-line\" id=\"L7\"></span>body</p>"
        ),
        "{located}"
    );

    for src in [
        "---\n---\n\n# Hi\n",
        "---\r\ntitle: x\r\n---\r\n\r\n# Hi\r\n",
        "\u{feff}---\ntitle: x\n---\n\n# Hi\n",
    ] {
        let out = r(src);
        assert!(!out.contains("title:"), "{src:?}: {out}");
        assert!(out.contains("<h1 id=\"hi\">"), "{src:?}: {out}");
    }
    // Unclosed front matter and misplaced delimiters fall back to ordinary Markdown.
    let unclosed = r("---\ntitle: Unclosed\n# Heading\n");
    assert!(unclosed.contains("<hr />"), "{unclosed}");
    assert!(unclosed.contains("<p>title: Unclosed</p>"), "{unclosed}");
    let boundary = r("文字\n---\n\n---\n\nintro\n\n---\ntitle: not-front-matter\n---\n");
    assert!(boundary.contains("<h2 id=\"文字\">"), "{boundary}");
    assert!(boundary.contains("title: not-front-matter"), "{boundary}");
}

#[test]
fn raw_html_document_but_markdown_script_expectations() {
    // Renderer output keeps raw script/iframe markup; the document page CSP is
    // what prevents execution (asserted in integration MD-04 and below).
    let out = r("<script>window.__raw=1</script>\n\n<iframe src=\"x\"></iframe>\n");
    assert!(out.contains("<script>window.__raw=1</script>"), "{out}");
    assert!(out.contains("<iframe src=\"x\"></iframe>"), "{out}");
    assert!(!out.contains("&lt;script"), "{out}");
}

fn markdown_fixture_root() -> tempfile::TempDir {
    let dir = temp_root();
    let root = dir.path();
    write_text(
        root,
        "doc.md",
        "# Doc MD\n\nmarkdown body for extension scope\n\n```python\nprint(\"md\")\n```\n",
    );
    write_text(
        root,
        "doc.markdown",
        "# Doc MD\n\nmarkdown body for extension scope\n",
    );
    write_text(root, "UPPER.MD", "# Upper MD\n\nuppercase extension body\n");
    write_text(
        root,
        "UPPER.MARKDOWN",
        "# Upper Markdown\n\nuppercase ext body\n",
    );
    write_text(
        root,
        "comp.mdx",
        "# MDX\n\n<Component />\n\nmdx body marker\n",
    );
    write_text(
        root,
        "manifest.mf",
        "Manifest-Version: 1.0\nMain-Class: example.Main\n",
    );
    write_text(
        root,
        "page.html",
        "<!doctype html>\n<html><body><h1>HTML Top</h1><p>html top marker</p></body></html>\n",
    );
    write_text(
        root,
        "page.xhtml",
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<html xmlns=\"http://www.w3.org/1999/xhtml\"><body><p>xhtml top marker</p></body></html>\n",
    );
    write_text(root, "search.md", "# Search Doc\n\nfirst needle line\n");
    dir
}

#[tokio::test]
async fn extension_scope_routes_only_md_and_markdown_to_the_renderer() {
    let dir = markdown_fixture_root();
    let app = app(state(dir.path(), 0));

    for (path, title) in [
        ("/doc.md", "doc.md · mirador"),
        ("/doc.markdown", "doc.markdown · mirador"),
        ("/UPPER.MD", "UPPER.MD · mirador"),
        ("/UPPER.MARKDOWN", "UPPER.MARKDOWN · mirador"),
    ] {
        let (status, _, html) = get(&app, path).await;
        assert_eq!(status, 200, "{path}");
        assert!(html.contains("data-page=\"doc\""), "{path}: {html}");
        assert!(html.contains("class=\"markdown-body\""), "{path}: {html}");
        assert!(
            html.contains(&format!("<title>{title}</title>")),
            "{path}: {html}"
        );
        assert!(!html.contains("class=\"source-wrap\""), "{path}: {html}");
    }
    let (_, _, upper) = get(&app, "/UPPER.MD").await;
    assert!(upper.contains("class=\"markdown-body\""), "{upper}");
    assert!(
        upper.contains("<h1 id=\"upper-md\" data-sourcepos=\"1:1-1:10\">"),
        "{upper}"
    );

    // `.mdx` and `.mf` are plain source pages, never rendered Markdown.
    for (path, label, marker) in [
        ("/comp.mdx", "MDX", "mdx body marker"),
        ("/manifest.mf", "Manifest", "Manifest-Version: 1.0"),
    ] {
        let (status, _, html) = get(&app, path).await;
        assert_eq!(status, 200, "{path}");
        assert!(html.contains("data-page=\"source\""), "{path}: {html}");
        assert!(html.contains("class=\"source-wrap\""), "{path}: {html}");
        assert!(!html.contains("class=\"markdown-body\""), "{path}: {html}");
        assert!(html.contains(marker), "{path}: {html}");
        assert!(html.contains(&format!(">{label}<")), "{path}: {html}");
        assert!(!html.contains("aria-label=\"预览\""), "{path}: {html}");
    }
    let (_, _, mdx) = get(&app, "/comp.mdx").await;
    assert!(mdx.contains("class=\"language-markdown\""), "{mdx}");
    let (_, _, manifest) = get(&app, "/manifest.mf").await;
    assert!(!manifest.contains("<code class=\"language-"), "{manifest}");

    // Source page for `.md` has a preview action; `.mdx`/`.mf` do not.
    let (_, _, raw_md) = get(&app, "/doc.md?raw=1").await;
    assert!(raw_md.contains("class=\"source-wrap\""), "{raw_md}");
    assert!(raw_md.contains("aria-label=\"预览\""), "{raw_md}");
    assert!(raw_md.contains("href=\"/doc.md\""), "{raw_md}");
    assert!(raw_md.contains("class=\"language-markdown\""), "{raw_md}");
    let (_, _, raw_mdx) = get(&app, "/comp.mdx?raw=1").await;
    assert!(!raw_mdx.contains("aria-label=\"预览\""), "{raw_mdx}");

    // HTML/XHTML are raw top-level documents, not markdown shells.
    let (status, headers, html) = get(&app, "/page.html").await;
    assert_eq!(status, 200);
    assert_eq!(header(&headers, "content-type"), "text/html");
    assert_eq!(header(&headers, "content-security-policy"), "");
    assert!(html.starts_with("<!doctype html>"), "{html}");
    assert!(html.contains("<h1>HTML Top</h1>"), "{html}");
    assert!(!html.contains("data-page="), "{html}");
    assert!(!html.contains("markdown-body"), "{html}");
    let (status, headers, html) = get(&app, "/page.xhtml").await;
    assert_eq!(status, 200);
    assert_eq!(header(&headers, "content-type"), "application/xhtml+xml");
    assert!(html.contains("xhtml top marker"), "{html}");
    assert!(!html.contains("markdown-body"), "{html}");
}

#[tokio::test]
async fn export_route_source_pages_and_html_raw_documents() {
    let dir = markdown_fixture_root();
    let app = app(state(dir.path(), 0));

    // Export is available for Markdown; non-Markdown files are not found.
    let (status, _, html) = get(&app, "/doc.md?__mirador=export").await;
    assert_eq!(status, 200);
    assert!(html.contains("class=\"markdown-body\""), "{html}");
    for path in ["/comp.mdx?__mirador=export", "/page.html?__mirador=export"] {
        let (status, _, body) = get(&app, path).await;
        assert_eq!(status, 404, "{path}");
        assert!(!body.contains("class=\"markdown-body\""), "{path}: {body}");
    }

    // Markdown pages keep link-following export enabled and never disable it.
    let (status, _, doc) = get(&app, "/doc.md").await;
    assert_eq!(status, 200);
    assert!(doc.contains("class=\"markdown-body\""), "{doc}");
    assert!(doc.contains("data-export-follow-links=\"1\""), "{doc}");
    assert!(!doc.contains("data-export-offline-disabled"), "{doc}");

    // `?raw=1` is the source page for Markdown; `?download=1` keeps raw bytes.
    let (status, _, raw) = get(&app, "/doc.md?raw=1").await;
    assert_eq!(status, 200);
    assert!(raw.contains("class=\"source-wrap\""), "{raw}");
    assert!(!raw.contains("class=\"markdown-body\""), "{raw}");
    let (status, headers, body) = call(&app, Method::GET, "/doc.md?download=1").await;
    assert_eq!(status, 200);
    assert!(
        header(&headers, "content-disposition").contains("attachment"),
        "{headers:?}"
    );
    assert_eq!(body, std::fs::read(dir.path().join("doc.md")).unwrap());

    // HTML stays the raw main-origin document; only `?raw=1` shows its source.
    let (status, headers, page) = get(&app, "/page.html").await;
    assert_eq!(status, 200);
    assert_eq!(header(&headers, "content-type"), "text/html");
    assert_eq!(header(&headers, "content-security-policy"), "");
    assert!(page.starts_with("<!doctype html>"), "{page}");
    assert!(!page.contains("data-page="), "{page}");
    let (status, _, page_raw) = get(&app, "/page.html?raw=1").await;
    assert_eq!(status, 200);
    assert!(page_raw.contains("class=\"source-wrap\""), "{page_raw}");
    assert!(!page_raw.contains("<h1>HTML Top</h1>"), "{page_raw}");
}

#[tokio::test]
async fn document_page_carries_csp_while_raw_html_does_not() {
    let dir = markdown_fixture_root();
    let app = app(state(dir.path(), 0));
    let (_, headers, html) = get(&app, "/doc.md").await;
    let csp = header(&headers, "content-security-policy").to_string();
    assert!(csp.contains("default-src 'none'"), "{csp}");
    assert!(csp.contains("script-src 'nonce-"), "{csp}");
    assert!(!csp.contains("script-src 'self'"), "{csp}");
    assert!(csp.contains("frame-src 'none'"), "{csp}");
    assert!(csp.contains("object-src 'none'"), "{csp}");
    let script_src = csp
        .split(';')
        .map(str::trim)
        .find(|part| part.starts_with("script-src"))
        .unwrap_or("");
    assert!(
        !script_src.contains("'unsafe-inline'"),
        "script-src allows inline: {csp}"
    );
    assert!(
        !script_src.contains("'self'"),
        "script-src allows self: {csp}"
    );
    assert!(html.contains("class=\"no-js\""), "{html}");
}
