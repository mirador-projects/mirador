//! ARC-06: archive previews, search/nav boundaries and folder packaging.

use super::support::*;

use axum::http::StatusCode;
use mirador::archive::ArchiveKind;

fn result_count(html: &str) -> usize {
    html.matches("class=\"result-head\"").count()
}

fn flatten_nav(nodes: &[serde_json::Value], out: &mut Vec<serde_json::Value>) {
    for node in nodes {
        out.push(node.clone());
        if let Some(children) = node.get("children").and_then(|value| value.as_array()) {
            flatten_nav(children, out);
        }
    }
}

fn nav_nodes(json: &str) -> Vec<serde_json::Value> {
    let value: serde_json::Value = serde_json::from_str(json).unwrap();
    let mut out = Vec::new();
    flatten_nav(value["tree"].as_array().unwrap(), &mut out);
    out
}

#[tokio::test]
async fn archive_entries_render_markdown_html_media_source_and_lightweight_limits() {
    let root = fixture_root("ARC-06");
    let router = app(state(&root));

    // Markdown inside an archive renders with rewritten relative links/images.
    let (status, headers, html) = get_doc(&router, "/sample.zip/docs/a.md").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header(&headers, "content-disposition"), "");
    assert!(html.contains("<article"), "{html}");
    assert!(html.contains("Archive A"), "{html}");
    assert!(html.contains("src=\"/sample.zip/docs/pic.png\""), "{html}");
    assert!(
        html.contains("href=\"/sample.zip/docs/a.md?raw=1\""),
        "{html}"
    );
    assert!(
        html.contains("href=\"/sample.zip/docs/\"") || html.contains("href=\"/sample.zip/\""),
        "{html}"
    );
    let (status, _, source) = get_doc(&router, "/sample.zip/docs/a.md?raw=1").await;
    assert_eq!(status, StatusCode::OK);
    assert!(source.contains("class=\"source-wrap\""), "{source}");
    assert!(source.contains("id=\"L1\""), "{source}");

    // --max-preview applies to archive entries too: oversized Markdown turns
    // into the lightweight source page instead of forcing a download.
    let mut limited = state(&root);
    limited.max_preview = 20;
    let limited = app(limited);
    let (status, headers, html) = get_doc(&limited, "/sample.zip/docs/a.md").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header(&headers, "content-disposition"), "");
    assert!(html.contains("data-source-lite=\"1\""), "{html}");
    assert!(html.contains("Archive A"), "{html}");
    assert!(
        !html.contains("<article"),
        "lightweight source instead of render: {html}"
    );
    let (status, headers, _) = get(&limited, "/sample.zip/docs/a.md?download=1").await;
    assert_eq!(status, StatusCode::OK);
    assert!(header(&headers, "content-disposition").contains("attachment"));
    let (status, _, _) = get(&limited, "/sample.zip/").await;
    assert_eq!(
        status,
        StatusCode::OK,
        "container root is not limited by --max-preview"
    );

    // HTML: raw same-origin document, source preview on ?raw=1.
    let (status, headers, body) = get(&router, "/sample.zip/docs/page.html").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header(&headers, "content-type"), "text/html");
    assert!(headers.get("content-security-policy").is_none());
    assert!(
        String::from_utf8(body)
            .unwrap()
            .contains("<h1>Archive HTML</h1>")
    );
    let (status, _, source) = get_doc(&router, "/sample.zip/docs/page.html?raw=1").await;
    assert_eq!(status, StatusCode::OK);
    assert!(source.contains("class=\"source-wrap\""), "{source}");
    assert!(
        source.contains("href=\"/sample.zip/docs/page.html\""),
        "{source}"
    );
    assert!(source.contains(">HTML<"), "{source}");

    // XHTML family inside ZIP, EPUB and tar keeps its XML media type.
    for (uri, mime, needle) in [
        (
            "/xhtml.zip/page.xhtml",
            "application/xhtml+xml",
            "xhtmlzipneedle",
        ),
        (
            "/xhtml.zip/page.xht",
            "application/xhtml+xml",
            "xhtzipneedle",
        ),
        (
            "/sample.epub/OEBPS/chapter1.xhtml",
            "application/xhtml+xml",
            "xhtmlneedle",
        ),
    ] {
        let (status, headers, body) = get(&router, uri).await;
        assert_eq!(status, StatusCode::OK, "{uri}");
        assert_eq!(header(&headers, "content-type"), mime, "{uri}");
        assert!(headers.get("content-security-policy").is_none(), "{uri}");
        assert!(String::from_utf8(body).unwrap().contains(needle), "{uri}");
        let (_, _, source) = get_doc(&router, &format!("{uri}?raw=1")).await;
        assert!(source.contains("class=\"source-wrap\""), "{uri}: {source}");
        assert!(
            source.contains(&format!("href=\"{uri}\"")),
            "{uri}: {source}"
        );
        assert!(source.contains(">XHTML<"), "{uri}: {source}");
    }

    // .mf stays source-only; source/text entries never gain a preview action.
    let (_, _, manifest) = get_doc(&router, "/xhtml.zip/manifest.mf").await;
    assert!(manifest.contains("class=\"source-wrap\""), "{manifest}");
    assert!(manifest.contains("Manifest-Version"), "{manifest}");
    assert!(!manifest.contains(">预览<"), "{manifest}");
    for (rel, needle) in [
        ("snippet.py", "python source"),
        ("plain.txt", "plain text entry"),
        ("data.json", "kind"),
    ] {
        let (_, _, source) = get_doc(&router, &format!("/types.zip/{rel}")).await;
        assert!(source.contains("class=\"source-wrap\""), "{rel}: {source}");
        assert!(source.contains(needle), "{rel}: {source}");
    }

    // Media entries stream inline with real types; unknown binaries stay raw.
    for (rel, mime, magic) in [
        ("pic.png", "image/png", &b"\x89PNG"[..]),
        ("clip.mp3", "audio/mpeg", &b"ID3"[..]),
        ("clip.mp4", "video/mp4", &b"\x00\x00\x00\x18ftyp"[..]),
    ] {
        let (status, headers, body) = get(&router, &format!("/types.zip/{rel}")).await;
        assert_eq!(status, StatusCode::OK, "{rel}");
        assert_eq!(header(&headers, "content-type"), mime, "{rel}");
        assert_eq!(header(&headers, "content-disposition"), "", "{rel}");
        assert!(body.starts_with(magic), "{rel}");
    }
    let (_, headers, _) = get(&router, "/types.zip/blob.bin").await;
    assert_eq!(header(&headers, "content-type"), "application/octet-stream");
    let (_, _, listing) = get_doc(&router, "/types.zip/").await;
    assert!(listing.contains("data-media=\"audio\""), "{listing}");
    assert!(listing.contains("data-media=\"video\""), "{listing}");
}

