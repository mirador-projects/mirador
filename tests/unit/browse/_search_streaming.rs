// BRW-10 streaming tests: included by tests/unit/browse/search.rs inside
// mod brw_10_global_search, so the module path stays
// unit_browse::search::brw_10_global_search and the shared helpers/imports of
// search.rs (and common.rs) are in scope. Covers NDJSON event order and
// done fields, progress heartbeats, sink/client stop conditions, the absence
// of pagination/cursor/budget limits (5,100 files complete, one line hit per
// file), default scope and scope=all rejection, ignored cursor, and a real
// chunked TCP stream whose client aborts mid-response.

use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt};

async fn read_http_head<R: tokio::io::AsyncBufRead + Unpin>(reader: &mut R) -> String {
    let mut head = String::new();
    loop {
        let mut line = String::new();
        let bytes = reader.read_line(&mut line).await.expect("read head line");
        assert!(bytes > 0, "connection closed before the headers completed");
        head.push_str(&line);
        if line == "\r\n" {
            return head;
        }
    }
}

async fn read_chunked_line<R: tokio::io::AsyncBufRead + Unpin>(reader: &mut R) -> String {
    loop {
        let mut size_line = String::new();
        let bytes = reader
            .read_line(&mut size_line)
            .await
            .expect("read chunk size");
        assert!(bytes > 0, "stream closed before an event arrived");
        let size = usize::from_str_radix(size_line.trim(), 16).expect("hex chunk size");
        assert_ne!(size, 0, "stream ended without an event");
        let mut chunk = vec![0u8; size];
        reader.read_exact(&mut chunk).await.expect("read chunk");
        let mut terminator = [0u8; 2];
        reader
            .read_exact(&mut terminator)
            .await
            .expect("read chunk terminator");
        let text = String::from_utf8(chunk).expect("utf-8 chunk");
        if let Some(line) = text.lines().next() {
            return line.to_string();
        }
    }
}

async fn read_chunked_events<R: tokio::io::AsyncBufRead + Unpin>(
    reader: &mut R,
) -> Vec<serde_json::Value> {
    let mut lines = Vec::new();
    loop {
        let mut size_line = String::new();
        let bytes = reader
            .read_line(&mut size_line)
            .await
            .expect("read chunk size");
        assert!(bytes > 0, "stream closed before the terminal chunk");
        let size = usize::from_str_radix(size_line.trim(), 16).expect("hex chunk size");
        if size == 0 {
            let mut terminator = [0u8; 2];
            reader
                .read_exact(&mut terminator)
                .await
                .expect("terminal chunk terminator");
            break;
        }
        let mut chunk = vec![0u8; size];
        reader.read_exact(&mut chunk).await.expect("read chunk");
        let mut terminator = [0u8; 2];
        reader
            .read_exact(&mut terminator)
            .await
            .expect("read chunk terminator");
        lines.extend(
            String::from_utf8(chunk)
                .expect("utf-8 chunk")
                .lines()
                .map(str::to_string),
        );
    }
    lines
        .iter()
        .map(|line| {
            serde_json::from_str(line)
                .unwrap_or_else(|error| panic!("invalid NDJSON line ({error}): {line}"))
        })
        .collect()
}

