//! BRW-03: empty directory states, filtered counts and read boundaries.

use crate::common::*;
use axum::http::StatusCode;

fn empty_fixture() -> Fixture {
    let fixture = Fixture::new("root");
    fixture.mkdir("empty");
    fixture.mkdir("parent/child-empty");
    fixture.write("parent/keep.md", "parent keep\n");
    fixture.mkdir("filtered/.hidden");
    fixture.write("filtered/.hidden/.keep", "hidden\n");
    fixture.mkdir("filtered/node_modules");
    fixture.write("filtered/node_modules/x.js", "module.exports = 1;\n");
    fixture.mkdir("hidden-dir-only/.hidden");
    fixture.write("hidden-dir-only/.hidden/.keep", "hidden\n");
    fixture.mkdir("skipped-only/node_modules");
    fixture.write("skipped-only/node_modules/x.js", "module.exports = 1;\n");
    fixture.mkdir("filled");
    fixture.write("filled/a.md", "# A\n");
    fixture.mkdir("中文 目录/空");
    fixture.write("中文 目录/说明.md", "# 说明\n");
    fixture.mkdir("ds-store-only");
    fixture.write("ds-store-only/.DS_Store", "junk");
    fixture.mkdir("ds-hidden/.hidden");
    fixture.write("ds-hidden/.DS_Store", "junk");
    fixture.write("ds-hidden/.hidden/.keep", "hidden\n");
    fixture.mkdir("only-hidden-file");
    fixture.write("only-hidden-file/.env", "SECRET=1\n");
    fixture.mkdir("index-only");
    fixture.write("index-only/index.html", "<!doctype html><h1>INDEX</h1>\n");
    fixture
}

fn empty_section(html: &str) -> String {
    empty_state_html(html)
        .unwrap_or_else(|| panic!("missing empty state in {html}"))
        .to_string()
}

#[tokio::test]
async fn true_empty_root_shallow_and_deep_states() {
    // Root empty: no entries at all, and a root that only contains .DS_Store.
    for root in [Fixture::new("root"), {
        let fixture = Fixture::new("root");
        fixture.write(".DS_Store", "junk");
        fixture
    }] {
        let app = router(app_state(root.root()));
        let reply = nav_page(&app, "/").await;
        assert_eq!(reply.status, StatusCode::OK);
        let html = reply.text();
        let section = empty_section(&html);
        assert!(section.contains("data-empty-kind=\"empty\""), "{section}");
        assert!(section.contains("data-empty-filtered=\"0\""), "{section}");
        assert!(section.contains("data-empty-state=\"root\""), "{section}");
        assert!(section.contains("data-empty-root=\"1\""), "{section}");
        assert!(
            section.contains("<h1 id=\"empty-title\">根目录为空</h1>"),
            "{section}"
        );
        assert!(
            section
                .contains("<p class=\"empty-desc\">暂无文件或子目录。添加后刷新页面即可查看。</p>"),
            "{section}"
        );
        assert!(section.contains("class=\"empty-icon\""), "{section}");
        assert!(section.contains("data-icon=\"folder\""), "{section}");
        assert!(!section.contains("data-empty-action"), "{section}");
        assert!(!section.contains("error-icon"), "{section}");
        assert!(!section.contains("data-error-page"), "{section}");
        assert!(!html.contains("class=\"dir-list\""), "{html}");
        assert!(!html.contains("class=\"dir-head\""), "{html}");
    }

    let fixture = empty_fixture();
    let app = router(app_state(fixture.root()));

    // Shallow: direct child of the root only gets the parent action.
    let shallow = empty_section(&nav_page(&app, "/empty/").await.text());
    assert!(shallow.contains("data-empty-kind=\"empty\""), "{shallow}");
    assert!(
        shallow.contains("data-empty-state=\"shallow\""),
        "{shallow}"
    );
    assert!(!shallow.contains("data-empty-root"), "{shallow}");
    assert!(
        shallow.contains("<h1 id=\"empty-title\">此目录为空</h1>"),
        "{shallow}"
    );
    assert!(
        shallow.contains("<p class=\"empty-desc\">暂无文件或子目录。</p>"),
        "{shallow}"
    );
    assert!(
        shallow.contains("href=\"/\" data-empty-action=\"parent\" data-loading-scene=\"generic\""),
        "{shallow}"
    );
    assert!(shallow.contains("class=\"action primary\""), "{shallow}");
    assert!(!shallow.contains("data-empty-action=\"home\""), "{shallow}");

    // Deep: nested empty directory gets parent + home, parent primary.
    let deep = empty_section(&nav_page(&app, "/parent/child-empty/").await.text());
    assert!(deep.contains("data-empty-state=\"deep\""), "{deep}");
    assert!(!deep.contains("data-empty-root"), "{deep}");
    assert!(
        deep.contains(
            "href=\"/parent/\" data-empty-action=\"parent\" data-loading-scene=\"generic\""
        ),
        "{deep}"
    );
    assert!(
        deep.contains("href=\"/\" data-empty-action=\"home\" data-loading-scene=\"generic\""),
        "{deep}"
    );
    let parent_at = deep.find("data-empty-action=\"parent\"").unwrap();
    let home_at = deep.find("data-empty-action=\"home\"").unwrap();
    assert!(parent_at < home_at, "{deep}");
    assert!(
        deep[..home_at].contains("class=\"action primary\""),
        "{deep}"
    );

    // The parent action returns to the real parent directory with its rows.
    let parent = nav_page(&app, "/parent/").await.text();
    assert!(parent.contains("data-name=\"child-empty\""), "{parent}");
    assert!(parent.contains("data-file=\"keep.md\""), "{parent}");
}