#[tokio::test]
async fn archive_html_and_markdown_are_same_origin_without_interstitials() {
    let root = fixture_root("ARC-06");
    let router = app(state(&root));

    // HTML/XHTML entries in every container are plain same-origin documents:
    // raw bytes, real media type, no CSP, no shell and no redirect.
    for (uri, mime, needle) in [
        (
            "/sample.zip/docs/page.html",
            "text/html",
            "<h1>Archive HTML</h1>",
        ),
        (
            "/xhtml.zip/page.xhtml",
            "application/xhtml+xml",
            "xhtmlzipneedle",
        ),
        (
            "/xhtml.zip/page.xht",
            "application/xhtml+xml",
            "xhtzipneedle",
        ),
        (
            "/sample.epub/OEBPS/chapter1.xhtml",
            "application/xhtml+xml",
            "xhtmlneedle",
        ),
    ] {
        let (status, headers, body) = get(&router, uri).await;
        assert_eq!(status, StatusCode::OK, "{uri}");
        assert_eq!(header(&headers, "content-type"), mime, "{uri}");
        assert!(headers.get("content-location").is_none(), "{uri}");
        assert!(headers.get("content-security-policy").is_none(), "{uri}");
        let raw = String::from_utf8(body).unwrap();
        assert!(raw.contains(needle), "{uri}: {raw}");
        assert!(!raw.contains("more-btn"), "{uri}: no mirador shell");
        assert!(!raw.contains("<iframe"), "{uri}: no iframe sandbox");
        assert!(!raw.contains("8001"), "{uri}: no second origin");
        let (status, _, source) = get_doc(&router, &format!("{uri}?raw=1")).await;
        assert_eq!(status, StatusCode::OK, "{uri}?raw=1");
        assert!(source.contains("class=\"source-wrap\""), "{uri}: {source}");
        assert!(
            source.contains(&format!("href=\"{uri}\"")),
            "{uri}: {source}"
        );
        assert!(!source.contains("8001"), "{uri}: {source}");
    }

    // Markdown renders directly in place: no trust interstitial or open token.
    for uri in ["/sample.zip/docs/a.md", "/nested.zip/inner.zip/docs/a.md"] {
        let (status, _, html) = get_doc(&router, uri).await;
        assert_eq!(status, StatusCode::OK, "{uri}");
        assert!(html.contains("<article"), "{uri}: {html}");
        assert!(!html.contains("仍要打开"), "{uri}: {html}");
        assert!(!html.contains("?open="), "{uri}: {html}");
        assert!(!html.contains("8001"), "{uri}: {html}");
        let (_, _, source) = get_doc(&router, &format!("{uri}?raw=1")).await;
        assert!(source.contains("class=\"source-wrap\""), "{uri}: {source}");
    }

    // .mf stays source-only; downloading containers is still the raw archive.
    let (_, _, manifest) = get_doc(&router, "/xhtml.zip/manifest.mf").await;
    assert!(manifest.contains("class=\"source-wrap\""), "{manifest}");
    assert!(!manifest.contains(">预览<"), "{manifest}");
    let (status, _, body) = get(&router, "/sample.zip?download=1").await;
    assert_eq!(status, StatusCode::OK);
    assert!(body.starts_with(b"PK"));
}

