//! BRW-05: folder zip streaming, prepare/token flow, limits and archive folders.

use crate::common::*;
use axum::http::{Method, StatusCode};
use mirador::test_support::limits::{FolderZipLimits, Limits};

fn zip_fixture() -> Fixture {
    let fixture = Fixture::new("root");
    fixture.write("docs/a.md", "# A\n");
    fixture.write("docs/sub/b.md", "# Nested B\n");
    fixture.write("docs/.hidden", "secret\n");
    fixture.write("docs/.hidden-dir/h.md", "# hidden\n");
    fixture.write("docs/node_modules/pkg/index.js", "module.exports = 1;\n");
    fixture.write("docs/.git/config", "[core]\n");
    fixture.mkdir("docs/empty");
    fixture.write("中文 目录/文件.md", "# 中文\n");
    fixture.mkdir("void");
    fixture.write("root.txt", "root file\n");
    fixture.write(".env", "MODE=test\n");
    fixture.write("offline.md", "offline body\n\n[other](docs/a.md)\n");
    #[cfg(unix)]
    {
        fixture.symlink("a.md", "docs/link-file");
        fixture.symlink("sub", "docs/link-dir");
        let fifo = fixture.path("docs/pipe.fifo");
        let c_path = std::ffi::CString::new(fifo.to_string_lossy().as_bytes()).unwrap();
        assert_eq!(
            unsafe { libc::mkfifo(c_path.as_ptr(), 0o600) },
            0,
            "mkfifo must create the special file at {}",
            fifo.display()
        );
    }
    fixture
}

fn limits_with(max_bytes: u64) -> Limits {
    Limits {
        folder_zip: FolderZipLimits { max_bytes },
        ..Limits::default()
    }
}

#[tokio::test]
async fn folder_zip_streams_hidden_real_content_and_skips_links_and_special_files() {
    let fixture = zip_fixture();
    let app = router(app_state(fixture.root()));

    let reply = call(&app, Method::GET, "/docs/?download=zip").await;
    assert_eq!(reply.status, StatusCode::OK);
    assert_eq!(reply.content_type(), "application/zip");
    assert_eq!(reply.header("cache-control"), "no-store");
    assert_eq!(reply.header("x-content-type-options"), "nosniff");
    assert!(
        reply
            .disposition()
            .contains("attachment; filename=\"docs.zip\"; filename*=UTF-8''docs%2Ezip"),
        "{}",
        reply.disposition()
    );
    assert!(reply.body.starts_with(b"PK"), "zip magic");
    let names = zip_names(&reply.body);
    for expected in [
        "docs/",
        "docs/a.md",
        "docs/sub/",
        "docs/sub/b.md",
        "docs/.hidden",
        "docs/.hidden-dir/",
        "docs/.hidden-dir/h.md",
        "docs/node_modules/",
        "docs/node_modules/pkg/index.js",
        "docs/.git/",
        "docs/.git/config",
        "docs/empty/",
    ] {
        assert!(
            names.iter().any(|name| name == expected),
            "missing {expected}: {names:?}"
        );
    }
    for forbidden in [
        "docs/link-file",
        "docs/link-dir",
        "docs/link-dir/",
        "docs/link-dir/b.md",
        "docs/pipe.fifo",
    ] {
        assert!(
            !names.iter().any(|name| name == forbidden),
            "unexpected {forbidden}: {names:?}"
        );
    }
    assert!(
        names.iter().all(|name| name.starts_with("docs/")),
        "{names:?}"
    );
    assert!(
        names
            .iter()
            .all(|name| !name.contains("..") && !name.starts_with('/')),
        "{names:?}"
    );
    // Real file contents are included, hidden or not.
    assert_eq!(zip_text(&reply.body, "docs/a.md"), "# A\n");
    assert_eq!(zip_text(&reply.body, "docs/.hidden"), "secret\n");
    assert_eq!(zip_text(&reply.body, "docs/.git/config"), "[core]\n");

    // Root zip uses the root directory name as the top-level prefix.
    let root_zip = call(&app, Method::GET, "/?download=zip").await;
    assert_eq!(root_zip.status, StatusCode::OK);
    assert!(
        root_zip.disposition().contains("filename=\"root.zip\""),
        "{}",
        root_zip.disposition()
    );
    let root_names = zip_names(&root_zip.body);
    assert!(
        root_names.iter().all(|name| name.starts_with("root/")),
        "{root_names:?}"
    );
    assert!(
        root_names.iter().any(|name| name == "root/.env"),
        "{root_names:?}"
    );
    assert!(
        root_names.iter().any(|name| name == "root/docs/.hidden"),
        "{root_names:?}"
    );
    assert!(
        root_names.iter().any(|name| name == "root/root.txt"),
        "{root_names:?}"
    );

    // An empty folder still contains its own top-level directory entry.
    let empty = call(&app, Method::GET, "/void/?download=zip").await;
    assert_eq!(empty.status, StatusCode::OK);
    assert_eq!(zip_names(&empty.body), ["void/"]);
    assert!(
        empty.disposition().contains("void.zip"),
        "{}",
        empty.disposition()
    );
}

