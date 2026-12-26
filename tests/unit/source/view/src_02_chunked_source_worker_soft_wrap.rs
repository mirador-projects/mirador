//! SRC-02: large-file chunks, client worker highlighting and soft wrap.

use axum::http::StatusCode;

use super::support::*;

const SOURCE_TS: &str = include_str!("../../../../web/src/islands/source.ts");
const SOFT_WRAP_TS: &str = include_str!("../../../../web/src/islands/source-softwrap.ts");
const WORKER_TS: &str = include_str!("../../../../web/src/worker-highlight.ts");
const BASE_CSS: &str = include_str!("../../../../web/src/styles/base.css");
const SHELL_CSS: &str = include_str!("../../../../web/src/styles/shell.css");

fn numbered_lines(count: usize, width: usize) -> String {
    let mut out = String::new();
    for index in 1..=count {
        out.push_str(&format!("line {index:04} {}\n", "x".repeat(width)));
    }
    out
}

fn fixture() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    write_files(
        root,
        &[
            ("big.txt", &numbered_lines(1200, 300)),
            ("exact500.txt", &numbered_lines(500, 600)),
            ("lines499.txt", &numbered_lines(499, 600)),
            (
                "lines500-nonl.txt",
                numbered_lines(500, 600).trim_end_matches('\n'),
            ),
            ("large450.txt", &numbered_lines(450, 700)),
            (
                "smallmany.txt",
                &(1..=2000)
                    .map(|index| format!("short line {index}\n"))
                    .collect::<String>(),
            ),
            ("big.rs", &numbered_lines(700, 600)),
        ],
    );
    // Exactly 256 KiB with 513 split lines: must stay below the chunk threshold.
    let exact_line = format!("{}\n", "a".repeat(511));
    let exact = exact_line.repeat(512);
    assert_eq!(exact.len(), 256 * 1024);
    assert_eq!(exact.split('\n').count(), 513);
    std::fs::write(root.join("exact256k.txt"), &exact).unwrap();
    // One byte over the threshold and still >500 lines: chunked.
    std::fs::write(root.join("exact256k-plus.txt"), format!("b{exact}")).unwrap();
    // Exactly 500 lines with a trailing newline: split('\n') yields 501 rows.
    let exact500 = std::fs::read_to_string(root.join("exact500.txt")).unwrap();
    assert_eq!(exact500.split('\n').count(), 501);
    dir
}

fn chunk_start_rows(tags: &[String]) -> Vec<(usize, usize)> {
    tags.iter()
        .map(|tag| {
            let start = attr(tag, "data-start")
                .and_then(|value| value.parse::<usize>().ok())
                .unwrap();
            let rows = attr(tag, "data-rows")
                .and_then(|value| value.parse::<usize>().ok())
                .unwrap();
            assert_eq!(attr(tag, "style"), Some(format!("--rows:{rows}")));
            (start, rows)
        })
        .collect()
}