#[tokio::test]
async fn search_and_nav_never_scan_archive_contents_and_archive_scopes_fall_back() {
    let root = fixture_root("ARC-06");
    let router = app(state(&root));

    // Content that only exists inside archives yields no results.
    for query in [
        "Inner%20note",
        "Deepest%20markdown",
        "hidden%20dir%20secret",
        "7z%20%E5%8A%A0%E5%AF%86",
    ] {
        let (status, _, html) =
            get_doc(&router, &format!("/search?__mirador=search&q={query}")).await;
        assert_eq!(status, StatusCode::OK, "{query}");
        assert_eq!(result_count(&html), 0, "{query}: {html}");
        for archive in [
            "nested.zip",
            "sample.zip",
            "folders.zip",
            "trusted-links.tar.gz",
        ] {
            assert!(!html.contains(archive), "{query} leaked {archive}: {html}");
        }
    }
    // Real files still match; archive copies of the same content are not double counted.
    let (status, _, html) = get_doc(&router, "/search?__mirador=search&q=Archive%20A").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(result_count(&html), 1, "{html}");
    assert!(html.contains("href=\"/docs/a.md\""), "{html}");
    assert!(!html.contains("sample.zip/docs"), "{html}");
    let (status, _, html) = get_doc(&router, "/search?__mirador=search&q=real-only-marker").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(result_count(&html), 1, "{html}");
    assert!(html.contains("href=\"/docs/real-only.md\""), "{html}");

    // A stale virtual `dir` scope redirects (302) to canonical global search.
    for (uri, location) in [
        (
            "/search?__mirador=search&q=Archive%20A&dir=sample.zip%2Fdocs",
            "/search?__mirador=search&q=Archive%20A",
        ),
        (
            "/search?__mirador=search&q=Inner%20note&dir=nested.zip%2Finner.zip&cursor=5",
            "/search?__mirador=search&q=Inner%20note&cursor=5",
        ),
    ] {
        let (status, headers, _) = get(&router, uri).await;
        assert_eq!(status, StatusCode::FOUND, "{uri}");
        assert_eq!(header(&headers, "location"), location, "{uri}");
    }
    let (status, _, html) = get_doc(&router, "/search?__mirador=search&q=Archive%20A").await;
    assert_eq!(status, StatusCode::OK);
    assert!(!html.contains("name=\"dir\""), "{html}");
    assert!(html.contains("href=\"/docs/a.md\""), "{html}");
    assert!(!html.contains("sample.zip/docs"), "{html}");

    // Top-bar search scope: archive pages omit dir; real directories keep it.
    for uri in [
        "/sample.zip/docs/",
        "/sample.zip/docs/a.md",
        "/nested.zip/inner.zip/",
    ] {
        let (_, _, html) = get_doc(&router, uri).await;
        assert!(!html.contains("name=\"dir\""), "{uri}: {html}");
        assert!(
            html.contains("href=\"/search?__mirador=search\""),
            "{uri}: {html}"
        );
    }
    let (_, _, html) = get_doc(&router, "/docs/").await;
    assert!(
        html.contains("<input type=\"hidden\" name=\"dir\" value=\"docs\">"),
        "{html}"
    );

    // Nav tree lists archive files as real binary leaves with the extract scene
    // and never contains archive-only entries or virtual paths.
    let (status, headers, nav) = get_text(&router, "/_nav?__mirador=nav").await;
    assert_eq!(status, StatusCode::OK);
    assert!(header(&headers, "content-type").starts_with("application/json"));
    let nodes = nav_nodes(&nav);
    for archive in [
        "sample.zip",
        "folders.zip",
        "nested.zip",
        "types.zip",
        "trusted-links.tar.gz",
    ] {
        let node = nodes
            .iter()
            .find(|node| node["name"] == archive)
            .unwrap_or_else(|| panic!("missing nav node {archive}"));
        assert_eq!(node["type"], "file", "{archive}");
        assert_eq!(node["path"], archive, "{archive}");
        assert_eq!(node["href"], format!("/{archive}"), "{archive}");
        assert_eq!(node["file_kind"], "binary", "{archive}");
        assert_eq!(node["loading_scene"], "extract", "{archive}");
    }
    for archive_only in [
        "inner.zip",
        "deep.zip",
        "deepest.zip",
        "note.md",
        "inside.md",
        "manifest.mf",
        "secret.md",
        "classes.dex",
    ] {
        assert!(
            !nodes.iter().any(|node| node["name"] == archive_only),
            "nav leaked archive content {archive_only}"
        );
    }
    assert!(
        nodes.iter().any(|node| node["path"] == "docs/a.md"),
        "real docs stay in nav"
    );
    assert!(
        nodes
            .iter()
            .all(|node| !node["path"].as_str().unwrap_or("").contains(".zip/")),
        "nav has no virtual archive paths"
    );
}

