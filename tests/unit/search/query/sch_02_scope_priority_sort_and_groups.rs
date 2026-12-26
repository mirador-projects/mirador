//! SCH-02: current-directory priority, sorting and result grouping.

use super::support::*;
use axum::http::StatusCode;

fn displays(html: &str) -> Vec<String> {
    groups(html)
        .into_iter()
        .map(|group| group.display())
        .collect()
}

fn summary(html: &str) -> Vec<(String, String, String, usize, String)> {
    groups(html)
        .into_iter()
        .map(|group| {
            let count = group.plain_count();
            let display = group.display();
            (display, group.kind, group.match_kind, group.hits, count)
        })
        .collect()
}

#[tokio::test]
async fn global_order_is_scope_rank_folder_basename_content_kind_then_path() {
    let state = fixture_state("SCH-02");
    let page = get(&state, "/search?__mirador=search&q=rankneedle").await;
    assert_eq!(page.status, StatusCode::OK);
    assert_eq!(
        meta_labels(&page.body),
        ["10 个文件", "3 个文件夹", "15 条结果"]
    );
    assert_eq!(meta(&page.body).unwrap().exact, "1");

    assert_eq!(
        displays(&page.body),
        [
            "rankneedle-folder/",
            "scope/rankneedle-dir/",
            "zzz-rankneedle-folder/",
            "both-rankneedle.md",
            "rankneedle-name.md",
            "rankneedle-name.txt",
            "scope/scope-rankneedle.txt",
            "rankneedle-blob.bin",
            "alpha-content.md",
            "Beta-content.md",
            "scope/content-scope.md",
            "Zeta-content.md",
            "content-only.txt",
        ]
    );
    let parsed = summary(&page.body);
    assert_eq!(
        parsed[0],
        (
            "rankneedle-folder/".to_string(),
            "folder".to_string(),
            "folder".to_string(),
            1,
            "1 条结果".to_string()
        )
    );
    // Name hit + two content rows => one group with count 3 in the name tier.
    assert_eq!(
        parsed[3],
        (
            "both-rankneedle.md".to_string(),
            "doc".to_string(),
            "name".to_string(),
            3,
            "3 条结果".to_string()
        )
    );
    assert_eq!(parsed[4].2, "name");
    assert_eq!(parsed[5].1, "text");
    assert_eq!(parsed[5].2, "name");
    assert_eq!(parsed[6].1, "text");
    assert_eq!(parsed[7].1, "file");
    assert_eq!(parsed[7].2, "name");
    assert!(
        parsed[8..12]
            .iter()
            .all(|item| item.1 == "doc" && item.2 == "content")
    );
    assert_eq!(parsed[12].1, "text");
    assert_eq!(parsed[12].2, "content");

    // Folder results never carry hit rows; their one result is the folder itself.
    let folder_section = group_sections(&page.body)
        .into_iter()
        .find(|section| section.contains("data-kind=\"folder\""))
        .unwrap();
    assert!(!folder_section.contains("class=\"hit\""));
    let folder = &groups(&page.body)[0];
    assert_eq!(folder.plain_href(), "/rankneedle-folder/");
    assert_eq!(folder.plain_aria(), "打开 rankneedle-folder/");
    assert_eq!(folder.scene.as_deref(), Some("generic"));

    // Stable across identical requests, and case-insensitive query.
    let again = get(&state, "/search?__mirador=search&q=rankneedle").await;
    assert_eq!(groups(&again.body), groups(&page.body));
    let upper = get(&state, "/search?__mirador=search&q=RANKNEEDLE").await;
    assert_eq!(displays(&upper.body), displays(&page.body));
}

