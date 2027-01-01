use super::support::*;

use axum::http::{Method, StatusCode};
use mirador::test_support::server::app;

fn marker_root() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    std::fs::create_dir_all(root.join("sub")).unwrap();
    std::fs::write(
        root.join("doc.md"),
        "# Internal\n\ninternal_route_doc_body\n",
    )
    .unwrap();
    std::fs::write(
        root.join("page.html"),
        "<!doctype html><html><body><h1>Internal HTML</h1></body></html>\n",
    )
    .unwrap();
    std::fs::write(
        root.join("sub/child.md"),
        "# Child\n\ninternal_child_body\n",
    )
    .unwrap();
    dir
}

fn precedence_root() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    std::fs::create_dir_all(root.join("_assets")).unwrap();
    std::fs::write(root.join("search"), "real_search_file_marker\n").unwrap();
    std::fs::write(root.join("_nav"), "real_nav_file_marker\n").unwrap();
    std::fs::write(root.join("_format"), "real_format_file_marker\n").unwrap();
    std::fs::write(root.join("_archive"), "real_archive_file_marker\n").unwrap();
    std::fs::write(root.join("_search"), "real_search_endpoint_file_marker\n").unwrap();
    std::fs::write(root.join("settings"), "real_settings_file_marker\n").unwrap();
    std::fs::write(root.join("_assets/app.css"), "real_app_css_marker\n").unwrap();
    std::fs::write(
        root.join("_assets/highlight.css"),
        "real_highlight_css_marker\n",
    )
    .unwrap();
    std::fs::write(root.join("_assets/unknown.js"), "real_unknown_js_marker\n").unwrap();
    dir
}

