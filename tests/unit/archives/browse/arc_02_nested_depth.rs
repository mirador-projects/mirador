//! ARC-02: nested archive depth, lazy expansion and depth-limit page notices.

use super::support::*;

use axum::http::StatusCode;
use mirador::limits::ArchiveLimits;

fn depth_state(root: &std::path::Path, depth: u32) -> mirador::server::AppState {
    state(root).with_archive_max_depth(depth)
}

fn row_link<'a>(html: &'a str, href: &str) -> &'a str {
    let needle = format!("<a class=\"nm\" href=\"{href}\"");
    let start = html
        .find(&needle)
        .unwrap_or_else(|| panic!("missing row link {href}"));
    let rest = &html[start..];
    let end = rest.find('>').unwrap();
    &rest[..=end]
}

#[tokio::test]
async fn default_depth_walks_one_nested_layer_and_keeps_boundaries() {
    let root = fixture_root("ARC-02");
    let router = app(depth_state(&root, 2));

    // Outer root: the archive row is a container with the extract scene.
    let (status, _, html) = get_doc(&router, "/nested.zip/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("href=\"/nested.zip/inner.zip\""), "{html}");
    assert!(
        row_link(&html, "/nested.zip/inner.zip").contains("data-loading-scene=\"extract\""),
        "outer archive row enters a layer: {html}"
    );
    assert!(!html.contains("archive-depth-notice"), "{html}");

    let (status, _, html) = get_doc(&router, "/nested.zip/outer.md").await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        html.contains("href=\"/nested.zip/inner.zip/note.md\""),
        "{html}"
    );

    // Nested container: bare URL redirects, download is the raw inner bytes.
    let (status, headers, _) = get(&router, "/nested.zip/inner.zip").await;
    assert_eq!(status, StatusCode::MOVED_PERMANENTLY);
    assert_eq!(header(&headers, "location"), "/nested.zip/inner.zip/");
    let (status, headers, _) = get(&router, "/nested.zip/inner.zip?raw=1").await;
    assert_eq!(status, StatusCode::MOVED_PERMANENTLY);
    assert_eq!(header(&headers, "location"), "/nested.zip/inner.zip/?raw=1");
    let (status, headers, body) = get(&router, "/nested.zip/inner.zip?download=1").await;
    assert_eq!(status, StatusCode::OK);
    assert!(header(&headers, "content-disposition").contains("filename=\"inner.zip\""));
    assert!(body.starts_with(b"PK"), "inner archive bytes");

    // Layer 2 directory: entries, breadcrumb, download link and depth notice.
    let (status, _, html) = get_doc(&router, "/nested.zip/inner.zip/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("note.md"), "{html}");
    assert!(
        html.contains("href=\"/nested.zip/inner.zip/docs/\""),
        "{html}"
    );
    assert!(
        html.contains("href=\"/nested.zip/\""),
        "outer crumb: {html}"
    );
    assert!(html.contains("class=\"current\">inner.zip"), "{html}");
    assert!(
        html.contains("href=\"/nested.zip/inner.zip?download=1\""),
        "nested container download points at the inner archive: {html}"
    );
    assert!(html.contains("archive-depth-notice"), "{html}");
    assert!(
        html.contains("已达到压缩包最大嵌套层数（2 层）；此目录中的压缩包按普通文件提供下载。"),
        "{html}"
    );
    assert!(html.contains("已达到最深嵌套层"), "{html}");
    assert!(
        html.contains("archive-notices-count\" aria-hidden=\"true\">1<"),
        "{html}"
    );
    // At the limit the archive file is an ordinary download: no extract scene.
    assert!(
        !row_link(&html, "/nested.zip/inner.zip/deep.zip").contains("data-loading-scene"),
        "archive row at the limit has no extract scene: {html}"
    );
    assert!(
        row_link(&html, "/nested.zip/inner.zip/note.md").contains("data-loading-scene=\"extract\""),
        "regular entry keeps extract scene: {html}"
    );

    // Markdown, HTML, media and relative link rewrites inside the nested layer.
    let (status, _, html) = get_doc(&router, "/nested.zip/inner.zip/note.md").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("<article"), "{html}");
    assert!(html.contains("Inner note"), "{html}");
    assert!(
        html.contains("src=\"/nested.zip/inner.zip/pic.png\""),
        "{html}"
    );
    assert!(
        html.contains("href=\"/nested.zip/inner.zip/deep.zip/deep.md\""),
        "{html}"
    );
    assert!(
        html.contains("href=\"/nested.zip/inner.zip/docs/sub/b.md\""),
        "{html}"
    );
    assert!(html.contains("href=\"/nested.zip/\""), "{html}");
    assert!(html.contains("href=\"/nested.zip/inner.zip/\""), "{html}");
    let (status, _, html) = get_doc(&router, "/nested.zip/inner.zip/docs/a.md").await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        html.contains("href=\"/nested.zip/inner.zip/docs/sub/b.md\""),
        "{html}"
    );
    assert!(
        html.contains("src=\"/nested.zip/inner.zip/docs/pic.png\""),
        "{html}"
    );
    assert!(
        html.contains("href=\"/nested.zip/inner.zip/docs/\""),
        "{html}"
    );
    let (status, headers, _) = get(&router, "/nested.zip/inner.zip/page.html").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header(&headers, "content-type"), "text/html");
    let (status, _, html) = get_doc(&router, "/nested.zip/inner.zip/page.html").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("<h1>Nested HTML</h1>"), "{html}");
    let (status, headers, _) = get(&router, "/nested.zip/inner.zip/pic.png").await;
    assert_eq!(status, StatusCode::OK);
    assert!(header(&headers, "content-type").starts_with("image/png"));
    let (status, headers, body) = get_with_headers(
        &router,
        "/nested.zip/inner.zip/style.css",
        &[("sec-fetch-dest", "style")],
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(header(&headers, "content-type").starts_with("text/css"));
    assert_eq!(String::from_utf8(body).unwrap(), "body { color: blue; }\n");

    // Nested folder zip uses the extracted cache subtree and its own prefix.
    let (status, headers, body) = get(&router, "/nested.zip/inner.zip/docs/?download=zip").await;
    assert_eq!(status, StatusCode::OK);
    assert!(header(&headers, "content-disposition").contains("docs.zip"));
    let names = zip_names(&body);
    for entry in ["docs/", "docs/a.md", "docs/pic.png", "docs/sub/b.md"] {
        assert!(
            names.contains(&entry.to_string()),
            "missing {entry}: {names:?}"
        );
    }
    assert!(
        names.iter().all(|name| name.starts_with("docs/")),
        "folder zip is rooted at docs/: {names:?}"
    );

    // Layer 3 is past the default limit: ordinary inline zip, no children.
    let (status, headers, body) = get(&router, "/nested.zip/inner.zip/deep.zip").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header(&headers, "content-type"), "application/zip");
    assert_eq!(header(&headers, "content-disposition"), "");
    assert!(body.starts_with(b"PK"));
    let (status, headers, body) = get(&router, "/nested.zip/inner.zip/deep.zip?download=1").await;
    assert_eq!(status, StatusCode::OK);
    assert!(header(&headers, "content-disposition").contains("filename=\"deep.zip\""));
    assert!(body.starts_with(b"PK"));
    for uri in [
        "/nested.zip/inner.zip/deep.zip/",
        "/nested.zip/inner.zip/deep.zip/deep.md",
        "/nested.zip/inner.zip/deep.zip%2fdeep.md",
    ] {
        let (status, _, _) = get(&router, uri).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{uri}");
    }

    // `..` anywhere inside/after a nested archive is rejected.
    for uri in [
        "/nested.zip/inner.zip/../outer.md",
        "/nested.zip/inner.zip/docs/../../note.md",
        "/nested.zip/inner.zip/%2e%2e/outer.md",
        "/nested.zip/../nested-tar.zip/",
    ] {
        let (status, _, _) = get(&router, uri).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{uri}");
    }
}