#[tokio::test]
async fn filtered_and_ds_store_boundaries_are_counted_in_the_chip() {
    let fixture = empty_fixture();
    let app = router(app_state(fixture.root()));

    // .hidden + node_modules = 2 filtered entries; parent-only at root depth.
    let filtered = empty_section(&nav_page(&app, "/filtered/").await.text());
    assert!(
        filtered.contains("data-empty-kind=\"filtered\""),
        "{filtered}"
    );
    assert!(filtered.contains("data-empty-filtered=\"2\""), "{filtered}");
    assert!(
        filtered.contains("data-empty-state=\"filtered\""),
        "{filtered}"
    );
    assert!(!filtered.contains("data-empty-root"), "{filtered}");
    assert!(
        filtered.contains("<h1 id=\"empty-title\">目录内容未显示</h1>"),
        "{filtered}"
    );
    assert!(
        filtered.contains("<p class=\"empty-desc\">暂无可显示的内容。</p>"),
        "{filtered}"
    );
    assert!(filtered.contains("class=\"empty-chip\""), "{filtered}");
    assert!(filtered.contains("data-icon=\"info\""), "{filtered}");
    assert!(filtered.contains("<span>2 项未显示</span>"), "{filtered}");
    assert!(!filtered.contains("node_modules"), "{filtered}");
    assert!(!filtered.contains("隐藏或跳过"), "{filtered}");
    assert!(!filtered.contains("被过滤"), "{filtered}");
    assert!(
        filtered.contains("href=\"/\" data-empty-action=\"parent\" data-loading-scene=\"generic\""),
        "{filtered}"
    );
    assert!(
        !filtered.contains("data-empty-action=\"home\""),
        "{filtered}"
    );

    // SKIP_DIRS-only directory is filtered, not truly empty.
    let skipped = empty_section(&nav_page(&app, "/skipped-only/").await.text());
    assert!(
        skipped.contains("data-empty-kind=\"filtered\""),
        "{skipped}"
    );
    assert!(skipped.contains("data-empty-filtered=\"1\""), "{skipped}");
    assert!(
        skipped.contains("data-empty-state=\"filtered\""),
        "{skipped}"
    );
    assert!(skipped.contains("<span>1 项未显示</span>"), "{skipped}");
    assert!(!skipped.contains("node_modules"), "{skipped}");

    // .DS_Store is invisible and does not count as filtered.
    let ds_only = empty_section(&nav_page(&app, "/ds-store-only/").await.text());
    assert!(ds_only.contains("data-empty-kind=\"empty\""), "{ds_only}");
    assert!(ds_only.contains("data-empty-filtered=\"0\""), "{ds_only}");
    assert!(
        ds_only.contains("data-empty-state=\"shallow\""),
        "{ds_only}"
    );
    assert!(!ds_only.contains("empty-chip"), "{ds_only}");

    let hidden_only = empty_section(&nav_page(&app, "/hidden-dir-only/").await.text());
    assert!(
        hidden_only.contains("data-empty-kind=\"filtered\""),
        "{hidden_only}"
    );
    assert!(
        hidden_only.contains("data-empty-filtered=\"1\""),
        "{hidden_only}"
    );
    assert!(
        hidden_only.contains("data-empty-state=\"filtered\""),
        "{hidden_only}"
    );
    assert!(
        hidden_only.contains("<span>1 项未显示</span>"),
        "{hidden_only}"
    );
    assert!(!hidden_only.contains(".hidden"), "{hidden_only}");

    let ds_hidden = empty_section(&nav_page(&app, "/ds-hidden/").await.text());
    assert!(
        ds_hidden.contains("data-empty-kind=\"filtered\""),
        "{ds_hidden}"
    );
    assert!(
        ds_hidden.contains("data-empty-filtered=\"1\""),
        "{ds_hidden}"
    );
    assert!(ds_hidden.contains("<span>1 项未显示</span>"), "{ds_hidden}");

    // A hidden file is visible content: the directory is not empty.
    let hidden_file = nav_page(&app, "/only-hidden-file/").await.text();
    assert!(hidden_file.contains("data-file=\".env\""), "{hidden_file}");
    assert!(
        !hidden_file.contains("class=\"empty-state\""),
        "{hidden_file}"
    );

    // Filled directories keep the header and rows, never the empty state.
    let filled = nav_page(&app, "/filled/").await.text();
    assert!(filled.contains("class=\"dir-head\""), "{filled}");
    assert!(filled.contains("data-file=\"a.md\""), "{filled}");
    assert!(!filled.contains("empty-state"), "{filled}");
}

