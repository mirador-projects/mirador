//! UI-06: navigation overlay, more/info menus, layering and focus markup.

use axum::Router;
use axum::body::Body;
use axum::body::to_bytes;
use axum::http::{HeaderMap, Method, Request, StatusCode};
use mirador::test_support::assets::app_css;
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

fn assert_order(html: &str, needles: &[&str]) {
    let mut cursor = 0usize;
    for needle in needles {
        let found = html[cursor..]
            .find(needle)
            .unwrap_or_else(|| panic!("missing {needle:?} in order after {cursor}"));
        cursor += found + needle.len();
    }
}

#[tokio::test]
async fn document_markup_exposes_nav_and_more_info_controls() {
    let app = app(state(&fixture_root("UI-06")));
    let (status, _, html) = get(app, "/doc.md").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("<html lang=\"zh-CN\" class=\"js\""), "{html}");
    assert!(
        html.contains("id=\"nav-toggle\" type=\"button\" aria-label=\"打开全站导航\""),
        "{html}"
    );
    assert!(
        html.contains("data-tip=\"全站导航\" aria-expanded=\"false\""),
        "{html}"
    );
    assert!(
        html.contains(
            "<aside class=\"nav-panel\" id=\"nav-panel\" data-root=\"root\" aria-label=\"全站导航\" aria-hidden=\"true\"></aside>"
        ),
        "{html}"
    );
    assert!(
        html.contains("<div class=\"nav-scrim\" id=\"nav-scrim\"></div>"),
        "{html}"
    );
    assert!(
        html.contains("data-current-path=\"doc.md\" data-current-dir=\"0\""),
        "{html}"
    );

    // Island head: actions on the left, five meta chips and two labeled menus.
    assert!(
        html.contains("class=\"island-head\" data-has-meta=\"1\""),
        "{html}"
    );
    assert!(html.contains("class=\"more-menu island-more\""), "{html}");
    assert!(
        html.contains("aria-label=\"更多\" data-tip=\"更多\" aria-expanded=\"false\""),
        "{html}"
    );
    assert!(
        html.contains("<div class=\"more-panel\" hidden><div class=\"page-actions\"></div></div>"),
        "{html}"
    );
    assert!(
        html.contains("aria-label=\"文件信息\" data-tip=\"信息\" aria-expanded=\"false\""),
        "{html}"
    );
    assert!(html.contains("<div class=\"more-panel meta-panel\" hidden><div class=\"meta-panel-body\"></div></div>"), "{html}");
    assert_eq!(
        html.matches("class=\"island-meta-item").count(),
        5,
        "{html}"
    );
    for icon in [
        "description",
        "database",
        "translate",
        "format_list_numbered",
        "schedule",
    ] {
        assert!(
            html.contains(&format!("data-icon=\"{icon}\"")),
            "missing meta icon {icon}"
        );
    }
    assert_order(
        &html,
        &[
            "aria-label=\"在文件中搜索\"",
            "aria-label=\"复制全文\"",
            ">下载<",
            "data-loading-scene=\"preview\" data-tip=\"源码\" aria-label=\"源码\">",
            "aria-label=\"导出图片\"",
            "aria-label=\"导出 PDF\"",
            "aria-label=\"导出 HTML\"",
        ],
    );
    assert!(
        html.contains("data-tip=\"更多\" aria-expanded=\"false\""),
        "{html}"
    );
    // The in-file find panel stays on documents; topbar search is removed.
    assert!(html.contains("id=\"find-open\""), "{html}");
    assert!(
        html.contains(
            "class=\"find-panel\" id=\"find-panel\" role=\"search\" aria-label=\"在文件中查找\" hidden"
        ),
        "{html}"
    );
    for gone in ["search-open", "search-pop", "search-form"] {
        assert!(!html.contains(gone), "removed control {gone} still present");
    }
}

#[tokio::test]
async fn directory_markup_marks_current_dir_and_keeps_row_more_menus() {
    let app = app(state(&fixture_root("UI-06")));
    let (status, _, html) = get(app, "/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        html.contains("data-current-path=\"\" data-current-dir=\"1\""),
        "{html}"
    );
    assert!(
        !html.contains("class=\"island-head\""),
        "root directory has no island head actions"
    );
    assert!(html.contains("row-more more-menu"), "{html}");
    assert!(html.contains("aria-label=\"更多操作\""), "{html}");
    assert!(html.contains("aria-label=\"下载 doc.md\""), "{html}");
}

