//! SCH-04: counts, truncation, empty states and no-JS HTML.

use super::support::*;
use axum::http::StatusCode;

fn display_list(html: &str) -> Vec<String> {
    groups(html)
        .into_iter()
        .map(|group| group.display())
        .collect()
}

#[tokio::test]
async fn exact_totals_break_down_files_folders_and_results() {
    let state = fixture_state("SCH-04");
    let page = get(&state, "/search?__mirador=search&q=countneedle").await;
    assert_eq!(page.status, StatusCode::OK);
    assert_eq!(
        meta_labels(&page.body),
        ["3 个文件", "1 个文件夹", "7 条结果"]
    );
    assert_eq!(meta(&page.body).unwrap().exact, "1");
    assert_eq!(body_attrs(&page.body), " data-search-state=\"exact\"");
    assert!(!page.body.contains("已显示"));
    assert!(!page.body.contains("data-search-more"));
    assert!(!page.body.contains("data-search-truncated"));
    assert!(!page.body.contains("data-search-from-cursor"));

    assert_eq!(
        display_list(&page.body),
        [
            "countneedle-folder/",
            "countneedle-body.md",
            "countneedle-name.md",
            "countneedle-other.txt",
        ]
    );
    let parsed = groups(&page.body);
    assert_eq!(parsed[0].kind, "folder");
    assert_eq!(parsed[0].hits, 1, "a folder result contributes one result");
    assert_eq!(parsed[1].kind, "doc");
    assert_eq!(parsed[1].match_kind, "name");
    assert_eq!(parsed[1].hits, 3, "basename + two content lines");
    assert_eq!(parsed[1].plain_count(), "3 条结果");
    assert_eq!(parsed[2].hits, 1);
    assert_eq!(parsed[3].kind, "text");
    assert_eq!(parsed[3].hits, 2, "basename + one content line");

    // No-JS/server HTML never pre-highlights and never embeds a loading layer.
    assert!(!page.body.contains("<mark"));
    assert!(!page.body.contains("loading-overlay"));
    assert!(page.body.contains("data-page=\"search\""));
    assert!(page.body.contains("class=\"search-page-form\""));
    assert!(page.body.contains("name=\"__mirador\" value=\"search\""));
}

#[tokio::test]
async fn folder_only_results_and_zero_result_pages() {
    let state = fixture_state("SCH-04");
    let folder = get(&state, "/search?__mirador=search&q=countneedle-folder").await;
    assert_eq!(
        meta_labels(&folder.body),
        ["0 个文件", "1 个文件夹", "1 条结果"]
    );
    let parsed = groups(&folder.body);
    assert_eq!(parsed.len(), 1);
    assert_eq!(parsed[0].display(), "countneedle-folder/");
    assert_eq!(parsed[0].kind, "folder");
    assert_eq!(parsed[0].hits, 1);
    assert_eq!(parsed[0].plain_href(), "/countneedle-folder/");
    assert_eq!(hits(&folder.body).len(), 0);
    assert!(
        group_sections(&folder.body)[0]
            .find("class=\"hit\"")
            .is_none()
    );

    let none = get(&state, "/search?__mirador=search&q=zzz").await;
    assert_eq!(meta_labels(&none.body), ["0 个文件", "0 条结果"]);
    assert_eq!(meta(&none.body).unwrap().exact, "1");
    assert_eq!(body_attrs(&none.body), " data-search-state=\"exact\"");
    assert!(
        none.body
            .contains("没有找到相关内容。请换一个更短的关键词。")
    );
    assert!(!none.body.contains("这一轮搜索了"));
    assert!(more_link(&none.body).is_none());

    // A cursor page with no results is a partial from-cursor page and uses
    // the final empty-state copy, prefixed 已显示 counts.
    let cursor_empty = get(&state, "/search?__mirador=search&q=zzz&cursor=10000000").await;
    assert_eq!(groups(&cursor_empty.body).len(), 0);
    assert_eq!(
        meta_labels(&cursor_empty.body),
        ["已显示 0 个文件", "已显示 0 条结果"]
    );
    assert_eq!(meta(&cursor_empty.body).unwrap().exact, "0");
    assert!(body_attrs(&cursor_empty.body).contains("data-search-state=\"partial\""));
    assert!(body_attrs(&cursor_empty.body).contains("data-search-from-cursor=\"1\""));
    assert!(!body_attrs(&cursor_empty.body).contains("data-search-more"));
    assert!(
        cursor_empty
            .body
            .contains("没有找到相关内容。请换一个更短的关键词。")
    );
    assert!(!cursor_empty.body.contains("这一轮搜索了"));
}