#[tokio::test]
async fn folder_zip_filename_sanitizes_unicode_and_header_metacharacters() {
    let fixture = Fixture::new("root");
    fixture.write("中文 目录/文件.md", "# 中文\n");
    #[cfg(unix)]
    fixture.write("q\"x;y/z.txt", "z\n");
    let app = router(app_state(fixture.root()));

    let chinese = call(
        &app,
        Method::GET,
        &format!("/{}/?download=zip", url_segment("中文 目录")),
    )
    .await;
    assert_eq!(chinese.status, StatusCode::OK);
    let disposition = chinese.disposition();
    assert!(
        disposition.contains("filename=\"__ __.zip\""),
        "{disposition}"
    );
    assert!(
        disposition.contains("filename*=UTF-8''%E4%B8%AD%E6%96%87%20%E7%9B%AE%E5%BD%95%2Ezip"),
        "{disposition}"
    );
    let names = zip_names(&chinese.body);
    assert!(
        names.iter().any(|name| name == "中文 目录/文件.md"),
        "{names:?}"
    );

    #[cfg(unix)]
    {
        let quoted = call(
            &app,
            Method::GET,
            &format!("/{}/?download=zip", url_segment("q\"x;y")),
        )
        .await;
        assert_eq!(quoted.status, StatusCode::OK);
        let disposition = quoted.disposition();
        assert!(
            !disposition.contains('\r') && !disposition.contains('\n'),
            "{disposition}"
        );
        assert!(
            disposition.contains("filename=\"q_x_y.zip\""),
            "{disposition}"
        );
        assert!(
            disposition.contains("filename*=UTF-8''q%22x%3By%2Ezip"),
            "{disposition}"
        );
    }
}

#[tokio::test]
async fn prepare_token_is_single_use_and_bound_to_the_normalized_folder() {
    let fixture = zip_fixture();
    let app = router(app_state(fixture.root()));

    let prepared = call(&app, Method::GET, "/docs/?download=zip&prepare=1").await;
    assert_eq!(prepared.status, StatusCode::OK);
    assert!(prepared.content_type().starts_with("application/json"));
    assert_eq!(prepared.header("cache-control"), "no-store");
    let json = prepared.json();
    assert_eq!(json["name"], "docs.zip");
    let token = json["token"].as_str().expect("token").to_string();
    assert!(token.len() >= 16, "{token}");

    // A token used on a different folder is rejected without being consumed.
    let wrong = call(&app, Method::GET, &format!("/?download=zip&token={token}")).await;
    assert_eq!(wrong.status, StatusCode::GONE);
    assert_eq!(wrong.content_type(), "text/plain; charset=utf-8");
    assert!(
        wrong.text().contains("下载链接已失效，请重新点击下载"),
        "{}",
        wrong.text()
    );
    assert!(wrong.header("cache-control") == "no-store");

    let right = call(
        &app,
        Method::GET,
        &format!("/docs/?download=zip&token={token}"),
    )
    .await;
    assert_eq!(right.status, StatusCode::OK);
    assert_eq!(right.content_type(), "application/zip");
    assert!(right.body.starts_with(b"PK"));
    assert!(
        right.disposition().contains("docs.zip"),
        "{}",
        right.disposition()
    );
    assert!(
        zip_names(&right.body)
            .iter()
            .any(|name| name == "docs/a.md")
    );
    // Single use: the matching request consumed the token.
    let reuse = call(
        &app,
        Method::GET,
        &format!("/docs/?download=zip&token={token}"),
    )
    .await;
    assert_eq!(reuse.status, StatusCode::GONE);

    // Any `prepare` key (not only =1) prepares; a prepared token is not a download.
    let prepare_zero = call(&app, Method::GET, "/docs/?download=zip&prepare=0").await;
    assert_eq!(prepare_zero.status, StatusCode::OK);
    assert!(prepare_zero.json()["token"].is_string());
    assert_eq!(
        call(&app, Method::GET, "/docs/?download=zip&token=bogus")
            .await
            .status,
        StatusCode::GONE
    );
}

