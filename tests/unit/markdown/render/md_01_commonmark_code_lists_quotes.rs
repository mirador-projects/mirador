//! MD-01: CommonMark core semantics, code/lists/quotes, front matter and the
//! render-cache contract.

use std::time::Duration;

use super::common::*;
use mirador::test_support::render::{render_markdown, render_markdown_with_sourcepos};
use mirador::test_support::server::app;

fn r(src: &str) -> String {
    render_markdown(src, "docs/a.md")
}

fn r_at(src: &str, rel: &str) -> String {
    render_markdown(src, rel)
}

#[test]
fn emphasis_nesting_and_adjacent_delimiters() {
    assert_eq!(r("**粗**\n"), "<p><strong>粗</strong></p>\n");
    assert_eq!(r("*斜*\n"), "<p><em>斜</em></p>\n");
    assert_eq!(r("***双***\n"), "<p><em><strong>双</strong></em></p>\n");
    assert_eq!(r("___粗斜___\n"), "<p><em><strong>粗斜</strong></em></p>\n");
    assert_eq!(r("~~删除~~\n"), "<p><s>删除</s></p>\n");
    assert!(!r("~~删除~~\n").contains("<del>"));

    // CommonMark's delimiter runs: adjacent runs merge; unmatched runs stay text.
    assert!(r("**a****b**").contains("<strong>a****b</strong>"));
    assert!(r("**a*").contains("*<em>a</em>"));
    assert!(
        r("见 **粗体 **内** 粗体** 结束")
            .contains("<strong>粗体 <strong>内</strong> 粗体</strong>")
    );
    assert!(r("*斜体*。").contains("<em>斜体</em>。"));
}

#[test]
fn underscore_rules_and_cjk_intraword() {
    // Underscores do not emphasise inside a word, including CJK neighbours.
    assert_eq!(r("a__b__c\n"), "<p>a__b__c</p>\n");
    assert_eq!(r("中文__粗__中文\n"), "<p>中文__粗__中文</p>\n");
    assert_eq!(
        r("__粗__ 与 _斜_ 并存\n"),
        "<p><strong>粗</strong> 与 <em>斜</em> 并存</p>\n"
    );
    // Asterisks follow CommonMark intraword pairing.
    assert_eq!(r("中文*强调*中文\n"), "<p>中文<em>强调</em>中文</p>\n");
    assert_eq!(r("2*3*4\n"), "<p>2<em>3</em>4</p>\n");
    assert_eq!(r("中*插*文\n"), "<p>中<em>插</em>文</p>\n");
    assert_eq!(r("a*b 和 2*3*4\n"), "<p>a<em>b 和 2</em>3*4</p>\n");
}

#[test]
fn escapes_code_spans_and_entities() {
    assert_eq!(r(r"\*不是斜体\*").trim_end(), "<p>*不是斜体*</p>");
    let escaped_code = r(r"\`不是代码\`");
    assert!(!escaped_code.contains("<code>"));
    assert!(escaped_code.contains("不是代码"));

    // Code spans win over every other inline rule and keep backslashes.
    assert_eq!(r("`a**b**c`\n"), "<p><code>a**b**c</code></p>\n");
    assert_eq!(r("`a*b*c`\n"), "<p><code>a*b*c</code></p>\n");
    assert_eq!(r("`\\*x\\*`\n"), "<p><code>\\*x\\*</code></p>\n");
    assert_eq!(r("``双反引号``\n"), "<p><code>双反引号</code></p>\n");
    // No internal placeholder tokens may leak into the output.
    for src in [
        r"`\*转义\*`",
        r"\*裸转义\* 与 `代码`",
        r"`a` 和 \`b\` 和 `c`",
        r"`\>`",
        r"\>",
    ] {
        let out = r(src);
        for junk in ["MK0", "MK1", "\u{e000}", "\u{e010}", "\u{e013}"] {
            assert!(!out.contains(junk), "placeholder leak: {src:?} -> {out:?}");
        }
    }
    assert!(r("\\>\n").contains("&gt;"));

    assert_eq!(r("&copy; &amp; &#65;\n"), "<p>© &amp; A</p>\n");
    assert_eq!(r("a < b & c > d\n"), "<p>a &lt; b &amp; c &gt; d</p>\n");
}

