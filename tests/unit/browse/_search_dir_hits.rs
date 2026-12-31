//! BRW-11：全局搜索的目录名命中（目录结果、空目录、分页与父目录 href）。
//!
//! 目录按与文件相同的相对路径小写子串规则命中，返回 `kind="dir"` 且没有内容行；
//! `href` 指向父目录页（根级目录 → `/`，嵌套目录 → 父目录 URL），点击后由
//! BRW-04 的目录返回定位记录滚动居中并高亮该目录行。空目录可被搜到；根目录本身
//! 不是命中；真实目录名以 `.zip` 结尾时仍是目录命中；符号链接目录与归档容器
//! 保持 `kind="file"` 的仅路径命中。

use std::path::Path;

use axum::Router;
use axum::http::StatusCode;
use mirador::server::search::{HitKind, SearchBudget, StopReason, scan_root, scan_root_page};
use mirador::server::{AppState, app};

use crate::common::*;

fn app_for(root: &Path) -> Router {
    app(AppState::new(canonical(root), 0))
}

fn search_uri(query: &str) -> String {
    format!("/_search?__mirador=search&q={}", url_segment(query))
}

fn json_paths(json: &serde_json::Value) -> Vec<&str> {
    json["items"]
        .as_array()
        .expect("items array")
        .iter()
        .map(|item| item["path"].as_str().expect("item path"))
        .collect()
}

fn item<'a>(json: &'a serde_json::Value, path: &str) -> &'a serde_json::Value {
    json["items"]
        .as_array()
        .expect("items array")
        .iter()
        .find(|item| item["path"] == path)
        .unwrap_or_else(|| panic!("missing item {path}"))
}

fn scan_paths(outcome: &mirador::server::search::ScanOutcome) -> Vec<&str> {
    outcome.items.iter().map(|hit| hit.path.as_str()).collect()
}

fn kinds(outcome: &mirador::server::search::ScanOutcome) -> Vec<HitKind> {
    outcome.items.iter().map(|item| item.kind).collect()
}

#[test]
fn directory_hits_match_paths_and_include_empty_directories() {
    let fixture = Fixture::new("root");
    fixture.write("docs/guide.md", "# Guide\n");
    fixture.write("docs/features/deep.txt", "deep\n");
    fixture.mkdir("docs/empty");
    fixture.mkdir("empty-root-dir");
    fixture.write("alpha/needle.txt", "nothing here\n");
    fixture.mkdir("NeedleDir");
    fixture.write("NeedleDir/readme.txt", "needle inside\n");
    fixture.write("beta.txt", "needle in content\n");
    let root = canonical(fixture.root());
    let budget = SearchBudget::default();

    // Directories and files under a matching path share the path-match section
    // and the lowercased-path order; directory hits have no content lines.
    let docs = scan_root(&root, "docs", &budget);
    assert_eq!(
        scan_paths(&docs),
        vec![
            "docs",
            "docs/empty",
            "docs/features",
            "docs/features/deep.txt",
            "docs/guide.md"
        ]
    );
    assert_eq!(
        kinds(&docs),
        vec![
            HitKind::Dir,
            HitKind::Dir,
            HitKind::Dir,
            HitKind::File,
            HitKind::File
        ]
    );
    for hit in &docs.items {
        assert!(hit.path_match, "{}", hit.path);
        if hit.kind == HitKind::Dir {
            assert_eq!(hit.line_count, 0, "{}", hit.path);
            assert!(hit.lines.is_empty(), "{}", hit.path);
        }
    }

    // Empty directories are searchable: that is the point of directory hits.
    let empty = scan_root(&root, "empty", &budget);
    assert_eq!(scan_paths(&empty), vec!["docs/empty", "empty-root-dir"]);
    assert_eq!(kinds(&empty), vec![HitKind::Dir, HitKind::Dir]);
    assert!(
        empty
            .items
            .iter()
            .all(|hit| hit.path_match && hit.line_count == 0 && hit.lines.is_empty())
    );

    // Path matches (file and directory) sort by lowercased path before
    // content-only matches. "NeedleDir/readme.txt" is both a path and content
    // match; "beta.txt" is content-only.
    let needle = scan_root(&root, "needle", &budget);
    assert_eq!(
        scan_paths(&needle),
        vec![
            "alpha/needle.txt",
            "NeedleDir",
            "NeedleDir/readme.txt",
            "beta.txt"
        ]
    );
    assert_eq!(
        kinds(&needle),
        vec![HitKind::File, HitKind::Dir, HitKind::File, HitKind::File]
    );
    let dir = &needle.items[1];
    assert!(dir.path_match);
    assert_eq!(dir.line_count, 0);
    assert!(dir.lines.is_empty());
    assert!(!needle.items[3].path_match);
    assert_eq!(needle.items[3].line_count, 1);
    // 5 ordinary files inspected; the 5 directories (including the two empty
    // ones) are not counted.
    assert_eq!(needle.scanned_files, 5);
    assert_eq!(needle.stop, StopReason::Complete);

    // The root itself has no relative path and is never a directory hit: only
    // the child directory whose name contains "root" is returned.
    assert_eq!(
        scan_paths(&scan_root(&root, "root", &budget)),
        vec!["empty-root-dir"]
    );
}

