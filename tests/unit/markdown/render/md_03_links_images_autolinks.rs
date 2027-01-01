//! MD-03: URL rewriting, protocol whitelist, autolinks and the image zoom wrapper.

use mirador::test_support::render::render_markdown;

fn r(src: &str) -> String {
    render_markdown(src, "docs/a.md")
}

fn r_at(src: &str, rel: &str) -> String {
    render_markdown(src, rel)
}

fn start_tag<'a>(html: &'a str, name: &str) -> &'a str {
    let open = html
        .find(&format!("<{name}"))
        .unwrap_or_else(|| panic!("missing <{name}>: {html}"));
    let rest = &html[open..];
    let close = rest.find('>').unwrap();
    &rest[..=close]
}

fn attr_value<'a>(tag: &'a str, attr: &str) -> Option<&'a str> {
    let needle = format!("{attr}=\"");
    let start = tag.find(&needle)? + needle.len();
    let rest = &tag[start..];
    Some(&rest[..rest.find('"')?])
}

fn href(html: &str) -> Option<&str> {
    attr_value(start_tag(html, "a"), "href")
}

fn img_src(html: &str) -> Option<&str> {
    attr_value(start_tag(html, "img"), "src")
}

#[test]
fn rewrites_relative_root_and_external_targets() {
    assert_eq!(href(&r("[x](sub/b.md)")), Some("/docs/sub/b.md"));
    assert_eq!(
        href(&r("[x](sub/b.md#锚)")),
        Some("/docs/sub/b.md#%E9%94%9A")
    );
    assert_eq!(href(&r("![x](img/a.png)")), Some("/docs/img/a.png"));
    assert_eq!(img_src(&r("![x](img/a.png)")), Some("/docs/img/a.png"));

    // Relative targets resolve from the document's parent directory.
    assert_eq!(
        href(&r_at("![x](../img/a.png)", "docs/sub/a.md")),
        Some("/docs/img/a.png")
    );
    assert_eq!(
        href(&r_at("[x](b.md)", "docs/sub/a.md")),
        Some("/docs/sub/b.md")
    );
    // Root documents have no parent segments.
    assert_eq!(href(&r_at("[x](sub/b.md)", "a.md")), Some("/sub/b.md"));
    assert_eq!(href(&r_at("![x](img/x.png)", "a.md")), Some("/img/x.png"));
    assert_eq!(
        href(&r_at("[x](?raw=1)", "sub/a.md")),
        Some("/sub/a.md?raw=1")
    );

    // Root-relative paths stay at the root; absolute schemes and `//` stay verbatim.
    assert_eq!(href(&r("[x](/abs/a.md)")), Some("/abs/a.md"));
    assert_eq!(href(&r("[x](https://e.com/x)")), Some("https://e.com/x"));
    assert_eq!(href(&r("[x](//cdn.example/x)")), Some("//cdn.example/x"));
    assert_eq!(href(&r("[x](mailto:a@b.com)")), Some("mailto:a@b.com"));
    assert_eq!(href(&r("[x](ftp://e/f)")), Some("ftp://e/f"));
    assert_eq!(href(&r("[x](tel:+123)")), Some("tel:+123"));
    assert_eq!(href(&r("[x](custom+scheme:x)")), Some("custom+scheme:x"));

    // `..` beyond the root returns the original target untouched.
    assert_eq!(
        href(&r_at("[x](../../../outside/x.md)", "a.md")),
        Some("../../../outside/x.md")
    );
    assert_eq!(href(&r_at("[x](../x.md)", "a.md")), Some("../x.md"));
    assert_eq!(
        href(&r_at("[x](../../x.md)", "sub/a.md")),
        Some("../../x.md")
    );
    assert_eq!(href(&r("[x](/../x.md)")), Some("/../x.md"));
    // Dot and empty segments fold away; `..` pops the previous segment.
    assert_eq!(
        href(&r_at(
            "[a](./x.md) [b](a/./b/../c.md) [c](a//b.md)",
            "docs/sub/a.md"
        )),
        Some("/docs/sub/x.md")
    );
    let folded = r_at(
        "[b](a/./b/../c.md) [c](a//b.md) [d](..%2Fup.md) [e](%2e%2e/x.md)",
        "docs/sub/a.md",
    );
    assert_eq!(href(&folded), Some("/docs/sub/a/c.md"));
    assert!(folded.contains("href=\"/docs/sub/a/b.md\""), "{folded}");
    assert!(folded.contains("href=\"/docs/up.md\""), "{folded}");
    assert!(folded.contains("href=\"/docs/x.md\""), "{folded}");

    // Empty and whitespace-only destinations stay empty (no doc-path rewrite).
    assert_eq!(href(&r("[x]()")), Some(""));
    assert_eq!(href(&r("[x](   )")), Some(""));
    // Trailing spaces are trimmed; an inner space is not a destination unless
    // wrapped in angle brackets.
    assert_eq!(href(&r("[a](a  )")), Some("/docs/a"));
    assert_eq!(href(&r("[a](< a >)")), Some("/docs/a"));
    assert_eq!(href(&r("[a](<a b.md>)")), Some("/docs/a%20b.md"));
    assert_eq!(href(&r("[a](a%20b.md)")), Some("/docs/a%20b.md"));
}

