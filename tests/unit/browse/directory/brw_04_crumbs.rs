//! BRW-04: breadcrumb markup across directory, file, search and archive pages.

use crate::common::*;
use axum::http::StatusCode;

fn crumb_nav(html: &str) -> String {
    let marker = "<nav class=\"crumbs\" aria-label=\"面包屑\">";
    let start = html
        .find(marker)
        .unwrap_or_else(|| panic!("missing breadcrumb nav in {html}"));
    let rest = &html[start..];
    let end = rest.find("</nav>").expect("crumb nav end") + "</nav>".len();
    rest[..end].to_string()
}

fn crumbs_fixture() -> Fixture {
    let fixture = Fixture::new("docs");
    fixture.mkdir("alpha/nested");
    fixture.write("alpha/child.md", "# child\n");
    fixture.write("alpha/nested/deep.md", "# deep\n");
    fixture.mkdir("中文 目录/子 目录");
    fixture.write("中文 目录/文件.md", "# 文件\n");
    fixture.mkdir("space dir");
    fixture.write("space dir/note.md", "# note\n");
    fixture.write("a#b.md", "# hash\n");
    fixture.write("a&b.txt", "amp\n");
    fixture.write("notes.txt", "hello\n");
    write_zip(
        &fixture.path("bundle.zip"),
        &[
            ("docs/a.md", b"# Archive A\n"),
            ("docs/sub/b.md", b"# Archive B\n"),
        ],
    );
    fixture
}

#[tokio::test]
async fn root_crumb_uses_the_root_directory_name_without_a_tail() {
    let fixture = crumbs_fixture();
    let app = router(app_state(fixture.root()));

    let html = nav_page(&app, "/").await.text();
    assert!(html.contains("<div class=\"gap-crumb\">"), "{html}");
    let nav = crumb_nav(&html);
    assert!(nav.contains("data-icon=\"folder\""), "{nav}");
    assert!(
        nav.contains("<a href=\"/\" data-loading-scene=\"generic\">docs</a>"),
        "{nav}"
    );
    assert!(!nav.contains("class=\"current\""), "{nav}");
    assert!(!nav.contains("chevron_right"), "{nav}");
    assert!(nav.ends_with("</a></nav>"), "{nav}");
}

#[tokio::test]
async fn directory_crumbs_link_encoded_ancestors_with_trailing_slashes_and_text_current() {
    let fixture = crumbs_fixture();
    let app = router(app_state(fixture.root()));

    let shallow = crumb_nav(&nav_page(&app, "/alpha/").await.text());
    assert!(
        shallow.contains("<a href=\"/\" data-loading-scene=\"generic\">docs</a>"),
        "{shallow}"
    );
    assert!(
        shallow.contains("<span class=\"current\">alpha</span>"),
        "{shallow}"
    );
    assert!(
        !shallow.contains("href=\"/alpha/\""),
        "current directory is not a link: {shallow}"
    );
    assert_eq!(shallow.matches(">alpha<").count(), 1, "{shallow}");

    let nested_dir = crumb_nav(&nav_page(&app, "/alpha/nested/").await.text());
    assert!(
        nested_dir.contains("<a href=\"/alpha/\" data-loading-scene=\"generic\">alpha</a>"),
        "{nested_dir}"
    );
    assert!(
        nested_dir.contains("<span class=\"current\">nested</span>"),
        "{nested_dir}"
    );

    let chinese = crumb_nav(
        &nav_page(&app, "/%E4%B8%AD%E6%96%87%20%E7%9B%AE%E5%BD%95/")
            .await
            .text(),
    );
    assert!(
        chinese.contains("<a href=\"/\" data-loading-scene=\"generic\">docs</a>"),
        "{chinese}"
    );
    assert!(
        chinese.contains("<span class=\"current\">中文 目录</span>"),
        "{chinese}"
    );
    assert!(
        !chinese.contains("href=\"/%E4%B8%AD%E6%96%87%20%E7%9B%AE%E5%BD%95/\""),
        "{chinese}"
    );

    let chinese_nested = crumb_nav(
        &nav_page(
            &app,
            &format!("/{}/{}/", url_segment("中文 目录"), url_segment("子 目录")),
        )
        .await
        .text(),
    );
    assert!(
        chinese_nested.contains(
            "<a href=\"/%E4%B8%AD%E6%96%87%20%E7%9B%AE%E5%BD%95/\" data-loading-scene=\"generic\">中文 目录</a>"
        ),
        "{chinese_nested}"
    );
    assert!(
        chinese_nested.contains("<span class=\"current\">子 目录</span>"),
        "{chinese_nested}"
    );
    assert!(!chinese_nested.contains("//%E4"), "{chinese_nested}");

    let spaced = crumb_nav(&nav_page(&app, "/space%20dir/").await.text());
    assert!(
        spaced.contains("<a href=\"/\" data-loading-scene=\"generic\">docs</a>"),
        "{spaced}"
    );
    assert!(
        spaced.contains("<span class=\"current\">space dir</span>"),
        "{spaced}"
    );
    assert!(!spaced.contains("href=\"/space%20dir/\""), "{spaced}");
}