#[tokio::test]
async fn token_binding_uses_the_normalized_relative_folder() {
    let fixture = zip_fixture();
    let app = router(app_state(fixture.root()));
    let prepared = call(&app, Method::GET, "/docs/../?download=zip&prepare=1").await;
    assert_eq!(prepared.status, StatusCode::OK);
    let json = prepared.json();
    assert_eq!(json["name"], "root.zip");
    let token = json["token"].as_str().unwrap();
    // Both spellings normalize to the root folder; a token minted for it matches "/".
    let root_download = call(&app, Method::GET, &format!("/?download=zip&token={token}")).await;
    assert_eq!(root_download.status, StatusCode::OK);
    assert!(root_download.body.starts_with(b"PK"));
}

#[tokio::test]
async fn tokens_share_one_pool_with_offline_packages_and_cap_at_eight() {
    let fixture = zip_fixture();
    let app = router(app_state(fixture.root()));
    let mut tokens = Vec::new();
    for _ in 0..8 {
        let prepared = call(&app, Method::GET, "/docs/?download=zip&prepare=1").await;
        assert_eq!(prepared.status, StatusCode::OK);
        tokens.push(prepared.json()["token"].as_str().unwrap().to_string());
    }
    // Offline packages use the same zip token pool; the 9th token evicts the oldest.
    let offline = call(&app, Method::GET, "/offline.md?__mirador=offline&prepare=1").await;
    assert_eq!(offline.status, StatusCode::OK);
    let offline_json = offline.json();
    assert_eq!(offline_json["name"], "offline.zip");
    let offline_token = offline_json["token"].as_str().unwrap().to_string();

    let oldest = call(
        &app,
        Method::GET,
        &format!("/docs/?download=zip&token={}", tokens[0]),
    )
    .await;
    assert_eq!(
        oldest.status,
        StatusCode::GONE,
        "oldest folder token must be evicted"
    );
    let newest_folder = call(
        &app,
        Method::GET,
        &format!("/docs/?download=zip&token={}", tokens[7]),
    )
    .await;
    assert_eq!(newest_folder.status, StatusCode::OK);
    assert!(newest_folder.body.starts_with(b"PK"));
    let offline_download = call(
        &app,
        Method::GET,
        &format!("/offline.md?__mirador=offline&token={offline_token}"),
    )
    .await;
    assert_eq!(offline_download.status, StatusCode::OK);
    assert!(offline_download.body.starts_with(b"PK"));
    assert!(
        offline_download.disposition().contains("offline.zip"),
        "{}",
        offline_download.disposition()
    );
}

#[tokio::test]
async fn folder_zip_limits_bound_single_package_and_total_token_bytes() {
    let fixture = zip_fixture();
    let probe = router(app_state(fixture.root()));
    let sample = call(&probe, Method::GET, "/docs/?download=zip").await;
    assert_eq!(sample.status, StatusCode::OK);
    let zip_size = sample.body.len() as u64;
    assert!(zip_size > 20, "zip too small: {zip_size}");

    // Single package above the cap: direct 413 page, prepare 413 JSON.
    let tight = router(with_limits(
        fixture.root(),
        limits_with(zip_size.saturating_sub(1).max(1)),
    ));
    let direct = call(&tight, Method::GET, "/docs/?download=zip").await;
    assert_eq!(direct.status, StatusCode::PAYLOAD_TOO_LARGE);
    assert!(
        direct.text().contains("文件夹过大，无法打包下载"),
        "{}",
        direct.text()
    );
    let prepared = call(&tight, Method::GET, "/docs/?download=zip&prepare=1").await;
    assert_eq!(prepared.status, StatusCode::PAYLOAD_TOO_LARGE);
    assert!(prepared.content_type().starts_with("application/json"));
    assert_eq!(prepared.json()["error"], "文件夹过大，无法打包下载");

    // Total token size: each zip fits alone, but two exceed the shared cap.
    let permissive = zip_size + zip_size / 2 + 10;
    let pooled = router(with_limits(fixture.root(), limits_with(permissive)));
    let first = call(&pooled, Method::GET, "/docs/?download=zip&prepare=1").await;
    assert_eq!(first.status, StatusCode::OK);
    let first_token = first.json()["token"].as_str().unwrap().to_string();
    let second = call(&pooled, Method::GET, "/docs/?download=zip&prepare=1").await;
    assert_eq!(second.status, StatusCode::OK);
    let second_token = second.json()["token"].as_str().unwrap().to_string();
    let first_after = call(
        &pooled,
        Method::GET,
        &format!("/docs/?download=zip&token={first_token}"),
    )
    .await;
    assert_eq!(first_after.status, StatusCode::GONE);
    let second_after = call(
        &pooled,
        Method::GET,
        &format!("/docs/?download=zip&token={second_token}"),
    )
    .await;
    assert_eq!(second_after.status, StatusCode::OK);
}

