//! Server URL encoding contract (Wave 4b F-06).
//!
//! The server path/segment encoder is shared by page/directory/navigation URLs,
//! root-selector cards, archive target paths and asset routes. These table rows
//! were captured from the pre-convergence implementation (`PATH_SEGMENT_SET` +
//! `utf8_percent_encode`) and must not change byte-for-byte:
//!
//! - `:` stays literal (unlike the Markdown `LINK_SEGMENT_SET`, which encodes
//!   it because a colon can be a scheme delimiter in document links);
//! - non-ASCII characters are percent-encoded as their UTF-8 bytes (unlike the
//!   offline package encoder, which leaves non-ASCII bytes literal), while
//!   spaces, `%`, `/`, `\` and the HTML/query delimiters are percent-encoded;
//! - `&`, `'`, `|`, `+`, `,`, `;`, `=`, `@`, `~`, `(`, `)` stay literal.

use mirador::server::{encode_path, encode_segment};

#[test]
fn encode_segment_matches_legacy_output() {
    let cases = [
        ("plain", "plain"),
        ("", ""),
        ("a b", "a%20b"),
        ("a&b", "a&b"),
        ("a:b", "a:b"),
        ("100%", "100%25"),
        ("a/b", "a%2Fb"),
        ("a\\b", "a%5Cb"),
        ("a?b#c<d>e`f{g}h\"i", "a%3Fb%23c%3Cd%3Ee%60f%7Bg%7Dh%22i"),
        ("中文.md", "%E4%B8%AD%E6%96%87.md"),
        ("café 文件.md", "caf%C3%A9%20%E6%96%87%E4%BB%B6.md"),
        ("😀 file.md", "%F0%9F%98%80%20file.md"),
        ("a+b,c;d=e@f~g(h)", "a+b,c;d=e@f~g(h)"),
        ("a|b'c", "a|b'c"),
        ("a\tb", "a%09b"),
        ("a\x01b", "a%01b"),
        ("~!*()'", "~!*()'"),
    ];
    for (input, expected) in cases {
        assert_eq!(encode_segment(input), expected, "encode_segment({input:?})");
    }
}

#[test]
fn encode_path_matches_legacy_output() {
    let cases = [
        ("", ""),
        ("plain.md", "plain.md"),
        ("dir/sub/file name.md", "dir/sub/file%20name.md"),
        (
            "中文/文件 name&x.md",
            "%E4%B8%AD%E6%96%87/%E6%96%87%E4%BB%B6%20name&x.md",
        ),
        ("a:b/c:d", "a:b/c:d"),
        ("a%2Fb/c", "a%252Fb/c"),
        ("a//b", "a//b"),
        ("/leading/", "/leading/"),
        ("dir/with space/100%.md", "dir/with%20space/100%25.md"),
        ("a/b\\c", "a/b%5Cc"),
        (
            "café/😀 文件.md",
            "caf%C3%A9/%F0%9F%98%80%20%E6%96%87%E4%BB%B6.md",
        ),
    ];
    for (input, expected) in cases {
        assert_eq!(encode_path(input), expected, "encode_path({input:?})");
    }
    // Routing/path segments keep colons literal (the Markdown link encoder is
    // the only one that encodes `:` — `LINK_SEGMENT_SET` in `path_policy`) and
    // percent-encode non-ASCII UTF-8 bytes like any other unsafe byte.
    assert_eq!(
        encode_path("root:name/目录/file&x.md"),
        "root:name/%E7%9B%AE%E5%BD%95/file&x.md"
    );
}