#[test]
fn query_anchor_and_empty_document_paths() {
    // Query-only targets keep the current document path.
    let out = r("[raw](?raw=1) [dl](?download=1#L2)");
    assert!(out.contains("href=\"/docs/a.md?raw=1\""), "{out}");
    assert!(out.contains("href=\"/docs/a.md?download=1#L2\""), "{out}");
    // Without a document path there is nothing to prepend.
    let empty_doc = r_at("[a](?raw=1) [b](x.md)", "");
    assert!(empty_doc.contains("href=\"?raw=1\""), "{empty_doc}");
    assert!(empty_doc.contains("href=\"/x.md\""), "{empty_doc}");
    // A bare anchor is left as an anchor (comrak percent-encodes non-ASCII in href).
    assert_eq!(href(&r("[x](#锚)")), Some("#%E9%94%9A"));
    // Query and fragment are split off before decoding and kept verbatim.
    let out = r("[a](doc.md?raw=1#L10) [b](doc.md?q=a%20b) [c](doc.md?q=a+b) [d](doc.md?q=a&b)");
    assert!(out.contains("href=\"/docs/doc.md?raw=1#L10\""), "{out}");
    assert!(out.contains("href=\"/docs/doc.md?q=a%20b\""), "{out}");
    assert!(out.contains("href=\"/docs/doc.md?q=a+b\""), "{out}");
    assert!(out.contains("href=\"/docs/doc.md?q=a&amp;b\""), "{out}");
}

#[test]
fn double_decode_and_segment_encoding() {
    // Percent sequences decode twice, then each segment is encoded once.
    assert_eq!(href(&r("[x](my%20file.png)")), Some("/docs/my%20file.png"));
    assert_eq!(
        href(&r("[x](my%2520file.png)")),
        Some("/docs/my%20file.png")
    );
    assert_eq!(
        href(&r("[x](img%20dir/my%20file.png)")),
        Some("/docs/img%20dir/my%20file.png")
    );
    assert_eq!(href(&r("[x](a%23b.md)")), Some("/docs/a%23b.md"));
    assert_eq!(href(&r("[x](a%3Fb.md)")), Some("/docs/a%3Fb.md"));
    assert_eq!(href(&r("[x](100%25.png)")), Some("/docs/100%25.png"));
    // `+` is not in the segment encode set, so `%2B` decodes to a literal `+`.
    assert_eq!(href(&r("[x](a%2Bb.png)")), Some("/docs/a+b.png"));
    assert_eq!(
        href(&r("[x](中文目录/说明.md)")),
        Some("/docs/%E4%B8%AD%E6%96%87%E7%9B%AE%E5%BD%95/%E8%AF%B4%E6%98%8E.md")
    );
    assert_eq!(
        img_src(&r("![x](中文.png)")),
        Some("/docs/%E4%B8%AD%E6%96%87.png")
    );

    // Encoded separators become real segments; encoded colon is re-encoded.
    assert_eq!(href(&r("[x](a%2Fb.md)")), Some("/docs/a/b.md"));
    assert_eq!(href(&r("[x](a%3Ab.md)")), Some("/docs/a%3Ab.md"));
    // A literal colon is treated as an existing scheme and left alone.
    assert_eq!(href(&r("[x](a:b.md)")), Some("a:b.md"));
    // `&` is not part of the segment encode set; the HTML attribute escapes it.
    for src in ["[a](x&amp;y.md)", "[a](x&y.md)"] {
        let out = r(src);
        assert!(out.contains("href=\"/docs/x&amp;y.md\""), "{src}: {out}");
        assert!(!out.contains("&amp;amp;"), "{src}: {out}");
    }
    // Invalid UTF-8 percent escapes abort the rewrite and keep the target.
    assert_eq!(href(&r("[a](%FF.md)")), Some("%FF.md"));
    // Invalid (non-hex) percent signs are literal and become `%25`.
    assert_eq!(href(&r("[a](100%.png)")), Some("/docs/100%25.png"));
    assert_eq!(href(&r("[a](x%ZZ.md)")), Some("/docs/x%25ZZ.md"));

    // An encoded scheme never becomes executable; it is a root-relative path.
    let out = r("[x](%6aavascript:alert(1))");
    assert!(!out.contains("href=\"javascript:"), "{out}");
    assert!(
        out.contains("href=\"/docs/javascript%3Aalert(1)\""),
        "{out}"
    );
    let out = r("![x](%6aavascript:alert(1))");
    assert!(!out.contains("src=\"javascript:"), "{out}");
    assert!(out.contains("src=\"/docs/javascript%3Aalert(1)\""), "{out}");
}

