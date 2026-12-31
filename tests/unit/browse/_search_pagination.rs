// BRW-10 分页与游标测试（2026-12-31）：由 `tests/unit/browse/search.rs` 在
// `mod brw_10_global_search` 内 `include!`，模块路径保持
// `unit_browse::search::brw_10_global_search`；拆出以控制测试文件行数（≤1500）。
// 本文件复用 search.rs 顶部的导入与测试辅助函数。

    fn search_uri_with_cursor(query: &str, cursor: &str) -> String {
        format!("{}&cursor={}", search_uri(query), url_segment(cursor))
    }

    #[tokio::test]
    async fn cursor_pages_through_http_and_rejects_invalid_tokens() {
        let fixture = Fixture::new("root");
        fixture.write("doc.md", "# Doc\n\nneedle_body\n");
        for index in 0..55 {
            fixture.write(&format!("f{index:02}.txt"), "needle_body\n");
        }
        let router = search_app(fixture.root());

        let first = get(&router, &search_uri("needle_body")).await;
        assert_eq!(first.status, StatusCode::OK);
        assert_json_headers(&first);
        let first_json = first.json();
        assert_eq!(first_json["stop"], "results");
        assert_eq!(first_json["partial"], false);
        assert_eq!(first_json["hasMore"], true);
        assert_eq!(first_json["scannedFiles"], 51);
        let cursor = first_json["nextCursor"]
            .as_str()
            .expect("page one must return a cursor")
            .to_string();
        assert!(cursor.starts_with("v2.all.51."));
        let first_paths = item_paths(&first_json);
        assert_eq!(first_paths.len(), 50);
        assert_eq!(first_paths.first().expect("first"), "doc.md");
        assert_eq!(first_paths.last().expect("last"), "f48.txt");
        assert!(!first_paths.contains(&"f49.txt".to_string()));

        let second = get(&router, &search_uri_with_cursor("needle_body", &cursor)).await;
        assert_eq!(second.status, StatusCode::OK);
        assert_json_headers(&second);
        let second_json = second.json();
        assert_eq!(
            item_paths(&second_json),
            vec![
                "f49.txt", "f50.txt", "f51.txt", "f52.txt", "f53.txt", "f54.txt"
            ]
        );
        assert_eq!(second_json["stop"], "complete");
        assert_eq!(second_json["partial"], false);
        assert_eq!(second_json["hasMore"], false);
        assert!(second_json["nextCursor"].is_null());
        assert_eq!(second_json["scannedFiles"], 6);

        // Duplicate cursor keeps the last value; parameter order does not matter.
        let with_dup = format!(
            "{}&cursor=v1.1.0000000000000000&cursor={}",
            search_uri("needle_body"),
            cursor
        );
        let replay = get(&router, &with_dup).await;
        assert_eq!(replay.status, StatusCode::OK);
        assert_eq!(item_paths(&replay.json()).len(), 6);

        // Invalid cursor content: empty, malformed, tampered skip, wrong query.
        let invalid_tokens = [
            String::new(),
            "v1".to_string(),
            "not-a-cursor".to_string(),
            "v1.1.deadbeefdeadbeef".to_string(),
            cursor.replace("v2.all.51.", "v2.all.52."),
            "v2.all.51.0000000000000000".to_string(),
        ];
        for bad in &invalid_tokens {
            let uri = search_uri_with_cursor("needle_body", bad);
            let reply = get(&router, &uri).await;
            assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{bad}");
            assert_json_headers(&reply);
            assert_eq!(
                reply.json(),
                serde_json::json!({ "error": "invalid_cursor" }),
                "{bad}"
            );
        }
        let wrong_query = search_uri_with_cursor("needle", &cursor);
        let reply = get(&router, &wrong_query).await;
        assert_eq!(reply.status, StatusCode::BAD_REQUEST);
        assert_json_headers(&reply);
        assert_eq!(
            reply.json(),
            serde_json::json!({ "error": "invalid_cursor" })
        );
        // URL-level percent-decoding damage stays the shared invalid_query
        // error; only cursor content is invalid_cursor.
        let broken_escape = get(
            &router,
            &format!("{}&cursor=%ZZ", search_uri("needle_body")),
        )
        .await;
        assert_eq!(broken_escape.status, StatusCode::BAD_REQUEST);
        assert_eq!(
            broken_escape.json(),
            serde_json::json!({ "error": "invalid_query" })
        );

        // HEAD validates query and cursor without scanning: a valid cursor gets
        // 200 with an empty body; an invalid cursor gets 400 JSON headers, also
        // with an empty body.
        let ok_head = head(&router, &search_uri_with_cursor("needle_body", &cursor)).await;
        assert_eq!(ok_head.status, StatusCode::OK);
        assert_eq!(
            ok_head.header("content-type"),
            "application/json; charset=utf-8"
        );
        assert_eq!(ok_head.header("cache-control"), "no-store");
        assert_eq!(ok_head.header("x-content-type-options"), "nosniff");
        assert_eq!(ok_head.header("content-length"), "0");
        assert!(ok_head.body.is_empty());
        for uri in [
            search_uri_with_cursor("needle_body", ""),
            search_uri_with_cursor("needle_body", "v1.1.deadbeefdeadbeef"),
            search_uri_with_cursor("needle", &cursor),
        ] {
            let reply = head(&router, &uri).await;
            assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{uri}");
            assert_eq!(
                reply.header("content-type"),
                "application/json; charset=utf-8"
            );
            assert_eq!(reply.header("content-length"), "0", "{uri}");
            assert!(reply.body.is_empty(), "{uri}");
        }
    }

    #[tokio::test]
    async fn cursor_is_bound_to_the_current_root() {
        let alpha = Fixture::new("alpha");
        let beta = Fixture::new("beta");
        for index in 0..55 {
            alpha.write(&format!("f{index:02}.txt"), "needle_root\n");
            beta.write(&format!("f{index:02}.txt"), "needle_root\n");
        }
        let router = multi_app(&[("alpha", alpha.root()), ("beta", beta.root())]);
        let first = get(&router, &prefix_search_uri("/alpha/", "needle_root")).await;
        assert_eq!(first.status, StatusCode::OK);
        let cursor = first.json()["nextCursor"]
            .as_str()
            .expect("alpha page one cursor")
            .to_string();
        let cross = get(
            &router,
            &format!(
                "{}&cursor={}",
                prefix_search_uri("/beta/", "needle_root"),
                cursor
            ),
        )
        .await;
        assert_eq!(cross.status, StatusCode::BAD_REQUEST);
        assert_json_headers(&cross);
        assert_eq!(
            cross.json(),
            serde_json::json!({ "error": "invalid_cursor" })
        );
        let replay = get(
            &router,
            &format!(
                "{}&cursor={}",
                prefix_search_uri("/alpha/", "needle_root"),
                cursor
            ),
        )
        .await;
        assert_eq!(replay.status, StatusCode::OK);
        assert_eq!(item_paths(&replay.json()).len(), 5);
        assert_eq!(replay.json()["hasMore"], false);
    }

    #[test]
    fn pagination_resumes_without_gaps_or_duplicates() {
        let fixture = Fixture::new("root");
        for index in 0..120 {
            fixture.write(&format!("f{index:03}.txt"), "hit\n");
        }
        let root = canonical(fixture.root());
        let budget = SearchBudget::default();
        let mut seen: Vec<String> = Vec::new();
        let mut pages: Vec<usize> = Vec::new();
        let mut resume = 0usize;
        loop {
            let outcome = scan_root_page(&root, "hit", &budget, resume);
            assert!(!outcome.partial);
            pages.push(outcome.items.len());
            seen.extend(outcome.items.iter().map(|item| item.path.clone()));
            match outcome.next_skip {
                Some(next) => {
                    assert!(next > resume, "cursor must advance: {next} vs {resume}");
                    resume = next;
                }
                None => {
                    assert_eq!(outcome.stop, StopReason::Complete);
                    break;
                }
            }
        }
        assert_eq!(pages, vec![50, 50, 20]);
        let expected: Vec<String> = (0..120).map(|index| format!("f{index:03}.txt")).collect();
        assert_eq!(seen, expected);

        // A resume position past the end is a complete empty page, never a loop.
        let past = scan_root_page(&root, "hit", &budget, 10_000);
        assert!(past.items.is_empty());
        assert_eq!(past.stop, StopReason::Complete);
        assert_eq!(past.next_skip, None);

        // Exactly two full pages end on the second page without a trailing
        // empty page.
        let exact = Fixture::new("root");
        for index in 0..100 {
            exact.write(&format!("f{index:03}.txt"), "hit\n");
        }
        let exact_root = canonical(exact.root());
        let first = scan_root_page(&exact_root, "hit", &budget, 0);
        assert_eq!(first.items.len(), 50);
        assert_eq!(first.stop, StopReason::Results);
        assert_eq!(first.next_skip, Some(51));
        let second = scan_root_page(&exact_root, "hit", &budget, 51);
        assert_eq!(second.items.len(), 50);
        assert_eq!(second.stop, StopReason::Complete);
        assert_eq!(second.next_skip, None);
        assert!(!second.partial);
        assert_eq!(second.items.first().expect("first").path, "f050.txt");
        assert_eq!(second.items.last().expect("last").path, "f099.txt");
    }

    #[test]
    fn pagination_continues_after_budget_stops_with_a_fresh_budget() {
        let fixture = Fixture::new("root");
        for name in ["a.txt", "b.txt", "c.txt", "d.txt", "e.txt"] {
            fixture.write(name, "match\n");
        }
        let root = canonical(fixture.root());
        let budget = SearchBudget {
            max_files_scanned: 2,
            time_budget: Duration::from_secs(60),
            max_result_files: 50,
        };
        let first = scan_root_page(&root, "match", &budget, 0);
        assert_eq!(first.stop, StopReason::Files);
        assert!(first.partial);
        assert_eq!(first.scanned_files, 2);
        assert_eq!(first.items.len(), 2);
        assert_eq!(first.next_skip, Some(3)); // root + a + b consumed
        let second = scan_root_page(&root, "match", &budget, 3);
        assert_eq!(second.stop, StopReason::Files);
        assert!(second.partial);
        assert_eq!(second.scanned_files, 2);
        assert_eq!(second.items.len(), 2);
        assert_eq!(second.next_skip, Some(5)); // c + d consumed
        let third = scan_root_page(&root, "match", &budget, 5);
        assert_eq!(third.stop, StopReason::Complete);
        assert!(!third.partial);
        assert_eq!(third.scanned_files, 1);
        assert_eq!(third.items.len(), 1);
        assert_eq!(third.next_skip, None);
        assert_eq!(third.items[0].path, "e.txt");
        let all: Vec<&str> = first
            .items
            .iter()
            .chain(second.items.iter())
            .chain(third.items.iter())
            .map(|item| item.path.as_str())
            .collect();
        assert_eq!(all, vec!["a.txt", "b.txt", "c.txt", "d.txt", "e.txt"]);
    }

    #[test]
    fn cursor_tokens_are_opaque_and_bound_to_query_scope_and_root() {
        let token = encode_cursor(SearchScope::All, "needle", "/", 51);
        assert!(token.starts_with("v2.all.51."));
        assert!(!token.contains("needle"));
        assert_eq!(decode_cursor(&token, SearchScope::All, "needle", "/"), Some(51));
        assert_eq!(decode_cursor(&token, SearchScope::All, "other", "/"), None);
        assert_eq!(decode_cursor(&token, SearchScope::All, "needle", "/alpha/"), None);
        // The scope is part of the checksum binding: a token from one scope is
        // rejected by every other scope (even with the same query and root).
        assert_eq!(decode_cursor(&token, SearchScope::Name, "needle", "/"), None);
        assert_eq!(decode_cursor(&token, SearchScope::Content, "needle", "/"), None);
        let name = encode_cursor(SearchScope::Name, "needle", "/", 50);
        assert!(name.starts_with("v2.name.50."));
        assert_eq!(decode_cursor(&name, SearchScope::Name, "needle", "/"), Some(50));
        assert_eq!(decode_cursor(&name, SearchScope::All, "needle", "/"), None);
        let content = encode_cursor(SearchScope::Content, "needle", "/", 7);
        assert!(content.starts_with("v2.content.7."));
        assert_eq!(
            decode_cursor(&content, SearchScope::Content, "needle", "/"),
            Some(7)
        );
        // Tampering with the scope, position or checksum invalidates the token.
        assert_eq!(
            decode_cursor(
                &token.replace("v2.all.51.", "v2.all.52."),
                SearchScope::All,
                "needle",
                "/"
            ),
            None
        );
        assert_eq!(
            decode_cursor(
                &token.replace("v2.all.51.", "v2.all.1."),
                SearchScope::All,
                "needle",
                "/"
            ),
            None
        );
        assert_eq!(
            decode_cursor(
                &token.replace("v2.all.", "v2.content."),
                SearchScope::Content,
                "needle",
                "/"
            ),
            None
        );
        // Legacy v1 tokens (without scope) are rejected.
        let sum = token.rsplit_once('.').expect("checksum").1;
        let legacy = format!("v1.51.{sum}");
        for malformed in [
            String::new(),
            "v1".to_string(),
            "v2".to_string(),
            "v2.all".to_string(),
            "v2.all.51".to_string(),
            "v2.all.51.".to_string(),
            "v2..51.abcdef0123456789".to_string(),
            "v2.all.0.0000000000000000".to_string(),
            "v2.all.051.0000000000000000".to_string(),
            "v2.all.-1.0000000000000000".to_string(),
            "v2.all.+1.0000000000000000".to_string(),
            "v2.all.51.ABCDEF0123456789".to_string(),
            "v2.all.51.abcdef012345678".to_string(),
            "v2.all.51.abcdef01234567890".to_string(),
            "v2.all.51.zzzzzzzzzzzzzzzz".to_string(),
            "v2.all.99999999999999999999999999999999999999.0000000000000000".to_string(),
            " v2.all.51.abcdef0123456789".to_string(),
            "v2.all.51.abcdef0123456789 ".to_string(),
            "v2.all.51.abcdef0123456789.extra".to_string(),
            "v2.unknown.51.abcdef0123456789".to_string(),
            legacy,
        ] {
            assert_eq!(
                decode_cursor(&malformed, SearchScope::All, "needle", "/"),
                None,
                "{malformed}"
            );
        }
        assert_ne!(
            encode_cursor(SearchScope::All, "needle", "/", 51),
            encode_cursor(SearchScope::All, "needle", "/", 52)
        );
        assert_ne!(
            encode_cursor(SearchScope::Name, "needle", "/", 51),
            encode_cursor(SearchScope::Content, "needle", "/", 51)
        );
        assert_ne!(
            encode_cursor(SearchScope::All, "a\0b", "/", 51),
            encode_cursor(SearchScope::All, "a", "/b", 51)
        );
        assert_eq!(
            decode_cursor(
                &encode_cursor(SearchScope::All, "a\0b", "/", 7),
                SearchScope::All,
                "a\0b",
                "/"
            ),
            Some(7)
        );
    }
