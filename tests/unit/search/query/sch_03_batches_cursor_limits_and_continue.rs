//! SCH-03: batched scanning, cursor, limits and continued search.

use super::support::*;
use axum::http::StatusCode;
use mirador::limits::{
    Limits, MAX_SEARCH_HITS_PER_FILE, MAX_SEARCH_MAX_GROUPS, MAX_SEARCH_MAX_HITS,
    MAX_SEARCH_SCAN_FILES, MAX_SEARCH_SCAN_TIME_MS, SearchLimits,
};

fn display_list(html: &str) -> Vec<String> {
    groups(html)
        .into_iter()
        .map(|group| group.display())
        .collect()
}

#[test]
fn search_limits_defaults_and_validation_bounds() {
    let limits = Limits::default().search;
    assert_eq!(
        limits,
        SearchLimits {
            scan_files: 2000,
            scan_time_ms: 1200,
            max_groups: 40,
            max_hits: 200,
            hits_per_file: 5,
        }
    );
    assert!(Limits::default().validate().is_ok());

    let cases: [(SearchLimits, &str); 5] = [
        (
            SearchLimits {
                scan_files: 0,
                ..limits
            },
            "搜索单批最多扫描文件数必须大于 0",
        ),
        (
            SearchLimits {
                scan_time_ms: 0,
                ..limits
            },
            "搜索单批扫描时间上限必须大于 0",
        ),
        (
            SearchLimits {
                max_groups: 0,
                ..limits
            },
            "搜索结果最多组数必须大于 0",
        ),
        (
            SearchLimits {
                max_hits: 0,
                ..limits
            },
            "搜索结果最多条数必须大于 0",
        ),
        (
            SearchLimits {
                hits_per_file: 0,
                ..limits
            },
            "搜索单文件最多条数必须大于 0",
        ),
    ];
    for (search, message) in cases {
        let error = Limits {
            search,
            ..Default::default()
        }
        .validate()
        .unwrap_err();
        assert!(error.contains(message), "{error}");
    }

    let upper: [(SearchLimits, &str); 5] = [
        (
            SearchLimits {
                scan_files: MAX_SEARCH_SCAN_FILES + 1,
                ..limits
            },
            "搜索单批最多扫描文件数不能超过",
        ),
        (
            SearchLimits {
                scan_time_ms: MAX_SEARCH_SCAN_TIME_MS + 1,
                ..limits
            },
            "搜索单批扫描时间上限不能超过",
        ),
        (
            SearchLimits {
                max_groups: MAX_SEARCH_MAX_GROUPS + 1,
                ..limits
            },
            "搜索结果最多组数不能超过",
        ),
        (
            SearchLimits {
                max_hits: MAX_SEARCH_MAX_HITS + 1,
                ..limits
            },
            "搜索结果最多条数不能超过",
        ),
        (
            SearchLimits {
                hits_per_file: MAX_SEARCH_HITS_PER_FILE + 1,
                ..limits
            },
            "搜索单文件最多条数不能超过",
        ),
    ];
    for (search, message) in upper {
        let error = Limits {
            search,
            ..Default::default()
        }
        .validate()
        .unwrap_err();
        assert!(error.contains(message), "{error}");
    }
}