#[tokio::test]
async fn head_prepare_is_405_and_head_token_consumes_the_token() {
    let fixture = zip_fixture();
    let app = router(app_state(fixture.root()));

    let head_prepare = call(&app, Method::HEAD, "/docs/?download=zip&prepare=1").await;
    assert_eq!(head_prepare.status, StatusCode::METHOD_NOT_ALLOWED);
    assert_eq!(head_prepare.content_type(), "text/plain; charset=utf-8");
    assert!(head_prepare.body.is_empty());
    assert_eq!(head_prepare.header("content-length"), "18");

    let prepared = call(&app, Method::GET, "/docs/?download=zip&prepare=1").await;
    let token = prepared.json()["token"].as_str().unwrap().to_string();
    let head_token = call(
        &app,
        Method::HEAD,
        &format!("/docs/?download=zip&token={token}"),
    )
    .await;
    assert_eq!(head_token.status, StatusCode::OK);
    assert_eq!(head_token.content_type(), "application/zip");
    assert!(head_token.body.is_empty());
    assert!(head_token.header("content-length").parse::<u64>().unwrap() > 0);
    assert!(head_token.disposition().contains("docs.zip"));
    let after_head = call(
        &app,
        Method::GET,
        &format!("/docs/?download=zip&token={token}"),
    )
    .await;
    assert_eq!(
        after_head.status,
        StatusCode::GONE,
        "HEAD consumed the one-time token"
    );

    // A direct HEAD builds the zip, reports its headers and discards the body; a
    // later GET still builds a fresh archive.
    let direct_head = call(&app, Method::HEAD, "/docs/?download=zip").await;
    assert_eq!(direct_head.status, StatusCode::OK);
    assert_eq!(direct_head.content_type(), "application/zip");
    assert!(direct_head.body.is_empty());
    assert!(direct_head.header("content-length").parse::<u64>().unwrap() > 0);
    let later = call(&app, Method::GET, "/docs/?download=zip").await;
    assert_eq!(later.status, StatusCode::OK);
    assert!(later.body.starts_with(b"PK"));
}

#[tokio::test]
async fn folder_zip_and_archive_preview_are_always_available() {
    let fixture = zip_fixture();
    write_zip(
        &fixture.path("bundle.zip"),
        &[("docs/a.md", b"# A\n"), ("root.txt", b"root\n")],
    );
    let app = router(app_state(fixture.root()));

    // Folder zips are always available: direct download and prepare both work.
    let zip = call(&app, Method::GET, "/docs/?download=zip").await;
    assert_eq!(zip.status, StatusCode::OK);
    assert_eq!(zip.content_type(), "application/zip");
    let prepared = call(&app, Method::GET, "/docs/?download=zip&prepare=1").await;
    assert_eq!(prepared.status, StatusCode::OK);
    assert!(
        prepared.json()["token"]
            .as_str()
            .is_some_and(|token| !token.is_empty()),
        "{}",
        prepared.text()
    );

    // Archives stay browsable and expose the same folder-zip action.
    let archive_root = nav_page(&app, "/bundle.zip/").await;
    assert_eq!(archive_root.status, StatusCode::OK);
    let archive_html = archive_root.text();
    assert!(
        archive_html.contains("data-name=\"docs\""),
        "{archive_html}"
    );
    let archive_zip = call(&app, Method::GET, "/bundle.zip/docs/?download=zip").await;
    assert_eq!(archive_zip.status, StatusCode::OK);
    assert_eq!(archive_zip.content_type(), "application/zip");

    let root = nav_page(&app, "/").await.text();
    assert!(root.contains("href=\"/docs/?download=zip\""), "{root}");
    assert!(root.contains("data-zip=\"1\""), "{root}");
    let archive = nav_page(&app, "/bundle.zip/").await;
    assert!(
        archive.text().contains("href=\"/bundle.zip?download=1\""),
        "{}",
        archive.text()
    );
}