#[tokio::test]
async fn per_file_cap_marks_partial_and_plus_counts_but_no_continuation() {
    let state = fixture_state("SCH-04");
    let page = get(&state, "/search?__mirador=search&q=truncneedle").await;
    assert_eq!(
        meta_labels(&page.body),
        ["已显示 2 个文件", "已显示 11 条结果"]
    );
    assert_eq!(meta(&page.body).unwrap().exact, "0");
    assert!(body_attrs(&page.body).contains("data-search-state=\"partial\""));
    assert!(body_attrs(&page.body).contains("data-search-truncated=\"1\""));
    assert!(!body_attrs(&page.body).contains("data-search-more"));
    assert!(!body_attrs(&page.body).contains("data-search-from-cursor"));

    let parsed = groups(&page.body);
    assert_eq!(
        display_list(&page.body),
        ["truncneedle-name.md", "manyhits.md"]
    );
    // Name hit + five capped content rows => 6+; content-only file => 5+.
    assert_eq!(parsed[0].match_kind, "name");
    assert_eq!(parsed[0].hits, 6);
    assert_eq!(parsed[0].plain_count(), "6+ 条结果");
    assert!(parsed[0].truncated);
    assert_eq!(parsed[1].match_kind, "content");
    assert_eq!(parsed[1].hits, 5);
    assert_eq!(parsed[1].plain_count(), "5+ 条结果");
    assert!(parsed[1].truncated);
    assert_eq!(hits(&page.body).len(), 10, "five rows per file");
    assert_eq!(
        hit_hrefs(&page.body),
        [
            "/truncneedle-name.md#L1",
            "/truncneedle-name.md#L2",
            "/truncneedle-name.md#L3",
            "/truncneedle-name.md#L4",
            "/truncneedle-name.md#L5",
            "/manyhits.md#L1",
            "/manyhits.md#L2",
            "/manyhits.md#L3",
            "/manyhits.md#L4",
            "/manyhits.md#L5",
        ]
    );
    // Truncation is reported per file and in the body/result counts; it does
    // not invent a continuation link.
    assert_eq!(page.body.matches("data-truncated=\"1\"").count(), 2);
    assert!(more_link(&page.body).is_none());
    assert!(!page.body.contains("这一轮搜索了"));
}

#[tokio::test]
async fn initial_empty_batch_with_more_explains_scanned_files() {
    let state = build_state(
        &fixture_root("SCH-04"),
        Options::default().search_limits(limits(1, 60_000, 100, 100, 5)),
    );
    let first = get(&state, "/search?__mirador=search&q=truncneedle").await;
    assert_eq!(groups(&first.body).len(), 0);
    assert_eq!(
        meta_labels(&first.body),
        ["已显示 0 个文件", "已显示 0 条结果"]
    );
    assert_eq!(meta(&first.body).unwrap().exact, "0");
    assert!(body_attrs(&first.body).contains("data-search-state=\"partial\""));
    assert!(body_attrs(&first.body).contains("data-search-more=\"1\""));
    assert!(
        first
            .body
            .contains("这一轮搜索了 1 个文件，暂未找到。请换一个更短的关键词。")
    );
    assert!(!first.body.contains("没有找到相关内容"));
    let more = more_link(&first.body).unwrap();
    assert_eq!(
        more.plain_note(),
        "这一轮搜索了 1 个文件，还有更多文件未搜索。"
    );
    assert_eq!(
        more.plain_href(),
        "/search?__mirador=search&q=truncneedle&cursor=10000002"
    );

    // Walking to the end with no match replaces the per-batch copy with the
    // final empty state on a from-cursor page.
    let mut page = get(&state, "/search?__mirador=search&q=nonexistentword").await;
    assert!(
        page.body
            .contains("这一轮搜索了 1 个文件，暂未找到。请换一个更短的关键词。")
    );
    let mut steps = 0;
    while let Some(next) = more_link(&page.body) {
        page = get(&state, &next.plain_href()).await;
        steps += 1;
        assert!(steps < 20, "cursor walk should terminate");
    }
    assert_eq!(steps, 6);
    assert_eq!(groups(&page.body).len(), 0);
    assert_eq!(
        meta_labels(&page.body),
        ["已显示 0 个文件", "已显示 0 条结果"]
    );
    assert!(
        page.body
            .contains("没有找到相关内容。请换一个更短的关键词。")
    );
    assert!(!page.body.contains("这一轮搜索了"));
    assert!(body_attrs(&page.body).contains("data-search-from-cursor=\"1\""));
    assert!(!body_attrs(&page.body).contains("data-search-more"));
}

