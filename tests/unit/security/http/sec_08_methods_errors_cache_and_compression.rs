//! SEC-08: HTTP methods, error pages/statuses, cache headers and compression.

use std::io::Read as _;

use axum::http::{Method, StatusCode};
use flate2::read::GzDecoder;
use mirador::test_support::limits::{ArchiveLimits, FolderZipLimits, Limits};
use mirador::test_support::server::{AppState, app as make_app};

use super::common::*;

fn sec08_fixture() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    write_files(
        dir.path(),
        &[
            ("doc.md", "# SEC-08 Doc\n\nsec08docneedle\n"),
            ("note.txt", "tiny\n"),
            (
                "big.txt",
                "bigtextneedle compressible text compressible text compressible text compressible text\n",
            ),
            ("big.css", "/* bigcssneedle */\n.rule { color: red; }\n"),
            (
                "page.html",
                "<!doctype html>\n<html><head><meta charset=\"utf-8\"><title>SEC-08 Page</title></head>\
                 <body><h1>SEC-08 Page</h1></body></html>\n",
            ),
            (
                "evil.svg",
                "<svg xmlns=\"http://www.w3.org/2000/svg\"><script>document.documentElement.dataset.x=1</script></svg>\n",
            ),
            ("search", "a real search file\n"),
            ("_nav", "a real nav file\n"),
            ("_format", "a real format file\n"),
            ("_archive", "a real archive file\n"),
            ("_assets/app.css", "a real app css\n"),
            ("_assets/app.js", "a real app js\n"),
            ("docs/a.md", "# docs a\n"),
            ("docs/b.txt", "docs b text\n"),
            ("报告 2024.txt", "unicode name\n"),
        ],
    );
    std::fs::write(
        dir.path().join("image.png"),
        b"\x89PNG\r\n\x1a\n1234567890123456789012345678901234567890",
    )
    .unwrap();
    write_zip(
        &dir.path().join("plain.zip"),
        &[("a.txt", b"plain archive entry\n")],
    );
    write_encrypted_zip(
        &dir.path().join("locked.zip"),
        &[("secret.txt", b"secret payload\n")],
        "secret",
    );
    dir
}

fn decode_gzip(bytes: &[u8]) -> String {
    let mut decoder = GzDecoder::new(bytes);
    let mut text = String::new();
    decoder.read_to_string(&mut text).unwrap();
    text
}

