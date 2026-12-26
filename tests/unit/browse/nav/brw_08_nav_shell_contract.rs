//! BRW-08: server-rendered navigation shell and island manifest contract.

use crate::common::*;
use axum::http::StatusCode;

fn shell_fixture() -> Fixture {
    let fixture = Fixture::new("root");
    fixture.write("a.md", "# A\n");
    fixture.mkdir("alpha");
    fixture.write("alpha/child.md", "# child\n");
    write_zip(&fixture.path("bundle.zip"), &[("docs/a.md", b"# A\n")]);
    fixture
}

fn islands(html: &str) -> Vec<String> {
    let start = html.find("data-islands=\"").expect("data-islands") + "data-islands=\"".len();
    let end = html[start..].find('"').expect("islands end") + start;
    html[start..end]
        .split_whitespace()
        .map(str::to_string)
        .collect()
}

#[tokio::test]
async fn navigation_shell_markup_and_island_manifest_on_every_page_kind() {
    let fixture = shell_fixture();
    let app = router(app_state(fixture.root()));

    // Directory page: toggle + panel + scrim are server-rendered and closed.
    let dir = nav_page(&app, "/").await;
    assert_eq!(dir.status, StatusCode::OK);
    let html = dir.text();
    assert!(
        html.contains("class=\"no-js\""),
        "html should start as no-js: {html}"
    );
    assert!(
        !html.contains("data-nav-open="),
        "nav starts closed without a data attribute"
    );
    assert!(
        html.contains(
            "<button class=\"icon-btn nav-toggle\" id=\"nav-toggle\" type=\"button\" aria-label=\"打开全站导航\""
        ),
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
        html.contains("data-current-path=\"\" data-current-dir=\"1\""),
        "{html}"
    );
    assert_eq!(
        islands(&html),
        [
            "appearance",
            "nav",
            "search",
            "dirrows",
            "dirzip",
            "media",
            "more",
            "totop",
            "scrollbar",
        ]
    );

    // Markdown file page: current path is the file, dirrows is absent, filetools follows.
    let file = nav_page(&app, "/a.md").await;
    assert_eq!(file.status, StatusCode::OK);
    let html = file.text();
    assert!(
        html.contains("data-current-path=\"a.md\" data-current-dir=\"0\""),
        "{html}"
    );
    let list = islands(&html);
    assert_eq!(list[0], "appearance");
    assert_eq!(list[1], "nav");
    assert!(list.contains(&"search".to_string()));
    assert!(list.contains(&"islandhead".to_string()));
    assert!(list.contains(&"more".to_string()));
    assert!(list.contains(&"filetools".to_string()));
    assert!(!list.contains(&"dirrows".to_string()));
    assert!(html.contains("data-root=\"root\""), "{html}");

    // Source page keeps the same shell and marks the source current path.
    let source = nav_page(&app, "/a.md?raw=1").await;
    assert_eq!(source.status, StatusCode::OK);
    assert!(
        source
            .text()
            .contains("data-current-path=\"a.md\" data-current-dir=\"0\""),
        "{}",
        source.text()
    );
    assert!(islands(&source.text()).contains(&"nav".to_string()));

    // Search page has no current path but still carries the navigation shell.
    let search = nav_page(&app, "/search?__mirador=search&q=alpha").await;
    assert_eq!(search.status, StatusCode::OK);
    let html = search.text();
    assert!(
        html.contains("data-current-path=\"\" data-current-dir=\"0\""),
        "{html}"
    );
    assert!(islands(&html).contains(&"nav".to_string()));

    // Archive virtual directory adds the island head and keeps nav + dirrows.
    let archive = nav_page(&app, "/bundle.zip/").await;
    assert_eq!(archive.status, StatusCode::OK);
    let html = archive.text();
    let list = islands(&html);
    assert!(list.contains(&"islandhead".to_string()), "{list:?}");
    assert!(list.contains(&"more".to_string()), "{list:?}");
    assert!(list.contains(&"dirrows".to_string()), "{list:?}");
    assert!(list.contains(&"nav".to_string()), "{list:?}");
    assert!(
        html.contains("data-current-path=\"bundle.zip\" data-current-dir=\"1\""),
        "{html}"
    );
    assert!(html.contains("data-root=\"root\""), "{html}");

    // Error pages keep the shell but only mount the generic islands.
    let missing = nav_page(&app, "/missing").await;
    assert_eq!(missing.status, StatusCode::NOT_FOUND);
    let html = missing.text();
    assert!(html.contains("id=\"nav-toggle\""), "{html}");
    assert!(html.contains("id=\"nav-panel\""), "{html}");
    assert_eq!(
        islands(&html),
        ["appearance", "nav", "search", "totop", "scrollbar"]
    );
    assert!(
        html.contains("data-current-path=\"\" data-current-dir=\"0\""),
        "{html}"
    );
}