#[test]
fn image_alt_is_plain_text() {
    let out = r("![**粗**](p.png)\n");
    assert!(
        out.contains("<img src=\"/docs/p.png\" alt=\"粗\" />"),
        "{out}"
    );
    assert!(!out.contains("<strong>"), "{out}");

    let out = r("![![i](i.png)](p.png)\n");
    assert!(out.contains("alt=\"i\""), "{out}");

    let out = r("![a<b>c](p.png)\n");
    assert!(out.contains("alt=\"a&lt;b&gt;c\""), "{out}");

    // Accepted deviation: comrak keeps the decoded ampersand in alt text.
    let out = r("![a&amp;b](p.png)\n");
    assert!(out.contains("alt=\"a&amp;b\""), "{out}");

    let out = r("![**粗**][r]\n\n[r]: p.png\n");
    assert!(out.contains("alt=\"粗\""), "{out}");
}

#[test]
fn code_fences_indented_and_language_classes() {
    let out = r("```python\ndef f(x):\n    return \"s\"\n```\n");
    assert_eq!(
        out,
        "<pre><code class=\"language-python\">def f(x):\n    return &quot;s&quot;\n</code></pre>\n"
    );
    // The server never highlights; highlight.js runs in the browser.
    assert!(!out.contains("<span"));

    let out = r("```\nx = 1\n```\n");
    assert_eq!(out, "<pre><code>x = 1\n</code></pre>\n");
    assert!(!out.contains("language-"));

    // Unknown language names are still emitted as language-* classes.
    assert!(r("```unknownlang\nx\n```\n").contains("class=\"language-unknownlang\""));
    assert!(r("~~~js\nx\n~~~\n").contains("class=\"language-js\""));
    assert_eq!(r("```\nfoo\n```\n"), "<pre><code>foo\n</code></pre>\n");
    assert_eq!(
        r("    indented code\n"),
        "<pre><code>indented code\n</code></pre>\n"
    );

    // Fence contents are literal text, never Markdown or live HTML.
    let out = r("```\n# 不是标题\n**不是粗体**\n```\n");
    assert!(!out.contains("<h1"));
    assert!(!out.contains("<strong>"));
    let out = r("```html\n<script>alert(1)</script>\n```\n");
    assert!(!out.contains("<script"));
    assert!(out.contains("&lt;script&gt;alert(1)&lt;/script&gt;"));
}

#[test]
fn tight_loose_lists_ordered_start_and_nested_lists() {
    let tight = r("- a\n- b\n");
    assert_eq!(tight, "<ul>\n<li>a</li>\n<li>b</li>\n</ul>\n");
    assert!(!tight.contains("<p>"));

    let loose = r("- a\n\n- b\n");
    assert_eq!(
        loose,
        "<ul>\n<li>\n<p>a</p>\n</li>\n<li>\n<p>b</p>\n</li>\n</ul>\n"
    );

    assert!(r("4. a\n5. b\n").starts_with("<ol start=\"4\">"));
    assert!(r("1. a\n2. b\n").starts_with("<ol>"));
    assert!(r_at("7. a\n", "docs/a.md").starts_with("<ol start=\"7\">"));

    let nested = r("- 外层\n  - 内层\n    1. 有序\n");
    assert_eq!(nested.matches("<ul>").count(), 2, "{nested}");
    assert!(nested.contains("<ol>"), "{nested}");
    assert!(nested.contains("内层"), "{nested}");
}

#[test]
fn task_lists_render_readonly_checkboxes() {
    let out = r("- [x] 完成\n- [ ] 待办\n");
    assert!(out.contains("<ul class=\"contains-task-list\">"), "{out}");
    assert_eq!(out.matches("class=\"task-list-item\"").count(), 2, "{out}");
    assert_eq!(out.matches("<input type=\"checkbox\"").count(), 2, "{out}");
    assert_eq!(out.matches("disabled=\"\"").count(), 2, "{out}");
    assert_eq!(out.matches("checked=\"\"").count(), 1, "{out}");
    assert_eq!(
        out,
        "<ul class=\"contains-task-list\">\n\
         <li class=\"task-list-item\"><input type=\"checkbox\" class=\"task-list-item-checkbox\" checked=\"\" disabled=\"\" /> 完成</li>\n\
         <li class=\"task-list-item\"><input type=\"checkbox\" class=\"task-list-item-checkbox\" disabled=\"\" /> 待办</li>\n\
         </ul>\n"
    );

    let nested = r("- [x] 外层\n  - [ ] 内层\n");
    assert_eq!(nested.matches("contains-task-list").count(), 2, "{nested}");
    assert!(nested.contains("checked=\"\""), "{nested}");
    assert!(r("1. [x] 有序\n").contains("<ol class=\"contains-task-list\">"));
}

