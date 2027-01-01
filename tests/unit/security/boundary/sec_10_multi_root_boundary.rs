//! SEC-10: multi-root prefix routing, root-name parsing and cross-root isolation.
//!
//! Fixtures and in-process request helpers live in `_sec_10_support.rs` so this
//! feature module stays below the 1500-line test file limit.

use super::sec_10_support::*;
use super::support::*;

#[cfg(unix)]
use std::path::Path;

use axum::http::{Method, StatusCode};
use mirador::test_support::roots::{RootEntry, RootName, RootNameError, RootSet};

#[tokio::test]
async fn selection_page_root_routing_encoding_and_root_names() {
    let fixture = fixture();
    let app = multi_router(&[
        ("文档", &fixture.shared),
        ("space root", &fixture.space),
        ("v1.2-a_b", &fixture.dotted),
        ("Docs", &fixture.upper),
        ("docs", &fixture.lower),
        ("default", &fixture.empty),
    ]);
    let doc = prefix("文档");

    // Multi-root `/` is a standalone selection page, not the app shell.
    let (status, headers, home) = get_text(&app, "/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(header(&headers, "content-type").starts_with("text/html"));
    assert!(header(&headers, "content-security-policy").contains("script-src 'nonce-"));
    assert!(home.contains("<title>选择目录 · mirador</title>"));
    assert!(home.contains("data-page=\"roots\""));
    assert!(home.contains("data-islands=\"appearance roots\""));
    assert!(!home.contains("class=\"topbar\""));
    assert!(!home.contains("id=\"nav-panel\""));
    assert!(!home.contains("data-app-shell"));
    assert!(!home.contains("data-page=\"dir\""));
    assert!(home.contains("href=\"/_assets/app.css?__mirador=asset"));
    assert!(home.contains("src=\"/_assets/app.js?__mirador=asset"));
    assert!(!home.contains(&format!("{doc}_assets")));
    let mut positions = Vec::new();
    for name in ["文档", "space root", "v1.2-a_b", "Docs", "docs", "default"] {
        let href = format!("href=\"{}\"", prefix(name));
        let position = home
            .find(&href)
            .unwrap_or_else(|| panic!("selection page must link {href}: {home}"));
        positions.push(position);
    }
    assert!(
        positions.windows(2).all(|pair| pair[0] < pair[1]),
        "selection links must follow root declaration order: {positions:?}"
    );

    // `/<name>` redirects to `/<name>/` and keeps the query string.
    for (uri, location) in [
        (
            "/%E6%96%87%E6%A1%A3?x=1&y=2",
            "/%E6%96%87%E6%A1%A3/?x=1&y=2",
        ),
        ("/space%20root", "/space%20root/"),
        ("/v1.2-a_b", "/v1.2-a_b/"),
        ("/Docs", "/Docs/"),
    ] {
        let (status, headers, _) = get_text(&app, uri).await;
        assert_eq!(status, StatusCode::MOVED_PERMANENTLY, "{uri}");
        assert_eq!(header(&headers, "location"), location, "{uri}");
    }

    // Encoded, space, `-_.` and case-sensitive names resolve exactly.
    for (uri, name, marker) in [
        ("/%E6%96%87%E6%A1%A3/", "文档", "data-file=\"doc.md\""),
        ("/space%20root/", "space root", "data-file=\"readme.md\""),
        ("/v1.2-a_b/", "v1.2-a_b", "data-file=\"readme.md\""),
        ("/Docs/", "Docs", "data-file=\"which.txt\""),
        ("/docs/", "docs", "data-file=\"which.txt\""),
        ("/default/", "default", "data-empty-state=\"root\""),
    ] {
        let (status, _, body) = get_text(&app, uri).await;
        assert_eq!(status, StatusCode::OK, "{uri}");
        assert!(
            body.contains(&format!("data-root-name=\"{name}\"")),
            "{uri}: {body}"
        );
        assert!(
            body.contains(&format!("data-root-prefix=\"{}\"", prefix(name))),
            "{uri}: {body}"
        );
        assert!(body.contains(marker), "{uri}: {body}");
    }
    for uri in [
        "/DOCS/",
        "/space+root/",
        "/%E6%96%87%E6%A1%A3%20/",
        "/%20%E6%96%87%E6%A1%A3/",
    ] {
        let (status, _, _) = get_text(&app, uri).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{uri}");
    }
    let (_, _, upper_doc) = get_text(&app, "/Docs/which.txt").await;
    let (_, _, lower_doc) = get_text(&app, "/docs/which.txt").await;
    assert!(upper_doc.contains("upper_root_marker"), "{upper_doc}");
    assert!(!upper_doc.contains("lower_root_marker"), "{upper_doc}");
    assert!(lower_doc.contains("lower_root_marker"), "{lower_doc}");
    assert!(!lower_doc.contains("upper_root_marker"), "{lower_doc}");

    // Root page context: data attributes, nav chrome and root-relative paths.
    let (status, _, body) = get_text(&app, "/%E6%96%87%E6%A1%A3/").await;
    assert_eq!(status, StatusCode::OK);
    for needle in [
        "data-page=\"dir\"".to_string(),
        "data-current-path=\"\"".to_string(),
        "data-current-dir=\"1\"".to_string(),
        "data-root-name=\"文档\"".to_string(),
        format!("data-root-prefix=\"{doc}\""),
        format!("data-root-home=\"{doc}\""),
        "data-multi-root=\"1\"".to_string(),
        format!("data-nav-api=\"{doc}_nav\""),
        "id=\"nav-panel\" data-root=\"文档\"".to_string(),
        format!("<a href=\"{doc}\" data-loading-scene=\"generic\">文档</a>"),
        format!("<a class=\"icon-btn brand\" href=\"{doc}\" aria-label=\"返回首页\""),
        "<a class=\"icon-btn roots-back\" id=\"roots-back\" href=\"/\" aria-label=\"返回目录页\" data-tip=\"返回目录页\" data-loading-scene=\"generic\">".to_string(),
        "href=\"/%E6%96%87%E6%A1%A3/sub/\"".to_string(),
        "data-media-src=\"/%E6%96%87%E6%A1%A3/pic.png\"".to_string(),
    ] {
        assert!(body.contains(&needle), "missing {needle}: {body}");
    }
    assert!(!body.contains("href=\"/E6"), "{body}");
    assert!(!body.contains(&format!("\"{doc}{doc}")), "{body}");

    let (status, _, sub) = get_text(&app, "/%E6%96%87%E6%A1%A3/sub/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        sub.contains("data-current-path=\"sub\" data-current-dir=\"1\""),
        "{sub}"
    );
    assert!(
        sub.contains(&format!(
            "<a href=\"{doc}\" data-loading-scene=\"generic\">文档</a>"
        )),
        "{sub}"
    );
    assert!(sub.contains("<span class=\"current\">sub</span>"), "{sub}");
    assert!(
        sub.contains("href=\"/%E6%96%87%E6%A1%A3/sub/child.md\""),
        "{sub}"
    );

    let (status, _, doc_page) = get_text(&app, "/%E6%96%87%E6%A1%A3/doc.md").await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        doc_page.contains("data-current-path=\"doc.md\" data-current-dir=\"0\""),
        "{doc_page}"
    );

    // A percent-encoded slash is just a path separator after the single
    // decode; traversing out of the matched root is still forbidden.
    let (status, _, encoded) = get_text(&app, "/%E6%96%87%E6%A1%A3%2Fdoc.md").await;
    assert_eq!(status, StatusCode::OK);
    assert!(encoded.contains("shared_doc_marker"));
    let (status, _, escaped) = get_text(&app, "/%E6%96%87%E6%A1%A3%2F..%2Fdocs%2Fwhich.txt").await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert!(!escaped.contains("lower_root_marker"));

    // Unknown roots: rootless 404 error page, never a fallback to any root.
    for uri in ["/unknown/", "/unknown/doc.md", "/unknown", "/%E2%98%83/"] {
        let (status, _, body) = get_text(&app, uri).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{uri}");
        assert!(body.contains("data-error-page=\"1\""), "{uri}: {body}");
        assert!(
            body.contains("页面不存在") && body.contains("这个文件不存在，或已被移动"),
            "{uri}"
        );
        assert!(body.contains("data-root-name=\"\""), "{uri}");
        assert!(body.contains("data-root-prefix=\"/\""), "{uri}");
        assert!(body.contains("data-multi-root=\"0\""), "{uri}");
        assert!(!body.contains("id=\"nav-panel\""), "{uri}");
        assert!(!body.contains("id=\"nav-toggle\""), "{uri}");
        assert!(!body.contains("class=\"gap-crumb\""), "{uri}");
        assert!(!islands(&body).iter().any(|name| name == "nav"), "{uri}");
        assert!(body.contains("href=\"/\""), "{uri}");
        assert!(!body.contains("shared_secret_marker"), "{uri}");
    }

    // Root-name rules are shared with CLI/settings and reject reserved names.
    for reserved in ["_assets", "_format", "_nav", "_archive", "_search"] {
        assert_eq!(
            RootName::parse(reserved).unwrap_err(),
            RootNameError::Reserved,
            "{reserved}"
        );
    }
    assert_eq!(RootName::parse(".").unwrap_err(), RootNameError::DotSegment);
    assert_eq!(
        RootName::parse("..").unwrap_err(),
        RootNameError::DotSegment
    );
    assert_eq!(RootName::parse("   ").unwrap_err(), RootNameError::Empty);
    assert_eq!(
        RootName::parse(&"a".repeat(25)).unwrap_err(),
        RootNameError::TooLong
    );
    assert_eq!(
        RootName::parse("a/b").unwrap_err(),
        RootNameError::ForbiddenChar
    );
    assert_eq!(
        RootName::parse("a:b").unwrap_err(),
        RootNameError::ForbiddenChar
    );
    assert_eq!(
        RootName::parse("a\u{0007}b").unwrap_err(),
        RootNameError::ForbiddenChar
    );
    assert_eq!(
        RootName::parse("🦀").unwrap_err(),
        RootNameError::UnsupportedChar
    );
    assert_eq!(RootName::parse(" 文档 ").unwrap().as_str(), "文档");
    assert_ne!(
        RootName::parse("Docs").unwrap(),
        RootName::parse("docs").unwrap()
    );
    let duplicate = RootSet::from_entries(vec![
        RootEntry::new(RootName::parse("文档").unwrap(), fixture.shared.clone()),
        RootEntry::new(RootName::parse(" 文档 ").unwrap(), fixture.beta.clone()),
    ]);
    assert!(
        duplicate.is_err(),
        "trimmed duplicate root names are rejected"
    );
}

