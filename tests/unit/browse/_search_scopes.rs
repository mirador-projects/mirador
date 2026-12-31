//! BRW-12: search scopes (name / content) unit and HTTP contract tests.
//!
//! Covers scope parsing/validation, name-scope global ranking (basename tier ->
//! depth -> path) and offset pagination, content-only results (no directories,
//! no path-only hits), v2 cursors bound to scope and root prefix, and the HTTP
//! JSON/href contract for the name and content scopes.

use std::path::Path;
use std::time::Duration;

use axum::Router;
use axum::http::StatusCode;
use mirador::server::search::{
    HitKind, SearchBudget, SearchQueryError, SearchScope, StopReason, decode_cursor, encode_cursor,
    parse_scope, scan_content_page, scan_names_page, scan_root,
};
use mirador::server::{AppState, app};

use crate::common::*;

fn app_for(root: &Path) -> Router {
    app(AppState::new(canonical(root), 0))
}

fn multi_app_for(entries: &[(&str, &Path)]) -> Router {
    use mirador::roots::{RootEntry, RootName, RootSet};
    let roots = entries
        .iter()
        .map(|(name, path)| {
            RootEntry::new(RootName::parse(name).expect("root name"), canonical(path))
        })
        .collect();
    let set = RootSet::from_entries(roots).expect("root set");
    app(AppState::with_roots(set, 0))
}

fn search_uri(scope: &str, query: &str) -> String {
    format!(
        "/_search?__mirador=search&q={}&scope={}",
        url_segment(query),
        url_segment(scope)
    )
}

fn json_paths(json: &serde_json::Value) -> Vec<&str> {
    json["items"]
        .as_array()
        .expect("items array")
        .iter()
        .map(|item| item["path"].as_str().expect("item path"))
        .collect()
}

fn scan_paths(outcome: &mirador::server::search::NameOutcome) -> Vec<&str> {
    outcome.items.iter().map(|hit| hit.path.as_str()).collect()
}

