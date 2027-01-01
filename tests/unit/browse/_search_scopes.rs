//! BRW-12: search scopes (`name` / `content`) in the single streaming API.
//!
//! Covers scope parsing/validation (default `name`, removed `all` ->
//! `invalid_scope`), name-scope global ranking (basename tier -> depth ->
//! lowercased path) streamed as one complete ranked list, content-scope
//! content-only hits in walk order, and the HTTP default/scope/multi-root
//! contract without pagination, cursors or `all` compatibility.

use std::path::Path;

use axum::Router;
use axum::http::StatusCode;
use mirador::test_support::server::search::{HitKind, SearchQueryError, SearchScope, parse_scope};
use mirador::test_support::server::{AppState, app};

use crate::common::*;

fn app_for(root: &Path) -> Router {
    app(AppState::new(canonical(root), 0).with_isolated_archive_temp())
}

fn multi_app_for(entries: &[(&str, &Path)]) -> Router {
    use mirador::test_support::roots::{RootEntry, RootName, RootSet};
    let roots = entries
        .iter()
        .map(|(name, path)| {
            RootEntry::new(RootName::parse(name).expect("root name"), canonical(path))
        })
        .collect();
    let set = RootSet::from_entries(roots).expect("root set");
    app(AppState::with_roots(set, 0).with_isolated_archive_temp())
}

fn search_uri(scope: &str, query: &str) -> String {
    format!(
        "/_search?__mirador=search&q={}&scope={}",
        url_segment(query),
        url_segment(scope)
    )
}

fn kinds(hits: &[mirador::test_support::server::search::ScanHit]) -> Vec<HitKind> {
    hits.iter().map(|hit| hit.kind).collect()
}

#[test]
fn scope_query_parameter_is_validated() {
    // Absent scope means `name`; only `name` and `content` are accepted.
    assert_eq!(parse_scope(None), Ok(SearchScope::Name));
    assert_eq!(parse_scope(Some("q=x")), Ok(SearchScope::Name));
    assert_eq!(parse_scope(Some("scope=name")), Ok(SearchScope::Name));
    assert_eq!(parse_scope(Some("scope=content")), Ok(SearchScope::Content));
    assert_eq!(parse_scope(Some("%73cope=name")), Ok(SearchScope::Name));
    // Duplicate scope keeps the last value (same convention as q).
    assert_eq!(
        parse_scope(Some("scope=name&scope=content")),
        Ok(SearchScope::Content)
    );
    assert_eq!(
        parse_scope(Some("scope=content&scope=name")),
        Ok(SearchScope::Name)
    );
    // `all` (removed legacy mixed scope), empty and unknown values are rejected.
    for raw in [
        "scope=all",
        "scope=",
        "scope=NAME",
        "scope=text",
        "scope=names",
        "scope=all,name",
        "scope=%61ll",
        "scope=%20",
    ] {
        assert_eq!(
            parse_scope(Some(raw)),
            Err(SearchQueryError::InvalidScope),
            "{raw}"
        );
    }
    // Encoding damage stays the shared invalid_query error.
    assert_eq!(
        parse_scope(Some("scope=%ZZ")),
        Err(SearchQueryError::InvalidQuery)
    );
    assert_eq!(
        parse_scope(Some("scope=content&q=%ZZ")),
        Err(SearchQueryError::InvalidQuery)
    );
    assert_eq!(SearchScope::parse("all"), None);
    assert_eq!(SearchScope::parse("name"), Some(SearchScope::Name));
    assert_eq!(SearchScope::parse("content"), Some(SearchScope::Content));
    assert_eq!(SearchScope::Name.as_str(), "name");
    assert_eq!(SearchScope::Content.as_str(), "content");
    assert_eq!(SearchQueryError::InvalidScope.code(), "invalid_scope");
}