#[tokio::test]
async fn stream_events_are_ordered_hit_progress_done_with_summary_fields() {
    let fixture = Fixture::new("root");
    for index in 0..500 {
        fixture.write(&format!("needle-{index:03}.txt"), "needle\n");
    }
    let router = search_app(fixture.root());

    let content_reply = get(&router, &scoped_uri("content", "needle")).await;
    let content_events = stream_events(&content_reply);
    let counts = assert_stream_contract(&content_events);
    assert_eq!(counts.hits, 500);
    assert_eq!(counts.progress, vec![500]);
    assert_eq!(counts.scanned_files, 500);
    assert!(counts.took_ms < 60_000, "tookMs={}", counts.took_ms);
    assert_eq!(content_events.len(), 502, "500 line hits + 1 progress + done");
    assert_eq!(content_events[0]["type"], "hit");
    assert_eq!(content_events[0]["item"]["path"], "needle-000.txt");
    assert_eq!(content_events[0]["item"]["kind"], "line");
    // The 500th ordinary file is counted (heartbeat) before its content is
    // read, so its line hit follows the progress event.
    assert_eq!(content_events[499]["type"], "progress");
    assert_eq!(content_events[499]["scannedFiles"], 500);
    assert_eq!(content_events[500]["type"], "hit");
    assert_eq!(content_events[500]["item"]["path"], "needle-499.txt");
    assert_eq!(content_events[501]["type"], "done");
    let mut seen_hits = 0usize;
    for event in &content_events {
        match event["type"].as_str() {
            Some("hit") => {
                seen_hits += 1;
                let item = &event["item"];
                assert_eq!(item["kind"], "line");
                assert_eq!(item["line"], 1);
                assert_eq!(item["text"], "needle");
                assert_eq!(item["locate"], true);
                let path = item["path"].as_str().expect("path");
                assert_eq!(item["href"], format!("/{path}#L1C1-6"));
            }
            Some("progress") => {
                assert_eq!(event["scannedFiles"], 500);
                assert_eq!(
                    seen_hits, 499,
                    "the heartbeat fires after counting the 500th file, before its hit"
                );
            }
            Some("done") => assert_eq!(seen_hits, 500),
            other => panic!("unexpected stream event type: {other:?}"),
        }
    }
    for forbidden in [
        "hasMore",
        "nextCursor",
        "invalid_cursor",
        "\"items\"",
        "\"partial\"",
        "\"stop\":\"results\"",
        "\"stop\":\"files\"",
        "\"stop\":\"time\"",
    ] {
        assert!(
            !content_reply.text().contains(forbidden),
            "content stream must not contain {forbidden}"
        );
    }

    let name_reply = get(&router, &scoped_uri("name", "needle")).await;
    let name_events = stream_events(&name_reply);
    let counts = assert_stream_contract(&name_events);
    assert_eq!(counts.hits, 500);
    assert_eq!(counts.progress, vec![500]);
    assert_eq!(counts.scanned_files, 500);
    assert_eq!(name_events.len(), 502);
    // The name scope walks the whole tree before ranking, so every heartbeat
    // comes before the hits.
    assert_eq!(name_events[0]["type"], "progress");
    assert_eq!(name_events[0]["scannedFiles"], 500);
    assert_eq!(name_events[1]["type"], "hit");
    assert_eq!(name_events[1]["item"]["path"], "needle-000.txt");
    assert_eq!(name_events[500]["item"]["path"], "needle-499.txt");
    assert_eq!(name_events[501]["type"], "done");
    for event in &name_events {
        if event["type"] == "hit" {
            let item = &event["item"];
            assert_eq!(item["kind"], "file");
            assert_eq!(item["pathMatch"], true);
            assert_eq!(item["lineCount"], 0);
            assert_eq!(item["lines"], serde_json::json!([]));
            assert_eq!(item["href"], "/");
        }
    }
}

#[test]
fn progress_fires_every_five_hundred_files_and_sink_rejections_stop_the_scan() {
    // 499 ordinary files: no heartbeat, natural completion in both scopes.
    let under = Fixture::new("under");
    for index in 0..499 {
        under.write(&format!("needle-{index:03}.txt"), "needle\n");
    }
    let under_root = canonical(under.root());
    let (hits, progress, summary) = content_scan(&under_root, "needle");
    assert_eq!(hits.len(), 499);
    assert!(progress.is_empty(), "progress must not fire before 500 files");
    assert!(summary.complete);
    assert_eq!(summary.scanned_files, 499);
    let (hits, progress, summary) = name_scan(&under_root, "needle");
    assert_eq!(hits.len(), 499);
    assert!(progress.is_empty());
    assert!(summary.complete);
    assert_eq!(summary.scanned_files, 499);

    // 600 ordinary files; rejecting the 500-file heartbeat stops the scan right
    // there: the 500th file was counted but not read, so its hit is never
    // emitted and the remaining 100 files are never inspected.
    let over = Fixture::new("over");
    for index in 0..600 {
        over.write(&format!("needle-{index:03}.txt"), "needle\n");
    }
    let over_root = canonical(over.root());
    let mut content_sink = RecordingSink {
        reject_progress_at: Some(500),
        ..RecordingSink::default()
    };
    let content_summary = stream_content(&over_root, "needle", 0, &mut content_sink);
    assert_eq!(content_sink.progress, vec![500]);
    let content_lines = sink_lines(&content_sink);
    assert_eq!(content_lines.len(), 499);
    assert_eq!(
        content_lines.last().expect("last hit").path,
        "needle-498.txt"
    );
    assert!(!content_summary.complete);
    assert_eq!(content_summary.scanned_files, 500);

    let mut name_sink = RecordingSink {
        reject_progress_at: Some(500),
        ..RecordingSink::default()
    };
    let name_summary = stream_names(&over_root, "needle", &mut name_sink);
    assert_eq!(name_sink.progress, vec![500]);
    assert!(
        name_sink.hits.is_empty(),
        "a stopped name walk must not emit a partial ranking"
    );
    assert!(!name_summary.complete);
    assert_eq!(name_summary.scanned_files, 500);
}