#[tokio::test]
async fn depth_matrix_one_to_five_changes_only_the_boundary() {
    let root = fixture_root("ARC-02");

    // Depth 1: outermost archive only; inner.zip is an ordinary file.
    let app1 = app(depth_state(&root, 1));
    let (status, headers, body) = get(&app1, "/nested.zip/inner.zip").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header(&headers, "content-type"), "application/zip");
    assert!(body.starts_with(b"PK"));
    for uri in ["/nested.zip/inner.zip/", "/nested.zip/inner.zip/note.md"] {
        let (status, _, _) = get(&app1, uri).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "depth 1 {uri}");
    }
    let (status, _, html) = get_doc(&app1, "/nested.zip/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("archive-depth-notice"), "{html}");
    assert!(html.contains("已达到压缩包最大嵌套层数（1 层）"), "{html}");
    assert!(
        !row_link(&html, "/nested.zip/inner.zip").contains("data-loading-scene"),
        "depth 1 inner.zip row is a plain download: {html}"
    );
    let (status, headers, _) = get(&app1, "/nested.zip/inner.zip?download=1").await;
    assert_eq!(status, StatusCode::OK);
    assert!(header(&headers, "content-disposition").contains("filename=\"inner.zip\""));

    // Depth 2 is the default and is asserted in detail above; check the notice
    // is present at its boundary and absent one layer below.
    let app2 = app(depth_state(&root, 2));
    let (_, _, html) = get_doc(&app2, "/nested.zip/inner.zip/").await;
    assert!(html.contains("已达到压缩包最大嵌套层数（2 层）"), "{html}");

    // Depth 3: deep.zip becomes a virtual root and deeper.zip the boundary.
    let app3 = app(depth_state(&root, 3));
    let (status, _, html) = get_doc(&app3, "/nested.zip/inner.zip/deep.zip/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("deep.md"), "{html}");
    assert!(html.contains("deeper.zip"), "{html}");
    assert!(html.contains("已达到压缩包最大嵌套层数（3 层）"), "{html}");
    assert!(
        html.contains("href=\"/nested.zip/inner.zip/deep.zip/deeper.zip?download=1\""),
        "{html}"
    );
    let (status, _, html) = get_doc(&app3, "/nested.zip/inner.zip/deep.zip/deep.md").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("Deep markdown"), "{html}");
    assert!(
        html.contains("href=\"/nested.zip/inner.zip/note.md\""),
        "parent-relative link rewrite: {html}"
    );
    let (status, headers, _) = get(&app3, "/nested.zip/inner.zip/deep.zip/deeper.zip").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header(&headers, "content-type"), "application/zip");
    for uri in [
        "/nested.zip/inner.zip/deep.zip/deeper.zip/",
        "/nested.zip/inner.zip/deep.zip/deeper.zip/deeper.md",
    ] {
        let (status, _, _) = get(&app3, uri).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "depth 3 {uri}");
    }

    // Depth 4: deeper.zip opens; deepest.zip is the boundary.
    let app4 = app(depth_state(&root, 4));
    let (status, _, html) = get_doc(&app4, "/nested.zip/inner.zip/deep.zip/deeper.zip/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("deeper.md"), "{html}");
    assert!(html.contains("deepest.zip"), "{html}");
    assert!(html.contains("已达到压缩包最大嵌套层数（4 层）"), "{html}");
    let (status, _, html) =
        get_doc(&app4, "/nested.zip/inner.zip/deep.zip/deeper.zip/deeper.md").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("Deeper markdown"), "{html}");
    assert!(
        html.contains("href=\"/nested.zip/inner.zip/deep.zip/deeper.zip/deepest.zip/deepest.md\""),
        "{html}"
    );
    let (status, headers, _) = get(
        &app4,
        "/nested.zip/inner.zip/deep.zip/deeper.zip/deepest.zip",
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header(&headers, "content-type"), "application/zip");
    for uri in [
        "/nested.zip/inner.zip/deep.zip/deeper.zip/deepest.zip/",
        "/nested.zip/inner.zip/deep.zip/deeper.zip/deepest.zip/deepest.md",
    ] {
        let (status, _, _) = get(&app4, uri).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "depth 4 {uri}");
    }

    // Depth 5: deepest.zip opens; beyond.zip is the boundary.
    let app5 = app(depth_state(&root, 5));
    let (status, _, html) = get_doc(
        &app5,
        "/nested.zip/inner.zip/deep.zip/deeper.zip/deepest.zip/",
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("deepest.md"), "{html}");
    assert!(html.contains("beyond.zip"), "{html}");
    assert!(html.contains("已达到压缩包最大嵌套层数（5 层）"), "{html}");
    assert!(
        !row_link(
            &html,
            "/nested.zip/inner.zip/deep.zip/deeper.zip/deepest.zip/beyond.zip"
        )
        .contains("data-loading-scene"),
        "depth 5 boundary row has no extract scene"
    );
    let (status, _, html) = get_doc(
        &app5,
        "/nested.zip/inner.zip/deep.zip/deeper.zip/deepest.zip/deepest.md",
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("Deepest markdown"), "{html}");
    let (status, headers, _) = get(
        &app5,
        "/nested.zip/inner.zip/deep.zip/deeper.zip/deepest.zip/beyond.zip",
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header(&headers, "content-type"), "application/zip");
    for uri in [
        "/nested.zip/inner.zip/deep.zip/deeper.zip/deepest.zip/beyond.zip/",
        "/nested.zip/inner.zip/deep.zip/deeper.zip/deepest.zip/beyond.zip/beyond.md",
    ] {
        let (status, _, _) = get(&app5, uri).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "depth 5 {uri}");
    }
    // One layer above the limit there is no depth notice.
    let (_, _, html) = get_doc(&app5, "/nested.zip/inner.zip/").await;
    assert!(!html.contains("archive-depth-notice"), "{html}");
}