#[tokio::test]
async fn folder_zip_prefix_hidden_entries_links_and_cache_subtree() {
    let root = fixture_root("ARC-06");
    let router = app(state(&root));

    // Listing: hidden directories are filtered, hidden files and empty folders
    // stay visible rows; both folders offer the folder-zip action.
    let (status, _, listing) = get_doc(&router, "/folders.zip/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(listing.contains("href=\"/folders.zip/docs/\""), "{listing}");
    assert!(
        listing.contains("href=\"/folders.zip/empty/\""),
        "{listing}"
    );
    assert!(
        listing.contains("href=\"/folders.zip/docs/?download=zip\""),
        "{listing}"
    );
    assert!(
        listing.contains("aria-label=\"打包下载 docs\""),
        "{listing}"
    );
    assert!(listing.contains("data-zip=\"1\""), "{listing}");
    assert!(
        listing.contains("data-file=\".env\""),
        "hidden files are listed: {listing}"
    );
    assert!(
        !listing.contains(".hidden"),
        "hidden directories are filtered: {listing}"
    );
    assert!(listing.contains("11 个条目"), "{listing}");
    assert!(
        listing.contains("href=\"/folders.zip?download=1\""),
        "{listing}"
    );

    // Root folder zip: prefix is the archive segment; hidden content is walked
    // even though the listing hides hidden directories.
    let (status, headers, body) = get(&router, "/folders.zip/?download=zip").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header(&headers, "content-type"), "application/zip");
    assert!(
        header(&headers, "content-disposition").contains("filename=\"folders.zip.zip\""),
        "{}",
        header(&headers, "content-disposition")
    );
    let names = zip_names(&body);
    for entry in [
        "folders.zip/",
        "folders.zip/docs/",
        "folders.zip/docs/a.md",
        "folders.zip/docs/pic.png",
        "folders.zip/docs/sub/b.md",
        "folders.zip/empty/",
        "folders.zip/.hidden/",
        "folders.zip/.hidden/secret.md",
        "folders.zip/.hidden/inner.txt",
        "folders.zip/.env",
        "folders.zip/root.txt",
    ] {
        assert!(
            names.contains(&entry.to_string()),
            "missing {entry}: {names:?}"
        );
    }
    assert!(
        names.iter().all(|name| name.starts_with("folders.zip/")),
        "every entry is rooted at the archive segment: {names:?}"
    );
    assert_eq!(
        zip_text(&body, "folders.zip/.hidden/secret.md"),
        "# Hidden dir secret\n"
    );
    assert_eq!(zip_text(&body, "folders.zip/.env"), "SECRET=dotenv-value\n");
    assert_eq!(zip_text(&body, "folders.zip/docs/sub/b.md"), "# Nested B\n");

    // Virtual directory: archives only its own cache subtree, never the real
    // /docs/ directory with the same name, and keeps the folder prefix.
    let (status, headers, body) = get(&router, "/folders.zip/docs/?download=zip").await;
    assert_eq!(status, StatusCode::OK);
    assert!(header(&headers, "content-disposition").contains("filename=\"docs.zip\""));
    let names = zip_names(&body);
    for entry in [
        "docs/",
        "docs/a.md",
        "docs/pic.png",
        "docs/sub/",
        "docs/sub/b.md",
    ] {
        assert!(
            names.contains(&entry.to_string()),
            "missing {entry}: {names:?}"
        );
    }
    for absent in [
        "real-only.md",
        "docs/real-only.md",
        "root.txt",
        "docs/sub-link",
    ] {
        assert!(
            !names
                .iter()
                .any(|name| name.ends_with(absent) || name == absent),
            "cache subtree leaked {absent}: {names:?}"
        );
    }
    assert!(
        names.iter().all(|name| name.starts_with("docs/")),
        "{names:?}"
    );

    for (uri, prefix, expected) in [
        (
            "/folders.zip/docs/sub/?download=zip",
            "sub/",
            vec!["sub/", "sub/b.md"],
        ),
        ("/folders.zip/empty/?download=zip", "empty/", vec!["empty/"]),
        (
            "/nested.zip/inner.zip/docs/?download=zip",
            "docs/",
            vec!["docs/", "docs/a.md", "docs/pic.png", "docs/sub/b.md"],
        ),
    ] {
        let (status, headers, body) = get(&router, uri).await;
        assert_eq!(status, StatusCode::OK, "{uri}");
        assert!(
            header(&headers, "content-disposition").contains(&format!(
                "filename=\"{}.zip\"",
                prefix.trim_end_matches('/')
            )),
            "{uri}: {}",
            header(&headers, "content-disposition")
        );
        let names = zip_names(&body);
        for entry in expected {
            assert!(
                names.contains(&entry.to_string()),
                "{uri} missing {entry}: {names:?}"
            );
        }
        assert!(
            names.iter().all(|name| name.starts_with(prefix)),
            "{uri}: {names:?}"
        );
    }

    // Single-file download stays an attachment with the entry basename.
    let (status, headers, body) = get(&router, "/folders.zip/docs/a.md?download=1").await;
    assert_eq!(status, StatusCode::OK);
    assert!(header(&headers, "content-disposition").contains("filename=\"a.md\""));
    assert_eq!(String::from_utf8(body).unwrap(), "# Docs A\n");

    // Folder zip skips cache symlinks but includes materialized hardlinks as
    // regular files (see ARC-04 for the containment rule).
    let (status, _, body) = get(&router, "/trusted-links.tar.gz/?download=zip").await;
    assert_eq!(status, StatusCode::OK);
    let names = zip_names(&body);
    assert!(
        names.contains(&"trusted-links.tar.gz/hard-copy.md".to_string()),
        "{names:?}"
    );
    for absent in [
        "trusted-links.tar.gz/host-link",
        "trusted-links.tar.gz/alias.md",
        "trusted-links.tar.gz/docs/sub-link",
    ] {
        assert!(
            !names.contains(&absent.to_string()),
            "symlink {absent}: {names:?}"
        );
    }
}

