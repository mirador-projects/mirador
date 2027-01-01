//! BRW-07: `/_nav` payload structure, preload depth, active spine and path safety.

use crate::common::*;
use axum::http::StatusCode;
#[cfg(unix)]
use mirador::test_support::server::AppState;

#[path = "../../../support/plugin_host.rs"]
mod plugin_host;

fn nav_fixture() -> Fixture {
    let fixture = Fixture::new("root");
    fixture.write("root.md", "# root\n");
    fixture.write("l1/other.md", "# other\n");
    fixture.write("l1/l2/l3/sibling.md", "# sibling\n");
    fixture.write("l1/l2/l3/l4/deep.md", "# deep\n");
    fixture.write("l1/l2/l3/l4/.env", "DEEP=1\n");
    fixture.write("l1/l2/l3/l4/other/note.md", "# off spine\n");
    fixture.write("alpha/leaf.md", "# leaf\n");
    fixture.mkdir("empty-dir");
    fixture.write(".hidden-dir/secret.md", "# hidden\n");
    fixture.write(".env", "MODE=test\n");
    fixture.write("node_modules/pkg/index.js", "module.exports = 1;\n");
    fixture.write(".DS_Store", "junk");
    fixture.write("Dockerfile", "FROM scratch\n");
    fixture.write("page.html", "<!doctype html><title>page</title>\n");
    fixture.write(
        "page.xhtml",
        "<?xml version=\"1.0\"?><html xmlns=\"http://www.w3.org/1999/xhtml\"><body/></html>\n",
    );
    fixture.write_bytes("image.png", b"\x89PNG\r\n\x1a\n");
    fixture.write_bytes("sample.pdf", b"%PDF-1.4\n");
    fixture.write_bytes("bin.dat", b"abc\0def");
    fixture.write_bytes("clip.mp4", b"video");
    fixture.write("my dir/中文.md", "# 中文\n");
    fixture.write("my dir/note.txt", "notes\n");
    write_zip(
        &fixture.path("archive.zip"),
        &[("docs/a.md", b"# archive\n")],
    );
    fixture
}

fn find<'a>(nodes: &'a [serde_json::Value], name: &str) -> &'a serde_json::Value {
    nodes
        .iter()
        .find(|node| node["name"] == name)
        .unwrap_or_else(|| panic!("missing nav node {name}: {nodes:?}"))
}

fn children(node: &serde_json::Value) -> &Vec<serde_json::Value> {
    node["children"]
        .as_array()
        .unwrap_or_else(|| panic!("missing children on {}: {node}", node["name"]))
}

fn names(nodes: &[serde_json::Value]) -> Vec<String> {
    nodes
        .iter()
        .map(|node| node["name"].as_str().unwrap().to_string())
        .collect()
}