#[test]
fn link_and_image_share_one_rewrite_rule() {
    for target in [
        "my%20file.png",
        "a%23b.png",
        "100%25.png",
        "sub%20dir/x.png",
        "a%2Bb.png",
        "中文.png",
        "a%2520b.png",
        "<a b.png>",
    ] {
        let link = href(&r(&format!("[x]({target})"))).unwrap().to_string();
        let image = img_src(&r(&format!("![x]({target})"))).unwrap().to_string();
        assert_eq!(link, image, "{target}");
    }
}

#[test]
fn link_resolution_keeps_shared_path_policy_edge_rules() {
    // Trailing slashes fold away; the query/fragment suffix stays verbatim.
    assert_eq!(href(&r_at("[a](x/)", "docs/sub/a.md")), Some("/docs/sub/x"));
    assert_eq!(href(&r_at("[a](/dir/)", "docs/sub/a.md")), Some("/dir"));
    assert_eq!(
        href(&r_at("[a](x/?raw=1#h)", "docs/sub/a.md")),
        Some("/docs/sub/x?raw=1#h")
    );
    // `/`, `.` and `..` resolve against the root/document directory; an
    // escaping `..` leaves the original target untouched.
    assert_eq!(href(&r_at("[a](/)", "docs/sub/a.md")), Some("/"));
    assert_eq!(
        href(&r_at("[a](/?raw=1)", "docs/sub/a.md")),
        Some("/?raw=1")
    );
    assert_eq!(href(&r_at("[a](.)", "docs/sub/a.md")), Some("/docs/sub"));
    assert_eq!(href(&r_at("[a](..)", "docs/sub/a.md")), Some("/docs"));
    assert_eq!(href(&r_at("[a](..)", "a.md")), Some(".."));
    assert_eq!(href(&r_at("[a](.)", "a.md")), Some("/"));
    // A backslash is a literal Markdown path character, never a separator.
    assert_eq!(
        href(&r_at("[a](a\\b.md)", "docs/a.md")),
        Some("/docs/a%5Cb.md")
    );
    // Encoded separators become real segments; an encoded leading slash stays
    // root-relative instead of turning into a protocol-relative URL.
    assert_eq!(
        href(&r_at("[a](sub%2Fb.md)", "docs/a.md")),
        Some("/docs/sub/b.md")
    );
    assert_eq!(href(&r_at("[a](%2Fabs.md)", "docs/a.md")), Some("/abs.md"));
    assert_eq!(
        href(&r_at("[a](%2F%2Fcdn.example/x)", "docs/a.md")),
        Some("/cdn.example/x")
    );
    // Double-decoded `..` is validated after decoding.
    assert_eq!(
        href(&r_at("[a](%252e%252e/x.md)", "docs/a.md")),
        Some("/x.md")
    );
    assert_eq!(
        href(&r_at("[a](..%2F..%2F..%2Fout.md)", "docs/sub/a.md")),
        Some("..%2F..%2F..%2Fout.md")
    );
}