#[test]
fn blockquotes_setext_headings_and_rules() {
    let nested = r("> 一层\n> > 二层\n");
    assert_eq!(nested.matches("<blockquote>").count(), 2, "{nested}");
    assert_eq!(r("> q\n"), "<blockquote>\n<p>q</p>\n</blockquote>\n");
    // The trailing list stays inside the blockquote; CSS removes its bottom margin.
    let out = r("> q\n>\n> - a\n> - b\n");
    assert!(out.contains("<blockquote>"), "{out}");
    assert!(out.contains("<ul>"), "{out}");
    assert!(out.trim_end().ends_with("</blockquote>"), "{out}");

    let setext = r("一级\n===\n\n二级\n---\n");
    assert!(setext.contains("<h1 id=\"一级\""), "{setext}");
    assert!(setext.contains("<h2 id=\"二级\""), "{setext}");
    // `文字 | 文字\n---` is a Setext heading, not a table.
    let pipe = r("文字 | 文字\n---\n");
    assert!(!pipe.contains("<table>"), "{pipe}");
    assert!(pipe.contains("<h2 id=\"文字--文字\""), "{pipe}");
    // A paragraph line followed by `---` is a heading; a later `---` is a rule.
    let boundary = r("文字\n---\n\n---\n");
    assert!(boundary.contains("<h2 id=\"文字\""), "{boundary}");
    assert!(boundary.contains("<hr />"), "{boundary}");

    for src in ["---\n", "***\n", "___\n"] {
        assert!(r(src).contains("<hr"), "{src}");
    }
    assert_eq!(
        r("para\n\n---\n\nnext\n"),
        "<p>para</p>\n<hr />\n<p>next</p>\n"
    );
}

#[test]
fn table_alignment_uses_text_align_style() {
    let out = r("| l | c | r | n |\n|:--|:-:|--:|---|\n| 1 | 2 | 3 | 4 |\n");
    assert!(
        out.contains("<th style=\"text-align:left\">l</th>"),
        "{out}"
    );
    assert!(
        out.contains("<th style=\"text-align:center\">c</th>"),
        "{out}"
    );
    assert!(
        out.contains("<th style=\"text-align:right\">r</th>"),
        "{out}"
    );
    assert!(out.contains("<th>n</th>"), "{out}");
    assert!(
        out.contains("<td style=\"text-align:left\">1</td>"),
        "{out}"
    );
    assert!(!out.contains("align=\""), "{out}");
    assert!(
        out.starts_with("<div class=\"table-scroll\"><table>\n"),
        "{out}"
    );
}

#[test]
fn front_matter_variants_and_boundaries() {
    // Normal, spaced and BOM-prefixed front matter blocks are consumed.
    for src in [
        "---\ntitle: x\n---\n\n# Hi\n",
        "---   \ntitle: x\n---   \n\n# Hi\n",
        "\u{feff}---\ntitle: x\n---\n\n# Hi\n",
        "---\r\ntitle: x\r\n---\r\n\r\n# Hi\r\n",
        "---\n---\n\n# Hi\n",
        "---\n---\n---\n",
        "---\ntitle: x\n---\n---\n",
    ] {
        let out = r(src);
        assert!(!out.contains("title: x"), "{src:?} -> {out}");
    }
    assert_eq!(r("---\n---\n"), "");
    assert_eq!(r("--- \n---\t\n"), "");
    assert_eq!(r("---\n---\n---\n"), "<hr />\n");
    assert_eq!(
        r("---\n---\n\n# Hi\n"),
        "<h1 id=\"hi\">Hi<a href=\"#hi\" aria-label=\"Link to heading 'Hi'\" data-heading-content=\"Hi\" class=\"anchor\"></a></h1>\n"
    );

    // Unclosed or misplaced delimiters are ordinary Markdown.
    let unclosed = r("---\ntitle: x\n# Hi\n");
    assert!(
        unclosed.starts_with("<hr />\n<p>title: x</p>\n"),
        "{unclosed}"
    );
    assert!(unclosed.contains("<h1 id=\"hi\""), "{unclosed}");
    assert_eq!(r("---\n"), "<hr />\n");
    let later = r("intro\n\n---\ntitle: x\n---\n");
    assert!(later.contains("title: x"), "{later}");
    assert!(later.contains("<h2 id=\"title-x\""), "{later}");
    // Setext heading wins over a leading front-matter block.
    assert!(r("文字\n---\n").contains("<h2 id=\"文字\""));
    assert!(r("---\ntitle: x\n---\n文字\n===\n").contains("<h1 id=\"文字\""));
}