#[test]
fn name_scope_streams_global_ranking_then_depth_then_lowercased_path() {
    let fixture = Fixture::new("root");
    fixture.mkdir("fixture");
    fixture.write("a/b/fixture", "plain\n");
    fixture.mkdir("fixture-dir");
    fixture.write("a/fixture.md", "# Fixture\n");
    fixture.write("my-fixture.txt", "plain\n");
    fixture.write("fixture/sub.txt", "plain\n");
    fixture.write("fixture/deep/x.txt", "plain\n");
    fixture.write("unrelated.md", "nothing\n");
    let root = canonical(fixture.root());

    // Tier 0 exact basename (shallow first), then prefix, substring, path-only;
    // within a tier fewer path segments win (parents precede children) and the
    // lowercased path breaks ties. One complete ranked stream, no pagination.
    let (hits, progress, summary) = name_scan(&root, "FIXTURE");
    assert!(progress.is_empty());
    assert!(summary.complete);
    assert_eq!(
        summary.scanned_files, 6,
        "the path walk visits all 6 ordinary files"
    );
    assert_eq!(
        hit_paths(&hits),
        vec![
            "fixture",
            "a/b/fixture",
            "fixture-dir",
            "a/fixture.md",
            "my-fixture.txt",
            "fixture/deep",
            "fixture/sub.txt",
            "fixture/deep/x.txt",
        ]
    );
    assert_eq!(
        kinds(&hits),
        vec![
            HitKind::Dir,
            HitKind::File,
            HitKind::Dir,
            HitKind::File,
            HitKind::File,
            HitKind::Dir,
            HitKind::File,
            HitKind::File,
        ]
    );
    assert!(hits.iter().all(|hit| hit.path_match));

    // A query containing a slash cannot match a basename tier: everything is
    // path-only and ordered by depth then lowercased path.
    let (nested, _, nested_summary) = name_scan(&root, "fixture/");
    assert!(nested_summary.complete);
    assert_eq!(
        hit_paths(&nested),
        vec!["fixture/deep", "fixture/sub.txt", "fixture/deep/x.txt"]
    );
    assert_eq!(
        kinds(&nested),
        vec![HitKind::Dir, HitKind::File, HitKind::File]
    );

    // The root itself is never a hit (it has no relative path).
    let (root_hits, _, root_summary) = name_scan(&root, "root");
    assert!(root_hits.is_empty());
    assert!(root_summary.complete);
    assert_eq!(root_summary.scanned_files, 6);

    // No match yields an empty complete walk; an empty/blank query never walks.
    let (none, _, none_summary) = name_scan(&root, "zzzz");
    assert!(none.is_empty());
    assert!(none_summary.complete);
    assert_eq!(none_summary.scanned_files, 6);
    for query in ["  ", ""] {
        let (empty, _, empty_summary) = name_scan(&root, query);
        assert!(empty.is_empty(), "{query:?}");
        assert!(empty_summary.complete, "{query:?}");
        assert_eq!(empty_summary.scanned_files, 0, "{query:?}");
    }

    // Lowercased path breaks ties, so name ranking is not the walk order.
    let ordering = Fixture::new("root");
    ordering.write("Beta-hit.txt", "plain\n");
    ordering.write("alpha-hit.txt", "plain\n");
    let ordering_root = canonical(ordering.root());
    let (ranked, _, _) = name_scan(&ordering_root, "hit");
    assert_eq!(hit_paths(&ranked), vec!["alpha-hit.txt", "Beta-hit.txt"]);
    assert!(ranked.iter().all(|hit| hit.kind == HitKind::File));
}

#[test]
fn name_scope_has_no_page_limit_or_offset_and_walks_the_whole_tree() {
    let fixture = Fixture::new("root");
    for index in 0..55 {
        fixture.mkdir(&format!("item-{index:02}"));
    }
    fixture.write("item-extra.txt", "plain\n");
    let root = canonical(fixture.root());

    // All 55 directories and the one file arrive in a single complete ranking:
    // there is no 50-result page, no offset and no cursor.
    let (hits, progress, summary) = name_scan(&root, "item");
    assert_eq!(hits.len(), 56, "55 directories + 1 file in one stream");
    let mut expected: Vec<String> = (0..55).map(|index| format!("item-{index:02}")).collect();
    expected.push("item-extra.txt".to_string());
    let paths: Vec<String> = hits.iter().map(|hit| hit.path.clone()).collect();
    assert_eq!(paths, expected);
    assert!(hits[..55].iter().all(|hit| hit.kind == HitKind::Dir));
    assert_eq!(hits[55].kind, HitKind::File);
    assert!(progress.is_empty());
    assert!(summary.complete);
    assert_eq!(
        summary.scanned_files, 1,
        "only item-extra.txt is an ordinary file"
    );
    assert!(hits.iter().all(|hit| hit.path_match));
}