#[test]
fn shared_document_link_policy_parameterizes_markdown_and_offline_rules() {
    use mirador::test_support::path_policy::{
        LinkResolution, LinkRules, encode_doc_path, encode_link_segments, has_scheme,
        resolve_doc_link, split_link_suffix,
    };

    let md = |raw: &str, doc: &str| resolve_doc_link(raw, doc, LinkRules::MARKDOWN);
    let off = |raw: &str, doc: &str| resolve_doc_link(raw, doc, LinkRules::OFFLINE);
    let in_root = |segments: &[&str], suffix: &str| LinkResolution::InRoot {
        segments: segments.iter().map(|s| s.to_string()).collect(),
        suffix: suffix.to_string(),
    };
    let current_doc = |suffix: &str| LinkResolution::CurrentDoc {
        suffix: suffix.to_string(),
    };

    // Shared target classification and suffix splitting.
    assert_eq!(split_link_suffix("a.md?x#y"), ("a.md", "?x#y"));
    assert_eq!(split_link_suffix("a#y?x"), ("a", "#y?x"));
    assert_eq!(split_link_suffix("a.md"), ("a.md", ""));
    assert!(has_scheme("mailto:a@b.com") && has_scheme("custom+scheme:x"));
    assert!(!has_scheme("a/b:c") && !has_scheme("?a:b") && !has_scheme(":x"));

    // Markdown rules: double strict decode, literal backslashes, whole-target
    // trim only, NUL left to the segment encoder.
    assert_eq!(
        md("sub/b.md?x=1#y", "docs/a.md"),
        in_root(&["docs", "sub", "b.md"], "?x=1#y")
    );
    assert_eq!(md("?raw=1", "docs/a.md"), current_doc("?raw=1"));
    for verbatim in ["", "#x", "//cdn/x", "https://e/x", "a:b", "%FF.md"] {
        assert_eq!(
            md(verbatim, "docs/a.md"),
            LinkResolution::Verbatim,
            "{verbatim}"
        );
    }
    assert_eq!(md("..", "a.md"), LinkResolution::Verbatim);
    assert_eq!(
        md("a\\b.md", "docs/a.md"),
        in_root(&["docs", "a\\b.md"], "")
    );
    assert_eq!(md("%252e%252e/x", "docs/a.md"), in_root(&["x"], ""));
    assert_eq!(md("%2F%2Fcdn/x", "docs/a.md"), in_root(&["cdn", "x"], ""));
    assert_eq!(md("a%00b", "docs/a.md"), in_root(&["docs", "a\0b"], ""));
    assert_eq!(
        encode_link_segments(&["docs".to_string(), "a b#c".to_string()]),
        "docs/a%20b%23c"
    );
    assert_eq!(encode_doc_path("docs//a b.md"), "docs/a%20b.md");

    // Offline rules: single lossy decode, backslashes as separators, trimmed
    // path part, NUL and decoded-absolute paths rejected.
    assert_eq!(
        off("sub\\b.md", "docs/a.md"),
        in_root(&["docs", "sub", "b.md"], "")
    );
    assert_eq!(
        off("a.md ?x", "docs/a.md"),
        in_root(&["docs", "a.md"], "?x")
    );
    assert_eq!(
        md("a.md ?x", "docs/a.md"),
        in_root(&["docs", "a.md "], "?x")
    );
    assert_eq!(
        off("%252e%252e/x", "docs/a.md"),
        in_root(&["docs", "%2e%2e", "x"], "")
    );
    assert_eq!(
        off("%FF.md", "docs/a.md"),
        in_root(&["docs", "\u{FFFD}.md"], "")
    );
    for verbatim in ["a%00b", "%2F%2Fx", "/%2Fx", "file:///etc/passwd"] {
        assert_eq!(
            off(verbatim, "docs/a.md"),
            LinkResolution::Verbatim,
            "{verbatim}"
        );
    }
    assert_eq!(off("/", "docs/a.md"), in_root(&[], ""));
    assert_eq!(off(".", "a.md"), in_root(&[], ""));
    assert_eq!(off("]", "a.md"), in_root(&["]"], ""));
    assert_eq!(off("?raw=1", "docs/a.md"), current_doc("?raw=1"));
}

#[test]
fn reference_links_and_images_share_the_pipeline() {
    let out = r("[文字][r1]\n\n[r1]: https://example.com \"标题\"\n");
    assert!(
        out.contains("<a href=\"https://example.com\" title=\"标题\">文字</a>"),
        "{out}"
    );
    let shortcut = r("[r1]\n\n[r1]: https://example.com");
    assert!(shortcut.contains(">r1</a>"), "{shortcut}");
    let out = r("![x][pic]\n\n[pic]: img/my%20file.png \"t\"\n");
    assert!(
        out.contains("<a class=\"zoom\" href=\"/docs/img/my%20file.png\"><img src=\"/docs/img/my%20file.png\" alt=\"x\" title=\"t\" /></a>"),
        "{out}"
    );
    // Angle reference definitions encode inner spaces when a newline follows.
    let out = r("![x][pic]\n\n[pic]: <a b.png>\n");
    assert!(out.contains("src=\"/docs/a%20b.png\""), "{out}");
    // Duplicate definitions keep the first target.
    let out = r("[x][r]\n\n[r]: a.md\n[r]: b.md");
    assert_eq!(href(&out), Some("/docs/a.md"));
    // Reference labels are not re-parsed as Markdown.
    let out = r("[x][r]\n\n[r]: _x_.png");
    assert_eq!(href(&out), Some("/docs/_x_.png"));
    assert!(!out.contains("<em>"), "{out}");
}

#[test]
fn protocol_whitelist_rejects_dangerous_schemes() {
    for payload in [
        "[x](javascript:alert(1))",
        "[x](JavaScript:alert(1))",
        "[x](JaVaScRiPt:alert(1))",
        "[x](vbscript:msgbox(1))",
        "[x](file:///etc/passwd)",
        "[x](vscode:command:foo)",
        "[x](vscode-insiders:command:foo)",
        "[x](  javascript:alert(1))",
        "[x](data:text/html,<script>alert(1)</script>)",
        "[x](data:application/javascript,alert(1))",
    ] {
        let out = r(payload);
        assert!(!out.contains("href="), "{payload}: {out}");
        assert!(out.contains('x'), "{payload}: {out}");
    }
    for url in [
        "https://e.com/a",
        "http://e.com/a",
        "mailto:a@b.com",
        "ftp://e.com/f",
        "tel:+123",
        "#anchor",
        "/abs/path.md",
        "rel/path.md",
    ] {
        let out = r(&format!("[x]({url})"));
        assert!(out.contains("href="), "safe link rejected: {url}: {out}");
    }
    // References with dangerous schemes render as plain label text.
    let out = r("[x][r]\n\n[r]: javascript:alert(1)");
    assert!(!out.contains("href="), "{out}");
    assert!(out.contains('x'), "{out}");
}

