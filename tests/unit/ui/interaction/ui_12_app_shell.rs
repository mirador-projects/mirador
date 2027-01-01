//! UI-12: client application shell, page-data API, native-document bypass and
//! capability switches.

use std::sync::Arc;

use mirador::test_support::assets::app_css;

use axum::Router;
use axum::body::Body;
use axum::body::to_bytes;
use axum::http::{HeaderMap, HeaderValue, Method, Request, StatusCode};
use mirador::test_support::server::{AppState, app};
use serde_json::Value;
use tower::ServiceExt;

use super::ui_10_assets::plugin_host;

fn fixture_root(id: &str) -> std::path::PathBuf {
    std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/ui/interaction")
        .join(id)
        .join("root")
}

fn state(root: &std::path::Path) -> AppState {
    AppState::new(std::fs::canonicalize(root).unwrap(), 20 * 1024 * 1024)
        .with_isolated_archive_temp()
}

fn nav_headers() -> HeaderMap {
    let mut headers = HeaderMap::new();
    headers.insert("sec-fetch-site", HeaderValue::from_static("none"));
    headers.insert("sec-fetch-mode", HeaderValue::from_static("navigate"));
    headers.insert("sec-fetch-dest", HeaderValue::from_static("document"));
    headers.insert("accept", HeaderValue::from_static("text/html"));
    headers
}

fn page_api_headers() -> HeaderMap {
    let mut headers = HeaderMap::new();
    headers.insert("x-mirador-page", HeaderValue::from_static("1"));
    headers.insert("accept", HeaderValue::from_static("application/json"));
    headers
}

async fn send(
    app: Router,
    method: Method,
    uri: &str,
    headers: HeaderMap,
) -> (StatusCode, HeaderMap, Vec<u8>) {
    let mut builder = Request::builder().method(method).uri(uri);
    let target = builder.headers_mut().unwrap();
    for (name, value) in &headers {
        target.insert(name.clone(), value.clone());
    }
    let response = app
        .oneshot(builder.body(Body::empty()).unwrap())
        .await
        .unwrap();
    let status = response.status();
    let response_headers = response.headers().clone();
    let body = to_bytes(response.into_body(), 20_000_000).await.unwrap();
    (status, response_headers, body.to_vec())
}

async fn get(app: Router, uri: &str, headers: HeaderMap) -> (StatusCode, HeaderMap, String) {
    let (status, headers, body) = send(app, Method::GET, uri, headers).await;
    (status, headers, String::from_utf8_lossy(&body).into_owned())
}

fn header<'a>(headers: &'a HeaderMap, name: &str) -> &'a str {
    headers
        .get(name)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("")
}

fn json(body: &str) -> Value {
    serde_json::from_str(body).unwrap_or_else(|error| panic!("invalid json: {error}\n{body}"))
}

fn cookie_pair(headers: &HeaderMap) -> String {
    header(headers, "set-cookie")
        .split(';')
        .next()
        .unwrap_or("")
        .to_string()
}

