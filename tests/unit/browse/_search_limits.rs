// BRW-10 limits/chunking tests: included by tests/unit/browse/search.rs inside
// mod brw_10_global_search. Covers the removed query/file/line/snippet limits:
// >100-char queries, >2 MiB files (match after the old 2 MiB cap, a single
// >2 MiB line), UTF-16/GBK large files, chunk-boundary multibyte/CRLF/UTF-16
// surrogate handling, streaming every matched line without a per-file cap,
// --max-preview locate/href behaviour and empty/newline-only files.

fn utf16le_units(units: &[u16]) -> Vec<u8> {
    let mut bytes = vec![0xFF, 0xFE];
    for unit in units {
        bytes.extend_from_slice(&unit.to_le_bytes());
    }
    bytes
}

#[tokio::test]
async fn matched_lines_are_all_streamed_without_a_per_file_cap() {
    let fixture = Fixture::new("root");
    let body = (1..=205)
        .map(|index| format!("needle line {index}"))
        .collect::<Vec<_>>()
        .join("\n")
        + "\n";
    fixture.write("many.txt", &body);
    let root = canonical(fixture.root());

    let (lines, progress, summary) = content_scan(&root, "needle");
    assert_eq!(lines.len(), 205, "no 200-line cap");
    assert_eq!(
        lines.iter().map(|line| line.line).collect::<Vec<_>>(),
        (1..=205).collect::<Vec<_>>()
    );
    assert_eq!(lines.first().expect("first").text, "needle line 1");
    assert_eq!(lines.last().expect("last").text, "needle line 205");
    assert_eq!(
        (
            lines.first().expect("first").match_start,
            lines.first().expect("first").match_end
        ),
        (0, 6)
    );
    assert!(
        lines
            .iter()
            .all(|line| line.path == "many.txt" && line.locate)
    );
    assert!(progress.is_empty());
    assert!(summary.complete);
    assert_eq!(summary.scanned_files, 1);

    // HTTP: 205 line hit events (no file group, no truncation) plus done.
    let router = search_app(fixture.root());
    let reply = get(&router, &scoped_uri("content", "needle")).await;
    let stream = stream_events(&reply);
    let counts = assert_stream_contract(&stream);
    assert_eq!(counts.hits, 205);
    assert_eq!(counts.scanned_files, 1);
    assert_eq!(
        stream_line_numbers(&stream, "many.txt"),
        (1..=205).collect::<Vec<_>>()
    );
    let last = stream_line_items(&stream, "many.txt")
        .last()
        .copied()
        .expect("last line event");
    assert_eq!(last["line"], 205);
    assert_eq!(last["text"], "needle line 205");
    assert_eq!(last["href"], "/many.txt#L205C1-6");
}

#[tokio::test]
async fn queries_longer_than_one_hundred_chars_are_accepted_and_matched() {
    let fixture = Fixture::new("root");
    let query = "q".repeat(150);
    fixture.write("long-query.txt", &format!("{query} tail\nno match\n"));
    let router = search_app(fixture.root());

    // Content scope: the 150-char query matches the full physical line.
    let reply = get(&router, &scoped_uri("content", &query)).await;
    assert_eq!(reply.status, StatusCode::OK);
    let stream = stream_events(&reply);
    let counts = assert_stream_contract(&stream);
    assert_eq!(counts.hits, 1);
    let item = stream_item(&stream, "long-query.txt");
    assert_eq!(item["kind"], "line");
    assert_eq!(item["line"], 1);
    assert_eq!(item["text"], format!("{query} tail"));
    assert_eq!(item["href"], "/long-query.txt#L1C1-150");
    assert_eq!(item["locate"], true);

    // Name scope: the same long query does not match the file name.
    let reply = get(&router, &scoped_uri("name", &query)).await;
    let counts = assert_stream_contract(&stream_events(&reply));
    assert_eq!(counts.hits, 0);

    // A >100-char query that does match a name is a normal name hit.
    let name = "n".repeat(120);
    let name_file = format!("{name}.txt");
    fixture.write(&name_file, "body\n");
    let reply = get(&router, &scoped_uri("name", &name)).await;
    let stream = stream_events(&reply);
    let counts = assert_stream_contract(&stream);
    assert_eq!(counts.hits, 1);
    let item = stream_item(&stream, &name_file);
    assert_eq!(item["kind"], "file");
    assert_eq!(item["href"], "/");
    assert_eq!(item["pathMatch"], true);
}