#[tokio::test]
async fn nav_payload_preloads_three_levels_and_the_active_spine() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    std::fs::create_dir_all(root.join("deep/a/b/c")).unwrap();
    std::fs::write(root.join("deep/a/b/c/target.md"), "# target\n").unwrap();
    std::fs::write(root.join("doc.md"), "# doc\n").unwrap();
    std::fs::write(root.join("plain.txt"), "plain\n").unwrap();
    std::fs::write(root.join("unknown.junk"), "junk\n").unwrap();
    let app = app(state(root));
    let (status, _, body) = get(
        app.clone(),
        "/_nav?__mirador=nav&active=deep/a/b/c/target.md",
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let payload: serde_json::Value = serde_json::from_str(&body).unwrap();
    let expected_root = root.file_name().unwrap().to_str().unwrap();
    assert_eq!(payload["root"], expected_root);
    assert_eq!(payload["partial"], false);
    let tree = payload["tree"].as_array().unwrap();
    let deep = tree.iter().find(|node| node["name"] == "deep").unwrap();
    assert_eq!(deep["type"], "dir");
    assert!(deep.get("href").is_none(), "directories are expand-only");
    assert!(
        deep["children"].is_array(),
        "spine forces deep children to load"
    );
    let chain = deep["children"].as_array().unwrap();
    let a = chain.iter().find(|node| node["name"] == "a").unwrap();
    let b = a["children"]
        .as_array()
        .unwrap()
        .iter()
        .find(|n| n["name"] == "b")
        .unwrap();
    let c = b["children"]
        .as_array()
        .unwrap()
        .iter()
        .find(|n| n["name"] == "c")
        .unwrap();
    let target = c["children"]
        .as_array()
        .unwrap()
        .iter()
        .find(|n| n["name"] == "target.md")
        .unwrap();
    assert_eq!(target["href"], "/deep/a/b/c/target.md");
    assert_eq!(target["type"], "file");
    assert_eq!(target["file_kind"], "doc");
    assert_eq!(target["loading_scene"], "preview");

    let doc = tree.iter().find(|node| node["name"] == "doc.md").unwrap();
    assert_eq!(doc["loading_scene"], "preview");
    let txt = tree
        .iter()
        .find(|node| node["name"] == "plain.txt")
        .unwrap();
    assert_eq!(txt["loading_scene"], "preview");
    let junk = tree
        .iter()
        .find(|node| node["name"] == "unknown.junk")
        .unwrap();
    assert!(
        junk.get("loading_scene").is_none(),
        "binary entries carry no preview scene"
    );

    // Invalid active paths are ignored instead of failing the payload.
    let invalid_app = app.clone();
    let (status, _, body) = get(invalid_app, "/_nav?__mirador=nav&active=../secret").await;
    assert_eq!(status, StatusCode::OK);
    let payload: serde_json::Value = serde_json::from_str(&body).unwrap();
    assert_eq!(payload["partial"], false);
}

#[tokio::test]
async fn nav_tree_lists_hidden_and_skipped_directories() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    std::fs::create_dir_all(root.join(".hidden")).unwrap();
    std::fs::write(root.join(".hidden/keep.md"), "# hidden\n").unwrap();
    std::fs::create_dir_all(root.join("node_modules")).unwrap();
    std::fs::write(root.join("node_modules/pkg.md"), "# pkg\n").unwrap();
    std::fs::create_dir_all(root.join("visible")).unwrap();
    std::fs::write(root.join("visible/note.md"), "# note\n").unwrap();
    std::fs::write(root.join(".env"), "KEY=1\n").unwrap();
    let app = app(state(root));
    let (status, _, body) = get(app, "/_nav?__mirador=nav").await;
    assert_eq!(status, StatusCode::OK);
    let payload: serde_json::Value = serde_json::from_str(&body).unwrap();
    let names: Vec<&str> = payload["tree"]
        .as_array()
        .unwrap()
        .iter()
        .map(|node| node["name"].as_str().unwrap())
        .collect();
    assert_eq!(
        names,
        [".hidden", "node_modules", "visible", ".env"],
        "{names:?}"
    );
    let tree = payload["tree"].as_array().unwrap();
    let hidden = tree.iter().find(|node| node["name"] == ".hidden").unwrap();
    assert_eq!(hidden["type"], "dir");
    let hidden_child = hidden["children"]
        .as_array()
        .unwrap()
        .iter()
        .find(|n| n["name"] == "keep.md")
        .unwrap();
    assert_eq!(hidden_child["href"], "/.hidden/keep.md");
    let modules = tree
        .iter()
        .find(|node| node["name"] == "node_modules")
        .unwrap();
    assert_eq!(modules["type"], "dir");
    let pkg = modules["children"]
        .as_array()
        .unwrap()
        .iter()
        .find(|n| n["name"] == "pkg.md")
        .unwrap();
    assert_eq!(pkg["href"], "/node_modules/pkg.md");
    let visible = tree.iter().find(|node| node["name"] == "visible").unwrap();
    let child = visible["children"]
        .as_array()
        .unwrap()
        .iter()
        .find(|n| n["name"] == "note.md")
        .unwrap();
    assert_eq!(child["href"], "/visible/note.md");
    let env = tree.iter().find(|node| node["name"] == ".env").unwrap();
    assert_eq!(env["href"], "/.env");
}

#[test]
fn css_contract_for_nav_drawer_menus_and_collapse() {
    let css = app_css();
    for needle in [
        "html[data-nav-open=\"1\"] .nav-panel{display:flex;flex-direction:column}",
        "html[data-nav-open=\"1\"] .nav-scrim{display:block}",
        "width:300px",
        "width:292px",
        ".island-head .island-more,.island-head.is-collapsed .island-actions{display:none}",
        ".island-head.is-collapsed .island-actions{display:none}",
        ".island-head.is-collapsed .island-more{display:flex}",
        ".island-head.is-meta-collapsed .island-meta-menu{display:flex}",
        ".more-panel[hidden]{display:none}",
        ".row-more .more-panel{left:auto;right:0}",
        ".row-more .more-panel{width:176px}",
    ] {
        assert!(css.contains(needle), "missing CSS contract: {needle}");
    }
}