#[tokio::test]
async fn route_methods_real_file_precedence_and_405_shapes() {
    let dir = sec08_fixture();
    let root = root_of(&dir);
    let app = make_app(state(&root));

    // Real files win when the internal marker is missing.
    let (status, headers, body) = get(&app, "/search").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/html; charset=utf-8")
    );
    let text = body_text(&body);
    assert!(text.contains("a real search file"), "{text}");
    assert!(text.contains("<h1>search</h1>"), "{text}");
    assert!(text.contains("class=\"source-wrap\""), "{text}");

    // The removed search marker is ignored on the real file path.
    let (status, _, body) = get(&app, "/search?__mirador=search&q=doc").await;
    assert_eq!(status, StatusCode::OK);
    let search = body_text(&body);
    assert!(search.contains("a real search file"), "{search}");
    assert!(search.contains("class=\"source-wrap\""), "{search}");
    assert!(!search.contains("class=\"search-page-form\""), "{search}");

    let (status, _, body) = get(&app, "/_nav").await;
    assert_eq!(status, StatusCode::OK);
    let nav_file = body_text(&body);
    assert!(nav_file.contains("a real nav file"), "{nav_file}");
    assert!(nav_file.contains("<h1>_nav</h1>"), "{nav_file}");

    let (status, headers, body) = get(&app, "/_nav?__mirador=nav").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header(&headers, "content-type"), Some("application/json"));
    assert_eq!(header(&headers, "cache-control"), Some("no-store"));
    assert_eq!(header(&headers, "x-content-type-options"), None);
    assert_eq!(header(&headers, "content-security-policy"), None);
    assert!(body_text(&body).starts_with("{\"root\""));

    let (status, headers, body) = get(&app, "/_assets/app.css").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/html; charset=utf-8")
    );
    assert!(body_text(&body).contains("a real app css"));
    let (status, headers, body) = get(&app, "/_assets/app.css?__mirador=asset").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/css; charset=utf-8")
    );
    assert_eq!(
        header(&headers, "cache-control"),
        Some("public, max-age=31536000, immutable")
    );
    assert_eq!(header(&headers, "x-content-type-options"), Some("nosniff"));
    assert!(!body_text(&body).contains("a real app css"));
    let (status, headers, _) = get(&app, "/_assets/app.js?__mirador=asset").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/javascript; charset=utf-8")
    );
    let (status, headers, _) = get(&app, "/_assets/highlight.js?__mirador=asset").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/javascript; charset=utf-8")
    );
    let (status, _, _) = get(&app, "/_assets/highlight.js").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _, _) = get(&app, "/_assets/nope.js?__mirador=asset").await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    let (status, headers, body) = get(&app, "/_format").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/html; charset=utf-8")
    );
    assert!(body_text(&body).contains("a real format file"));
    let (status, headers, body) = get(&app, "/_archive").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/html; charset=utf-8")
    );
    assert!(body_text(&body).contains("a real archive file"));

    // Routes registered with `get(...)` reject other methods inside axum's
    // MethodRouter: empty body, Allow: GET,HEAD, and no cache/security headers.
    for (method, uri) in [
        (Method::POST, "/_nav"),
        (Method::POST, "/_nav?__mirador=nav"),
        (Method::OPTIONS, "/_nav?__mirador=nav"),
        (Method::POST, "/_search?__mirador=search"),
        (Method::OPTIONS, "/_search?__mirador=search"),
        (Method::POST, "/_assets/app.css"),
        (Method::POST, "/_assets/app.css?__mirador=asset"),
        (Method::PUT, "/_assets/app.js?__mirador=asset"),
    ] {
        let (status, headers, body) = request(
            app.clone(),
            method.clone(),
            uri,
            &[("Accept", "text/html")],
            None,
        )
        .await;
        assert_eq!(status, StatusCode::METHOD_NOT_ALLOWED, "{method} {uri}");
        assert_eq!(
            header(&headers, "allow"),
            Some("GET,HEAD"),
            "{method} {uri}"
        );
        assert!(body.is_empty(), "{method} {uri}");
        assert_eq!(header(&headers, "content-type"), None, "{method} {uri}");
        assert_eq!(header(&headers, "cache-control"), None, "{method} {uri}");
        assert_eq!(
            header(&headers, "x-content-type-options"),
            None,
            "{method} {uri}"
        );
        assert_eq!(
            header(&headers, "content-security-policy"),
            None,
            "{method} {uri}"
        );
        assert_eq!(
            header(&headers, "content-length"),
            Some("0"),
            "{method} {uri}"
        );
    }

    // HEAD is routed like GET: same headers/length, empty body.
    for (uri, content_type) in [
        ("/search", "text/html; charset=utf-8"),
        ("/_nav?__mirador=nav", "application/json"),
        (
            "/_assets/app.css?__mirador=asset",
            "text/css; charset=utf-8",
        ),
    ] {
        let (get_status, get_headers, get_body) = get(&app, uri).await;
        assert_eq!(get_status, StatusCode::OK, "{uri}");
        let (status, headers, body) = request(app.clone(), Method::HEAD, uri, &[], None).await;
        assert_eq!(status, StatusCode::OK, "{uri}");
        assert_eq!(
            header(&headers, "content-type"),
            Some(content_type),
            "{uri}"
        );
        assert_eq!(
            header(&headers, "content-length"),
            Some(get_body.len().to_string().as_str()),
            "{uri}"
        );
        assert!(body.is_empty(), "{uri}");
        if content_type.starts_with("text/html") {
            assert!(
                header(&headers, "content-security-policy").is_some(),
                "{uri}"
            );
            assert_eq!(
                header(&headers, "x-content-type-options"),
                Some("nosniff"),
                "{uri}"
            );
        } else {
            assert_eq!(
                header(&headers, "cache-control"),
                header(&get_headers, "cache-control"),
                "{uri}"
            );
        }
    }

    // Search has its own HEAD contract: validation runs, then the stream headers
    // are returned with Content-Length 0 and an empty body without scanning.
    let (status, headers, body) = request(
        app.clone(),
        Method::HEAD,
        "/_search?__mirador=search&q=needle",
        &[],
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        header(&headers, "content-type"),
        Some("application/x-ndjson; charset=utf-8")
    );
    assert_eq!(header(&headers, "cache-control"), Some("no-store"));
    assert_eq!(header(&headers, "x-content-type-options"), Some("nosniff"));
    assert_eq!(header(&headers, "content-length"), Some("0"));
    assert!(body.is_empty());
    // Legacy mixed scope is rejected; absent scope defaults to name.
    let (status, headers, body) = get(&app, "/_search?__mirador=search&q=needle&scope=all").await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(
        header(&headers, "content-type"),
        Some("application/json; charset=utf-8")
    );
    assert_eq!(body_text(&body), "{\"error\":\"invalid_scope\"}");
    let (status, headers, body) = get(&app, "/_search?__mirador=search").await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(
        header(&headers, "content-type"),
        Some("application/json; charset=utf-8")
    );
    assert_eq!(header(&headers, "cache-control"), Some("no-store"));
    assert_eq!(header(&headers, "x-content-type-options"), Some("nosniff"));
    assert_eq!(body_text(&body), "{\"error\":\"empty_query\"}");

    // Content scope emits one line item per matched physical line: kind=line,
    // complete displayed text, first-match href and locate=true (unlimited
    // --max-preview in this state). There are no entry-group fields.
    let (status, headers, body) = get(
        &app,
        "/_search?__mirador=search&q=sec08docneedle&scope=content",
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        header(&headers, "content-type"),
        Some("application/x-ndjson; charset=utf-8")
    );
    let events: Vec<serde_json::Value> = body_text(&body)
        .lines()
        .map(|line| serde_json::from_str(line).expect("ndjson event"))
        .collect();
    let line_hit = events
        .iter()
        .find(|event| event["type"] == "hit")
        .unwrap_or_else(|| panic!("missing content line hit: {}", body_text(&body)));
    let item = &line_hit["item"];
    assert_eq!(item["kind"], "line");
    assert_eq!(item["path"], "doc.md");
    assert_eq!(item["line"], 3);
    assert_eq!(item["text"], "sec08docneedle");
    assert_eq!(item["href"], "/doc.md?raw=1#L3C1-14");
    assert_eq!(item["locate"], true);
    assert!(item.get("pathMatch").is_none());
    assert!(item.get("lineCount").is_none());
    assert!(item.get("lines").is_none());
    assert_eq!(
        events.last().map(|event| event["type"].clone()),
        Some(serde_json::json!("done")),
        "{}",
        body_text(&body)
    );

    // The removed 100-char query limit is gone: >100-char queries validate and
    // stream (GET and HEAD) and never answer query_too_long.
    for length in [100usize, 101, 200] {
        let query = "q".repeat(length);
        let uri = format!("/_search?__mirador=search&q={query}&scope=content");
        let (status, headers, body) = get(&app, &uri).await;
        assert_eq!(status, StatusCode::OK, "long query {length}");
        assert_eq!(
            header(&headers, "content-type"),
            Some("application/x-ndjson; charset=utf-8"),
            "long query {length}"
        );
        let text = body_text(&body);
        assert!(!text.contains("query_too_long"), "long query {length}");
        let events: Vec<serde_json::Value> = text
            .lines()
            .map(|line| serde_json::from_str(line).expect("ndjson event"))
            .collect();
        assert_eq!(
            events.last().map(|event| event["type"].clone()),
            Some(serde_json::json!("done")),
            "long query {length}: {text}"
        );
        let (status, headers, body) = request(app.clone(), Method::HEAD, &uri, &[], None).await;
        assert_eq!(status, StatusCode::OK, "long query {length} HEAD");
        assert_eq!(
            header(&headers, "content-type"),
            Some("application/x-ndjson; charset=utf-8"),
            "long query {length} HEAD"
        );
        assert_eq!(
            header(&headers, "content-length"),
            Some("0"),
            "long query {length} HEAD"
        );
        assert!(body.is_empty(), "long query {length} HEAD");
    }

    // `/_format` and `/_archive` use `any(...)` and implement their own 405
    // responses (plain text, no greeting shell), while unmarked requests fall
    // through to the normal file/fallback path.
    for (method, uri, expect_body) in [
        (
            Method::GET,
            "/_format?__mirador=format",
            "这个操作暂时不支持",
        ),
        (
            Method::GET,
            "/_archive?__mirador=archive",
            "这个操作暂时不支持",
        ),
        (Method::HEAD, "/_format?__mirador=format", ""),
        (Method::HEAD, "/_archive?__mirador=archive", ""),
    ] {
        let (status, headers, body) = request(app.clone(), method.clone(), uri, &[], None).await;
        assert_eq!(status, StatusCode::METHOD_NOT_ALLOWED, "{method} {uri}");
        assert_eq!(body_text(&body), expect_body, "{method} {uri}");
        assert_eq!(
            header(&headers, "content-type"),
            Some("text/plain; charset=utf-8"),
            "{method} {uri}"
        );
        assert_eq!(
            header(&headers, "cache-control"),
            Some("no-store"),
            "{method} {uri}"
        );
        assert_eq!(
            header(&headers, "x-content-type-options"),
            Some("nosniff"),
            "{method} {uri}"
        );
        assert_eq!(
            header(&headers, "content-security-policy"),
            None,
            "{method} {uri}"
        );
        assert_eq!(
            header(&headers, "content-length"),
            Some("27"),
            "{method} {uri}"
        );
    }

    // Bad format requests are classified plain-text 400s.
    for (body, expected) in [
        ("{bad json", "请求格式不正确"),
        (
            "{\"provider\":\"nope\",\"filename\":\"x.txt\",\"content\":\"x\"}",
            "找不到对应的格式化器",
        ),
        (
            "{\"provider\":\"prettier-json\",\"filename\":\"x.json\",\"content\":\"{}\"}",
            "该格式化器在浏览器端运行",
        ),
    ] {
        let (status, headers, response) = request(
            app.clone(),
            Method::POST,
            "/_format?__mirador=format",
            &[("Content-Type", "application/json")],
            Some(body.as_bytes()),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
        assert_eq!(body_text(&response), expected, "{body}");
        assert_eq!(
            header(&headers, "content-type"),
            Some("text/plain; charset=utf-8")
        );
        assert_eq!(header(&headers, "cache-control"), Some("no-store"));
        assert_eq!(header(&headers, "x-content-type-options"), Some("nosniff"));
        assert_eq!(header(&headers, "content-security-policy"), None);
    }

    // Unmarked non-GET on `/_format` / `/_archive` falls through to the
    // fallback, which renders the HTML 405 error page.
    for (method, uri) in [
        (Method::POST, "/_format"),
        (Method::POST, "/_archive"),
        (Method::POST, "/doc.md"),
        (Method::OPTIONS, "/doc.md"),
        (Method::PUT, "/doc.md"),
        (Method::DELETE, "/docs/"),
    ] {
        let (status, headers, body) = request(app.clone(), method.clone(), uri, &[], None).await;
        assert_eq!(status, StatusCode::METHOD_NOT_ALLOWED, "{method} {uri}");
        assert_eq!(
            header(&headers, "content-type"),
            Some("text/html; charset=utf-8"),
            "{method} {uri}"
        );
        assert_eq!(
            header(&headers, "cache-control"),
            Some("no-store"),
            "{method} {uri}"
        );
        assert_eq!(
            header(&headers, "x-content-type-options"),
            Some("nosniff"),
            "{method} {uri}"
        );
        assert!(
            header(&headers, "content-security-policy").is_some(),
            "{method} {uri}"
        );
        let html = body_text(&body);
        assert!(
            html.contains("data-error-page=\"1\""),
            "{method} {uri}: {html}"
        );
        assert!(
            html.contains("<h1>请求无法处理</h1>"),
            "{method} {uri}: {html}"
        );
        assert!(
            html.contains("这个操作暂时不支持"),
            "{method} {uri}: {html}"
        );
        assert!(html.contains("data-history-back"), "{method} {uri}");
        assert!(html.contains("返回首页"), "{method} {uri}");
    }

    // Unlock form parse errors use the same HTML error page or a JSON
    // envelope depending on Accept.
    let (status, headers, body) = request(
        app.clone(),
        Method::POST,
        "/_archive?__mirador=archive",
        &[("Content-Type", "application/x-www-form-urlencoded")],
        Some(b"bad=1"),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/html; charset=utf-8")
    );
    assert!(body_text(&body).contains("data-error-page=\"1\""));
    assert!(body_text(&body).contains("返回上一页"));
    let (status, headers, body) = request(
        app.clone(),
        Method::POST,
        "/_archive?__mirador=archive",
        &[
            ("Content-Type", "application/x-www-form-urlencoded"),
            ("Accept", "application/json"),
        ],
        Some(b"bad=1"),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(
        header(&headers, "content-type"),
        Some("application/json; charset=utf-8")
    );
    assert_eq!(header(&headers, "cache-control"), Some("no-store"));
    assert_eq!(header(&headers, "x-content-type-options"), Some("nosniff"));
    assert_eq!(header(&headers, "content-security-policy"), None);
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(json["status"], "error");
    assert!(
        json["message"]
            .as_str()
            .is_some_and(|message| !message.is_empty())
    );

    // HEAD keeps the would-be body length for pages and errors.
    let (_, _, get_body) = get(&app, "/doc.md").await;
    let (status, headers, body) = request(app.clone(), Method::HEAD, "/doc.md", &[], None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        header(&headers, "content-length"),
        Some(get_body.len().to_string().as_str())
    );
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/html; charset=utf-8")
    );
    assert!(header(&headers, "content-security-policy").is_some());
    assert!(body.is_empty());
    let (_, _, get_error) = get(&app, "/missing").await;
    let (status, headers, body) = request(app.clone(), Method::HEAD, "/missing", &[], None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(
        header(&headers, "content-length"),
        Some(get_error.len().to_string().as_str())
    );
    assert!(body.is_empty());

    // Directory redirect 301: no Cache-Control, nosniff, zero length, no
    // content type/CSP; the slash form renders the listing.
    let (status, headers, body) = get(&app, "/docs").await;
    assert_eq!(status, StatusCode::MOVED_PERMANENTLY);
    assert_eq!(header(&headers, "location"), Some("/docs/"));
    assert_eq!(header(&headers, "cache-control"), None);
    assert_eq!(header(&headers, "x-content-type-options"), Some("nosniff"));
    assert_eq!(header(&headers, "content-length"), Some("0"));
    assert_eq!(header(&headers, "content-type"), None);
    assert_eq!(header(&headers, "content-security-policy"), None);
    assert!(body.is_empty());
    let (status, _, _) = get(&app, "/docs/").await;
    assert_eq!(status, StatusCode::OK);
}

#[tokio::test]
async fn error_statuses_pages_and_boundaries() {
    let dir = sec08_fixture();
    let root = root_of(&dir);
    let app = make_app(state(&root));

    // 400: bad percent encoding, NUL, backslash and archive path segments.
    for (uri, expected_message) in [
        ("/%FF", "地址格式不正确"),
        ("/a%00b.txt", "地址格式不正确"),
        ("/sub%5Cc.md", "地址格式不正确"),
        ("/plain.zip/..%2Fdoc.md", "压缩包路径不正确"),
    ] {
        let (status, headers, body) = get(&app, uri).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{uri}");
        assert_eq!(
            header(&headers, "content-type"),
            Some("text/html; charset=utf-8"),
            "{uri}"
        );
        assert_eq!(header(&headers, "cache-control"), Some("no-store"), "{uri}");
        assert_eq!(
            header(&headers, "x-content-type-options"),
            Some("nosniff"),
            "{uri}"
        );
        assert!(
            header(&headers, "content-security-policy").is_some(),
            "{uri}"
        );
        let html = body_text(&body);
        assert!(html.contains("<h1>请求无法处理</h1>"), "{uri}: {html}");
        assert!(html.contains(expected_message), "{uri}: {html}");
        assert!(html.contains("data-history-back"), "{uri}");
        assert!(html.contains("返回首页"), "{uri}");
    }

    // 401 JSON for a wrong archive password; the HTML form re-renders the
    // prompt with status 200 and never leaks entry names or payloads.
    let wrong_json = request(
        app.clone(),
        Method::POST,
        "/_archive?__mirador=archive",
        &[
            ("Content-Type", "application/x-www-form-urlencoded"),
            ("Accept", "application/json"),
        ],
        Some(b"path=%2Flocked.zip%2F&query=&password=wrong"),
    )
    .await;
    assert_eq!(wrong_json.0, StatusCode::UNAUTHORIZED);
    assert_eq!(
        header(&wrong_json.1, "content-type"),
        Some("application/json; charset=utf-8")
    );
    assert_eq!(header(&wrong_json.1, "cache-control"), Some("no-store"));
    assert_eq!(
        header(&wrong_json.1, "x-content-type-options"),
        Some("nosniff")
    );
    assert_eq!(header(&wrong_json.1, "set-cookie"), None);
    let json: serde_json::Value = serde_json::from_slice(&wrong_json.2).unwrap();
    assert_eq!(json["status"], "error");
    assert_eq!(json["title"], "密码不正确");
    assert_eq!(json["layer"], "locked.zip");
    assert!(!body_text(&wrong_json.2).contains("secret payload"));
    let wrong_html = request(
        app.clone(),
        Method::POST,
        "/_archive?__mirador=archive",
        &[("Content-Type", "application/x-www-form-urlencoded")],
        Some(b"path=%2Flocked.zip%2F&query=&password=wrong"),
    )
    .await;
    assert_eq!(wrong_html.0, StatusCode::OK);
    let html = body_text(&wrong_html.2);
    assert!(html.contains("id=\"archive-unlock-dialog\""), "{html}");
    assert!(html.contains("密码不正确"), "{html}");
    assert!(!html.contains("secret payload"), "{html}");

    // 403: path traversal only. Folder zips are always available, so a
    // plain directory download streams a zip instead of refusing.
    let (status, headers, body) = get(&app, "/..%2F..%2Fetc%2Fpasswd").await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/html; charset=utf-8")
    );
    let html = body_text(&body);
    assert!(html.contains("<h1>无法访问</h1>"), "{html}");
    assert!(html.contains("无法打开这个地址"), "{html}");
    assert!(html.contains("data-history-back"), "{html}");
    let (status, headers, body) = get(&app, "/docs/?download=zip").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header(&headers, "content-type"), Some("application/zip"));
    assert!(body.starts_with(b"PK"), "folder zip bytes");

    // 404: page, file with trailing slash, archive entry, nav JSON error text.
    for (uri, expected_message) in [
        ("/missing", "这个文件不存在，或已被移动"),
        ("/doc.md/", "这个文件不存在，或已被移动"),
        ("/plain.zip/missing.txt", "压缩包中没有这个条目"),
    ] {
        let (status, headers, body) = get(&app, uri).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{uri}");
        assert_eq!(
            header(&headers, "content-type"),
            Some("text/html; charset=utf-8"),
            "{uri}"
        );
        let html = body_text(&body);
        assert!(html.contains("<h1>页面不存在</h1>"), "{uri}: {html}");
        assert!(html.contains(expected_message), "{uri}: {html}");
        assert!(html.contains("data-history-back"), "{uri}");
        assert!(html.contains("返回首页"), "{uri}");
    }
    let (status, headers, body) = get(&app, "/_nav?__mirador=nav&dir=..%2Fetc").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/plain; charset=utf-8")
    );
    assert_eq!(header(&headers, "cache-control"), None);
    assert_eq!(header(&headers, "x-content-type-options"), None);
    assert_eq!(header(&headers, "content-security-policy"), None);
    assert_eq!(body_text(&body), "目录不存在");

    // 410: stale folder-zip token, HEAD keeps the length.
    let (status, headers, body) = get(&app, "/docs/?download=zip&token=bad").await;
    assert_eq!(status, StatusCode::GONE);
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/plain; charset=utf-8")
    );
    assert_eq!(header(&headers, "cache-control"), Some("no-store"));
    assert_eq!(header(&headers, "x-content-type-options"), Some("nosniff"));
    assert_eq!(header(&headers, "content-security-policy"), None);
    assert_eq!(body_text(&body), "下载链接已失效，请重新点击下载");
    let (status, headers, body) = request(
        app.clone(),
        Method::HEAD,
        "/docs/?download=zip&token=bad",
        &[],
        None,
    )
    .await;
    assert_eq!(status, StatusCode::GONE);
    assert_eq!(header(&headers, "content-length"), Some("45"));
    assert!(body.is_empty());

    // 413: oversized unlock body (HTML and JSON) and oversized folder zip.
    let large = format!("password={}", "a".repeat(70_000));
    let (status, headers, body) = request(
        app.clone(),
        Method::POST,
        "/_archive?__mirador=archive",
        &[("Content-Type", "application/x-www-form-urlencoded")],
        Some(large.as_bytes()),
    )
    .await;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/html; charset=utf-8")
    );
    let html = body_text(&body);
    assert!(html.contains("<h1>无法预览</h1>"), "{html}");
    assert!(html.contains("请求体过大"), "{html}");
    let (status, headers, body) = request(
        app.clone(),
        Method::POST,
        "/_archive?__mirador=archive",
        &[
            ("Content-Type", "application/x-www-form-urlencoded"),
            ("Accept", "application/json"),
        ],
        Some(large.as_bytes()),
    )
    .await;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
    assert_eq!(
        header(&headers, "content-type"),
        Some("application/json; charset=utf-8")
    );
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(json["status"], "error");
    assert_eq!(json["message"], "请求体过大");

    let limit_state = AppState::new(root.clone(), 0)
        .with_limits(Limits {
            folder_zip: FolderZipLimits { max_bytes: 10 },
            ..Limits::default()
        })
        .with_isolated_archive_temp();
    let limited = make_app(limit_state);
    let (status, _, body) = get(&limited, "/docs/?download=zip").await;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
    let html = body_text(&body);
    assert!(html.contains("<h1>无法预览</h1>"), "{html}");
    assert!(html.contains("文件夹过大，无法打包下载"), "{html}");

    write_zip(
        &root.join("many.zip"),
        &[("a.txt", b"a\n"), ("b.txt", b"b\n")],
    );
    let archive_limit_state = AppState::new(root.clone(), 0)
        .with_limits(Limits {
            archive: ArchiveLimits {
                max_entries: 1,
                ..ArchiveLimits::default()
            },
            ..Limits::default()
        })
        .with_isolated_archive_temp();
    let archive_limited = make_app(archive_limit_state);
    let (status, _, body) = get(&archive_limited, "/many.zip/").await;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
    let html = body_text(&body);
    assert!(html.contains("<h1>压缩包超出资源限制</h1>"), "{html}");

    // 500: nav payload fails when the root directory is gone; per SEC-08 and
    // BRW-07, `/_nav` error responses are plain text without cache/security
    // headers.
    let nav_dir = tempfile::tempdir().unwrap();
    let nav_root = nav_dir.path().join("root");
    write_files(&nav_root, &[("doc.md", "# doc\n"), ("docs/a.md", "# a\n")]);
    let nav_app = make_app(state(&nav_root));
    let canonical = std::fs::canonicalize(&nav_root).unwrap();
    let moved = nav_dir.path().join("root-moved");
    std::fs::rename(&canonical, &moved).unwrap();
    let (status, headers, body) = get(&nav_app, "/_nav?__mirador=nav").await;
    assert_eq!(status, StatusCode::INTERNAL_SERVER_ERROR);
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/plain; charset=utf-8")
    );
    assert_eq!(header(&headers, "cache-control"), None);
    assert_eq!(header(&headers, "x-content-type-options"), None);
    assert_eq!(header(&headers, "content-security-policy"), None);
    assert_eq!(body_text(&body), "导航加载失败");
    let (status, _, body) = get(&nav_app, "/_nav?__mirador=nav&dir=docs").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(body_text(&body), "目录不存在");
    let (status, _, body) = get(&nav_app, "/doc.md").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert!(body_text(&body).contains("<h1>页面不存在</h1>"));
    std::fs::rename(&moved, &canonical).unwrap();
}