#[tokio::test]
async fn browser_navigation_gets_fast_shell_and_page_api_returns_payload() {
    let root = fixture_root("UI-12");
    let app = app(state(&root));

    // Plain HTTP clients keep the server-rendered page contract.
    let (status, _, full) = get(app.clone(), "/home.md", HeaderMap::new()).await;
    assert_eq!(status, StatusCode::OK);
    assert!(full.contains("class=\"markdown-body\""), "{full}");
    assert!(!full.contains("data-app-shell"), "{full}");
    assert!(
        full.starts_with("<!doctype html><html lang=\"zh-CN\" class=\"js\""),
        "no-js start class must be gone: {full}"
    );
    assert!(!full.contains("no-js"), "{full}");
    assert!(full.contains("id=\"toc-rail\""), "{full}");
    assert!(full.contains("id=\"find-open\""), "{full}");
    assert!(full.contains("id=\"copy-file\""), "{full}");

    // A real browser document navigation gets the fast shell before any
    // Markdown rendering or highlight assets.
    let (status, headers, shell) = get(app.clone(), "/home.md", nav_headers()).await;
    assert_eq!(status, StatusCode::OK);
    assert!(shell.contains("data-app-shell=\"1\""), "{shell}");
    assert!(shell.contains("data-skeleton=\"doc\""), "{shell}");
    assert!(shell.contains("data-route-scene=\"preview\""), "{shell}");
    assert!(shell.contains("class=\"skeleton skeleton-doc\""), "{shell}");
    assert!(shell.contains("aria-busy=\"true\""), "{shell}");
    assert!(!shell.contains("markdown-body"), "{shell}");
    assert!(!shell.contains("highlight.js"), "{shell}");
    assert!(!shell.contains("highlight.css"), "{shell}");
    assert!(
        shell.contains("<div class=\"topbar-title\"><h1>home.md</h1></div>"),
        "{shell}"
    );
    assert!(
        shell.contains("<span class=\"current\">home.md</span>"),
        "{shell}"
    );
    let csp = header(&headers, "content-security-policy");
    let script_src = csp
        .split("script-src ")
        .nth(1)
        .and_then(|rest| rest.split(';').next())
        .unwrap_or("");
    assert!(script_src.contains("'nonce-"), "{csp}");
    assert!(!script_src.contains("'unsafe-inline'"), "{csp}");
    assert!(!script_src.contains("'self'"), "{csp}");

    // The page API returns the structured payload with the real fragments.
    let (status, _, body) = get(app.clone(), "/home.md", page_api_headers()).await;
    assert_eq!(status, StatusCode::OK);
    let payload = json(&body);
    assert_eq!(payload["kind"], "page");
    assert_eq!(payload["pageKind"], "doc");
    assert_eq!(payload["status"], 200);
    assert_eq!(payload["title"], "home.md");
    assert_eq!(payload["topbarTitle"], "home.md");
    assert_eq!(payload["hasToc"], true);
    assert_eq!(payload["currentPath"], "home.md");
    assert_eq!(payload["currentIsDir"], false);
    let islands: Vec<&str> = payload["islands"]
        .as_array()
        .unwrap()
        .iter()
        .map(|value| value.as_str().unwrap())
        .collect();
    for expected in [
        "appearance",
        "nav",
        "islandhead",
        "more",
        "filetools",
        "toc",
        "code",
        "linetarget",
        "export",
        "totop",
        "scrollbar",
    ] {
        assert!(
            islands.contains(&expected),
            "missing {expected}: {islands:?}"
        );
    }
    assert!(
        !islands.contains(&"media"),
        "the media viewer is a global service, not a page island: {islands:?}"
    );
    let body_html = payload["body"].as_str().unwrap();
    assert!(body_html.contains("class=\"markdown-body\""), "{body_html}");
    assert!(body_html.contains("class=\"toc-inline\""), "{body_html}");
    assert!(body_html.contains("id=\"find-open\""), "{body_html}");
    assert!(body_html.contains("id=\"copy-file\""), "{body_html}");

    // Source pages advertise highlight needs; the shell still omits highlight.
    let (_, _, source_shell) = get(app.clone(), "/notes.txt", nav_headers()).await;
    assert!(
        source_shell.contains("data-skeleton=\"source\""),
        "{source_shell}"
    );
    assert!(!source_shell.contains("highlight.js"), "{source_shell}");
    let (_, _, source_body) = get(app.clone(), "/notes.txt", page_api_headers()).await;
    let source = json(&source_body);
    assert_eq!(source["pageKind"], "source");
    assert_eq!(source["needsHighlight"], true);
    assert_eq!(source["hasToc"], false);
    assert!(
        source["islands"]
            .as_array()
            .unwrap()
            .iter()
            .any(|value| value == "source")
    );

    // Archive paths get the directory skeleton and extract scene without
    // touching extraction during the shell response.
    let (status, _, archive_shell) = get(app.clone(), "/sample.zip/", nav_headers()).await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        archive_shell.contains("data-skeleton=\"dir\""),
        "{archive_shell}"
    );
    assert!(
        archive_shell.contains("data-route-scene=\"extract\""),
        "{archive_shell}"
    );
    assert!(
        !archive_shell.contains("class=\"dir-row\""),
        "{archive_shell}"
    );
    let (_, _, archive_body) = get(app.clone(), "/sample.zip/", page_api_headers()).await;
    let archive = json(&archive_body);
    assert_eq!(archive["kind"], "page");
    assert_eq!(archive["pageKind"], "dir");
    assert!(
        archive["body"].as_str().unwrap().contains("docs"),
        "{archive}"
    );
}