#[test]
fn crlf_nul_and_resilient_inputs() {
    assert_eq!(r("a\r\nb\r\n"), "<p>a\nb</p>\n");
    let nul = r("a\0b\n");
    assert!(!nul.contains('\0'));
    assert!(nul.contains("a\u{fffd}b"), "{nul}");

    // Deep nesting must not crash or empty the output.
    for src in [
        ">".repeat(1000),
        format!("- {}", "- ".repeat(500)) + "x",
        vec!["a"; 200].join("["),
    ] {
        assert!(!render_markdown(&src, "docs/a.md").is_empty());
    }
}

#[test]
fn render_default_has_no_sourcepos_but_sourcepos_variant_does() {
    let input = "# 标题\n\n正文\n\n```rust\nfn a() {}\nfn b() {}\n```\n";
    let plain = render_markdown(input, "docs/a.md");
    assert!(!plain.contains("data-sourcepos"), "{plain}");
    assert!(!plain.contains("src-line"), "{plain}");
    assert!(!plain.contains("id=\"L1\""), "{plain}");

    let located = render_markdown_with_sourcepos(input, "docs/a.md");
    assert!(
        located.contains(
            "<h1 id=\"标题\" data-sourcepos=\"1:1-1:8\"><span class=\"src-line\" id=\"L1\"></span>"
        ),
        "{located}"
    );
    assert!(
        located.contains(
            "<p data-sourcepos=\"3:1-3:6\"><span class=\"src-line\" id=\"L3\"></span>正文</p>"
        ),
        "{located}"
    );
    // Fence line 5 is the block start; code lines get their own anchors at 6/7.
    assert!(
        located.contains("<pre data-sourcepos=\"5:1-8:3\"><code class=\"language-rust\"><span class=\"src-line\" id=\"L6\"></span>fn a() {}"),
        "{located}"
    );
    assert!(
        located.contains("<span class=\"src-line\" id=\"L7\"></span>fn b() {}"),
        "{located}"
    );
}

#[tokio::test]
async fn document_page_uses_sourcepos_while_raw_source_uses_line_anchors() {
    let dir = temp_root();
    write_text(&dir.path().join(""), "a.md", "# hi\n\nsecond\n");
    let app = app(state(dir.path(), 0));

    let (status, _, html) = get(&app, "/a.md").await;
    assert_eq!(status, 200);
    assert!(
        html.contains("<h1 id=\"hi\" data-sourcepos=\"1:1-1:4\">"),
        "{html}"
    );
    assert!(
        html.contains(
            "<p data-sourcepos=\"3:1-3:6\"><span class=\"src-line\" id=\"L3\"></span>second</p>"
        ),
        "{html}"
    );

    let (status, _, raw) = get(&app, "/a.md?raw=1").await;
    assert_eq!(status, 200);
    assert!(raw.contains("id=\"L1\""), "{raw}");
    assert!(raw.contains("id=\"L3\""), "{raw}");
    assert!(!raw.contains("class=\"markdown-body\""), "{raw}");
    // The Markdown source page offers a preview link back to the renderer.
    assert!(raw.contains("aria-label=\"预览\""), "{raw}");
}