#[tokio::test]
async fn scoped_results_put_scope_subtree_phase_zero_first_then_global() {
    let state = fixture_state("SCH-02");
    let global = get(&state, "/search?__mirador=search&q=rankneedle").await;
    let scoped = get(&state, "/search?__mirador=search&q=rankneedle&dir=scope").await;
    assert_eq!(scoped.status, StatusCode::OK);
    assert_eq!(
        displays(&scoped.body),
        [
            "scope/rankneedle-dir/",
            "scope/scope-rankneedle.txt",
            "scope/content-scope.md",
            "rankneedle-folder/",
            "zzz-rankneedle-folder/",
            "both-rankneedle.md",
            "rankneedle-name.md",
            "rankneedle-name.txt",
            "rankneedle-blob.bin",
            "alpha-content.md",
            "Beta-content.md",
            "Zeta-content.md",
            "content-only.txt",
        ]
    );
    // in_scope outranks folder/basename rank: a scoped text name hit and a
    // scoped content-only doc come before every global folder/name hit.
    let scoped_groups = groups(&scoped.body);
    assert_eq!(scoped_groups[0].kind, "folder");
    assert_eq!(scoped_groups[1].kind, "text");
    assert_eq!(scoped_groups[1].match_kind, "name");
    assert_eq!(scoped_groups[2].kind, "doc");
    assert_eq!(scoped_groups[2].match_kind, "content");

    // Scope never filters: counts and global groups remain identical.
    assert_eq!(meta_labels(&scoped.body), meta_labels(&global.body));
    assert_eq!(groups(&scoped.body).len(), groups(&global.body).len());

    // The scope directory's own folder result is skipped in both phases.
    let self_named = get(&state, "/search?__mirador=search&q=scope&dir=scope").await;
    // Both files carry `scope` in the basename (content-scope.md too); the doc
    // name hit sorts before the text name hit.
    assert_eq!(
        displays(&self_named.body),
        ["scope/content-scope.md", "scope/scope-rankneedle.txt"]
    );
    let global_scope = get(&state, "/search?__mirador=search&q=scope").await;
    assert_eq!(
        displays(&global_scope.body),
        [
            "scope/",
            "scope/content-scope.md",
            "scope/scope-rankneedle.txt",
        ]
    );
}

#[tokio::test]
async fn folder_name_and_file_basename_share_a_query_but_sort_by_tier() {
    let state = fixture_state("SCH-02");
    let page = get(&state, "/search?__mirador=search&q=twin").await;
    assert_eq!(
        meta_labels(&page.body),
        ["1 个文件", "1 个文件夹", "3 条结果"]
    );
    let parsed = groups(&page.body);
    assert_eq!(parsed.len(), 2);
    assert_eq!(parsed[0].display(), "twin/");
    assert_eq!(parsed[0].kind, "folder");
    assert_eq!(parsed[0].match_kind, "folder");
    assert_eq!(parsed[0].plain_href(), "/twin/");
    assert_eq!(parsed[0].hits, 1);
    assert!(
        group_sections(&page.body)[0]
            .find("class=\"hit\"")
            .is_none()
    );

    assert_eq!(parsed[1].display(), "twin.md");
    assert_eq!(parsed[1].kind, "doc");
    assert_eq!(parsed[1].match_kind, "name");
    assert_eq!(parsed[1].hits, 2, "basename hit plus the content line");
    assert_eq!(parsed[1].plain_count(), "2 条结果");
    assert_eq!(hit_hrefs(&page.body), ["/twin.md#L1"]);
}

#[tokio::test]
async fn ancestor_directory_name_never_promotes_a_file_basename() {
    let state = fixture_state("SCH-02");
    let page = get(&state, "/search?__mirador=search&q=nested").await;
    assert_eq!(
        meta_labels(&page.body),
        ["0 个文件", "1 个文件夹", "1 条结果"]
    );
    let parsed = groups(&page.body);
    assert_eq!(parsed.len(), 1);
    assert_eq!(parsed[0].display(), "nested/");
    assert_eq!(parsed[0].kind, "folder");
    assert_eq!(parsed[0].match_kind, "folder");
    assert_eq!(parsed[0].plain_href(), "/nested/");
    assert!(!page.body.contains("child.md"));
    assert_eq!(hits(&page.body).len(), 0);

    // The same file matches by its own real basename (`child`).
    let child = get(&state, "/search?__mirador=search&q=child").await;
    let child_groups = groups(&child.body);
    assert_eq!(child_groups.len(), 1);
    assert_eq!(child_groups[0].display(), "nested/child.md");
    assert_eq!(child_groups[0].kind, "doc");
    assert_eq!(child_groups[0].match_kind, "name");
    assert_eq!(child_groups[0].hits, 3, "basename plus two content lines");
}

#[tokio::test]
async fn path_sort_is_case_insensitive_and_unicode_ordered() {
    let state = fixture_state("SCH-02");
    let page = get(&state, "/search?__mirador=search&q=pathneedle").await;
    assert_eq!(meta_labels(&page.body), ["5 个文件", "5 条结果"]);
    assert_eq!(
        displays(&page.body),
        [
            "apathneedle.md",
            "Bpathneedle.md",
            "Zpathneedle.md",
            "中文pathneedle.md",
            "阿pathneedle.md",
        ]
    );
    assert!(groups(&page.body).iter().all(|group| group.kind == "doc"));
}