#[tokio::test]
async fn scan_files_batches_resume_from_the_next_walk_entry() {
    let limits = limits(2, 60_000, 100, 100, 5);
    let state = build_state(
        &fixture_root("SCH-03"),
        Options::default().search_limits(limits),
    );

    let first = get(&state, "/search?__mirador=search&q=needle").await;
    assert_eq!(first.status, StatusCode::OK);
    assert_eq!(display_list(&first.body), ["doc.md"]);
    assert_eq!(
        meta_labels(&first.body),
        ["已显示 1 个文件", "已显示 1 条结果"]
    );
    assert_eq!(meta(&first.body).unwrap().exact, "0");
    assert!(body_attrs(&first.body).contains("data-search-state=\"partial\""));
    assert!(body_attrs(&first.body).contains("data-search-more=\"1\""));
    assert!(!body_attrs(&first.body).contains("data-search-from-cursor"));
    let more = more_link(&first.body).unwrap();
    assert_eq!(
        more.plain_href(),
        "/search?__mirador=search&q=needle&cursor=10000003"
    );
    assert_eq!(
        more.plain_note(),
        "这一轮搜索了 2 个文件，还有更多文件未搜索。"
    );
    assert!(more.attrs.contains("data-search-more=\"1\""));
    assert!(!more.attrs.contains("data-search-truncated"));

    // Cursor 10000003 skips root, doc.md, manyhits.md and resumes at the next
    // entry; the walk index (not the file scan counter) is what is encoded.
    let second = get(&state, &more.plain_href()).await;
    assert_eq!(
        display_list(&second.body),
        ["needle-notes.md", "nested/child.md"]
    );
    assert_eq!(
        meta_labels(&second.body),
        ["已显示 2 个文件", "已显示 2 条结果"]
    );
    assert!(body_attrs(&second.body).contains("data-search-from-cursor=\"1\""));
    assert!(body_attrs(&second.body).contains("data-search-more=\"1\""));
    assert_eq!(
        more_link(&second.body).unwrap().plain_href(),
        "/search?__mirador=search&q=needle&cursor=10000006"
    );
    assert_eq!(
        more_link(&second.body).unwrap().plain_note(),
        "这一轮搜索了 2 个文件，还有更多文件未搜索。"
    );

    let last = get(&state, &more_link(&second.body).unwrap().plain_href()).await;
    assert_eq!(groups(&last.body).len(), 0);
    assert_eq!(
        meta_labels(&last.body),
        ["已显示 0 个文件", "已显示 0 条结果"]
    );
    assert!(more_link(&last.body).is_none());
    assert!(body_attrs(&last.body).contains("data-search-from-cursor=\"1\""));
    assert!(body_attrs(&last.body).contains("data-search-state=\"partial\""));
    assert!(
        last.body
            .contains("没有找到相关内容。请换一个更短的关键词。")
    );

    // Repeating a cursor is idempotent (compare extracted results, not the
    // per-response CSP nonce).
    let second_again = get(&state, "/search?__mirador=search&q=needle&cursor=10000003").await;
    assert_eq!(groups(&second_again.body), groups(&second.body));
    assert_eq!(meta_labels(&second_again.body), meta_labels(&second.body));
    let first_again = get(&state, "/search?__mirador=search&q=needle").await;
    assert_eq!(groups(&first_again.body), groups(&first.body));
    assert_eq!(meta_labels(&first_again.body), meta_labels(&first.body));

    // Union across batches: every expected file exactly once, in deterministic
    // order inside each batch.
    let mut all: Vec<String> = Vec::new();
    all.extend(display_list(&first.body));
    all.extend(display_list(&second.body));
    assert_eq!(all, ["doc.md", "needle-notes.md", "nested/child.md"]);
}

#[tokio::test]
async fn max_groups_stops_the_batch_and_can_emit_an_empty_continuation() {
    let state = build_state(
        &fixture_root("SCH-03"),
        Options::default().search_limits(limits(2000, 60_000, 2, 200, 5)),
    );
    let first = get(&state, "/search?__mirador=search&q=needle").await;
    assert_eq!(display_list(&first.body), ["needle-notes.md", "doc.md"]);
    assert_eq!(
        meta_labels(&first.body),
        ["已显示 2 个文件", "已显示 2 条结果"]
    );
    let more = more_link(&first.body).unwrap();
    assert_eq!(
        more.plain_href(),
        "/search?__mirador=search&q=needle&cursor=10000004"
    );
    assert_eq!(
        more.plain_note(),
        "这一轮搜索了 3 个文件，还有更多文件未搜索。"
    );
    let second = get(&state, &more.plain_href()).await;
    assert_eq!(display_list(&second.body), ["nested/child.md"]);
    assert!(more_link(&second.body).is_none());
    assert_eq!(meta(&second.body).unwrap().exact, "0");

    // Observed boundary: reaching max_groups always marks `more`, even when
    // the limit was reached on the last matching file. The follow-up cursor
    // page is then an empty from-cursor page.
    let temp = temp_root();
    write(temp.path(), "one.md", "needle\n");
    write(temp.path(), "two.md", "needle\n");
    let exact_state = build_state(
        temp.path(),
        Options::default().search_limits(limits(2000, 60_000, 2, 200, 5)),
    );
    let page = get(&exact_state, "/search?__mirador=search&q=needle").await;
    assert_eq!(display_list(&page.body), ["one.md", "two.md"]);
    let more = more_link(&page.body).unwrap();
    assert_eq!(
        more.plain_href(),
        "/search?__mirador=search&q=needle&cursor=10000003"
    );
    let empty = get(&exact_state, &more.plain_href()).await;
    assert_eq!(groups(&empty.body).len(), 0);
    assert!(more_link(&empty.body).is_none());
    assert!(
        empty
            .body
            .contains("没有找到相关内容。请换一个更短的关键词。")
    );
}

