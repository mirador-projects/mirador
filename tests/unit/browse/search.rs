//! BRW-10: global search endpoint, scanner, budgets, encoding and href contract.

mod brw_10_global_search {
    use std::path::Path;
    use std::time::Duration;

    use axum::Router;
    use axum::http::{Method, StatusCode};
    use encoding_rs::GBK;
    use mirador::roots::{RESERVED_ROOT_NAMES, RootEntry, RootName, RootSet};
    use mirador::server::search::{
        HitKind, MAX_FILE_BYTES, MAX_FILES_SCANNED, MAX_LINES_PER_FILE, MAX_QUERY_CHARS,
        MAX_RESULT_FILES, SNIPPET_CHARS, SearchBudget, SearchQueryError, SearchScope, StopReason,
        TIME_BUDGET_MS, decode_cursor, encode_cursor, parse_cursor, parse_query, scan_root,
        scan_root_page,
    };
    use mirador::server::{AppState, app};

    use crate::common::*;

    fn search_app(root: &Path) -> Router {
        app(AppState::new(canonical(root), 0))
    }

    fn multi_app(entries: &[(&str, &Path)]) -> Router {
        let roots = entries
            .iter()
            .map(|(name, path)| {
                RootEntry::new(RootName::parse(name).expect("root name"), canonical(path))
            })
            .collect();
        let set = RootSet::from_entries(roots).expect("root set");
        app(AppState::with_roots(set, 0))
    }

    fn search_uri(query: &str) -> String {
        format!("/_search?__mirador=search&q={}", url_segment(query))
    }

    fn prefix_search_uri(prefix: &str, query: &str) -> String {
        format!("{prefix}_search?__mirador=search&q={}", url_segment(query))
    }

    fn assert_json_headers(reply: &Reply) {
        assert_eq!(
            reply.header("content-type"),
            "application/json; charset=utf-8",
            "unexpected content-type: {}",
            reply.text()
        );
        assert_eq!(reply.header("cache-control"), "no-store");
        assert_eq!(reply.header("x-content-type-options"), "nosniff");
        assert_eq!(
            reply.header("content-length"),
            reply.body.len().to_string(),
            "content-length must equal the body bytes"
        );
    }

    fn item_paths(json: &serde_json::Value) -> Vec<String> {
        json["items"]
            .as_array()
            .expect("items array")
            .iter()
            .map(|item| item["path"].as_str().expect("item path").to_string())
            .collect()
    }