#[test]
fn directory_hits_follow_page_limit_cursor_and_do_not_count_as_scanned_files() {
    let fixture = Fixture::new("root");
    for index in 0..55 {
        fixture.mkdir(&format!("dirhit-{index:02}"));
    }
    fixture.write("note.txt", "unrelated content\n");
    let root = canonical(fixture.root());
    let budget = SearchBudget::default();

    let first = scan_root_page(&root, "dirhit", &budget, 0);
    assert_eq!(first.items.len(), 50);
    assert_eq!(first.stop, StopReason::Results);
    assert!(!first.partial);
    // Directories never count as scanned files, so the file budget is untouched.
    assert_eq!(first.scanned_files, 0);
    // root + dirhit-00..dirhit-49 consumed; page two starts at dirhit-50.
    assert_eq!(first.next_skip, Some(51));
    assert_eq!(first.items.first().expect("first").path, "dirhit-00");
    assert_eq!(first.items.last().expect("last").path, "dirhit-49");
    assert!(first.items.iter().all(|hit| hit.kind == HitKind::Dir));
    assert!(
        first
            .items
            .iter()
            .all(|hit| hit.path_match && hit.line_count == 0 && hit.lines.is_empty())
    );

    let second = scan_root_page(&root, "dirhit", &budget, 51);
    assert_eq!(
        second
            .items
            .iter()
            .map(|hit| hit.path.as_str())
            .collect::<Vec<_>>(),
        vec![
            "dirhit-50",
            "dirhit-51",
            "dirhit-52",
            "dirhit-53",
            "dirhit-54"
        ]
    );
    assert_eq!(second.stop, StopReason::Complete);
    assert_eq!(second.next_skip, None);
    assert!(!second.partial);
    // Only note.txt is an ordinary file on this page.
    assert_eq!(second.scanned_files, 1);
    assert!(second.items.iter().all(|hit| hit.kind == HitKind::Dir));
}

#[cfg(unix)]
#[test]
fn symlinked_directories_and_archive_containers_stay_path_only_file_hits() {
    let fixture = Fixture::new("root");
    fixture.write("real/inside.txt", "alpha\n");
    fixture.mkdir("empty-real");
    fixture.symlink("real", "linkdir");
    write_zip(
        &fixture.path("bundle.zip"),
        &[("archinside.txt", &b"alpha inside archive"[..])],
    );
    fixture.mkdir("folder.zip");
    fixture.write("folder.zip/plain.txt", "alpha\n");
    let root = canonical(fixture.root());
    let budget = SearchBudget::default();

    // A symlinked directory is a file row, not a directory hit, and is not
    // walked: "linkdir/inside.txt" never exists as a result.
    let link = scan_root(&root, "linkdir", &budget);
    assert_eq!(scan_paths(&link), vec!["linkdir"]);
    assert_eq!(link.items[0].kind, HitKind::File);
    assert!(link.items[0].path_match);
    assert_eq!(link.items[0].line_count, 0);
    assert!(link.items[0].lines.is_empty());

    // Archive containers are path-only file hits; their internals are never
    // scanned for names or content.
    let archive = scan_root(&root, "bundle", &budget);
    assert_eq!(scan_paths(&archive), vec!["bundle.zip"]);
    assert_eq!(archive.items[0].kind, HitKind::File);
    assert_eq!(archive.items[0].line_count, 0);
    let content = scan_root(&root, "alpha", &budget);
    assert_eq!(
        scan_paths(&content),
        vec!["folder.zip/plain.txt", "real/inside.txt"]
    );
    assert!(content.items.iter().all(|hit| !hit.path_match));
    assert!(scan_root(&root, "archinside", &budget).items.is_empty());

    // A real directory whose name ends in .zip stays a directory (matching the
    // directory page); its child file is searchable inside it.
    let zipped = scan_root(&root, "folder", &budget);
    assert_eq!(
        scan_paths(&zipped),
        vec!["folder.zip", "folder.zip/plain.txt"]
    );
    assert_eq!(kinds(&zipped), vec![HitKind::Dir, HitKind::File]);
    assert_eq!(zipped.items[0].line_count, 0);
}