#[tokio::test]
async fn encoded_empty_directory_links_to_encoded_parent_without_double_slashes() {
    let fixture = empty_fixture();
    let app = router(app_state(fixture.root()));
    let path = format!("/{}/{}", url_segment("中文 目录"), url_segment("空"));
    let reply = nav_page(&app, &format!("{path}/")).await;
    assert_eq!(reply.status, StatusCode::OK);
    let html = reply.text();
    let section = empty_section(&html);
    assert!(section.contains("data-empty-state=\"deep\""), "{section}");
    let expected_parent = format!("/{}/", url_segment("中文 目录"));
    assert!(
        section.contains(&format!(
            "href=\"{expected_parent}\" data-empty-action=\"parent\""
        )),
        "expected {expected_parent}: {section}"
    );
    assert!(
        section.contains("href=\"/\" data-empty-action=\"home\""),
        "{section}"
    );
    assert!(!section.contains("href=\"//"), "{section}");
    assert!(!html.contains("//%E7"), "{html}");
}

#[tokio::test]
async fn directory_with_index_html_lists_it_instead_of_serving_it() {
    let fixture = empty_fixture();
    let app = router(app_state(fixture.root()));
    let listing = nav_page(&app, "/index-only/").await;
    assert_eq!(listing.status, StatusCode::OK);
    let html = listing.text();
    assert!(html.contains("data-file=\"index.html\""), "{html}");
    assert!(!html.contains("<h1>INDEX</h1>"), "{html}");
    assert!(html.contains("class=\"dir-head\""), "{html}");
    // The file is only served when requested explicitly.
    let file = nav_page(&app, "/index-only/index.html").await;
    assert_eq!(file.status, StatusCode::OK);
    assert!(file.text().contains("<h1>INDEX</h1>"), "{}", file.text());
}

#[tokio::test]
async fn archive_virtual_empty_directories_reuse_empty_states_and_parent_chain() {
    let fixture = Fixture::new("root");
    write_zip_with_dirs(
        &fixture.path("arch.zip"),
        &["empty/", "nested/deep-empty/", "onlyempty/"],
        &[("docs/a.md", b"# A\n")],
    );
    write_zip(&fixture.path("void.zip"), &[]);
    let app = router(app_state(fixture.root()));

    // An archive subdirectory is deep: parent is the virtual parent (extract scene) + home.
    let reply = nav_page(&app, "/arch.zip/empty/").await;
    assert_eq!(reply.status, StatusCode::OK);
    let html = reply.text();
    let section = empty_section(&html);
    assert!(section.contains("data-empty-kind=\"empty\""), "{section}");
    assert!(section.contains("data-empty-state=\"deep\""), "{section}");
    assert!(
        section.contains(
            "href=\"/arch.zip/\" data-empty-action=\"parent\" data-loading-scene=\"extract\""
        ),
        "{section}"
    );
    assert!(
        section.contains("href=\"/\" data-empty-action=\"home\" data-loading-scene=\"generic\""),
        "{section}"
    );
    // The archive island head stays above the empty state; no directory table.
    assert!(html.contains("class=\"island-head\""), "{html}");
    assert!(!html.contains("class=\"dir-head\""), "{html}");
    assert!(!html.contains("class=\"dir-list\""), "{html}");

    let nested = empty_section(&nav_page(&app, "/arch.zip/nested/deep-empty/").await.text());
    assert!(nested.contains("data-empty-state=\"deep\""), "{nested}");
    assert!(
        nested.contains(
            "href=\"/arch.zip/nested/\" data-empty-action=\"parent\" data-loading-scene=\"extract\""
        ),
        "{nested}"
    );

    // The virtual root of an archive with no entries is shallow: parent is "/" only.
    let void = nav_page(&app, "/void.zip/").await;
    assert_eq!(void.status, StatusCode::OK);
    let html = void.text();
    let section = empty_section(&html);
    assert!(section.contains("data-empty-kind=\"empty\""), "{section}");
    assert!(
        section.contains("data-empty-state=\"shallow\""),
        "{section}"
    );
    assert!(section.contains("data-empty-filtered=\"0\""), "{section}");
    assert!(
        section.contains("href=\"/\" data-empty-action=\"parent\" data-loading-scene=\"generic\""),
        "{section}"
    );
    assert!(!section.contains("data-empty-action=\"home\""), "{section}");
    assert!(html.contains("class=\"island-head\""), "{html}");
}