#[test]
fn name_scope_ranks_globally_before_emitting_while_content_follows_walk_order() {
    let fixture = Fixture::new("root");
    fixture.write("Alpha-hit.txt", "no match here\n");
    fixture.write("B.txt", "hit\n");
    fixture.write("a/hit", "hit\n");
    fixture.write("a/z.txt", "hit\n");
    fixture.write("hit-x.txt", "hit\n");
    fixture.write("z-hit.txt", "no match here\n");
    let root = canonical(fixture.root());

    // Content: depth-first walk with each directory's children sorted by name,
    // so B.txt precedes a/... and a/hit precedes a/z.txt; one line hit each.
    let (content_hits, progress, summary) = content_scan(&root, "hit");
    assert!(progress.is_empty());
    assert!(summary.complete);
    assert_eq!(summary.scanned_files, 6);
    assert_eq!(
        line_paths(&content_hits),
        vec!["B.txt", "a/hit", "a/z.txt", "hit-x.txt"]
    );
    assert!(
        content_hits
            .iter()
            .all(|line| line.line == 1 && line.text == "hit" && line.locate)
    );

    // Name: global ranking (basename exact -> prefix -> substring, then depth,
    // then lowercased path) is emitted only after the whole walk finished.
    let (name_hits, name_progress, name_summary) = name_scan(&root, "hit");
    assert!(name_progress.is_empty());
    assert!(name_summary.complete);
    assert_eq!(name_summary.scanned_files, 6);
    assert_eq!(
        hit_paths(&name_hits),
        vec!["a/hit", "hit-x.txt", "Alpha-hit.txt", "z-hit.txt"]
    );
    assert!(
        name_hits
            .iter()
            .all(|hit| hit.kind == HitKind::File && hit.path_match)
    );
}