#[tokio::test]
async fn directory_hits_return_parent_directory_hrefs_and_kind_in_json() {
    let fixture = Fixture::new("root");
    fixture.write("docs/guide.md", "# Guide\n\nbody\n");
    fixture.mkdir("docs/empty");
    fixture.write("docs/features/a.txt", "plain\n");
    fixture.write("中文 目录/说明.md", "# 中文\n");
    fixture.mkdir("中文 目录/空 子目录");
    fixture.write("top.md", "top\n");
    let router = app_for(fixture.root());

    let reply = get(&router, &search_uri("docs")).await;
    assert_eq!(reply.status, StatusCode::OK);
    let json = reply.json();
    assert_eq!(
        json_paths(&json),
        vec![
            "docs",
            "docs/empty",
            "docs/features",
            "docs/features/a.txt",
            "docs/guide.md"
        ]
    );
    let mut item_keys = item(&json, "docs")
        .as_object()
        .expect("item")
        .keys()
        .cloned()
        .collect::<Vec<_>>();
    item_keys.sort();
    assert_eq!(
        item_keys,
        vec!["href", "kind", "lineCount", "lines", "path", "pathMatch"]
    );

    // Directory hits: kind=dir, path-match, no lineCount/lines, href = parent
    // directory page (root-level directory -> "/").
    for (path, href) in [
        ("docs", "/"),
        ("docs/empty", "/docs/"),
        ("docs/features", "/docs/"),
    ] {
        let dir = item(&json, path);
        assert_eq!(dir["kind"], "dir", "{path}");
        assert_eq!(dir["href"], href, "{path}");
        assert_eq!(dir["pathMatch"], true, "{path}");
        assert_eq!(dir["lineCount"], 0, "{path}");
        assert_eq!(dir["lines"], serde_json::json!([]), "{path}");
    }
    // File rows keep kind=file and still link to their parent directory page.
    for (path, href) in [
        ("docs/features/a.txt", "/docs/features/"),
        ("docs/guide.md", "/docs/"),
    ] {
        let file = item(&json, path);
        assert_eq!(file["kind"], "file", "{path}");
        assert_eq!(file["href"], href, "{path}");
        assert_eq!(file["lineCount"], 0, "{path}");
        assert_eq!(file["lines"], serde_json::json!([]), "{path}");
    }

    // Nested directory hrefs are URL-encoded and point at the parent page.
    let unicode = get(&router, &search_uri("空")).await;
    assert_eq!(unicode.status, StatusCode::OK);
    let unicode_json = unicode.json();
    assert_eq!(json_paths(&unicode_json), vec!["中文 目录/空 子目录"]);
    let dir = &unicode_json["items"][0];
    assert_eq!(dir["kind"], "dir");
    assert_eq!(dir["pathMatch"], true);
    assert_eq!(dir["lineCount"], 0);
    assert_eq!(dir["lines"], serde_json::json!([]));
    assert_eq!(
        dir["href"],
        format!("{}/", url_path("中文 目录")),
        "a nested directory hit links to its parent directory page"
    );
}
