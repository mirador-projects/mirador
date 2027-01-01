use super::support::*;

use axum::http::StatusCode;
use mirador::test_support::server::app;

#[tokio::test]
async fn resolve_path_normalizes_and_rejects_escapes() {
    let dir = path_root();
    let router = app(state(dir.path()));
    for (uri, needle) in [
        ("/sub/../doc.md", "path_doc_body"),
        ("/sub/./child.md", "path_child_body"),
        ("/deep/one/../one/two/leaf.md", "deep_leaf_body"),
        ("/./doc.md", "path_doc_body"),
    ] {
        let (status, _, body) = get_text(&router, uri).await;
        assert_eq!(status, StatusCode::OK, "{uri}");
        assert!(body.contains(needle), "{uri}: {body}");
    }
    for uri in [
        "/../doc.md",
        "/%2e%2e/doc.md",
        "/..%2F..%2Fetc%2Fpasswd",
        "/%2e%2e%2F%2e%2e%2Fetc%2Fpasswd",
        "/sub/../../etc/passwd",
    ] {
        let (status, _, body) = get_text(&router, uri).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{uri}");
        assert!(!body.contains("root:x:"), "{uri} leaked /etc/passwd");
    }
}

#[tokio::test]
async fn url_decoding_is_single_pass_and_file_urls_reject_trailing_slashes() {
    let dir = path_root();
    let router = app(state(dir.path()));
    for (uri, needle) in [
        ("/a%20b.md", "space_file_body"),
        ("/%E4%B8%AD%E6%96%87.md", "unicode_file_body"),
        ("/sub%2Fchild.md", "path_child_body"),
        ("/dir%20with%20space/note.md", "space_dir_body"),
    ] {
        let (status, _, body) = get_text(&router, uri).await;
        assert_eq!(status, StatusCode::OK, "{uri}");
        assert!(body.contains(needle), "{uri}: {body}");
    }
    for uri in ["/sub%5Cchild.md", "/doc.md%00.png", "/%FF", "/%C3%28"] {
        let (status, _, body) = get_text(&router, uri).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{uri}");
        assert!(body.contains("地址格式不正确"), "{uri}: {body}");
    }
    for uri in [
        "/%252e%252e/etc/passwd",
        "/sub%252Fchild.md",
        "/missing.md",
        "/doc.md/child.md",
        "/doc.md/",
        "/doc.md%2F",
        "/index.html/",
    ] {
        let (status, _, body) = get_text(&router, uri).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{uri}");
        assert!(body.contains("这个文件不存在，或已被移动"), "{uri}: {body}");
    }
}

#[tokio::test]
async fn directory_redirects_keep_query_and_index_html_is_still_listed() {
    let dir = path_root();
    let router = app(state(dir.path()));
    let (status, headers, _) = get(&router, "/sub").await;
    assert_eq!(status, StatusCode::MOVED_PERMANENTLY);
    assert_eq!(header(&headers, "location"), "/sub/");
    let (status, headers, _) = get(&router, "/sub?x=1&y=2").await;
    assert_eq!(status, StatusCode::MOVED_PERMANENTLY);
    assert_eq!(header(&headers, "location"), "/sub/?x=1&y=2");
    let (status, headers, _) = get(&router, "/dir%20with%20space").await;
    assert_eq!(status, StatusCode::MOVED_PERMANENTLY);
    assert_eq!(header(&headers, "location"), "/dir%20with%20space/");

    let (status, _, listing) = get_text(&router, "/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        listing.contains("data-page=\"dir\""),
        "root stays a directory listing"
    );
    assert!(listing.contains("data-file=\"index.html\""));
    assert!(
        !listing.contains("<h1>Index page</h1>"),
        "index.html is not auto-served"
    );
    let (status, _, index) = get_text(&router, "/index.html").await;
    assert_eq!(status, StatusCode::OK);
    assert!(index.contains("<h1>Index page</h1>") && index.contains("index_html_marker"));
}