#[tokio::test]
async fn native_documents_bypass_the_shell_and_archive_entries_warm_first() {
    let root = fixture_root("UI-12");
    let app = app(state(&root));

    // Non-archive native HTML is served directly, never wrapped in the shell.
    let (status, _, raw) = get(app.clone(), "/page.html", nav_headers()).await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        raw.contains("<h1 id=\"raw-doc\">Raw document</h1>"),
        "{raw}"
    );
    assert!(!raw.contains("data-app-shell"), "{raw}");

    // The page API describes native documents and sets a one-time bypass
    // cookie so the following native navigation does not enter the shell.
    let (status, headers, body) = get(app.clone(), "/page.html", page_api_headers()).await;
    assert_eq!(status, StatusCode::OK);
    let payload = json(&body);
    assert_eq!(payload["kind"], "document");
    assert_eq!(payload["status"], 200);
    let cookie = cookie_pair(&headers);
    assert!(cookie.starts_with("mirador_shell_bypass="), "{cookie}");
    assert!(
        header(&headers, "set-cookie").contains("HttpOnly"),
        "{:?}",
        headers
    );
    let mut bypass = nav_headers();
    bypass.insert("cookie", HeaderValue::from_str(&cookie).unwrap());
    let (status, headers, raw) = get(app.clone(), "/page.html", bypass).await;
    assert_eq!(status, StatusCode::OK);
    assert!(raw.contains("Raw document"), "{raw}");
    assert!(!raw.contains("data-app-shell"), "{raw}");
    assert!(
        header(&headers, "set-cookie").contains("Max-Age=0"),
        "bypass cookie must be cleared: {}",
        header(&headers, "set-cookie")
    );

    // An archive entry is a shell initially; the API performs the extraction
    // and returns a native-document instruction plus the bypass cookie.
    let (status, _, archive_shell) =
        get(app.clone(), "/sample.zip/docs/page.html", nav_headers()).await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        archive_shell.contains("data-app-shell=\"1\""),
        "{archive_shell}"
    );
    let (status, headers, body) = get(
        app.clone(),
        "/sample.zip/docs/page.html",
        page_api_headers(),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let payload = json(&body);
    assert_eq!(payload["kind"], "document");
    let cookie = cookie_pair(&headers);
    assert!(cookie.starts_with("mirador_shell_bypass="), "{cookie}");
    let mut bypass = nav_headers();
    bypass.insert("cookie", HeaderValue::from_str(&cookie).unwrap());
    let (status, headers, raw) = get(app.clone(), "/sample.zip/docs/page.html", bypass).await;
    assert_eq!(status, StatusCode::OK);
    assert!(raw.contains("<h1>Archive HTML</h1>"), "{raw}");
    assert!(!raw.contains("data-app-shell"), "{raw}");
    assert!(header(&headers, "set-cookie").contains("Max-Age=0"));

    // Attachment requests become native file instructions as well.
    let (_, headers, body) = get(app.clone(), "/home.md?download=1", page_api_headers()).await;
    let payload = json(&body);
    assert_eq!(payload["kind"], "file");
    assert!(cookie_pair(&headers).starts_with("mirador_shell_bypass="));
}

#[tokio::test]
async fn redirects_and_errors_keep_navigation_contract() {
    let root = fixture_root("UI-12");
    let app = app(state(&root));

    // Missing trailing slash: browser keeps the 301 redirect, API describes it.
    let (status, headers, _) = get(app.clone(), "/sub", nav_headers()).await;
    assert_eq!(status, StatusCode::MOVED_PERMANENTLY);
    assert_eq!(header(&headers, "location"), "/sub/");
    let (status, _, body) = get(app.clone(), "/sub", page_api_headers()).await;
    assert_eq!(status, StatusCode::OK);
    let payload = json(&body);
    assert_eq!(payload["kind"], "redirect");
    assert_eq!(payload["status"], 301);
    assert_eq!(payload["location"], "/sub/");

    // Missing pages get the shell first; the API returns the error page with
    // its real 404 status and existing markup/copy.
    let (status, _, shell) = get(app.clone(), "/missing-page", nav_headers()).await;
    assert_eq!(status, StatusCode::OK);
    assert!(shell.contains("data-app-shell=\"1\""), "{shell}");
    let (status, _, body) = get(app.clone(), "/missing-page", page_api_headers()).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let payload = json(&body);
    assert_eq!(payload["kind"], "page");
    assert_eq!(payload["status"], 404);
    assert_eq!(payload["pageKind"], "other");
    assert_eq!(payload["title"], "页面不存在");
    assert!(
        payload["body"]
            .as_str()
            .unwrap()
            .contains("data-error-page=\"1\"")
    );
    assert!(payload["body"].as_str().unwrap().contains("返回上一页"));
}