#[test]
fn data_uri_policy_is_image_only_with_semicolon() {
    for uri in [
        "data:image/gif;base64,AAAA",
        "data:image/png;base64,AAAA",
        "data:image/jpeg;base64,AAAA",
        "data:image/webp;base64,AAAA",
        "data:image/svg+xml;base64,AAAA",
        "data:image/bmp;base64,AAAA",
        "data:image/x-icon;base64,AAAA",
        "data:image/avif;base64,AAAA",
        "data:image/svg+xml;charset=utf-8;base64,PHN2Zy8+",
        "data:image/webp;base64",
    ] {
        let out = r(&format!("![x]({uri})"));
        assert!(out.contains(&format!("src=\"{uri}\"")), "{uri}: {out}");
    }
    // Registered types accept uppercase scheme/media/flag (case-insensitive prefix).
    let upper = "DATA:IMAGE/PNG;BASE64,AAAA";
    assert!(r(&format!("![x]({upper})")).contains(&format!("src=\"{upper}\"")));
    // Any data:image/*;... is allowed in link position too.
    let out = r("[x](data:image/png;base64,AAAA)");
    assert!(out.contains("href=\"data:image/png;base64,AAAA\""), "{out}");
    let out = r("[x][r]\n\n[r]: data:image/svg+xml;base64,AAAA");
    assert!(
        out.contains("href=\"data:image/svg+xml;base64,AAAA\""),
        "{out}"
    );

    // Non-image data URIs and image data URIs without `;` are rejected.
    for uri in [
        "data:text/html,x",
        "data:application/javascript,alert(1)",
        "data:image/png,AAAA",
        "data:image/svg+xml,AAAA",
    ] {
        let out = r(&format!("![x]({uri})"));
        assert!(!out.contains("<img"), "{uri}: {out}");
        assert!(out.contains('x'), "{uri}: {out}");
        let out = r(&format!("[x]({uri})"));
        assert!(!out.contains("href="), "{uri}: {out}");
    }
    // Known boundary: the generic `data:image/` semicolon branch is
    // case-sensitive, so uppercase non-registered subtypes are rejected.
    for uri in [
        "DATA:IMAGE/SVG+XML;BASE64,AAAA",
        "Data:image/svg+xml;base64,AAAA",
    ] {
        let out = r(&format!("![x]({uri})"));
        assert!(!out.contains("<img"), "{uri}: {out}");
    }
    // Payload quotes cannot break out of the src attribute.
    let out = r("![x](data:image/png;base64,\"onerror=\"alert(1))");
    assert!(!out.contains(" onerror=\""), "{out}");
    assert!(out.contains("%22onerror=%22"), "{out}");
    let img = start_tag(&out, "img");
    assert!(attr_value(img, "src").is_some(), "{img}");
    assert_eq!(attr_value(img, "alt"), Some("x"), "{img}");
    assert!(!img.contains("\" onerror=\""), "{img}");
}

#[test]
fn rejected_links_and_images_keep_only_their_label() {
    assert_eq!(r("[x](javascript:alert(1))\n"), "<p>x</p>\n");
    assert_eq!(r("[**b**](javascript:x)\n"), "<p><strong>b</strong></p>\n");
    assert_eq!(r("![**alt**](javascript:x)\n"), "<p>alt</p>\n");
    assert_eq!(r("![x](vbscript:msgbox(1))\n"), "<p>x</p>\n");
    let out = r("![x](javascript:alert(1))\n");
    assert!(!out.contains("<img"), "{out}");
    assert!(!out.contains("class=\"zoom\""), "{out}");
    assert!(!out.contains("href="), "{out}");
}

#[test]
fn raw_html_bypasses_link_and_image_policy() {
    // Raw HTML is passed through verbatim; the page CSP enforces safety.
    let out = r("<a href=\"javascript:alert(1)\">raw</a>\n");
    assert!(
        out.contains("<a href=\"javascript:alert(1)\">raw</a>"),
        "{out}"
    );
    let out = r("<img src=\"javascript:alert(1)\" alt=\"raw\">\n");
    assert!(
        out.contains("<img src=\"javascript:alert(1)\" alt=\"raw\">"),
        "{out}"
    );
    let out = r("<script>alert(1)</script>\n");
    assert!(out.contains("<script>alert(1)</script>"), "{out}");
    let out = r("<a href=\"sub/b.md\">relative</a>\n");
    assert!(
        out.contains("href=\"sub/b.md\""),
        "raw relative targets are not rewritten: {out}"
    );
    assert!(!out.contains("/docs/sub/b.md"), "{out}");
}