#[cfg(unix)]
#[tokio::test]
async fn entry_metadata_failures_are_counted_and_read_dir_failure_is_403() {
    use std::os::unix::fs::PermissionsExt;
    let fixture = empty_fixture();
    fixture.mkdir("nostats");
    fixture.write("nostats/a.txt", "one\n");
    fixture.write("nostats/b.txt", "two\n");
    fixture.mkdir("locked");
    fixture.write("locked/secret.md", "# secret\n");
    std::fs::set_permissions(
        fixture.path("nostats"),
        std::fs::Permissions::from_mode(0o444),
    )
    .unwrap();
    std::fs::set_permissions(
        fixture.path("locked"),
        std::fs::Permissions::from_mode(0o000),
    )
    .unwrap();
    // Root users bypass these permission bits; skip the assertions when so.
    let metadata_restricted = std::fs::metadata(fixture.path("nostats/a.txt")).is_err();
    let read_restricted = std::fs::read_dir(fixture.path("locked")).is_err();

    let app = router(app_state(fixture.root()));

    if metadata_restricted {
        let reply = nav_page(&app, "/nostats/").await;
        assert_eq!(reply.status, StatusCode::OK);
        let section = empty_section(&reply.text());
        assert!(
            section.contains("data-empty-kind=\"filtered\""),
            "{section}"
        );
        assert!(section.contains("data-empty-filtered=\"2\""), "{section}");
        assert!(
            section.contains("data-empty-state=\"filtered\""),
            "{section}"
        );
        assert!(!reply.text().contains("dir-head"), "{}", reply.text());
    }

    if read_restricted {
        let reply = nav_page(&app, "/locked/").await;
        assert_eq!(reply.status, StatusCode::FORBIDDEN);
        let html = reply.text();
        assert!(reply.content_type().starts_with("text/html"));
        assert!(
            html.contains("class=\"empty-state\" data-error-page=\"1\""),
            "{html}"
        );
        assert!(html.contains("<h1>无法访问</h1>"), "{html}");
        assert!(html.contains("<p>目录加载失败，请稍后重试</p>"), "{html}");
        assert!(html.contains("data-icon=\"error\""), "{html}");
        assert!(html.contains("class=\"error-icon\""), "{html}");
        assert!(!html.contains("class=\"empty-icon\""), "{html}");
        assert!(!html.contains("data-empty-kind"), "{html}");
        assert!(!html.contains("class=\"dir-head\""), "{html}");
        assert!(!html.contains("class=\"dir-list\""), "{html}");
        assert!(!html.contains("class=\"gap-crumb\""), "{html}");
        let head = call(&app, axum::http::Method::HEAD, "/locked/").await;
        assert_eq!(head.status, StatusCode::FORBIDDEN);
        assert!(head.body.is_empty());

        // The root itself failing to read uses the same 403 error page.
        let root = Fixture::new("root");
        root.write("a.md", "# A\n");
        std::fs::set_permissions(root.root(), std::fs::Permissions::from_mode(0o000)).unwrap();
        let root_restricted = std::fs::read_dir(root.root()).is_err();
        if root_restricted {
            let root_app = router(app_state(root.root()));
            let reply = nav_page(&root_app, "/").await;
            assert_eq!(reply.status, StatusCode::FORBIDDEN);
            assert!(
                reply.text().contains("目录加载失败，请稍后重试"),
                "{}",
                reply.text()
            );
        }
        std::fs::set_permissions(root.root(), std::fs::Permissions::from_mode(0o755)).unwrap();
    }

    std::fs::set_permissions(
        fixture.path("nostats"),
        std::fs::Permissions::from_mode(0o755),
    )
    .unwrap();
    std::fs::set_permissions(
        fixture.path("locked"),
        std::fs::Permissions::from_mode(0o755),
    )
    .unwrap();
}