    fn item<'a>(json: &'a serde_json::Value, path: &str) -> &'a serde_json::Value {
        json["items"]
            .as_array()
            .expect("items array")
            .iter()
            .find(|item| item["path"].as_str() == Some(path))
            .unwrap_or_else(|| panic!("missing item {path}: {json}"))
    }

    fn line_numbers(item: &serde_json::Value) -> Vec<u64> {
        item["lines"]
            .as_array()
            .expect("lines array")
            .iter()
            .map(|line| line["line"].as_u64().expect("line number"))
            .collect()
    }

    fn utf16le(text: &str) -> Vec<u8> {
        let mut bytes = vec![0xFF, 0xFE];
        for unit in text.encode_utf16() {
            bytes.extend_from_slice(&unit.to_le_bytes());
        }
        bytes
    }

    fn utf32le(text: &str) -> Vec<u8> {
        let mut bytes = vec![0xFF, 0xFE, 0x00, 0x00];
        for ch in text.chars() {
            bytes.extend_from_slice(&(ch as u32).to_le_bytes());
        }
        bytes
    }

    #[test]
    fn constants_and_pure_query_parser_contract() {
        assert_eq!(MAX_QUERY_CHARS, 100);
        assert_eq!(MAX_FILE_BYTES, 2 * 1024 * 1024);
        assert_eq!(MAX_FILES_SCANNED, 5_000);
        assert_eq!(TIME_BUDGET_MS, 3_000);
        assert_eq!(MAX_RESULT_FILES, 50);
        assert_eq!(MAX_LINES_PER_FILE, 200);
        assert_eq!(SNIPPET_CHARS, 240);
        let budget = SearchBudget::default();
        assert_eq!(budget.max_files_scanned, MAX_FILES_SCANNED);
        assert_eq!(budget.time_budget, Duration::from_millis(TIME_BUDGET_MS));
        assert_eq!(budget.max_result_files, MAX_RESULT_FILES);
        for (stop, text) in [
            (StopReason::Complete, "complete"),
            (StopReason::Results, "results"),
            (StopReason::Files, "files"),
            (StopReason::Time, "time"),
        ] {
            assert_eq!(stop.as_str(), text);
        }

        assert_eq!(parse_query(None), Err(SearchQueryError::EmptyQuery));
        assert_eq!(parse_query(Some("")), Err(SearchQueryError::EmptyQuery));
        assert_eq!(parse_query(Some("q=")), Err(SearchQueryError::EmptyQuery));
        assert_eq!(
            parse_query(Some("q=+++")),
            Err(SearchQueryError::EmptyQuery)
        );
        assert_eq!(
            parse_query(Some("q=%20%20")),
            Err(SearchQueryError::EmptyQuery)
        );
        assert_eq!(parse_query(Some("x=1")), Err(SearchQueryError::EmptyQuery));
        assert_eq!(parse_query(Some("q=++a++")), Ok("a".to_string()));
        assert_eq!(
            parse_query(Some("q=hello+world")),
            Ok("hello world".to_string())
        );
        assert_eq!(
            parse_query(Some("q=hello%20world")),
            Ok("hello world".to_string())
        );
        assert_eq!(
            parse_query(Some("q=hello%2Bworld")),
            Ok("hello+world".to_string())
        );
        assert_eq!(parse_query(Some("q=a%26b")), Ok("a&b".to_string()));
        assert_eq!(parse_query(Some("q=a=b")), Ok("a=b".to_string()));
        assert_eq!(
            parse_query(Some("%71=encoded-name")),
            Ok("encoded-name".to_string())
        );
        assert_eq!(parse_query(Some("q=first&q=last")), Ok("last".to_string()));
        assert_eq!(parse_query(Some("q=%E4%B8%AD")), Ok("中".to_string()));
        let hundred = "中".repeat(100);
        let hundred_plus = "中".repeat(101);
        assert_eq!(
            parse_query(Some(&format!("q={}", url_segment(&hundred)))),
            Ok(hundred)
        );
        assert_eq!(
            parse_query(Some(&format!("q={}", url_segment(&hundred_plus)))),
            Err(SearchQueryError::QueryTooLong)
        );
        for malformed in [
            "q=%ZZ",
            "q=%",
            "q=%4",
            "q=%E4",
            "q=%E4%B8",
            "q=ok&other=%ZZ",
        ] {
            assert_eq!(
                parse_query(Some(malformed)),
                Err(SearchQueryError::InvalidQuery),
                "{malformed}"
            );
        }
        assert_eq!(SearchQueryError::InvalidQuery.code(), "invalid_query");
        assert_eq!(SearchQueryError::InvalidCursor.code(), "invalid_cursor");

        // Cursor parameter parsing: absent, present, empty and duplicate.
        assert_eq!(parse_cursor(None), Ok(None));
        assert_eq!(parse_cursor(Some("q=x")), Ok(None));
        assert_eq!(
            parse_cursor(Some("q=x&cursor=v1.51.abcdef0123456789")),
            Ok(Some("v1.51.abcdef0123456789".to_string()))
        );
        assert_eq!(
            parse_cursor(Some(
                "q=x&cursor=v1.1.aaaaaaaaaaaaaaaa&cursor=v1.2.bbbbbbbbbbbbbbbb"
            )),
            Ok(Some("v1.2.bbbbbbbbbbbbbbbb".to_string()))
        );
        assert_eq!(
            parse_cursor(Some("q=x&cursor=")),
            Err(SearchQueryError::InvalidCursor)
        );
        assert_eq!(
            parse_cursor(Some("q=x&cursor=%20")),
            // Parameter extraction keeps the value; token validation rejects
            // whitespace as invalid_cursor in the handler.
            Ok(Some(" ".to_string()))
        );
        assert_eq!(
            parse_cursor(Some("q=x&cursor=%ZZ")),
            Err(SearchQueryError::InvalidQuery)
        );
    }

    #[tokio::test]
    async fn query_errors_are_json_with_shared_headers_and_no_echo() {
        let fixture = Fixture::new("root");
        fixture.write("doc.md", "# Doc\n\nneedle_body\n");
        let router = search_app(fixture.root());

        for uri in [
            "/_search?__mirador=search".to_string(),
            "/_search?__mirador=search&q=".to_string(),
            "/_search?__mirador=search&q=+++".to_string(),
            "/_search?__mirador=search&q=%20%20".to_string(),
        ] {
            let reply = get(&router, &uri).await;
            assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{uri}");
            assert_json_headers(&reply);
            assert_eq!(reply.json(), serde_json::json!({ "error": "empty_query" }));
            assert!(!reply.text().contains("needle_body"));
        }

        let too_long = format!("?__mirador=search&q={}", url_segment(&"x".repeat(101)));
        let reply = get(&router, &format!("/_search{too_long}")).await;
        assert_eq!(reply.status, StatusCode::BAD_REQUEST);
        assert_json_headers(&reply);
        assert_eq!(
            reply.json(),
            serde_json::json!({ "error": "query_too_long" })
        );
        let ok_long = format!("?__mirador=search&q={}", url_segment(&"x".repeat(100)));
        let reply = get(&router, &format!("/_search{ok_long}")).await;
        assert_eq!(reply.status, StatusCode::OK);
        assert_eq!(reply.json()["stop"], "complete");

        for uri in [
            "/_search?__mirador=search&q=%ZZ",
            "/_search?__mirador=search&q=%E4",
            "/_search?__mirador=search&q=%",
            "/_search?__mirador=search&q=needle&extra=%ZZ",
        ] {
            let reply = get(&router, uri).await;
            assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{uri}");
            assert_json_headers(&reply);
            assert_eq!(
                reply.json(),
                serde_json::json!({ "error": "invalid_query" })
            );
        }

        // Encoded parameter names still reach `q`, and duplicate `q` keeps the
        // last value (the HashMap convention of the other internal routes).
        let reply = get(&router, "/_search?__mirador=search&%71=needle_body").await;
        assert_eq!(reply.status, StatusCode::OK);
        assert_eq!(item_paths(&reply.json()), vec!["doc.md"]);
        let reply = get(&router, "/_search?%5F%5Fmirador=search&q=needle_body").await;
        assert_eq!(reply.status, StatusCode::OK);
        assert_eq!(item_paths(&reply.json()), vec!["doc.md"]);
        let reply = get(&router, "/_search?__mirador=search&q=missing&q=needle_body").await;
        assert_eq!(item_paths(&reply.json()), vec!["doc.md"]);
        let reply = get(&router, "/_search?__mirador=search&q=needle_body&q=missing").await;
        assert!(item_paths(&reply.json()).is_empty());
    }

    #[tokio::test]
    async fn query_is_trimmed_and_decoded_exactly_once() {
        let fixture = Fixture::new("root");
        fixture.write("space.txt", "hello world\nhello+world\n");
        fixture.write("doc.md", "# T\n\nneedle in doc\n");
        let router = search_app(fixture.root());

        let reply = get(&router, &search_uri("  needle  ")).await;
        assert_eq!(reply.status, StatusCode::OK);
        assert_eq!(item_paths(&reply.json()), vec!["doc.md"]);
        let reply = get(&router, &search_uri("needle in doc")).await;
        assert_eq!(item_paths(&reply.json()), vec!["doc.md"]);
        // `+` and `%20` are one space; `%2B` is a literal plus. Internal
        // spaces participate in the literal match.
        let reply = get(&router, "/_search?__mirador=search&q=hello+world").await;
        let json = reply.json();
        let space = item(&json, "space.txt");
        assert_eq!(space["lineCount"], 1);
        assert_eq!(space["lines"][0]["line"], 1);
        assert_eq!(space["lines"][0]["text"], "hello world");
        let reply = get(&router, "/_search?__mirador=search&q=hello%2Bworld").await;
        let json = reply.json();
        let space = item(&json, "space.txt");
        assert_eq!(space["lines"][0]["line"], 2);
        assert_eq!(space["lines"][0]["text"], "hello+world");
        let reply = get(&router, "/_search?__mirador=search&q=hello%20world").await;
        let json = reply.json();
        assert_eq!(item(&json, "space.txt")["lines"][0]["line"], 1);
        // Literal matching: no regex, no multi-word splitting.
        let reply = get(&router, &search_uri("needle doc")).await;
        assert!(item_paths(&reply.json()).is_empty());
        let reply = get(&router, &search_uri("n.edle")).await;
        assert!(item_paths(&reply.json()).is_empty());
    }

    #[tokio::test]
    async fn marker_route_real_file_and_ordinary_search_path() {
        let fixture = Fixture::new("root");
        fixture.write("doc.md", "# Doc\n\nneedle_body\n");
        let router = search_app(fixture.root());

        for uri in [
            "/_search",
            "/_search?__mirador=wrong",
            "/_search?q=needle_body",
            "/_search?__mirador=",
        ] {
            let reply = get(&router, uri).await;
            assert_eq!(reply.status, StatusCode::NOT_FOUND, "{uri}");
            assert_ne!(
                reply.header("content-type"),
                "application/json; charset=utf-8"
            );
        }
        let reply = get(&router, &search_uri("needle_body")).await;
        assert_eq!(reply.status, StatusCode::OK);
        assert_json_headers(&reply);
        assert_eq!(item_paths(&reply.json()), vec!["doc.md"]);
        // `/search` stays an ordinary file path; a marker on a normal page
        // path is ignored.
        for uri in [
            "/search",
            "/search?__mirador=search",
            "/search?__mirador=search&q=needle_body",
        ] {
            let reply = get(&router, uri).await;
            assert_eq!(reply.status, StatusCode::NOT_FOUND, "{uri}");
        }
        let reply = get(&router, "/doc.md?__mirador=search&q=needle_body").await;
        assert_eq!(reply.status, StatusCode::OK);
        assert!(reply.header("content-type").starts_with("text/html"));
        assert!(reply.text().contains("needle_body"));
    }

    #[tokio::test]
    async fn real_search_file_and_directory_take_precedence_without_marker() {
        let fixture = Fixture::new("root");
        fixture.write("_search", "real_search_file_marker needle_body\n");
        let router = search_app(fixture.root());
        for uri in ["/_search", "/_search?__mirador=wrong"] {
            let reply = get(&router, uri).await;
            assert_eq!(reply.status, StatusCode::OK, "{uri}");
            assert!(reply.text().contains("real_search_file_marker"), "{uri}");
        }
        // The correct marker selects the endpoint even over a real file; the
        // file itself is still searchable and its line href points at it.
        let reply = get(&router, &search_uri("needle_body")).await;
        assert_eq!(reply.status, StatusCode::OK);
        let json = reply.json();
        let real = item(&json, "_search");
        assert_eq!(real["href"], "/");
        assert_eq!(real["pathMatch"], false);
        assert_eq!(real["lines"][0]["href"], "/_search#L1C25-35");
        assert_eq!(
            reply.header("content-type"),
            "application/json; charset=utf-8"
        );
        assert!(!reply.text().contains("<h1>_search</h1>"));
        // Validation still applies over a real file.
        let reply = get(&router, "/_search?__mirador=search").await;
        assert_eq!(reply.status, StatusCode::BAD_REQUEST);
        assert_eq!(reply.json(), serde_json::json!({ "error": "empty_query" }));
        // Method routing wins over the real file too.
        let reply = call(&router, Method::POST, "/_search").await;
        assert_eq!(reply.status, StatusCode::METHOD_NOT_ALLOWED);

        let dir_fixture = Fixture::new("root");
        dir_fixture.write("_search/inside.md", "# Inside\n\nneedle_inside\n");
        let dir_router = search_app(dir_fixture.root());
        let reply = get(&dir_router, "/_search").await;
        assert_eq!(reply.status, StatusCode::MOVED_PERMANENTLY);
        assert_eq!(reply.location(), "/_search/");
        let reply = get(&dir_router, "/_search/").await;
        assert_eq!(reply.status, StatusCode::OK);
        assert!(reply.text().contains("inside.md"));
        // Trailing slash never matches the endpoint: the marker is ignored.
        let reply = get(&dir_router, "/_search/?__mirador=search&q=needle_inside").await;
        assert_eq!(reply.status, StatusCode::OK);
        assert!(reply.header("content-type").starts_with("text/html"));
        assert!(reply.text().contains("inside.md"));
        let reply = get(&dir_router, &search_uri("needle_inside")).await;
        assert_eq!(reply.status, StatusCode::OK);
        let json = reply.json();
        assert_eq!(item_paths(&json), vec!["_search/inside.md"]);
        assert_eq!(item(&json, "_search/inside.md")["href"], "/_search/");
    }

    #[tokio::test]
    async fn method_matrix_and_head_contract() {
        let fixture = Fixture::new("root");
        fixture.write("doc.md", "# Doc\n\nneedle_body\n");
        let router = search_app(fixture.root());

        for (method, uri) in [
            (Method::POST, "/_search?__mirador=search&q=needle_body"),
            (Method::POST, "/_search"),
            (Method::OPTIONS, "/_search?__mirador=search"),
            (Method::PUT, "/_search?__mirador=search&q=needle_body"),
            (Method::DELETE, "/_search?__mirador=search"),
        ] {
            let reply = call(&router, method.clone(), uri).await;
            assert_eq!(
                reply.status,
                StatusCode::METHOD_NOT_ALLOWED,
                "{method} {uri}"
            );
            assert_eq!(reply.header("allow"), "GET,HEAD", "{method} {uri}");
            assert!(reply.body.is_empty(), "{method} {uri}");
            assert_eq!(reply.header("content-type"), "", "{method} {uri}");
            assert_eq!(reply.header("cache-control"), "", "{method} {uri}");
        }

        let reply = head(&router, &search_uri("needle_body")).await;
        assert_eq!(reply.status, StatusCode::OK);
        assert_eq!(
            reply.header("content-type"),
            "application/json; charset=utf-8"
        );
        assert_eq!(reply.header("cache-control"), "no-store");
        assert_eq!(reply.header("x-content-type-options"), "nosniff");
        assert_eq!(reply.header("content-length"), "0");
        assert!(reply.body.is_empty());
        for uri in [
            "/_search?__mirador=search".to_string(),
            "/_search?__mirador=search&q=%ZZ".to_string(),
            "/_search?__mirador=search&q=".to_string(),
            format!("/_search?__mirador=search&q={}", "x".repeat(101)),
        ] {
            let reply = head(&router, &uri).await;
            assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{uri}");
            assert_eq!(
                reply.header("content-type"),
                "application/json; charset=utf-8",
                "{uri}"
            );
            assert_eq!(reply.header("cache-control"), "no-store", "{uri}");
            assert_eq!(reply.header("x-content-type-options"), "nosniff", "{uri}");
            assert_eq!(reply.header("content-length"), "0", "{uri}");
            assert!(reply.body.is_empty(), "{uri}");
        }
    }

    #[test]
    fn matched_lines_are_returned_up_to_the_cap() {
        let fixture = Fixture::new("root");
        let body = (1..=205)
            .map(|index| format!("needle line {index}"))
            .collect::<Vec<_>>()
            .join("\n")
            + "\n";
        fixture.write("many.txt", &body);
        let root = canonical(fixture.root());
        let outcome = scan_root(&root, "needle", &SearchBudget::default());
        let hit = outcome.items.first().expect("hit");
        assert_eq!(hit.line_count, 205);
        assert_eq!(hit.lines.len(), MAX_LINES_PER_FILE);
        assert_eq!(hit.lines.len(), 200);
        assert_eq!(hit.lines.first().expect("first").line, 1);
        assert_eq!(hit.lines.last().expect("last").line, 200);
    }

    #[tokio::test]
    async fn multi_root_scope_hrefs_and_origin_fallback() {
        let alpha = Fixture::new("alpha");
        alpha.write("alpha.md", "# Alpha\n\nalpha_needle\n");
        alpha.write("_search", "real_alpha_search_marker\n");
        let beta = Fixture::new("beta");
        beta.write("beta.md", "# Beta\n\nbeta_needle\n");
        let docs = Fixture::new("docs");
        docs.write("guide/note.md", "# Note\n\nneedle_multi\n");
        let router = multi_app(&[
            ("alpha", alpha.root()),
            ("beta", beta.root()),
            ("文档 空间", docs.root()),
        ]);

        let reply = get(&router, &prefix_search_uri("/alpha/", "beta_needle")).await;
        assert_eq!(reply.status, StatusCode::OK);
        assert_json_headers(&reply);
        assert!(item_paths(&reply.json()).is_empty());
        let reply = get(&router, &prefix_search_uri("/alpha/", "alpha_needle")).await;
        let json = reply.json();
        assert_eq!(item_paths(&json), vec!["alpha.md"]);
        let alpha_item = item(&json, "alpha.md");
        assert_eq!(alpha_item["href"], "/alpha/");
        assert_eq!(
            alpha_item["lines"][0]["href"],
            "/alpha/alpha.md?raw=1#L3C1-12"
        );
        assert_eq!(json["items"][0]["path"], "alpha.md");

        let reply = get(&router, &prefix_search_uri("/beta/", "beta_needle")).await;
        let json = reply.json();
        assert_eq!(item_paths(&json), vec!["beta.md"]);
        assert_eq!(item(&json, "beta.md")["href"], "/beta/");

        let root_segment = url_segment("文档 空间");
        let prefix = format!("/{root_segment}/");
        let reply = get(&router, &prefix_search_uri(&prefix, "needle_multi")).await;
        assert_eq!(reply.status, StatusCode::OK);
        let json = reply.json();
        assert_eq!(item_paths(&json), vec!["guide/note.md"]);
        let note = item(&json, "guide/note.md");
        assert_eq!(note["href"], format!("{prefix}guide/"));
        assert_eq!(
            note["lines"][0]["href"],
            format!("{prefix}guide/note.md?raw=1#L3C1-12")
        );

        // Origin-level `/_search` is not an endpoint in multi-root profiles.
        let reply = get(&router, &search_uri("needle_multi")).await;
        assert_eq!(reply.status, StatusCode::NOT_FOUND);
        assert!(!reply.text().contains("needle_multi"));
        let reply = get(&router, "/unknown/_search?__mirador=search&q=needle").await;
        assert_eq!(reply.status, StatusCode::NOT_FOUND);
        // Like origin `/_nav`, the origin route is registered only for GET/HEAD:
        // other methods get the framework 405 (empty body, Allow: GET,HEAD).
        let reply = call(&router, Method::POST, &search_uri("needle_multi")).await;
        assert_eq!(reply.status, StatusCode::METHOD_NOT_ALLOWED);
        assert_eq!(reply.header("allow"), "GET,HEAD");
        assert!(reply.body.is_empty());

        // Real `_search` files keep their ordinary behavior without the marker
        // and never leak into a response when the marker selects the endpoint.
        let reply = get(&router, "/alpha/_search").await;
        assert_eq!(reply.status, StatusCode::OK);
        assert!(reply.text().contains("real_alpha_search_marker"));
        let reply = get(&router, "/alpha/_search?__mirador=wrong").await;
        assert!(reply.text().contains("real_alpha_search_marker"));
        let reply = get(&router, &prefix_search_uri("/alpha/", "needle")).await;
        assert_eq!(reply.status, StatusCode::OK);
        assert!(!reply.text().contains("real_alpha_search_marker"));
        let reply = get(&router, "/alpha/_search").await;
        assert!(reply.text().contains("real_alpha_search_marker"));
        let reply = get(
            &router,
            "/alpha/_search?%5F%5Fmirador=search&q=alpha_needle",
        )
        .await;
        assert_eq!(reply.status, StatusCode::OK);
        assert_eq!(item_paths(&reply.json()), vec!["alpha.md"]);
    }

    #[test]
    fn reserved_root_names_include_search() {
        assert_eq!(
            RESERVED_ROOT_NAMES,
            ["_assets", "_format", "_nav", "_archive", "_search"]
        );
        let error = RootName::parse("_search").unwrap_err();
        assert_eq!(
            error.message("_search"),
            "根名「_search」是保留名称，请换一个名称。"
        );
        let spaced = RootName::parse(" _search ").unwrap_err();
        assert_eq!(spaced.message(" _search "), error.message("_search"));
        assert!(RootName::parse("search").is_ok());
    }

    #[test]
    fn path_and_content_ordering_case_and_physical_lines() {
        let fixture = Fixture::new("root");
        fixture.write("alpha/needle-path.txt", "no match in content\n");
        fixture.write("gamma/Needle-G.txt", "nothing here\n");
        fixture.write("notes/needle.md", "# Notes\n\ntext only\n");
        fixture.write("beta/other.md", "# Beta\n\nneedle in beta\n");
        fixture.write("docs/Guide.md", "# Guide\n\nNeedle uppercase\n");
        fixture.write("Z-Last.md", "needle in z\n");
        fixture.write("multi.txt", "line1\nneedle line2\nline3\nNeedle line4\nline5\nneedle line6\nline7\nNEEDLE line8\nline9\nneedle line10\n");
        fixture.write("crlf.txt", "first\r\nneedle in crlf\r\nlast\r\n");
        fixture.write("needle-doc.md", "# Both\n\nneedle in content\n");
        let root = canonical(fixture.root());
        let budget = SearchBudget::default();

        let outcome = scan_root(&root, "NEEDLE", &budget);
        assert_eq!(outcome.stop, StopReason::Complete);
        assert!(!outcome.partial);
        assert_eq!(
            outcome
                .items
                .iter()
                .map(|item| item.path.as_str())
                .collect::<Vec<_>>(),
            vec![
                "alpha/needle-path.txt",
                "gamma/Needle-G.txt",
                "needle-doc.md",
                "notes/needle.md",
                "beta/other.md",
                "crlf.txt",
                "docs/Guide.md",
                "multi.txt",
                "Z-Last.md",
            ]
        );
        let path_matches = outcome
            .items
            .iter()
            .filter(|item| item.path_match)
            .map(|item| item.path.as_str())
            .collect::<Vec<_>>();
        assert_eq!(
            path_matches,
            vec![
                "alpha/needle-path.txt",
                "gamma/Needle-G.txt",
                "needle-doc.md",
                "notes/needle.md"
            ]
        );

        let multi = outcome
            .items
            .iter()
            .find(|item| item.path == "multi.txt")
            .expect("multi");
        assert_eq!(multi.line_count, 5);
        // Every matched line is returned (up to MAX_LINES_PER_FILE = 200); the
        // UI shows the first 3 by default and can expand to the rest.
        assert_eq!(
            multi.lines.iter().map(|line| line.line).collect::<Vec<_>>(),
            vec![2, 4, 6, 8, 10]
        );
        assert_eq!(multi.lines[0].text, "needle line2");
        assert_eq!(multi.lines[1].text, "Needle line4");
        assert_eq!(multi.lines[2].text, "needle line6");
        assert_eq!(multi.lines[3].text, "NEEDLE line8");
        assert_eq!(multi.lines[4].text, "needle line10");

        let crlf = outcome
            .items
            .iter()
            .find(|item| item.path == "crlf.txt")
            .expect("crlf");
        assert_eq!(crlf.lines.len(), 1);
        assert_eq!(crlf.lines[0].line, 2);
        assert_eq!(crlf.lines[0].text, "needle in crlf");

        let both = outcome
            .items
            .iter()
            .find(|item| item.path == "needle-doc.md")
            .expect("needle-doc");
        assert!(both.path_match);
        assert_eq!(both.line_count, 1);
        assert_eq!(both.lines[0].line, 3);

        // Literal match: spaces stay exact, no regex, no fuzzy matching.
        let literal_fixture = Fixture::new("root");
        literal_fixture.write("literal.txt", "needle in a haystack\nneedle  double\n");
        let root = canonical(literal_fixture.root());
        assert_eq!(scan_root(&root, "n.e", &budget).items.len(), 0);
        assert_eq!(scan_root(&root, "needle double", &budget).items.len(), 0);
        let spaced = scan_root(&root, "needle  double", &budget);
        assert_eq!(spaced.items.len(), 1);
        assert_eq!(spaced.items[0].lines[0].line, 2);
        let one = scan_root(&root, "needle in", &budget);
        assert_eq!(one.items.len(), 1);
        assert_eq!(one.items[0].line_count, 1);

        // Unicode lowercase mapping (not full case folding): `ÄPFEL` matches
        // `äpfel`; `ß` is not folded to `ss`.
        let unicode_fixture = Fixture::new("root");
        unicode_fixture.write("ÄPFEL.txt", "ÄPFEL and straße\n");
        unicode_fixture.write("content.txt", "ÄPFEL only\n");
        let root = canonical(unicode_fixture.root());
        let umlaut = scan_root(&root, "äpfel", &budget);
        let paths = umlaut
            .items
            .iter()
            .map(|item| item.path.as_str())
            .collect::<Vec<_>>();
        assert_eq!(paths, vec!["ÄPFEL.txt", "content.txt"]);
        assert!(umlaut.items[0].path_match);
        assert_eq!(scan_root(&root, "STRASSE", &budget).items.len(), 0);
    }

    #[test]
    fn snippets_trim_center_on_first_match_and_handle_unicode_expansion() {
        let fixture = Fixture::new("root");
        fixture.write("trim.txt", "   needle trimmed   \n");
        let long_line = format!("{}NeEdLe{}\n", "a".repeat(400), "b".repeat(400));
        fixture.write("long.txt", &long_line);
        fixture.write("short.txt", "needle at start\n");
        let expanded = format!("{}İ{}\n", "x".repeat(300), "y".repeat(300));
        fixture.write("unicode-expand.txt", &expanded);
        let greek = format!("{} ΟΣ {}\n", "a".repeat(300), "b".repeat(300));
        fixture.write("greek.txt", &greek);
        let root = canonical(fixture.root());
        let budget = SearchBudget::default();

        let outcome = scan_root(&root, "needle", &budget);
        let trimmed = outcome
            .items
            .iter()
            .find(|item| item.path == "trim.txt")
            .expect("trim");
        assert_eq!(trimmed.lines[0].text, "needle trimmed");
        let long = outcome
            .items
            .iter()
            .find(|item| item.path == "long.txt")
            .expect("long");
        let snippet = &long.lines[0].text;
        assert_eq!(snippet.chars().count(), 242);
        assert!(snippet.starts_with('…'));
        assert!(snippet.ends_with('…'));
        assert!(snippet.contains("NeEdLe"));
        let match_at = snippet.chars().skip(118).take(6).collect::<String>();
        assert_eq!(match_at, "NeEdLe", "snippet must center on the first match");
        let short = outcome
            .items
            .iter()
            .find(|item| item.path == "short.txt")
            .expect("short");
        assert_eq!(short.lines[0].text, "needle at start");

        let expanded_outcome = scan_root(&root, "i\u{307}", &budget);
        let expanded_item = expanded_outcome
            .items
            .iter()
            .find(|item| item.path == "unicode-expand.txt")
            .expect("unicode expansion match");
        let text = &expanded_item.lines[0].text;
        assert!(text.contains('İ'));
        assert_eq!(text.chars().count(), 242);
        assert!(text.starts_with('…') && text.ends_with('…'));

        // Whole-string lowercase uses the Greek final-sigma rule; the snippet
        // still centers on the match and maps back to the original characters.
        let greek_outcome = scan_root(&root, "ος", &budget);
        let greek_item = greek_outcome
            .items
            .iter()
            .find(|item| item.path == "greek.txt")
            .expect("greek final sigma match");
        let greek_text = &greek_item.lines[0].text;
        assert!(greek_text.contains("ΟΣ"), "{greek_text}");
        assert_eq!(greek_text.chars().count(), 242);
        assert!(greek_text.starts_with('…') && greek_text.ends_with('…'));
    }

    #[test]
    fn result_limit_returns_fifty_and_stops_on_the_fifty_first_hit() {
        let fixture = Fixture::new("root");
        for index in 0..55 {
            fixture.write(&format!("f{index:02}.txt"), "hit\n");
        }
        let root = canonical(fixture.root());
        let outcome = scan_root(&root, "hit", &SearchBudget::default());
        assert_eq!(outcome.items.len(), 50);
        // A full page is not a budget-truncated result: the rest is reachable
        // through the cursor returned as `next_skip`.
        assert!(!outcome.partial);
        assert_eq!(outcome.stop, StopReason::Results);
        assert_eq!(outcome.scanned_files, 51);
        // 50 returned hits + the lookahead hit; the skip count also covers the
        // root entry so the next page starts at the 51st hit.
        assert_eq!(outcome.next_skip, Some(51));
        assert_eq!(outcome.items.first().expect("first").path, "f00.txt");
        assert_eq!(outcome.items.last().expect("last").path, "f49.txt");
        assert!(outcome.items.iter().all(|item| item.path != "f50.txt"));

        let exact = Fixture::new("root");
        for index in 0..50 {
            exact.write(&format!("f{index:02}.txt"), "hit\n");
        }
        let root = canonical(exact.root());
        let outcome = scan_root(&root, "hit", &SearchBudget::default());
        assert_eq!(outcome.items.len(), 50);
        assert!(!outcome.partial);
        assert_eq!(outcome.stop, StopReason::Complete);
        assert_eq!(outcome.scanned_files, 50);
        assert_eq!(outcome.next_skip, None);
    }

    #[test]
    fn injected_budgets_report_files_time_and_natural_completion() {
        let fixture = Fixture::new("root");
        for name in ["a.txt", "b.txt", "c.txt", "d.txt", "e.txt"] {
            fixture.write(name, "match\n");
        }
        let root = canonical(fixture.root());
        let fast = Duration::from_secs(60);

        let files_budget = SearchBudget {
            max_files_scanned: 3,
            time_budget: fast,
            max_result_files: 50,
        };
        let outcome = scan_root(&root, "match", &files_budget);
        assert_eq!(outcome.scanned_files, 3);
        assert_eq!(outcome.stop, StopReason::Files);
        assert!(outcome.partial);
        // Root + a + b + c consumed; the next page starts at d.txt.
        assert_eq!(outcome.next_skip, Some(4));
        assert_eq!(
            outcome
                .items
                .iter()
                .map(|item| item.path.as_str())
                .collect::<Vec<_>>(),
            vec!["a.txt", "b.txt", "c.txt"]
        );

        let exact_budget = Fixture::new("root");
        for name in ["a.txt", "b.txt", "c.txt"] {
            exact_budget.write(name, "match\n");
        }
        let exact_root = canonical(exact_budget.root());
        let exact = SearchBudget {
            max_files_scanned: 3,
            time_budget: fast,
            max_result_files: 50,
        };
        let outcome = scan_root(&exact_root, "match", &exact);
        assert_eq!(outcome.scanned_files, 3);
        assert_eq!(outcome.stop, StopReason::Complete);
        assert!(!outcome.partial);
        assert_eq!(outcome.next_skip, None);

        let results_budget = SearchBudget {
            max_files_scanned: 50,
            time_budget: fast,
            max_result_files: 2,
        };
        let outcome = scan_root(&root, "match", &results_budget);
        assert_eq!(outcome.items.len(), 2);
        assert_eq!(outcome.scanned_files, 3);
        assert_eq!(outcome.stop, StopReason::Results);
        assert!(!outcome.partial);
        assert_eq!(outcome.next_skip, Some(3));
        let exact_results_budget = Fixture::new("root");
        exact_results_budget.write("a.txt", "match\n");
        exact_results_budget.write("b.txt", "match\n");
        let exact_results_root = canonical(exact_results_budget.root());
        let outcome = scan_root(&exact_results_root, "match", &results_budget);
        assert_eq!(outcome.items.len(), 2);
        assert_eq!(outcome.stop, StopReason::Complete);
        assert!(!outcome.partial);
        assert_eq!(outcome.next_skip, None);

        let time_budget = SearchBudget {
            max_files_scanned: 50,
            time_budget: Duration::ZERO,
            max_result_files: 50,
        };
        let outcome = scan_root(&root, "match", &time_budget);
        assert_eq!(outcome.stop, StopReason::Time);
        assert!(outcome.partial);
        assert_eq!(outcome.scanned_files, 0);
        assert!(outcome.items.is_empty());
        // A budget that stops before consuming any entry cannot advance; no
        // cursor is issued (a non-advancing cursor would loop forever).
        assert_eq!(outcome.next_skip, None);

        // `files` has priority over `time` when both budgets are reached.
        let both = SearchBudget {
            max_files_scanned: 0,
            time_budget: Duration::ZERO,
            max_result_files: 50,
        };
        let outcome = scan_root(&root, "match", &both);
        assert_eq!(outcome.stop, StopReason::Files);
        assert!(outcome.partial);
        assert_eq!(outcome.scanned_files, 0);
        assert_eq!(outcome.next_skip, None);

        // Natural traversal end is complete even at the exact limit; an empty
        // query never starts the walk.
        let outcome = scan_root(&root, "match", &SearchBudget::default());
        assert_eq!(outcome.stop, StopReason::Complete);
        assert!(!outcome.partial);
        assert_eq!(outcome.scanned_files, 5);
        assert_eq!(outcome.next_skip, None);
        let outcome = scan_root(&root, "   ", &time_budget);
        assert_eq!(outcome.stop, StopReason::Complete);
        assert_eq!(outcome.scanned_files, 0);
        assert_eq!(outcome.next_skip, None);
    }

    #[test]
    fn scope_matches_directory_listing_hidden_generated_links_and_special_files() {
        let fixture = Fixture::new("root");
        fixture.write(".env", "needle hidden file\n");
        fixture.write(".hidden/secret.md", "needle hidden dir\n");
        fixture.write("node_modules/pkg/index.js", "needle modules\n");
        fixture.write("target/out.txt", "needle target\n");
        fixture.write("dist/app.js", "needle dist\n");
        fixture.write("build/app.js", "needle build\n");
        fixture.write("__pycache__/mod.pyc", "needle cache\n");
        fixture.write("venv/lib.py", "needle venv\n");
        fixture.write("a/node_modules/deep.md", "needle deep modules\n");
        fixture.write("a/target/deep.md", "needle deep target\n");
        fixture.write("a/visible/keep.md", "needle visible\n");
        fixture.write("a/.hidden-file", "needle hidden nested file\n");
        fixture.write("link-target.md", "needle link target\n");
        let outside = fixture.dir_path().join("outside-brw10");
        std::fs::create_dir_all(&outside).expect("outside dir");
        std::fs::write(outside.join("secret.md"), "needle outside secret\n").expect("outside file");

        #[cfg(unix)]
        let _special = {
            use std::os::unix::fs::symlink;
            use std::os::unix::net::UnixListener;
            symlink(outside.join("secret.md"), fixture.path("link-out.md")).expect("file symlink");
            symlink(&outside, fixture.path("link-out-dir")).expect("dir symlink");
            symlink("link-target.md", fixture.path("link-inside.md")).expect("inside symlink");
            let listener = UnixListener::bind(fixture.path("sock")).expect("unix socket");
            let fifo = std::process::Command::new("mkfifo")
                .arg(fixture.path("fifo"))
                .status()
                .expect("run mkfifo");
            assert!(
                fifo.success(),
                "mkfifo must succeed for the special-file case"
            );
            listener
        };

        let root = canonical(fixture.root());
        let budget = SearchBudget::default();
        // Hidden files and hidden/generated directories are searched at every
        // depth, matching what the directory page lists. Symlinks and special
        // entries never contribute content; only ordinary files are counted.
        let outcome = scan_root(&root, "needle", &budget);
        assert_eq!(
            outcome
                .items
                .iter()
                .map(|item| item.path.as_str())
                .collect::<Vec<_>>(),
            vec![
                ".env",
                ".hidden/secret.md",
                "__pycache__/mod.pyc",
                "a/.hidden-file",
                "a/node_modules/deep.md",
                "a/target/deep.md",
                "a/visible/keep.md",
                "build/app.js",
                "dist/app.js",
                "link-target.md",
                "node_modules/pkg/index.js",
                "target/out.txt",
                "venv/lib.py",
            ]
        );
        assert_eq!(outcome.scanned_files, 13);
        assert!(!outcome.partial);
        assert!(outcome.items.iter().all(|item| item.kind == HitKind::File));
        assert!(outcome.items.iter().all(|item| item.line_count == 1));

        // Generated directories and their files are path hits; a directory hit
        // is a path-match entry with no content lines, sorted by lowercased path
        // together with file hits.
        let modules = scan_root(&root, "node_modules", &budget);
        assert_eq!(
            item_paths_from_scan(&modules),
            vec![
                "a/node_modules",
                "a/node_modules/deep.md",
                "node_modules",
                "node_modules/pkg",
                "node_modules/pkg/index.js",
            ]
        );
        assert_eq!(
            modules
                .items
                .iter()
                .map(|item| item.kind)
                .collect::<Vec<_>>(),
            vec![
                HitKind::Dir,
                HitKind::File,
                HitKind::Dir,
                HitKind::Dir,
                HitKind::File
            ]
        );
        for item in &modules.items {
            assert!(item.path_match);
            assert_eq!(item.line_count, 0);
            assert!(item.lines.is_empty());
        }

        // The root itself has no relative path and is never a hit.
        assert!(scan_root(&root, "root", &budget).items.is_empty());

        #[cfg(unix)]
        {
            // Symlinks stay file rows: only their own names/paths match, target
            // content is never read and a directory link is not walked.
            let links = scan_root(&root, "link-", &budget);
            assert_eq!(
                item_paths_from_scan(&links),
                vec![
                    "link-inside.md",
                    "link-out-dir",
                    "link-out.md",
                    "link-target.md"
                ]
            );
            assert!(links.items.iter().all(|item| item.kind == HitKind::File));
            assert!(
                links
                    .items
                    .iter()
                    .all(|item| item.line_count == 0 && item.lines.is_empty())
            );
            // Neither the out-of-root symlink target nor the linked directory
            // ("link-out-dir/secret.md") enters results or content matching.
            assert_eq!(
                item_paths_from_scan(&scan_root(&root, "secret", &budget)),
                vec![".hidden/secret.md"]
            );
            assert!(scan_root(&root, "outside", &budget).items.is_empty());
            // FIFO and socket are file rows matched by path only.
            for name in ["sock", "fifo"] {
                let hit = scan_root(&root, name, &budget);
                assert_eq!(item_paths_from_scan(&hit), vec![name]);
                assert_eq!(hit.items[0].kind, HitKind::File);
                assert!(hit.items[0].path_match);
                assert_eq!(hit.items[0].line_count, 0);
                assert!(hit.items[0].lines.is_empty());
            }
        }
    }

    #[test]
    fn media_archives_and_known_binary_types_skip_content_but_keep_path_hits() {
        let fixture = Fixture::new("root");
        fixture.write_bytes("image.png", b"\x89PNG\r\n\x1a\nneedle in png");
        fixture.write_bytes("clip.mp4", b"needle in video");
        fixture.write_bytes("sound.mp3", b"needle in audio");
        fixture.write_bytes("doc.pdf", b"needle in pdf");
        fixture.write_bytes("font.woff2", b"needle in font");
        fixture.write_bytes("app.exe", b"needle in exe");
        fixture.write_bytes("records.mdb", b"needle in access db");
        fixture.write_bytes("report.docx", b"needle in office doc");
        fixture.write_bytes("blob.bin", b"needle in bin");
        fixture.write_bytes("bundle.tar.gz", b"needle in targz");
        write_zip(
            &fixture.path("arch.zip"),
            &[
                ("inside.txt", &b"needle inside zip"[..]),
                ("doc.md", &b"needle zip md"[..]),
            ],
        );
        let root = canonical(fixture.root());
        let budget = SearchBudget::default();

        let by_content = scan_root(&root, "needle", &budget);
        assert!(
            by_content.items.is_empty(),
            "binary content must not match: {:?}",
            by_content
                .items
                .iter()
                .map(|item| item.path.as_str())
                .collect::<Vec<_>>()
        );
        for name in [
            "image.png",
            "clip.mp4",
            "sound.mp3",
            "doc.pdf",
            "font.woff2",
            "app.exe",
            "records.mdb",
            "report.docx",
            "blob.bin",
            "bundle.tar.gz",
            "arch.zip",
        ] {
            let path_needle = name.split('.').next().expect("stem");
            let outcome = scan_root(&root, path_needle, &budget);
            let hit = outcome
                .items
                .iter()
                .find(|item| item.path == name)
                .unwrap_or_else(|| panic!("path hit for {name} at {path_needle}"));
            assert!(hit.path_match, "{name}");
            assert_eq!(hit.line_count, 0, "{name}");
            assert!(hit.lines.is_empty(), "{name}");
        }
    }

    #[test]
    fn unknown_extensions_sniff_and_bom_encodings_are_decoded() {
        let fixture = Fixture::new("root");
        fixture.write("mystery.qqq", "mystery_needle text\n");
        fixture.write("noext", "noext_needle text\n");
        fixture.write_bytes("unknown_nul.qqq", b"unknown_nul_marker\0binary\n");
        fixture.write_bytes("unknown_utf32.qqq", &utf32le("unknown_utf32_marker\n"));
        fixture.write_bytes("unknown_utf16.qqq", &utf16le("unknown_utf16_needle text\n"));
        fixture.write_bytes("gbk.txt", &GBK.encode("中文搜索 gbk_needle\n").0);
        fixture.write_bytes("utf16.txt", &utf16le("utf16_needle 文本内容\n"));
        fixture.write_bytes("utf32.txt", &utf32le("utf32_marker\n"));
        fixture.write_bytes("utf32-page.md", &utf32le("utf32_markdown_marker\n"));
        fixture.write_bytes("utf32-name-needle.txt", &utf32le("needle\n"));
        fixture.write_bytes("bad.txt", b"bad_needle \x80\x81\xff\n");
        fixture.write("Dockerfile", "RUN echo docker_needle\n");
        let root = canonical(fixture.root());
        let budget = SearchBudget::default();

        for (query, expected) in [
            ("mystery_needle", "mystery.qqq"),
            ("noext_needle", "noext"),
            ("unknown_utf16_needle", "unknown_utf16.qqq"),
            ("中文搜索", "gbk.txt"),
            ("gbk_needle", "gbk.txt"),
            ("utf16_needle", "utf16.txt"),
            ("文本内容", "utf16.txt"),
            ("bad_needle", "bad.txt"),
            ("docker_needle", "Dockerfile"),
        ] {
            let outcome = scan_root(&root, query, &budget);
            assert!(
                outcome.items.iter().any(|item| item.path == expected),
                "{query} should match {expected}: {:?}",
                outcome
                    .items
                    .iter()
                    .map(|item| item.path.as_str())
                    .collect::<Vec<_>>()
            );
        }
        for query in [
            "unknown_nul_marker",
            "unknown_utf32_marker",
            "utf32_marker",
            "utf32_markdown_marker",
        ] {
            let outcome = scan_root(&root, query, &budget);
            assert!(
                outcome.items.is_empty(),
                "{query} must not match binary/UTF-32 content: {:?}",
                outcome
                    .items
                    .iter()
                    .map(|item| item.path.as_str())
                    .collect::<Vec<_>>()
            );
        }
        let utf32_name = scan_root(&root, "needle", &budget);
        let hit = utf32_name
            .items
            .iter()
            .find(|item| item.path == "utf32-name-needle.txt")
            .expect("UTF-32 path hit");
        assert!(hit.path_match);
        assert_eq!(hit.line_count, 0);
    }

    #[test]
    fn size_limit_reads_exactly_two_mib_and_skips_larger_files() {
        let fixture = Fixture::new("root");
        let mut exact = String::from("exact_limit_needle\n");
        let pad = MAX_FILE_BYTES as usize - exact.len();
        exact.push_str(&"x".repeat(pad));
        assert_eq!(exact.len() as u64, MAX_FILE_BYTES);
        fixture.write("exact.txt", &exact);
        let mut over = String::from("over_limit_needle\n");
        over.push_str(&"x".repeat(MAX_FILE_BYTES as usize));
        over.push_str("\nend\n");
        assert!(over.len() as u64 > MAX_FILE_BYTES);
        fixture.write("over.txt", &over);
        fixture.write("over-limit-needle.txt", &over);
        let root = canonical(fixture.root());
        let budget = SearchBudget::default();

        let exact_hit = scan_root(&root, "exact_limit_needle", &budget);
        assert_eq!(item_paths_from_scan(&exact_hit), vec!["exact.txt"]);
        let over_hit = scan_root(&root, "over_limit_needle", &budget);
        assert!(
            over_hit.items.is_empty(),
            "metadata above the limit skips content"
        );
        // Over-limit files still match by path only.
        let by_path = scan_root(&root, "over-limit-needle", &budget);
        let hit = by_path
            .items
            .iter()
            .find(|item| item.path == "over-limit-needle.txt")
            .expect("over-limit path hit");
        assert!(hit.path_match);
        assert_eq!(hit.line_count, 0);
        assert!(hit.lines.is_empty());
        let over_path = scan_root(&root, "over.txt", &budget);
        assert_eq!(over_path.items.len(), 1);
        assert!(over_path.items[0].path_match);
        assert_eq!(over_path.items[0].line_count, 0);
    }

    fn item_paths_from_scan(outcome: &mirador::server::search::ScanOutcome) -> Vec<&str> {
        outcome
            .items
            .iter()
            .map(|item| item.path.as_str())
            .collect()
    }

    #[tokio::test]
    async fn content_line_hrefs_carry_the_first_match_char_range_in_the_displayed_line() {
        let fixture = Fixture::new("root");
        fixture.write("indented.txt", "   needle starts here\n");
        fixture.write("unicode.txt", "前缀 needle 后缀\n");
        fixture.write("crlf.txt", "a needle b\r\n");
        let long = format!("{}needle{}", "x".repeat(5000), "y".repeat(5000));
        fixture.write("long.txt", &format!("{long}\n"));
        let router = search_app(fixture.root());
        let reply = get(&router, &search_uri("needle")).await;
        assert_eq!(reply.status, StatusCode::OK);
        let json = reply.json();
        let href = |path: &str| {
            item(&json, path)["lines"][0]["href"]
                .as_str()
                .expect("href")
                .to_string()
        };
        // 1-based inclusive char columns in the displayed line; leading
        // whitespace counts and soft-wrap-sized lines use the same form.
        assert_eq!(href("indented.txt"), "/indented.txt#L1C4-9");
        assert_eq!(href("unicode.txt"), "/unicode.txt#L1C4-9");
        assert_eq!(href("crlf.txt"), "/crlf.txt#L1C3-8");
        assert_eq!(href("long.txt"), "/long.txt#L1C5001-5006");
        assert_eq!(
            item(&json, "indented.txt")["lines"][0]["text"],
            "needle starts here"
        );
    }

    #[tokio::test]
    async fn hrefs_encode_paths_and_choose_raw_line_links_by_file_class() {
        let fixture = Fixture::new("root");
        fixture.write("docs/Guide.md", "# Guide\n\nneedle in markdown\n");
        fixture.write("page.html", "<!doctype html>\n<p>needle in html</p>\n");
        fixture.write("page.xhtml", "<html>\nbody needle in xhtml\n</html>\n");
        fixture.write("plain.txt", "needle in text\n");
        fixture.write("中文 目录/note file.txt", "needle in unicode\n");
        fixture.write("weird #%name.md", "needle weird\n");
        fixture.write(
            "many.html",
            "needle 1\nno\nneedle 3\nno\nneedle 5\nno\nneedle 7\nno\nneedle 9\n",
        );
        let router = search_app(fixture.root());
        let reply = get(&router, &search_uri("needle")).await;
        assert_eq!(reply.status, StatusCode::OK);
        assert_json_headers(&reply);
        let json = reply.json();
        let mut top_keys = json
            .as_object()
            .expect("object")
            .keys()
            .cloned()
            .collect::<Vec<_>>();
        top_keys.sort();
        assert_eq!(
            top_keys,
            vec![
                "hasMore",
                "items",
                "nextCursor",
                "partial",
                "scannedFiles",
                "stop",
                "tookMs",
            ]
        );
        assert_eq!(json["partial"], false);
        assert_eq!(json["stop"], "complete");
        assert_eq!(json["hasMore"], false);
        assert!(json["nextCursor"].is_null());
        assert!(json["tookMs"].is_u64());
        assert!(json["scannedFiles"].as_u64().expect("scanned") >= 7);

        let markdown = item(&json, "docs/Guide.md");
        assert_eq!(markdown["pathMatch"], false);
        assert_eq!(markdown["href"], "/docs/");
        assert_eq!(markdown["lineCount"], 1);
        assert_eq!(markdown["lines"][0]["line"], 3);
        assert_eq!(markdown["lines"][0]["text"], "needle in markdown");
        assert_eq!(markdown["lines"][0]["href"], "/docs/Guide.md?raw=1#L3C1-6");
        let mut line_keys = markdown["lines"][0]
            .as_object()
            .expect("line object")
            .keys()
            .cloned()
            .collect::<Vec<_>>();
        line_keys.sort();
        assert_eq!(line_keys, vec!["href", "line", "text"]);
        let mut item_keys = markdown
            .as_object()
            .expect("item")
            .keys()
            .cloned()
            .collect::<Vec<_>>();
        item_keys.sort();
        assert_eq!(
            item_keys,
            vec!["href", "kind", "lineCount", "lines", "path", "pathMatch"]
        );
        assert_eq!(markdown["kind"], "file");

        let html = item(&json, "page.html");
        assert_eq!(html["href"], "/");
        assert_eq!(html["lines"][0]["href"], "/page.html?raw=1#L2C4-9");
        let xhtml = item(&json, "page.xhtml");
        assert_eq!(xhtml["href"], "/");
        assert_eq!(xhtml["lines"][0]["href"], "/page.xhtml?raw=1#L2C6-11");
        let text = item(&json, "plain.txt");
        assert_eq!(text["href"], "/");
        assert_eq!(text["lines"][0]["href"], "/plain.txt#L1C1-6");

        let unicode_rel = "中文 目录/note file.txt";
        let unicode = item(&json, unicode_rel);
        assert_eq!(unicode["href"], format!("{}/", url_path("中文 目录")));
        assert_eq!(
            unicode["lines"][0]["href"],
            format!("{}#L1C1-6", url_path(unicode_rel))
        );
        let weird_rel = "weird #%name.md";
        let weird = item(&json, weird_rel);
        assert_eq!(weird["href"], "/");
        assert_eq!(
            weird["lines"][0]["href"],
            format!("{}?raw=1#L1C1-6", url_path(weird_rel))
        );
        assert!(weird["href"].as_str().expect("href").starts_with('/'));
        assert!(!weird["href"].as_str().expect("href").contains('#'));

        let many = item(&json, "many.html");
        assert_eq!(many["lineCount"], 5);
        assert_eq!(line_numbers(many), vec![1, 3, 5, 7, 9]);
        assert_eq!(many["lines"].as_array().expect("lines").len(), 5);
        assert_eq!(many["lines"][4]["href"], "/many.html?raw=1#L9C1-6");
        for entry in json["items"].as_array().expect("items") {
            let href = entry["href"].as_str().expect("item href");
            assert!(href.starts_with('/'), "{href}");
            let path = entry["path"].as_str().expect("item path");
            assert!(!path.starts_with('/'), "{path}");
            assert!(!path.contains('\\'), "{path}");
            assert_eq!(entry["kind"], "file", "{path}");
            // File headers link to the file's parent directory page; only
            // content lines open the file (at the source line).
            let expected_dir = match path.rsplit_once('/') {
                Some((dir, _)) => format!("{}/", url_path(dir)),
                None => "/".to_string(),
            };
            assert_eq!(href, expected_dir, "{path}");
            let page = url_path(path);
            for line in entry["lines"].as_array().expect("lines") {
                let line_href = line["href"].as_str().expect("line href");
                assert!(
                    line_href.starts_with(&format!("{page}#"))
                        || line_href.starts_with(&format!("{page}?raw=1#")),
                    "{line_href} vs {page}"
                );
            }
        }
    }
    include!("_search_pagination.rs");
}

#[path = "_search_dir_hits.rs"]
mod brw_11_directory_hits;

#[path = "_search_scopes.rs"]
mod brw_12_search_scopes;