#[tokio::test]
async fn archive_virtual_folders_zip_and_bind_tokens_to_the_virtual_path() {
    let fixture = Fixture::new("root");
    write_zip_with_dirs(
        &fixture.path("bundle.zip"),
        &["docs/", "docs/sub/", "docs/empty/"],
        &[
            ("docs/a.md", b"# Archive A\n"),
            ("docs/sub/b.md", b"# Archive B\n"),
            ("root.txt", b"root\n"),
        ],
    );
    let app = router(app_state(fixture.root()));

    // A virtual folder zip starts at the virtual directory, with its own top-level prefix.
    let docs = call(&app, Method::GET, "/bundle.zip/docs/?download=zip").await;
    assert_eq!(docs.status, StatusCode::OK);
    assert_eq!(docs.content_type(), "application/zip");
    assert!(
        docs.disposition().contains("docs.zip"),
        "{}",
        docs.disposition()
    );
    let names = zip_names(&docs.body);
    assert!(
        names.iter().all(|name| name.starts_with("docs/")),
        "{names:?}"
    );
    for expected in [
        "docs/",
        "docs/a.md",
        "docs/sub/",
        "docs/sub/b.md",
        "docs/empty/",
    ] {
        assert!(
            names.iter().any(|name| name == expected),
            "missing {expected}: {names:?}"
        );
    }
    assert!(
        !names.iter().any(|name| name.starts_with("root")),
        "{names:?}"
    );
    assert_eq!(zip_text(&docs.body, "docs/a.md"), "# Archive A\n");

    let nested = call(&app, Method::GET, "/bundle.zip/docs/sub/?download=zip").await;
    assert_eq!(nested.status, StatusCode::OK);
    assert!(
        nested.disposition().contains("sub.zip"),
        "{}",
        nested.disposition()
    );
    let nested_names = zip_names(&nested.body);
    assert!(
        nested_names.iter().all(|name| name.starts_with("sub/")),
        "{nested_names:?}"
    );
    assert!(
        nested_names.iter().any(|name| name == "sub/b.md"),
        "{nested_names:?}"
    );

    // The virtual archive root names its prefix after the archive path segment.
    let root_zip = call(&app, Method::GET, "/bundle.zip/?download=zip").await;
    assert_eq!(root_zip.status, StatusCode::OK);
    assert!(
        root_zip.disposition().contains("bundle.zip.zip"),
        "{}",
        root_zip.disposition()
    );
    let root_names = zip_names(&root_zip.body);
    assert!(
        root_names
            .iter()
            .all(|name| name.starts_with("bundle.zip/")),
        "{root_names:?}"
    );
    assert!(
        root_names.iter().any(|name| name == "bundle.zip/docs/a.md"),
        "{root_names:?}"
    );
    assert!(
        root_names.iter().any(|name| name == "bundle.zip/root.txt"),
        "{root_names:?}"
    );

    // prepare/token flow works for virtual folders and keeps the path binding.
    let prepared = call(
        &app,
        Method::GET,
        "/bundle.zip/docs/?download=zip&prepare=1",
    )
    .await;
    assert_eq!(prepared.status, StatusCode::OK);
    let json = prepared.json();
    assert_eq!(json["name"], "docs.zip");
    let token = json["token"].as_str().unwrap();
    let wrong_root = call(
        &app,
        Method::GET,
        &format!("/bundle.zip/?download=zip&token={token}"),
    )
    .await;
    assert_eq!(wrong_root.status, StatusCode::GONE);
    let wrong_sub = call(
        &app,
        Method::GET,
        &format!("/bundle.zip/docs/sub/?download=zip&token={token}"),
    )
    .await;
    assert_eq!(wrong_sub.status, StatusCode::GONE);
    let right = call(
        &app,
        Method::GET,
        &format!("/bundle.zip/docs/?download=zip&token={token}"),
    )
    .await;
    assert_eq!(right.status, StatusCode::OK);
    assert!(right.body.starts_with(b"PK"));
    assert_eq!(
        call(
            &app,
            Method::GET,
            &format!("/bundle.zip/docs/?download=zip&token={token}")
        )
        .await
        .status,
        StatusCode::GONE
    );

    // ?download=1 on the archive root still downloads the container itself;
    // on a virtual directory it only lists (folder zip needs ?download=zip).
    for uri in ["/bundle.zip?download=1", "/bundle.zip/?download=1"] {
        let container = call(&app, Method::GET, uri).await;
        assert_eq!(container.status, StatusCode::OK, "{uri}");
        assert_eq!(container.content_type(), "application/zip", "{uri}");
        assert!(container.body.starts_with(b"PK"), "{uri}");
        assert!(
            container.disposition().contains("filename=\"bundle.zip\""),
            "{uri}: {}",
            container.disposition()
        );
    }
    for uri in ["/bundle.zip/docs/?download=1", "/bundle.zip/docs/?zip=1"] {
        let listing = nav_page(&app, uri).await;
        assert_eq!(listing.status, StatusCode::OK, "{uri}");
        assert!(listing.content_type().starts_with("text/html"), "{uri}");
        assert!(listing.text().contains("class=\"dir-head\""), "{uri}");
        assert!(listing.text().contains("data-file=\"a.md\""), "{uri}");
    }
}