#[tokio::test]
async fn max_hits_budget_excludes_name_hits_and_is_per_batch() {
    let state = build_state(
        &fixture_root("SCH-03"),
        Options::default().search_limits(limits(100, 60_000, 100, 2, 5)),
    );
    let first = get(&state, "/search?__mirador=search&q=needle").await;
    assert_eq!(
        display_list(&first.body),
        ["needle-notes.md", "doc.md", "nested/child.md"]
    );
    // Two content hits (doc + child) consume the budget; the name hit in
    // needle-notes.md is extra, so three results are shown despite max_hits=2.
    assert_eq!(
        meta_labels(&first.body),
        ["已显示 3 个文件", "已显示 3 条结果"]
    );
    assert!(body_attrs(&first.body).contains("data-search-truncated=\"1\""));
    assert!(body_attrs(&first.body).contains("data-search-more=\"1\""));
    let more = more_link(&first.body).unwrap();
    assert!(more.attrs.contains("data-search-truncated=\"1\""));
    assert_eq!(
        more.plain_note(),
        "这一轮搜索了 4 个文件，还有更多文件未搜索。"
    );
    assert_eq!(
        more.plain_href(),
        "/search?__mirador=search&q=needle&cursor=10000006"
    );

    // The budget is per batch; the continuation starts after the last walked
    // entry and finds nothing, with no truncated flag of its own.
    let second = get(&state, &more.plain_href()).await;
    assert_eq!(groups(&second.body).len(), 0);
    assert!(more_link(&second.body).is_none());
    assert!(!body_attrs(&second.body).contains("data-search-truncated"));
    assert!(body_attrs(&second.body).contains("data-search-from-cursor=\"1\""));
    assert!(
        second
            .body
            .contains("没有找到相关内容。请换一个更短的关键词。")
    );

    // Name-only matches never consume the content-hit budget.
    let temp = temp_root();
    for index in 0..6 {
        write(
            temp.path(),
            &format!("namehitneedle-{index}.md"),
            "nothing\n",
        );
    }
    let name_state = build_state(
        temp.path(),
        Options::default().search_limits(limits(100, 60_000, 100, 1, 5)),
    );
    let names = get(&name_state, "/search?__mirador=search&q=namehitneedle").await;
    assert_eq!(groups(&names.body).len(), 6);
    assert_eq!(meta_labels(&names.body), ["6 个文件", "6 条结果"]);
    assert_eq!(meta(&names.body).unwrap().exact, "1");
    assert!(more_link(&names.body).is_none());
    assert!(!body_attrs(&names.body).contains("data-search-truncated"));
}

#[tokio::test]
async fn hits_per_file_caps_rows_and_marks_only_exceeded_files_truncated() {
    let state = fixture_state("SCH-03");
    let default_page = get(&state, "/search?__mirador=search&q=perfiletoken").await;
    let default_groups = groups(&default_page.body);
    assert_eq!(default_groups.len(), 1);
    assert_eq!(default_groups[0].plain_name(), "manyhits.md");
    assert_eq!(default_groups[0].hits, 5, "all five lines match");
    assert!(!default_groups[0].truncated);
    assert_eq!(default_groups[0].plain_count(), "5 条结果");
    assert_eq!(meta(&default_page.body).unwrap().exact, "1");
    assert!(!body_attrs(&default_page.body).contains("data-search-truncated"));
    assert!(more_link(&default_page.body).is_none());
    assert_eq!(hits(&default_page.body).len(), 5);

    let capped_state = build_state(
        &fixture_root("SCH-03"),
        Options::default().search_limits(limits(2000, 60_000, 40, 200, 2)),
    );
    let capped = get(&capped_state, "/search?__mirador=search&q=perfiletoken").await;
    let group = &groups(&capped.body)[0];
    assert_eq!(group.hits, 2);
    assert!(group.truncated);
    assert_eq!(group.plain_count(), "2+ 条结果");
    assert_eq!(
        meta_labels(&capped.body),
        ["已显示 1 个文件", "已显示 2 条结果"]
    );
    assert_eq!(meta(&capped.body).unwrap().exact, "0");
    assert!(body_attrs(&capped.body).contains("data-search-truncated=\"1\""));
    assert!(body_attrs(&capped.body).contains("data-search-state=\"partial\""));
    assert!(!body_attrs(&capped.body).contains("data-search-more"));
    assert!(
        more_link(&capped.body).is_none(),
        "per-file truncation does not stop the scan"
    );
    assert_eq!(hits(&capped.body).len(), 2);
    assert!(capped.body.contains("data-truncated=\"1\""));
}