#[tokio::test]
async fn nav_payload_structure_preload_depth_sorting_and_file_kinds() {
    let fixture = nav_fixture();
    let app = router(app_state(fixture.root()));
    let reply = get(&app, "/_nav?__mirador=nav").await;
    assert_eq!(reply.status, StatusCode::OK);
    assert!(reply.content_type().starts_with("application/json"));
    assert_eq!(reply.header("cache-control"), "no-store");
    let payload = reply.json();
    assert_eq!(payload["root"], "root");
    assert_eq!(payload["partial"], false);
    let tree = payload["tree"].as_array().expect("tree");

    // Directories first, then files, each lowercased-name ascending.
    assert_eq!(
        names(tree),
        [
            ".hidden-dir",
            "alpha",
            "empty-dir",
            "l1",
            "my dir",
            "node_modules",
            ".DS_Store",
            ".env",
            "archive.zip",
            "bin.dat",
            "clip.mp4",
            "Dockerfile",
            "image.png",
            "page.html",
            "page.xhtml",
            "root.md",
            "sample.pdf",
        ]
    );
    // Hidden directories, SKIP_DIRS and .DS_Store are ordinary entries.
    let hidden_dir = find(tree, ".hidden-dir");
    assert_eq!(hidden_dir["type"], "dir");
    assert_eq!(names(children(hidden_dir)), ["secret.md"]);
    let modules = find(tree, "node_modules");
    assert_eq!(modules["type"], "dir");
    let pkg = find(children(modules), "pkg");
    assert_eq!(pkg["type"], "dir");
    assert_eq!(names(children(pkg)), ["index.js"]);
    let ds_store = find(tree, ".DS_Store");
    assert_eq!(ds_store["type"], "file");
    assert_eq!(ds_store["file_kind"], "binary");
    assert_eq!(ds_store["href"], "/.DS_Store");
    assert!(ds_store.get("loading_scene").is_none(), "{ds_store}");

    // Three preloaded levels: root -> l1 -> l2 -> l3 placeholder (no children key).
    let l1 = find(tree, "l1");
    assert_eq!(l1["type"], "dir");
    assert_eq!(l1["path"], "l1");
    assert!(l1.get("href").is_none());
    assert!(
        l1.get("media").is_none(),
        "directory nodes omit media: {l1}"
    );
    let l2 = find(children(l1), "l2");
    assert_eq!(l2["type"], "dir");
    let l3 = find(children(l2), "l3");
    assert_eq!(l3["type"], "dir");
    assert!(
        l3.get("children").is_none(),
        "level-3 placeholder must omit children: {l3}"
    );
    // A loaded empty directory is `children: []`, distinct from the missing key.
    let empty_dir = find(tree, "empty-dir");
    assert_eq!(empty_dir["type"], "dir");
    assert_eq!(
        empty_dir.get("children").and_then(|c| c.as_array()),
        Some(&vec![]),
        "loaded empty directory must carry children: []: {empty_dir}"
    );
    assert!(empty_dir.get("children").is_some(), "{empty_dir}");
    assert!(!reply.text().contains("deep.md"), "level 4 leaked");
    assert!(!reply.text().contains("\"l4\""), "level 4 leaked");
    // A preloaded empty sibling is still a file under l1.
    assert_eq!(find(children(l1), "other.md")["type"], "file");
    // alpha's children are preloaded at level 2.
    let alpha = find(tree, "alpha");
    assert_eq!(names(children(alpha)), ["leaf.md"]);

    // File nodes expose href, file_kind, loading_scene and media; placeholders
    // do not. `media` is always present for image/video/audio files because the
    // media viewer is a compiled-in global service.
    let expected = [
        ("root.md", "doc", Some("preview"), "/root.md", None),
        (
            "image.png",
            "image",
            Some("preview"),
            "/image.png",
            Some("image"),
        ),
        ("sample.pdf", "pdf", Some("preview"), "/sample.pdf", None),
        ("page.html", "text", Some("preview"), "/page.html", None),
        ("page.xhtml", "text", Some("preview"), "/page.xhtml", None),
        ("Dockerfile", "text", Some("preview"), "/Dockerfile", None),
        (
            "clip.mp4",
            "binary",
            Some("preview"),
            "/clip.mp4",
            Some("video"),
        ),
        (
            "archive.zip",
            "binary",
            Some("extract"),
            "/archive.zip",
            None,
        ),
        ("bin.dat", "binary", None, "/bin.dat", None),
        (".env", "text", Some("preview"), "/.env", None),
    ];
    for (name, kind, scene, href, media) in expected {
        let node = find(tree, name);
        assert_eq!(node["type"], "file", "{name}");
        assert_eq!(node["file_kind"], kind, "{name}: {node}");
        assert_eq!(node["href"], href, "{name}");
        match scene {
            Some(scene) => assert_eq!(node["loading_scene"], scene, "{name}: {node}"),
            None => assert!(node.get("loading_scene").is_none(), "{name}: {node}"),
        }
        match media {
            Some(media) => assert_eq!(node["media"], media, "{name}: {node}"),
            None => assert!(node.get("media").is_none(), "{name}: {node}"),
        }
    }
    // Off-spine siblings at a lazy boundary have no placeholder children until expanded.
    let lazy_l3 = children(l2)
        .iter()
        .find(|node| node["name"] == "l3")
        .unwrap();
    assert!(lazy_l3.get("children").is_none());
}