#[tokio::test]
async fn files_over_two_mib_are_streamed_in_chunks_and_matched_after_the_old_limit() {
    let fixture = Fixture::new("root");
    let two_mib = 2 * 1024 * 1024;
    // The match is on a later line, after more than 2 MiB of earlier text.
    let late = format!("{}\nneedle over two mib\n", "a".repeat(two_mib));
    fixture.write("late.txt", &late);
    // A single line longer than 2 MiB with the match in the middle; nothing
    // is truncated.
    let long = format!("{}needle{}", "x".repeat(two_mib), "y".repeat(32));
    fixture.write("long-line.txt", &long);
    for name in ["late.txt", "long-line.txt"] {
        assert!(
            std::fs::metadata(fixture.path(name)).expect("metadata").len() > two_mib as u64,
            "{name} must exceed the removed 2 MiB limit"
        );
    }
    let root = canonical(fixture.root());

    let (lines, progress, summary) = content_scan(&root, "needle");
    assert!(summary.complete);
    assert!(progress.is_empty());
    assert_eq!(summary.scanned_files, 2);
    assert_eq!(lines.len(), 2);
    let late_hit = lines
        .iter()
        .find(|line| line.path == "late.txt")
        .expect("late hit");
    assert_eq!(late_hit.line, 2);
    assert_eq!(late_hit.text, "needle over two mib");
    assert_eq!((late_hit.match_start, late_hit.match_end), (0, 6));
    assert!(late_hit.locate);
    let long_hit = lines
        .iter()
        .find(|line| line.path == "long-line.txt")
        .expect("long hit");
    assert_eq!(long_hit.line, 1);
    assert_eq!(long_hit.text, long);
    assert_eq!(long_hit.text.chars().count(), two_mib + 38);
    assert_eq!(
        (long_hit.match_start, long_hit.match_end),
        (two_mib, two_mib + 6)
    );
    assert!(long_hit.locate);

    // HTTP: the href keeps the 1-based char column beyond 2 MiB and the item
    // text is the complete physical line.
    let router = search_app(fixture.root());
    let reply = get(&router, &scoped_uri("content", "needle")).await;
    let stream = stream_events(&reply);
    let counts = assert_stream_contract(&stream);
    assert_eq!(counts.hits, 2);
    assert_eq!(counts.scanned_files, 2);
    let late_item = stream_item(&stream, "late.txt");
    assert_eq!(late_item["line"], 2);
    assert_eq!(late_item["href"], "/late.txt#L2C1-6");
    assert_eq!(late_item["locate"], true);
    let long_item = stream_item(&stream, "long-line.txt");
    assert_eq!(long_item["line"], 1);
    assert_eq!(
        long_item["href"],
        format!("/long-line.txt#L1C{}-{}", two_mib + 1, two_mib + 6)
    );
    assert_eq!(
        long_item["text"].as_str().expect("text").len(),
        two_mib + 38
    );
    assert_eq!(long_item["locate"], true);
}