#[test]
fn scope_query_parameter_is_validated() {
    assert_eq!(parse_scope(None), Ok(SearchScope::All));
    assert_eq!(parse_scope(Some("q=x")), Ok(SearchScope::All));
    assert_eq!(parse_scope(Some("scope=all")), Ok(SearchScope::All));
    assert_eq!(parse_scope(Some("scope=name")), Ok(SearchScope::Name));
    assert_eq!(parse_scope(Some("scope=content")), Ok(SearchScope::Content));
    assert_eq!(parse_scope(Some("%73cope=name")), Ok(SearchScope::Name));
    // Duplicate scope keeps the last value (same convention as q/cursor).
    assert_eq!(
        parse_scope(Some("scope=name&scope=content")),
        Ok(SearchScope::Content)
    );
    for raw in [
        "scope=",
        "scope=NAME",
        "scope=text",
        "scope=names",
        "scope=all,name",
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
    assert_eq!(SearchScope::All.as_str(), "all");
    assert_eq!(SearchScope::Name.as_str(), "name");
    assert_eq!(SearchScope::Content.as_str(), "content");
    assert_eq!(SearchQueryError::InvalidScope.code(), "invalid_scope");
}

#[test]
fn name_scope_ranks_exact_prefix_substring_and_path_then_depth() {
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
    let budget = SearchBudget::default();

    // Tier 0 exact basename (shallow first), then prefix, substring, path-only;
    // within a tier fewer path segments win (parents precede children).
    let outcome = scan_names_page(&root, "FIXTURE", &budget, 0);
    assert_eq!(
        scan_paths(&outcome),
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
    assert_eq!(outcome.items[0].kind, HitKind::Dir);
    assert_eq!(outcome.items[1].kind, HitKind::File);
    assert_eq!(outcome.items[2].kind, HitKind::Dir);
    assert!(outcome.items.iter().all(|hit| hit.path_match));
    assert!(
        outcome
            .items
            .iter()
            .all(|hit| hit.line_count == 0 && hit.lines.is_empty())
    );
    assert_eq!(outcome.stop, StopReason::Complete);
    assert!(!outcome.partial);
    assert_eq!(outcome.next_offset, None);
    // The path walk visits all 6 ordinary files (metadata only).
    assert_eq!(outcome.scanned_files, 6);

    // A query containing a slash cannot match a basename tier: everything is
    // path-only and ordered by depth then path.
    let nested = scan_names_page(&root, "fixture/", &budget, 0);
    assert_eq!(
        scan_paths(&nested),
        vec!["fixture/deep", "fixture/sub.txt", "fixture/deep/x.txt"]
    );
    // The root itself is never a hit.
    let root_query = scan_names_page(&root, "root", &budget, 0);
    assert!(root_query.items.iter().all(|hit| !hit.path.is_empty()));
    // No match and empty query both yield an empty complete page.
    for query in ["zzzz", "  "] {
        let empty = scan_names_page(&root, query, &budget, 0);
        assert!(empty.items.is_empty(), "{query}");
        assert_eq!(empty.stop, StopReason::Complete);
        assert_eq!(empty.next_offset, None);
    }
}

#[test]
fn name_scope_pages_globally_by_offset_and_guards_the_walk_with_time() {
    let fixture = Fixture::new("root");
    for index in 0..55 {
        fixture.mkdir(&format!("item-{index:02}"));
    }
    fixture.write("item-extra.txt", "plain\n");
    let root = canonical(fixture.root());
    let budget = SearchBudget::default();

    let first = scan_names_page(&root, "item", &budget, 0);
    assert_eq!(first.items.len(), 50);
    assert_eq!(first.stop, StopReason::Results);
    assert!(!first.partial);
    assert_eq!(first.next_offset, Some(50));
    // The name walk always covers the whole tree (metadata only), so the one
    // ordinary file is counted on every page; directories are not counted.
    assert_eq!(first.scanned_files, 1, "only item-extra.txt is a file");
    assert_eq!(first.items.first().expect("first").path, "item-00");
    assert_eq!(first.items.last().expect("last").path, "item-49");

    let second = scan_names_page(&root, "item", &budget, 50);
    assert_eq!(
        scan_paths(&second),
        vec![
            "item-50",
            "item-51",
            "item-52",
            "item-53",
            "item-54",
            "item-extra.txt",
        ]
    );
    assert_eq!(second.stop, StopReason::Complete);
    assert!(!second.partial);
    assert_eq!(second.next_offset, None);
    assert_eq!(second.scanned_files, 1, "only item-extra.txt is a file");

    // An offset past the end is an empty complete page, never a loop.
    let past = scan_names_page(&root, "item", &budget, 1000);
    assert!(past.items.is_empty());
    assert_eq!(past.stop, StopReason::Complete);
    assert_eq!(past.next_offset, None);

    // The time budget guards the full-tree path walk: no cursor is issued when
    // it expires, and the page reports partial/time.
    let zero = SearchBudget {
        time_budget: Duration::ZERO,
        ..SearchBudget::default()
    };
    let timed_out = scan_names_page(&root, "item", &zero, 0);
    assert!(timed_out.items.is_empty());
    assert!(timed_out.partial);
    assert_eq!(timed_out.stop, StopReason::Time);
    assert_eq!(timed_out.next_offset, None);
    assert_eq!(timed_out.scanned_files, 0);
}

#[test]
fn content_scope_returns_only_content_hits_ordered_by_path() {
    let fixture = Fixture::new("root");
    fixture.write("a.md", "needle alpha\n");
    fixture.write("docs/hit.md", "first\nneedle line\n");
    fixture.write("docs/needle-path.txt", "no match here\n");
    fixture.write("needle-dir/keep.txt", "no match\n");
    fixture.write("z-needle.md", "needle z\n");
    fixture.write_bytes("binary.png", b"needle in png");
    fixture.write_bytes("archive.zip", b"needle in zip");
    let root = canonical(fixture.root());
    let budget = SearchBudget::default();

    // Content scope: only files with matched lines; no directories, no
    // path-only hits, no binary/archive content. Ordering is by lowercased
    // path only, so "a.md" (not a path match) precedes "z-needle.md" (a path
    // match) -- unlike the legacy all scope, which ranks path matches first.
    let content = scan_content_page(&root, "needle", &budget, 0);
    assert_eq!(
        content
            .items
            .iter()
            .map(|hit| hit.path.as_str())
            .collect::<Vec<_>>(),
        vec!["a.md", "docs/hit.md", "z-needle.md"]
    );
    assert!(content.items.iter().all(|hit| hit.kind == HitKind::File));
    for hit in &content.items {
        assert!(hit.line_count > 0, "{}", hit.path);
        assert!(!hit.lines.is_empty(), "{}", hit.path);
    }
    let path_match_of = |path: &str| {
        content
            .items
            .iter()
            .find(|hit| hit.path == path)
            .unwrap_or_else(|| panic!("missing {path}"))
            .path_match
    };
    assert!(!path_match_of("a.md"));
    assert!(path_match_of("z-needle.md"));
    assert_eq!(content.stop, StopReason::Complete);
    // Ordinary files visited: a.md, docs/hit.md, docs/needle-path.txt,
    // needle-dir/keep.txt, z-needle.md, binary.png, archive.zip.
    assert_eq!(content.scanned_files, 7);

    // The legacy all scope still ranks path matches before content-only hits
    // and still includes directories and path-only files.
    let all = scan_root(&root, "needle", &budget);
    assert_eq!(
        all.items
            .iter()
            .map(|hit| hit.path.as_str())
            .collect::<Vec<_>>(),
        vec![
            "docs/needle-path.txt",
            "needle-dir",
            "needle-dir/keep.txt",
            "z-needle.md",
            "a.md",
            "docs/hit.md",
        ]
    );
}

#[test]
fn content_scope_pagination_keeps_walk_skip_semantics() {
    let fixture = Fixture::new("root");
    for index in 0..55 {
        fixture.write(&format!("c-{index:02}.txt"), "contenthit\n");
    }
    fixture.write("only-path-contenthit.txt", "no match\n");
    let root = canonical(fixture.root());
    let budget = SearchBudget::default();
    let first = scan_content_page(&root, "contenthit", &budget, 0);
    assert_eq!(first.items.len(), 50);
    assert_eq!(first.stop, StopReason::Results);
    assert!(!first.partial);
    // root + c-00..c-49 consumed; the 51st hit c-50 is re-read next page.
    assert_eq!(first.next_skip, Some(51));
    assert_eq!(first.scanned_files, 51);
    let second = scan_content_page(&root, "contenthit", &budget, 51);
    assert_eq!(
        second
            .items
            .iter()
            .map(|hit| hit.path.as_str())
            .collect::<Vec<_>>(),
        vec!["c-50.txt", "c-51.txt", "c-52.txt", "c-53.txt", "c-54.txt"]
    );
    assert_eq!(second.stop, StopReason::Complete);
    assert_eq!(second.next_skip, None);
    // c-50..c-54 + the path-only file are inspected on the second page.
    assert_eq!(second.scanned_files, 6);
}

#[tokio::test]
async fn scope_http_returns_scoped_items_and_binds_cursors_to_scope_and_root() {
    let fixture = Fixture::new("root");
    fixture.mkdir("fixture/empty");
    fixture.write("fixture/guide.md", "alpha\n");
    fixture.write("docs/guide.md", "needle in docs\n");
    fixture.write("needle.md", "needle in file\n");
    let router = app_for(fixture.root());

    // Default scope remains the legacy mixed list (all).
    let default = get(&router, "/_search?__mirador=search&q=needle").await;
    assert_eq!(default.status, StatusCode::OK);
    let default_json = default.json();
    assert_eq!(
        json_paths(&default_json),
        vec!["needle.md", "docs/guide.md"]
    );
    assert_eq!(default_json["items"][0]["kind"], "file");
    assert_eq!(default_json["items"][0]["href"], "/");
    assert_eq!(
        default_json["items"][1]["lines"][0]["href"],
        "/docs/guide.md?raw=1#L1C1-6"
    );

    // Name scope: file and directory rows in global rank order; both hrefs
    // point at the parent directory page; no content lines anywhere.
    let name = get(&router, &search_uri("name", "fixture")).await;
    assert_eq!(name.status, StatusCode::OK);
    let name_json = name.json();
    assert_eq!(
        json_paths(&name_json),
        vec!["fixture", "fixture/empty", "fixture/guide.md"]
    );
    assert_eq!(name_json["items"][0]["kind"], "dir");
    assert_eq!(name_json["items"][0]["href"], "/");
    assert_eq!(name_json["items"][1]["kind"], "dir");
    assert_eq!(name_json["items"][1]["href"], "/fixture/");
    assert_eq!(name_json["items"][2]["kind"], "file");
    assert_eq!(name_json["items"][2]["href"], "/fixture/");
    assert_eq!(name_json["items"][2]["pathMatch"], true);
    for entry in name_json["items"].as_array().expect("items") {
        assert_eq!(entry["lineCount"], 0, "{entry}");
        assert_eq!(entry["lines"], serde_json::json!([]), "{entry}");
    }
    // The name scope never includes content-only files.
    let name_hit = get(&router, &search_uri("name", "needle")).await;
    assert_eq!(json_paths(&name_hit.json()), vec!["needle.md"]);

    // Content scope: only content hits (no directory rows, no path-only rows),
    // ordered by path; a path-matching file still appears as a content hit.
    let content = get(&router, &search_uri("content", "needle")).await;
    assert_eq!(content.status, StatusCode::OK);
    let content_json = content.json();
    assert_eq!(
        json_paths(&content_json),
        vec!["docs/guide.md", "needle.md"]
    );
    assert_eq!(content_json["items"][0]["kind"], "file");
    assert_eq!(content_json["items"][0]["href"], "/docs/");
    assert_eq!(content_json["items"][0]["lineCount"], 1);
    assert_eq!(
        content_json["items"][0]["lines"][0]["href"],
        "/docs/guide.md?raw=1#L1C1-6"
    );

    // Invalid scope is a JSON 400 with the documented error code; HEAD keeps
    // JSON headers, Content-Length 0 and an empty body.
    let bad = get(&router, &search_uri("bad", "needle")).await;
    assert_eq!(bad.status, StatusCode::BAD_REQUEST);
    assert_eq!(bad.json(), serde_json::json!({ "error": "invalid_scope" }));
    let empty_scope = get(&router, &search_uri("", "needle")).await;
    assert_eq!(empty_scope.status, StatusCode::BAD_REQUEST);
    assert_eq!(
        empty_scope.json(),
        serde_json::json!({ "error": "invalid_scope" })
    );
    let bad_head = head(&router, &search_uri("bad", "needle")).await;
    assert_eq!(bad_head.status, StatusCode::BAD_REQUEST);
    assert_eq!(
        bad_head.header("content-type"),
        "application/json; charset=utf-8"
    );
    assert_eq!(bad_head.header("content-length"), "0");
    assert!(bad_head.body.is_empty());
    // Malformed percent encoding stays the shared invalid_query error.
    let malformed = get(&router, "/_search?__mirador=search&q=x&scope=%ZZ").await;
    assert_eq!(malformed.status, StatusCode::BAD_REQUEST);
    assert_eq!(
        malformed.json(),
        serde_json::json!({ "error": "invalid_query" })
    );

    // Content-scope cursor (walk skip) is v2.content.<n>; replay works, but a
    // cursor is rejected in another scope.
    let many = Fixture::new("many");
    for index in 0..55 {
        many.write(&format!("n-{index:02}.txt"), "contenthit\n");
    }
    let many_router = app_for(many.root());
    let many_content = get(&many_router, &search_uri("content", "contenthit")).await;
    let content_cursor = many_content.json()["nextCursor"]
        .as_str()
        .expect("content cursor")
        .to_string();
    assert!(
        content_cursor.starts_with("v2.content.51."),
        "{content_cursor}"
    );
    let replay = get(
        &many_router,
        &format!(
            "{}&cursor={}",
            search_uri("content", "contenthit"),
            url_segment(&content_cursor)
        ),
    )
    .await;
    assert_eq!(replay.status, StatusCode::OK);
    assert_eq!(replay.json()["items"].as_array().expect("items").len(), 5);
    let cross_scope = get(
        &many_router,
        &format!(
            "{}&cursor={}",
            search_uri("all", "contenthit"),
            url_segment(&content_cursor)
        ),
    )
    .await;
    assert_eq!(cross_scope.status, StatusCode::BAD_REQUEST);
    assert_eq!(
        cross_scope.json(),
        serde_json::json!({ "error": "invalid_cursor" })
    );

    // Name scope offset cursor: 55 matching directories + a file -> 50 + 6.
    let dirs = Fixture::new("dirs");
    for index in 0..55 {
        dirs.mkdir(&format!("item-{index:02}"));
    }
    dirs.write("item-extra.txt", "plain\n");
    let dirs_router = app_for(dirs.root());
    let first = get(&dirs_router, &search_uri("name", "item")).await;
    let first_json = first.json();
    assert_eq!(first_json["items"].as_array().expect("items").len(), 50);
    assert_eq!(first_json["stop"], "results");
    let name_cursor = first_json["nextCursor"]
        .as_str()
        .expect("name cursor")
        .to_string();
    assert!(name_cursor.starts_with("v2.name.50."), "{name_cursor}");
    let second = get(
        &dirs_router,
        &format!(
            "{}&cursor={}",
            search_uri("name", "item"),
            url_segment(&name_cursor)
        ),
    )
    .await;
    let second_json = second.json();
    assert_eq!(second_json["items"].as_array().expect("items").len(), 6);
    assert_eq!(second_json["stop"], "complete");
    assert!(second_json["nextCursor"].is_null());
    let name_on_content = get(
        &dirs_router,
        &format!(
            "{}&cursor={}",
            search_uri("content", "item"),
            url_segment(&name_cursor)
        ),
    )
    .await;
    assert_eq!(name_on_content.status, StatusCode::BAD_REQUEST);
    assert_eq!(
        name_on_content.json(),
        serde_json::json!({ "error": "invalid_cursor" })
    );

    // Legacy v1 cursors are invalid.
    let legacy = encode_cursor(SearchScope::All, "needle", "/", 1).replace("v2.all.", "v1.");
    let legacy_reply = get(
        &router,
        &format!(
            "{}&cursor={}",
            search_uri("all", "needle"),
            url_segment(&legacy)
        ),
    )
    .await;
    assert_eq!(legacy_reply.status, StatusCode::BAD_REQUEST);
    assert_eq!(
        legacy_reply.json(),
        serde_json::json!({ "error": "invalid_cursor" })
    );

    // Multi-root: content cursors are bound to the root prefix.
    let alpha = Fixture::new("alpha");
    let beta = Fixture::new("beta");
    for index in 0..55 {
        alpha.write(&format!("f-{index:02}.txt"), "needle\n");
        beta.write(&format!("f-{index:02}.txt"), "needle\n");
    }
    let multi = multi_app_for(&[("alpha", alpha.root()), ("beta", beta.root())]);
    let alpha_page = get(
        &multi,
        "/alpha/_search?__mirador=search&q=needle&scope=content",
    )
    .await;
    let alpha_cursor = alpha_page.json()["nextCursor"]
        .as_str()
        .expect("alpha cursor")
        .to_string();
    assert!(alpha_cursor.starts_with("v2.content.51."), "{alpha_cursor}");
    let cross_root = get(
        &multi,
        &format!(
            "/beta/_search?__mirador=search&q=needle&scope=content&cursor={}",
            url_segment(&alpha_cursor)
        ),
    )
    .await;
    assert_eq!(cross_root.status, StatusCode::BAD_REQUEST);
    assert_eq!(
        cross_root.json(),
        serde_json::json!({ "error": "invalid_cursor" })
    );
    let same_root = get(
        &multi,
        &format!(
            "/alpha/_search?__mirador=search&q=needle&scope=content&cursor={}",
            url_segment(&alpha_cursor)
        ),
    )
    .await;
    assert_eq!(same_root.status, StatusCode::OK);
    assert_eq!(
        same_root.json()["items"].as_array().expect("items").len(),
        5
    );
    // The token checksum is bound to scope.
    assert_eq!(
        decode_cursor(&content_cursor, SearchScope::Content, "contenthit", "/"),
        Some(51)
    );
    assert_eq!(
        decode_cursor(&content_cursor, SearchScope::All, "contenthit", "/"),
        None
    );
}