#[tokio::test]
async fn lazy_dir_returns_one_level_and_active_spine_reveals_deep_entries() {
    let fixture = nav_fixture();
    let app = router(app_state(fixture.root()));

    let lazy = get(&app, "/_nav?__mirador=nav&dir=l1/l2/l3").await;
    assert_eq!(lazy.status, StatusCode::OK);
    assert_eq!(lazy.header("cache-control"), "no-store");
    let payload = lazy.json();
    assert_eq!(payload["root"], "root");
    assert_eq!(payload["dir"], "l1/l2/l3");
    assert_eq!(payload["partial"], false);
    let nodes = payload["nodes"].as_array().expect("nodes");
    // Only direct children: l4 placeholder + sibling.md; no deep.md or .env.
    assert_eq!(names(nodes), ["l4", "sibling.md"]);
    let l4 = find(nodes, "l4");
    assert!(
        l4.get("children").is_none(),
        "lazy dir must not recurse: {l4}"
    );
    assert!(!lazy.text().contains("deep.md"));
    assert!(!lazy.text().contains(".env"));

    let leaf = get(&app, "/_nav?__mirador=nav&dir=l1/l2/l3/l4").await;
    assert_eq!(leaf.status, StatusCode::OK);
    let nodes = leaf.json()["nodes"].as_array().unwrap().clone();
    assert_eq!(names(&nodes), ["other", ".env", "deep.md"]);
    assert_eq!(find(&nodes, "deep.md")["file_kind"], "doc");
    assert_eq!(find(&nodes, "deep.md")["href"], "/l1/l2/l3/l4/deep.md");

    // Percent-encoded dir names are decoded.
    let encoded = get(&app, "/_nav?__mirador=nav&dir=my%20dir").await;
    assert_eq!(encoded.status, StatusCode::OK);
    assert_eq!(
        names(encoded.json()["nodes"].as_array().unwrap()),
        ["note.txt", "中文.md"]
    );

    // Active spine expands the current path one narrow branch beyond the preload limit.
    let active = get(&app, "/_nav?__mirador=nav&active=l1/l2/l3/l4/deep.md").await;
    assert_eq!(active.status, StatusCode::OK);
    let tree = active.json()["tree"].as_array().unwrap().clone();
    let l1 = find(&tree, "l1");
    let l2 = find(children(l1), "l2");
    let l3 = find(children(l2), "l3");
    let l4 = find(children(l3), "l4");
    let l4_children = children(l4);
    assert!(l4_children.iter().any(|node| node["name"] == "deep.md"));
    assert!(l4_children.iter().any(|node| node["name"] == ".env"));
    // Off-spine sibling directories stay lazy even on the active path.
    let off_spine = find(l4_children, "other");
    assert!(
        off_spine.get("children").is_none(),
        "off-spine sibling must stay lazy: {off_spine}"
    );
    assert!(!active.text().contains("note.md"));

    // The hidden last segment is allowed in the active spine too.
    let hidden_active = get(&app, "/_nav?__mirador=nav&active=l1/l2/l3/l4/.env").await;
    assert_eq!(hidden_active.status, StatusCode::OK);
    let tree = hidden_active.json()["tree"].as_array().unwrap().clone();
    let l4 = find(
        children(find(
            children(find(children(find(&tree, "l1")), "l2")),
            "l3",
        )),
        "l4",
    );
    assert!(
        children(l4).iter().any(|node| node["name"] == ".env"),
        "hidden active file must be reachable"
    );

    // Hidden directory prefixes are accepted as well: the active spine locates
    // the hidden directory and its child.
    let hidden_dir_active = get(&app, "/_nav?__mirador=nav&active=.hidden-dir%2Fsecret.md").await;
    assert_eq!(hidden_dir_active.status, StatusCode::OK);
    let tree = hidden_dir_active.json()["tree"].as_array().unwrap().clone();
    let hidden_dir = find(&tree, ".hidden-dir");
    assert!(
        children(hidden_dir)
            .iter()
            .any(|node| node["name"] == "secret.md"),
        "hidden active directory must be reachable"
    );

    // Illegal or over-long active values are ignored rather than failing.
    let over_long = "a/".repeat(2049);
    for active in ["../../outside.md", "l1/../root.md", over_long.as_str()] {
        let uri = format!("/_nav?__mirador=nav&active={}", url_segment(active));
        let reply = get(&app, &uri).await;
        assert_eq!(reply.status, StatusCode::OK, "{active}");
        assert!(!reply.text().contains("outside.md"), "{active}");
        assert!(!reply.text().contains("deep.md"), "{active}");
    }
}