type SkippedPair = (String, String);
type SkippedPairList = Vec<SkippedPair>;

fn skipped_pairs(reply: &Reply) -> SkippedPairList {
    let json = reply.json();
    let skipped = json["skipped"]
        .as_array()
        .unwrap_or_else(|| panic!("missing skipped array: {}", reply.text()));
    skipped
        .iter()
        .map(|entry| {
            (
                entry["path"].as_str().expect("path").to_string(),
                entry["reason"].as_str().expect("reason").to_string(),
            )
        })
        .collect()
}

fn strings(pairs: &[(&str, &str)]) -> SkippedPairList {
    pairs
        .iter()
        .map(|(path, reason)| ((*path).to_string(), (*reason).to_string()))
        .collect()
}

/// Entries `build_dir_zip` skips in the shared fixture, relative to each folder.
fn fixture_skips() -> (SkippedPairList, SkippedPairList) {
    if cfg!(unix) {
        (
            strings(&[
                ("link-dir", "链接文件"),
                ("link-file", "链接文件"),
                ("pipe.fifo", "特殊文件"),
            ]),
            strings(&[
                ("docs/link-dir", "链接文件"),
                ("docs/link-file", "链接文件"),
                ("docs/pipe.fifo", "特殊文件"),
            ]),
        )
    } else {
        (Vec::new(), Vec::new())
    }
}

#[tokio::test]
async fn check_lists_skipped_paths_reasons_and_sorts_them_relative_to_the_folder() {
    let fixture = zip_fixture();
    let app = router(app_state(fixture.root()));
    let (docs_expected, root_expected) = fixture_skips();

    // Folder-level check: paths are relative to docs/, have no top-level
    // prefix, directory links have no trailing slash and no link is followed.
    let docs = call(&app, Method::GET, "/docs/?download=zip&check=1").await;
    assert_eq!(docs.status, StatusCode::OK);
    assert_eq!(docs.content_type(), "application/json; charset=utf-8");
    assert_eq!(docs.header("cache-control"), "no-store");
    assert_eq!(docs.header("x-content-type-options"), "nosniff");
    assert_eq!(skipped_pairs(&docs), docs_expected, "{}", docs.text());
    let mut sorted = docs_expected.clone();
    sorted.sort();
    assert_eq!(
        skipped_pairs(&docs),
        sorted,
        "skipped list must be sorted by path"
    );
    let docs_text = docs.text();
    assert!(!docs_text.contains("docs/"), "{docs_text}");
    assert!(!docs_text.contains("link-dir/"), "{docs_text}");
    assert!(!docs_text.contains("b.md"), "{docs_text}");
    assert!(
        docs_text.contains("\"reason\":\"链接文件\"") || !cfg!(unix),
        "{docs_text}"
    );
    assert!(
        docs_text.contains("\"reason\":\"特殊文件\"") || !cfg!(unix),
        "{docs_text}"
    );
    assert!(
        !docs_text.contains(&fixture.root().display().to_string()),
        "skipped list must not expose the host path: {docs_text}"
    );

    // Root-level check keeps the docs/ segment of the relative path.
    let root = call(&app, Method::GET, "/?download=zip&check=1").await;
    assert_eq!(root.status, StatusCode::OK);
    assert_eq!(skipped_pairs(&root), root_expected, "{}", root.text());
    assert!(
        root.text().starts_with("{\"skipped\":[") || !cfg!(unix),
        "{}",
        root.text()
    );
}

#[tokio::test]
async fn check_returns_empty_array_for_clean_folders_and_ignores_zip_limits() {
    let fixture = zip_fixture();
    let app = router(app_state(fixture.root()));

    // Clean folders (including an empty folder) report an empty array.
    for uri in [
        "/docs/sub/?download=zip&check=1",
        "/void/?download=zip&check=1",
    ] {
        let clean = call(&app, Method::GET, uri).await;
        assert_eq!(clean.status, StatusCode::OK, "{uri}");
        assert_eq!(
            clean.content_type(),
            "application/json; charset=utf-8",
            "{uri}"
        );
        assert_eq!(clean.text(), "{\"skipped\":[]}", "{uri}");
    }

    // Preflight never builds a zip, so the zip byte cap does not reject it.
    let tight = router(with_limits(fixture.root(), limits_with(1)));
    let (docs_expected, _) = fixture_skips();
    let check = call(&tight, Method::GET, "/docs/?download=zip&check=1").await;
    assert_eq!(check.status, StatusCode::OK);
    assert_eq!(skipped_pairs(&check), docs_expected);
    // The direct download and prepare paths still enforce the cap.
    assert_eq!(
        call(&tight, Method::GET, "/docs/?download=zip")
            .await
            .status,
        StatusCode::PAYLOAD_TOO_LARGE
    );
    let prepared = call(&tight, Method::GET, "/docs/?download=zip&prepare=1").await;
    assert_eq!(prepared.status, StatusCode::PAYLOAD_TOO_LARGE);
    assert_eq!(prepared.json()["error"], "文件夹过大，无法打包下载");
}

