//! MD-06: server-side source positions, code-line anchors and search result
//! links that land on rendered Markdown lines.

use super::common::*;
use mirador::render::{render_markdown, render_markdown_with_sourcepos};
use mirador::server::app;

const RICH: &str = "\
# H1

para one
line two

- item a
- item b
  - nested

> quote
> second

| a | b |
|---|---|
| 1 | 2 |

```rust
fn a() {}
fn b() {}
```

    indented

---

term
: def

- [x] task

[^1]: note

ref[^1]

<div>raw</div>

## H2
";

#[test]
fn sourcepos_blocks_and_line_anchors() {
    let html = render_markdown_with_sourcepos(RICH, "docs/a.md");

    // Headings and paragraphs carry block ranges; each text line starts with
    // an L<n> anchor span.
    assert!(
        html.contains(
            "<h1 id=\"h1\" data-sourcepos=\"1:1-1:4\"><span class=\"src-line\" id=\"L1\"></span>H1"
        ),
        "{html}"
    );
    assert!(
        html.contains("<p data-sourcepos=\"3:1-4:8\"><span class=\"src-line\" id=\"L3\"></span>para one\n<span class=\"src-line\" id=\"L4\"></span>line two</p>"),
        "{html}"
    );

    // Lists, list items and nested lists all expose source ranges.
    assert!(html.contains("<ul data-sourcepos=\"6:1-8:10\">"), "{html}");
    assert!(
        html.contains(
            "<li data-sourcepos=\"6:1-6:8\"><span class=\"src-line\" id=\"L6\"></span>item a</li>"
        ),
        "{html}"
    );
    assert!(html.contains("<li data-sourcepos=\"7:1-8:10\">"), "{html}");
    assert!(html.contains("<ul data-sourcepos=\"8:3-8:10\">"), "{html}");
    assert!(
        html.contains(
            "<li data-sourcepos=\"8:3-8:10\"><span class=\"src-line\" id=\"L8\"></span>nested</li>"
        ),
        "{html}"
    );

    // Blockquotes and their inner paragraphs both carry ranges; the smaller
    // span wins in the browser.
    assert!(
        html.contains("<blockquote data-sourcepos=\"10:1-11:8\">"),
        "{html}"
    );
    assert!(
        html.contains("<p data-sourcepos=\"10:3-11:8\"><span class=\"src-line\" id=\"L10\"></span>quote\n<span class=\"src-line\" id=\"L11\"></span>second</p>"),
        "{html}"
    );

    // Table rows (not cells) carry ranges; the first cell text gets the line anchor.
    assert!(html.contains("<tr data-sourcepos=\"13:1-13:9\">"), "{html}");
    assert!(
        html.contains("<th><span class=\"src-line\" id=\"L13\"></span>a</th>"),
        "{html}"
    );
    assert!(html.contains("<tr data-sourcepos=\"15:1-15:9\">"), "{html}");
    assert!(
        html.contains("<td><span class=\"src-line\" id=\"L15\"></span>1</td>"),
        "{html}"
    );

    // Fenced code: the pre range covers the fences; anchors are only on code
    // lines, starting after the opening fence.
    assert!(
        html.contains("<pre data-sourcepos=\"17:1-20:3\"><code class=\"language-rust\">"),
        "{html}"
    );
    assert!(
        html.contains("<span class=\"src-line\" id=\"L18\"></span>fn a() {}"),
        "{html}"
    );
    assert!(
        html.contains("<span class=\"src-line\" id=\"L19\"></span>fn b() {}"),
        "{html}"
    );
    assert!(!html.contains("id=\"L17\""), "{html}");
    assert!(!html.contains("id=\"L20\""), "{html}");

    // Indented code starts at column 5, so its first anchor is the start line.
    assert!(html.contains("<pre data-sourcepos=\"22:5-22:12\"><code><span class=\"src-line\" id=\"L22\"></span>indented"), "{html}");
    assert!(
        html.contains("<hr data-sourcepos=\"24:1-24:3\" />"),
        "{html}"
    );

    // Description lists and footnotes expose block ranges too.
    assert!(html.contains("<dl data-sourcepos=\"26:1-27:5\">"), "{html}");
    assert!(
        html.contains(
            "<dt data-sourcepos=\"26:1-26:4\"><span class=\"src-line\" id=\"L26\"></span>term</dt>"
        ),
        "{html}"
    );
    assert!(
        html.contains(
            "<dd data-sourcepos=\"27:1-27:5\"><span class=\"src-line\" id=\"L27\"></span>def</dd>"
        ),
        "{html}"
    );
    assert!(
        html.contains("<section data-sourcepos=\"31:1-31:10\" class=\"footnotes\" data-footnotes>"),
        "{html}"
    );
    assert!(html.contains("<a href=\"#fnref-1\" class=\"footnote-backref\" data-footnote-backref data-footnote-backref-idx=\"1\" aria-label=\"Back to reference 1\">↩</a>"), "{html}");

    // Task list items keep their source range; raw HTML has none.
    assert!(
        html.contains("<ul class=\"contains-task-list\" data-sourcepos=\"29:1-29:10\">"),
        "{html}"
    );
    assert!(
        html.contains("<li class=\"task-list-item\" data-sourcepos=\"29:1-29:10\">"),
        "{html}"
    );
    assert!(html.contains("<div>raw</div>"), "{html}");
    assert!(!html.contains("<div data-sourcepos"), "{html}");

    // Inline nodes also receive ranges (used by the smallest-span heuristic).
    let inline = render_markdown_with_sourcepos("para **bold**\n", "docs/a.md");
    assert!(
        inline.contains("<p data-sourcepos=\"1:1-1:13\"><span class=\"src-line\" id=\"L1\"></span>para <strong data-sourcepos=\"1:6-1:13\">bold</strong></p>"),
        "{inline}"
    );
}