#[tokio::test]
async fn built_in_page_features_stay_on_and_media_is_not_an_island() {
    let root = fixture_root("UI-12");
    // Switching every optional formatter off must not hide built-in chrome,
    // page features, highlight assets or directory actions.
    let formatters_off = state(&root).with_plugins(Arc::new(plugin_host::formatters_disabled()));
    let app = app(formatters_off);

    let (status, _, doc) = get(app.clone(), "/home.md", HeaderMap::new()).await;
    assert_eq!(status, StatusCode::OK);
    assert!(doc.contains("id=\"toc-rail\""), "{doc}");
    assert!(doc.contains("toc-inline"), "{doc}");
    assert!(doc.contains("id=\"find-open\""), "{doc}");
    assert!(doc.contains("id=\"copy-file\""), "{doc}");
    assert!(doc.contains("id=\"nav-toggle\""), "{doc}");
    assert!(doc.contains("appearance-toggle"), "{doc}");
    assert!(doc.contains("highlight.js"), "{doc}");
    assert!(doc.contains("mirador-theme"), "{doc}");
    let manifest = page_islands(&doc);
    for expected in [
        "appearance",
        "nav",
        "filetools",
        "toc",
        "code",
        "linetarget",
        "export",
    ] {
        assert!(
            manifest.contains(&expected),
            "document manifest keeps {expected}: {manifest:?}"
        );
    }
    assert!(
        !manifest.contains(&"media"),
        "the media viewer is not a page island: {manifest:?}"
    );

    let (_, _, api_body) = get(app.clone(), "/home.md", page_api_headers()).await;
    let payload = json(&api_body);
    assert_eq!(payload["hasToc"], true);
    let api_islands: Vec<&str> = payload["islands"]
        .as_array()
        .unwrap()
        .iter()
        .map(|value| value.as_str().unwrap())
        .collect();
    for expected in ["appearance", "nav", "filetools", "toc", "export"] {
        assert!(
            api_islands.contains(&expected),
            "page API keeps {expected}: {api_islands:?}"
        );
    }
    assert!(!api_islands.contains(&"media"), "{api_islands:?}");

    let (_, _, dir) = get(app.clone(), "/", HeaderMap::new()).await;
    assert!(dir.contains("download=zip"), "{dir}");
    assert!(dir.contains("data-zip=\"1\""), "{dir}");
    assert!(dir.contains("id=\"nav-toggle\""), "{dir}");
    assert!(dir.contains("appearance-toggle"), "{dir}");
    let dir_manifest = page_islands(&dir);
    for expected in ["appearance", "nav", "dirrows", "dirzip"] {
        assert!(
            dir_manifest.contains(&expected),
            "directory manifest keeps {expected}: {dir_manifest:?}"
        );
    }
    assert!(!dir_manifest.contains(&"media"), "{dir_manifest:?}");

    let (status, headers, _) = get(app.clone(), "/?download=zip", HeaderMap::new()).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header(&headers, "content-type"), "application/zip");
    let (status, headers, nav) = get(app.clone(), "/_nav?__mirador=nav", HeaderMap::new()).await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        header(&headers, "content-type").starts_with("application/json"),
        "{}",
        header(&headers, "content-type")
    );
    assert!(nav.contains("home.md"), "{nav}");

    // The shell keeps the full built-in chrome and theme boot.
    let (status, _, shell) = get(app.clone(), "/home.md", nav_headers()).await;
    assert_eq!(status, StatusCode::OK);
    assert!(shell.contains("data-app-shell=\"1\""), "{shell}");
    assert!(shell.contains("id=\"nav-toggle\""), "{shell}");
    assert!(shell.contains("appearance-toggle"), "{shell}");
    assert!(shell.contains("mirador-theme"), "{shell}");

    // No-JS contract removal: no-js class and no-JS CSS rules are gone.
    assert!(!doc.contains("no-js"), "{doc}");
    assert!(
        !app_css().contains("html.no-js"),
        "no-JS CSS must be removed"
    );
}

fn page_islands(html: &str) -> Vec<&str> {
    html.split("data-islands=\"")
        .nth(1)
        .and_then(|rest| rest.split('"').next())
        .unwrap_or("")
        .split_whitespace()
        .collect()
}

#[test]
fn no_js_feature_artifacts_are_removed() {
    // The removed no-JS degradation feature (UI-08) must not leave a spec,
    // fixture, unit module or integration helper behind in the feature tree.
    let repo = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
    let taxonomy = std::fs::read_to_string(repo.join("tests/feature-taxonomy.json"))
        .expect("feature taxonomy");
    assert!(
        !taxonomy.contains("UI-08"),
        "UI-08 still registered in taxonomy"
    );
    for path in [
        "docs/features/ui/shell/UI-08.md",
        "docs/features/ui/interaction/UI-08.md",
        "tests/fixtures/ui/shell/UI-08",
        "tests/fixtures/ui/interaction/UI-08",
        "tests/integration/ui/_interaction-08.mjs",
        "tests/unit/ui/shell/ui_08_no_js.rs",
    ] {
        assert!(
            !repo.join(path).exists(),
            "removed no-JS feature artifact still exists: {path}"
        );
    }
}