#[tokio::test]
async fn lazy_dir_accepts_hidden_skipped_dirs_and_rejects_traversal_and_symlinks() {
    let fixture = nav_fixture();
    let outside = tempfile::tempdir().unwrap();
    std::fs::write(outside.path().join("secret.md"), "# secret\n").unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::symlink;
        symlink(outside.path(), fixture.path("outside")).unwrap();
        symlink(fixture.path("l1"), fixture.path("link")).unwrap();
        symlink(fixture.path("root.md"), fixture.path("linkfile.md")).unwrap();
        symlink(fixture.path("image.png"), fixture.path("linkimage.png")).unwrap();
    }
    let app = router(app_state(fixture.root()));

    // Hidden directories and SKIP_DIRS directories are lazy-loadable when they are
    // real directories; each response lists exactly one level.
    for (dir, expected) in [
        (".hidden-dir", vec!["secret.md"]),
        ("l1", vec!["l2", "other.md"]),
    ] {
        let reply = get(&app, &format!("/_nav?__mirador=nav&dir={dir}")).await;
        assert_eq!(reply.status, StatusCode::OK, "{dir}");
        let payload = reply.json();
        assert_eq!(payload["dir"], dir, "{dir}");
        assert_eq!(
            names(payload["nodes"].as_array().unwrap()),
            expected,
            "{dir}"
        );
    }
    let modules = get(&app, "/_nav?__mirador=nav&dir=node_modules").await;
    assert_eq!(modules.status, StatusCode::OK);
    let modules_payload = modules.json();
    assert_eq!(names(modules_payload["nodes"].as_array().unwrap()), ["pkg"]);
    let pkg = find(modules_payload["nodes"].as_array().unwrap(), "pkg");
    assert!(
        pkg.get("children").is_none(),
        "lazy dir must not recurse into node_modules: {pkg}"
    );
    let nested = get(&app, "/_nav?__mirador=nav&dir=node_modules/pkg").await;
    assert_eq!(nested.status, StatusCode::OK);
    assert_eq!(
        names(nested.json()["nodes"].as_array().unwrap()),
        ["index.js"]
    );

    // Symlinks are listed as file nodes, never as expandable directories.
    #[cfg(unix)]
    {
        let root = get(&app, "/_nav?__mirador=nav").await;
        assert_eq!(root.status, StatusCode::OK);
        let tree = root.json()["tree"].as_array().unwrap().clone();
        for name in ["link", "linkfile.md", "linkimage.png", "outside"] {
            let node = find(&tree, name);
            assert_eq!(node["type"], "file", "{name}: {node}");
            assert_eq!(node["href"], format!("/{name}"), "{name}: {node}");
            assert!(
                node.get("children").is_none(),
                "symlink {name} must not be expanded: {node}"
            );
        }
        // Links keep file_kind and media, but never opt into a loading scene:
        // their target may be outside the root or otherwise not openable.
        let linkfile = find(&tree, "linkfile.md");
        assert_eq!(linkfile["file_kind"], "doc");
        assert!(
            linkfile.get("loading_scene").is_none(),
            "symlink does not get a loading scene: {linkfile}"
        );
        let linkimage = find(&tree, "linkimage.png");
        assert_eq!(linkimage["file_kind"], "image");
        assert_eq!(linkimage["media"], "image");
        assert!(
            linkimage.get("loading_scene").is_none(),
            "symlink media node keeps media without a loading scene: {linkimage}"
        );
        let linkdir = find(&tree, "link");
        assert_eq!(linkdir["file_kind"], "binary");
        assert!(
            linkdir.get("loading_scene").is_none(),
            "symlink directory has no loading scene: {linkdir}"
        );
    }

    #[cfg_attr(not(unix), allow(unused_mut))]
    let mut bad = vec![
        "..".to_string(),
        "../".to_string(),
        "l1/../../".to_string(),
        "/etc".to_string(),
        "root.md".to_string(),
        "l1%5C..".to_string(),
        "l1%00".to_string(),
    ];
    #[cfg(unix)]
    bad.extend(["outside", "link", "linkfile.md"].map(str::to_string));
    for dir in &bad {
        let uri = format!("/_nav?__mirador=nav&dir={dir}");
        let reply = get(&app, &uri).await;
        assert_eq!(reply.status, StatusCode::NOT_FOUND, "{dir}");
        assert_eq!(reply.content_type(), "text/plain; charset=utf-8", "{dir}");
        assert!(
            reply.text().contains("目录不存在"),
            "{dir}: {}",
            reply.text()
        );
        assert!(!reply.text().contains("secret"), "{dir} leaked secret");
        assert!(!reply.text().contains("sibling"), "{dir} leaked child");
    }

    // At most 4096 bytes for `dir`; a 4097-byte value is rejected even if it could be a path.
    let long = format!("l1/{}", "a".repeat(4094));
    assert!(long.len() > 4096);
    let rejected = get(
        &app,
        &format!("/_nav?__mirador=nav&dir={}", url_segment(&long)),
    )
    .await;
    assert_eq!(rejected.status, StatusCode::NOT_FOUND);

    // The defensive canonicalize-out-of-root check returns 403 when the configured
    // root itself is a non-canonical symlink path (production boots canonicalize it).
    #[cfg(unix)]
    {
        let link_root = fixture.dir_path().join("root-link");
        std::os::unix::fs::symlink(fixture.root(), &link_root).unwrap();
        let raw_state = AppState::new(link_root, 0).with_isolated_archive_temp();
        let raw_app = router(raw_state);
        let reply = get(&raw_app, "/_nav?__mirador=nav&dir=alpha").await;
        assert_eq!(reply.status, StatusCode::FORBIDDEN, "{}", reply.text());
        assert!(reply.text().contains("目录不可访问"), "{}", reply.text());
    }
}