#[tokio::test]
async fn content_plugin_off_reclassifies_files_and_drops_content_tiers() {
    let state = build_state(
        &fixture_root("SCH-02"),
        Options::default().without_content_search(),
    );
    let page = get(&state, "/search?__mirador=search&q=rankneedle").await;
    assert_eq!(
        meta_labels(&page.body),
        ["5 个文件", "3 个文件夹", "8 条结果"]
    );
    assert_eq!(
        displays(&page.body),
        [
            "rankneedle-folder/",
            "scope/rankneedle-dir/",
            "zzz-rankneedle-folder/",
            "both-rankneedle.md",
            "rankneedle-blob.bin",
            "rankneedle-name.md",
            "rankneedle-name.txt",
            "scope/scope-rankneedle.txt",
        ]
    );
    let parsed = groups(&page.body);
    assert!(parsed[..3].iter().all(|group| group.kind == "folder"));
    assert!(parsed[3..].iter().all(|group| group.kind == "file"));
    assert!(parsed[3..].iter().all(|group| group.match_kind == "name"));
    assert!(parsed[3..].iter().all(|group| group.hits == 1));
    assert!(
        !displays(&page.body)
            .iter()
            .any(|name| name.contains("content"))
    );
    assert_eq!(hit_hrefs(&page.body).len(), 0);
    assert_eq!(
        page_form_placeholder(&page.body).as_deref(),
        Some("搜索文件名")
    );
    assert_eq!(
        topbar_placeholder(&page.body).as_deref(),
        Some("搜索文件名")
    );
}

#[tokio::test]
async fn archive_virtual_paths_are_not_search_scopes() {
    let temp = temp_root();
    let root = temp.path();
    write(root, "doc.md", "rankneedle real\n");
    write_zip(
        &root.join("sample.zip"),
        &[("docs/a.md", b"rankneedle inner\n")],
    );
    let state = state_for(root);
    let page = get(&state, "/search?__mirador=search&q=rankneedle").await;
    assert_eq!(displays(&page.body), ["doc.md"]);
    assert_eq!(meta_labels(&page.body), ["1 个文件", "1 条结果"]);

    let inner = get(&state, "/search?__mirador=search&q=rankneedle+inner").await;
    assert_eq!(groups(&inner.body).len(), 0);
    let zip_name = get(&state, "/search?__mirador=search&q=sample").await;
    let zip_groups = groups(&zip_name.body);
    assert_eq!(zip_groups.len(), 1);
    assert_eq!(zip_groups[0].kind, "file");
    assert_eq!(zip_groups[0].scene.as_deref(), Some("extract"));

    for dir in [
        "sample.zip",
        "sample.zip%2Fdocs",
        "sample.zip%2Fdocs%2Fa.md",
    ] {
        let scoped = get(
            &state,
            &format!("/search?__mirador=search&q=rankneedle&dir={dir}"),
        )
        .await;
        assert_eq!(scoped.status, StatusCode::FOUND, "dir={dir}");
        assert_eq!(scoped.location(), "/search?__mirador=search&q=rankneedle");
    }
    let archive_dir = get(&state, "/sample.zip/docs/").await;
    assert_eq!(archive_dir.status, StatusCode::OK);
    assert_eq!(
        topbar_open_href(&archive_dir.body).as_deref(),
        Some("/search?__mirador=search")
    );
    assert_eq!(topbar_dir_input(&archive_dir.body), None);

    let fallback = get(&state, "/search?__mirador=search&q=rankneedle").await;
    assert_eq!(page_form_dir(&fallback.body), None);
    assert!(
        groups(&fallback.body)
            .iter()
            .any(|group| group.display() == "doc.md")
    );
}

#[tokio::test]
async fn folder_result_shape_and_counts() {
    let state = fixture_state("SCH-02");
    let page = get(&state, "/search?__mirador=search&q=zzz-rankneedle-folder").await;
    assert_eq!(
        meta_labels(&page.body),
        ["0 个文件", "1 个文件夹", "1 条结果"]
    );
    let parsed = groups(&page.body);
    assert_eq!(parsed.len(), 1);
    assert_eq!(parsed[0].display(), "zzz-rankneedle-folder/");
    assert_eq!(parsed[0].kind, "folder");
    assert_eq!(parsed[0].match_kind, "folder");
    assert_eq!(parsed[0].hits, 1);
    assert_eq!(parsed[0].plain_href(), "/zzz-rankneedle-folder/");
    assert_eq!(parsed[0].plain_aria(), "打开 zzz-rankneedle-folder/");
    assert_eq!(parsed[0].plain_count(), "1 条结果");
    assert_eq!(parsed[0].scene.as_deref(), Some("generic"));
    assert_eq!(hits(&page.body).len(), 0);
    assert!(
        group_sections(&page.body)[0]
            .find("class=\"hit\"")
            .is_none()
    );
    assert!(
        page.body
            .contains("<span class=\"badge badge-folder\">文件夹</span>")
    );

    // The folder badge is absent when there are no folder results.
    let no_folder = get(&state, "/search?__mirador=search&q=pathneedle").await;
    assert!(
        !meta_labels(&no_folder.body)
            .iter()
            .any(|label| label.contains("文件夹"))
    );
}