#[tokio::test]
async fn check_wins_over_prepare_and_token_and_head_check_is_405() {
    let fixture = zip_fixture();
    let app = router(app_state(fixture.root()));
    let (docs_expected, _) = fixture_skips();

    // check > prepare: a check response never mints a token.
    let both = call(&app, Method::GET, "/docs/?download=zip&check=1&prepare=1").await;
    assert_eq!(both.status, StatusCode::OK);
    assert_eq!(skipped_pairs(&both), docs_expected);
    assert!(both.json().get("token").is_none(), "{}", both.text());
    assert!(both.json().get("name").is_none(), "{}", both.text());

    // check > token: the key presence (even check=0) triggers the preflight
    // and a token passed alongside is ignored without being consumed.
    let prepared = call(&app, Method::GET, "/docs/?download=zip&prepare=1").await;
    let prepared_json = prepared.json();
    assert_eq!(prepared_json["name"], "docs.zip");
    assert!(prepared_json["token"].is_string());
    assert!(
        prepared_json.get("skipped").is_none(),
        "prepare must keep {{token,name}}: {}",
        prepared.text()
    );
    let token = prepared_json["token"].as_str().unwrap().to_string();
    let with_token = call(
        &app,
        Method::GET,
        &format!("/docs/?download=zip&check=0&token={token}"),
    )
    .await;
    assert_eq!(with_token.status, StatusCode::OK);
    assert_eq!(skipped_pairs(&with_token), docs_expected);
    let download = call(
        &app,
        Method::GET,
        &format!("/docs/?download=zip&token={token}"),
    )
    .await;
    assert_eq!(
        download.status,
        StatusCode::OK,
        "check must not consume the token"
    );
    assert!(download.body.starts_with(b"PK"));

    // HEAD + check is 405 with an empty body, like HEAD + prepare, even when a
    // prepare or token key is present; the token stays usable afterwards.
    let prepared = call(&app, Method::GET, "/docs/?download=zip&prepare=1").await;
    let token = prepared.json()["token"].as_str().unwrap().to_string();
    for uri in [
        "/docs/?download=zip&check=1".to_string(),
        "/docs/?download=zip&check=1&prepare=1".to_string(),
        format!("/docs/?download=zip&check=1&token={token}"),
    ] {
        let head = call(&app, Method::HEAD, &uri).await;
        assert_eq!(head.status, StatusCode::METHOD_NOT_ALLOWED, "{uri}");
        assert_eq!(head.content_type(), "text/plain; charset=utf-8", "{uri}");
        assert_eq!(head.header("content-length"), "18", "{uri}");
        assert!(head.body.is_empty(), "{uri}");
    }
    let after_head = call(
        &app,
        Method::GET,
        &format!("/docs/?download=zip&token={token}"),
    )
    .await;
    assert_eq!(after_head.status, StatusCode::OK);
    assert!(after_head.body.starts_with(b"PK"));

    // Direct download and direct HEAD keep their existing behaviour.
    let direct_head = call(&app, Method::HEAD, "/docs/?download=zip").await;
    assert_eq!(direct_head.status, StatusCode::OK);
    assert_eq!(direct_head.content_type(), "application/zip");
    assert!(direct_head.body.is_empty());
}

fn write_zip_with_links(
    path: &std::path::Path,
    dirs: &[&str],
    files: &[(&str, &[u8])],
    links: &[(&str, &str)],
) {
    let file = std::fs::File::create(path).expect("create zip");
    let mut writer = zip::ZipWriter::new(file);
    let options = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Stored)
        .unix_permissions(0o644);
    let dir_options = options.unix_permissions(0o755);
    for dir in dirs {
        writer.add_directory(*dir, dir_options).expect("zip dir");
    }
    for (name, data) in files {
        writer.start_file(*name, options).expect("zip file");
        std::io::Write::write_all(&mut writer, data).expect("zip write");
    }
    for (name, target) in links {
        writer
            .add_symlink(*name, *target, zip::write::SimpleFileOptions::default())
            .expect("zip symlink");
    }
    writer.finish().expect("zip finish");
}