#[tokio::test]
async fn render_cache_hits_until_mtime_or_size_changes() {
    let dir = temp_root();
    write_text(&dir.path().join(""), "a.md", "# Old\n\nbody\n");
    let root = std::fs::canonicalize(dir.path()).unwrap();
    let app = app(state(&root, 0));
    let path = root.join("a.md");

    let (_, _, first) = get(&app, "/a.md").await;
    assert!(first.contains("id=\"old\""), "{first}");

    // Same size + restored mtime: the cache key matches, so the old HTML is reused.
    let mtime = modified(&path);
    write_text(&root, "a.md", "# New\n\nbody\n");
    set_modified(&path, mtime);
    let (_, _, cached) = get(&app, "/a.md").await;
    assert!(cached.contains("id=\"old\""), "{cached}");
    assert!(!cached.contains("id=\"new\""), "{cached}");

    // Same size, newer mtime: cache misses.
    write_text(&root, "a.md", "# Alt\n\nbody\n");
    set_modified(&path, mtime + Duration::from_secs(2));
    let (_, _, by_mtime) = get(&app, "/a.md").await;
    assert!(by_mtime.contains("id=\"alt\""), "{by_mtime}");

    // Different size: cache misses even when the mtime goes backwards.
    write_text(&root, "a.md", "# Bigger heading\n");
    set_modified(&path, mtime);
    let (_, _, by_size) = get(&app, "/a.md").await;
    assert!(by_size.contains("id=\"bigger-heading\""), "{by_size}");
}

#[tokio::test]
async fn render_cache_clears_after_more_than_128_entries() {
    let dir = temp_root();
    let root = std::fs::canonicalize(dir.path()).unwrap();
    write_text(&root, "target.md", "# Old\n\nbody\n");
    for index in 0..129 {
        write_text(
            &root,
            &format!("o{index:03}.md"),
            &format!("# Other {index}\n"),
        );
    }
    let app = app(state(&root, 0));
    let target = root.join("target.md");
    let mtime = modified(&target);

    get(&app, "/target.md").await;
    write_text(&root, "target.md", "# New\n\nbody\n");
    set_modified(&target, mtime);
    let (_, _, cached) = get(&app, "/target.md").await;
    assert!(
        cached.contains("id=\"old\""),
        "cache hit before clear: {cached}"
    );

    // Each newly rendered document is inserted. After 128 fillers the cache
    // holds 129 entries (target + 128 fillers), so the target is still cached.
    for index in 0..128 {
        let uri = format!("/o{index:03}.md");
        let (status, _, body) = get(&app, &uri).await;
        assert_eq!(status, 200, "{uri}");
        assert!(body.contains(&format!("id=\"other-{index}\"")), "{uri}");
    }
    let (_, _, still_cached) = get(&app, "/target.md").await;
    assert!(
        still_cached.contains("id=\"old\""),
        "target must still be cached after 128 fillers: {still_cached}"
    );
    assert!(
        !still_cached.contains("id=\"new\""),
        "target edit must stay hidden before the clear: {still_cached}"
    );

    // The 129th insert observes len > 128 and clears the whole map before
    // inserting itself, evicting the warmed target.
    let uri = "/o128.md";
    let (status, _, body) = get(&app, uri).await;
    assert_eq!(status, 200, "{uri}");
    assert!(body.contains("id=\"other-128\""), "{uri}");

    let (_, _, refreshed) = get(&app, "/target.md").await;
    assert!(refreshed.contains("id=\"new\""), "{refreshed}");
    assert!(!refreshed.contains("id=\"old\""), "{refreshed}");
}

#[cfg(unix)]
#[tokio::test]
async fn render_cache_keeps_rel_for_symlink_aliases() {
    use std::os::unix::fs::symlink;
    let dir = temp_root();
    let root = std::fs::canonicalize(dir.path()).unwrap();
    write_text(&root, "sub/pic.md", "# pic\n\n![p](pic.png)\n");
    write_file(&root, "sub/pic.png", b"png");
    symlink(root.join("sub").join("pic.md"), root.join("alias.md")).unwrap();
    let app = app(state(&root, 0));

    let (_, _, direct) = get(&app, "/sub/pic.md").await;
    assert!(direct.contains("src=\"/sub/pic.png\""), "{direct}");
    // Same canonical file, different rel: the cache entry must not be reused
    // with the first URL's document base.
    let (_, _, alias) = get(&app, "/alias.md").await;
    assert!(alias.contains("src=\"/pic.png\""), "{alias}");
    assert!(!alias.contains("src=\"/sub/pic.png\""), "{alias}");
}