#[tokio::test]
async fn file_crumbs_keep_the_file_as_non_link_current_segment() {
    let fixture = crumbs_fixture();
    let app = router(app_state(fixture.root()));

    let html = nav_page(&app, "/alpha/child.md").await.text();
    let nav = crumb_nav(&html);
    assert!(
        nav.contains("<a href=\"/\" data-loading-scene=\"generic\">docs</a>"),
        "{nav}"
    );
    assert!(
        nav.contains("<a href=\"/alpha/\" data-loading-scene=\"generic\">alpha</a>"),
        "{nav}"
    );
    assert!(
        nav.contains("<span class=\"current\">child.md</span>"),
        "{nav}"
    );
    assert!(
        !nav.contains("data-loading-scene=\"preview\">child.md"),
        "{nav}"
    );
    assert!(!nav.contains("href=\"/alpha/child.md\""), "{nav}");

    let deep = crumb_nav(&nav_page(&app, "/alpha/nested/deep.md").await.text());
    let root_at = deep.find(">docs</a>").unwrap();
    let alpha_at = deep.find(">alpha</a>").unwrap();
    let nested_at = deep.find(">nested</a>").unwrap();
    let current_at = deep.find("<span class=\"current\">deep.md</span>").unwrap();
    assert!(
        root_at < alpha_at && alpha_at < nested_at && nested_at < current_at,
        "{deep}"
    );
    assert!(
        deep.contains("<a href=\"/alpha/nested/\" data-loading-scene=\"generic\">nested</a>"),
        "{deep}"
    );

    let chinese = crumb_nav(
        &nav_page(
            &app,
            "/%E4%B8%AD%E6%96%87%20%E7%9B%AE%E5%BD%95/%E6%96%87%E4%BB%B6.md",
        )
        .await
        .text(),
    );
    assert!(
        chinese.contains(
            "<a href=\"/%E4%B8%AD%E6%96%87%20%E7%9B%AE%E5%BD%95/\" data-loading-scene=\"generic\">中文 目录</a>"
        ),
        "{chinese}"
    );
    assert!(
        chinese.contains("<span class=\"current\">文件.md</span>"),
        "{chinese}"
    );

    let spaced_file = crumb_nav(&nav_page(&app, "/space%20dir/note.md").await.text());
    assert!(
        spaced_file
            .contains("<a href=\"/space%20dir/\" data-loading-scene=\"generic\">space dir</a>"),
        "{spaced_file}"
    );
    assert!(
        spaced_file.contains("<span class=\"current\">note.md</span>"),
        "{spaced_file}"
    );

    // Current segment text is HTML escaped; URL uses the encoded path.
    let hash = crumb_nav(&nav_page(&app, "/a%23b.md").await.text());
    assert!(
        hash.contains("<span class=\"current\">a#b.md</span>"),
        "{hash}"
    );
    assert!(!hash.contains("href=\"/a#b.md\""), "{hash}");
    let amp = crumb_nav(&nav_page(&app, "/a&b.txt").await.text());
    assert!(
        amp.contains("<span class=\"current\">a&amp;b.txt</span>"),
        "{amp}"
    );

    // Source pages keep the same crumbs (root + current file, non-link).
    let source = crumb_nav(&nav_page(&app, "/a%23b.md?raw=1").await.text());
    assert!(
        source.contains("<span class=\"current\">a#b.md</span>"),
        "{source}"
    );
    assert!(!source.contains("href=\"/a%23b.md\""), "{source}");
    let text = crumb_nav(&nav_page(&app, "/notes.txt").await.text());
    assert!(
        text.contains("<span class=\"current\">notes.txt</span>"),
        "{text}"
    );
}

