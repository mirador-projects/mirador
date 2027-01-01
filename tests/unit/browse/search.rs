//! BRW-10: global search endpoint, streaming scanner, encoding and href contract.
//!
//! The endpoint has one response form: an application/x-ndjson stream of
//! hit / progress / done events. There is no pagination, cursor, result
//! limit, query length limit, file size limit, per-file line cap or file/time
//! budget; scope selects name (default) or content. Content hits are one
//! matched physical line each (kind = "line", complete displayed text), name
//! hits are file/directory rows; all lines of a file are streamed without a
//! cap.

mod brw_10_global_search {
    use std::path::Path;

    use axum::Router;
    use axum::http::{Method, StatusCode};
    use encoding_rs::GBK;
    use mirador::test_support::roots::{RESERVED_ROOT_NAMES, RootEntry, RootName, RootSet};
    use mirador::test_support::server::search::{
        HitKind, PROGRESS_EVERY_FILES, SearchQueryError, SearchScope, parse_query, parse_scope,
        stream_content, stream_names,
    };
    use mirador::test_support::server::{AppState, app};

    use crate::common::*;

    fn search_app(root: &Path) -> Router {
        app(AppState::new(canonical(root), 0).with_isolated_archive_temp())
    }

    fn search_app_with_max_preview(root: &Path, max_preview: u64) -> Router {
        app(AppState::new(canonical(root), max_preview).with_isolated_archive_temp())
    }