#[tokio::test]
async fn check_lists_only_materialized_links_in_archive_virtual_folders() {
    let fixture = Fixture::new("root");
    // In-root links materialize in the extraction cache on Unix; the escaping
    // link is rejected during extraction and never reaches the folder scan.
    write_zip_with_links(
        &fixture.path("bundle.zip"),
        &["docs/", "docs/sub/"],
        &[("docs/a.md", b"# A\n"), ("docs/sub/b.md", b"# B\n")],
        &[
            ("docs/link-file", "a.md"),
            ("docs/link-dir", "sub"),
            ("docs/escape-link", "../../outside-secret"),
        ],
    );
    let app = router(app_state(fixture.root()));
    let expected_docs = if cfg!(unix) {
        strings(&[("link-dir", "链接文件"), ("link-file", "链接文件")])
    } else {
        Vec::new()
    };
    let expected_root = if cfg!(unix) {
        strings(&[
            ("docs/link-dir", "链接文件"),
            ("docs/link-file", "链接文件"),
        ])
    } else {
        Vec::new()
    };

    let docs = call(&app, Method::GET, "/bundle.zip/docs/?download=zip&check=1").await;
    assert_eq!(docs.status, StatusCode::OK);
    assert_eq!(docs.content_type(), "application/json; charset=utf-8");
    assert_eq!(skipped_pairs(&docs), expected_docs, "{}", docs.text());
    assert!(!docs.text().contains("bundle.zip"), "{}", docs.text());
    assert!(!docs.text().contains("docs/"), "{}", docs.text());
    assert!(!docs.text().contains("escape-link"), "{}", docs.text());

    let root = call(&app, Method::GET, "/bundle.zip/?download=zip&check=1").await;
    assert_eq!(root.status, StatusCode::OK);
    assert_eq!(skipped_pairs(&root), expected_root, "{}", root.text());
    assert!(!root.text().contains("bundle.zip/"), "{}", root.text());
    assert!(!root.text().contains("escape-link"), "{}", root.text());

    // A clean virtual folder reports no skipped entries on every platform.
    let sub = call(
        &app,
        Method::GET,
        "/bundle.zip/docs/sub/?download=zip&check=1",
    )
    .await;
    assert_eq!(sub.status, StatusCode::OK);
    assert_eq!(sub.text(), "{\"skipped\":[]}");

    // HEAD + check on a virtual folder is 405 as well.
    let head = call(&app, Method::HEAD, "/bundle.zip/docs/?download=zip&check=1").await;
    assert_eq!(head.status, StatusCode::METHOD_NOT_ALLOWED);
    assert!(head.body.is_empty());

    // The direct virtual folder zip still skips the same materialized links.
    let zip = call(&app, Method::GET, "/bundle.zip/docs/?download=zip").await;
    assert_eq!(zip.status, StatusCode::OK);
    let names = zip_names(&zip.body);
    assert!(names.iter().any(|name| name == "docs/a.md"), "{names:?}");
    for absent in ["docs/link-file", "docs/link-dir", "docs/escape-link"] {
        assert!(
            !names.iter().any(|name| name == absent),
            "unexpected {absent}: {names:?}"
        );
    }
}

#[cfg(unix)]
#[tokio::test]
async fn check_returns_500_json_on_traversal_error_without_leaking_paths() {
    use std::os::unix::fs::PermissionsExt;
    // Root bypasses directory permissions; the non-Unix branch cannot create
    // this read failure portably, so only non-root Unix exercises it here.
    if unsafe { libc::geteuid() } == 0 {
        return;
    }
    let fixture = zip_fixture();
    let locked = fixture.mkdir("docs/locked");
    fixture.write("docs/locked/inside.md", "# hidden\n");
    std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o000)).unwrap();
    let app = router(app_state(fixture.root()));
    let reply = call(&app, Method::GET, "/docs/?download=zip&check=1").await;
    let _ = std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o755));
    assert_eq!(reply.status, StatusCode::INTERNAL_SERVER_ERROR);
    assert_eq!(reply.content_type(), "application/json; charset=utf-8");
    assert_eq!(reply.header("cache-control"), "no-store");
    let json = reply.json();
    assert_eq!(json["error"], "无法压缩这个文件夹，请稍后重试");
    assert!(json.get("skipped").is_none(), "{}", reply.text());
    assert!(
        !reply.text().contains(&locked.display().to_string()),
        "traversal error must not expose the host path: {}",
        reply.text()
    );
    // The error is not disguised as a skipped entry; a later retry still works.
    std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o755)).unwrap();
    let retry = call(&app, Method::GET, "/docs/?download=zip&check=1").await;
    assert_eq!(retry.status, StatusCode::OK);
    assert!(
        !skipped_pairs(&retry)
            .iter()
            .any(|(path, _)| path == "locked")
    );
}