#[test]
fn code_line_anchor_numbering_follows_fence_column() {
    let fenced = render_markdown_with_sourcepos("```rust\nfn a() {}\n```\n", "docs/a.md");
    assert!(
        fenced.contains("<pre data-sourcepos=\"1:1-3:3\">"),
        "{fenced}"
    );
    assert!(
        fenced.contains("<code class=\"language-rust\"><span class=\"src-line\" id=\"L2\"></span>fn a() {}\n</code></pre>"),
        "{fenced}"
    );
    assert!(
        !fenced.contains("id=\"L1\"") && !fenced.contains("id=\"L3\""),
        "{fenced}"
    );

    let indented = render_markdown_with_sourcepos("    indented\n", "docs/a.md");
    assert!(
        indented.contains("<pre data-sourcepos=\"1:5-1:12\"><code><span class=\"src-line\" id=\"L1\"></span>indented"),
        "{indented}"
    );

    // Multiple fences in one document are all decorated.
    let two = render_markdown_with_sourcepos("```\na\n```\n\n```\nb\n```\n", "docs/a.md");
    assert!(
        two.contains("<span class=\"src-line\" id=\"L2\"></span>a"),
        "{two}"
    );
    assert!(
        two.contains("<span class=\"src-line\" id=\"L6\"></span>b"),
        "{two}"
    );
}

#[test]
fn plain_render_has_no_sourcepos_or_anchors() {
    let plain = render_markdown(RICH, "docs/a.md");
    assert!(!plain.contains("data-sourcepos"), "{plain}");
    assert!(!plain.contains("src-line"), "{plain}");
    assert!(!plain.contains("id=\"L1\""), "{plain}");
}

#[test]
fn front_matter_keeps_raw_line_numbers_for_targets() {
    let html = render_markdown_with_sourcepos("---\ntitle: x\n---\n\n# H\n\nbody\n", "docs/a.md");
    assert!(!html.contains("title: x"), "{html}");
    assert!(
        html.contains("<h1 id=\"h\" data-sourcepos=\"5:1-5:3\">"),
        "{html}"
    );
    assert!(
        html.contains("<span class=\"src-line\" id=\"L5\"></span>H"),
        "{html}"
    );
    assert!(
        html.contains(
            "<p data-sourcepos=\"7:1-7:4\"><span class=\"src-line\" id=\"L7\"></span>body</p>"
        ),
        "{html}"
    );
}