#[test]
fn sink_hit_rejections_and_stopped_flags_stop_both_scopes_immediately() {
    let fixture = Fixture::new("root");
    for name in ["needle-a.txt", "needle-b.txt", "needle-c.txt", "needle-d.txt"] {
        fixture.write(name, "needle\n");
    }
    let root = canonical(fixture.root());

    // Content: returning false from hit stops before the next file is read.
    let mut sink = RecordingSink {
        reject_hit_at: Some(2),
        ..RecordingSink::default()
    };
    let summary = stream_content(&root, "needle", 0, &mut sink);
    assert_eq!(
        line_paths(&sink_lines(&sink)),
        vec!["needle-a.txt", "needle-b.txt"]
    );
    assert!(sink.progress.is_empty());
    assert!(!summary.complete);
    assert_eq!(
        summary.scanned_files, 2,
        "needle-c.txt/needle-d.txt must not be inspected after the stop"
    );

    // Content: stopped() is checked at every walk entry and before every line,
    // so a closed client stops the scan even when hit returned true.
    let mut sink = RecordingSink {
        stopped_after_hits: Some(1),
        ..RecordingSink::default()
    };
    let summary = stream_content(&root, "needle", 0, &mut sink);
    assert_eq!(line_paths(&sink_lines(&sink)), vec!["needle-a.txt"]);
    assert!(!summary.complete);
    assert_eq!(summary.scanned_files, 1);

    // Content: a sink that is already stopped before the first entry.
    let mut sink = RecordingSink {
        stopped_from_start: true,
        ..RecordingSink::default()
    };
    let summary = stream_content(&root, "needle", 0, &mut sink);
    assert!(sink.hits.is_empty());
    assert!(!summary.complete);
    assert_eq!(summary.scanned_files, 0);

    // Content: a stop inside a multi-line file emits only the prefix of its
    // matched lines and never inspects the following file.
    let multi = Fixture::new("multi");
    let mut body = String::new();
    for index in 1..=10 {
        body.push_str(&format!("needle line {index}\n"));
    }
    multi.write("a-multi.txt", &body);
    multi.write("b-after.txt", "needle after\n");
    let multi_root = canonical(multi.root());
    let mut sink = RecordingSink {
        reject_hit_at: Some(3),
        ..RecordingSink::default()
    };
    let summary = stream_content(&multi_root, "needle", 0, &mut sink);
    let lines = sink_lines(&sink);
    assert_eq!(
        line_paths(&lines),
        vec!["a-multi.txt", "a-multi.txt", "a-multi.txt"]
    );
    assert_eq!(
        lines.iter().map(|line| line.line).collect::<Vec<_>>(),
        vec![1, 2, 3]
    );
    assert!(!summary.complete);
    assert_eq!(summary.scanned_files, 1);

    // Content: stopped() flipping between lines of one file stops at the next
    // line instead of finishing the file.
    let mut sink = RecordingSink {
        stopped_after_hits: Some(2),
        ..RecordingSink::default()
    };
    let summary = stream_content(&multi_root, "needle", 0, &mut sink);
    let lines = sink_lines(&sink);
    assert_eq!(
        lines.iter().map(|line| line.line).collect::<Vec<_>>(),
        vec![1, 2]
    );
    assert!(!summary.complete);
    assert_eq!(summary.scanned_files, 1);

    // Names: the whole walk runs before any ranking exists, so returning false
    // from the first hit stops the emission, not the walk.
    let mut sink = RecordingSink {
        reject_hit_at: Some(1),
        ..RecordingSink::default()
    };
    let summary = stream_names(&root, "needle", &mut sink);
    assert_eq!(hit_paths(&sink_entries(&sink)), vec!["needle-a.txt"]);
    assert!(!summary.complete);
    assert_eq!(
        summary.scanned_files, 4,
        "the name walk already inspected every ordinary file"
    );

    // Names: a stopped sink stops the walk at its next entry and emits no
    // partial ranking.
    let mut sink = RecordingSink {
        stopped_from_start: true,
        ..RecordingSink::default()
    };
    let summary = stream_names(&root, "needle", &mut sink);
    assert!(sink.hits.is_empty());
    assert!(!summary.complete);
    assert_eq!(summary.scanned_files, 0);

    // Names: stopped() flipping after the first emitted hit stops the rest.
    let mut sink = RecordingSink {
        stopped_after_hits: Some(1),
        ..RecordingSink::default()
    };
    let summary = stream_names(&root, "needle", &mut sink);
    assert_eq!(hit_paths(&sink_entries(&sink)), vec!["needle-a.txt"]);
    assert!(!summary.complete);
    assert_eq!(summary.scanned_files, 4);
}

#[test]
fn empty_or_blank_queries_stream_nothing_and_report_complete() {
    let fixture = Fixture::new("root");
    fixture.write("needle.txt", "needle\n");
    let root = canonical(fixture.root());
    for query in ["", "   ", "\t\n"] {
        let mut sink = RecordingSink::default();
        let summary = stream_content(&root, query, 0, &mut sink);
        assert!(sink.hits.is_empty(), "content query {query:?}");
        assert!(sink.progress.is_empty(), "content query {query:?}");
        assert!(summary.complete, "content query {query:?}");
        assert_eq!(summary.scanned_files, 0, "content query {query:?}");
        let mut sink = RecordingSink::default();
        let summary = stream_names(&root, query, &mut sink);
        assert!(sink.hits.is_empty(), "name query {query:?}");
        assert!(sink.progress.is_empty(), "name query {query:?}");
        assert!(summary.complete, "name query {query:?}");
        assert_eq!(summary.scanned_files, 0, "name query {query:?}");
    }
}