#[tokio::test]
async fn nested_tar_and_tar_outer_layers_use_the_same_walk() {
    let root = fixture_root("ARC-02");
    let router = app(depth_state(&root, 2));

    // ZIP -> tar.gz
    let (status, _, html) = get_doc(&router, "/nested-tar.zip/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        row_link(&html, "/nested-tar.zip/inner.tar.gz").contains("data-loading-scene=\"extract\"")
    );
    let (status, _, html) = get_doc(&router, "/nested-tar.zip/inner.tar.gz/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("inside.md"), "{html}");
    assert!(html.contains("href=\"/nested-tar.zip/\""), "{html}");
    let (status, _, html) = get_doc(&router, "/nested-tar.zip/inner.tar.gz/inside.md").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("Tar inside"), "{html}");
    assert!(
        html.contains("src=\"/nested-tar.zip/inner.tar.gz/pic.png\""),
        "{html}"
    );
    assert!(
        html.contains("href=\"/nested-tar.zip/inner.tar.gz/sub/x.md\""),
        "{html}"
    );
    let (status, _, html) = get_doc(&router, "/nested-tar.zip/inner.tar.gz/sub/x.md").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("Tar sub"), "{html}");
    let (status, headers, body) = get(&router, "/nested-tar.zip/inner.tar.gz?download=1").await;
    assert_eq!(status, StatusCode::OK);
    assert!(header(&headers, "content-disposition").contains("inner.tar.gz"));
    assert_eq!(&body[..2], &[0x1f, 0x8b], "gzip bytes");

    // Depth 1 keeps the tar.gz as a plain file.
    let app1 = app(depth_state(&root, 1));
    let (status, headers, body) = get(&app1, "/nested-tar.zip/inner.tar.gz").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header(&headers, "content-type"), "application/gzip");
    assert_eq!(&body[..2], &[0x1f, 0x8b]);
    let (status, _, _) = get(&app1, "/nested-tar.zip/inner.tar.gz/").await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // tar outer -> ZIP inner
    let (status, _, html) = get_doc(&router, "/sample.tar/inner.zip/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("inner.txt"), "{html}");
    let (status, _, html) = get_doc(&router, "/sample.tar/inner.zip/inner.txt").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("class=\"source-wrap\""), "{html}");
    assert!(html.contains("inner"), "{html}");
    let (status, headers, body) = get(&router, "/sample.tar/inner.zip?download=1").await;
    assert_eq!(status, StatusCode::OK);
    assert!(header(&headers, "content-disposition").contains("filename=\"inner.zip\""));
    assert!(body.starts_with(b"PK"));
}