#[cfg(unix)]
#[tokio::test]
async fn nav_partial_and_unreadable_errors() {
    let fixture = nav_fixture();
    let app = router(app_state(fixture.root()));

    // A root-level directory whose children cannot be read marks the tree partial.
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(
            fixture.path("alpha"),
            std::fs::Permissions::from_mode(0o000),
        )
        .unwrap();
        let restricted = std::fs::read_dir(fixture.path("alpha")).is_err();
        if restricted {
            let reply = get(&app, "/_nav?__mirador=nav").await;
            assert_eq!(reply.status, StatusCode::OK);
            let payload = reply.json();
            assert_eq!(payload["partial"], true);
            let tree = payload["tree"].as_array().unwrap();
            let alpha = find(tree, "alpha");
            assert!(
                alpha.get("children").is_none(),
                "unreadable dir has no children: {alpha}"
            );
            assert!(tree.iter().any(|node| node["name"] == "root.md"));

            let locked_lazy = get(&app, "/_nav?__mirador=nav&dir=alpha").await;
            assert_eq!(locked_lazy.status, StatusCode::INTERNAL_SERVER_ERROR);
            assert_eq!(locked_lazy.content_type(), "text/plain; charset=utf-8");
            assert!(
                locked_lazy.text().contains("导航加载失败"),
                "{}",
                locked_lazy.text()
            );

            // Hidden directories are read like any other directory: a locked
            // hidden dir marks the tree partial and keeps its node without children.
            std::fs::set_permissions(
                fixture.path("alpha"),
                std::fs::Permissions::from_mode(0o755),
            )
            .unwrap();
            std::fs::set_permissions(
                fixture.path(".hidden-dir"),
                std::fs::Permissions::from_mode(0o000),
            )
            .unwrap();
            let hidden_restricted = std::fs::read_dir(fixture.path(".hidden-dir")).is_err();
            if hidden_restricted {
                let reply = get(&app, "/_nav?__mirador=nav").await;
                assert_eq!(reply.status, StatusCode::OK);
                let payload = reply.json();
                assert_eq!(payload["partial"], true);
                let tree = payload["tree"].as_array().unwrap();
                let hidden = find(tree, ".hidden-dir");
                assert_eq!(hidden["type"], "dir");
                assert!(
                    hidden.get("children").is_none(),
                    "unreadable hidden dir has no children: {hidden}"
                );
                assert!(tree.iter().any(|node| node["name"] == "root.md"));

                let hidden_lazy = get(&app, "/_nav?__mirador=nav&dir=.hidden-dir").await;
                assert_eq!(hidden_lazy.status, StatusCode::INTERNAL_SERVER_ERROR);
                assert!(
                    hidden_lazy.text().contains("导航加载失败"),
                    "{}",
                    hidden_lazy.text()
                );
            }
            std::fs::set_permissions(
                fixture.path(".hidden-dir"),
                std::fs::Permissions::from_mode(0o755),
            )
            .unwrap();
        }

        // An unreadable root returns 500.
        let root = Fixture::new("root");
        root.write("root.md", "# root\n");
        std::fs::set_permissions(root.root(), std::fs::Permissions::from_mode(0o000)).unwrap();
        let root_restricted = std::fs::read_dir(root.root()).is_err();
        if root_restricted {
            let root_app = router(app_state(root.root()));
            let reply = get(&root_app, "/_nav?__mirador=nav").await;
            assert_eq!(reply.status, StatusCode::INTERNAL_SERVER_ERROR);
            assert!(reply.text().contains("导航加载失败"), "{}", reply.text());
        }
        std::fs::set_permissions(root.root(), std::fs::Permissions::from_mode(0o755)).unwrap();
    }
}

