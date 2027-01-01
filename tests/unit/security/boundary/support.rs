//! Shared helpers for the security boundary unit modules.

use std::path::Path;

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::http::{HeaderMap, Method, Request, StatusCode};
use mirador::test_support::server::AppState;
use tower::ServiceExt;

pub(super) const SVG_SANDBOX_CSP: &str = "sandbox allow-top-navigation-by-user-activation";

pub(super) fn state(root: &Path) -> AppState {
    AppState::new(std::fs::canonicalize(root).unwrap(), 0).with_isolated_archive_temp()
}

pub(super) async fn send(app: Router, request: Request<Body>) -> (StatusCode, HeaderMap, Vec<u8>) {
    let response = app.oneshot(request).await.unwrap();
    let status = response.status();
    let headers = response.headers().clone();
    let body = to_bytes(response.into_body(), 20_000_000)
        .await
        .unwrap()
        .to_vec();
    (status, headers, body)
}

pub(super) async fn call(
    app: Router,
    method: Method,
    uri: &str,
) -> (StatusCode, HeaderMap, Vec<u8>) {
    let request = Request::builder()
        .method(method)
        .uri(uri)
        .body(Body::empty())
        .unwrap();
    send(app, request).await
}

pub(super) async fn get(app: &Router, uri: &str) -> (StatusCode, HeaderMap, Vec<u8>) {
    call(app.clone(), Method::GET, uri).await
}

pub(super) async fn get_text(app: &Router, uri: &str) -> (StatusCode, HeaderMap, String) {
    let (status, headers, body) = get(app, uri).await;
    (status, headers, String::from_utf8_lossy(&body).to_string())
}

pub(super) async fn post_body(
    app: Router,
    uri: &str,
    content_type: &str,
    body: &'static str,
) -> (StatusCode, HeaderMap, Vec<u8>) {
    let request = Request::builder()
        .method(Method::POST)
        .uri(uri)
        .header("content-type", content_type)
        .body(Body::from(body))
        .unwrap();
    send(app, request).await
}

pub(super) fn header<'a>(headers: &'a HeaderMap, name: &str) -> &'a str {
    headers
        .get(name)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("")
}

pub(super) fn nonce_of(csp: &str) -> &str {
    csp.split("script-src 'nonce-")
        .nth(1)
        .and_then(|rest| rest.split('\'').next())
        .expect("CSP has a nonce")
}

pub(super) fn attr<'a>(tag: &'a str, name: &str) -> Option<&'a str> {
    let needle = format!(" {name}=\"");
    let start = tag.find(&needle)? + needle.len();
    let end = tag[start..].find('"')? + start;
    Some(&tag[start..end])
}

#[cfg(unix)]
pub(super) fn collect_nav_names(value: &serde_json::Value, out: &mut Vec<String>) {
    for node in value.as_array().into_iter().flatten() {
        if let Some(name) = node.get("name").and_then(|value| value.as_str()) {
            out.push(name.to_string());
        }
        if let Some(children) = node.get("children") {
            collect_nav_names(children, out);
        }
    }
}

pub(super) fn basic_root() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    std::fs::create_dir_all(root.join("sub")).unwrap();
    std::fs::write(
        root.join("doc.md"),
        "# Doc\n\nunique_body\n\n<script>window.__injected=1</script>\n",
    )
    .unwrap();
    std::fs::write(root.join("other.md"), "# Other\n\nother_body\n").unwrap();
    std::fs::write(root.join("sub/child.md"), "# Child\n\nchild_body\n").unwrap();
    std::fs::write(
        root.join("page.html"),
        "<!doctype html><html><body><h1>Page</h1><p>html_body</p></body></html>\n",
    )
    .unwrap();
    std::fs::write(
        root.join("page.xhtml"),
        "<?xml version=\"1.0\"?><html xmlns=\"http://www.w3.org/1999/xhtml\"><body><p>xhtml_body</p></body></html>\n",
    )
    .unwrap();
    std::fs::write(root.join("secret.txt"), "secret_text_body\n").unwrap();
    std::fs::write(
        root.join("evil.svg"),
        "<svg xmlns=\"http://www.w3.org/2000/svg\"><script>document.documentElement.dataset.x=1</script></svg>\n",
    )
    .unwrap();
    std::fs::write(root.join("image.png"), b"\x89PNG\r\n\x1a\n").unwrap();
    dir
}

pub(super) fn build_path_tree(root: &Path) {
    std::fs::create_dir_all(root.join("sub")).unwrap();
    std::fs::create_dir_all(root.join("deep/one/two")).unwrap();
    std::fs::create_dir_all(root.join("dir with space")).unwrap();
    std::fs::write(root.join("doc.md"), "# Path\n\npath_doc_body\n").unwrap();
    std::fs::write(root.join("sub/child.md"), "# Child\n\npath_child_body\n").unwrap();
    std::fs::write(
        root.join("deep/one/two/leaf.md"),
        "# Leaf\n\ndeep_leaf_body\n",
    )
    .unwrap();
    std::fs::write(root.join("a b.md"), "# Space\n\nspace_file_body\n").unwrap();
    std::fs::write(root.join("中文.md"), "# Unicode\n\nunicode_file_body\n").unwrap();
    std::fs::write(
        root.join("dir with space/note.md"),
        "# Space Dir\n\nspace_dir_body\n",
    )
    .unwrap();
    std::fs::write(
        root.join("index.html"),
        "<!doctype html><html><body><h1>Index page</h1><p>index_html_marker</p></body></html>\n",
    )
    .unwrap();
    std::fs::write(root.join("data.bin"), b"binary").unwrap();
}

pub(super) fn path_root() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    build_path_tree(dir.path());
    dir
}