// PART2_MARKER
#[tokio::test]
async fn chunk_boundaries_preserve_multibyte_crlf_and_utf16_surrogates() {
    let fixture = Fixture::new("root");
    // READ_CHUNK = 64 KiB = 65536 bytes. The first chunk ends in the middle of
    // a UTF-8 multibyte char.
    let multibyte = format!("{}中needle\n", "a".repeat(65535));
    fixture.write("multibyte.txt", &multibyte);
    // The CR of CRLF ends the first chunk; the LF starts the second.
    let crlf_boundary = format!("{}\r\nneedle\r\n", "a".repeat(65535));
    fixture.write_bytes("crlf-boundary.txt", crlf_boundary.as_bytes());
    // A UTF-16 surrogate pair (the 4-byte emoji) straddles the first chunk:
    // BOM (2 bytes) + 32766 ASCII units (65532 bytes) = 65534 bytes before it.
    let mut units: Vec<u16> = std::iter::repeat_n('a' as u16, 32766).collect();
    units.extend("😀".encode_utf16());
    units.extend("needle".encode_utf16());
    fixture.write_bytes("utf16-surrogate.txt", &utf16le_units(&units));
    // UTF-16BE with BOM decodes through the same streaming path.
    let mut be = vec![0xFE, 0xFF];
    for unit in "be_needle 文本".encode_utf16() {
        be.extend_from_slice(&unit.to_be_bytes());
    }
    be.extend_from_slice(&('\n' as u16).to_be_bytes());
    fixture.write_bytes("utf16-be.txt", &be);
    let root = canonical(fixture.root());

    let (lines, _, summary) = content_scan(&root, "needle");
    assert!(summary.complete);
    assert_eq!(summary.scanned_files, 4);
    let find = |path: &str| {
        lines
            .iter()
            .find(|line| line.path == path)
            .unwrap_or_else(|| panic!("missing {path}: {:?}", line_paths(&lines)))
    };
    let multi = find("multibyte.txt");
    assert_eq!(multi.line, 1);
    assert_eq!(multi.text, format!("{}中needle", "a".repeat(65535)));
    assert_eq!((multi.match_start, multi.match_end), (65536, 65542));
    let crlf = find("crlf-boundary.txt");
    assert_eq!(crlf.line, 2);
    assert_eq!(crlf.text, "needle");
    assert_eq!((crlf.match_start, crlf.match_end), (0, 6));
    let surrogate = find("utf16-surrogate.txt");
    assert_eq!(surrogate.line, 1);
    assert_eq!(surrogate.text, format!("{}😀needle", "a".repeat(32766)));
    assert_eq!((surrogate.match_start, surrogate.match_end), (32767, 32773));
    let be_hit = find("utf16-be.txt");
    assert_eq!(be_hit.line, 1);
    assert_eq!(be_hit.text, "be_needle 文本");
    assert_eq!((be_hit.match_start, be_hit.match_end), (3, 9));

    // HTTP hrefs use 1-based inclusive char columns across those boundaries.
    let router = search_app(fixture.root());
    let reply = get(&router, &scoped_uri("content", "needle")).await;
    let stream = stream_events(&reply);
    let counts = assert_stream_contract(&stream);
    assert_eq!(counts.hits, 4);
    assert_eq!(
        stream_item(&stream, "multibyte.txt")["href"],
        "/multibyte.txt#L1C65537-65542"
    );
    assert_eq!(
        stream_item(&stream, "crlf-boundary.txt")["href"],
        "/crlf-boundary.txt#L2C1-6"
    );
    assert_eq!(
        stream_item(&stream, "utf16-surrogate.txt")["href"],
        "/utf16-surrogate.txt#L1C32768-32773"
    );
    assert_eq!(
        stream_item(&stream, "utf16-be.txt")["href"],
        "/utf16-be.txt#L1C4-9"
    );
}

#[test]
fn large_utf16_and_gbk_files_keep_encoding_detection_past_two_mib() {
    let fixture = Fixture::new("root");
    let two_mib = 2 * 1024 * 1024;
    // UTF-16LE with BOM: the match is on line 2, past 2 MiB of UTF-16 bytes.
    let utf16_text = format!("{}\nneedle_utf16_late 文本\n", "a".repeat(1_100_000));
    fixture.write_bytes("utf16-big.txt", &utf16le(&utf16_text));
    // GBK: 180,000 Chinese lines (2.16 MB) with the match on line 180,001; the
    // first 64 KiB window already contains non-ASCII bytes for the one-time
    // chardetng detection.
    let gbk_text = format!(
        "{}needle_gbk_late 后段命中\r\n",
        "中文内容行\r\n".repeat(180_000)
    );
    fixture.write_bytes("gbk-big.txt", &GBK.encode(&gbk_text).0);
    for name in ["utf16-big.txt", "gbk-big.txt"] {
        assert!(
            std::fs::metadata(fixture.path(name)).expect("metadata").len() > two_mib as u64,
            "{name} must exceed the removed 2 MiB limit"
        );
    }
    let root = canonical(fixture.root());

    let (utf16_hits, _, utf16_summary) = content_scan(&root, "needle_utf16_late");
    assert!(utf16_summary.complete);
    assert_eq!(utf16_hits.len(), 1, "{:?}", line_paths(&utf16_hits));
    assert_eq!(utf16_hits[0].path, "utf16-big.txt");
    assert_eq!(utf16_hits[0].line, 2);
    assert_eq!(utf16_hits[0].text, "needle_utf16_late 文本");
    assert_eq!((utf16_hits[0].match_start, utf16_hits[0].match_end), (0, 17));
    let (utf16_cn, _, _) = content_scan(&root, "文本");
    assert_eq!(utf16_cn.len(), 1);
    assert_eq!(utf16_cn[0].path, "utf16-big.txt");

    let (gbk_hits, _, gbk_summary) = content_scan(&root, "后段命中");
    assert!(gbk_summary.complete);
    assert_eq!(gbk_hits.len(), 1, "{:?}", line_paths(&gbk_hits));
    assert_eq!(gbk_hits[0].path, "gbk-big.txt");
    assert_eq!(gbk_hits[0].line, 180_001);
    assert_eq!(gbk_hits[0].text, "needle_gbk_late 后段命中");
    assert_eq!((gbk_hits[0].match_start, gbk_hits[0].match_end), (16, 20));
    let (gbk_ascii, _, _) = content_scan(&root, "needle_gbk_late");
    assert_eq!(gbk_ascii.len(), 1);
    assert_eq!(gbk_ascii[0].line, 180_001);
}