#[tokio::test]
async fn lazy_expansion_leaves_outer_layers_usable_when_inner_fails() {
    let root = fixture_root("ARC-02");
    let router = app(depth_state(&root, 2));

    // Listing the outer archive never touches its bad/valid inner archives.
    let (status, _, html) = get_doc(&router, "/lazy-broken.zip/").await;
    assert_eq!(status, StatusCode::OK);
    for needle in ["good.md", "bad.zip", "inner.zip"] {
        assert!(html.contains(needle), "missing {needle}: {html}");
    }
    let (status, _, html) = get_doc(&router, "/lazy-broken.zip/good.md").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("Good outer"), "{html}");

    // Entering the broken inner archive is a classified error, not outer failure.
    let (status, _, html) = get_doc(&router, "/lazy-broken.zip/bad.zip/").await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert!(html.contains("<h1>压缩包已损坏或不完整</h1>"), "{html}");
    assert!(
        html.contains("压缩包的目录或数据不完整，无法读取。"),
        "{html}"
    );
    assert!(
        !html.contains("ZIP 格式错误"),
        "decoder text is redacted: {html}"
    );
    let (status, _, _) = get_doc(&router, "/lazy-broken.zip/bad.zip/x").await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    // The valid sibling inner archive still works and the outer root is intact.
    let (status, _, html) = get_doc(&router, "/lazy-broken.zip/inner.zip/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("inner.txt"), "{html}");
    let (status, _, html) = get_doc(&router, "/lazy-broken.zip/inner.zip/inner.txt").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("lazy inner"), "{html}");
    let (status, _, _) = get_doc(&router, "/lazy-broken.zip/").await;
    assert_eq!(status, StatusCode::OK);
}