#[cfg(unix)]
#[tokio::test]
async fn symlinks_inside_root_work_and_out_of_root_links_are_forbidden() {
    use std::os::unix::fs::symlink;
    let parent = tempfile::tempdir().unwrap();
    let root = parent.path().join("root");
    let sibling = parent.path().join("root-sibling");
    std::fs::create_dir_all(&root).unwrap();
    std::fs::create_dir_all(&sibling).unwrap();
    build_path_tree(&root);
    std::fs::write(sibling.join("secret.txt"), "sibling_secret_marker\n").unwrap();
    let outside = tempfile::tempdir().unwrap();
    std::fs::write(outside.path().join("secret.txt"), "outside_secret_marker\n").unwrap();
    symlink(root.join("doc.md"), root.join("alias.md")).unwrap();
    symlink(root.join("sub"), root.join("aliasdir")).unwrap();
    symlink(outside.path().join("secret.txt"), root.join("escape.md")).unwrap();
    symlink(outside.path(), root.join("escape-dir")).unwrap();
    symlink(sibling.join("secret.txt"), root.join("escape-prefix")).unwrap();
    symlink(root.join("missing-target"), root.join("broken.md")).unwrap();
    symlink(root.join("loop-b"), root.join("loop-a")).unwrap();
    symlink(root.join("loop-a"), root.join("loop-b")).unwrap();
    let router = app(state(&root));

    let (status, _, body) = get_text(&router, "/alias.md").await;
    assert_eq!(status, StatusCode::OK);
    assert!(body.contains("path_doc_body"));
    let (status, _, body) = get_text(&router, "/aliasdir/child.md").await;
    assert_eq!(status, StatusCode::OK);
    assert!(body.contains("path_child_body"));
    let (status, headers, _) = get(&router, "/aliasdir").await;
    assert_eq!(status, StatusCode::MOVED_PERMANENTLY);
    assert_eq!(header(&headers, "location"), "/aliasdir/");

    for uri in [
        "/escape.md",
        "/escape-dir/secret.txt",
        "/escape-prefix",
        "/broken.md",
        "/loop-a",
    ] {
        let (status, _, body) = get_text(&router, uri).await;
        let expected = if uri.starts_with("/escape") {
            StatusCode::FORBIDDEN
        } else {
            StatusCode::NOT_FOUND
        };
        assert_eq!(status, expected, "{uri}");
        assert!(
            !body.contains("outside_secret_marker"),
            "{uri} leaked outside bytes"
        );
        assert!(
            !body.contains("sibling_secret_marker"),
            "{uri} leaked sibling bytes"
        );
    }
    #[cfg(target_os = "linux")]
    {
        symlink("/dev/null", root.join("devnull")).unwrap();
        let (status, _, body) = get_text(&router, "/devnull").await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        assert!(body.contains("<h1>无法访问</h1>"), "{body}");
        assert!(body.contains("无法打开这个地址"), "{body}");
        assert!(
            !body.contains("/dev/null"),
            "device target path must not leak into the error page: {body}"
        );
    }
}

#[cfg(unix)]
#[tokio::test]
async fn fifo_socket_and_unreadable_directory_fail_fast() {
    use std::os::unix::fs::PermissionsExt;
    use std::os::unix::net::UnixListener;
    let dir = path_root();
    let root = dir.path();
    let fifo = root.join("pipe.fifo");
    let c_path = std::ffi::CString::new(fifo.to_string_lossy().as_bytes()).unwrap();
    assert_eq!(unsafe { libc::mkfifo(c_path.as_ptr(), 0o600) }, 0);
    let _socket = UnixListener::bind(root.join("sock")).unwrap();
    let router = app(state(root));

    let started = std::time::Instant::now();
    let (status, _, body) = get_text(&router, "/pipe.fifo").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert!(
        started.elapsed() < std::time::Duration::from_millis(800),
        "FIFO request must not block"
    );
    assert!(body.contains("这个文件无法预览"), "{body}");
    let (status, _, body) = get_text(&router, "/sock").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert!(body.contains("这个文件无法预览"), "{body}");

    let (_, _, listing) = get_text(&router, "/").await;
    assert!(listing.contains("data-file=\"pipe.fifo\""), "{listing}");
    assert!(listing.contains("data-file=\"sock\""), "{listing}");
    let (_, _, nav_body) = get_text(&router, "/_nav?__mirador=nav").await;
    let nav: serde_json::Value = serde_json::from_str(&nav_body).unwrap();
    let tree = nav["tree"].as_array().unwrap();
    for name in ["pipe.fifo", "sock"] {
        let node = tree
            .iter()
            .find(|node| node["name"] == name)
            .unwrap_or_else(|| panic!("nav missing special file {name}: {tree:?}"));
        assert_eq!(node["type"], "file", "{name}: {node}");
        assert_eq!(node["path"], name, "{name}: {node}");
        assert_eq!(node["href"], format!("/{name}"), "{name}: {node}");
        assert_eq!(node["file_kind"], "binary", "{name}: {node}");
        assert!(
            node.get("loading_scene").is_none(),
            "special file {name} has no loading scene: {node}"
        );
        assert!(
            node.get("children").is_none(),
            "special file {name} must not be expanded: {node}"
        );
    }

    let locked = root.join("locked");
    std::fs::create_dir(&locked).unwrap();
    std::fs::write(locked.join("hidden.md"), "# hidden\n").unwrap();
    std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o000)).unwrap();
    let uid = unsafe { libc::geteuid() };
    let result = if uid == 0 {
        None
    } else {
        Some(get_text(&router, "/locked/").await)
    };
    std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o755)).unwrap();
    if let Some((status, _, body)) = result {
        assert_eq!(status, StatusCode::FORBIDDEN);
        assert!(body.contains("目录加载失败，请稍后重试"), "{body}");
    }
}