// PART2B_MARKER
#[tokio::test]
async fn over_max_preview_content_lines_link_to_the_plain_file_page_without_locating() {
    let fixture = Fixture::new("root");
    fixture.write(
        "large.md",
        "# Big\n\nneedle in big markdown\n\npadding padding padding padding padding\n",
    );
    fixture.write(
        "large.html",
        "<!doctype html>\n<p>needle in big html</p>\n<!-- padding padding padding -->\n",
    );
    fixture.write(
        "large.txt",
        "needle in big text\nxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx\n",
    );
    fixture.write("small.md", "# Small\n\nneedle in small markdown\n");
    fixture.write("small.txt", "needle in small text\n");
    // Exactly at the threshold: size > max_preview is false, so it locates.
    fixture.write("equal.txt", &format!("needle in equal {}", "x".repeat(24)));
    assert_eq!(
        std::fs::metadata(fixture.path("equal.txt"))
            .expect("metadata")
            .len(),
        40
    );
    let root = canonical(fixture.root());

    // Scan layer: locate follows max_preview > 0 && size > max_preview.
    let (lines, _, _) = content_scan_with_preview(&root, "needle", 40);
    let locate = |path: &str| {
        lines
            .iter()
            .find(|line| line.path == path)
            .unwrap_or_else(|| panic!("missing {path}"))
            .locate
    };
    assert!(!locate("large.md"));
    assert!(!locate("large.html"));
    assert!(!locate("large.txt"));
    assert!(locate("small.md"));
    assert!(locate("small.txt"));
    assert!(locate("equal.txt"));
    let (unlimited, _, _) = content_scan(&root, "needle");
    assert!(
        unlimited.iter().all(|line| line.locate),
        "max-preview=0 means unlimited, so every line locates"
    );

    let router = search_app_with_max_preview(fixture.root(), 40);
    let reply = get(&router, &scoped_uri("content", "needle")).await;
    let stream = stream_events(&reply);
    let counts = assert_stream_contract(&stream);
    assert_eq!(counts.hits, 6);
    for (path, line, text, href, locate) in [
        ("large.md", 3, "needle in big markdown", "/large.md", false),
        (
            "large.html",
            2,
            "<p>needle in big html</p>",
            "/large.html",
            false,
        ),
        ("large.txt", 1, "needle in big text", "/large.txt", false),
        (
            "small.md",
            3,
            "needle in small markdown",
            "/small.md?raw=1#L3C1-6",
            true,
        ),
        ("small.txt", 1, "needle in small text", "/small.txt#L1C1-6", true),
        (
            "equal.txt",
            1,
            "needle in equal xxxxxxxxxxxxxxxxxxxxxxxx",
            "/equal.txt#L1C1-6",
            true,
        ),
    ] {
        let item = stream_item(&stream, path);
        assert_eq!(item["kind"], "line", "{path}");
        assert_eq!(item["line"], line, "{path}");
        assert_eq!(item["text"], text, "{path}");
        assert_eq!(item["href"], href, "{path}");
        assert_eq!(item["locate"], locate, "{path}");
    }
    // Oversized hrefs carry neither ?raw=1 nor #L and equal the plain page URL.
    for path in ["large.md", "large.html", "large.txt"] {
        let href = stream_item(&stream, path)["href"].as_str().expect("href");
        assert_eq!(href, format!("/{path}"));
        assert!(!href.contains("?raw=1"));
        assert!(!href.contains('#'));
    }

    // max-preview=0 (the default) locates every line with the source anchor.
    let unlimited_router = search_app(fixture.root());
    let reply = get(&unlimited_router, &scoped_uri("content", "needle")).await;
    let stream = stream_events(&reply);
    assert_eq!(
        stream_item(&stream, "large.md")["href"],
        "/large.md?raw=1#L3C1-6"
    );
    assert_eq!(stream_item(&stream, "large.md")["locate"], true);
    assert_eq!(
        stream_item(&stream, "large.html")["href"],
        "/large.html?raw=1#L2C4-9"
    );
    assert_eq!(stream_item(&stream, "large.txt")["href"], "/large.txt#L1C1-6");
    assert_eq!(stream_item(&stream, "large.txt")["locate"], true);

    // The name scope is unaffected by max-preview: parent-directory rows.
    let reply = get(&router, &scoped_uri("name", "large")).await;
    let stream = stream_events(&reply);
    let counts = assert_stream_contract(&stream);
    assert_eq!(counts.hits, 3);
    for path in ["large.md", "large.html", "large.txt"] {
        let item = stream_item(&stream, path);
        assert_eq!(item["kind"], "file");
        assert_eq!(item["href"], "/");
        assert_eq!(item["pathMatch"], true);
        assert_eq!(item["lineCount"], 0);
        assert_eq!(item["lines"], serde_json::json!([]));
    }
}