#[tokio::test]
async fn cursor_parse_failures_clamp_and_phase_encoding_boundaries() {
    let state = fixture_state("SCH-03");
    let full = get(&state, "/search?__mirador=search&q=needle").await;
    let full_display = display_list(&full.body);
    assert_eq!(
        full_display,
        ["needle-notes.md", "doc.md", "nested/child.md"]
    );

    // Non-numeric, negative and usize-overflow cursors all fall back to 0.
    for cursor in ["abc", "-1", "1.5", "999999999999999999999999"] {
        let page = get(
            &state,
            &format!("/search?__mirador=search&q=needle&cursor={cursor}"),
        )
        .await;
        assert_eq!(page.status, StatusCode::OK, "cursor={cursor}");
        assert_eq!(display_list(&page.body), full_display, "cursor={cursor}");
        assert_eq!(meta(&page.body).unwrap().exact, "1", "cursor={cursor}");
    }

    // Without a scope, any cursor below the phase stride is normalized to the
    // start of the global (phase 1) walk.
    for cursor in ["1", "10000000"] {
        let page = get(
            &state,
            &format!("/search?__mirador=search&q=needle&cursor={cursor}"),
        )
        .await;
        assert_eq!(display_list(&page.body), full_display, "cursor={cursor}");
        assert_eq!(meta(&page.body).unwrap().exact, "0");
        assert!(body_attrs(&page.body).contains("data-search-from-cursor=\"1\""));
    }

    // phase * 10_000_000 + index: skipping the root entry changes nothing,
    // skipping root + doc.md drops doc.md from the page.
    let skip_root = get(&state, "/search?__mirador=search&q=needle&cursor=10000001").await;
    assert_eq!(display_list(&skip_root.body), full_display);
    let skip_doc = get(&state, "/search?__mirador=search&q=needle&cursor=10000002").await;
    assert_eq!(
        display_list(&skip_doc.body),
        ["needle-notes.md", "nested/child.md"]
    );
    assert_eq!(
        meta_labels(&skip_doc.body),
        ["已显示 2 个文件", "已显示 2 条结果"]
    );

    let past_end = get(&state, "/search?__mirador=search&q=needle&cursor=10000006").await;
    assert_eq!(groups(&past_end.body).len(), 0);
    assert!(more_link(&past_end.body).is_none());
    assert!(body_attrs(&past_end.body).contains("data-search-from-cursor=\"1\""));

    // 20_000_000 decodes to phase 2 (outside phase 0/1); larger values are
    // clamped to it. The scan loop never runs, yielding an empty from-cursor
    // page without a continuation link.
    for cursor in ["20000000", "20000001", "30000000", "19000000"] {
        let page = get(
            &state,
            &format!("/search?__mirador=search&q=needle&cursor={cursor}"),
        )
        .await;
        assert_eq!(page.status, StatusCode::OK, "cursor={cursor}");
        assert_eq!(groups(&page.body).len(), 0, "cursor={cursor}");
        assert!(more_link(&page.body).is_none(), "cursor={cursor}");
        assert_eq!(meta(&page.body).unwrap().exact, "0", "cursor={cursor}");
        assert_eq!(
            meta_labels(&page.body),
            ["已显示 0 个文件", "已显示 0 条结果"]
        );
        assert!(
            page.body
                .contains("没有找到相关内容。请换一个更短的关键词。")
        );
    }

    // Scoped cursors stay in phase 0 until the scope walk is exhausted.
    let scoped_skip = get(
        &state,
        "/search?__mirador=search&q=needle&dir=nested&cursor=1",
    )
    .await;
    // Skipping the scope dir still walks the child and then phase 1 globals.
    assert_eq!(
        display_list(&scoped_skip.body),
        ["nested/child.md", "needle-notes.md", "doc.md"]
    );
    let scoped_phase1 = get(
        &state,
        "/search?__mirador=search&q=needle&dir=nested&cursor=2",
    )
    .await;
    assert_eq!(
        display_list(&scoped_phase1.body),
        ["needle-notes.md", "doc.md"]
    );
    let scoped_jump = get(
        &state,
        "/search?__mirador=search&q=needle&dir=nested&cursor=10000000",
    )
    .await;
    assert_eq!(
        display_list(&scoped_jump.body),
        display_list(&scoped_phase1.body)
    );
    assert!(body_attrs(&scoped_jump.body).contains("data-search-from-cursor=\"1\""));

    // An empty query ignores the cursor entirely and renders the initial page.
    let empty = get(&state, "/search?__mirador=search&q=&cursor=10000006").await;
    assert_eq!(groups(&empty.body).len(), 0);
    assert!(!empty.body.contains("data-search-state"));
    assert!(empty.body.contains("在上方输入关键词开始搜索。"));
}