#[test]
fn autolink_literals_and_cjk_prose_trimming() {
    let out = r("访问 https://example.com/a 看看。");
    assert!(
        out.contains("<a href=\"https://example.com/a\">https://example.com/a</a>"),
        "{out}"
    );
    assert!(out.contains("访问 "), "{out}");
    assert!(r("打开 http://127.0.0.1:8000/ 即可。").contains("href=\"http://127.0.0.1:8000/\""));
    // www. and e-mail literals are linkified by comrak's autolink extension.
    assert!(r("见 www.example.com 说明").contains("href=\"http://www.example.com\""));
    assert!(r("联系 a@b.com 吧").contains("href=\"mailto:a@b.com\""));
    // The author's uppercase scheme is preserved.
    assert!(
        r("见 HTTPS://EXAMPLE.COM/A 结束")
            .contains("<a href=\"HTTPS://EXAMPLE.COM/A\">HTTPS://EXAMPLE.COM/A</a>")
    );

    for ch in [".", ",", ":", ";", "!", "?"] {
        let out = r(&format!("见 https://example.com/a{ch} 结束"));
        assert!(
            out.contains("href=\"https://example.com/a\""),
            "{ch}: {out}"
        );
        assert!(out.contains(&format!("</a>{ch}")), "{ch}: {out}");
    }
    for ch in ["。", "，", "、", "；", "：", "！", "？"] {
        let out = r(&format!("见 https://example.com/a{ch}结束"));
        assert!(
            out.contains("href=\"https://example.com/a\""),
            "{ch}: {out}"
        );
        assert!(out.contains(&format!("</a>{ch}结束")), "{ch}: {out}");
    }
    // U+3000 from Chinese IME input belongs to the sentence, not to the URL.
    let out = r("在http://example.com/　后面是中文说明，不应进链接");
    assert!(out.contains("href=\"http://example.com/\""), "{out}");
    assert!(out.contains("</a>　后面是中文说明，不应进链接"), "{out}");
    assert!(!out.contains("%E5%90%8E"), "{out}");

    // Explicit angle autolinks keep full-width punctuation; explicit link text too.
    let out = r("见 <https://example.com/a。结束> 说明");
    assert!(
        out.contains("href=\"https://example.com/a%E3%80%82%E7%BB%93%E6%9D%9F\""),
        "{out}"
    );
    let out = r("[中文。说明](https://example.com/a) 结束");
    assert!(out.contains(">中文。说明</a>"), "{out}");
    // CJK path segments inside a URL stay part of the link and are encoded in href.
    let out = r("见 https://zh.wikipedia.org/wiki/中文条目 结束");
    assert!(
        out.contains("href=\"https://zh.wikipedia.org/wiki/%E4%B8%AD%E6%96%87%E6%9D%A1%E7%9B%AE\""),
        "{out}"
    );
    assert!(
        out.contains(">https://zh.wikipedia.org/wiki/中文条目</a>"),
        "{out}"
    );

    // Balanced parentheses and trailing quotes belong to the link/sentence as GFM says.
    assert!(
        r("见 https://en.wikipedia.org/wiki/A_(b) 结束")
            .contains("href=\"https://en.wikipedia.org/wiki/A_(b)\"")
    );
    let out = r("见 https://en.wikipedia.org/wiki/A_(b)) 结束");
    assert!(
        out.contains("href=\"https://en.wikipedia.org/wiki/A_(b)\""),
        "{out}"
    );
    assert!(out.contains("</a>) 结束"), "{out}");
    let out = r("(见 https://example.com/a)");
    assert!(out.contains("href=\"https://example.com/a\""), "{out}");
    assert!(out.contains("</a>)"), "{out}");
    let out = r("见 \"https://example.com/a\" 结束");
    assert!(out.contains("href=\"https://example.com/a\""), "{out}");
    assert!(out.contains("</a>&quot; 结束"), "{out}");
    // Query strings are HTML-escaped once.
    let out = r("访问 https://e.com/x?a=1&b=2 结束");
    assert!(
        out.contains("href=\"https://e.com/x?a=1&amp;b=2\""),
        "{out}"
    );
    assert!(!out.contains("&amp;amp;"), "{out}");
    // An entity ends the autolink: `&copy` is not part of the URL.
    let out = r("见 https://e.com/a&copy; 结束");
    assert!(out.contains("href=\"https://e.com/a\""), "{out}");
    assert!(out.contains("</a>© 结束"), "{out}");
}