#[tokio::test]
async fn chunking_threshold_matrix_and_off_by_one_boundaries() {
    let dir = fixture();
    let root = root_of(&dir);
    let app = router(state(&root));

    // Big file: >256 KiB and >500 lines -> 500-row chunks, complete content.
    let (status, headers, big) = page(&app, "/big.txt").await;
    assert_eq!(status, StatusCode::OK);
    assert_page_headers(&headers);
    let wrap = source_wrap_tag(&big);
    assert!(
        wrap.contains("class=\"source-wrap source-chunked\""),
        "{wrap}"
    );
    assert!(wrap.contains("data-source-lines=\"1201\""), "{wrap}");
    assert!(wrap.contains("data-chunk-lines=\"500\""), "{wrap}");
    assert!(
        wrap.contains("style=\"--gutter-width: calc(26px + 4ch)\""),
        "{wrap}"
    );
    assert!(!wrap.contains("data-source-lite"));
    let tags = chunk_tags(&big);
    assert_eq!(chunk_start_rows(&tags), [(1, 500), (501, 500), (1001, 201)]);
    assert!(
        tags.iter()
            .all(|tag| tag.starts_with("<section class=\"source-chunk\""))
    );
    assert_eq!(big.matches("<pre class=\"gutter\">").count(), 3);
    assert_eq!(big.matches("<pre class=\"code\">").count(), 3);
    assert!(big.contains("line 0001 "), "first line missing");
    assert!(
        big.contains("line 1200 "),
        "last line missing (content must not be truncated)"
    );
    assert!(big.contains("已分块加载完整内容"));
    assert!(big.contains("文件较大（"));
    assert!(big.contains("1201 行）"));
    assert_eq!(meta_labels(&big)[3], "1201 行");
    // 500 lines x 8 digits plus two newlines per chunk boundary; the server
    // never emits line anchors in chunked mode.
    assert!(
        !big.contains("<a id=\"L"),
        "chunked server markup must not carry line anchors"
    );
    assert!(!big.contains("href=\"#L"));
    assert!(big.contains("class=\"source-wrap source-chunked\""));

    // Chunked source keeps the language class from the file extension.
    let (_, _, rs) = page(&app, "/big.rs").await;
    assert!(rs.contains("class=\"source-wrap source-chunked\""));
    assert_eq!(rs.matches("<code class=\"language-rust\">").count(), 2);
    assert!(
        !rs.contains("class=\"hljs\""),
        "server must not emit highlighted HTML"
    );
    assert_eq!(
        data_islands(&rs),
        [
            "appearance",
            "nav",
            "search",
            "islandhead",
            "more",
            "totop",
            "scrollbar",
            "filetools",
            "source",
            "minimap"
        ]
    );

    // Exactly 500 lines + trailing newline -> split yields 501, so the page is
    // chunked with a final one-row (empty) chunk. Record the off-by-one.
    let exact500 = std::fs::read_to_string(root.join("exact500.txt")).unwrap();
    assert_eq!(exact500.lines().count(), 500);
    let (_, _, exact) = page(&app, "/exact500.txt").await;
    let tags = chunk_tags(&exact);
    assert_eq!(chunk_start_rows(&tags), [(1, 500), (501, 1)]);
    assert!(exact.contains("data-source-lines=\"501\""));
    assert!(exact.contains("style=\"--gutter-width: calc(26px + 3ch)\""));
    assert!(exact.contains("已分块加载完整内容"));
    assert!(exact.contains("501 行）"));
    assert_eq!(meta_labels(&exact)[3], "501 行");

    // 499 lines + trailing newline, 500 lines without trailing newline, a large
    // file with only 450 lines, and a small file with 2000 lines all stay
    // un-chunked.
    for (name, expected_lines) in [
        ("lines499.txt", 500),
        ("lines500-nonl.txt", 500),
        ("large450.txt", 451),
        ("smallmany.txt", 2001),
    ] {
        let (_, _, html) = page(&app, &format!("/{name}")).await;
        assert!(
            !html.contains("source-chunked"),
            "{name} must not be chunked"
        );
        assert!(!html.contains("source-chunk"), "{name}");
        assert!(!html.contains("文件较大"), "{name}");
        assert!(
            html.contains("<a id=\"L1\" href=\"#L1\">1</a>"),
            "{name} keeps anchors"
        );
        assert_eq!(
            meta_labels(&html)[3],
            format!("{expected_lines} 行"),
            "{name}"
        );
        assert_eq!(
            count_occurrences(&html, "<a id=\"L"),
            expected_lines,
            "{name}"
        );
    }

    // Size threshold is strict: exactly 256 KiB stays un-chunked; one byte more
    // with >500 lines becomes chunked.
    let (_, _, at_limit) = page(&app, "/exact256k.txt").await;
    assert!(
        !at_limit.contains("source-chunked"),
        "256 KiB exactly is not chunked"
    );
    assert!(at_limit.contains("<a id=\"L1\" href=\"#L1\">1</a>"));
    assert_eq!(meta_labels(&at_limit)[3], "513 行");

    let (_, _, over_limit) = page(&app, "/exact256k-plus.txt").await;
    assert!(over_limit.contains("class=\"source-wrap source-chunked\""));
    assert_eq!(
        chunk_start_rows(&chunk_tags(&over_limit)),
        [(1, 500), (501, 13)]
    );
    assert!(over_limit.contains("data-source-lines=\"513\""));
    assert!(!over_limit.contains("<a id=\"L"));
}

#[tokio::test]
async fn soft_wrap_boundary_and_lite_suppression() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let write = |name: &str, content: String| {
        std::fs::write(root.join(name), content).unwrap();
    };
    write("exact4096.txt", format!("{}\n", "y".repeat(4096)));
    write("exact4097.txt", format!("{}\n", "y".repeat(4097)));
    write("unicode4096.txt", format!("{}\n", "é".repeat(4096)));
    write("unicode4097.txt", format!("{}\n", "é".repeat(4097)));

    // A chunked file that also contains a >4096-character line: data-soft-wrap
    // and source-chunked are independent.
    let mut chunked_long = format!("{}\n", "z".repeat(5000));
    chunked_long.push_str(&numbered_lines(600, 500));
    write("chunked-long.txt", chunked_long);

    let app = router(state(root));
    for (name, soft) in [
        ("exact4096.txt", false),
        ("exact4097.txt", true),
        ("unicode4096.txt", false),
        ("unicode4097.txt", true),
    ] {
        let (_, _, html) = page(&app, &format!("/{name}")).await;
        let wrap = source_wrap_tag(&html);
        assert_eq!(
            wrap.contains("data-soft-wrap=\"1\""),
            soft,
            "{name}: {wrap}"
        );
        assert!(wrap.contains("class=\"source-wrap\""), "{name}");
        assert!(!html.contains("data-source-lite"), "{name}");
    }

    let (_, _, chunked) = page(&app, "/chunked-long.txt").await;
    let wrap = source_wrap_tag(&chunked);
    assert!(wrap.contains("source-chunked"), "{wrap}");
    assert!(wrap.contains("data-soft-wrap=\"1\""), "{wrap}");
    assert!(!wrap.contains("data-source-lite"));
    assert!(chunked.contains("已分块加载完整内容"));

    // Lightweight mode never enables soft wrap, even for a huge line.
    let lite_app = router(state_with(root, 64));
    let (_, _, lite) = page(&lite_app, "/exact4097.txt").await;
    let wrap = source_wrap_tag(&lite);
    assert!(wrap.contains("data-source-lite=\"1\""), "{wrap}");
    assert!(!wrap.contains("data-soft-wrap"), "{wrap}");
    assert!(lite.contains("data-source-lite=\"1\""));

    let (_, _, lite_chunked) = page(&lite_app, "/chunked-long.txt").await;
    let wrap = source_wrap_tag(&lite_chunked);
    assert!(wrap.contains("source-chunked"), "{wrap}");
    assert!(wrap.contains("data-source-lite=\"1\""), "{wrap}");
    assert!(!wrap.contains("data-soft-wrap"), "{wrap}");
    assert!(lite_chunked.contains("已分块加载完整内容"));
}