#[test]
fn content_scope_streams_only_content_hits_in_walk_order() {
    let fixture = Fixture::new("root");
    fixture.write("a.md", "needle alpha\n");
    fixture.write("docs/hit.md", "first\nneedle line\n");
    fixture.write("docs/needle-path.txt", "no match here\n");
    fixture.write("needle-dir/keep.txt", "no match\n");
    fixture.write("z-needle.md", "needle z\n");
    fixture.write_bytes("binary.png", b"needle in png");
    fixture.write_bytes("archive.zip", b"needle in zip");
    let root = canonical(fixture.root());

    // Content scope: one line hit per matched physical line, in walk order;
    // no directories, no path-only hits and no binary/archive content.
    let (content, progress, content_summary) = content_scan(&root, "needle");
    assert!(progress.is_empty());
    assert!(content_summary.complete);
    assert_eq!(content_summary.scanned_files, 7);
    assert_eq!(
        line_paths(&content),
        vec!["a.md", "docs/hit.md", "z-needle.md"]
    );
    let text_of = |path: &str| {
        content
            .iter()
            .find(|line| line.path == path)
            .unwrap_or_else(|| panic!("missing {path}"))
            .text
            .as_str()
    };
    assert_eq!(text_of("a.md"), "needle alpha");
    assert_eq!(text_of("docs/hit.md"), "needle line");
    assert_eq!(text_of("z-needle.md"), "needle z");
    for (path, line_number) in [("a.md", 1), ("docs/hit.md", 2), ("z-needle.md", 1)] {
        let line = content
            .iter()
            .find(|line| line.path == path)
            .unwrap_or_else(|| panic!("missing {path}"));
        assert_eq!(line.line, line_number, "{path}");
        assert!(line.locate, "{path}");
    }
    assert!(content.iter().all(|line| line.path != "needle-dir"));
    assert!(
        content
            .iter()
            .all(|line| line.path != "docs/needle-path.txt")
    );

    // Name scope on the same tree: directories and path-only files match by
    // path; content-only files are absent and nothing is read (no content
    // lines in name hits).
    let (names, _, name_summary) = name_scan(&root, "needle");
    assert!(name_summary.complete);
    assert_eq!(name_summary.scanned_files, 7);
    assert_eq!(
        hit_paths(&names),
        vec![
            "needle-dir",
            "docs/needle-path.txt",
            "z-needle.md",
            "needle-dir/keep.txt",
        ]
    );
    assert_eq!(
        kinds(&names),
        vec![HitKind::Dir, HitKind::File, HitKind::File, HitKind::File]
    );
    assert!(names.iter().all(|hit| hit.path_match));
    assert!(names.iter().all(|hit| hit.path != "a.md"));
    assert!(names.iter().all(|hit| hit.path != "docs/hit.md"));
}

#[test]
fn content_scope_has_no_page_limit_and_excludes_path_only_files() {
    let fixture = Fixture::new("root");
    for index in 0..120 {
        fixture.write(&format!("c-{index:03}.txt"), "contenthit\n");
    }
    fixture.write("only-path-contenthit.txt", "no match\n");
    let root = canonical(fixture.root());

    // 120 matching files arrive as 120 line hits in one complete walk-order
    // stream: no 50/100 page cap, no cursor; the path-only file is inspected
    // but not a hit.
    let (hits, progress, summary) = content_scan(&root, "contenthit");
    assert_eq!(hits.len(), 120, "no 50/100-result page limit");
    let expected: Vec<String> = (0..120).map(|index| format!("c-{index:03}.txt")).collect();
    let paths: Vec<String> = hits.iter().map(|hit| hit.path.clone()).collect();
    assert_eq!(paths, expected);
    assert!(progress.is_empty());
    assert!(summary.complete);
    assert_eq!(summary.scanned_files, 121);
    assert!(
        hits.iter()
            .all(|line| line.line == 1 && line.text == "contenthit" && line.locate)
    );
    assert!(
        hits.iter()
            .all(|hit| hit.path != "only-path-contenthit.txt")
    );

    // The same query in the name scope matches only the path-carrying file.
    let (names, _, name_summary) = name_scan(&root, "contenthit");
    assert_eq!(hit_paths(&names), vec!["only-path-contenthit.txt"]);
    assert!(name_summary.complete);
    assert_eq!(name_summary.scanned_files, 121);
    assert_eq!(names[0].kind, HitKind::File);
}