#[test]
fn empty_newline_only_and_unterminated_files_keep_physical_line_numbers() {
    let fixture = Fixture::new("root");
    fixture.write("empty.txt", "");
    fixture.write("newlines.txt", "\n\n\n");
    fixture.write("crlf-only.txt", "\r\n\r\n");
    fixture.write("noeol.txt", "noeol_needle");
    fixture.write("crlf.txt", "first\r\nneedle-crlf\r\nlast\r\n");
    let root = canonical(fixture.root());

    let (lines, _, summary) = content_scan(&root, "needle");
    assert!(summary.complete);
    assert_eq!(summary.scanned_files, 5);
    assert_eq!(line_paths(&lines), vec!["crlf.txt", "noeol.txt"]);
    let crlf = lines
        .iter()
        .find(|line| line.path == "crlf.txt")
        .expect("crlf hit");
    assert_eq!(crlf.line, 2);
    assert_eq!(crlf.text, "needle-crlf");
    assert_eq!((crlf.match_start, crlf.match_end), (0, 6));
    let noeol = lines
        .iter()
        .find(|line| line.path == "noeol.txt")
        .expect("noeol hit");
    assert_eq!(noeol.line, 1);
    assert_eq!(noeol.text, "noeol_needle");
    assert_eq!((noeol.match_start, noeol.match_end), (6, 12));
    // Empty, newline-only and CRLF-only files never match a non-empty query.
    for query in ["empty", "newlines", "crlf-only"] {
        assert!(
            content_scan(&root, query).0.is_empty(),
            "{query} must not match file content"
        );
    }
    let (first, _, _) = content_scan(&root, "first");
    assert_eq!(first.len(), 1);
    assert_eq!(first[0].path, "crlf.txt");
    assert_eq!(first[0].line, 1);
    assert_eq!(first[0].text, "first");
}

#[test]
fn large_utf32_bom_files_are_still_skipped_but_counted() {
    let fixture = Fixture::new("root");
    let mut bytes = utf32le("needle_utf32_late\n");
    bytes.extend(std::iter::repeat_n(0u8, 2 * 1024 * 1024));
    fixture.write_bytes("utf32-big.txt", &bytes);
    let root = canonical(fixture.root());
    let (lines, _, summary) = content_scan(&root, "needle_utf32_late");
    assert!(
        lines.is_empty(),
        "UTF-32 BOM content is skipped: {:?}",
        line_paths(&lines)
    );
    assert!(summary.complete);
    assert_eq!(summary.scanned_files, 1);
    let (names, _, _) = name_scan(&root, "utf32-big");
    assert_eq!(hit_paths(&names), vec!["utf32-big.txt"]);
}