#[tokio::test]
async fn cross_phase_batch_keeps_in_scope_first_and_loses_no_results() {
    let temp = temp_root();
    for name in ["s1", "s2", "s3"] {
        write(temp.path(), &format!("scope/{name}.md"), "batchtoken\n");
    }
    for name in ["a1", "a2", "a3"] {
        write(temp.path(), &format!("{name}.md"), "batchtoken\n");
    }
    let state = build_state(
        temp.path(),
        Options::default().search_limits(limits(4, 60_000, 100, 100, 5)),
    );
    let first = get(&state, "/search?__mirador=search&q=batchtoken&dir=scope").await;
    // Phase 0 scans s1..s3, then phase 1 scans root + a1 until the file budget
    // runs out. In-scope groups sort before the global a1.md in this batch.
    assert_eq!(
        display_list(&first.body),
        ["scope/s1.md", "scope/s2.md", "scope/s3.md", "a1.md"]
    );
    let more = more_link(&first.body).unwrap();
    assert_eq!(
        more.plain_note(),
        "这一轮搜索了 4 个文件，还有更多文件未搜索。"
    );
    assert_eq!(
        more.plain_href(),
        "/search?__mirador=search&q=batchtoken&dir=scope&cursor=10000002"
    );
    let second = get(&state, &more.plain_href()).await;
    assert_eq!(display_list(&second.body), ["a2.md", "a3.md"]);
    assert!(more_link(&second.body).is_none());
    assert_eq!(meta(&second.body).unwrap().exact, "0");
    assert!(body_attrs(&second.body).contains("data-search-from-cursor=\"1\""));

    let mut all: Vec<String> = display_list(&first.body);
    all.extend(display_list(&second.body));
    let mut unique = all.clone();
    unique.sort();
    unique.dedup();
    assert_eq!(all.len(), 6);
    assert_eq!(unique.len(), 6, "no duplicates across batches: {all:?}");
    assert_eq!(
        unique,
        [
            "a1.md",
            "a2.md",
            "a3.md",
            "scope/s1.md",
            "scope/s2.md",
            "scope/s3.md",
        ]
    );
}

#[tokio::test]
async fn scan_time_limit_stops_early_and_keeps_scanning_state() {
    let temp = temp_root();
    let padding = "a".repeat(64 * 1024);
    for index in 0..120 {
        write(
            temp.path(),
            &format!("big-{index:03}.md"),
            format!("timetoken {index} {padding}\n"),
        );
    }
    let state = build_state(
        temp.path(),
        Options::default().search_limits(limits(2000, 5, 1000, 1000, 5)),
    );
    let first = get(&state, "/search?__mirador=search&q=timetoken").await;
    assert_eq!(first.status, StatusCode::OK);
    let parsed = groups(&first.body);
    assert!(
        parsed.len() < 120,
        "the wall-clock budget should stop before all 120 files: {}",
        parsed.len()
    );
    let more = more_link(&first.body).expect("time-capped batch must offer continuation");
    assert!(more.plain_href().contains("cursor="));
    assert!(body_attrs(&first.body).contains("data-search-more=\"1\""));
    assert_eq!(meta(&first.body).unwrap().exact, "0");
    assert!(more.plain_note().starts_with("这一轮搜索了 "));
    assert!(more.plain_note().ends_with(" 个文件，还有更多文件未搜索。"));
}