#[tokio::test]
async fn scope_http_returns_default_name_and_full_streams_without_pagination() {
    let fixture = Fixture::new("root");
    fixture.mkdir("fixture/empty");
    fixture.write("fixture/guide.md", "alpha\n");
    fixture.write("docs/guide.md", "needle in docs\n");
    fixture.write("needle.md", "needle in file\n");
    let router = app_for(fixture.root());

    // Default scope is `name`: only the path match, no content rows and no
    // content-only files.
    let default_reply = get(&router, "/_search?__mirador=search&q=needle").await;
    let default_stream = stream_events(&default_reply);
    let counts = assert_stream_contract(&default_stream);
    assert_eq!(stream_paths(&default_stream), vec!["needle.md"]);
    assert_eq!(counts.scanned_files, 3);
    let hit = stream_item(&default_stream, "needle.md");
    assert_eq!(hit["kind"], "file");
    assert_eq!(hit["href"], "/");
    assert_eq!(hit["pathMatch"], true);
    assert_eq!(hit["lineCount"], 0);
    assert_eq!(hit["lines"], serde_json::json!([]));
    let name_stream = stream_events(&get(&router, &search_uri("name", "needle")).await);
    assert_eq!(stream_paths(&name_stream), stream_paths(&default_stream));
    assert_eq!(assert_stream_contract(&name_stream).scanned_files, 3);

    // Content scope: one line item per matched physical line, in walk order;
    // a path-matching file still appears as a line hit with its line link.
    let content_reply = get(&router, &search_uri("content", "needle")).await;
    let content_stream = stream_events(&content_reply);
    let counts = assert_stream_contract(&content_stream);
    assert_eq!(
        stream_paths(&content_stream),
        vec!["docs/guide.md", "needle.md"]
    );
    assert_eq!(counts.scanned_files, 3);
    let docs_hit = stream_item(&content_stream, "docs/guide.md");
    assert_eq!(docs_hit["kind"], "line");
    assert_eq!(docs_hit["path"], "docs/guide.md");
    assert_eq!(docs_hit["line"], 1);
    assert_eq!(docs_hit["text"], "needle in docs");
    assert_eq!(docs_hit["href"], "/docs/guide.md?raw=1#L1C1-6");
    assert_eq!(docs_hit["locate"], true);
    assert!(docs_hit.get("pathMatch").is_none());
    let needle_hit = stream_item(&content_stream, "needle.md");
    assert_eq!(needle_hit["kind"], "line");
    assert_eq!(needle_hit["line"], 1);
    assert_eq!(needle_hit["text"], "needle in file");
    assert_eq!(needle_hit["href"], "/needle.md?raw=1#L1C1-6");
    assert_eq!(needle_hit["locate"], true);
    for forbidden in [
        "hasMore",
        "nextCursor",
        "invalid_cursor",
        "\"items\"",
        "\"partial\"",
    ] {
        assert!(!content_reply.text().contains(forbidden));
        assert!(!default_reply.text().contains(forbidden));
    }

    // Name scope: file and directory rows in global rank order; both hrefs
    // point at the parent directory page; no content lines anywhere.
    let name_fixture = stream_events(&get(&router, &search_uri("name", "fixture")).await);
    assert_eq!(
        stream_paths(&name_fixture),
        vec!["fixture", "fixture/empty", "fixture/guide.md"]
    );
    for (path, kind, href) in [
        ("fixture", "dir", "/"),
        ("fixture/empty", "dir", "/fixture/"),
        ("fixture/guide.md", "file", "/fixture/"),
    ] {
        let hit = stream_item(&name_fixture, path);
        assert_eq!(hit["kind"], kind, "{path}");
        assert_eq!(hit["href"], href, "{path}");
        assert_eq!(hit["pathMatch"], true, "{path}");
        assert_eq!(hit["lineCount"], 0, "{path}");
        assert_eq!(hit["lines"], serde_json::json!([]), "{path}");
    }

    // The name scope never includes content-only files; the content scope never
    // includes directories or path-only rows.
    let name_needle = stream_events(&get(&router, &search_uri("name", "needle")).await);
    assert!(!stream_paths(&name_needle).contains(&"docs/guide.md".to_string()));
    let content_fixture = stream_events(&get(&router, &search_uri("content", "fixture")).await);
    assert!(stream_paths(&content_fixture).is_empty());
    let counts = assert_stream_contract(&content_fixture);
    assert_eq!(counts.hits, 0);
    assert_eq!(counts.scanned_files, 3);

    // Invalid scope is JSON 400 invalid_scope; HEAD keeps JSON headers, empty
    // body and Content-Length 0.
    for raw in ["all", "", "bad"] {
        let uri = format!("/_search?__mirador=search&q=needle&scope={raw}");
        let reply = get(&router, &uri).await;
        assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{uri}");
        assert_eq!(reply.header("content-type"), JSON_CONTENT_TYPE, "{uri}");
        assert_eq!(reply.header("cache-control"), "no-store", "{uri}");
        assert_eq!(reply.header("x-content-type-options"), "nosniff", "{uri}");
        assert_eq!(
            reply.header("content-length"),
            reply.body.len().to_string(),
            "{uri}"
        );
        assert_eq!(
            reply.json(),
            serde_json::json!({ "error": "invalid_scope" }),
            "{uri}"
        );
        let reply = head(&router, &uri).await;
        assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{uri}");
        assert_eq!(reply.header("content-type"), JSON_CONTENT_TYPE, "{uri}");
        assert_eq!(reply.header("content-length"), "0", "{uri}");
        assert!(reply.body.is_empty(), "{uri}");
    }
    let malformed = get(&router, "/_search?__mirador=search&q=x&scope=%ZZ").await;
    assert_eq!(malformed.status, StatusCode::BAD_REQUEST);
    assert_eq!(
        malformed.json(),
        serde_json::json!({ "error": "invalid_query" })
    );

    // Multi-root: scope applies inside the current root prefix only (no cross-
    // root hits), and a legacy cursor is ignored there too.
    let alpha = Fixture::new("alpha");
    alpha.write("alpha-needle.txt", "alpha-needle\n");
    let beta = Fixture::new("beta");
    beta.write("beta-needle.txt", "beta-needle\n");
    let multi = multi_app_for(&[("alpha", alpha.root()), ("beta", beta.root())]);
    let alpha_content = get(
        &multi,
        "/alpha/_search?__mirador=search&q=needle&scope=content",
    )
    .await;
    let alpha_stream = stream_events(&alpha_content);
    let counts = assert_stream_contract(&alpha_stream);
    assert_eq!(stream_paths(&alpha_stream), vec!["alpha-needle.txt"]);
    assert_eq!(counts.scanned_files, 1);
    let alpha_hit = stream_item(&alpha_stream, "alpha-needle.txt");
    assert_eq!(alpha_hit["kind"], "line");
    assert_eq!(alpha_hit["line"], 1);
    assert_eq!(alpha_hit["text"], "alpha-needle");
    assert_eq!(alpha_hit["href"], "/alpha/alpha-needle.txt#L1C7-12");
    assert_eq!(alpha_hit["locate"], true);
    let alpha_name = stream_events(
        &get(
            &multi,
            "/alpha/_search?__mirador=search&q=needle&scope=name",
        )
        .await,
    );
    assert_eq!(stream_paths(&alpha_name), vec!["alpha-needle.txt"]);
    let beta_content = stream_events(
        &get(
            &multi,
            "/beta/_search?__mirador=search&q=beta-needle&scope=content",
        )
        .await,
    );
    assert_eq!(stream_paths(&beta_content), vec!["beta-needle.txt"]);
    let cross = get(
        &multi,
        "/alpha/_search?__mirador=search&q=beta-needle&scope=content",
    )
    .await;
    let cross_stream = stream_events(&cross);
    assert!(stream_paths(&cross_stream).is_empty());
    assert_eq!(assert_stream_contract(&cross_stream).scanned_files, 1);
    let cross_name = stream_events(
        &get(
            &multi,
            "/alpha/_search?__mirador=search&q=beta-needle&scope=name",
        )
        .await,
    );
    assert!(stream_paths(&cross_name).is_empty());
    let legacy = get(
        &multi,
        "/alpha/_search?__mirador=search&q=needle&scope=content&cursor=v2.content.51.0000000000000000",
    )
    .await;
    let legacy_stream = stream_events(&legacy);
    assert_eq!(stream_paths(&legacy_stream), vec!["alpha-needle.txt"]);
    assert!(!legacy.text().contains("invalid_cursor"));
    let origin = get(&multi, "/_search?__mirador=search&q=needle&scope=content").await;
    assert_eq!(origin.status, StatusCode::NOT_FOUND);
    let bad_scope = get(&multi, "/alpha/_search?__mirador=search&q=needle&scope=all").await;
    assert_eq!(bad_scope.status, StatusCode::BAD_REQUEST);
    assert_eq!(
        bad_scope.json(),
        serde_json::json!({ "error": "invalid_scope" })
    );
}