#[tokio::test]
async fn special_characters_are_escaped_in_queries_results_and_continuation_links() {
    let state = fixture_state("SCH-04");
    let special = get(&state, "/search?__mirador=search&q=special").await;
    let parsed = groups(&special.body);
    assert_eq!(parsed.len(), 1);
    assert_eq!(parsed[0].name, "A&amp;B #tag.md");
    assert_eq!(parsed[0].plain_name(), "A&B #tag.md");
    assert_eq!(parsed[0].href, "/A&amp;B%20%23tag.md");
    assert_eq!(parsed[0].plain_href(), "/A&B%20%23tag.md");
    assert_eq!(
        parsed[0].plain_aria(),
        "打开 A&amp;B #tag.md".replace("&amp;", "&")
    );
    assert_eq!(parsed[0].aria, "打开 A&amp;B #tag.md");
    let hit = &hits(&special.body)[0];
    assert_eq!(hit.href, "/A&amp;B%20%23tag.md#L1");
    assert_eq!(hit.plain_snippet(), "needle special & <tag>");
    assert_eq!(hit.snippet, "needle special &amp; &lt;tag&gt;");
    assert_eq!(hit.aria, "打开 A&amp;B #tag.md 第 1 行");

    let name = get(&state, "/search?__mirador=search&q=a%26b").await;
    let name_groups = groups(&name.body);
    assert_eq!(name_groups.len(), 1);
    assert_eq!(name_groups[0].match_kind, "name");
    assert_eq!(name_groups[0].href, "/A&amp;B%20%23tag.md");

    let hostile = get(&state, "/search?__mirador=search&q=%22%3Cb%3E%26%27").await;
    assert!(
        hostile
            .body
            .contains("<h1>搜索 “&quot;&lt;b&gt;&amp;&#39;”</h1>")
    );
    assert!(hostile.body.contains("value=\"&quot;&lt;b&gt;&amp;&#39;\""));
    assert!(
        hostile
            .body
            .contains("<title>搜索 &quot;&lt;b&gt;&amp;&#39; · mirador</title>")
    );
    assert!(!hostile.body.contains("<b>"));
    assert!(!hostile.body.contains("<script>alert"));

    // Continuation links percent-encode q and dir and HTML-escape the joined
    // query string.
    let temp = temp_root();
    write(temp.path(), "needle-dir/x1.md", "a&b token\n");
    write(temp.path(), "needle-dir/x2.md", "a&b token\n");
    let scoped = build_state(
        temp.path(),
        Options::default().search_limits(limits(100, 60_000, 1, 100, 5)),
    );
    let page = get(&scoped, "/search?__mirador=search&q=a%26b&dir=needle-dir").await;
    assert!(page.body.contains("<h1>搜索 “a&amp;b”</h1>"));
    assert_eq!(page_form_q(&page.body).as_deref(), Some("a&amp;b"));
    let more = more_link(&page.body).unwrap();
    assert_eq!(
        more.href,
        "/search?__mirador=search&amp;q=a%26b&amp;dir=needle%2Ddir&amp;cursor=2"
    );
    assert_eq!(
        more.plain_href(),
        "/search?__mirador=search&q=a%26b&dir=needle%2Ddir&cursor=2"
    );
    let next = get(&scoped, &more.plain_href()).await;
    assert_eq!(display_list(&next.body), ["needle-dir/x2.md"]);
}

#[tokio::test]
async fn body_state_attributes_reflect_each_partial_reason() {
    let state = fixture_state("SCH-04");
    let exact = get(&state, "/search?__mirador=search&q=countneedle").await;
    assert_eq!(body_attrs(&exact.body), " data-search-state=\"exact\"");
    assert_eq!(meta(&exact.body).unwrap().exact, "1");

    let truncated = get(&state, "/search?__mirador=search&q=truncneedle").await;
    let attrs = body_attrs(&truncated.body);
    assert!(attrs.contains("data-search-state=\"partial\""));
    assert!(attrs.contains("data-search-truncated=\"1\""));
    assert!(!attrs.contains("data-search-more"));
    assert!(!attrs.contains("data-search-from-cursor"));

    let more_state = build_state(
        &fixture_root("SCH-04"),
        Options::default().search_limits(limits(1, 60_000, 100, 100, 5)),
    );
    let more_page = get(&more_state, "/search?__mirador=search&q=truncneedle").await;
    let attrs = body_attrs(&more_page.body);
    assert!(attrs.contains("data-search-state=\"partial\""));
    assert!(attrs.contains("data-search-more=\"1\""));
    assert!(!attrs.contains("data-search-truncated"));
    assert!(!attrs.contains("data-search-from-cursor"));

    let cursor = get(
        &state,
        "/search?__mirador=search&q=truncneedle&cursor=10000000",
    )
    .await;
    let attrs = body_attrs(&cursor.body);
    assert!(attrs.contains("data-search-state=\"partial\""));
    assert!(attrs.contains("data-search-from-cursor=\"1\""));
    assert_eq!(meta(&cursor.body).unwrap().exact, "0");
}

#[tokio::test]
async fn initial_empty_query_page_has_no_meta_or_state_attributes() {
    let state = fixture_state("SCH-04");
    let page = get(&state, "/search?__mirador=search").await;
    assert_eq!(page.status, StatusCode::OK);
    assert!(!page.body.contains("class=\"page-meta\""));
    assert!(!page.body.contains("data-search-state"));
    assert!(!page.body.contains("data-search-exact"));
    assert!(page.body.contains("在上方输入关键词开始搜索。"));
    assert!(page.body.contains("<h1>搜索</h1>"));
    assert_eq!(page_form_q(&page.body).as_deref(), Some(""));
    assert_eq!(topbar_q(&page.body).as_deref(), Some(""));
    assert_eq!(
        page_form_placeholder(&page.body).as_deref(),
        Some("搜索文件名和内容")
    );
}