#[tokio::test]
async fn five_thousand_one_hundred_matching_files_complete_without_a_budget_stop() {
    let fixture = Fixture::new("root");
    for index in 0..5_100 {
        fixture.write(&format!("needle-{index:04}.txt"), "needle\n");
    }
    let root = canonical(fixture.root());
    let expected_progress: Vec<usize> = (1..=10)
        .map(|step| step * PROGRESS_EVERY_FILES)
        .collect();
    let expected_progress_u64: Vec<u64> = expected_progress
        .iter()
        .map(|value| *value as u64)
        .collect();

    // Scan layer: every file streams one line hit and is counted, ten
    // heartbeats, done.
    let (content_hits, content_progress, content_summary) = content_scan(&root, "needle");
    assert_eq!(content_hits.len(), 5_100);
    assert_eq!(content_progress, expected_progress);
    assert!(content_summary.complete);
    assert_eq!(content_summary.scanned_files, 5_100);
    assert_eq!(
        content_hits.first().expect("first").path,
        "needle-0000.txt"
    );
    assert_eq!(content_hits.last().expect("last").path, "needle-5099.txt");

    let (name_hits, name_progress, name_summary) = name_scan(&root, "needle");
    assert_eq!(name_hits.len(), 5_100);
    assert_eq!(name_progress, expected_progress);
    assert!(name_summary.complete);
    assert_eq!(name_summary.scanned_files, 5_100);
    assert_eq!(name_hits.first().expect("first").path, "needle-0000.txt");
    assert_eq!(name_hits.last().expect("last").path, "needle-5099.txt");

    // HTTP content scope: 5,100 line hit events and no automatic stop at 5,000.
    let router = search_app(fixture.root());
    let content_reply = get(&router, &scoped_uri("content", "needle")).await;
    let content_events = stream_events(&content_reply);
    let counts = assert_stream_contract(&content_events);
    assert_eq!(counts.hits, 5_100);
    assert_eq!(counts.progress, expected_progress_u64);
    assert_eq!(counts.scanned_files, 5_100);
    assert_eq!(
        content_events.len(),
        5_100 + 10 + 1,
        "all line hits, ten heartbeats and one done"
    );
    assert_eq!(content_events[0]["item"]["kind"], "line");
    assert_eq!(
        content_events[0]["item"]["href"],
        "/needle-0000.txt#L1C1-6"
    );
    assert_eq!(content_events.last().expect("last")["type"], "done");
    let mut seen_hits = 0u64;
    let mut seen_progress = 0usize;
    for event in &content_events {
        match event["type"].as_str() {
            Some("hit") => seen_hits += 1,
            Some("progress") => {
                assert_eq!(
                    seen_hits,
                    event["scannedFiles"].as_u64().expect("scanned") - 1
                );
                seen_progress += 1;
            }
            Some("done") => assert_eq!(seen_hits, 5_100),
            other => panic!("unexpected stream event type: {other:?}"),
        }
    }
    assert_eq!(seen_progress, 10);
    for forbidden in [
        "hasMore",
        "nextCursor",
        "invalid_cursor",
        "\"items\"",
        "\"partial\"",
    ] {
        assert!(
            !content_reply.text().contains(forbidden),
            "content stream must not contain {forbidden}"
        );
    }

    // HTTP name scope: all heartbeats first, then all 5,100 ranked hits, done.
    let name_reply = get(&router, &scoped_uri("name", "needle")).await;
    let name_events = stream_events(&name_reply);
    let counts = assert_stream_contract(&name_events);
    assert_eq!(counts.hits, 5_100);
    assert_eq!(counts.progress, expected_progress_u64);
    assert_eq!(counts.scanned_files, 5_100);
    assert_eq!(name_events.len(), 5_100 + 10 + 1);
    let progress_len = expected_progress_u64.len();
    assert_eq!(name_events[progress_len - 1]["type"], "progress");
    assert_eq!(name_events[progress_len]["type"], "hit");
    assert_eq!(name_events[progress_len]["item"]["path"], "needle-0000.txt");
    assert_eq!(name_events[name_events.len() - 1]["type"], "done");
    for forbidden in [
        "hasMore",
        "nextCursor",
        "invalid_cursor",
        "\"items\"",
        "\"partial\"",
    ] {
        assert!(
            !name_reply.text().contains(forbidden),
            "name stream must not contain {forbidden}"
        );
    }
}