    fn multi_app(entries: &[(&str, &Path)]) -> Router {
        let roots = entries
            .iter()
            .map(|(name, path)| {
                RootEntry::new(RootName::parse(name).expect("root name"), canonical(path))
            })
            .collect();
        let set = RootSet::from_entries(roots).expect("root set");
        app(AppState::with_roots(set, 0).with_isolated_archive_temp())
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

    fn search_uri(query: &str) -> String {
        format!("/_search?__mirador=search&q={}", url_segment(query))
    }

    fn scoped_uri(scope: &str, query: &str) -> String {
        format!(
            "/_search?__mirador=search&q={}&scope={}",
            url_segment(query),
            url_segment(scope)
        )
    }

    fn prefix_search_uri(prefix: &str, query: &str) -> String {
        format!("{prefix}_search?__mirador=search&q={}", url_segment(query))
    }

    fn prefix_scoped_uri(prefix: &str, scope: &str, query: &str) -> String {
        format!(
            "{prefix}_search?__mirador=search&q={}&scope={}",
            url_segment(query),
            url_segment(scope)
        )
    }

    fn assert_json_headers(reply: &Reply) {
        assert_eq!(
            reply.header("content-type"),
            JSON_CONTENT_TYPE,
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

    #[test]
    fn constants_and_pure_query_and_scope_parser_contract() {
        assert_eq!(PROGRESS_EVERY_FILES, 500);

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
        // There is no query length cap: 100, 101 and much longer queries parse.
        for length in [100usize, 101, 1_000] {
            let long = "中".repeat(length);
            assert_eq!(
                parse_query(Some(&format!("q={}", url_segment(&long)))),
                Ok(long),
                "query of {length} chars"
            );
            let ascii = "x".repeat(length);
            assert_eq!(
                parse_query(Some(&format!("q={}", url_segment(&ascii)))),
                Ok(ascii),
                "query of {length} ascii chars"
            );
        }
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
        assert_eq!(SearchQueryError::EmptyQuery.code(), "empty_query");
        assert_eq!(SearchQueryError::InvalidQuery.code(), "invalid_query");
        assert_eq!(SearchQueryError::InvalidScope.code(), "invalid_scope");

        // scope is optional and defaults to name; the legacy all scope is
        // removed and rejected like any other unknown value.
        assert_eq!(parse_scope(None), Ok(SearchScope::Name));
        assert_eq!(parse_scope(Some("q=x")), Ok(SearchScope::Name));
        assert_eq!(parse_scope(Some("scope=name")), Ok(SearchScope::Name));
        assert_eq!(parse_scope(Some("scope=content")), Ok(SearchScope::Content));
        assert_eq!(
            parse_scope(Some("%73cope=content")),
            Ok(SearchScope::Content)
        );
        assert_eq!(
            parse_scope(Some("scope=name&scope=content")),
            Ok(SearchScope::Content)
        );
        assert_eq!(
            parse_scope(Some("scope=content&scope=name")),
            Ok(SearchScope::Name)
        );
        assert_eq!(SearchScope::parse("name"), Some(SearchScope::Name));
        assert_eq!(SearchScope::parse("content"), Some(SearchScope::Content));
        assert_eq!(SearchScope::parse("all"), None);
        for raw in [
            "scope=all",
            "scope=",
            "scope=NAME",
            "scope=text",
            "scope=names",
            "scope=all,name",
            "scope=%61ll",
        ] {
            assert_eq!(
                parse_scope(Some(raw)),
                Err(SearchQueryError::InvalidScope),
                "{raw}"
            );
        }
        assert_eq!(
            parse_scope(Some("scope=%ZZ")),
            Err(SearchQueryError::InvalidQuery)
        );
        assert_eq!(
            parse_scope(Some("scope=name&other=%ZZ")),
            Err(SearchQueryError::InvalidQuery)
        );
        assert_eq!(SearchScope::Name.as_str(), "name");
        assert_eq!(SearchScope::Content.as_str(), "content");
        // A legacy cursor parameter is ignored: it is not parsed, validated
        // or bound to anything; only URL-level encoding damage still fails.
        assert_eq!(
            parse_query(Some("q=x&cursor=v2.content.51.0000000000000000")),
            Ok("x".to_string())
        );
        assert_eq!(
            parse_scope(Some("q=x&cursor=v2.content.51.0000000000000000")),
            Ok(SearchScope::Name)
        );
        assert_eq!(
            parse_query(Some("q=x&cursor=%ZZ")),
            Err(SearchQueryError::InvalidQuery)
        );
    }

    #[tokio::test]
    async fn query_and_scope_errors_are_json_with_shared_headers_and_no_echo() {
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

        // Queries longer than the removed 100-char limit are accepted (200
        // NDJSON stream), for both scopes; there is no query_too_long error.
        for length in [100usize, 101, 500] {
            let long = "x".repeat(length);
            for uri in [
                format!("/_search?__mirador=search&q={}", url_segment(&long)),
                format!(
                    "/_search?__mirador=search&q={}&scope=content",
                    url_segment(&long)
                ),
            ] {
                let reply = get(&router, &uri).await;
                let stream = stream_events(&reply);
                let counts = assert_stream_contract(&stream);
                assert_eq!(counts.hits, 0, "{uri}");
                assert_eq!(counts.scanned_files, 1, "{uri}");
                assert!(!reply.text().contains("query_too_long"), "{uri}");
            }
        }

        for uri in [
            "/_search?__mirador=search&q=%ZZ",
            "/_search?__mirador=search&q=%E4",
            "/_search?__mirador=search&q=%",
            "/_search?__mirador=search&q=needle&extra=%ZZ",
            "/_search?__mirador=search&q=needle&extra=%E4",
        ] {
            let reply = get(&router, uri).await;
            assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{uri}");
            assert_json_headers(&reply);
            assert_eq!(
                reply.json(),
                serde_json::json!({ "error": "invalid_query" })
            );
            assert!(!reply.text().contains("needle_body"));
        }

        for uri in [
            "/_search?__mirador=search&q=needle_body&scope=all",
            "/_search?__mirador=search&q=needle_body&scope=",
            "/_search?__mirador=search&q=needle_body&scope=bad",
            "/_search?__mirador=search&q=needle_body&scope=NAME",
        ] {
            let reply = get(&router, uri).await;
            assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{uri}");
            assert_json_headers(&reply);
            assert_eq!(
                reply.json(),
                serde_json::json!({ "error": "invalid_scope" })
            );
            assert!(!reply.text().contains("needle_body"));
            assert_ne!(reply.content_type(), NDJSON_CONTENT_TYPE);
        }

        // Encoded parameter names still reach q, and duplicate q keeps the
        // last value (the HashMap convention of the other internal routes).
        let reply = get(
            &router,
            "/_search?__mirador=search&%71=needle_body&scope=content",
        )
        .await;
        assert_eq!(stream_paths(&stream_events(&reply)), vec!["doc.md"]);
        let reply = get(
            &router,
            "/_search?%5F%5Fmirador=search&q=needle_body&scope=content",
        )
        .await;
        assert_eq!(stream_paths(&stream_events(&reply)), vec!["doc.md"]);
        let reply = get(
            &router,
            "/_search?__mirador=search&q=missing&q=needle_body&scope=content",
        )
        .await;
        assert_eq!(stream_paths(&stream_events(&reply)), vec!["doc.md"]);
        let reply = get(
            &router,
            "/_search?__mirador=search&q=needle_body&q=missing&scope=content",
        )
        .await;
        let stream = stream_events(&reply);
        assert!(stream_paths(&stream).is_empty());
        assert_stream_contract(&stream);
    }

    #[tokio::test]
    async fn query_is_trimmed_and_decoded_exactly_once() {
        let fixture = Fixture::new("root");
        fixture.write("space.txt", "hello world\nhello+world\n");
        fixture.write("doc.md", "# T\n\nneedle in doc\n");
        let router = search_app(fixture.root());

        let reply = get(&router, &scoped_uri("content", "  needle  ")).await;
        let stream = stream_events(&reply);
        assert_eq!(stream_paths(&stream), vec!["doc.md"]);
        let hit = stream_item(&stream, "doc.md");
        assert_eq!(hit["kind"], "line");
        assert_eq!(hit["line"], 3);
        assert_eq!(hit["text"], "needle in doc");
        assert_eq!(hit["href"], "/doc.md?raw=1#L3C1-6");
        assert_eq!(hit["locate"], true);
        let reply = get(&router, &scoped_uri("content", "needle in doc")).await;
        assert_eq!(stream_paths(&stream_events(&reply)), vec!["doc.md"]);
        // + and %20 are one space; %2B is a literal plus. Internal
        // spaces participate in the literal match.
        let reply = get(
            &router,
            "/_search?__mirador=search&q=hello+world&scope=content",
        )
        .await;
        let stream = stream_events(&reply);
        let space = stream_item(&stream, "space.txt");
        assert_eq!(space["line"], 1);
        assert_eq!(space["text"], "hello world");
        let reply = get(
            &router,
            "/_search?__mirador=search&q=hello%2Bworld&scope=content",
        )
        .await;
        let stream = stream_events(&reply);
        let space = stream_item(&stream, "space.txt");
        assert_eq!(space["line"], 2);
        assert_eq!(space["text"], "hello+world");
        let reply = get(
            &router,
            "/_search?__mirador=search&q=hello%20world&scope=content",
        )
        .await;
        assert_eq!(stream_item(&stream_events(&reply), "space.txt")["line"], 1);
        let reply = get(
            &router,
            "/_search?__mirador=search&q=++hello+world++&scope=content",
        )
        .await;
        assert_eq!(stream_item(&stream_events(&reply), "space.txt")["line"], 1);
        // Literal matching: no regex, no multi-word splitting.
        let reply = get(&router, &scoped_uri("content", "needle doc")).await;
        assert!(stream_paths(&stream_events(&reply)).is_empty());
        let reply = get(&router, &scoped_uri("content", "n.edle")).await;
        assert!(stream_paths(&stream_events(&reply)).is_empty());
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
            assert_ne!(reply.header("content-type"), JSON_CONTENT_TYPE);
            assert_ne!(reply.header("content-type"), NDJSON_CONTENT_TYPE);
        }
        let reply = get(&router, &search_uri("doc")).await;
        let stream = stream_events(&reply);
        assert_stream_contract(&stream);
        assert_eq!(stream_paths(&stream), vec!["doc.md"]);
        let hit = stream_item(&stream, "doc.md");
        assert_eq!(hit["kind"], "file");
        assert_eq!(hit["href"], "/");
        assert_eq!(hit["pathMatch"], true);
        assert_eq!(hit["lineCount"], 0);
        assert_eq!(hit["lines"], serde_json::json!([]));
        let reply = get(&router, &scoped_uri("content", "needle_body")).await;
        let stream = stream_events(&reply);
        let hit = stream_item(&stream, "doc.md");
        assert_eq!(hit["kind"], "line");
        assert_eq!(hit["line"], 3);
        assert_eq!(hit["text"], "needle_body");
        assert_eq!(hit["href"], "/doc.md?raw=1#L3C1-11");
        assert_eq!(hit["locate"], true);
        // /search stays an ordinary file path; a marker on a normal page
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
        let reply = get(&router, &scoped_uri("content", "needle_body")).await;
        let stream = stream_events(&reply);
        let real = stream_item(&stream, "_search");
        assert_eq!(real["kind"], "line");
        assert_eq!(real["line"], 1);
        assert_eq!(real["text"], "real_search_file_marker needle_body");
        assert_eq!(real["href"], "/_search#L1C25-35");
        assert_eq!(real["locate"], true);
        assert_eq!(reply.header("content-type"), NDJSON_CONTENT_TYPE);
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
        let reply = get(&dir_router, &scoped_uri("content", "needle_inside")).await;
        let stream = stream_events(&reply);
        assert_eq!(stream_paths(&stream), vec!["_search/inside.md"]);
        let inside = stream_item(&stream, "_search/inside.md");
        assert_eq!(inside["kind"], "line");
        assert_eq!(inside["line"], 3);
        assert_eq!(inside["text"], "needle_inside");
        assert_eq!(inside["href"], "/_search/inside.md?raw=1#L3C1-13");
        assert_eq!(inside["locate"], true);
    }

    #[tokio::test]
    async fn method_matrix_and_head_contract() {
        let fixture = Fixture::new("root");
        fixture.write("doc.md", "# Doc\n\nneedle_body\n");
        let router = search_app(fixture.root());

        for (method, uri) in [
            (
                Method::POST,
                "/_search?__mirador=search&q=needle_body&scope=content",
            ),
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

        // HEAD mirrors the stream headers without starting a scan: NDJSON type,
        // no-store/nosniff, Content-Length 0 and an empty body. Long queries are
        // accepted here too (no query_too_long).
        let mut head_ok_uris = vec![
            "/_search?__mirador=search&q=needle_body&scope=content".to_string(),
            search_uri("needle_body"),
            "/_search?__mirador=search&q=needle_body&scope=name".to_string(),
        ];
        head_ok_uris.push(format!(
            "/_search?__mirador=search&q={}&scope=content",
            "x".repeat(101)
        ));
        head_ok_uris.push(format!("/_search?__mirador=search&q={}", "y".repeat(1_000)));
        for uri in head_ok_uris {
            let reply = head(&router, &uri).await;
            assert_eq!(reply.status, StatusCode::OK, "{uri}");
            assert_eq!(reply.header("content-type"), NDJSON_CONTENT_TYPE, "{uri}");
            assert_eq!(reply.header("cache-control"), "no-store", "{uri}");
            assert_eq!(reply.header("x-content-type-options"), "nosniff", "{uri}");
            assert_eq!(reply.header("content-length"), "0", "{uri}");
            assert!(reply.body.is_empty(), "{uri}");
        }
        for uri in [
            "/_search?__mirador=search".to_string(),
            "/_search?__mirador=search&q=%ZZ".to_string(),
            "/_search?__mirador=search&q=".to_string(),
            "/_search?__mirador=search&q=needle_body&scope=all".to_string(),
            "/_search?__mirador=search&q=needle_body&scope=".to_string(),
        ] {
            let reply = head(&router, &uri).await;
            assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{uri}");
            assert_eq!(reply.header("content-type"), JSON_CONTENT_TYPE, "{uri}");
            assert_eq!(reply.header("cache-control"), "no-store", "{uri}");
            assert_eq!(reply.header("x-content-type-options"), "nosniff", "{uri}");
            assert_eq!(reply.header("content-length"), "0", "{uri}");
            assert!(reply.body.is_empty(), "{uri}");
        }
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

        let reply = get(
            &router,
            &prefix_scoped_uri("/alpha/", "content", "beta_needle"),
        )
        .await;
        let stream = stream_events(&reply);
        assert!(stream_paths(&stream).is_empty());
        let counts = assert_stream_contract(&stream);
        assert_eq!(
            counts.scanned_files, 2,
            "alpha.md and the real _search file"
        );

        let reply = get(
            &router,
            &prefix_scoped_uri("/alpha/", "content", "alpha_needle"),
        )
        .await;
        let stream = stream_events(&reply);
        assert_eq!(stream_paths(&stream), vec!["alpha.md"]);
        let alpha_item = stream_item(&stream, "alpha.md");
        assert_eq!(alpha_item["kind"], "line");
        assert_eq!(alpha_item["line"], 3);
        assert_eq!(alpha_item["text"], "alpha_needle");
        assert_eq!(alpha_item["href"], "/alpha/alpha.md?raw=1#L3C1-12");
        assert_eq!(alpha_item["locate"], true);
        assert!(
            alpha_item.get("pathMatch").is_none(),
            "content line items never carry pathMatch: {alpha_item}"
        );

        let reply = get(
            &router,
            &prefix_scoped_uri("/beta/", "content", "beta_needle"),
        )
        .await;
        let stream = stream_events(&reply);
        assert_eq!(stream_paths(&stream), vec!["beta.md"]);
        let beta_item = stream_item(&stream, "beta.md");
        assert_eq!(beta_item["kind"], "line");
        assert_eq!(beta_item["href"], "/beta/beta.md?raw=1#L3C1-11");

        let root_segment = url_segment("文档 空间");
        let prefix = format!("/{root_segment}/");
        let reply = get(
            &router,
            &prefix_scoped_uri(&prefix, "content", "needle_multi"),
        )
        .await;
        let stream = stream_events(&reply);
        assert_eq!(stream_paths(&stream), vec!["guide/note.md"]);
        let note = stream_item(&stream, "guide/note.md");
        assert_eq!(note["kind"], "line");
        assert_eq!(note["line"], 3);
        assert_eq!(note["text"], "needle_multi");
        assert_eq!(note["href"], format!("{prefix}guide/note.md?raw=1#L3C1-12"));
        assert_eq!(note["locate"], true);

        // Multi-root default scope is name: only the path match, no content
        // lines and no content-only files.
        let reply = get(&router, &prefix_search_uri("/alpha/", "alpha")).await;
        let stream = stream_events(&reply);
        assert_eq!(stream_paths(&stream), vec!["alpha.md"]);
        let alpha_name = stream_item(&stream, "alpha.md");
        assert_eq!(alpha_name["kind"], "file");
        assert_eq!(alpha_name["href"], "/alpha/");
        assert_eq!(alpha_name["pathMatch"], true);
        assert_eq!(alpha_name["lineCount"], 0);
        assert_eq!(alpha_name["lines"], serde_json::json!([]));

        // Origin-level /_search is not an endpoint in multi-root profiles.
        let reply = get(&router, &scoped_uri("content", "needle_multi")).await;
        assert_eq!(reply.status, StatusCode::NOT_FOUND);
        assert!(!reply.text().contains("needle_multi"));
        let reply = get(
            &router,
            "/unknown/_search?__mirador=search&q=needle&scope=content",
        )
        .await;
        assert_eq!(reply.status, StatusCode::NOT_FOUND);
        let reply = call(&router, Method::POST, &search_uri("needle_multi")).await;
        assert_eq!(reply.status, StatusCode::METHOD_NOT_ALLOWED);
        assert_eq!(reply.header("allow"), "GET,HEAD");
        assert!(reply.body.is_empty());
        let reply = call(
            &router,
            Method::POST,
            &prefix_search_uri("/alpha/", "alpha_needle"),
        )
        .await;
        assert_eq!(reply.status, StatusCode::METHOD_NOT_ALLOWED);
        assert_eq!(reply.header("allow"), "GET,HEAD");

        // Real _search files keep their ordinary behavior without the marker
        // and never leak into a response when the marker selects the endpoint.
        let reply = get(&router, "/alpha/_search").await;
        assert_eq!(reply.status, StatusCode::OK);
        assert!(reply.text().contains("real_alpha_search_marker"));
        let reply = get(&router, "/alpha/_search?__mirador=wrong").await;
        assert!(reply.text().contains("real_alpha_search_marker"));
        let reply = get(&router, &prefix_scoped_uri("/alpha/", "content", "needle")).await;
        assert_eq!(reply.status, StatusCode::OK);
        assert!(!reply.text().contains("real_alpha_search_marker"));
        let reply = get(
            &router,
            "/alpha/_search?%5F%5Fmirador=search&q=alpha_needle&scope=content",
        )
        .await;
        assert_eq!(stream_paths(&stream_events(&reply)), vec!["alpha.md"]);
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
    fn content_and_name_scopes_order_case_and_physical_lines() {
        let fixture = Fixture::new("root");
        fixture.write("alpha/needle-path.txt", "no match in content\n");
        fixture.write("gamma/Needle-G.txt", "nothing here\n");
        fixture.write("notes/needle.md", "# Notes\n\ntext only\n");
        fixture.write("beta/other.md", "# Beta\n\nneedle in beta\n");
        fixture.write("docs/Guide.md", "# Guide\n\nNeedle uppercase\n");
        fixture.write("Z-Last.md", "needle in z\n");
        fixture.write(
            "multi.txt",
            "line1\nneedle line2\nline3\nNeedle line4\nline5\nneedle line6\nline7\nNEEDLE line8\nline9\nneedle line10\n",
        );
        fixture.write("crlf.txt", "first\r\nneedle in crlf\r\nlast\r\n");
        fixture.write("needle-doc.md", "# Both\n\nneedle in content\n");
        let root = canonical(fixture.root());

        // Content scope: one line hit per matched physical line, streamed in
        // walk order (root children sorted by name: Z-Last.md precedes alpha,
        // beta precedes crlf.txt, ...) and ascending line order within a file.
        let (lines, progress, summary) = content_scan(&root, "NEEDLE");
        assert!(summary.complete);
        assert!(progress.is_empty());
        assert_eq!(summary.scanned_files, 9);
        assert_eq!(
            line_paths(&lines),
            vec![
                "Z-Last.md",
                "beta/other.md",
                "crlf.txt",
                "docs/Guide.md",
                "multi.txt",
                "multi.txt",
                "multi.txt",
                "multi.txt",
                "multi.txt",
                "needle-doc.md"
            ]
        );
        let lines_for = |path: &str| {
            lines
                .iter()
                .filter(|line| line.path == path)
                .collect::<Vec<_>>()
        };
        let multi = lines_for("multi.txt");
        assert_eq!(
            multi.iter().map(|line| line.line).collect::<Vec<_>>(),
            vec![2, 4, 6, 8, 10]
        );
        assert_eq!(
            multi
                .iter()
                .map(|line| line.text.as_str())
                .collect::<Vec<_>>(),
            vec![
                "needle line2",
                "Needle line4",
                "needle line6",
                "NEEDLE line8",
                "needle line10"
            ]
        );
        for line in &multi {
            assert_eq!((line.match_start, line.match_end), (0, 6));
            assert!(line.locate);
        }
        let crlf = lines_for("crlf.txt");
        assert_eq!(crlf.len(), 1);
        assert_eq!(crlf[0].line, 2);
        assert_eq!(crlf[0].text, "needle in crlf");
        assert_eq!((crlf[0].match_start, crlf[0].match_end), (0, 6));
        let both = lines_for("needle-doc.md");
        assert_eq!(both.len(), 1);
        assert_eq!(both[0].line, 3);
        assert_eq!(both[0].text, "needle in content");
        assert_eq!((both[0].match_start, both[0].match_end), (0, 6));

        // Name scope: global ranking (basename prefix tier, then depth, then
        // lowercased path); content-only files are absent and never read.
        let (name_hits, name_progress, name_summary) = name_scan(&root, "NEEDLE");
        assert!(name_summary.complete);
        assert!(name_progress.is_empty());
        assert_eq!(name_summary.scanned_files, 9);
        assert_eq!(
            hit_paths(&name_hits),
            vec![
                "needle-doc.md",
                "alpha/needle-path.txt",
                "gamma/Needle-G.txt",
                "notes/needle.md"
            ]
        );
        assert!(
            name_hits
                .iter()
                .all(|hit| hit.kind == HitKind::File && hit.path_match)
        );

        // Literal match: spaces stay exact, no regex, no fuzzy matching.
        let literal_fixture = Fixture::new("root");
        literal_fixture.write("literal.txt", "needle in a haystack\nneedle  double\n");
        let literal_root = canonical(literal_fixture.root());
        assert!(content_scan(&literal_root, "n.e").0.is_empty());
        assert!(content_scan(&literal_root, "needle double").0.is_empty());
        let (spaced, _, _) = content_scan(&literal_root, "needle  double");
        assert_eq!(spaced.len(), 1);
        assert_eq!(spaced[0].line, 2);
        assert_eq!(spaced[0].text, "needle  double");
        assert_eq!((spaced[0].match_start, spaced[0].match_end), (0, 14));
        let (one, _, _) = content_scan(&literal_root, "needle in");
        assert_eq!(one.len(), 1);
        assert_eq!(one[0].line, 1);
        assert_eq!(one[0].text, "needle in a haystack");
        assert_eq!((one[0].match_start, one[0].match_end), (0, 9));

        // Unicode lowercase mapping (not full case folding): ÄPFEL matches
        // äpfel; ß is not folded to ss.
        let unicode_fixture = Fixture::new("root");
        unicode_fixture.write("ÄPFEL.txt", "ÄPFEL and straße\n");
        unicode_fixture.write("content.txt", "ÄPFEL only\n");
        let unicode_root = canonical(unicode_fixture.root());
        let (umlaut, _, umlaut_summary) = content_scan(&unicode_root, "äpfel");
        assert!(umlaut_summary.complete);
        assert_eq!(umlaut_summary.scanned_files, 2);
        assert_eq!(
            line_paths(&umlaut),
            vec!["content.txt", "ÄPFEL.txt"],
            "walk order: content.txt sorts before ÄPFEL.txt"
        );
        assert_eq!(umlaut[0].text, "ÄPFEL only");
        assert_eq!(umlaut[1].text, "ÄPFEL and straße");
        assert_eq!((umlaut[0].match_start, umlaut[0].match_end), (0, 5));
        assert!(content_scan(&unicode_root, "STRASSE").0.is_empty());
        let (unicode_names, _, _) = name_scan(&unicode_root, "äpfel");
        assert_eq!(hit_paths(&unicode_names), vec!["ÄPFEL.txt"]);
        assert!(unicode_names[0].path_match);
        assert!(name_scan(&unicode_root, "STRASSE").0.is_empty());
    }

    #[test]
    fn full_lines_keep_trim_unicode_and_first_match_spans() {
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

        let (lines, _, summary) = content_scan(&root, "needle");
        assert!(summary.complete);
        let find = |path: &str| {
            lines
                .iter()
                .find(|line| line.path == path)
                .unwrap_or_else(|| panic!("missing {path}"))
        };
        // The complete displayed line is kept verbatim: no trimming, no
        // truncation and no snippet ellipsis, with the span including the
        // leading whitespace.
        let trimmed = find("trim.txt");
        assert_eq!(trimmed.text, "   needle trimmed   ");
        assert_eq!((trimmed.match_start, trimmed.match_end), (3, 9));
        assert_eq!(trimmed.line, 1);
        let long = find("long.txt");
        assert_eq!(
            long.text,
            format!("{}NeEdLe{}", "a".repeat(400), "b".repeat(400))
        );
        assert_eq!(long.text.chars().count(), 806);
        assert!(!long.text.contains('…'));
        assert_eq!((long.match_start, long.match_end), (400, 406));
        let short = find("short.txt");
        assert_eq!(short.text, "needle at start");
        assert_eq!((short.match_start, short.match_end), (0, 6));

        // İ lowercases to two code points; the full line stays intact and the
        // span maps back to the original character.
        let (expanded_hits, _, _) = content_scan(&root, "i\u{307}");
        let expanded_line = expanded_hits
            .iter()
            .find(|line| line.path == "unicode-expand.txt")
            .expect("unicode expansion match");
        assert_eq!(
            expanded_line.text,
            format!("{}İ{}", "x".repeat(300), "y".repeat(300))
        );
        assert_eq!(
            (expanded_line.match_start, expanded_line.match_end),
            (300, 301)
        );

        // Whole-string lowercase uses the Greek final-sigma rule; the full
        // line stays intact and the span maps back to the original characters.
        let (greek_hits, _, _) = content_scan(&root, "ος");
        let greek_line = greek_hits
            .iter()
            .find(|line| line.path == "greek.txt")
            .expect("greek final sigma match");
        assert_eq!(
            greek_line.text,
            format!("{} ΟΣ {}", "a".repeat(300), "b".repeat(300))
        );
        assert_eq!((greek_line.match_start, greek_line.match_end), (301, 303));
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
        // Content scope: hidden files and hidden/generated directories are
        // searched at every depth, matching what the directory page lists.
        // Symlinks and special entries never contribute content; only ordinary
        // files are counted, and line hits follow the walk order.
        let (lines, progress, summary) = content_scan(&root, "needle");
        assert_eq!(
            line_paths(&lines),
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
        assert_eq!(summary.scanned_files, 13);
        assert!(progress.is_empty());
        assert!(summary.complete);
        assert!(
            lines
                .iter()
                .all(|line| line.line == 1 && line.locate && line.text.starts_with("needle "))
        );

        // Name scope: generated directories and their files are path hits in
        // global rank order; directory hits carry no content lines.
        let (modules, module_progress, module_summary) = name_scan(&root, "node_modules");
        assert!(module_progress.is_empty());
        assert!(module_summary.complete);
        assert_eq!(module_summary.scanned_files, 13);
        assert_eq!(
            hit_paths(&modules),
            vec![
                "node_modules",
                "a/node_modules",
                "node_modules/pkg",
                "a/node_modules/deep.md",
                "node_modules/pkg/index.js",
            ]
        );
        assert_eq!(
            modules.iter().map(|hit| hit.kind).collect::<Vec<_>>(),
            vec![
                HitKind::Dir,
                HitKind::Dir,
                HitKind::Dir,
                HitKind::File,
                HitKind::File
            ]
        );
        for hit in &modules {
            assert!(hit.path_match, "{}", hit.path);
        }

        // The root itself has no relative path and is never a hit.
        assert!(name_scan(&root, "root").0.is_empty());

        #[cfg(unix)]
        {
            // Symlinks stay file rows: only their own names/paths match, target
            // content is never read and a directory link is not walked.
            let (links, _, link_summary) = name_scan(&root, "link-");
            assert!(link_summary.complete);
            assert_eq!(
                hit_paths(&links),
                vec![
                    "link-inside.md",
                    "link-out-dir",
                    "link-out.md",
                    "link-target.md"
                ]
            );
            assert!(
                links
                    .iter()
                    .all(|hit| hit.kind == HitKind::File && hit.path_match)
            );
            // Neither the out-of-root symlink target nor the linked directory
            // ("link-out-dir/secret.md") enters name or content results.
            assert_eq!(
                hit_paths(&name_scan(&root, "secret").0),
                vec![".hidden/secret.md"]
            );
            assert!(name_scan(&root, "outside").0.is_empty());
            // FIFO and socket are file rows matched by path only.
            for name in ["sock", "fifo"] {
                let (transport, _, transport_summary) = name_scan(&root, name);
                assert_eq!(hit_paths(&transport), vec![name]);
                assert!(transport_summary.complete);
                assert_eq!(transport[0].kind, HitKind::File);
                assert!(transport[0].path_match);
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

        let (by_content, _, content_summary) = content_scan(&root, "needle");
        assert!(
            by_content.is_empty(),
            "binary/archive content must not match: {:?}",
            line_paths(&by_content)
        );
        assert_eq!(content_summary.scanned_files, 11);
        assert!(content_summary.complete);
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
            let (hits, _, summary) = name_scan(&root, path_needle);
            assert!(summary.complete, "{name}");
            let hit = hits
                .iter()
                .find(|hit| hit.path == name)
                .unwrap_or_else(|| panic!("path hit for {name} at {path_needle}"));
            assert!(hit.kind == HitKind::File, "{name}");
            assert!(hit.path_match, "{name}");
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
            let (hits, _, summary) = content_scan(&root, query);
            assert_eq!(summary.scanned_files, 12, "{query}");
            assert!(
                hits.iter().any(|line| line.path == expected),
                "{query} should match {expected}: {:?}",
                line_paths(&hits)
            );
        }
        for query in [
            "unknown_nul_marker",
            "unknown_utf32_marker",
            "utf32_marker",
            "utf32_markdown_marker",
        ] {
            let (hits, _, summary) = content_scan(&root, query);
            assert_eq!(summary.scanned_files, 12, "{query}");
            assert!(
                hits.is_empty(),
                "{query} must not match binary/UTF-32 content: {:?}",
                line_paths(&hits)
            );
        }
        // UTF-32 content is skipped but the file still matches by path in the
        // name scope (never read).
        let (utf32_names, _, _) = name_scan(&root, "needle");
        assert_eq!(hit_paths(&utf32_names), vec!["utf32-name-needle.txt"]);
        assert!(utf32_names[0].path_match);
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
        let reply = get(&router, &scoped_uri("content", "needle")).await;
        let stream = stream_events(&reply);
        let counts = assert_stream_contract(&stream);
        assert_eq!(counts.hits, 4);
        assert_eq!(counts.scanned_files, 4);
        let href = |path: &str| {
            stream_item(&stream, path)["href"]
                .as_str()
                .expect("href")
                .to_string()
        };
        let text = |path: &str| {
            stream_item(&stream, path)["text"]
                .as_str()
                .expect("text")
                .to_string()
        };
        // 1-based inclusive char columns in the complete displayed line;
        // leading whitespace counts and long lines use the same form.
        assert_eq!(href("indented.txt"), "/indented.txt#L1C4-9");
        assert_eq!(text("indented.txt"), "   needle starts here");
        assert_eq!(href("unicode.txt"), "/unicode.txt#L1C4-9");
        assert_eq!(text("unicode.txt"), "前缀 needle 后缀");
        assert_eq!(href("crlf.txt"), "/crlf.txt#L1C3-8");
        assert_eq!(text("crlf.txt"), "a needle b");
        assert_eq!(href("long.txt"), "/long.txt#L1C5001-5006");
        assert_eq!(text("long.txt"), long);
        for item in stream_hit_items(&stream) {
            assert_eq!(item["kind"], "line");
            assert_eq!(item["locate"], true);
            assert_eq!(item["line"], 1);
        }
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
        let reply = get(&router, &scoped_uri("content", "needle")).await;
        let stream = stream_events(&reply);
        let counts = assert_stream_contract(&stream);
        assert_eq!(counts.hits, 11, "one line hit per matched physical line");
        assert_eq!(counts.scanned_files, 7);
        assert!(counts.progress.is_empty());
        let body = reply.text();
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
                !body.contains(forbidden),
                "stream must not contain {forbidden}"
            );
        }

        let markdown = stream_item(&stream, "docs/Guide.md");
        assert_eq!(markdown["kind"], "line");
        assert_eq!(markdown["line"], 3);
        assert_eq!(markdown["text"], "needle in markdown");
        assert_eq!(markdown["href"], "/docs/Guide.md?raw=1#L3C1-6");
        assert_eq!(markdown["locate"], true);
        assert!(markdown.get("pathMatch").is_none());
        assert!(markdown.get("lineCount").is_none());
        assert!(markdown.get("lines").is_none());

        let html = stream_item(&stream, "page.html");
        assert_eq!(html["kind"], "line");
        assert_eq!(html["line"], 2);
        assert_eq!(html["text"], "<p>needle in html</p>");
        assert_eq!(html["href"], "/page.html?raw=1#L2C4-9");
        let xhtml = stream_item(&stream, "page.xhtml");
        assert_eq!(xhtml["kind"], "line");
        assert_eq!(xhtml["line"], 2);
        assert_eq!(xhtml["text"], "body needle in xhtml");
        assert_eq!(xhtml["href"], "/page.xhtml?raw=1#L2C6-11");
        let text = stream_item(&stream, "plain.txt");
        assert_eq!(text["kind"], "line");
        assert_eq!(text["href"], "/plain.txt#L1C1-6");

        let unicode_rel = "中文 目录/note file.txt";
        let unicode = stream_item(&stream, unicode_rel);
        assert_eq!(unicode["kind"], "line");
        assert_eq!(unicode["href"], format!("{}#L1C1-6", url_path(unicode_rel)));
        let weird_rel = "weird #%name.md";
        let weird = stream_item(&stream, weird_rel);
        assert_eq!(weird["kind"], "line");
        assert_eq!(
            weird["href"],
            format!("{}?raw=1#L1C1-6", url_path(weird_rel))
        );

        let many = stream_line_items(&stream, "many.html");
        assert_eq!(many.len(), 5);
        assert_eq!(
            stream_line_numbers(&stream, "many.html"),
            vec![1, 3, 5, 7, 9]
        );
        assert_eq!(
            many.iter()
                .map(|item| item["text"].as_str().unwrap())
                .collect::<Vec<_>>(),
            vec!["needle 1", "needle 3", "needle 5", "needle 7", "needle 9"]
        );
        assert_eq!(many[4]["href"], "/many.html?raw=1#L9C1-6");
        for item in stream_hit_items(&stream) {
            assert_eq!(item["kind"], "line", "{item}");
            let path = item["path"].as_str().expect("item path");
            assert!(!path.starts_with('/'), "{path}");
            assert!(!path.contains('\\'), "{path}");
            let page = url_path(path);
            let href = item["href"].as_str().expect("item href");
            assert!(
                href.starts_with(&format!("{page}#"))
                    || href.starts_with(&format!("{page}?raw=1#")),
                "{href} vs {page}"
            );
            let locate = item["locate"].as_bool().expect("locate");
            assert!(locate, "{href}");
            assert!(
                item["line"].as_u64().is_some_and(|line| line >= 1),
                "{item}"
            );
        }
    }

    include!("_search_streaming.rs");
    include!("_search_limits.rs");
}

#[path = "_search_dir_hits.rs"]
mod brw_11_directory_hits;

#[path = "_search_scopes.rs"]
mod brw_12_search_scopes;