#[tokio::test]
async fn cache_and_download_header_matrix() {
    let dir = sec08_fixture();
    let root = root_of(&dir);
    let app = make_app(state(&root));

    // Page: no-store + nosniff + nonce CSP, exact length, no framing header.
    let (status, headers, body) = get(&app, "/").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/html; charset=utf-8")
    );
    assert_eq!(header(&headers, "cache-control"), Some("no-store"));
    assert_eq!(header(&headers, "x-content-type-options"), Some("nosniff"));
    assert!(header(&headers, "content-security-policy").is_some());
    assert_eq!(header(&headers, "x-frame-options"), None);
    assert_eq!(header(&headers, "content-disposition"), None);
    assert_eq!(
        header(&headers, "content-length"),
        Some(body.len().to_string().as_str())
    );
    let page_len = body.len();

    // Source page keeps the page security headers.
    let (_, headers, body) = get(&app, "/doc.md?raw=1").await;
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/html; charset=utf-8")
    );
    assert_eq!(header(&headers, "cache-control"), Some("no-store"));
    assert_eq!(header(&headers, "x-content-type-options"), Some("nosniff"));
    assert!(header(&headers, "content-security-policy").is_some());
    assert_eq!(
        header(&headers, "content-length"),
        Some(body.len().to_string().as_str())
    );

    // Download: original bytes, attachment with ASCII fallback + RFC 5987,
    // no CSP, no-store + nosniff, exact length.
    let (status, headers, body) = get(&app, "/note.txt?download=1").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/plain; charset=utf-8")
    );
    assert_eq!(header(&headers, "cache-control"), Some("no-store"));
    assert_eq!(header(&headers, "x-content-type-options"), Some("nosniff"));
    assert_eq!(header(&headers, "content-security-policy"), None);
    let disposition = header(&headers, "content-disposition").unwrap();
    assert_eq!(
        disposition,
        "attachment; filename=\"note.txt\"; filename*=UTF-8''note%2Etxt"
    );
    assert_eq!(header(&headers, "content-length"), Some("5"));
    assert_eq!(body, b"tiny\n");

    let (status, headers, body) = get(&app, "/%E6%8A%A5%E5%91%8A%202024.txt?download=1").await;
    assert_eq!(status, StatusCode::OK);
    let disposition = header(&headers, "content-disposition").unwrap();
    assert!(
        disposition.contains("filename=\"__ 2024.txt\""),
        "{disposition}"
    );
    assert!(
        disposition.contains("filename*=UTF-8''%E6%8A%A5%E5%91%8A%202024%2Etxt"),
        "{disposition}"
    );
    assert_eq!(body, b"unicode name\n");
    assert_eq!(header(&headers, "content-length"), Some("13"));

    #[cfg(unix)]
    {
        // Quote/CR/LF/semicolon filename: no header injection, exactly two
        // quotes, CR/LF percent-encoded in the RFC 5987 part.
        let name = "a\"b\r\nc;e.txt";
        std::fs::write(root.join(name), b"weird name\n").unwrap();
        let (status, headers, body) = get(&app, "/a%22b%0D%0Ac%3Be.txt?download=1").await;
        assert_eq!(status, StatusCode::OK);
        let disposition = header(&headers, "content-disposition").unwrap().to_string();
        assert!(!disposition.contains('\r'), "{disposition:?}");
        assert!(!disposition.contains('\n'), "{disposition:?}");
        assert_eq!(disposition.matches('"').count(), 2, "{disposition:?}");
        assert!(
            disposition.contains("filename=\"a_b__c_e.txt\""),
            "{disposition:?}"
        );
        assert!(disposition.contains("%0D%0A"), "{disposition:?}");
        assert!(disposition.contains("%22"), "{disposition:?}");
        assert_eq!(body, b"weird name\n");
    }

    // Subresource, image and SVG headers.
    let (_, headers, body) = get_with(&app, "/big.css", &[("Sec-Fetch-Dest", "style")]).await;
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/css; charset=utf-8")
    );
    assert_eq!(header(&headers, "cache-control"), Some("no-store"));
    assert_eq!(header(&headers, "x-content-type-options"), Some("nosniff"));
    assert_eq!(header(&headers, "content-security-policy"), None);
    assert_eq!(header(&headers, "content-disposition"), None);
    assert_eq!(
        header(&headers, "content-length"),
        Some(body.len().to_string().as_str())
    );
    let (_, headers, body) = get_with(&app, "/image.png", &[("Sec-Fetch-Dest", "image")]).await;
    assert_eq!(header(&headers, "content-type"), Some("image/png"));
    assert_eq!(header(&headers, "cache-control"), Some("no-store"));
    assert_eq!(header(&headers, "x-content-type-options"), Some("nosniff"));
    assert_eq!(header(&headers, "content-security-policy"), None);
    assert_eq!(header(&headers, "content-length"), Some("48"));
    assert_eq!(body.len(), 48);
    let (_, headers, body) = get(&app, "/evil.svg").await;
    assert_eq!(header(&headers, "content-type"), Some("image/svg+xml"));
    assert_eq!(
        header(&headers, "content-security-policy"),
        Some(SVG_SANDBOX_CSP)
    );
    assert_eq!(header(&headers, "cache-control"), Some("no-store"));
    assert_eq!(header(&headers, "x-content-type-options"), Some("nosniff"));
    assert_eq!(
        header(&headers, "content-length"),
        Some(body.len().to_string().as_str())
    );

    // JSON nav: no-store, exact length, but no nosniff/CSP.
    let (_, headers, body) = get(&app, "/_nav?__mirador=nav").await;
    assert_eq!(header(&headers, "content-type"), Some("application/json"));
    assert_eq!(header(&headers, "cache-control"), Some("no-store"));
    assert_eq!(header(&headers, "x-content-type-options"), None);
    assert_eq!(header(&headers, "content-security-policy"), None);
    assert_eq!(
        header(&headers, "content-length"),
        Some(body.len().to_string().as_str())
    );

    // Immutable assets; plain-text error; 301/303 redirect policies.
    let (_, headers, body) = get(&app, "/_assets/app.css?__mirador=asset").await;
    assert_eq!(
        header(&headers, "content-type"),
        Some("text/css; charset=utf-8")
    );
    assert_eq!(
        header(&headers, "cache-control"),
        Some("public, max-age=31536000, immutable")
    );
    assert_eq!(header(&headers, "x-content-type-options"), Some("nosniff"));
    assert_eq!(header(&headers, "content-security-policy"), None);
    assert_eq!(
        header(&headers, "content-length"),
        Some(body.len().to_string().as_str())
    );
    assert!(!body_text(&body).contains("a real app css"));
    let (_, headers, body) = get(&app, "/_format?__mirador=format").await;
    assert_eq!(header(&headers, "cache-control"), Some("no-store"));
    assert_eq!(header(&headers, "x-content-type-options"), Some("nosniff"));
    assert_eq!(header(&headers, "content-length"), Some("27"));
    assert_eq!(body.len(), 27);

    let (_, headers, _) = get(&app, "/docs").await;
    assert_eq!(header(&headers, "location"), Some("/docs/"));
    assert_eq!(header(&headers, "cache-control"), None);
    assert_eq!(header(&headers, "x-content-type-options"), Some("nosniff"));
    assert_eq!(header(&headers, "content-length"), Some("0"));

    // HTML no longer redirects to a second origin: it is the original
    // top-level document on the main origin, with no Location header.
    let (status, headers, body) = get(&app, "/page.html").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header(&headers, "content-type"), Some("text/html"));
    assert_eq!(header(&headers, "location"), None);
    assert_eq!(header(&headers, "content-security-policy"), None);
    assert!(body_text(&body).starts_with("<!doctype html>"));

    // 303 settings redirect: no-store, Location, no nosniff (unlike 301),
    // referrer-policy no-referrer, Set-Cookie and empty body.
    let config_dir = tempfile::tempdir().unwrap();
    let (settings, token) = settings_test_app(&root, config_dir.path(), false);
    let (status, headers, body) = get(
        &settings,
        &format!("/settings?__mirador=settings&access={token}"),
    )
    .await;
    assert_eq!(status, StatusCode::SEE_OTHER);
    assert_eq!(
        header(&headers, "location"),
        Some("/settings?__mirador=settings")
    );
    assert_eq!(header(&headers, "cache-control"), Some("no-store"));
    assert_eq!(header(&headers, "x-content-type-options"), None);
    assert_eq!(header(&headers, "referrer-policy"), Some("no-referrer"));
    assert_eq!(header(&headers, "content-length"), Some("0"));
    assert_eq!(header(&headers, "content-security-policy"), None);
    assert!(header(&headers, "set-cookie").is_some());
    assert!(body.is_empty());

    assert!(page_len > 32);
}