#[tokio::test]
async fn scope_defaults_to_name_and_scope_all_or_unknown_is_invalid_scope() {
    let fixture = Fixture::new("root");
    fixture.write("hit-name.md", "nothing here\n");
    fixture.write("content-only.txt", "needle hit\n");
    fixture.write("both.txt", "hit\n");
    let router = search_app(fixture.root());

    // Absent scope means name: only the path match, no content lines and no
    // content-only files.
    let default_reply = get(&router, &search_uri("hit")).await;
    let default_stream = stream_events(&default_reply);
    let counts = assert_stream_contract(&default_stream);
    assert_eq!(stream_paths(&default_stream), vec!["hit-name.md"]);
    assert_eq!(counts.scanned_files, 3);
    let hit = stream_item(&default_stream, "hit-name.md");
    assert_eq!(hit["kind"], "file");
    assert_eq!(hit["href"], "/");
    assert_eq!(hit["pathMatch"], true);
    assert_eq!(hit["lineCount"], 0);
    assert_eq!(hit["lines"], serde_json::json!([]));
    let explicit_name = stream_events(&get(&router, &scoped_uri("name", "hit")).await);
    assert_eq!(stream_paths(&explicit_name), stream_paths(&default_stream));
    assert_eq!(assert_stream_contract(&explicit_name).scanned_files, 3);
    assert_eq!(explicit_name.last().expect("done")["type"], "done");

    // Content scope: one line hit per matched physical line, in walk order.
    let content_stream = stream_events(&get(&router, &scoped_uri("content", "hit")).await);
    let counts = assert_stream_contract(&content_stream);
    assert_eq!(
        stream_paths(&content_stream),
        vec!["both.txt", "content-only.txt"]
    );
    assert_eq!(counts.scanned_files, 3);
    let both = stream_item(&content_stream, "both.txt");
    assert_eq!(both["kind"], "line");
    assert_eq!(both["line"], 1);
    assert_eq!(both["text"], "hit");
    assert_eq!(both["href"], "/both.txt#L1C1-3");
    assert_eq!(both["locate"], true);
    let content_only = stream_item(&content_stream, "content-only.txt");
    assert_eq!(content_only["kind"], "line");
    assert_eq!(content_only["line"], 1);
    assert_eq!(content_only["text"], "needle hit");
    assert_eq!(content_only["href"], "/content-only.txt#L1C8-10");
    assert_eq!(content_only["locate"], true);
    assert!(
        stream_paths(&content_stream)
            .iter()
            .all(|path| path != "hit-name.md")
    );

    // scope=all (removed), empty and unknown values are JSON 400 invalid_scope.
    for uri in [
        "/_search?__mirador=search&q=hit&scope=all".to_string(),
        "/_search?__mirador=search&q=hit&scope=".to_string(),
        "/_search?__mirador=search&q=hit&scope=bad".to_string(),
        "/_search?__mirador=search&q=hit&scope=NAME".to_string(),
        "/_search?__mirador=search&q=hit&scope=%61ll".to_string(),
    ] {
        let reply = get(&router, &uri).await;
        assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{uri}");
        assert_json_headers(&reply);
        assert_eq!(
            reply.json(),
            serde_json::json!({ "error": "invalid_scope" }),
            "{uri}"
        );
        assert_ne!(reply.content_type(), NDJSON_CONTENT_TYPE, "{uri}");
        assert!(!reply.text().contains("content-only"), "{uri}");
    }
    // Malformed percent encoding stays the shared invalid_query error.
    for uri in [
        "/_search?__mirador=search&q=hit&scope=%ZZ",
        "/_search?__mirador=search&q=hit&scope=%E4",
    ] {
        let reply = get(&router, uri).await;
        assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{uri}");
        assert_json_headers(&reply);
        assert_eq!(
            reply.json(),
            serde_json::json!({ "error": "invalid_query" }),
            "{uri}"
        );
    }
    // Duplicate scope keeps the last value; %73cope is the same parameter.
    let duplicate = stream_events(
        &get(
            &router,
            "/_search?__mirador=search&q=hit&scope=name&scope=content",
        )
        .await,
    );
    assert_eq!(
        stream_paths(&duplicate),
        vec!["both.txt", "content-only.txt"]
    );
    let encoded = stream_events(
        &get(
            &router,
            "/_search?__mirador=search&q=hit&scope=name&%73cope=content",
        )
        .await,
    );
    assert_eq!(
        stream_paths(&encoded),
        vec!["both.txt", "content-only.txt"]
    );

    // HEAD mirrors the validation: invalid scope is JSON headers, empty body.
    for uri in [
        "/_search?__mirador=search&q=hit&scope=all",
        "/_search?__mirador=search&q=hit&scope=",
    ] {
        let reply = head(&router, uri).await;
        assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{uri}");
        assert_eq!(reply.header("content-type"), JSON_CONTENT_TYPE, "{uri}");
        assert_eq!(reply.header("cache-control"), "no-store", "{uri}");
        assert_eq!(reply.header("x-content-type-options"), "nosniff", "{uri}");
        assert_eq!(reply.header("content-length"), "0", "{uri}");
        assert!(reply.body.is_empty(), "{uri}");
    }
}