#[tokio::test]
async fn folder_zip_tokens_are_single_use_bound_and_share_the_pool() {
    let root = fixture_root("ARC-06");
    let router = app(state(&root));

    let (status, headers, body) =
        get_doc(&router, "/folders.zip/docs/?download=zip&prepare=1").await;
    assert_eq!(status, StatusCode::OK);
    assert!(header(&headers, "content-type").starts_with("application/json"));
    let prepared: serde_json::Value = serde_json::from_str(&body).unwrap();
    assert_eq!(prepared["name"], "docs.zip");
    let token = prepared["token"].as_str().unwrap().to_string();
    assert!(!token.is_empty());

    // Bound to the exact directory spelling; mismatches do not burn the token.
    for uri in [
        format!("/folders.zip/?download=zip&token={token}"),
        format!("/folders.zip/docs/sub/?download=zip&token={token}"),
        format!("/docs/?download=zip&token={token}"),
        format!("/nested.zip/inner.zip/docs/?download=zip&token={token}"),
    ] {
        let (status, _, html) = get_doc(&router, &uri).await;
        assert_eq!(status, StatusCode::GONE, "{uri}");
        assert!(html.contains("下载链接已失效"), "{uri}: {html}");
    }
    let (status, headers, body) = get(
        &router,
        &format!("/folders.zip/docs/?download=zip&token={token}"),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(header(&headers, "content-disposition").contains("docs.zip"));
    assert!(body.starts_with(b"PK"));
    let (status, _, _) = get(
        &router,
        &format!("/folders.zip/docs/?download=zip&token={token}"),
    )
    .await;
    assert_eq!(status, StatusCode::GONE, "token is single use");
    let (status, _, _) = get(&router, "/folders.zip/docs/?download=zip&token=deadbeef").await;
    assert_eq!(status, StatusCode::GONE, "unknown token is gone");

    // prepare=1 takes precedence over a token and mints a fresh one.
    let second = get_doc(
        &router,
        &format!("/folders.zip/docs/?download=zip&prepare=1&token={token}"),
    )
    .await;
    assert_eq!(second.0, StatusCode::OK);
    let second_json: serde_json::Value = serde_json::from_str(&second.2).unwrap();
    assert_ne!(second_json["token"], token);

    // Real directories use the same flow and tokens stay bound to their rel.
    let (status, _, body) = get_doc(&router, "/docs/?download=zip&prepare=1").await;
    assert_eq!(status, StatusCode::OK);
    let real: serde_json::Value = serde_json::from_str(&body).unwrap();
    assert_eq!(real["name"], "docs.zip");
    let real_token = real["token"].as_str().unwrap();
    let (status, _, _) = get(
        &router,
        &format!("/folders.zip/docs/?download=zip&token={real_token}"),
    )
    .await;
    assert_eq!(status, StatusCode::GONE);
    let (status, _, body) = get(&router, &format!("/docs/?download=zip&token={real_token}")).await;
    assert_eq!(status, StatusCode::OK);
    let names = zip_names(&body);
    assert!(
        names.contains(&"docs/real-only.md".to_string()),
        "{names:?}"
    );

    // Offline packages and folder zips share one 8-entry token pool: minting
    // eight folder-zip tokens evicts the earlier offline token.
    let (status, _, body) =
        get_doc(&router, "/sample.zip/docs/a.md?__mirador=offline&prepare=1").await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let offline: serde_json::Value = serde_json::from_str(&body).unwrap();
    let offline_token = offline["token"].as_str().unwrap().to_string();
    let mut folder_tokens = Vec::new();
    for _ in 0..8 {
        let (status, _, body) = get_doc(&router, "/folders.zip/docs/?download=zip&prepare=1").await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let value: serde_json::Value = serde_json::from_str(&body).unwrap();
        folder_tokens.push(value["token"].as_str().unwrap().to_string());
    }
    let (status, _, html) = get_doc(
        &router,
        &format!("/sample.zip/docs/a.md?__mirador=offline&token={offline_token}"),
    )
    .await;
    assert_eq!(
        status,
        StatusCode::GONE,
        "shared pool evicted the offline token: {html}"
    );
    assert!(html.contains("下载链接已失效"), "{html}");
    // The oldest folder token is still inside the 8-entry window.
    let (status, _, _) = get(
        &router,
        &format!("/folders.zip/docs/?download=zip&token={}", folder_tokens[0]),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
}

#[tokio::test]
async fn folder_zip_size_limit_and_virtual_path_errors() {
    let root = fixture_root("ARC-06");
    let mut limited_state = state(&root);
    limited_state.limits.folder_zip.max_bytes = 1;
    let limited = app(limited_state);

    // Direct download: 413 error page; prepare: 413 JSON.
    let (status, _, html) = get_doc(&limited, "/folders.zip/docs/?download=zip").await;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
    assert!(html.contains("文件夹过大，无法打包下载"), "{html}");
    let (status, headers, body) =
        get_doc(&limited, "/folders.zip/docs/?download=zip&prepare=1").await;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
    assert!(header(&headers, "content-type").starts_with("application/json"));
    let value: serde_json::Value = serde_json::from_str(&body).unwrap();
    assert_eq!(value["error"], "文件夹过大，无法打包下载");
    // Real directories hit the same limit.
    let (status, _, _) = get_doc(&limited, "/docs/?download=zip").await;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);

    let router = app(state(&root));
    let (status, _, html) = get_doc(&router, "/folders.zip/nope/?download=zip").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert!(html.contains("压缩包中没有这个条目"), "{html}");
    for uri in [
        "/folders.zip/docs/../?download=zip",
        "/folders.zip/docs/%2e%2e/?download=zip",
        "/folders.zip/docs/..%2F..%2Fsecret?download=zip",
        "/folders.zip/docs/%2e%2e/?download=zip&prepare=1",
    ] {
        let (status, _, html) = get_doc(&router, uri).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{uri}");
        assert!(html.contains("压缩包路径不正确"), "{uri}: {html}");
    }
}

#[tokio::test]
async fn archive_empty_state_breadcrumbs_and_notices_stay_shared_with_directories() {
    let root = fixture_root("ARC-06");
    let router = app(state(&root));

    // Empty virtual directory reuses the shared direction-A empty state.
    let (status, _, html) = get_doc(&router, "/folders.zip/empty/").await;
    assert_eq!(status, StatusCode::OK);
    for needle in [
        "class=\"empty-state empty-a\"",
        "data-empty-kind=\"empty\"",
        "data-empty-state=\"deep\"",
        "<h1 id=\"empty-title\">此目录为空</h1>",
        "<p class=\"empty-desc\">暂无文件或子目录。</p>",
        "data-empty-action=\"parent\"",
        "href=\"/folders.zip/\"",
        "data-empty-action=\"home\"",
        "href=\"/\"",
        "data-loading-scene=\"extract\"",
    ] {
        assert!(
            html.contains(needle),
            "empty state missing {needle}: {html}"
        );
    }
    assert!(!html.contains("data-empty-root"), "{html}");
    assert!(
        !html.contains("data-empty-action=\"archive-root\""),
        "{html}"
    );
    assert!(!html.contains("class=\"dir-list\""), "{html}");
    assert!(html.contains("href=\"/folders.zip?download=1\""), "{html}");
    assert!(
        html.contains("<span class=\"current\">empty</span>"),
        "{html}"
    );

    // Breadcrumbs carry every real/virtual ancestor for a deep nested entry.
    let (_, _, html) = get_doc(&router, "/nested.zip/inner.zip/docs/sub/b.md").await;
    for crumb in [
        "href=\"/\"",
        "href=\"/nested.zip/\"",
        "href=\"/nested.zip/inner.zip/\"",
        "href=\"/nested.zip/inner.zip/docs/\"",
        "href=\"/nested.zip/inner.zip/docs/sub/\"",
        "<span class=\"current\">b.md</span>",
    ] {
        assert!(html.contains(crumb), "missing crumb {crumb}: {html}");
    }
    assert!(html.contains("Nested B"), "{html}");

    // Notices merge into a single top-right marker: out-of-root links and
    // specials are counted in one skip notice and there is no link hint.
    let (_, _, html) = get_doc(&router, "/trusted-links.tar.gz/").await;
    assert!(html.contains("data-archive-notices"), "{html}");
    // Windows cannot materialize the in-root symlinks, so they are counted too.
    let expected_notice = if cfg!(windows) {
        "已跳过 8 个无法处理的文件（链接文件 5、特殊文件 3）；其余内容可正常预览。"
    } else {
        "已跳过 5 个无法处理的文件（链接文件 2、特殊文件 3）；其余内容可正常预览。"
    };
    assert!(html.contains(expected_notice), "{html}");
    assert!(!html.contains("archive-link-notice"), "{html}");
    assert!(
        html.contains("archive-notices-count\" aria-hidden=\"true\">1<"),
        "{html}"
    );
    let (_, _, html) = get_doc(&router, "/sample.zip/").await;
    assert!(
        !html.contains("data-archive-notices"),
        "clean archive stays silent: {html}"
    );
    assert!(!html.contains("archive-notice"), "{html}");
}

#[tokio::test]
async fn archive_export_and_offline_package_include_entries_documents_and_assets() {
    let root = fixture_root("ARC-06");
    let router = app(state(&root));

    // `?__mirador=export` renders the archive entry as a Markdown page.
    let (status, _, html) = get_doc(&router, "/sample.zip/docs/a.md?__mirador=export").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("<article"), "{html}");
    assert!(html.contains("Archive A"), "{html}");
    assert!(!html.contains("class=\"source-wrap\""), "{html}");
    let (status, _, _) = get_doc(&router, "/sample.zip/docs/page.html?__mirador=export").await;
    assert_eq!(
        status,
        StatusCode::NOT_FOUND,
        "non-Markdown export stays 404"
    );

    // offline without prepare: 400 JSON.
    let (status, headers, body) = get_doc(&router, "/sample.zip/docs/a.md?__mirador=offline").await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert!(header(&headers, "content-type").starts_with("application/json"));
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&body).unwrap()["error"],
        "缺少 prepare 参数"
    );

    // prepare builds the package from the archive extraction tree: the entry
    // becomes index.html, its relative image keeps the extraction-root path,
    // and the virtual rel still names the download.
    let (status, headers, body) =
        get_doc(&router, "/sample.zip/docs/a.md?__mirador=offline&prepare=1").await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert!(header(&headers, "content-type").starts_with("application/json"));
    let prepared: serde_json::Value = serde_json::from_str(&body).unwrap();
    assert_eq!(prepared["name"], "a.zip");
    assert_eq!(prepared["files"], 4, "{body}");
    assert!(prepared["size"].as_u64().unwrap() > 0);
    let token = prepared["token"].as_str().unwrap().to_string();

    let (status, headers, body) = get(
        &router,
        &format!("/sample.zip/docs/a.md?__mirador=offline&token={token}"),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header(&headers, "content-type"), "application/zip");
    assert!(header(&headers, "content-disposition").contains("filename=\"a.zip\""));
    let mut names = zip_names(&body);
    names.sort();
    assert_eq!(
        names,
        vec![
            "_mirador/highlight.min.js".to_string(),
            "_mirador/offline.css".to_string(),
            "docs/pic.png".to_string(),
            "index.html".to_string(),
        ],
        "archive package contains the entry page and its referenced image"
    );
    let actual = zip_names(&body);
    assert_eq!(
        actual.len(),
        names.len(),
        "no duplicate ZIP entries: {actual:?}"
    );
    let ignored_entries = [
        "docs/a.md",
        "docs/page.html",
        "docs/style.css",
        "inner.zip",
        "docs/real-only.md",
    ];
    assert!(
        ignored_entries
            .iter()
            .all(|ignored| !names.iter().any(|name| name == ignored)),
        "unreferenced archive entries stay out: {names:?}"
    );
    let index = zip_text(&body, "index.html");
    assert!(index.contains("Archive A"), "{index}");
    assert!(index.contains("src=\"docs/pic.png\""), "{index}");
    assert!(
        index.contains("<link rel=\"stylesheet\" href=\"_mirador/offline.css\">")
            && index.contains("<script src=\"_mirador/highlight.min.js\"></script>"),
        "{index}"
    );
    let css = zip_text(&body, "_mirador/offline.css");
    assert!(css.contains("@font-face"), "offline CSS is the real asset");
    assert!(
        prepared["files"].as_u64().unwrap() as usize == actual.len(),
        "prepare files count equals the actual entry count"
    );
    let (status, _, _) = get(
        &router,
        &format!("/sample.zip/docs/a.md?__mirador=offline&token={token}"),
    )
    .await;
    assert_eq!(status, StatusCode::GONE, "offline token is single use");

    // Nested archives use the innermost extraction tree as the package root:
    // the entry relative to that tree is docs/a.md, whose linked docs and image
    // come from the same inner tree.
    let (status, _, body) = get_doc(
        &router,
        "/nested.zip/inner.zip/docs/a.md?__mirador=offline&prepare=1",
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let nested_prepared: serde_json::Value = serde_json::from_str(&body).unwrap();
    assert_eq!(nested_prepared["name"], "a.zip");
    assert_eq!(nested_prepared["files"], 5, "{body}");
    let nested_token = nested_prepared["token"].as_str().unwrap().to_string();
    let (status, _, body) = get(
        &router,
        &format!("/nested.zip/inner.zip/docs/a.md?__mirador=offline&token={nested_token}"),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let mut names = zip_names(&body);
    names.sort();
    assert_eq!(
        names,
        vec![
            "_mirador/highlight.min.js".to_string(),
            "_mirador/offline.css".to_string(),
            "docs/pic.png".to_string(),
            "docs/sub/b.md.html".to_string(),
            "index.html".to_string(),
        ],
        "nested package follows the entry's linked Markdown and image"
    );
    let index = zip_text(&body, "index.html");
    assert!(index.contains("Nested A"), "{index}");
    assert!(index.contains("href=\"docs/sub/b.md.html\""), "{index}");
    assert!(index.contains("src=\"docs/pic.png\""), "{index}");
    assert!(
        zip_text(&body, "docs/sub/b.md.html").contains("Nested B"),
        "linked nested document is rendered into the package"
    );
    assert!(
        names
            .iter()
            .all(|name| name != "outer.md" && name != "note.md" && name != "page.html"),
        "unreferenced inner/outer entries stay out: {names:?}"
    );
    let (status, _, _) = get(
        &router,
        &format!("/nested.zip/inner.zip/docs/a.md?__mirador=offline&token={nested_token}"),
    )
    .await;
    assert_eq!(
        status,
        StatusCode::GONE,
        "nested offline token is single use"
    );
}

#[test]
fn archive_kind_is_not_used_as_a_reader_for_epub_or_containers() {
    // The display label stays the container extension; the server has no
    // dedicated reader/executor branch (asserted through HTTP in ARC-01).
    assert_eq!(
        ArchiveKind::Zip.label_for(std::path::Path::new("sample.epub")),
        "EPUB"
    );
    assert_eq!(
        ArchiveKind::Zip.label_for(std::path::Path::new("sample.apk")),
        "APK"
    );
}