#[tokio::test]
async fn search_tail_is_the_search_label_and_other_pages_have_no_tail() {
    let fixture = crumbs_fixture();
    let app = router(app_state(fixture.root()));

    let search = nav_page(&app, "/search?__mirador=search&q=alpha").await;
    assert_eq!(search.status, StatusCode::OK);
    let html = search.text();
    let nav = crumb_nav(&html);
    assert!(
        nav.contains("<a href=\"/\" data-loading-scene=\"generic\">docs</a>"),
        "{nav}"
    );
    assert!(nav.contains("<span class=\"current\">搜索</span>"), "{nav}");
    assert!(!nav.contains(">搜索</a>"), "{nav}");
    assert!(!nav.contains(">alpha</a>"), "{nav}");

    // Error pages render no crumb tail at all.
    let missing = nav_page(&app, "/missing-page").await;
    assert_eq!(missing.status, StatusCode::NOT_FOUND);
    let missing_html = missing.text();
    assert!(
        missing_html.contains("data-error-page=\"1\""),
        "{missing_html}"
    );
    assert!(
        !missing_html.contains("class=\"gap-crumb\""),
        "{missing_html}"
    );
    assert!(!missing_html.contains("class=\"crumbs\""), "{missing_html}");

    // Wrong marker falls back to a real path: still no search tail.
    let wrong = nav_page(&app, "/search?__mirador=nav&q=alpha").await;
    assert_eq!(wrong.status, StatusCode::NOT_FOUND);
    assert!(
        !wrong.text().contains("class=\"crumbs\""),
        "{}",
        wrong.text()
    );
}

#[tokio::test]
async fn archive_virtual_paths_link_virtual_ancestors_and_escape_special_names() {
    let fixture = crumbs_fixture();
    let app = router(app_state(fixture.root()));

    let root = nav_page(&app, "/bundle.zip/").await;
    assert_eq!(root.status, StatusCode::OK);
    let nav = crumb_nav(&root.text());
    assert!(
        nav.contains("<a href=\"/\" data-loading-scene=\"generic\">docs</a>"),
        "{nav}"
    );
    assert!(
        nav.contains("<span class=\"current\">bundle.zip</span>"),
        "{nav}"
    );
    assert!(!nav.contains("href=\"/bundle.zip/\""), "{nav}");

    let docs = crumb_nav(&nav_page(&app, "/bundle.zip/docs/").await.text());
    assert!(
        docs.contains("<a href=\"/bundle.zip/\" data-loading-scene=\"generic\">bundle.zip</a>"),
        "{docs}"
    );
    assert!(
        docs.contains("<span class=\"current\">docs</span>"),
        "{docs}"
    );

    let file = crumb_nav(&nav_page(&app, "/bundle.zip/docs/a.md").await.text());
    assert!(
        file.contains("<a href=\"/bundle.zip/docs/\" data-loading-scene=\"generic\">docs</a>"),
        "{file}"
    );
    assert!(
        file.contains("<span class=\"current\">a.md</span>"),
        "{file}"
    );
    assert!(!file.contains("href=\"/bundle.zip/docs/a.md\""), "{file}");

    let nested = crumb_nav(&nav_page(&app, "/bundle.zip/docs/sub/b.md").await.text());
    assert!(
        nested.contains("<a href=\"/bundle.zip/docs/sub/\" data-loading-scene=\"generic\">sub</a>"),
        "{nested}"
    );
    assert!(
        nested.contains("<span class=\"current\">b.md</span>"),
        "{nested}"
    );

    // Encoded archive names keep the encoded ancestor spelling in links.
    write_zip(&fixture.path("中文 包.zip"), &[("docs/a.md", b"# A\n")]);
    let encoded = crumb_nav(
        &nav_page(&app, "/%E4%B8%AD%E6%96%87%20%E5%8C%85.zip/docs/")
            .await
            .text(),
    );
    assert!(
        encoded.contains(
            "<a href=\"/%E4%B8%AD%E6%96%87%20%E5%8C%85.zip/\" data-loading-scene=\"generic\">中文 包.zip</a>"
        ),
        "{encoded}"
    );
    assert!(
        encoded.contains("<span class=\"current\">docs</span>"),
        "{encoded}"
    );
}