#[tokio::test]
async fn cursor_parameter_is_ignored_and_never_limits_or_paginates_the_stream() {
    let fixture = Fixture::new("root");
    for index in 0..55 {
        fixture.write(&format!("f{index:02}.txt"), "needle\n");
    }
    let router = search_app(fixture.root());

    let baseline_reply = get(&router, &scoped_uri("content", "needle")).await;
    let baseline = stream_events(&baseline_reply);
    let baseline_counts = assert_stream_contract(&baseline);
    assert_eq!(baseline_counts.hits, 55, "no 50-result page limit");
    assert_eq!(baseline_counts.scanned_files, 55);
    assert_eq!(baseline_counts.progress, Vec::<u64>::new());
    assert_eq!(baseline.last().expect("done")["type"], "done");
    let baseline_paths = stream_paths(&baseline);
    assert_eq!(baseline_paths.len(), 55);
    assert_eq!(baseline_paths.first().expect("first"), "f00.txt");
    assert_eq!(baseline_paths.last().expect("last"), "f54.txt");

    // A cursor parameter of any legacy shape is ignored: the same query still
    // streams every match from the start with no pagination fields.
    for extra in [
        "&cursor=",
        "&cursor=%20",
        "&cursor=v1.51.abcdef0123456789",
        "&cursor=v2.all.51.0000000000000000",
        "&cursor=v2.content.51.0000000000000000",
        "&cursor=v2.name.50.0000000000000000",
        "&cursor=v2.content.51.0000000000000000&cursor=v1.1.bbbbbbbbbbbbbbbb",
    ] {
        let reply = get(&router, &format!("{}{extra}", scoped_uri("content", "needle"))).await;
        let stream = stream_events(&reply);
        let counts = assert_stream_contract(&stream);
        assert_eq!(counts.hits, 55, "cursor {extra}");
        assert_eq!(counts.scanned_files, 55, "cursor {extra}");
        assert_eq!(
            stream_paths(&stream),
            baseline_paths,
            "cursor {extra} must not skip hits"
        );
        for forbidden in [
            "hasMore",
            "nextCursor",
            "invalid_cursor",
            "\"items\"",
            "\"partial\"",
        ] {
            assert!(
                !reply.text().contains(forbidden),
                "cursor {extra} leaked {forbidden}"
            );
        }
    }
    // The name scope ignores it too and still streams all 55 ranked matches.
    let name_reply = get(
        &router,
        &format!("{}&cursor=v2.name.50.0000000000000000", scoped_uri("name", "f")),
    )
    .await;
    let name_stream = stream_events(&name_reply);
    let counts = assert_stream_contract(&name_stream);
    assert_eq!(counts.hits, 55);
    assert_eq!(counts.scanned_files, 55);
    assert_eq!(name_stream.last().expect("done")["type"], "done");

    // URL-level encoding damage is still the shared invalid_query error.
    for extra in ["&cursor=%ZZ", "&cursor=%E4"] {
        let reply = get(&router, &format!("{}{extra}", scoped_uri("content", "needle"))).await;
        assert_eq!(reply.status, StatusCode::BAD_REQUEST, "cursor {extra}");
        assert_json_headers(&reply);
        assert_eq!(
            reply.json(),
            serde_json::json!({ "error": "invalid_query" }),
            "cursor {extra}"
        );
    }
}