#[tokio::test]
async fn nav_lists_hidden_and_skipped_entries_and_scenes_stay_always_on() {
    let fixture = nav_fixture();
    let app = router(app_state(fixture.root()));
    let reply = get(&app, "/_nav?__mirador=nav").await;
    assert_eq!(reply.status, StatusCode::OK);
    let payload = reply.json();
    assert_eq!(payload["partial"], false);
    let tree = payload["tree"].as_array().unwrap();
    // Every real entry is listed: hidden directories, SKIP_DIRS and .DS_Store
    // are ordinary nodes.
    assert_eq!(
        names(tree),
        [
            ".hidden-dir",
            "alpha",
            "empty-dir",
            "l1",
            "my dir",
            "node_modules",
            ".DS_Store",
            ".env",
            "archive.zip",
            "bin.dat",
            "clip.mp4",
            "Dockerfile",
            "image.png",
            "page.html",
            "page.xhtml",
            "root.md",
            "sample.pdf",
        ]
    );
    assert_eq!(find(tree, ".hidden-dir")["type"], "dir");
    assert_eq!(find(tree, "node_modules")["type"], "dir");
    assert_eq!(find(tree, ".DS_Store")["type"], "file");
    let archive = find(tree, "archive.zip");
    assert_eq!(archive["loading_scene"], "extract");
    let my_dir = get(&app, "/_nav?__mirador=nav&dir=my%20dir").await;
    assert_eq!(my_dir.status, StatusCode::OK);
    assert_eq!(
        names(my_dir.json()["nodes"].as_array().unwrap()),
        ["note.txt", "中文.md"]
    );

    // Loading scenes and media viewer hints are compiled into the nav payload;
    // formatter switches never remove them. With every optional formatter off
    // the same nodes keep their scene and media metadata.
    let plugin_state = app_state(fixture.root())
        .with_plugins(std::sync::Arc::new(plugin_host::formatters_disabled()));
    let plugin_app = router(plugin_state);
    let plugin_payload = get(&plugin_app, "/_nav?__mirador=nav").await.json();
    let plugin_tree = plugin_payload["tree"].as_array().unwrap();
    assert_eq!(
        names(plugin_tree),
        [
            ".hidden-dir",
            "alpha",
            "empty-dir",
            "l1",
            "my dir",
            "node_modules",
            ".DS_Store",
            ".env",
            "archive.zip",
            "bin.dat",
            "clip.mp4",
            "Dockerfile",
            "image.png",
            "page.html",
            "page.xhtml",
            "root.md",
            "sample.pdf",
        ]
    );
    assert_eq!(find(plugin_tree, "root.md")["loading_scene"], "preview");
    assert_eq!(find(plugin_tree, "archive.zip")["loading_scene"], "extract");
    assert_eq!(find(plugin_tree, "page.html")["loading_scene"], "preview");
    assert_eq!(find(plugin_tree, "page.xhtml")["loading_scene"], "preview");
    assert_eq!(find(plugin_tree, "image.png")["loading_scene"], "preview");
    assert_eq!(find(plugin_tree, "sample.pdf")["loading_scene"], "preview");
    assert_eq!(find(plugin_tree, "image.png")["media"], "image");
    assert_eq!(find(plugin_tree, "clip.mp4")["media"], "video");
    assert!(find(plugin_tree, "root.md").get("media").is_none());
    assert!(find(plugin_tree, "bin.dat").get("loading_scene").is_none());
}