#[tokio::test]
async fn cross_root_traversal_and_symlink_boundaries() {
    let fixture = fixture();
    let app = multi_router(&[("alpha", &fixture.shared), ("beta", &fixture.beta)]);

    // Each root only lists and reads its own directory.
    let (status, _, alpha_home) = get_text(&app, "/alpha/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(alpha_home.contains("data-file=\"doc.md\""), "{alpha_home}");
    assert!(
        !alpha_home.contains("data-file=\"beta_only.txt\""),
        "{alpha_home}"
    );
    let (status, _, beta_home) = get_text(&app, "/beta/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        beta_home.contains("data-file=\"beta_only.txt\""),
        "{beta_home}"
    );
    assert!(
        !beta_home.contains("data-file=\"shared_doc_marker\""),
        "{beta_home}"
    );
    let (status, _, alpha_secret) = get_text(&app, "/alpha/secret.txt").await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        alpha_secret.contains("shared_secret_marker"),
        "{alpha_secret}"
    );
    assert!(!alpha_secret.contains("beta_secret_marker"));
    let (status, _, beta_secret) = get_text(&app, "/beta/secret.txt").await;
    assert_eq!(status, StatusCode::OK);
    assert!(beta_secret.contains("beta_secret_marker"), "{beta_secret}");
    assert!(!beta_secret.contains("shared_secret_marker"));

    // Traversal inside a root is 403 and never reaches another root or host files.
    for uri in [
        "/alpha/../beta/secret.txt",
        "/alpha/%2e%2e/beta/secret.txt",
        "/alpha/sub/..%2F..%2Fbeta%2Fsecret.txt",
        "/alpha/..%2F..%2Fetc%2Fpasswd",
        "/alpha/sub/../../etc/passwd",
    ] {
        let (status, _, body) = get_text(&app, uri).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{uri}: {body}");
        assert!(!body.contains("beta_secret_marker"), "{uri}");
        assert!(!body.contains("shared_secret_marker"), "{uri}");
        assert!(!body.contains("root:x:"), "{uri}");
    }
    // A multi-root `..` as the first segment is an unknown root (404), never a
    // silent fallback to any configured root.
    for uri in [
        "/../alpha/secret.txt",
        "/%2e%2e/alpha/secret.txt",
        "/%2e%2e/%2e%2e/etc/passwd",
        "/%2Fetc%2Fpasswd",
    ] {
        let (status, _, body) = get_text(&app, uri).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{uri}: {body}");
        assert!(!body.contains("shared_secret_marker"), "{uri}");
        assert!(!body.contains("root:x:"), "{uri}");
    }

    // Malformed paths, file trailing slashes and directory redirects.
    for uri in [
        "/alpha/sub%5Cchild.md",
        "/alpha/doc.md%00.png",
        "/alpha/%FF",
        "/%FF/",
    ] {
        let (status, _, body) = get_text(&app, uri).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{uri}: {body}");
        assert!(body.contains("地址格式不正确"), "{uri}: {body}");
    }
    let (status, _, _) = get_text(&app, "/alpha/doc.md/").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, headers, _) = get_text(&app, "/alpha/sub").await;
    assert_eq!(status, StatusCode::MOVED_PERMANENTLY);
    assert_eq!(header(&headers, "location"), "/alpha/sub/");
    let (status, headers, _) = get_text(&app, "/alpha/sub?x=1&y=2").await;
    assert_eq!(status, StatusCode::MOVED_PERMANENTLY);
    assert_eq!(header(&headers, "location"), "/alpha/sub/?x=1&y=2");
    let (status, _, listing) = get_text(&app, "/alpha/sub/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(listing.contains("data-file=\"child.md\""), "{listing}");
    assert!(
        listing.contains("href=\"/alpha/sub/child.md\""),
        "{listing}"
    );

    // Unix symlinks: inside-root links work; links into another root, outside,
    // the sibling prefix or a device stay forbidden without leaking bytes.
    #[cfg(unix)]
    {
        use std::os::unix::fs::symlink;
        let link = |target: &Path, path: &Path| symlink(target, path).unwrap();
        link(
            &fixture.shared.join("doc.md"),
            &fixture.shared.join("alias.md"),
        );
        link(
            &fixture.shared.join("sub"),
            &fixture.shared.join("aliasdir"),
        );
        link(
            &fixture.beta.join("secret.txt"),
            &fixture.shared.join("escape-beta"),
        );
        link(&fixture.beta, &fixture.shared.join("escape-beta-dir"));
        link(
            &fixture.outside.join("outside_secret.txt"),
            &fixture.shared.join("escape-outside"),
        );
        link(&fixture.outside, &fixture.shared.join("escape-outside-dir"));
        link(
            &fixture.sibling.join("secret.txt"),
            &fixture.shared.join("escape-sibling"),
        );

        for (uri, marker) in [
            ("/alpha/alias.md", "shared_doc_marker"),
            ("/alpha/aliasdir/child.md", "shared_child_marker"),
        ] {
            let (status, _, body) = get_text(&app, uri).await;
            assert_eq!(status, StatusCode::OK, "{uri}: {body}");
            assert!(body.contains(marker), "{uri}");
        }
        for (uri, leaked) in [
            ("/alpha/escape-beta", "beta_secret_marker"),
            ("/alpha/escape-beta-dir/secret.txt", "beta_secret_marker"),
            ("/alpha/escape-beta-dir", "beta_secret_marker"),
            ("/alpha/escape-outside", "outside_secret_marker"),
            (
                "/alpha/escape-outside-dir/outside_secret.txt",
                "outside_secret_marker",
            ),
            ("/alpha/escape-sibling", "sibling_secret_marker"),
        ] {
            let (status, _, body) = get_text(&app, uri).await;
            assert_eq!(status, StatusCode::FORBIDDEN, "{uri}: {body}");
            assert!(!body.contains(leaked), "{uri} leaked {leaked}: {body}");
        }
    }
}