#[tokio::test]
async fn ndjson_stream_is_chunked_and_a_client_abort_keeps_serving() {
    let fixture = Fixture::new("root");
    for index in 0..700 {
        fixture.write(&format!("needle-{index:03}.txt"), "needle\n");
    }
    let router = search_app(fixture.root());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind");
    let addr = listener.local_addr().expect("local addr");
    let served = router.clone();
    let server = tokio::spawn(async move {
        let _ = axum::serve(listener, served).await;
    });

    let request = "GET /_search?__mirador=search&q=needle&scope=content HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n";
    let mut writer = tokio::net::TcpStream::connect(addr).await.expect("connect");
    writer
        .write_all(request.as_bytes())
        .await
        .expect("write request");
    let mut reader = tokio::io::BufReader::new(writer);
    let head = read_http_head(&mut reader).await;
    let lower = head.to_ascii_lowercase();
    assert!(lower.starts_with("http/1.1 200 ok\r\n"), "{head}");
    assert!(
        lower.contains("content-type: application/x-ndjson; charset=utf-8\r\n"),
        "{head}"
    );
    assert!(lower.contains("transfer-encoding: chunked\r\n"), "{head}");
    assert!(lower.contains("cache-control: no-store\r\n"), "{head}");
    assert!(lower.contains("x-content-type-options: nosniff\r\n"), "{head}");
    assert!(
        !lower.contains("content-length:"),
        "the stream must be chunked: {head}"
    );

    // The first events arrive as a live stream, long before the scan ends.
    let first: serde_json::Value =
        serde_json::from_str(&read_chunked_line(&mut reader).await).expect("first event");
    assert_eq!(first["type"], "hit");
    assert_eq!(first["item"]["kind"], "line");
    assert_eq!(first["item"]["path"], "needle-000.txt");
    assert_eq!(first["item"]["line"], 1);
    assert_eq!(first["item"]["text"], "needle");
    assert_eq!(first["item"]["href"], "/needle-000.txt#L1C1-6");
    let second: serde_json::Value =
        serde_json::from_str(&read_chunked_line(&mut reader).await).expect("second event");
    assert_eq!(second["type"], "hit");
    assert_eq!(second["item"]["path"], "needle-001.txt");

    // Client abort: drop the socket mid-stream. The scan sees the closed
    // channel at its next walk entry/emit and stops without a done (the
    // early stop itself is asserted at the scan layer with stopped() in
    // sink_hit_rejections_and_stopped_flags_stop_both_scopes_immediately,
    // because Router::oneshot buffers the whole response body).
    drop(reader);

    // The server stays healthy: a fresh connection still streams every hit.
    let mut writer = tokio::net::TcpStream::connect(addr).await.expect("reconnect");
    writer
        .write_all(request.as_bytes())
        .await
        .expect("write second request");
    let mut reader = tokio::io::BufReader::new(writer);
    let head = read_http_head(&mut reader).await;
    assert!(
        head.to_ascii_lowercase().starts_with("http/1.1 200 ok\r\n"),
        "{head}"
    );
    let events = read_chunked_events(&mut reader).await;
    let counts = assert_stream_contract(&events);
    assert_eq!(counts.hits, 700);
    assert_eq!(counts.progress, vec![500]);
    assert_eq!(counts.scanned_files, 700);
    assert!(
        !server.is_finished(),
        "the server task must still be running after the client abort"
    );
    server.abort();
}
