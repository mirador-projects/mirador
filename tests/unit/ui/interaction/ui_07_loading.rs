//! UI-07: server loading-scene markup, error/empty-state links and navigation.
//!
//! Loading constants, controller roles, scene animations and the
//! reduced-motion/print CSS fallbacks live in `tests/check-source-contracts.mjs`;
//! overlay lifecycle and scene rendering are covered by the browser scenario.

use axum::Router;
use axum::body::Body;
use axum::body::to_bytes;
use axum::http::{HeaderMap, Method, Request, StatusCode};
use mirador::test_support::server::{AppState, app};
use tower::ServiceExt;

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

async fn get(app: Router, uri: &str) -> (StatusCode, HeaderMap, String) {
    let request = Request::builder()
        .method(Method::GET)
        .uri(uri)
        .body(Body::empty())
        .unwrap();
    let response = app.oneshot(request).await.unwrap();
    let status = response.status();
    let headers = response.headers().clone();
    let body = to_bytes(response.into_body(), 20_000_000).await.unwrap();
    (status, headers, String::from_utf8_lossy(&body).into_owned())
}

#[tokio::test]
async fn server_marks_navigations_forms_rows_and_archives() {
    let app = app(state(&fixture_root("UI-07")));
    // Document: brand + source carry scenes; download buttons do not.
    let (_, _, doc) = get(app.clone(), "/doc.md").await;
    assert!(
        doc.contains("href=\"/\" aria-label=\"返回首页\" data-tip=\"返回首页\" data-loading-scene=\"generic\""),
        "{doc}"
    );
    assert!(
        doc.contains("<a class=\"action\" href=\"/doc.md?raw=1\" data-loading-scene=\"preview\" data-tip=\"源码\" aria-label=\"源码\">"),
        "{doc}"
    );
    assert!(
        !doc.contains("id=\"search-form\"") && !doc.contains("search-open"),
        "{doc}"
    );
    assert!(
        doc.contains("href=\"/doc.md?download=1\" data-tip=\"下载\""),
        "{doc}"
    );
    assert!(!doc.contains("id=\"export-png\" data-loading"), "{doc}");
    // Directory: preview files, generic folders and no scene on downloads.
    let (_, _, dir) = get(app.clone(), "/").await;
    assert!(dir.contains("<a class=\"nm\" href=\"/doc.md\" title=\"doc.md\" data-loading-scene=\"preview\">doc.md</a>"), "{dir}");
    assert!(dir.contains("<a class=\"nm\" href=\"/folder/\" title=\"folder\" data-loading-scene=\"generic\">folder</a>"), "{dir}");
    assert!(
        dir.contains("href=\"/doc.md?download=1\" data-tip=\"下载\""),
        "{dir}"
    );
    assert!(dir.contains("href=\"/folder/?download=zip\" aria-label=\"打包下载 folder\" data-tip=\"下载\" data-zip=\"1\""), "{dir}");
    assert!(
        !dir.contains("data-loading-scene=\"generic\" aria-label=\"打包下载"),
        "{dir}"
    );
    // Archive entries use the extract scene for every previewable row.
    let (_, _, archive) = get(app.clone(), "/sample.zip/docs/").await;
    for name in ["a.md", "page.html", "pic.png", "style.css"] {
        assert!(
            archive.contains(&format!("data-loading-scene=\"extract\">{name}</a>")),
            "missing extract scene for {name}: {archive}"
        );
    }
    // The removed search page is now an ordinary 404 with no search form,
    // marked result rows or continue-search link.
    let (status, _, search) = get(app, "/search?__mirador=search&q=关键词内容").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert!(!search.contains("search-page-form"), "{search}");
    assert!(!search.contains("result-head"), "{search}");
    assert!(!search.contains("search-more"), "{search}");
    assert!(
        !search.contains("data-loading-scene=\"search\""),
        "{search}"
    );
}

#[tokio::test]
async fn error_and_empty_state_links_carry_navigation_scenes() {
    let router = app(state(&fixture_root("UI-07")));
    let (status, _, missing) = get(router, "/missing-page").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert!(
        missing.contains(
            "data-history-back data-history-fallback=\"/\" data-loading-scene=\"generic\""
        ),
        "{missing}"
    );
    assert!(
        missing.contains("href=\"/\" data-loading-scene=\"generic\">"),
        "{missing}"
    );

    // Empty states: parent link generic, root parent none; archive empty uses extract.
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(dir.path().join("empty/deep")).unwrap();
    std::fs::create_dir_all(dir.path().join("shallow-empty")).unwrap();
    let empty_app = app(state(dir.path()));
    let (_, _, deep) = get(empty_app.clone(), "/empty/deep/").await;
    assert!(
        deep.contains("data-empty-action=\"parent\" data-loading-scene=\"generic\""),
        "{deep}"
    );
    assert!(
        deep.contains("data-empty-action=\"home\" data-loading-scene=\"generic\""),
        "{deep}"
    );
    let (_, _, shallow) = get(empty_app, "/shallow-empty/").await;
    assert!(
        shallow.contains("data-empty-action=\"parent\" data-loading-scene=\"generic\""),
        "{shallow}"
    );
    assert!(!shallow.contains("data-empty-action=\"home\""), "{shallow}");
}