#[tokio::test]
async fn root_name_comes_from_the_served_directory_and_no_search_drops_the_search_island() {
    let fixture = Fixture::new("docs");
    fixture.write("a.md", "# A\n");
    let app = router(app_state(fixture.root()));
    let html = nav_page(&app, "/").await.text();
    assert!(html.contains("data-root=\"docs\""), "{html}");
    assert!(
        html.contains("<a href=\"/\" data-loading-scene=\"generic\">docs</a>"),
        "{html}"
    );

    let no_search_app = router(no_search(fixture.root()));
    let html = nav_page(&no_search_app, "/").await.text();
    let list = islands(&html);
    assert!(!list.contains(&"search".to_string()), "{list:?}");
    assert!(list.contains(&"nav".to_string()), "{list:?}");
    assert!(!html.contains("class=\"search-wrap\""), "{html}");
    assert!(html.contains("data-root=\"docs\""), "{html}");
}

#[tokio::test]
async fn embedded_stylesheet_carries_the_navigation_and_row_state_contracts() {
    let fixture = shell_fixture();
    let app = router(app_state(fixture.root()));
    let css = get(&app, "/_assets/app.css?__mirador=asset").await;
    assert_eq!(css.status, StatusCode::OK);
    assert!(css.content_type().starts_with("text/css"));
    let css = css.text();
    for rule in [
        "html[data-nav-open=\"1\"] .nav-panel{display:flex",
        "html[data-nav-open=\"1\"] .nav-scrim{display:block}",
        "html.no-js .nav-toggle,html.no-js .nav-panel,html.no-js .nav-scrim{display:none!important}",
        ".nav-file.is-active{",
        ".nav-status{",
        ".nav-close,.nav-retry{",
        ".dir-row.is-return{",
        ".dir-row.is-pressed{",
        ".empty-state.empty-a{",
        ".empty-state.empty-a .empty-icon{",
        ".nav-panel{display:none;position:fixed;",
    ] {
        assert!(css.contains(rule), "stylesheet missing contract {rule}");
    }
    // The navigation panel is an overlay, never a grid column that squeezes content.
    assert!(
        css.contains(".nav-panel{display:none;position:fixed;top:84px;"),
        "nav-panel must stay a fixed overlay"
    );
    // Touch-only hover suppression never leaves a sticky tooltip: tooltips are
    // revealed only under @media(hover:hover), and narrow actions stay visible.
    assert!(
        css.contains("@media(hover:hover){.island-actions .action:hover:after"),
        "tooltip hover media"
    );
    assert!(
        css.contains(".dir-row .dl[data-tip]:hover:after"),
        "row tooltip is hover-only"
    );
    assert!(
        css.contains(".dir-row .dl{opacity:1}"),
        "narrow actions stay visible"
    );
    assert!(
        css.contains(".dir-row:has(:focus-visible)"),
        "row focus ring"
    );
    assert!(css.contains(".empty-state.empty-a .empty-icon{display:grid;place-items:center;width:72px;height:72px;"), "empty icon geometry");
}