#[test]
fn autolink_exemptions_and_non_literal_contexts() {
    // Code, explicit links and image alt text are never linkified.
    assert!(r("写成 `https://e.com/a` 即可").contains("<code>https://e.com/a</code>"));
    assert!(!r("```\nhttps://e.com/a\n```").contains("<a"));
    let out = r("见 [x](https://e.com/a) 说明");
    assert!(out.contains("<a href=\"https://e.com/a\">x</a>"), "{out}");
    assert_eq!(out.matches("<a ").count(), 1, "{out}");
    let out = r("[见 https://example.com/a 说明](other.md)");
    assert_eq!(out.matches("<a ").count(), 1, "{out}");
    assert!(out.contains("见 https://example.com/a 说明</a>"), "{out}");
    let out = r("![见 https://e.com/a](p.png)");
    assert_eq!(out.matches("<a ").count(), 1, "{out}");
    assert!(out.contains("alt=\"见 https://e.com/a\""), "{out}");
    assert!(
        out.contains("<a class=\"zoom\" href=\"/docs/p.png\">"),
        "{out}"
    );

    // Linkify still runs in headings, tables and after Markdown links.
    assert!(r("## 见 https://e.com/a").contains("<a href=\"https://e.com/a\""));
    assert!(r("| a |\n|---|\n| https://e.com/x |").contains("<td><a href=\"https://e.com/x\""));
    let out = r("[x](a.md)https://e.com");
    assert!(out.contains("href=\"/docs/a.md\""), "{out}");
    assert!(out.contains("href=\"https://e.com\""), "{out}");
    // No scheme, no link; `javascript:` prose is not linkified either.
    assert!(!r("普通一段没有链接的文字").contains("<a"));
    assert!(!r("javascript:alert(1) 与 https://e.com").contains("href=\"javascript"));
    // Reference definitions inside fences are ignored.
    let out = r("```\n[r]: https://evil.example\n```\n\n[r]\n");
    assert!(out.contains("[r]: https://evil.example"), "{out}");
    assert!(!out.contains("href=\"https://evil.example\""), "{out}");
}

#[test]
fn adjacent_bare_urls_after_fullwidth_punctuation_are_a_known_boundary() {
    // comrak scans `…。结束，https://e.com/b` as one URL run. The custom trim
    // splits the first link at `。`, but the tail is plain text, so a second
    // bare URL directly after that full-width punctuation is not linkified.
    let out = r("见 https://e.com/a。结束，https://e.com/b 结束");
    assert_eq!(out.matches("<a ").count(), 1, "{out}");
    assert!(out.contains("href=\"https://e.com/a\""), "{out}");
    assert!(out.contains("。结束，https://e.com/b 结束"), "{out}");
    // A space before the second URL restores linkification.
    let spaced = r("见 https://e.com/a。结束 https://e.com/b，x");
    assert_eq!(spaced.matches("<a ").count(), 2, "{spaced}");

    // Related quirk: a closing paren followed by full-width punctuation without
    // a space is scanned into the URL run; the trim cuts at the punctuation and
    // leaves the paren inside the link target.
    let paren = r("见 https://e.com/a)。结束 (https://e.com/b)、x");
    assert!(paren.contains("href=\"https://e.com/b)\""), "{paren}");
    assert!(paren.contains("、x"), "{paren}");
}