#[cfg(unix)]
#[tokio::test]
async fn symlinks_and_special_entries_show_in_listing_and_nav_as_file_nodes() {
    use std::os::unix::fs::symlink;
    use std::os::unix::net::UnixListener;
    let dir = path_root();
    let root = dir.path();
    symlink(root.join("doc.md"), root.join("alias.md")).unwrap();
    symlink(root.join("sub"), root.join("aliasdir")).unwrap();
    let _socket = UnixListener::bind(root.join("sock")).unwrap();
    let fifo = root.join("pipe.fifo");
    let c_path = std::ffi::CString::new(fifo.to_string_lossy().as_bytes()).unwrap();
    assert_eq!(unsafe { libc::mkfifo(c_path.as_ptr(), 0o600) }, 0);
    let router = app(state(root));

    let (_, _, listing) = get_text(&router, "/").await;
    for name in ["alias.md", "aliasdir", "pipe.fifo", "sock"] {
        assert!(
            listing.contains(&format!("data-file=\"{name}\"")),
            "listing shows {name} as a file row: {listing}"
        );
        assert!(
            !listing.contains(&format!("data-name=\"{name}\"")),
            "{name} must not be a directory row"
        );
    }
    let (_, _, nav_body) = get_text(&router, "/_nav?__mirador=nav").await;
    let nav: serde_json::Value = serde_json::from_str(&nav_body).unwrap();
    let tree = nav["tree"].as_array().unwrap();
    for name in ["alias.md", "aliasdir", "pipe.fifo", "sock"] {
        let node = tree
            .iter()
            .find(|node| node["name"] == name)
            .unwrap_or_else(|| panic!("nav missing {name}: {tree:?}"));
        assert_eq!(node["type"], "file", "{name}: {node}");
        assert_eq!(node["path"], name, "{name}: {node}");
        assert_eq!(node["href"], format!("/{name}"), "{name}: {node}");
        assert!(
            node.get("loading_scene").is_none(),
            "link/special file {name} has no loading scene: {node}"
        );
        assert!(
            node.get("children").is_none(),
            "nav must not expand {name}: {node}"
        );
    }
    let node_of = |name: &str| {
        tree.iter()
            .find(|node| node["name"] == name)
            .unwrap_or_else(|| panic!("nav missing {name}: {tree:?}"))
    };
    assert_eq!(node_of("alias.md")["file_kind"], "doc");
    assert_eq!(node_of("aliasdir")["file_kind"], "binary");
    assert_eq!(node_of("alias.md")["href"], "/alias.md");
    let mut names = Vec::new();
    collect_nav_names(&nav["tree"], &mut names);
    assert!(names.iter().any(|entry| entry == "doc.md"));
    assert!(names.iter().any(|entry| entry == "aliasdir"));

    // Lazy navigation still only expands real directories: a symlink directory
    // (and a regular file path) is rejected even though it appears as a file node.
    let (status, _, body) = get_text(&router, "/_nav?__mirador=nav&dir=aliasdir").await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{body}");
    assert!(body.contains("目录不存在"), "{body}");
    let (status, _, body) = get_text(&router, "/_nav?__mirador=nav&dir=alias.md").await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{body}");
    assert!(body.contains("目录不存在"), "{body}");

    let (status, headers, _) = get(&router, "/aliasdir").await;
    assert_eq!(status, StatusCode::MOVED_PERMANENTLY);
    assert_eq!(header(&headers, "location"), "/aliasdir/");
    let (status, _, body) = get_text(&router, "/aliasdir/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(body.contains("data-file=\"child.md\""), "{body}");
}