#[tokio::test]
async fn clean_root_internal_routes_require_the_marker() {
    let dir = marker_root();
    let router = app(state(dir.path()));

    // The removed search page has no route: `/search` is an ordinary file path
    // even when the old marker is supplied.
    for uri in [
        "/search",
        "/search?__mirador=search",
        "/search?__mirador=search&q=internal_route_doc_body",
        "/search?__mirador=wrong",
        "/search?__mirador=",
    ] {
        let (status, _, body) = get_text(&router, uri).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{uri}");
        assert!(
            body.contains("页面不存在") && !body.contains("search-page-form"),
            "{uri}"
        );
    }

    let (status, headers, nav) = get_text(&router, "/_nav?__mirador=nav").await;
    assert_eq!(status, StatusCode::OK);
    assert!(header(&headers, "content-type").starts_with("application/json"));
    assert!(nav.contains("\"tree\"") && nav.contains("\"doc.md\""));
    for uri in ["/_nav", "/_nav?__mirador=wrong"] {
        let (status, _, _) = get_text(&router, uri).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{uri}");
    }

    // Root-scoped search: only the marker selects the endpoint; otherwise
    // `/_search` stays an ordinary file path.
    let (status, headers, search_body) = get_text(
        &router,
        "/_search?__mirador=search&q=internal_route_doc_body&scope=content",
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        header(&headers, "content-type").starts_with("application/x-ndjson"),
        "search is a single NDJSON stream: {search_body}"
    );
    let search_events: Vec<serde_json::Value> = search_body
        .lines()
        .map(|line| serde_json::from_str(line).expect("ndjson event"))
        .collect();
    let doc_hit = search_events
        .iter()
        .find(|event| event["type"] == "hit" && event["item"]["path"] == "doc.md")
        .unwrap_or_else(|| panic!("missing doc.md line hit: {search_body}"));
    assert_eq!(doc_hit["item"]["kind"], "line", "{search_body}");
    assert_eq!(doc_hit["item"]["line"], 3, "{search_body}");
    assert_eq!(
        doc_hit["item"]["text"], "internal_route_doc_body",
        "{search_body}"
    );
    assert_eq!(
        doc_hit["item"]["href"], "/doc.md?raw=1#L3C1-23",
        "{search_body}"
    );
    assert_eq!(doc_hit["item"]["locate"], true, "{search_body}");
    assert_eq!(
        search_events.last().map(|event| event["type"].clone()),
        Some(serde_json::json!("done")),
        "{search_body}"
    );
    // There is no 100-char query limit and no query_too_long envelope: 100- and
    // 150-char queries are accepted as NDJSON streams.
    for length in [100usize, 150] {
        let query = "q".repeat(length);
        let (status, headers, long_body) = get_text(
            &router,
            &format!("/_search?__mirador=search&q={query}&scope=content"),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "long query {length}");
        assert!(
            header(&headers, "content-type").starts_with("application/x-ndjson"),
            "long query {length}: {long_body}"
        );
        assert!(!long_body.contains("query_too_long"));
        let long_events: Vec<serde_json::Value> = long_body
            .lines()
            .map(|line| serde_json::from_str(line).expect("ndjson event"))
            .collect();
        assert_eq!(
            long_events.last().map(|event| event["type"].clone()),
            Some(serde_json::json!("done")),
            "long query {length}: {long_body}"
        );
    }
    for uri in [
        "/_search",
        "/_search?__mirador=wrong",
        "/_search?q=internal_route_doc_body",
    ] {
        let (status, _, _) = get_text(&router, uri).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{uri}");
    }

    let (status, headers, css) = get(&router, "/_assets/app.css?__mirador=asset").await;
    assert_eq!(status, StatusCode::OK);
    assert!(header(&headers, "content-type").starts_with("text/css"));
    assert_eq!(
        header(&headers, "cache-control"),
        "public, max-age=31536000, immutable"
    );
    let (_, _, versioned) = get(&router, "/_assets/app.css?__mirador=asset&v=deadbeef").await;
    assert_eq!(css, versioned, "v= is a cache key only");
    for (uri, mime) in [
        ("/_assets/app.js?__mirador=asset", "text/javascript"),
        ("/_assets/highlight.css?__mirador=asset", "text/css"),
        ("/_assets/hlworker.js?__mirador=asset", "text/javascript"),
        (
            "/_assets/web-tree-sitter.wasm?__mirador=asset",
            "application/wasm",
        ),
        (
            "/_assets/roboto-latin-wght-normal.woff2?__mirador=asset",
            "font/woff2",
        ),
    ] {
        let (status, headers, _) = get(&router, uri).await;
        assert_eq!(status, StatusCode::OK, "{uri}");
        assert!(header(&headers, "content-type").starts_with(mime), "{uri}");
    }
    for uri in [
        "/_assets/unknown.js?__mirador=asset",
        "/_assets/app.css",
        "/_assets/app.css?__mirador=wrong",
    ] {
        let (status, _, _) = get(&router, uri).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{uri}");
    }

    let (status, headers, body) = get_text(&router, "/_format?__mirador=format").await;
    assert_eq!(status, StatusCode::METHOD_NOT_ALLOWED);
    assert!(header(&headers, "content-type").starts_with("text/plain"));
    assert!(body.contains("这个操作暂时不支持"));
    let (status, headers, body) = post_body(
        router.clone(),
        "/_format?__mirador=format",
        "application/json",
        "{bad",
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert!(header(&headers, "content-type").starts_with("text/plain"));
    assert!(String::from_utf8_lossy(&body).contains("请求格式不正确"));
    let (status, _, body) = post_body(
        router.clone(),
        "/_format?__mirador=format",
        "application/json",
        r#"{"provider":"missing","filename":"","content":"x"}"#,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert!(String::from_utf8_lossy(&body).contains("找不到对应的格式化器"));
    let (status, _, body) = get_text(&router, "/_format").await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{body}");
    let (status, _, body) = get_text(&router, "/_format?__mirador=wrong").await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{body}");
    let (status, headers, body) = call(router.clone(), Method::POST, "/_format").await;
    assert_eq!(status, StatusCode::METHOD_NOT_ALLOWED);
    assert!(header(&headers, "content-type").starts_with("text/html"));
    assert!(String::from_utf8_lossy(&body).contains("data-error-page=\"1\""));

    let (status, headers, body) = get_text(&router, "/_archive?__mirador=archive").await;
    assert_eq!(status, StatusCode::METHOD_NOT_ALLOWED);
    assert!(header(&headers, "content-type").starts_with("text/plain"));
    assert!(body.contains("这个操作暂时不支持"));
    for uri in ["/_archive", "/_archive?__mirador=wrong"] {
        let (status, _, _) = get_text(&router, uri).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{uri}");
    }
    let (status, headers, _) = post_body(
        router.clone(),
        "/_archive?__mirador=archive",
        "application/x-www-form-urlencoded",
        "",
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert!(header(&headers, "content-type").starts_with("text/html"));
    let (status, headers, body) = call(router.clone(), Method::POST, "/_archive").await;
    assert_eq!(status, StatusCode::METHOD_NOT_ALLOWED);
    assert!(header(&headers, "content-type").starts_with("text/html"));
    assert!(String::from_utf8_lossy(&body).contains("data-error-page=\"1\""));

    for uri in [
        "/settings",
        "/settings?__mirador=settings",
        "/settings?__mirador=wrong",
    ] {
        let (status, _, _) = get(&router, uri).await;
        assert_eq!(
            status,
            StatusCode::NOT_FOUND,
            "main origin has no settings route: {uri}"
        );
    }
    for (uri, needle) in [
        ("/doc.md?__mirador=search", "internal_route_doc_body"),
        ("/doc.md?__mirador=asset", "internal_route_doc_body"),
        ("/doc.md?__mirador=unknown", "internal_route_doc_body"),
    ] {
        let (status, _, body) = get_text(&router, uri).await;
        assert_eq!(status, StatusCode::OK, "{uri}");
        assert!(
            body.contains("class=\"markdown-body\"") && body.contains(needle),
            "{uri}"
        );
    }
    let (status, _, body) = get_text(&router, "/sub/?__mirador=nav").await;
    assert_eq!(status, StatusCode::OK);
    assert!(body.contains("data-page=\"dir\"") && body.contains("data-file=\"child.md\""));

    let (status, _, body) = get_text(&router, "/doc.md?__mirador=export").await;
    assert_eq!(status, StatusCode::OK);
    assert!(body.contains("class=\"markdown-body\""));
    for uri in [
        "/page.html?__mirador=export",
        "/page.html?__mirador=offline",
    ] {
        let (status, _, _) = get(&router, uri).await;
        assert_eq!(
            status,
            StatusCode::NOT_FOUND,
            "non-Markdown export entry: {uri}"
        );
    }
    let (status, _, body) = get_text(&router, "/doc.md?__mirador=offline").await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert!(body.contains("缺少 prepare 参数"));
    let (status, _, json) = get_text(&router, "/doc.md?__mirador=offline&prepare=1").await;
    assert_eq!(status, StatusCode::OK);
    let prepared: serde_json::Value = serde_json::from_str(&json).unwrap();
    let zip_token = prepared["token"].as_str().unwrap().to_string();
    let (status, headers, zip) = call(
        router.clone(),
        Method::GET,
        &format!("/doc.md?__mirador=offline&token={zip_token}"),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(header(&headers, "content-type").starts_with("application/zip"));
    assert!(zip.starts_with(b"PK"));
}

#[tokio::test]
async fn real_files_and_directories_win_without_the_marker() {
    let dir = precedence_root();
    let root = dir.path();
    let router = app(state(root));

    let (status, _, real_search) = get_text(&router, "/search").await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        real_search.contains("real_search_file_marker"),
        "{real_search}"
    );
    assert!(!real_search.contains("search-page-form"));
    // The removed search marker is ignored like any other wrong marker: the
    // real file still wins.
    for uri in [
        "/search?__mirador=search",
        "/search?__mirador=search&q=hello",
        "/search?__mirador=wrong",
    ] {
        let (_, _, body) = get_text(&router, uri).await;
        assert!(body.contains("real_search_file_marker"), "{uri}: {body}");
        assert!(!body.contains("search-page-form"), "{uri}");
    }

    let (status, headers, real_nav) = get_text(&router, "/_nav").await;
    assert_eq!(status, StatusCode::OK);
    assert!(header(&headers, "content-type").starts_with("text/html"));
    assert!(real_nav.contains("real_nav_file_marker"));
    let (_, headers, marked_nav) = get_text(&router, "/_nav?__mirador=nav").await;
    assert!(header(&headers, "content-type").starts_with("application/json"));
    assert!(marked_nav.contains("\"tree\"") && !marked_nav.contains("real_nav_file_marker"));
    let (_, _, wrong_nav) = get_text(&router, "/_nav?__mirador=wrong").await;
    assert!(wrong_nav.contains("real_nav_file_marker"));

    let (status, headers, real_search_endpoint) = get_text(&router, "/_search").await;
    assert_eq!(status, StatusCode::OK);
    assert!(header(&headers, "content-type").starts_with("text/html"));
    assert!(real_search_endpoint.contains("real_search_endpoint_file_marker"));
    let (_, _, wrong_search_endpoint) = get_text(&router, "/_search?__mirador=wrong").await;
    assert!(wrong_search_endpoint.contains("real_search_endpoint_file_marker"));
    let (status, headers, marked_search_endpoint) = get_text(
        &router,
        "/_search?__mirador=search&q=real_search_endpoint_file_marker&scope=content",
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        header(&headers, "content-type").starts_with("application/x-ndjson"),
        "{marked_search_endpoint}"
    );
    let marked_events: Vec<serde_json::Value> = marked_search_endpoint
        .lines()
        .map(|line| serde_json::from_str(line).expect("ndjson event"))
        .collect();
    let endpoint_hit = marked_events
        .iter()
        .find(|event| event["type"] == "hit" && event["item"]["path"] == "_search")
        .unwrap_or_else(|| panic!("missing _search line hit: {marked_search_endpoint}"));
    assert_eq!(
        endpoint_hit["item"]["kind"], "line",
        "{marked_search_endpoint}"
    );
    assert_eq!(endpoint_hit["item"]["line"], 1, "{marked_search_endpoint}");
    assert_eq!(
        endpoint_hit["item"]["text"], "real_search_endpoint_file_marker",
        "{marked_search_endpoint}"
    );
    assert_eq!(
        endpoint_hit["item"]["href"], "/_search#L1C1-32",
        "{marked_search_endpoint}"
    );
    assert_eq!(
        endpoint_hit["item"]["locate"], true,
        "{marked_search_endpoint}"
    );
    assert!(!marked_search_endpoint.contains("<html"));

    let (status, headers, css) = get_text(&router, "/_assets/app.css?__mirador=asset").await;
    assert_eq!(status, StatusCode::OK);
    assert!(header(&headers, "content-type").starts_with("text/css"));
    assert!(
        !css.contains("real_app_css_marker"),
        "embedded asset wins with the marker"
    );
    for uri in ["/_assets/app.css", "/_assets/app.css?__mirador=wrong"] {
        let (status, headers, body) = get_text(&router, uri).await;
        assert_eq!(status, StatusCode::OK, "{uri}");
        assert!(
            header(&headers, "content-type").starts_with("text/html"),
            "{uri}"
        );
        assert!(body.contains("real_app_css_marker"), "{uri}: {body}");
    }
    let (_, _, highlight) = get_text(&router, "/_assets/highlight.css?__mirador=asset").await;
    assert!(!highlight.contains("real_highlight_css_marker"));
    let (status, _, real_highlight) = get_text(&router, "/_assets/highlight.css").await;
    assert_eq!(status, StatusCode::OK);
    assert!(real_highlight.contains("real_highlight_css_marker"));
    let (status, _, unknown_asset) = get_text(&router, "/_assets/unknown.js?__mirador=asset").await;
    assert_eq!(
        status,
        StatusCode::OK,
        "unlisted asset falls back to the real file"
    );
    assert!(unknown_asset.contains("real_unknown_js_marker"));
    let (status, _, real_dir) = get_text(&router, "/_assets/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(real_dir.contains("data-page=\"dir\"") && real_dir.contains("data-file=\"app.css\""));
    let (status, headers, _) = get(&router, "/_assets?__mirador=asset").await;
    assert_eq!(status, StatusCode::MOVED_PERMANENTLY);
    assert_eq!(header(&headers, "location"), "/_assets/?__mirador=asset");
    let (status, _, after_redirect) = get_text(&router, "/_assets/?__mirador=asset").await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        after_redirect.contains("data-page=\"dir\""),
        "marker is ignored on real directories"
    );

    let (status, headers, body) = get_text(&router, "/_format?__mirador=format").await;
    assert_eq!(status, StatusCode::METHOD_NOT_ALLOWED);
    assert!(header(&headers, "content-type").starts_with("text/plain"));
    assert!(!body.contains("real_format_file_marker"));
    for uri in ["/_format", "/_format?__mirador=wrong"] {
        let (status, _, body) = get_text(&router, uri).await;
        assert_eq!(status, StatusCode::OK, "{uri}");
        assert!(body.contains("real_format_file_marker"), "{uri}: {body}");
    }
    let (status, headers, body) = call(router.clone(), Method::POST, "/_format").await;
    assert_eq!(status, StatusCode::METHOD_NOT_ALLOWED);
    assert!(header(&headers, "content-type").starts_with("text/html"));
    assert!(String::from_utf8_lossy(&body).contains("data-error-page=\"1\""));

    let (status, headers, body) = get_text(&router, "/_archive?__mirador=archive").await;
    assert_eq!(status, StatusCode::METHOD_NOT_ALLOWED);
    assert!(header(&headers, "content-type").starts_with("text/plain"));
    assert!(!body.contains("real_archive_file_marker"));
    for uri in ["/_archive", "/_archive?__mirador=wrong"] {
        let (status, _, body) = get_text(&router, uri).await;
        assert_eq!(status, StatusCode::OK, "{uri}");
        assert!(body.contains("real_archive_file_marker"), "{uri}: {body}");
    }
    let (status, headers, body) = call(router.clone(), Method::POST, "/_archive").await;
    assert_eq!(status, StatusCode::METHOD_NOT_ALLOWED);
    assert!(header(&headers, "content-type").starts_with("text/html"));
    assert!(String::from_utf8_lossy(&body).contains("data-error-page=\"1\""));

    let (status, _, settings) = get_text(&router, "/settings?__mirador=settings").await;
    assert_eq!(
        status,
        StatusCode::OK,
        "main origin /settings is an ordinary file path"
    );
    assert!(settings.contains("real_settings_file_marker"));
    assert!(!settings.contains("settings-form"));
    let (_, _, settings_no_marker) = get_text(&router, "/settings").await;
    assert!(settings_no_marker.contains("real_settings_file_marker"));
}

#[test]
fn navigation_classifier_header_matrix() {
    use axum::http::{HeaderMap, HeaderValue};
    use mirador::test_support::navigation::{is_browser_navigation, is_document_request};

    fn headers(pairs: &[(&str, &str)]) -> HeaderMap {
        let mut map = HeaderMap::new();
        for (name, value) in pairs {
            map.insert(
                axum::http::HeaderName::from_bytes(name.as_bytes()).unwrap(),
                HeaderValue::from_str(value).unwrap(),
            );
        }
        map
    }
    let strict = headers(&[
        ("sec-fetch-site", "same-origin"),
        ("sec-fetch-mode", "navigate"),
        ("sec-fetch-dest", "document"),
    ]);
    assert!(is_browser_navigation(&strict));
    assert!(is_document_request(&strict));

    // Missing Fetch Metadata site, mode or destination never enters the shell.
    for pairs in [
        vec![
            ("sec-fetch-mode", "navigate"),
            ("sec-fetch-dest", "document"),
        ],
        vec![
            ("sec-fetch-site", "same-origin"),
            ("sec-fetch-dest", "document"),
        ],
        vec![
            ("sec-fetch-site", "same-origin"),
            ("sec-fetch-mode", "cors"),
            ("sec-fetch-dest", "document"),
        ],
        vec![
            ("sec-fetch-site", "same-origin"),
            ("sec-fetch-mode", "navigate"),
        ],
        vec![
            ("sec-fetch-site", "same-origin"),
            ("sec-fetch-mode", "navigate"),
            ("sec-fetch-dest", "empty"),
        ],
        vec![
            ("sec-fetch-site", "same-origin"),
            ("sec-fetch-mode", "navigate"),
            ("sec-fetch-dest", "script"),
        ],
    ] {
        assert!(!is_browser_navigation(&headers(&pairs)), "{pairs:?}");
    }
    // Missing dest still counts as a document request for archive prompts.
    assert!(is_document_request(&headers(&[(
        "sec-fetch-mode",
        "navigate"
    )])));
    // Frame-like destinations are document requests but never top-level navs.
    for (dest, document) in [
        ("iframe", true),
        ("frame", true),
        ("object", false),
        ("embed", false),
    ] {
        let map = headers(&[
            ("sec-fetch-site", "same-origin"),
            ("sec-fetch-mode", "navigate"),
            ("sec-fetch-dest", dest),
        ]);
        assert!(!is_browser_navigation(&map), "{dest}");
        assert_eq!(is_document_request(&map), document, "{dest}");
    }
    // Prefetch/prerender hints are direct responses and never top-level navs.
    for (name, value) in [
        ("sec-purpose", "prefetch"),
        ("sec-purpose", "prefetch;prerender"),
        ("purpose", "prefetch"),
        ("purpose", "prerender"),
    ] {
        let mut map = strict.clone();
        map.insert(
            axum::http::HeaderName::from_bytes(name.as_bytes()).unwrap(),
            HeaderValue::from_str(value).unwrap(),
        );
        assert!(!is_browser_navigation(&map), "{name}: {value}");
    }
    let mut other_purpose = strict.clone();
    other_purpose.insert("sec-purpose", HeaderValue::from_static("other"));
    assert!(is_browser_navigation(&other_purpose));
}