#[test]
fn client_assets_pin_content_visibility_lazy_highlight_and_soft_wrap_contracts() {
    // content-visibility is gated behind @supports with matching intrinsic
    // sizing so browsers without the longhands render every chunk.
    let supports = BASE_CSS
        .find("@supports (contain-intrinsic-width: none) and (contain-intrinsic-height: 1px)")
        .expect("content-visibility @supports gate");
    let gate = &BASE_CSS[supports..];
    let block_end = gate.find("\n}\n").expect("end of @supports block");
    let block = &gate[..block_end];
    assert!(block.contains("content-visibility: auto;"), "{block}");
    assert!(block.contains("contain-intrinsic-width: none;"), "{block}");
    assert!(
        block.contains("contain-intrinsic-height: calc(var(--rows) * 21px + 28px);"),
        "{block}"
    );
    // Print restores normal layout.
    assert!(
        SHELL_CSS.contains("@media print")
            && SHELL_CSS.contains(".source-chunk { content-visibility: visible; }"),
        "print must make chunks visible"
    );
    // Soft-wrap layout uses per-line blocks and normal wrapping.
    for needle in [
        ".source-wrap[data-soft-wrap=\"1\"] .source .code code,",
        ".source-wrap[data-soft-wrap=\"1\"] .source-chunk .code code { white-space: normal; }",
        ".source-wrap[data-soft-wrap=\"1\"] .source-text-line {",
        "display: block; min-height: 21px; white-space: pre-wrap; overflow-wrap: anywhere;",
    ] {
        assert!(BASE_CSS.contains(needle), "base.css missing {needle:?}");
    }

    // Source island: proximity-based lazy chunks, one chunk per idle round,
    // lazy gutter anchors and Worker fallback marker.
    for needle in [
        "const CHUNK_MARGIN = 1500;",
        "const MAX_HIGHLIGHT_CHARS = 256 * 1024;",
        "requestIdleCallback",
        "const chunk = highlightQueue.shift();",
        "if (highlightQueue.length > 0) scheduleHighlight();",
        "chunk.dataset.highlightReady = \"1\";",
        "code.dataset.highlightSkipped = \"1\";",
        "highlightMarkdownLines",
        "anchor.id = `L${line}`;",
        "chunk.dataset.gutterReady = \"1\";",
        "function ensureGutter(chunk: HTMLElement): void",
        "function goHash(): void",
        "scrollAnchorIntoView",
        "if (window.location.hash) goHash();",
    ] {
        assert!(SOURCE_TS.contains(needle), "source.ts missing {needle:?}");
    }
    // The highlight queue is serialized through a single Worker with a 3s
    // timeout; a timed-out or errored worker resolves null (plain fallback).
    for needle in [
        "const WORKER_TIMEOUT = 3000;",
        "current.terminate();",
        "job.resolve(null);",
        "done.resolve(null);",
        "created.terminate();",
    ] {
        assert!(
            WORKER_TS.contains(needle),
            "worker-highlight.ts missing {needle:?}"
        );
    }
    // Soft wrap splits highlighted HTML at newlines while reopening spans,
    // syncs gutter heights and re-runs the hash target overlay.
    for needle in [
        "function splitHighlightedLines(html: string): string[]",
        "class=\"source-text-line\"",
        "function syncSoftGutter(code: HTMLElement): boolean",
        "window.dispatchEvent(new Event(\"hashchange\"))",
        "attributeFilter: [\"hidden\"]",
    ] {
        assert!(
            SOFT_WRAP_TS.contains(needle),
            "source-softwrap.ts missing {needle:?}"
        );
    }
}