#[test]
fn heading_l1_slug_and_line_anchor_coexist_without_duplicate_ids() {
    let html = render_markdown_with_sourcepos("# L1\n\npara\n", "docs/a.md");
    // Heading slug is lowercase `l1`; the raw line anchor is uppercase `L1`.
    assert!(
        html.contains("<h1 id=\"l1\" data-sourcepos=\"1:1-1:4\">"),
        "{html}"
    );
    assert!(
        html.contains("<a href=\"#l1\" aria-label=\"Link to heading 'L1'\""),
        "{html}"
    );
    assert!(
        html.contains("<span class=\"src-line\" id=\"L1\"></span>L1"),
        "{html}"
    );
    assert_eq!(html.matches("id=\"L1\"").count(), 1, "{html}");
    assert_eq!(html.matches("id=\"l1\"").count(), 1, "{html}");
    // The `#L1` line target exists exactly for the text line; the heading id is
    // separate and case-sensitive.
    assert!(!html.contains("<h1 id=\"L1\""), "{html}");
}

#[tokio::test]
async fn search_links_markdown_to_rendered_lines_and_text_to_source_lines() {
    let dir = temp_root();
    let root = dir.path();
    write_text(root, "doc.md", "# Search Doc\n\nfirst needle line\n");
    write_text(
        root,
        "doc.markdown",
        "# Search MD\n\nneedle markdown line\n",
    );
    write_text(
        root,
        "comp.mdx",
        "# MDX\n\n<Component />\n\nneedle mdx line\n",
    );
    write_text(
        root,
        "manifest.mf",
        "Manifest-Version: 1.0\nMain-Class: needle-class\n",
    );
    write_text(
        root,
        "page.html",
        "<!doctype html><p>needle html line</p>\n",
    );
    write_text(root, "notes.txt", "needle text line\n");
    let app = app(state(root, 0));

    let (status, _, html) = get(&app, "/search?__mirador=search&q=needle").await;
    assert_eq!(status, 200);

    // Markdown content hits land on the rendered document (`#L<n>`).
    assert!(html.contains("href=\"/doc.md#L3\""), "{html}");
    assert!(html.contains("href=\"/doc.markdown#L3\""), "{html}");
    assert!(html.contains("data-kind=\"doc\""), "{html}");
    // Text hits land on the source page. `.mdx`/`.mf` open their source page
    // directly; HTML hits add `?raw=1` to open the decoded source page.
    assert!(html.contains("href=\"/comp.mdx#L5\""), "{html}");
    assert!(html.contains("href=\"/manifest.mf#L2\""), "{html}");
    assert!(html.contains("href=\"/notes.txt#L1\""), "{html}");
    assert!(html.contains("href=\"/page.html?raw=1#L1\""), "{html}");
    // Only the Markdown documents use the rendered-document kind.
    assert_eq!(html.matches("data-kind=\"doc\"").count(), 2, "{html}");

    // The rendered page for the search target contains the matching line's
    // sourcepos block and anchor span.
    let (_, _, doc) = get(&app, "/doc.md").await;
    assert!(
        doc.contains("<p data-sourcepos=\"3:1-3:17\"><span class=\"src-line\" id=\"L3\"></span>first needle line</p>"),
        "{doc}"
    );
    // The `.mdx` source page has a gutter anchor for line 5 and no markdown shell.
    let (_, _, mdx) = get(&app, "/comp.mdx#L5").await;
    assert!(mdx.contains("id=\"L5\""), "{mdx}");
    assert!(mdx.contains("class=\"source-wrap\""), "{mdx}");
    assert!(!mdx.contains("class=\"markdown-body\""), "{mdx}");
}

#[tokio::test]
async fn rendered_lines_inside_lists_tables_and_quotes_have_targetable_ranges() {
    let dir = temp_root();
    let root = dir.path();
    write_text(root, "line.md", RICH);
    let app = app(state(root, 0));
    let (_, _, html) = get(&app, "/line.md").await;
    // The document page uses the same sourcepos renderer.
    assert!(html.contains("<li data-sourcepos=\"6:1-6:8\">"), "{html}");
    assert!(html.contains("<tr data-sourcepos=\"13:1-13:9\">"), "{html}");
    assert!(
        html.contains("<blockquote data-sourcepos=\"10:1-11:8\">"),
        "{html}"
    );
    assert!(
        html.contains("<pre data-sourcepos=\"17:1-20:3\">"),
        "{html}"
    );
    assert!(
        html.contains("<span class=\"src-line\" id=\"L18\"></span>fn a() {}"),
        "{html}"
    );
}
