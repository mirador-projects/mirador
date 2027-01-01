//! BRW-11: directory-name hits in the single streaming search API.
//!
//! Directories match by their root-relative path in the default `name` scope and
//! are emitted in the global ranking together with files (`kind="dir"`, no
//! content lines, `href` = parent directory page). Empty directories are
//! searchable, the root itself is not a hit, real `.zip` directories stay
//! directories, and symlink directories/archive containers remain path-only
//! file rows. There is no 50-result page limit, no offset/cursor and no budget:
//! every name match is streamed in one ranked list, and only ordinary files
//! count as `scannedFiles`.

use std::path::Path;

use axum::Router;
use axum::http::StatusCode;
use mirador::test_support::server::search::{HitKind, ScanHit};
use mirador::test_support::server::{AppState, app};

use crate::common::*;

fn app_for(root: &Path) -> Router {
    app(AppState::new(canonical(root), 0).with_isolated_archive_temp())
}

fn search_uri(query: &str) -> String {
    format!("/_search?__mirador=search&q={}", url_segment(query))
}

fn kinds(hits: &[ScanHit]) -> Vec<HitKind> {
    hits.iter().map(|hit| hit.kind).collect()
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

    // `docs`: the directory itself is the basename-exact hit; descendants are
    // path-only, so the shallow `docs/guide.md` ranks before `docs/features/
    // deep.txt` (depth 3). Directories and files share one ranked list.
    let (docs, progress, summary) = name_scan(&root, "docs");
    assert!(progress.is_empty());
    assert!(summary.complete);
    assert_eq!(summary.scanned_files, 5, "only ordinary files are counted");
    assert_eq!(
        hit_paths(&docs),
        vec![
            "docs",
            "docs/empty",
            "docs/features",
            "docs/guide.md",
            "docs/features/deep.txt",
        ]
    );
    assert_eq!(
        kinds(&docs),
        vec![
            HitKind::Dir,
            HitKind::Dir,
            HitKind::Dir,
            HitKind::File,
            HitKind::File,
        ]
    );
    for hit in &docs {
        assert!(hit.path_match, "{}", hit.path);
    }

    // Empty directories are searchable: that is the point of directory hits.
    let (empty, _, empty_summary) = name_scan(&root, "empty");
    assert!(empty_summary.complete);
    assert_eq!(hit_paths(&empty), vec!["docs/empty", "empty-root-dir"]);
    assert_eq!(kinds(&empty), vec![HitKind::Dir, HitKind::Dir]);
    assert!(empty.iter().all(|hit| hit.path_match));

    // Name scope matches paths only: `NeedleDir` (prefix tier) and its child
    // path rank above the content-only `beta.txt`, which is absent here; the
    // content stays unread (no content lines in name hits).
    let (needle, _, needle_summary) = name_scan(&root, "needle");
    assert!(needle_summary.complete);
    assert_eq!(needle_summary.scanned_files, 5);
    assert_eq!(
        hit_paths(&needle),
        vec!["NeedleDir", "alpha/needle.txt", "NeedleDir/readme.txt"]
    );
    assert_eq!(
        kinds(&needle),
        vec![HitKind::Dir, HitKind::File, HitKind::File]
    );
    let dir = &needle[0];
    assert!(dir.path_match);
    assert!(needle.iter().all(|hit| hit.path != "beta.txt"));

    // The root itself has no relative path and is never a directory hit: only
    // the child directory whose name contains "root" is returned.
    let (root_hits, _, _) = name_scan(&root, "root");
    assert_eq!(hit_paths(&root_hits), vec!["empty-root-dir"]);
    assert_eq!(root_hits[0].kind, HitKind::Dir);
}