#[tokio::test]
async fn root_scoped_endpoints_and_origin_level_services() {
    let fixture = fixture();
    let app = multi_router(&[
        ("alpha", &fixture.shared),
        ("beta", &fixture.beta),
        ("real", &fixture.real),
        ("navdir", &fixture.navdir),
    ]);

    // Root-scoped navigation: root display name, prefixed hrefs, relative paths.
    let (status, headers, body) = get_text(&app, "/alpha/_nav?__mirador=nav").await;
    assert_eq!(status, StatusCode::OK);
    assert!(header(&headers, "content-type").starts_with("application/json"));
    let nav = json_of(&body);
    assert_eq!(nav["root"], "alpha");
    assert_eq!(nav["partial"], false);
    let tree = &nav["tree"];
    let sub = find_nav(tree, "sub").expect("sub dir node");
    assert_eq!(sub["type"], "dir");
    assert_eq!(sub["path"], "sub");
    assert!(sub.get("href").is_none(), "dir nodes have no href: {sub}");
    let child = find_nav(tree, "child.md").expect("nested child node");
    assert_eq!(child["href"], "/alpha/sub/child.md");
    assert_eq!(child["path"], "sub/child.md");
    assert_eq!(child["type"], "file");
    assert_eq!(child["file_kind"], "doc");
    assert_eq!(child["loading_scene"], "preview");
    let doc = find_nav(tree, "doc.md").expect("doc node");
    assert_eq!(doc["href"], "/alpha/doc.md");
    assert_eq!(doc["path"], "doc.md");
    let pic = find_nav(tree, "pic.png").expect("media node");
    assert_eq!(pic["href"], "/alpha/pic.png");
    assert_eq!(pic["media"], "image");
    let archive = find_nav_path(tree, "encrypted.zip").expect("root archive node");
    assert_eq!(archive["href"], "/alpha/encrypted.zip");
    assert_eq!(archive["loading_scene"], "extract");
    let nested_archive = find_nav_path(tree, "sub/encrypted.zip").expect("nested archive node");
    assert_eq!(nested_archive["href"], "/alpha/sub/encrypted.zip");
    let mut hrefs = Vec::new();
    collect_nav_hrefs(tree, &mut hrefs);
    assert!(!hrefs.is_empty());
    assert!(
        hrefs.iter().all(|href| href.starts_with("/alpha/")),
        "all hrefs are root prefixed: {hrefs:?}"
    );
    assert!(
        !body.contains("\"path\":\"alpha/"),
        "paths stay root relative: {body}"
    );

    // Active spine and lazy dir load both stay root scoped.
    let (_, _, active) = get_text(&app, "/alpha/_nav?__mirador=nav&active=sub/child.md").await;
    let active_nav = json_of(&active);
    assert!(
        find_nav(&active_nav["tree"], "child.md").is_some(),
        "active spine expands the path: {active}"
    );
    let (status, _, lazy) = get_text(&app, "/alpha/_nav?__mirador=nav&dir=sub").await;
    assert_eq!(status, StatusCode::OK);
    let dir = json_of(&lazy);
    assert_eq!(dir["root"], "alpha");
    assert_eq!(dir["dir"], "sub");
    assert_eq!(dir["partial"], false);
    let lazy_child = find_nav(&dir["nodes"], "child.md").expect("lazy child node");
    assert_eq!(lazy_child["href"], "/alpha/sub/child.md");
    assert_eq!(lazy_child["path"], "sub/child.md");
    let lazy_zip = find_nav(&dir["nodes"], "encrypted.zip").expect("lazy archive node");
    assert_eq!(lazy_zip["href"], "/alpha/sub/encrypted.zip");
    let (_, _, beta_nav) = get_text(&app, "/beta/_nav?__mirador=nav").await;
    let beta_nav = json_of(&beta_nav);
    assert_eq!(beta_nav["root"], "beta");
    let mut beta_hrefs = Vec::new();
    collect_nav_hrefs(&beta_nav["tree"], &mut beta_hrefs);
    assert!(
        beta_hrefs.iter().all(|href| href.starts_with("/beta/")),
        "{beta_hrefs:?}"
    );
    assert!(
        !beta_hrefs.iter().any(|href| href.starts_with("/alpha/")),
        "{beta_hrefs:?}"
    );
    for dir in ["..", "../beta", "/etc", "sub/child.md"] {
        let uri = format!("/alpha/_nav?__mirador=nav&dir={}", esc(dir));
        let (status, _, body) = get_text(&app, &uri).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{uri}: {body}");
        assert!(!body.contains("shared_secret_marker"), "{uri}");
        assert!(!body.contains("beta_secret_marker"), "{uri}");
    }

    // Origin-level nav/archive endpoints are unknown roots in multi-root mode.
    for (method, uri, headers, body) in [
        (Method::GET, "/_nav?__mirador=nav", &[][..], None),
        (Method::GET, "/_nav", &[][..], None),
        (Method::GET, "/unknown/_nav?__mirador=nav", &[][..], None),
        (
            Method::GET,
            "/_search?__mirador=search&q=needle",
            &[][..],
            None,
        ),
        (
            Method::GET,
            "/unknown/_search?__mirador=search&q=needle",
            &[][..],
            None,
        ),
        (Method::GET, "/_archive?__mirador=archive", &[][..], None),
        (
            Method::POST,
            "/_archive?__mirador=archive",
            &[("content-type", "application/x-www-form-urlencoded")][..],
            Some("path=encrypted.zip%2F&query=&password=secret"),
        ),
        (
            Method::GET,
            "/unknown/_archive?__mirador=archive",
            &[][..],
            None,
        ),
        (
            Method::POST,
            "/unknown/_archive?__mirador=archive",
            &[("content-type", "application/x-www-form-urlencoded")][..],
            Some("path=encrypted.zip%2F&query=&password=secret"),
        ),
    ] {
        let (status, response_headers, text) =
            call_with(&app, method.clone(), uri, headers, body).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{method} {uri}: {text}");
        assert!(
            text.contains("data-error-page=\"1\""),
            "{method} {uri}: {text}"
        );
        assert!(!text.contains("\"tree\""), "{method} {uri}");
        assert!(!text.contains("data-root-name=\"a"), "{method} {uri}");
        assert_eq!(
            header(&response_headers, "set-cookie"),
            "",
            "{method} {uri}"
        );
    }

    // Missing root-internal endpoints fall back to ordinary file paths.
    for uri in [
        "/alpha/_nav",
        "/alpha/_nav?__mirador=wrong",
        "/alpha/_archive",
    ] {
        let (status, _, _) = get_text(&app, uri).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{uri}");
    }
    let (status, headers, text) = get_text(&app, "/alpha/_archive?__mirador=archive").await;
    assert_eq!(status, StatusCode::METHOD_NOT_ALLOWED);
    assert!(header(&headers, "content-type").starts_with("text/plain"));
    assert!(text.contains("这个操作暂时不支持"));
    let (status, headers, text) = post_with(
        &app,
        "/alpha/_archive?__mirador=archive",
        &[("content-type", "application/x-www-form-urlencoded")],
        "",
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert!(header(&headers, "content-type").starts_with("text/html"));
    assert!(text.contains("data-error-page=\"1\""), "{text}");

    // Real `_nav`/`_archive`/`_format` files win without the marker; the
    // matching marker still selects the root-scoped endpoint.
    for (uri, marker) in [
        ("/real/_nav", "real_nav_file_marker"),
        ("/real/_nav?__mirador=wrong", "real_nav_file_marker"),
        ("/real/_archive", "real_archive_file_marker"),
        ("/real/_archive?__mirador=wrong", "real_archive_file_marker"),
        ("/real/_format?__mirador=format", "real_format_file_marker"),
        ("/real/_format", "real_format_file_marker"),
    ] {
        let (status, _, body) = get_text(&app, uri).await;
        assert_eq!(status, StatusCode::OK, "{uri}: {body}");
        assert!(body.contains(marker), "{uri}: {body}");
        assert!(body.contains("data-page=\"source\""), "{uri}: {body}");
    }
    let (_, headers, marked_nav) = get_text(&app, "/real/_nav?__mirador=nav").await;
    assert!(header(&headers, "content-type").starts_with("application/json"));
    let real_nav = json_of(&marked_nav);
    assert_eq!(real_nav["root"], "real");
    assert!(find_nav(&real_nav["tree"], "_nav").is_some());
    assert!(!marked_nav.contains("real_nav_file_marker"));
    let (status, _, marked_archive) = get_text(&app, "/real/_archive?__mirador=archive").await;
    assert_eq!(status, StatusCode::METHOD_NOT_ALLOWED);
    assert!(marked_archive.contains("这个操作暂时不支持"));
    assert!(!marked_archive.contains("real_archive_file_marker"));
    let (status, _, empty_form) = post_with(
        &app,
        "/real/_archive?__mirador=archive",
        &[("content-type", "application/x-www-form-urlencoded")],
        "",
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert!(empty_form.contains("data-error-page=\"1\""), "{empty_form}");
    let (status, _, unmarked_post) = post_with(
        &app,
        "/real/_archive",
        &[("content-type", "application/x-www-form-urlencoded")],
        "",
    )
    .await;
    assert_eq!(status, StatusCode::METHOD_NOT_ALLOWED);
    assert!(unmarked_post.contains("data-error-page=\"1\""));
    assert!(!unmarked_post.contains("real_archive_file_marker"));

    // Origin-level `_format`; the same path inside a root is ordinary content.
    let (status, headers, format_get) = get_text(&app, "/_format?__mirador=format").await;
    assert_eq!(status, StatusCode::METHOD_NOT_ALLOWED);
    assert!(header(&headers, "content-type").starts_with("text/plain"));
    assert!(format_get.contains("这个操作暂时不支持"));
    let (status, headers, format_post) = post_with(
        &app,
        "/_format?__mirador=format",
        &[("content-type", "application/json")],
        "{bad",
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert!(header(&headers, "content-type").starts_with("text/plain"));
    assert!(format_post.contains("请求格式不正确"));
    let (status, _, root_format) = get_text(&app, "/alpha/_format?__mirador=format").await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{root_format}");

    // Origin-level assets: always `/_assets`, never root prefixed.
    let (status, headers, css) = get(&app, "/_assets/app.css?__mirador=asset").await;
    assert_eq!(status, StatusCode::OK);
    assert!(header(&headers, "content-type").starts_with("text/css"));
    assert_eq!(
        header(&headers, "cache-control"),
        "public, max-age=31536000, immutable"
    );
    assert!(!css.is_empty());
    let (status, headers, _) = get(&app, "/_assets/app.js?__mirador=asset").await;
    assert_eq!(status, StatusCode::OK);
    assert!(header(&headers, "content-type").starts_with("text/javascript"));
    for uri in [
        "/_assets/unknown.js?__mirador=asset",
        "/alpha/_assets/app.css?__mirador=asset",
    ] {
        let (status, _, _) = get_text(&app, uri).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{uri}");
    }
    let (_, _, alpha_page) = get_text(&app, "/alpha/").await;
    assert!(alpha_page.contains("href=\"/_assets/app.css?__mirador=asset"));
    assert!(alpha_page.contains("src=\"/_assets/app.js?__mirador=asset"));
    assert!(!alpha_page.contains("/alpha/_assets/"));

    // Real `_nav`/`_archive` directories: redirect/list without the marker,
    // trailing-slash paths ignore markers, and the nav endpoint still wins.
    let (status, headers, _) = get_text(&app, "/navdir/_nav").await;
    assert_eq!(status, StatusCode::MOVED_PERMANENTLY);
    assert_eq!(header(&headers, "location"), "/navdir/_nav/");
    let (status, _, listing) = get_text(&app, "/navdir/_nav/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(listing.contains("data-page=\"dir\"") && listing.contains("data-file=\"inside.md\""));
    let (status, _, with_marker) = get_text(&app, "/navdir/_nav/?__mirador=nav").await;
    assert_eq!(status, StatusCode::OK);
    assert!(with_marker.contains("data-page=\"dir\""), "{with_marker}");
    assert!(!with_marker.contains("\"tree\""));
    let (status, _, navdir_nav) = get_text(&app, "/navdir/_nav?__mirador=nav").await;
    assert_eq!(status, StatusCode::OK);
    let navdir_nav = json_of(&navdir_nav);
    assert_eq!(navdir_nav["root"], "navdir");
    let nav_dir_node = find_nav(&navdir_nav["tree"], "_nav").expect("_nav dir node");
    let nav_inside = find_nav(
        nav_dir_node.get("children").expect("_nav children"),
        "inside.md",
    )
    .expect("inside.md under _nav");
    assert_eq!(nav_inside["path"], "_nav/inside.md");
    assert_eq!(nav_inside["href"], "/navdir/_nav/inside.md");

    let (status, headers, _) = get_text(&app, "/navdir/_archive").await;
    assert_eq!(status, StatusCode::MOVED_PERMANENTLY);
    assert_eq!(header(&headers, "location"), "/navdir/_archive/");
    let (status, _, listing) = get_text(&app, "/navdir/_archive/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(listing.contains("data-file=\"note.md\""), "{listing}");
    let (status, _, listing) = get_text(&app, "/navdir/_archive/?__mirador=archive").await;
    assert_eq!(status, StatusCode::OK);
    assert!(listing.contains("data-page=\"dir\"") && listing.contains("data-file=\"note.md\""));
    let (status, _, text) = get_text(&app, "/navdir/_archive?__mirador=archive").await;
    assert_eq!(status, StatusCode::METHOD_NOT_ALLOWED);
    assert!(text.contains("这个操作暂时不支持"));
    let (status, _, _) = post_with(
        &app,
        "/navdir/_archive?__mirador=archive",
        &[("content-type", "application/x-www-form-urlencoded")],
        "",
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn page_api_payloads_redirects_and_bypass_cookie() {
    let fixture = fixture();
    let app = multi_router(&[("文档", &fixture.shared), ("空间 根", &fixture.space)]);
    let doc = prefix("文档");
    let spaced = prefix("空间 根");

    // `/` over the page API is a native document instruction plus bypass cookie.
    let (status, headers, body) = get_with(&app, "/", &[PAGE_API]).await;
    assert_eq!(status, StatusCode::OK);
    assert!(header(&headers, "content-type").starts_with("application/json"));
    let value = json_of(&body);
    assert_eq!(value["kind"], "document");
    assert_eq!(value["status"], 200);
    let set_cookie = header(&headers, "set-cookie");
    for needle in [
        "mirador_shell_bypass=",
        "Path=/",
        "HttpOnly",
        "SameSite=Lax",
        "Max-Age=30",
    ] {
        assert!(
            set_cookie.contains(needle),
            "missing {needle}: {set_cookie}"
        );
    }
    assert!(!set_cookie.contains("Secure"), "{set_cookie}");
    let token = cookie_pair(&headers)
        .split_once('=')
        .map(|(_, value)| value.to_string())
        .unwrap_or_default();
    assert_eq!(token.len(), 16, "bypass token is 16 hex chars: {token}");
    assert!(
        token.bytes().all(|byte| byte.is_ascii_hexdigit()),
        "{token}"
    );
    let bypass = cookie_pair(&headers);
    let (status, headers, selection) = get_with(
        &app,
        "/",
        &[
            ("cookie", &bypass),
            ("sec-fetch-site", "same-origin"),
            ("sec-fetch-mode", "navigate"),
            ("sec-fetch-dest", "document"),
        ],
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(selection.contains("data-page=\"roots\""), "{selection}");
    assert!(
        header(&headers, "set-cookie").contains("Max-Age=0"),
        "bypass cookie is cleared: {}",
        header(&headers, "set-cookie")
    );

    // Root page payload carries the root context and prefixed body links.
    let (status, _, body) = get_with(&app, "/%E6%96%87%E6%A1%A3/", &[PAGE_API]).await;
    assert_eq!(status, StatusCode::OK);
    let root = json_of(&body);
    assert_eq!(root["kind"], "page");
    assert_eq!(root["status"], 200);
    assert_eq!(root["rootName"], "文档");
    assert_eq!(root["rootPrefix"], doc.as_str());
    assert_eq!(root["rootHome"], doc.as_str());
    assert!(root.get("homeHref").is_none(), "{root}");
    assert_eq!(root["multiRoot"], true);
    assert_eq!(root["navApi"], format!("{doc}_nav").as_str());
    assert_eq!(root["rel"], "");
    assert_eq!(root["currentPath"], "");
    assert_eq!(root["currentIsDir"], true);
    assert_eq!(root["pageKind"], "dir");
    let root_islands: Vec<&str> = root["islands"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|value| value.as_str())
        .collect();
    assert!(root_islands.contains(&"nav") && root_islands.contains(&"dirrows"));
    let root_body = root["body"].as_str().unwrap();
    assert!(
        root_body.contains(&format!("href=\"{doc}sub/\"")),
        "{root_body}"
    );
    assert!(
        root_body.contains(&format!("href=\"{doc}doc.md\"")),
        "{root_body}"
    );
    let crumb = root["gapCrumb"].as_str().expect("root crumbs");
    assert!(
        crumb.contains(&format!(
            "<a href=\"{doc}\" data-loading-scene=\"generic\">文档</a>"
        )),
        "{crumb}"
    );
    let _ = spaced;

    // Subdirectory and file payloads keep rel/currentPath root relative.
    let (_, _, body) = get_with(&app, "/%E6%96%87%E6%A1%A3/sub/", &[PAGE_API]).await;
    let sub = json_of(&body);
    assert_eq!(sub["rel"], "sub");
    assert_eq!(sub["currentPath"], "sub");
    assert_eq!(sub["currentIsDir"], true);
    assert_eq!(sub["rootName"], "文档");
    let sub_body = sub["body"].as_str().unwrap();
    assert!(
        sub_body.contains(&format!("href=\"{doc}sub/child.md\"")),
        "{sub_body}"
    );
    assert!(
        sub_body.contains(&format!("href=\"{doc}sub/encrypted.zip\"")),
        "{sub_body}"
    );
    let sub_crumb = sub["gapCrumb"].as_str().expect("sub crumbs");
    assert!(
        sub_crumb.contains(&format!(
            "<a href=\"{doc}\" data-loading-scene=\"generic\">文档</a>"
        )),
        "{sub_crumb}"
    );
    assert!(
        sub_crumb.contains("<span class=\"current\">sub</span>"),
        "{sub_crumb}"
    );

    let (_, _, body) = get_with(&app, "/%E6%96%87%E6%A1%A3/doc.md", &[PAGE_API]).await;
    let doc_payload = json_of(&body);
    assert_eq!(doc_payload["rel"], "doc.md");
    assert_eq!(doc_payload["currentPath"], "doc.md");
    assert_eq!(doc_payload["currentIsDir"], false);
    assert_eq!(doc_payload["pageKind"], "doc");
    assert_eq!(doc_payload["rootPrefix"], doc.as_str());
    let doc_body = doc_payload["body"].as_str().unwrap();
    assert!(
        doc_body.contains(&format!("href=\"{doc}doc.md\"")),
        "{doc_body}"
    );
    assert!(
        doc_body.contains(&format!("href=\"{doc}sub/child.md\"")),
        "{doc_body}"
    );
    assert!(doc_body.contains(&format!("href=\"{doc}\"")), "{doc_body}");
    assert!(
        doc_body.contains(&format!("src=\"{doc}pic.png\"")),
        "{doc_body}"
    );
    assert!(
        doc_body.contains("<img src=\"pic.png\" alt=\"raw_html_image\">"),
        "{doc_body}"
    );

    // Space-containing root name: payload prefix is encoded.
    let (_, _, body) = get_with(&app, &format!("/{}/", esc("空间 根")), &[PAGE_API]).await;
    let spaced_payload = json_of(&body);
    assert_eq!(spaced_payload["rootName"], "空间 根");
    assert_eq!(spaced_payload["rootPrefix"], spaced.as_str());
    assert_eq!(spaced_payload["rootHome"], spaced.as_str());
    assert_eq!(spaced_payload["navApi"], format!("{spaced}_nav").as_str());

    // Redirect directives use 200 JSON envelopes with a 301 payload status.
    let (status, _, body) = get_with(&app, "/%E6%96%87%E6%A1%A3?x=1", &[PAGE_API]).await;
    assert_eq!(status, StatusCode::OK);
    let redirect = json_of(&body);
    assert_eq!(redirect["kind"], "redirect");
    assert_eq!(redirect["status"], 301);
    assert_eq!(redirect["location"], format!("{doc}?x=1").as_str());
    let (_, _, body) = get_with(&app, "/%E6%96%87%E6%A1%A3/sub", &[PAGE_API]).await;
    let redirect = json_of(&body);
    assert_eq!(redirect["kind"], "redirect");
    assert_eq!(redirect["location"], format!("{doc}sub/").as_str());

    // Missing file inside a root: 404 with root navigation context.
    let (status, _, body) = get_text(&app, "/%E6%96%87%E6%A1%A3/missing.md").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert!(body.contains("data-error-page=\"1\""), "{body}");
    assert!(body.contains("data-root-name=\"文档\""), "{body}");
    assert!(
        body.contains(&format!("data-root-prefix=\"{doc}\"")),
        "{body}"
    );
    assert!(body.contains("data-multi-root=\"1\""), "{body}");
    assert!(
        body.contains("id=\"nav-panel\" data-root=\"文档\""),
        "{body}"
    );
    assert!(islands(&body).iter().any(|name| name == "nav"), "{body}");
    assert!(!body.contains("class=\"gap-crumb\""), "{body}");
    assert!(
        body.contains(&format!(
            "<a class=\"action primary\" href=\"{doc}\" data-history-back data-history-fallback=\"{doc}\""
        )),
        "{body}"
    );
    assert!(
        body.contains(&format!(
            "<a class=\"action\" href=\"{doc}\" data-loading-scene=\"generic\">"
        )),
        "{body}"
    );
    assert!(
        body.contains(&format!(
            "<a class=\"icon-btn brand\" href=\"{doc}\" aria-label=\"返回首页\""
        )),
        "{body}"
    );
    assert!(
        body.contains("<a class=\"icon-btn roots-back\" id=\"roots-back\" href=\"/\" aria-label=\"返回目录页\""),
        "{body}"
    );
    let (status, _, body) = get_with(&app, "/%E6%96%87%E6%A1%A3/missing.md", &[PAGE_API]).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let missing = json_of(&body);
    assert_eq!(missing["kind"], "page");
    assert_eq!(missing["status"], 404);
    assert_eq!(missing["rootName"], "文档");
    assert_eq!(missing["rootPrefix"], doc.as_str());
    assert_eq!(missing["multiRoot"], true);
    assert_eq!(missing["navApi"], format!("{doc}_nav").as_str());
    assert!(
        missing["islands"]
            .as_array()
            .unwrap()
            .iter()
            .any(|value| value == "nav")
    );

    // Unknown root over the page API: rootless 404 payload without nav.
    let (status, _, body) = get_with(&app, "/unknown/", &[PAGE_API]).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let unknown = json_of(&body);
    assert_eq!(unknown["kind"], "page");
    assert_eq!(unknown["status"], 404);
    assert_eq!(unknown["rootName"], "");
    assert_eq!(unknown["rootPrefix"], "/");
    assert_eq!(unknown["rootHome"], "/");
    assert!(unknown.get("homeHref").is_none(), "{unknown}");
    assert_eq!(unknown["multiRoot"], false);
    assert_eq!(unknown["navApi"], "");
    assert!(
        !unknown["islands"]
            .as_array()
            .unwrap()
            .iter()
            .any(|value| value == "nav")
    );
    let unknown_body = unknown["body"].as_str().unwrap();
    assert!(
        unknown_body.contains("data-error-page=\"1\""),
        "{unknown_body}"
    );
    assert!(!unknown_body.contains("nav-panel"), "{unknown_body}");
    assert!(unknown_body.contains("href=\"/\""), "{unknown_body}");
    assert!(
        !unknown_body.contains("roots-back"),
        "rootless pages must not expose 返回目录页: {unknown_body}"
    );
}

#[tokio::test]
async fn zip_tokens_cache_and_archive_grants_are_root_scoped() {
    let fixture = fixture();
    let app = multi_router(&[("文档", &fixture.shared), ("副本", &fixture.shared)]);
    let doc = prefix("文档");
    let copy = prefix("副本");

    // Markdown cache isolation: the same physical document mounted twice keeps
    // each root's prefix, including when requests alternate.
    for (name, prefix) in [("文档", &doc), ("副本", &copy)] {
        let uri = format!("/{}/doc.md", esc(name));
        let (status, _, body) = get_text(&app, &uri).await;
        assert_eq!(status, StatusCode::OK, "{uri}");
        assert!(
            body.contains(&format!("data-root-name=\"{name}\"")),
            "{body}"
        );
        assert!(
            body.contains(&format!("data-root-prefix=\"{prefix}\"")),
            "{body}"
        );
        assert!(body.contains("data-current-path=\"doc.md\""), "{body}");
        for needle in [
            format!("href=\"{prefix}doc.md\""),
            format!("href=\"{prefix}sub/child.md\""),
            format!("href=\"{prefix}\""),
            format!("src=\"{prefix}pic.png\""),
        ] {
            assert!(body.contains(&needle), "{uri} missing {needle}: {body}");
        }
        assert!(
            body.contains("<img src=\"pic.png\" alt=\"raw_html_image\">"),
            "{uri} must not rewrite raw HTML: {body}"
        );
        assert!(
            body.contains("<script>window.__sharedRaw = 1</script>"),
            "{uri}"
        );
        let other = if name == "文档" { &copy } else { &doc };
        assert!(
            !body.contains(&format!("href=\"{other}")),
            "{uri} leaked the other root prefix: {body}"
        );
        let (_, _, again) = get_text(&app, &uri).await;
        assert!(
            again.contains(&format!("href=\"{prefix}doc.md\""))
                && again.contains(&format!("href=\"{prefix}sub/child.md\""))
                && !again.contains(&format!("href=\"{other}")),
            "{uri} cache must stay root scoped: {again}"
        );
    }

    // Folder zips: a token is bound to its root + rel and is not burned by a
    // mismatched cross-root request.
    let (status, _, body) = get_text(&app, &format!("{doc}sub/?download=zip&prepare=1")).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let prepared = json_of(&body);
    let token = prepared["token"]
        .as_str()
        .expect("folder zip token")
        .to_string();
    assert_eq!(token.len(), 32, "{token}");
    assert!(
        token.bytes().all(|byte| byte.is_ascii_hexdigit()),
        "{token}"
    );
    let (status, _, cross) =
        get_text(&app, &format!("{copy}sub/?download=zip&token={token}")).await;
    assert_eq!(status, StatusCode::GONE, "{cross}");
    assert!(cross.contains("下载链接已失效，请重新点击下载"), "{cross}");
    let (status, headers, zip) = get(&app, &format!("{doc}sub/?download=zip&token={token}")).await;
    assert_eq!(status, StatusCode::OK);
    assert!(header(&headers, "content-type").starts_with("application/zip"));
    assert!(zip.starts_with(b"PK"), "folder zip payload");
    let (status, _, _) = get_text(&app, &format!("{doc}sub/?download=zip&token={token}")).await;
    assert_eq!(status, StatusCode::GONE, "tokens are one-time");

    // Offline packages are bound the same way.
    let (status, _, body) =
        get_text(&app, &format!("{doc}doc.md?__mirador=offline&prepare=1")).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let prepared = json_of(&body);
    let token = prepared["token"]
        .as_str()
        .expect("offline token")
        .to_string();
    assert_eq!(token.len(), 32, "{token}");
    assert!(
        prepared["files"].as_u64().is_some_and(|count| count > 0),
        "offline package reports files: {prepared}"
    );
    let (status, _, cross) = get_text(
        &app,
        &format!("{copy}doc.md?__mirador=offline&token={token}"),
    )
    .await;
    assert_eq!(status, StatusCode::GONE, "{cross}");
    assert!(cross.contains("下载链接已失效，请重新点击下载"), "{cross}");
    let (status, headers, zip) = get(
        &app,
        &format!("{doc}doc.md?__mirador=offline&token={token}"),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(header(&headers, "content-type").starts_with("application/zip"));
    assert!(zip.starts_with(b"PK"));
    let (status, _, _) = get_text(
        &app,
        &format!("{doc}doc.md?__mirador=offline&token={token}"),
    )
    .await;
    assert_eq!(status, StatusCode::GONE);

    // Archive prompt URLs are root scoped while `data-archive-path` stays
    // root relative, for root-level and nested encrypted archives.
    for (uri, expected_endpoint, expected_path, expected_cancel) in [
        (
            format!("/{}/encrypted.zip/", esc("文档")),
            format!("{doc}_archive?__mirador=archive"),
            "encrypted.zip/".to_string(),
            doc.clone(),
        ),
        (
            format!("/{}/encrypted.zip/", esc("副本")),
            format!("{copy}_archive?__mirador=archive"),
            "encrypted.zip/".to_string(),
            copy.clone(),
        ),
        (
            format!("/{}/sub/encrypted.zip/", esc("文档")),
            format!("{doc}_archive?__mirador=archive"),
            "sub/encrypted.zip/".to_string(),
            format!("{doc}sub/"),
        ),
    ] {
        let (status, _, body) = get_text(&app, &uri).await;
        assert_eq!(status, StatusCode::OK, "{uri}");
        for needle in [
            format!("data-archive-endpoint=\"{expected_endpoint}\""),
            format!("data-archive-path=\"{expected_path}\""),
            format!("data-archive-cancel=\"{expected_cancel}\""),
            format!("action=\"{expected_endpoint}\""),
        ] {
            assert!(body.contains(&needle), "{uri} missing {needle}: {body}");
        }
        assert!(body.contains("id=\"archive-unlock-dialog\""), "{uri}");
        assert!(!body.contains("secret.txt"), "{uri} leaked entry names");
        assert!(!body.contains("secret payload"), "{uri} leaked entry bytes");
    }

    // JSON unlock in 文档 sets an opaque cookie and redirects under its prefix.
    let unlock_uri = format!("{doc}_archive?__mirador=archive");
    let (status, headers, body) = post_with(
        &app,
        &unlock_uri,
        &[
            ("content-type", "application/x-www-form-urlencoded"),
            ("accept", "application/json"),
        ],
        "path=encrypted.zip%2F&query=&password=secret",
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let unlocked = json_of(&body);
    assert_eq!(unlocked["status"], "ready");
    assert_eq!(
        unlocked["redirect"],
        format!("{doc}encrypted.zip/").as_str()
    );
    let set_cookie = header(&headers, "set-cookie");
    for needle in [
        "mirador_archive_unlock=",
        "Path=/",
        "HttpOnly",
        "SameSite=Lax",
    ] {
        assert!(
            set_cookie.contains(needle),
            "missing {needle}: {set_cookie}"
        );
    }
    assert!(!set_cookie.contains("Secure"), "{set_cookie}");
    assert!(!set_cookie.contains("secret"), "{set_cookie}");
    let cookie = cookie_pair(&headers);

    // The post-unlock landing lists entries; an in-archive link click with
    // the root-prefixed Referer reuses the grant.
    let landing_uri = format!("{doc}encrypted.zip/");
    let (status, _, landing) = get_with(&app, &landing_uri, &[("cookie", &cookie)]).await;
    assert_eq!(status, StatusCode::OK, "{landing}");
    assert!(
        landing.contains("secret.txt"),
        "unlocked archive lists entries: {landing}"
    );
    assert!(!landing.contains("archive-unlock-dialog"), "{landing}");
    let referer = format!("http://test.local{doc}encrypted.zip/");
    let entry_uri = format!("{doc}encrypted.zip/secret.txt");
    let (status, _, entry) = get_with(
        &app,
        &entry_uri,
        &[
            ("cookie", &cookie),
            ("host", "test.local"),
            ("referer", &referer),
        ],
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{entry}");
    assert!(
        entry.contains("secret payload"),
        "in-archive Referer under an encoded root prefix must reuse the grant: {entry}"
    );

    // A Referer from another root never reuses the grant.
    let cross_referer = format!("http://test.local{copy}encrypted.zip/");
    let (status, _, denied) = get_with(
        &app,
        &entry_uri,
        &[
            ("cookie", &cookie),
            ("host", "test.local"),
            ("referer", &cross_referer),
        ],
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{denied}");
    assert!(denied.contains("archive-unlock-dialog"), "{denied}");
    assert!(!denied.contains("secret payload"), "{denied}");

    // Same cookie session on the other root (same physical archive!) still
    // demands the password and leaks nothing.
    let (status, _, other_landing) = get_with(
        &app,
        &format!("{copy}encrypted.zip/"),
        &[("cookie", &cookie)],
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{other_landing}");
    assert!(
        other_landing.contains("archive-unlock-dialog"),
        "{other_landing}"
    );
    assert!(!other_landing.contains("secret.txt"), "{other_landing}");
    assert!(!other_landing.contains("secret payload"), "{other_landing}");
    let (status, _, other_entry) = get_with(
        &app,
        &format!("{copy}encrypted.zip/secret.txt"),
        &[
            ("cookie", &cookie),
            ("host", "test.local"),
            ("referer", &format!("http://test.local{copy}encrypted.zip/")),
        ],
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{other_entry}");
    assert!(
        other_entry.contains("archive-unlock-dialog"),
        "{other_entry}"
    );
    assert!(!other_entry.contains("secret payload"), "{other_entry}");

    // Native form unlock: 303 with a root-prefixed Location and a fresh cookie.
    let (status, headers, body) = post_with(
        &app,
        &format!("{copy}_archive?__mirador=archive"),
        &[("content-type", "application/x-www-form-urlencoded")],
        "path=encrypted.zip%2F&query=&password=secret",
    )
    .await;
    assert_eq!(status, StatusCode::SEE_OTHER, "{body}");
    assert_eq!(
        header(&headers, "location"),
        format!("{copy}encrypted.zip/")
    );
    assert!(header(&headers, "set-cookie").contains("mirador_archive_unlock="));

    // Wrong password: 401 JSON, no cookie, no leak.
    let (status, headers, body) = post_with(
        &app,
        &unlock_uri,
        &[
            ("content-type", "application/x-www-form-urlencoded"),
            ("accept", "application/json"),
        ],
        "path=encrypted.zip%2F&query=&password=nope",
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED, "{body}");
    let wrong = json_of(&body);
    assert_eq!(wrong["status"], "error");
    assert_eq!(wrong["title"], "密码不正确");
    assert_eq!(header(&headers, "set-cookie"), "");
    assert!(!body.contains("secret.txt") && !body.contains("secret payload"));

    // Endpoint routing in multi-root: origin/unknown root 404, scoped mismatch
    // and unknown archives fail without a cookie.
    let (status, headers, body) = post_with(
        &app,
        "/_archive?__mirador=archive",
        &[
            ("content-type", "application/x-www-form-urlencoded"),
            ("accept", "application/json"),
        ],
        "path=encrypted.zip%2F&query=&password=secret",
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{body}");
    assert_eq!(header(&headers, "set-cookie"), "");
    let (status, headers, _) = post_with(
        &app,
        "/unknown/_archive?__mirador=archive",
        &[("content-type", "application/x-www-form-urlencoded")],
        "path=encrypted.zip%2F&query=&password=secret",
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(header(&headers, "set-cookie"), "");
    let (status, _, body) = get_text(&app, &format!("{doc}_archive?__mirador=archive")).await;
    assert_eq!(status, StatusCode::METHOD_NOT_ALLOWED);
    assert!(body.contains("这个操作暂时不支持"));
    let (status, _, body) = post_with(
        &app,
        &format!("{doc}_archive"),
        &[("content-type", "application/x-www-form-urlencoded")],
        "",
    )
    .await;
    assert_eq!(status, StatusCode::METHOD_NOT_ALLOWED);
    assert!(body.contains("data-error-page=\"1\""), "{body}");
    let (status, _, body) = post_with(
        &app,
        &format!("{doc}_archive?__mirador=archive"),
        &[
            ("content-type", "application/x-www-form-urlencoded"),
            ("accept", "application/json"),
        ],
        "path=missing.zip%2F&query=&password=x",
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{body}");
    let missing = json_of(&body);
    assert_eq!(missing["status"], "error");
    assert_eq!(missing["message"], "压缩包不存在或已移动");
}

#[tokio::test]
async fn single_root_keeps_unprefixed_urls_and_display_names() {
    let fixture = fixture();
    let shared = &fixture.shared;
    let basename = shared.file_name().unwrap().to_str().unwrap().to_string();

    // Single root named `default`: display name is the directory basename and
    // every URL keeps the historic unprefixed shape.
    let app = single_router(shared);
    let (status, _, home) = get_text(&app, "/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(home.contains("data-page=\"dir\""), "{home}");
    assert!(!home.contains("data-page=\"roots\""));
    assert!(
        home.contains(&format!("data-root-name=\"{basename}\"")),
        "{home}"
    );
    assert!(home.contains("data-root-prefix=\"/\""), "{home}");
    assert!(home.contains("data-root-home=\"/\""), "{home}");
    assert!(home.contains("data-multi-root=\"0\""), "{home}");
    assert!(home.contains("data-nav-api=\"/_nav\""), "{home}");
    assert!(
        home.contains(&format!("id=\"nav-panel\" data-root=\"{basename}\"")),
        "{home}"
    );
    assert!(home.contains("data-file=\"doc.md\""), "{home}");
    assert!(home.contains("href=\"/sub/\""), "{home}");
    assert!(home.contains("href=\"/sub/?download=zip\""), "{home}");
    assert!(home.contains("href=\"/doc.md\""), "{home}");
    assert!(home.contains("data-media-src=\"/pic.png\""), "{home}");
    assert!(!home.contains(&format!("href=\"/{basename}/")), "{home}");
    assert!(
        home.contains(&format!(
            "<a href=\"/\" data-loading-scene=\"generic\">{basename}</a>"
        )),
        "{home}"
    );

    // Origin-level endpoints still work; the root name is not a URL segment.
    let (status, _, nav) = get_text(&app, "/_nav?__mirador=nav").await;
    assert_eq!(status, StatusCode::OK);
    let nav = json_of(&nav);
    assert_eq!(nav["root"], basename.as_str());
    let mut hrefs = Vec::new();
    collect_nav_hrefs(&nav["tree"], &mut hrefs);
    assert!(hrefs.iter().any(|href| href == "/doc.md"), "{hrefs:?}");
    assert!(
        hrefs
            .iter()
            .all(|href| !href.starts_with(&format!("/{basename}/"))),
        "{hrefs:?}"
    );
    let (status, _, _) = get_text(&app, "/_archive?__mirador=archive").await;
    assert_eq!(status, StatusCode::METHOD_NOT_ALLOWED);
    let (status, _, _) = get_text(&app, &format!("/{basename}/")).await;
    assert_eq!(
        status,
        StatusCode::NOT_FOUND,
        "root name is not parsed in single-root mode"
    );
    let (status, _, _) = get_text(&app, &format!("/{basename}/_nav?__mirador=nav")).await;
    assert_eq!(
        status,
        StatusCode::NOT_FOUND,
        "root-scoped endpoints are multi-root only"
    );

    // Markdown links in single-root mode stay root-relative (no prefix).
    let (status, _, doc) = get_text(&app, "/doc.md").await;
    assert_eq!(status, StatusCode::OK);
    for needle in [
        "href=\"/doc.md\"",
        "href=\"/sub/child.md\"",
        "href=\"/\"",
        "src=\"/pic.png\"",
        "data-root-prefix=\"/\"",
        "data-current-path=\"doc.md\"",
    ] {
        assert!(doc.contains(needle), "missing {needle}: {doc}");
    }
    assert!(
        doc.contains("<img src=\"pic.png\" alt=\"raw_html_image\">"),
        "{doc}"
    );
    assert!(!doc.contains(&format!("/{basename}/doc.md")), "{doc}");

    // Single named root: `/` is still the root directory page, never a
    // selection page, and `/<root-name>/` is ordinary content inside the root.
    let named = single_named_router("文档", shared);
    let (status, _, named_home) = get_text(&named, "/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(named_home.contains("data-page=\"dir\""), "{named_home}");
    assert!(
        named_home.contains("data-root-name=\"文档\""),
        "{named_home}"
    );
    assert!(
        named_home.contains("data-root-prefix=\"/\""),
        "{named_home}"
    );
    assert!(named_home.contains("data-multi-root=\"0\""), "{named_home}");
    assert!(
        named_home.contains("id=\"nav-panel\" data-root=\"文档\""),
        "{named_home}"
    );
    assert!(named_home.contains("href=\"/doc.md\""), "{named_home}");
    assert!(!named_home.contains("data-page=\"roots\""));
    assert!(!named_home.contains("/%E6%96%87%E6%A1%A3/"));
    let (status, _, named_404) = get_text(&named, "/%E6%96%87%E6%A1%A3/").await;
    assert_eq!(
        status,
        StatusCode::NOT_FOUND,
        "named single root has no URL prefix"
    );
    assert!(named_404.contains("data-root-name=\"文档\""), "{named_404}");
    assert!(named_404.contains("id=\"nav-panel\""), "{named_404}");
    assert!(!named_404.contains("data-file=\"doc.md\""));
    let (status, _, _) = get_text(&named, "/%E6%96%87%E6%A1%A3/doc.md").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _, named_nav) = get_text(&named, "/_nav?__mirador=nav").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(json_of(&named_nav)["root"], "文档");

    // Display-name rules: single `default` → basename; everything else → name.
    let single = RootSet::single_default(shared.clone());
    assert_eq!(single.display_names(), vec![basename.clone()]);
    let named_set = RootSet::from_single(RootName::parse("文档").unwrap(), shared.clone());
    assert_eq!(named_set.display_names(), vec!["文档".to_string()]);
    let multi = RootSet::from_entries(vec![
        RootEntry::new(RootName::parse("default").unwrap(), fixture.empty.clone()),
        RootEntry::new(RootName::parse("文档").unwrap(), shared.clone()),
    ])
    .unwrap();
    assert_eq!(
        multi.display_names(),
        vec!["default".to_string(), "文档".to_string()]
    );
}