#[tokio::test]
async fn real_nav_paths_win_without_a_matching_marker() {
    // A real file named `_nav` is served as a file when the marker is missing/wrong.
    let fixture = nav_fixture();
    fixture.write("_nav", "a real nav file\n");
    let app = router(app_state(fixture.root()));
    for uri in ["/_nav", "/_nav?__mirador=search"] {
        let reply = nav_page(&app, uri).await;
        assert_eq!(reply.status, StatusCode::OK, "{uri}");
        assert!(reply.text().contains("a real nav file"), "{uri}");
        assert!(reply.text().contains("class=\"source-wrap\""), "{uri}");
    }
    let nav = get(&app, "/_nav?__mirador=nav").await;
    assert_eq!(nav.status, StatusCode::OK);
    assert!(nav.content_type().starts_with("application/json"));
    assert!(!nav.text().contains("a real nav file"));
    assert_eq!(
        nav_page(&app, "/_nav/").await.status,
        StatusCode::NOT_FOUND,
        "a file path with a trailing slash is not a file"
    );

    // A real directory named `_nav` is a directory without the marker; the route
    // still answers when the marker is present (and `/_nav/` ignores the marker).
    let dir_fixture = Fixture::new("root");
    dir_fixture.write("_nav/inside.md", "# inside\n");
    let dir_app = router(app_state(dir_fixture.root()));
    let redirect = call(&dir_app, axum::http::Method::GET, "/_nav").await;
    assert_eq!(redirect.status, StatusCode::MOVED_PERMANENTLY);
    assert_eq!(redirect.location(), "/_nav/");
    let listing = nav_page(&dir_app, "/_nav/").await;
    assert_eq!(listing.status, StatusCode::OK);
    assert!(
        listing.text().contains("data-file=\"inside.md\""),
        "{}",
        listing.text()
    );
    let ignored = nav_page(&dir_app, "/_nav/?__mirador=nav").await;
    assert_eq!(ignored.status, StatusCode::OK);
    assert!(
        ignored.text().contains("data-file=\"inside.md\""),
        "{}",
        ignored.text()
    );
    let marked = get(&dir_app, "/_nav?__mirador=nav").await;
    assert_eq!(marked.status, StatusCode::OK);
    assert!(marked.content_type().starts_with("application/json"));
    assert!(marked.json()["tree"].is_array());
}