#[test]
fn image_zoom_wrapper_rules() {
    let out = r("![x](p.png \"t\")\n");
    assert_eq!(
        out,
        "<p><a class=\"zoom\" href=\"/docs/p.png\"><img src=\"/docs/p.png\" alt=\"x\" title=\"t\" /></a></p>\n"
    );
    let before_img = out.split("<img").next().unwrap();
    assert!(!before_img.contains("title="), "{out}");

    // Reference images (full, collapsed, shortcut) are wrapped too.
    for src in [
        "![x][r]\n\n[r]: p.png",
        "![x][]\n\n[x]: p.png",
        "![x]\n\n[x]: p.png",
    ] {
        let out = r(src);
        assert!(
            out.contains("<a class=\"zoom\" href=\"/docs/p.png\">"),
            "{src}: {out}"
        );
        assert!(
            out.contains("<img src=\"/docs/p.png\" alt=\"x\""),
            "{src}: {out}"
        );
    }

    // href and src are byte-identical for every target form, including data URIs.
    for target in [
        "my%20file.png",
        "a%23b.png",
        "100%25.png",
        "中文.png",
        "img%20dir/x%20y.png",
        "<a b.png>",
        "https://e.com/p.png",
        "data:image/png;base64,AAAA",
        "data:image/svg+xml;base64,PHN2Zy8+",
    ] {
        let out = r(&format!("![x]({target})"));
        assert!(
            out.contains(&format!(
                "<a class=\"zoom\" href=\"{}\"><img src=\"{}\"",
                href(&out).unwrap(),
                img_src(&out).unwrap()
            )),
            "{target}: {out}"
        );
        assert_eq!(href(&out), img_src(&out), "{target}: {out}");
    }

    // Images inside a link (badge) are not wrapped: never nest anchors.
    let out = r("[![i](p.png)](u.md)");
    assert!(!out.contains("class=\"zoom\""), "{out}");
    assert_eq!(out.matches("<a ").count(), 1, "{out}");
    assert!(
        out.contains("<a href=\"/docs/u.md\"><img src=\"/docs/p.png\" alt=\"i\" /></a>"),
        "{out}"
    );
    for src in ["[**![i](p.png)**](u.md)", "[*![i](p.png)*](u.md)"] {
        let out = r(src);
        assert!(!out.contains("class=\"zoom\""), "{src}: {out}");
        assert_eq!(out.matches("<a ").count(), 1, "{src}: {out}");
        assert!(
            out.contains("<img src=\"/docs/p.png\" alt=\"i\" />"),
            "{src}: {out}"
        );
    }
    let out = r("[![i](data:image/png;base64,AA)](https://e.com)");
    assert!(!out.contains("class=\"zoom\""), "{out}");
    // A rejected link still counts as a link ancestor for wrapper purposes.
    let out = r("[![i](p.png)](javascript:x)");
    assert!(!out.contains("class=\"zoom\""), "{out}");
    assert!(
        out.contains("<img src=\"/docs/p.png\" alt=\"i\" />"),
        "{out}"
    );

    // Wrapped in every block context.
    for src in [
        "## 图 ![x](p.png)",
        "- 图 ![x](p.png)",
        "> 引用 ![x](p.png)",
        "| a |\n|---|\n| ![x](p.png) |",
    ] {
        assert!(r(src).contains("<a class=\"zoom\""), "{src}");
    }
    // Never wrapped inside code.
    assert_eq!(r("`![x](p.png)`").matches("<a class=\"zoom\"").count(), 0);
    assert_eq!(
        r("```\n![x](p.png)\n```")
            .matches("<a class=\"zoom\"")
            .count(),
        0
    );
    // Rejected image and raw HTML image have no wrapper.
    let rejected = r("![x](javascript:alert(1))");
    assert!(!rejected.contains("class=\"zoom\""), "{rejected}");
    let raw = r("<img src=\"p.png\" alt=\"raw\">\n");
    assert!(!raw.contains("class=\"zoom\""), "{raw}");
    assert!(!raw.contains("/docs/p.png"), "{raw}");
    // Each image is wrapped exactly once.
    let two = r("![x](p.png) 与 ![y](q.png)");
    assert_eq!(two.matches("<a class=\"zoom\"").count(), 2, "{two}");
    assert_eq!(two.matches("</a>").count(), 2, "{two}");
}

#[test]
fn accepted_deviations_for_angle_destinations_and_spaces() {
    // `<a b.md>` is raw HTML inline passthrough, not a Markdown link.
    let out = r("<a b.md>\n");
    assert!(out.contains("<a b.md>"), "{out}");
    assert!(!out.contains("href="), "{out}");
    assert!(!out.contains("/docs/"), "{out}");

    // An unwrapped space is not a destination.
    assert!(!r("[x](a b.md)").contains("<a"), "{}", r("[x](a b.md)"));
    assert!(r("[x](a b.md)").contains("[x](a b.md)"));
    assert!(!r("![x](img/my file.png)").contains("<img"));

    // Angle destinations with spaces encode identically to `%20` forms.
    assert_eq!(r("![x](img/my%20file.png)"), r("![x](<img/my file.png>)"));
    assert_eq!(r("[x](a%20b.md)"), r("[x](<a b.md>)"));
    assert!(r("[x](<a)b.md>)").contains("href=\"/docs/a)b.md\""));
    assert!(r("[x](<https://e.com/a b>)").contains("href=\"https://e.com/a%20b\""));
    assert!(r("`![](<a b.png>)`").contains("<code>![](&lt;a b.png&gt;)</code>"));
    assert!(
        r("[![i](<a b.png>)](y.md)")
            .contains("<a href=\"/docs/y.md\"><img src=\"/docs/a%20b.png\" alt=\"i\" />")
    );

    // A trailing space is trimmed; a title is allowed; junk after the title is not.
    assert!(r("[x](a  )").contains("href=\"/docs/a\""));
    assert!(r("[x](a \"t\")").contains("href=\"/docs/a\" title=\"t\""));
    assert!(!r("[x](a \"t\" junk)").contains("<a"));

    // `[x][t]`-style definitions still parse an angle destination at EOF quirk:
    // when the file ends immediately after `>`, comrak does not recognise it.
    let eof = r("![x][pic]\n\n[pic]: <a b.png>");
    assert!(!eof.contains("<img"), "{eof}");
    assert!(eof.contains("![x][pic]"), "{eof}");
}