#[tokio::test]
async fn compression_negotiation_vary_and_head() {
    let dir = sec08_fixture();
    let root = root_of(&dir);
    let app = make_app(state(&root));

    // Identity baseline.
    let (_, base_headers, base_body) = get(&app, "/").await;
    assert_eq!(header(&base_headers, "content-encoding"), None);
    let page_len = base_body.len();
    assert_eq!(
        header(&base_headers, "content-length"),
        Some(page_len.to_string().as_str())
    );
    assert_eq!(header(&base_headers, "vary"), Some("accept-encoding"));

    // gzip and br negotiate independently; "gzip, br" prefers br.
    for (accept, expected) in [("gzip", "gzip"), ("br", "br"), ("gzip, br", "br")] {
        let (status, headers, body) = get_with(&app, "/", &[("Accept-Encoding", accept)]).await;
        assert_eq!(status, StatusCode::OK, "{accept}");
        assert_eq!(
            header(&headers, "content-encoding"),
            Some(expected),
            "{accept}"
        );
        assert_eq!(
            header(&headers, "vary"),
            Some("accept-encoding"),
            "{accept}"
        );
        assert_eq!(header(&headers, "content-length"), None, "{accept}");
        assert!(
            header(&headers, "content-security-policy").is_some(),
            "{accept}"
        );
        assert_eq!(
            header(&headers, "cache-control"),
            Some("no-store"),
            "{accept}"
        );
        assert_eq!(
            header(&headers, "x-content-type-options"),
            Some("nosniff"),
            "{accept}"
        );
        if expected == "gzip" {
            let text = decode_gzip(&body);
            assert!(text.contains("<!doctype html>"), "{accept}");
            assert!(text.contains("data-page=\"dir\""), "{accept}");
        } else {
            assert!(!body.is_empty(), "{accept}");
            assert!(body.len() < page_len, "{accept}");
        }
    }

    // Identity/empty/q=0 requests stay uncompressed but advertise Vary for
    // compressible responses.
    for accept in ["identity", "", "gzip;q=0"] {
        let (_, headers, body) = get_with(&app, "/", &[("Accept-Encoding", accept)]).await;
        assert_eq!(header(&headers, "content-encoding"), None, "{accept:?}");
        assert_eq!(
            header(&headers, "vary"),
            Some("accept-encoding"),
            "{accept:?}"
        );
        assert_eq!(
            header(&headers, "content-length"),
            Some(page_len.to_string().as_str()),
            "{accept:?}"
        );
        assert_eq!(body.len(), page_len, "{accept:?}");
    }
    let (_, headers, body) = get(&app, "/").await;
    assert_eq!(header(&headers, "content-encoding"), None);
    assert_eq!(body.len(), page_len);

    // Responses below 32 bytes are never compressed and carry no Vary.
    for accept in ["gzip", "br", "identity"] {
        let (_, headers, body) =
            get_with(&app, "/note.txt?download=1", &[("Accept-Encoding", accept)]).await;
        assert_eq!(header(&headers, "content-encoding"), None, "{accept}");
        assert_eq!(header(&headers, "vary"), None, "{accept}");
        assert_eq!(header(&headers, "content-length"), Some("5"), "{accept}");
        assert_eq!(body, b"tiny\n");
    }

    // Images (except image/svg+xml) are excluded from compression; SVG is
    // compressed.
    for accept in ["gzip", "br", "identity"] {
        let (_, headers, body) = get_with(&app, "/image.png", &[("Accept-Encoding", accept)]).await;
        assert_eq!(header(&headers, "content-encoding"), None, "{accept}");
        assert_eq!(header(&headers, "vary"), None, "{accept}");
        assert_eq!(header(&headers, "content-length"), Some("48"), "{accept}");
        assert_eq!(body.len(), 48);
    }
    let (_, headers, body) = get_with(&app, "/evil.svg", &[("Accept-Encoding", "gzip")]).await;
    assert_eq!(header(&headers, "content-encoding"), Some("gzip"));
    assert_eq!(header(&headers, "vary"), Some("accept-encoding"));
    assert_eq!(header(&headers, "content-length"), None);
    assert_eq!(
        header(&headers, "content-security-policy"),
        Some(SVG_SANDBOX_CSP)
    );
    assert!(decode_gzip(&body).contains("<svg"));

    // Downloads, nav JSON and immutable assets compress too.
    let (_, headers, body) =
        get_with(&app, "/big.txt?download=1", &[("Accept-Encoding", "gzip")]).await;
    assert_eq!(header(&headers, "content-encoding"), Some("gzip"));
    assert_eq!(header(&headers, "vary"), Some("accept-encoding"));
    assert_eq!(header(&headers, "content-length"), None);
    assert!(
        header(&headers, "content-disposition")
            .unwrap_or_default()
            .contains("attachment")
    );
    assert!(decode_gzip(&body).contains("bigtextneedle"));
    let (_, headers, body) =
        get_with(&app, "/_nav?__mirador=nav", &[("Accept-Encoding", "gzip")]).await;
    assert_eq!(header(&headers, "content-encoding"), Some("gzip"));
    assert_eq!(header(&headers, "vary"), Some("accept-encoding"));
    assert!(decode_gzip(&body).starts_with("{\"root\""));
    let (_, headers, body) = get_with(
        &app,
        "/_assets/app.css?__mirador=asset",
        &[("Accept-Encoding", "gzip")],
    )
    .await;
    assert_eq!(header(&headers, "content-encoding"), Some("gzip"));
    assert_eq!(
        header(&headers, "cache-control"),
        Some("public, max-age=31536000, immutable")
    );
    assert!(decode_gzip(&body).contains("@font-face"));

    // Long errors compress; a <32-byte plain-text error does not.
    let (_, headers, body) = get_with(&app, "/missing", &[("Accept-Encoding", "gzip")]).await;
    assert_eq!(header(&headers, "content-encoding"), Some("gzip"));
    assert_eq!(header(&headers, "vary"), Some("accept-encoding"));
    let text = decode_gzip(&body);
    assert!(text.contains("data-error-page=\"1\""), "{text}");
    assert!(text.contains("<h1>页面不存在</h1>"), "{text}");
    let (_, headers, body) = get_with(
        &app,
        "/_format?__mirador=format",
        &[("Accept-Encoding", "gzip")],
    )
    .await;
    assert_eq!(header(&headers, "content-encoding"), None);
    assert_eq!(header(&headers, "vary"), None);
    assert_eq!(header(&headers, "content-length"), Some("27"));
    assert_eq!(body_text(&body), "这个操作暂时不支持");

    // HEAD never compresses and keeps the identity length.
    let (status, headers, body) = request(
        app.clone(),
        Method::HEAD,
        "/",
        &[("Accept-Encoding", "gzip")],
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header(&headers, "content-encoding"), None);
    assert_eq!(header(&headers, "vary"), None);
    assert_eq!(
        header(&headers, "content-length"),
        Some(page_len.to_string().as_str())
    );
    assert!(body.is_empty());
    let (status, headers, body) = request(
        app.clone(),
        Method::HEAD,
        "/big.txt?download=1",
        &[("Accept-Encoding", "gzip")],
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header(&headers, "content-encoding"), None);
    assert_eq!(header(&headers, "vary"), None);
    assert!(body.is_empty());
    let (_, _, file_len_body) = get(&app, "/big.txt?download=1").await;
    assert_eq!(
        header(&headers, "content-length"),
        Some(file_len_body.len().to_string().as_str())
    );
    let (_, _, base_error) = get(&app, "/missing").await;
    let (status, headers, body) = request(
        app.clone(),
        Method::HEAD,
        "/missing",
        &[("Accept-Encoding", "gzip")],
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(header(&headers, "content-encoding"), None);
    assert_eq!(header(&headers, "vary"), None);
    assert_eq!(
        header(&headers, "content-length"),
        Some(base_error.len().to_string().as_str())
    );
    assert!(body.is_empty());

    // Main-origin HTML documents compress like any other response; images
    // stay uncompressed while SVG compresses.
    let (_, headers, body) = get_with(&app, "/page.html", &[("Accept-Encoding", "gzip")]).await;
    assert_eq!(header(&headers, "content-encoding"), Some("gzip"));
    assert_eq!(header(&headers, "vary"), Some("accept-encoding"));
    assert!(decode_gzip(&body).contains("SEC-08 Page"));
    let (_, headers, _) = get_with(&app, "/page.html", &[("Accept-Encoding", "br")]).await;
    assert_eq!(header(&headers, "content-encoding"), Some("br"));
    let (_, headers, body) = get_with(&app, "/image.png", &[("Accept-Encoding", "gzip")]).await;
    assert_eq!(header(&headers, "content-encoding"), None);
    assert_eq!(header(&headers, "vary"), None);
    assert_eq!(body.len(), 48);
    let (_, headers, body) = get_with(&app, "/evil.svg", &[("Accept-Encoding", "gzip")]).await;
    assert_eq!(header(&headers, "content-encoding"), Some("gzip"));
    assert!(decode_gzip(&body).contains("<svg"));

    // Settings origin compresses the page and keeps framing/cache headers.
    let config_dir = tempfile::tempdir().unwrap();
    let (settings, token) = settings_test_app(&root, config_dir.path(), false);
    let (_, exchange_headers, _) = get(
        &settings,
        &format!("/settings?__mirador=settings&access={token}"),
    )
    .await;
    let cookie = header(&exchange_headers, "set-cookie")
        .unwrap()
        .split(';')
        .next()
        .unwrap()
        .to_string();
    let (status, headers, body) = get_with(
        &settings,
        "/settings?__mirador=settings",
        &[("Cookie", &cookie), ("Accept-Encoding", "gzip")],
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header(&headers, "content-encoding"), Some("gzip"));
    assert_eq!(header(&headers, "vary"), Some("accept-encoding"));
    assert_eq!(header(&headers, "content-length"), None);
    assert_eq!(header(&headers, "x-frame-options"), Some("DENY"));
    assert_eq!(header(&headers, "cache-control"), Some("no-store"));
    assert_eq!(header(&headers, "x-content-type-options"), Some("nosniff"));
    assert!(decode_gzip(&body).contains("settings-standalone-card"));
    let (_, headers, body) = get_with(
        &settings,
        "/_assets/app.js?__mirador=asset",
        &[("Accept-Encoding", "gzip")],
    )
    .await;
    assert_eq!(header(&headers, "content-encoding"), Some("gzip"));
    assert_eq!(
        header(&headers, "cache-control"),
        Some("public, max-age=31536000, immutable")
    );
    assert!(!body.is_empty());

    // No acceptable encoding: tower-http enforces 406 with the intact body.
    let (status, headers, body) = get_with(&app, "/", &[("Accept-Encoding", "*;q=0")]).await;
    assert_eq!(status, StatusCode::NOT_ACCEPTABLE);
    assert_eq!(header(&headers, "content-encoding"), None);
    assert_eq!(header(&headers, "vary"), Some("accept-encoding"));
    assert_eq!(
        header(&headers, "content-length"),
        Some(page_len.to_string().as_str())
    );
    assert_eq!(body.len(), page_len);
}