#[tokio::test]
async fn directory_hits_stream_all_matches_without_a_page_limit_and_do_not_count_as_scanned_files()
{
    let fixture = Fixture::new("root");
    for index in 0..55 {
        fixture.mkdir(&format!("dirhit-{index:02}"));
    }
    fixture.write("note.txt", "unrelated content\n");
    let root = canonical(fixture.root());

    // Scan layer: all 55 matching directories in one complete ranking.
    let (hits, progress, summary) = name_scan(&root, "dirhit");
    assert_eq!(hits.len(), 55, "no 50-result page limit and no second page");
    assert_eq!(kinds(&hits), vec![HitKind::Dir; 55]);
    assert!(
        progress.is_empty(),
        "directories never count as ordinary files"
    );
    assert!(summary.complete);
    assert_eq!(
        summary.scanned_files, 1,
        "only note.txt is an ordinary file"
    );
    let paths: Vec<String> = hits.iter().map(|hit| hit.path.clone()).collect();
    assert_eq!(
        paths,
        (0..55)
            .map(|index| format!("dirhit-{index:02}"))
            .collect::<Vec<_>>()
    );
    assert!(hits.iter().all(|hit| hit.path_match));

    // HTTP: 55 hit events + done, `scannedFiles` only counts note.txt, no
    // pagination/cursor/offset fields anywhere in the single stream.
    let router = app_for(fixture.root());
    let reply = get(&router, &search_uri("dirhit")).await;
    let stream = stream_events(&reply);
    let counts = assert_stream_contract(&stream);
    assert_eq!(counts.hits, 55);
    assert_eq!(counts.scanned_files, 1);
    assert!(counts.progress.is_empty());
    let streamed = stream_paths(&stream);
    assert_eq!(streamed.len(), 55);
    assert_eq!(streamed[0], "dirhit-00");
    assert_eq!(streamed[54], "dirhit-54");
    for hit in stream_hit_items(&stream) {
        assert_eq!(hit["kind"], "dir");
        assert_eq!(hit["pathMatch"], true);
        assert_eq!(hit["lineCount"], 0);
        assert_eq!(hit["lines"], serde_json::json!([]));
        assert_eq!(hit["href"], "/");
    }
    let body = reply.text();
    for forbidden in [
        "hasMore",
        "nextCursor",
        "invalid_cursor",
        "next_offset",
        "\"items\"",
        "\"partial\"",
    ] {
        assert!(
            !body.contains(forbidden),
            "directory stream must not contain {forbidden}"
        );
    }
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

    // A symlinked directory is a file row, not a directory hit, and is not
    // walked: "linkdir/inside.txt" never exists as a result.
    let (link, _, link_summary) = name_scan(&root, "linkdir");
    assert!(link_summary.complete);
    assert_eq!(hit_paths(&link), vec!["linkdir"]);
    assert_eq!(link[0].kind, HitKind::File);
    assert!(link[0].path_match);

    // Archive containers are path-only file hits; their internals are never
    // scanned for names or content.
    let (archive, _, _) = name_scan(&root, "bundle");
    assert_eq!(hit_paths(&archive), vec!["bundle.zip"]);
    assert_eq!(archive[0].kind, HitKind::File);
    assert!(name_scan(&root, "archinside").0.is_empty());
    assert!(content_scan(&root, "archinside").0.is_empty());

    // Content scope: only the two real text files match; the archive container,
    // the symlinked directory and the empty real directory contribute nothing.
    let (content, _, content_summary) = content_scan(&root, "alpha");
    assert_eq!(
        line_paths(&content),
        vec!["folder.zip/plain.txt", "real/inside.txt"]
    );
    assert!(
        content
            .iter()
            .all(|line| line.line == 1 && line.text == "alpha" && line.locate)
    );
    assert_eq!(content_summary.scanned_files, 3);
    assert!(content_summary.complete);

    // A real directory whose name ends in .zip stays a directory (matching the
    // directory page); its child file is searchable inside it.
    let (zipped, _, _) = name_scan(&root, "folder");
    assert_eq!(
        hit_paths(&zipped),
        vec!["folder.zip", "folder.zip/plain.txt"]
    );
    assert_eq!(kinds(&zipped), vec![HitKind::Dir, HitKind::File]);
    let (real, _, _) = name_scan(&root, "real");
    assert_eq!(
        hit_paths(&real),
        vec!["real", "empty-real", "real/inside.txt"]
    );
    assert_eq!(
        kinds(&real),
        vec![HitKind::Dir, HitKind::Dir, HitKind::File]
    );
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

    // Default scope is `name`; every hit is locate-only (parent directory page).
    let reply = get(&router, &search_uri("docs")).await;
    let stream = stream_events(&reply);
    let counts = assert_stream_contract(&stream);
    assert_eq!(
        stream_paths(&stream),
        vec![
            "docs",
            "docs/empty",
            "docs/features",
            "docs/guide.md",
            "docs/features/a.txt",
        ]
    );
    assert_eq!(counts.hits, 5);
    assert_eq!(counts.scanned_files, 4);
    assert!(counts.progress.is_empty());
    for (path, href, kind) in [
        ("docs", "/", "dir"),
        ("docs/empty", "/docs/", "dir"),
        ("docs/features", "/docs/", "dir"),
        ("docs/guide.md", "/docs/", "file"),
        ("docs/features/a.txt", "/docs/features/", "file"),
    ] {
        let hit = stream_item(&stream, path);
        assert_eq!(
            sorted_keys(hit),
            vec!["href", "kind", "lineCount", "lines", "path", "pathMatch"],
            "{path}"
        );
        assert_eq!(hit["kind"], kind, "{path}");
        assert_eq!(hit["href"], href, "{path}");
        assert_eq!(hit["path"], path, "{path}");
        assert_eq!(hit["pathMatch"], true, "{path}");
        assert_eq!(hit["lineCount"], 0, "{path}");
        assert_eq!(hit["lines"], serde_json::json!([]), "{path}");
    }

    // Nested directory hrefs are URL-encoded and point at the parent page; a
    // directory hit never opens the directory itself.
    let reply = get(&router, &search_uri("空")).await;
    let stream = stream_events(&reply);
    assert_eq!(stream_paths(&stream), vec!["中文 目录/空 子目录"]);
    let dir = stream_item(&stream, "中文 目录/空 子目录");
    assert_eq!(dir["kind"], "dir");
    assert_eq!(dir["pathMatch"], true);
    assert_eq!(dir["lineCount"], 0);
    assert_eq!(dir["lines"], serde_json::json!([]));
    assert_eq!(
        dir["href"],
        format!("{}/", url_path("中文 目录")),
        "a nested directory hit links to its parent directory page"
    );

    // A no-match query is an empty complete stream (one done event, no hits).
    let reply = get(&router, &search_uri("zzz-nothing")).await;
    let stream = stream_events(&reply);
    let counts = assert_stream_contract(&stream);
    assert_eq!(counts.hits, 0);
    assert_eq!(counts.scanned_files, 4);
    assert_eq!(
        stream.len(),
        1,
        "no-match name stream is only the done event"
    );
    assert_eq!(reply.status, StatusCode::OK);
}