#[tokio::test]
async fn per_layer_budget_and_path_safety_are_enforced() {
    let root = fixture_root("ARC-02");
    let router = app(depth_state(&root, 2));

    // Outer lists fine; the inner tar declares a 100 MB entry and is 413.
    let (status, _, html) = get_doc(&router, "/nested-budget.zip/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("big.tar"), "{html}");
    let (status, _, html) = get_doc(&router, "/nested-budget.zip/big.tar/").await;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
    assert!(html.contains("压缩包超出资源限制"), "{html}");
    assert!(html.contains("压缩包单个条目超过 100 MB 上限"), "{html}");
    assert!(
        html.contains("data-history-back"),
        "413 keeps the back action: {html}"
    );
    assert!(html.contains("返回首页"), "{html}");
    assert!(!html.contains("page not found"), "{html}");

    // The outer archive remains previewable after the inner failure.
    let (status, _, _) = get_doc(&router, "/nested-budget.zip/").await;
    assert_eq!(status, StatusCode::OK);

    // A path escape in an inner archive is rejected only when that layer opens.
    let (status, _, html) = get_doc(&router, "/evil-nested.zip/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("inner-evil.zip"), "{html}");
    let (status, _, html) = get_doc(&router, "/evil-nested.zip/inner-evil.zip/").await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert!(html.contains("压缩包内路径不安全"), "{html}");
    assert!(html.contains("压缩包包含越界路径"), "{html}");
    let (status, _, _) = get_doc(&router, "/evil-nested.zip/").await;
    assert_eq!(status, StatusCode::OK);
}

#[tokio::test]
async fn per_layer_link_containment_and_password_prompts_are_separate() {
    let root = fixture_root("ARC-02");
    let router = app(depth_state(&root, 2));

    // Links whose targets leave the archive root are skipped per layer; the
    // skip counters aggregate across layers while specials count separately.
    let (status, _, html) = get_doc(&router, "/nested-links.zip/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        html.contains("已跳过 1 个无法处理的文件（链接文件 1）"),
        "{html}"
    );
    assert!(!html.contains("archive-link-notice"), "{html}");
    let (status, _, html) = get_doc(&router, "/nested-links.zip/inner-links.zip/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        html.contains("已跳过 3 个无法处理的文件（链接文件 2、特殊文件 1）；其余内容可正常预览。"),
        "{html}"
    );
    assert!(!html.contains("链接文件已按信任模式处理"), "{html}");
    for uri in [
        "/nested-links.zip/outer-link",
        "/nested-links.zip/inner-links.zip/leak",
        "/nested-links.zip/inner-links.zip/pipe",
    ] {
        let (status, _, _) = get(&router, uri).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{uri}");
    }
    let (status, _, html) = get_doc(&router, "/nested-links.zip/inner-links.zip/ok.md").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("Safe inner entry"), "{html}");

    // Plain outer + encrypted inner: the outer root is zero-touch; only the
    // inner layer asks, with cancel pointing at the outer virtual root.
    let (status, _, html) = get_doc(&router, "/plain-outer-encrypted.zip/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("outer.txt"), "{html}");
    assert!(html.contains("inner.zip"), "{html}");
    assert!(!html.contains("archive-unlock-dialog"), "{html}");
    let (status, _, html) = get_doc(&router, "/plain-outer-encrypted.zip/inner.zip/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("id=\"archive-unlock-dialog\""), "{html}");
    assert!(
        html.contains("id=\"archive-unlock-layer\">inner.zip<"),
        "{html}"
    );
    assert!(
        html.contains("data-archive-cancel=\"/plain-outer-encrypted.zip/\""),
        "{html}"
    );
    assert!(
        !html.contains("inner.md"),
        "encrypted inner entries stay hidden: {html}"
    );
    let (status, _, html) = get_doc(&router, "/plain-outer-encrypted.zip/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(!html.contains("archive-unlock-dialog"), "{html}");
}

#[tokio::test]
async fn ancestor_trees_stay_alive_while_a_nested_request_evicts() {
    let root = fixture_root("ARC-02");
    let tiny = ArchiveLimits {
        cache_bytes: 1,
        ..Default::default()
    };
    let router = app(state_with_limits(&root, tiny));

    // Every layer far exceeds the 1-byte cache budget, and extracting the inner
    // layer triggers eviction; the held ancestor Arcs must keep both trees.
    let (status, _, html) = get_doc(&router, "/nested.zip/inner.zip/note.md").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("Inner note"), "{html}");
    let (status, headers, _) = get(&router, "/nested.zip/inner.zip/pic.png").await;
    assert_eq!(status, StatusCode::OK);
    assert!(header(&headers, "content-type").starts_with("image/png"));
    let (status, _, html) = get_doc(&router, "/nested.zip/inner.zip/docs/sub/b.md").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("Nested B"), "{html}");
    let (status, _, html) = get_doc(&router, "/nested.zip/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("inner.zip"), "{html}");
}

#[tokio::test]
async fn archive_search_scope_falls_back_to_global_and_crumbs_keep_layers() {
    let root = fixture_root("ARC-02");
    let router = app(depth_state(&root, 2));

    // Archive virtual directories are not real search scopes: a stale `dir` is
    // dropped by a 302 to the canonical global search URL.
    let (status, headers, _) = get(
        &router,
        "/search?__mirador=search&q=Inner%20note&dir=nested.zip%2Finner.zip",
    )
    .await;
    assert_eq!(status, StatusCode::FOUND);
    assert_eq!(
        header(&headers, "location"),
        "/search?__mirador=search&q=Inner%20note"
    );
    let (status, headers, _) = get(
        &router,
        "/search?__mirador=search&q=Archive&dir=nested.zip&cursor=5",
    )
    .await;
    assert_eq!(status, StatusCode::FOUND);
    assert_eq!(
        header(&headers, "location"),
        "/search?__mirador=search&q=Archive&cursor=5"
    );

    // Top-bar search on archive pages never carries a `dir` input.
    for uri in [
        "/nested.zip/",
        "/nested.zip/inner.zip/",
        "/nested.zip/inner.zip/note.md",
    ] {
        let (status, _, html) = get_doc(&router, uri).await;
        assert_eq!(status, StatusCode::OK, "{uri}");
        assert!(!html.contains("name=\"dir\""), "{uri}: {html}");
        assert!(
            html.contains("id=\"search-open\" href=\"/search?__mirador=search\""),
            "{uri}: {html}"
        );
    }

    // Breadcrumbs point at each real/virtual ancestor; download names use the
    // entry basename.
    let (_, _, html) = get_doc(&router, "/nested.zip/inner.zip/docs/a.md").await;
    for crumb in [
        "href=\"/\"",
        "href=\"/nested.zip/\"",
        "href=\"/nested.zip/inner.zip/\"",
        "href=\"/nested.zip/inner.zip/docs/\"",
        "<span class=\"current\">a.md</span>",
    ] {
        assert!(html.contains(crumb), "missing crumb {crumb}: {html}");
    }
    for (uri, name) in [
        ("/nested.zip?download=1", "nested.zip"),
        ("/nested.zip/inner.zip?download=1", "inner.zip"),
        ("/nested.zip/inner.zip/note.md?download=1", "note.md"),
        ("/nested.zip/inner.zip/docs/a.md?download=1", "a.md"),
    ] {
        let (status, headers, _) = get(&router, uri).await;
        assert_eq!(status, StatusCode::OK, "{uri}");
        assert!(
            header(&headers, "content-disposition").contains(&format!("filename=\"{name}\"")),
            "{uri}: {}",
            header(&headers, "content-disposition")
        );
    }
}
