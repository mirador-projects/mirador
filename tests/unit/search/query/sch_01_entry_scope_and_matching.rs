//! SCH-01: entry, scope, scanning and name/content matching.

use super::support::*;
use axum::http::{Method, StatusCode};

const Q_NEEDLE: &str = "/search?__mirador=search&q=needle";

#[tokio::test]
async fn fixture_needle_matches_expected_groups_and_order() {
    let state = fixture_state("SCH-01");
    let page = get(&state, Q_NEEDLE).await;
    assert_eq!(page.status, StatusCode::OK);
    assert_eq!(
        meta_labels(&page.body),
        ["12 个文件", "1 个文件夹", "15 条结果"]
    );
    assert_eq!(meta(&page.body).unwrap().exact, "1");
    assert!(body_attrs(&page.body).contains("data-search-state=\"exact\""));
    assert!(!page.body.contains("已显示"));

    let names = group_names(&page.body);
    assert_eq!(
        names,
        [
            "needle-folder/",
            "needle-notes.md",
            ".hidden-note.md",
            "big.md",
            "CaseFile.md",
            "doc.md",
            "needle-folder/inside.md",
            "nested/child.md",
            "small.md",
            "data.json",
            "notes.foo",
            "plain.txt",
            "utf16.txt",
        ]
    );
    let parsed = groups(&page.body);
    assert_eq!(parsed[0].kind, "folder");
    assert_eq!(parsed[0].match_kind, "folder");
    assert_eq!(parsed[0].plain_href(), "/needle-folder/");
    assert_eq!(parsed[1].kind, "doc");
    assert_eq!(parsed[1].match_kind, "name");
    assert_eq!(parsed[5].plain_name(), "doc.md");
    assert_eq!(parsed[5].hits, 3);
    assert_eq!(parsed[5].plain_count(), "3 条结果");
    assert_eq!(parsed[9].kind, "text");
    assert!(parsed[9..].iter().all(|group| group.kind == "text"));

    // Content/name hits come from decoded text; known binary, hidden dirs,
    // skipped dirs, symlinks, archive containers and undecodable files do not.
    for absent in [
        "blob.dat",
        "secret.md",
        "skip.md",
        "broken-utf32.md",
        "utf16-nobom.dat",
        "image.png",
        "archive-real.md",
        "search",
    ] {
        assert!(
            !names.iter().any(|name| name.contains(absent)),
            "{absent} should not match q=needle: {names:?}"
        );
    }
    let hit_list = hit_hrefs(&page.body);
    assert!(hit_list.contains(&"/doc.md#L3".to_string()));
    assert!(hit_list.contains(&"/doc.md#L7".to_string()));
    assert!(hit_list.contains(&"/doc.md#L11".to_string()));
    assert!(!hit_list.iter().any(|href| href.contains("blob.dat")));
    assert!(!hit_list.iter().any(|href| href.contains("utf16-nobom.dat")));
}

#[tokio::test]
async fn q_is_trimmed_and_matching_is_case_insensitive() {
    let state = fixture_state("SCH-01");
    let padded = get(&state, "/search?__mirador=search&q=++needle++").await;
    assert_eq!(padded.status, StatusCode::OK);
    assert!(padded.body.contains("<h1>搜索 “needle”</h1>"));
    assert_eq!(topbar_q(&padded.body).as_deref(), Some("needle"));
    assert_eq!(page_form_q(&padded.body).as_deref(), Some("needle"));
    assert_eq!(
        group_names(&padded.body),
        group_names(&get(&state, Q_NEEDLE).await.body)
    );

    let upper = get(&state, "/search?__mirador=search&q=NEEDLE").await;
    assert_eq!(group_names(&upper.body), group_names(&padded.body));
    assert!(upper.body.contains("<h1>搜索 “NEEDLE”</h1>"));

    let mixed = get(&state, "/search?__mirador=search&q=CaseNeedle").await;
    let mixed_groups = groups(&mixed.body);
    assert_eq!(mixed_groups.len(), 1);
    assert_eq!(mixed_groups[0].plain_name(), "CaseFile.md");
    assert_eq!(mixed_groups[0].match_kind, "content");
    assert_eq!(mixed_groups[0].hits, 1);

    // "case" is both in the basename and the body: one group, name tier, count = 1 + 1.
    let both = get(&state, "/search?__mirador=search&q=case").await;
    let both_groups = groups(&both.body);
    assert_eq!(both_groups.len(), 2);
    assert_eq!(both_groups[0].plain_name(), "CaseFile.md");
    assert_eq!(both_groups[0].match_kind, "name");
    assert_eq!(both_groups[0].hits, 2);
    assert_eq!(both_groups[0].plain_count(), "2 条结果");
    assert_eq!(both_groups[1].plain_name(), "doc.md");
    assert_eq!(both_groups[1].match_kind, "content");
}

#[tokio::test]
async fn empty_and_whitespace_queries_render_the_initial_page() {
    let state = fixture_state("SCH-01");
    for uri in [
        "/search?__mirador=search",
        "/search?__mirador=search&q=",
        "/search?__mirador=search&q=+++",
        "/search?__mirador=search&q=%20%20",
    ] {
        let page = get(&state, uri).await;
        assert_eq!(page.status, StatusCode::OK, "{uri}");
        assert!(page.body.contains("<h1>搜索</h1>"), "{uri}");
        assert!(page.body.contains("<title>搜索 · mirador</title>"), "{uri}");
        assert!(page.body.contains("在上方输入关键词开始搜索。"), "{uri}");
        assert!(
            page.body
                .contains("搜索文件名和内容，支持 Markdown 与文本文件。"),
            "{uri}"
        );
        assert!(!page.body.contains("class=\"page-meta\""), "{uri}");
        assert!(!page.body.contains("data-search-state"), "{uri}");
        assert!(page.body.contains("class=\"search-page-form\""), "{uri}");
        assert_eq!(page_form_q(&page.body).as_deref(), Some(""), "{uri}");
        assert_eq!(topbar_q(&page.body).as_deref(), Some(""), "{uri}");
    }
}

#[tokio::test]
async fn multiword_chinese_and_special_query_characters() {
    let state = fixture_state("SCH-01");
    let multi = get(&state, "/search?__mirador=search&q=needle+line").await;
    assert!(multi.body.contains("<h1>搜索 “needle line”</h1>"));
    assert_eq!(group_names(&multi.body), ["doc.md"]);
    assert_eq!(hit_hrefs(&multi.body), ["/doc.md#L3"]);

    let no_cross = get(&state, "/search?__mirador=search&q=needle+folder").await;
    assert_eq!(groups(&no_cross.body).len(), 0);
    assert!(
        no_cross
            .body
            .contains("没有找到相关内容。请换一个更短的关键词。")
    );

    let chinese = get(
        &state,
        "/search?__mirador=search&q=%E5%85%B3%E9%94%AE%E8%AF%8D",
    )
    .await;
    let chinese_groups = groups(&chinese.body);
    assert_eq!(chinese_groups.len(), 1);
    assert_eq!(chinese_groups[0].plain_name(), "中文 关键词.md");
    assert_eq!(chinese_groups[0].match_kind, "name");
    assert_eq!(chinese_groups[0].hits, 3);
    assert_eq!(
        chinese_groups[0].plain_href(),
        "/%E4%B8%AD%E6%96%87%20%E5%85%B3%E9%94%AE%E8%AF%8D.md"
    );
    assert_eq!(
        hit_hrefs(&chinese.body),
        [
            "/%E4%B8%AD%E6%96%87%20%E5%85%B3%E9%94%AE%E8%AF%8D.md#L1",
            "/%E4%B8%AD%E6%96%87%20%E5%85%B3%E9%94%AE%E8%AF%8D.md#L3",
        ]
    );

    let name_only = get(&state, "/search?__mirador=search&q=%E4%B8%AD%E6%96%87").await;
    let name_groups = groups(&name_only.body);
    assert_eq!(name_groups.len(), 1);
    assert_eq!(name_groups[0].match_kind, "name");
    assert_eq!(name_groups[0].hits, 1);

    let special = get(&state, "/search?__mirador=search&q=%22%3Cb%3E%26%27").await;
    assert_eq!(special.status, StatusCode::OK);
    assert!(
        special
            .body
            .contains("<h1>搜索 “&quot;&lt;b&gt;&amp;&#39;”</h1>")
    );
    assert!(special.body.contains("value=\"&quot;&lt;b&gt;&amp;&#39;\""));
    assert!(
        special
            .body
            .contains("<title>搜索 &quot;&lt;b&gt;&amp;&#39; · mirador</title>")
    );
    assert!(!special.body.contains("<b>"));
    assert_eq!(groups(&special.body).len(), 0);
}

#[tokio::test]
async fn content_plugin_off_searches_names_only() {
    let state = build_state(
        &fixture_root("SCH-01"),
        Options::default().without_content_search(),
    );
    let page = get(&state, Q_NEEDLE).await;
    assert_eq!(page.status, StatusCode::OK);
    assert_eq!(
        meta_labels(&page.body),
        ["1 个文件", "1 个文件夹", "2 条结果"]
    );
    let parsed = groups(&page.body);
    assert_eq!(parsed.len(), 2);
    assert_eq!(parsed[0].kind, "folder");
    assert_eq!(parsed[0].plain_name(), "needle-folder/");
    assert_eq!(parsed[1].kind, "file");
    assert_eq!(parsed[1].match_kind, "name");
    assert_eq!(parsed[1].plain_name(), "needle-notes.md");

    // Content-only files disappear, but file-name hits survive with File kind.
    let doc = get(&state, "/search?__mirador=search&q=doc").await;
    let doc_groups = groups(&doc.body);
    assert_eq!(doc_groups.len(), 1);
    assert_eq!(doc_groups[0].kind, "file");
    assert_eq!(doc_groups[0].match_kind, "name");
    let content_only = get(&state, "/search?__mirador=search&q=UnknownExtNeedle").await;
    assert_eq!(groups(&content_only.body).len(), 0);

    assert_eq!(
        page_form_placeholder(&page.body).as_deref(),
        Some("搜索文件名")
    );
    assert_eq!(
        topbar_placeholder(&page.body).as_deref(),
        Some("搜索文件名")
    );
    let empty = get(&state, "/search?__mirador=search").await;
    assert!(
        empty
            .body
            .contains("只搜索文件名；启用内容搜索插件后会同时扫描可识别文本内容。")
    );
    assert_eq!(
        page_form_placeholder(&empty.body).as_deref(),
        Some("搜索文件名")
    );
    assert_eq!(
        topbar_placeholder(&empty.body).as_deref(),
        Some("搜索文件名")
    );
}

#[tokio::test]
async fn dir_scope_normalizes_and_prioritizes_without_filtering() {
    let state = fixture_state("SCH-01");
    let global = get(&state, Q_NEEDLE).await;
    for uri in [
        "/search?__mirador=search&q=needle&dir=nested",
        "/search?__mirador=search&q=needle&dir=nested%2F",
        "/search?__mirador=search&q=needle&dir=%2Fnested",
        "/search?__mirador=search&q=needle&dir=.%2Fnested",
    ] {
        let page = get(&state, uri).await;
        assert_eq!(page.status, StatusCode::OK, "{uri}");
        assert_eq!(
            page_form_dir(&page.body).as_deref(),
            Some("nested"),
            "{uri}"
        );
        assert_eq!(
            topbar_open_href(&page.body).as_deref(),
            Some("/search?__mirador=search&dir=nested"),
            "{uri}"
        );
        let parsed = groups(&page.body);
        assert_eq!(parsed[0].plain_name(), "child.md", "{uri}");
        assert_eq!(parsed[0].plain_dir(), "nested/", "{uri}");
        // Scope is a priority, not a filter: every global group is still present.
        assert_eq!(meta_labels(&page.body), meta_labels(&global.body), "{uri}");
        assert_eq!(
            group_names(&page.body).len(),
            group_names(&global.body).len()
        );
    }

    // The scope directory itself is depth 0 in phase 0 and skipped in phase 1,
    // so a folder result for the scope root never appears.
    let self_named = get(
        &state,
        "/search?__mirador=search&q=needle&dir=needle-folder",
    )
    .await;
    let names = group_names(&self_named.body);
    assert_eq!(names[0], "needle-folder/inside.md");
    assert!(!names.iter().any(|name| name == "needle-folder/"));
    assert!(names.iter().any(|name| name == "nested/child.md"));

    let scope_named = get(&state, "/search?__mirador=search&q=nested&dir=nested").await;
    assert_eq!(groups(&scope_named.body).len(), 0);
    assert!(scope_named.body.contains("没有找到相关内容"));
}

#[tokio::test]
async fn invalid_scope_redirects_and_drops_dir_preserving_q_and_cursor() {
    let state = fixture_state("SCH-01");
    for dir in [
        "..",
        "%2E%2E",
        "nested%2F..",
        "nested%2F..%2Fnested",
        ".hidden",
        "node_modules",
        "doc.md",
        "missing",
        "nested%2Fchild.md",
        "nested%5C..",
        "nested%00",
        "%2F",
        "",
        "%2E",
        "search",
    ] {
        let page = get(
            &state,
            &format!("/search?__mirador=search&q=needle&dir={dir}"),
        )
        .await;
        assert_eq!(page.status, StatusCode::FOUND, "dir={dir:?}");
        assert_eq!(
            page.location(),
            "/search?__mirador=search&q=needle",
            "dir={dir:?}"
        );
    }

    // q is trimmed and percent-encoded; cursor survives only when it parses > 0.
    let cursor = get(
        &state,
        "/search?__mirador=search&q=++needle++&dir=missing&cursor=12",
    )
    .await;
    assert_eq!(cursor.status, StatusCode::FOUND);
    assert_eq!(
        cursor.location(),
        "/search?__mirador=search&q=needle&cursor=12"
    );
    let empty_q = get(
        &state,
        "/search?__mirador=search&q=%20%20&dir=missing&cursor=7",
    )
    .await;
    assert_eq!(empty_q.location(), "/search?__mirador=search&q=&cursor=7");
    let bad_cursor = get(
        &state,
        "/search?__mirador=search&q=needle&dir=missing&cursor=abc",
    )
    .await;
    assert_eq!(bad_cursor.location(), "/search?__mirador=search&q=needle");
    let special = get(
        &state,
        "/search?__mirador=search&q=a%26b%3Dc%20d&dir=missing&cursor=12",
    )
    .await;
    assert_eq!(
        special.location(),
        "/search?__mirador=search&q=a%26b%3Dc%20d&cursor=12"
    );

    // Observed boundary: leading slashes are trimmed before validation, so a
    // root-relative /etc resolves to the real directory `etc` under the root.
    let temp = temp_root();
    write(temp.path(), "etc/a.md", "needle etc\n");
    write(temp.path(), "nested/child.md", "needle nested\n");
    let temp_state = state_for(temp.path());
    let slash = get(&temp_state, "/search?__mirador=search&q=needle&dir=%2Fetc").await;
    assert_eq!(slash.status, StatusCode::OK);
    assert_eq!(page_form_dir(&slash.body).as_deref(), Some("etc"));
    assert_eq!(group_names(&slash.body)[0], "etc/a.md");
    let root_only = get(&temp_state, "/search?__mirador=search&q=needle&dir=%2F").await;
    assert_eq!(root_only.status, StatusCode::FOUND);
}

#[cfg(unix)]
#[tokio::test]
async fn symlinked_directories_are_not_scanned_or_used_as_scope() {
    use std::os::unix::fs::symlink;
    let temp = temp_root();
    let root = temp.path().join("root");
    let outside = temp.path().join("outside");
    std::fs::create_dir_all(&root).unwrap();
    std::fs::create_dir_all(&outside).unwrap();
    write(&root, "doc.md", "needle root\n");
    write(&outside, "out.md", "needleoutside\n");
    symlink(&outside, root.join("outside-link")).unwrap();
    symlink(root.join("doc.md"), root.join("linked.md")).unwrap();

    let state = state_for(&root);
    let content = get(&state, "/search?__mirador=search&q=needleoutside").await;
    assert_eq!(groups(&content.body).len(), 0);
    let root_hits = get(&state, "/search?__mirador=search&q=needle").await;
    let names = group_names(&root_hits.body);
    assert_eq!(names, ["doc.md"]);
    let linked = get(&state, "/search?__mirador=search&q=linked").await;
    assert_eq!(groups(&linked.body).len(), 0);
    let scoped = get(&state, "/search?__mirador=search&q=needle&dir=outside-link").await;
    assert_eq!(scoped.status, StatusCode::FOUND);
    assert_eq!(scoped.location(), "/search?__mirador=search&q=needle");
}

#[tokio::test]
async fn marker_real_file_priority_methods_and_head() {
    let state = fixture_state("SCH-01");
    // The fixture root contains a real file named `search`.
    let real = get(&state, "/search").await;
    assert_eq!(real.status, StatusCode::OK);
    assert!(real.content_type().starts_with("text/html"));
    assert!(real.body.contains("real search file"));
    assert!(!real.body.contains("class=\"search-page-form\""));

    let wrong_marker = get(&state, "/search?__mirador=foo&q=needle").await;
    assert_eq!(wrong_marker.status, StatusCode::OK);
    assert!(wrong_marker.body.contains("real search file"));
    assert!(!wrong_marker.body.contains("class=\"search-page-form\""));

    let search_page = get(&state, "/search?__mirador=search&q=needle").await;
    assert_eq!(search_page.status, StatusCode::OK);
    assert!(search_page.content_type().starts_with("text/html"));
    assert!(search_page.body.contains("class=\"search-page-form\""));
    assert!(!search_page.body.contains("real search file"));

    let trailing = get(&state, "/search/").await;
    assert_eq!(trailing.status, StatusCode::NOT_FOUND);
    assert!(trailing.body.contains("data-error-page=\"1\""));

    let head_page = head(&state, "/search?__mirador=search&q=needle").await;
    assert_eq!(head_page.status, StatusCode::OK);
    assert!(head_page.body.is_empty());
    assert!(head_page.content_type().starts_with("text/html"));
    let expected_len = get(&state, "/search?__mirador=search&q=needle")
        .await
        .body
        .len();
    assert_eq!(
        head_page.header("content-length").parse::<usize>().unwrap(),
        expected_len
    );

    let get_real = get(&state, "/search").await;
    let head_real = head(&state, "/search").await;
    assert_eq!(head_real.status, StatusCode::OK);
    assert!(head_real.body.is_empty());
    assert_eq!(
        head_real.header("content-length").parse::<usize>().unwrap(),
        get_real.body.len()
    );

    for method in [Method::POST, Method::PUT, Method::OPTIONS] {
        let blocked = send(&state, method.clone(), "/search?__mirador=search&q=needle").await;
        assert_eq!(blocked.status, StatusCode::METHOD_NOT_ALLOWED, "{method}");
        assert_eq!(blocked.header("allow"), "GET,HEAD", "{method}");
        assert!(blocked.body.is_empty(), "{method}");
        assert!(blocked.header("content-type").is_empty(), "{method}");
    }
    let post_plain = post(&state, "/search").await;
    assert_eq!(post_plain.status, StatusCode::METHOD_NOT_ALLOWED);
    assert!(post_plain.body.is_empty());

    // A real directory named `search` wins for the marker-less path: it 301s
    // to /search/ and lists the directory; the marker route still wins.
    let temp = temp_root();
    write(temp.path(), "search/a.md", "needle inside real dir\n");
    let dir_state = state_for(temp.path());
    let redirect = get(&dir_state, "/search").await;
    assert_eq!(redirect.status, StatusCode::MOVED_PERMANENTLY);
    assert_eq!(redirect.location(), "/search/");
    let listed = get(&dir_state, "/search/").await;
    assert_eq!(listed.status, StatusCode::OK);
    assert!(listed.body.contains("a.md"));
    let marked = get(&dir_state, "/search?__mirador=search&q=needle").await;
    assert_eq!(marked.status, StatusCode::OK);
    assert!(marked.body.contains("class=\"search-page-form\""));
    assert!(marked.body.contains("a.md"));
}

#[tokio::test]
async fn no_search_returns_404_and_removes_search_entry_points() {
    let state = build_state(&fixture_root("SCH-01"), Options::default().no_search());
    let blocked = get(&state, Q_NEEDLE).await;
    assert_eq!(blocked.status, StatusCode::NOT_FOUND);
    assert!(blocked.body.contains("data-error-page=\"1\""));
    assert!(blocked.body.contains("<h1>页面不存在</h1>"));
    assert!(blocked.body.contains("搜索功能未开启"));
    assert!(!blocked.body.contains("search-page-form"));

    let head_blocked = head(&state, "/search?__mirador=search").await;
    assert_eq!(head_blocked.status, StatusCode::NOT_FOUND);
    assert!(head_blocked.body.is_empty());

    for uri in [
        "/",
        "/nested/",
        "/nested/child.md",
        "/search?__mirador=search",
    ] {
        let page = get(&state, uri).await;
        assert!(!page.body.contains("search-wrap"), "{uri}");
        assert!(!page.body.contains("search-open"), "{uri}");
        assert!(!page.body.contains("search-pop"), "{uri}");
        assert!(!page.body.contains("id=\"search-form\""), "{uri}");
        let islands = between(&page.body, "data-islands=\"", "\"").unwrap_or("");
        assert!(!islands.contains("search"), "{uri}: {islands}");
    }

    // Observed boundary: a real file named `search` is still served when the
    // marker is absent, even with --no-search; the marker route itself is 404.
    let real = get(&state, "/search").await;
    assert_eq!(real.status, StatusCode::OK);
    assert!(real.body.contains("real search file"));
    assert!(!real.body.contains("data-error-page"));
    assert!(!real.body.contains("class=\"search-page-form\""));

    let temp = temp_root();
    write(temp.path(), "doc.md", "needle\n");
    let empty_state = build_state(temp.path(), Options::default().no_search());
    let missing = get(&empty_state, "/search").await;
    assert_eq!(missing.status, StatusCode::NOT_FOUND);
    assert!(missing.body.contains("data-error-page=\"1\""));
    assert!(!missing.body.contains("search-wrap"));
}

#[tokio::test]
async fn max_preview_skips_body_but_keeps_name_hits() {
    let limited = build_state(&fixture_root("SCH-01"), Options::default().max_preview(20));
    for (query, expected) in [
        ("bigproof", Vec::<&str>::new()),
        ("overproof", vec![]),
        ("smallproof", vec!["small.md"]),
        ("edgeproof", vec!["edge.md"]),
    ] {
        let page = get(&limited, &format!("/search?__mirador=search&q={query}")).await;
        assert_eq!(group_names(&page.body), expected, "q={query}");
    }
    // edge.md is exactly 20 bytes (allowed); over.md is 21 bytes (skipped).
    let edge = get(&limited, "/search?__mirador=search&q=edgeproof").await;
    assert_eq!(group_names(&edge.body), ["edge.md"]);

    let name_hit = get(&limited, "/search?__mirador=search&q=big").await;
    let big_groups = groups(&name_hit.body);
    assert_eq!(big_groups.len(), 1);
    assert_eq!(big_groups[0].match_kind, "name");
    assert_eq!(big_groups[0].hits, 1);
    assert_eq!(big_groups[0].plain_count(), "1 条结果");
    assert_eq!(big_groups[0].kind, "doc");
    assert!(!big_groups[0].truncated);

    let small = get(&limited, "/search?__mirador=search&q=small").await;
    let small_groups = groups(&small.body);
    assert_eq!(small_groups.len(), 1);
    assert_eq!(small_groups[0].match_kind, "name");
    assert_eq!(small_groups[0].hits, 2, "name hit + content line");

    // Oversized Markdown/plain files lose content hits but never disappear
    // when their basename matches; small files keep their content hits.
    let needle = get(&limited, Q_NEEDLE).await;
    let needle_names = group_names(&needle.body);
    assert!(!needle_names.iter().any(|name| name == "big.md"));
    assert!(!needle_names.iter().any(|name| name == "doc.md"));
    assert!(needle_names.iter().any(|name| name == "small.md"));
    assert!(needle_names.iter().any(|name| name == "needle-notes.md"));
    assert!(needle_names.iter().any(|name| name == "CaseFile.md"));
    assert!(needle_names.iter().any(|name| name == "plain.txt"));
    assert!(!needle.body.contains("data-search-truncated"));

    // max-preview 0 means unlimited again.
    let unlimited = build_state(&fixture_root("SCH-01"), Options::default().max_preview(0));
    let big = get(&unlimited, "/search?__mirador=search&q=bigproof").await;
    assert_eq!(group_names(&big.body), ["big.md"]);
    let over = get(&unlimited, "/search?__mirador=search&q=overproof").await;
    assert_eq!(group_names(&over.body), ["over.md"]);
}

#[tokio::test]
async fn encoding_and_sniffing_control_content_search() {
    let state = fixture_state("SCH-01");
    // GBK falls back to chardetng and still matches decoded Chinese text.
    let gbk = get(&state, "/search?__mirador=search&q=%E7%BC%96%E7%A0%81").await;
    assert_eq!(group_names(&gbk.body), ["gbk.txt"]);
    assert_eq!(hit_hrefs(&gbk.body), ["/gbk.txt#L1"]);
    // UTF-16 BOM (with 检索), UTF-16 BOM on an unknown extension, UTF-16
    // BOM-less with a known text extension.
    let utf16 = get(&state, "/search?__mirador=search&q=%E6%A3%80%E7%B4%A2").await;
    assert_eq!(group_names(&utf16.body), ["utf16.txt"]);
    let bom_dat = get(&state, "/search?__mirador=search&q=utf16bomtoken").await;
    assert_eq!(group_names(&bom_dat.body), ["utf16-bom.dat"]);
    let nobom = get(&state, "/search?__mirador=search&q=utf16nobomtoken").await;
    assert_eq!(group_names(&nobom.body), ["utf16-nobom.txt"]);

    // UTF-32 BOM is unsupported: content never matches, basename hit falls
    // back to the parent directory and keeps return-position attributes.
    let utf32_content = get(&state, "/search?__mirador=search&q=utf32only").await;
    assert_eq!(groups(&utf32_content.body).len(), 0);
    let fallback = get(&state, "/search?__mirador=search&q=broken").await;
    let fallback_groups = groups(&fallback.body);
    assert_eq!(fallback_groups.len(), 1);
    let group = &fallback_groups[0];
    assert_eq!(group.kind, "doc");
    assert_eq!(group.match_kind, "name");
    assert_eq!(group.plain_href(), "/");
    assert_eq!(group.return_dir.as_deref(), Some("/"));
    assert_eq!(group.return_file.as_deref(), Some("broken-utf32.md"));
    assert_eq!(group.scene.as_deref(), Some("generic"));
    assert_eq!(hits(&fallback.body).len(), 0);

    // 512-byte NUL sniff and known-binary extensions (temporary root).
    let temp = temp_root();
    let root = temp.path();
    write(
        root,
        "late-nul.dat",
        format!("{}\0needlelate\n", "a".repeat(600)),
    );
    write(root, "early-nul.dat", "\0needleearly\n");
    write(root, "font.woff", "needlewoff\n");
    write(root, "fake.pdf", "needlepdf\n");
    write(root, "UPPER.MD", "needleupper\n");
    write(root, "note.markdown", "needlemarkdown\n");
    write(root, "bad-utf32.txt", utf32le("needletxt32\n"));
    let temp_state = state_for(root);
    assert_eq!(
        group_names(
            &get(&temp_state, "/search?__mirador=search&q=needlelate")
                .await
                .body
        ),
        ["late-nul.dat"]
    );
    for absent in ["needleearly", "needlewoff", "needlepdf", "needletxt32"] {
        let page = get(&temp_state, &format!("/search?__mirador=search&q={absent}")).await;
        assert_eq!(groups(&page.body).len(), 0, "q={absent}");
    }
    let upper = get(&temp_state, "/search?__mirador=search&q=needleupper").await;
    let upper_groups = groups(&upper.body);
    assert_eq!(upper_groups.len(), 1);
    assert_eq!(upper_groups[0].kind, "doc");
    let markdown = get(&temp_state, "/search?__mirador=search&q=needlemarkdown").await;
    assert_eq!(groups(&markdown.body)[0].kind, "doc");
    let utf32_txt = get(&temp_state, "/search?__mirador=search&q=bad-utf32").await;
    let txt_groups = groups(&utf32_txt.body);
    assert_eq!(txt_groups.len(), 1);
    assert_eq!(txt_groups[0].kind, "text");
    assert_eq!(txt_groups[0].return_file.as_deref(), Some("bad-utf32.txt"));
    assert_eq!(txt_groups[0].plain_href(), "/");
}

#[tokio::test]
async fn kinds_html_raw_links_and_unknown_extension_text() {
    let state = fixture_state("SCH-01");
    let html = get(&state, "/search?__mirador=search&q=htmltoken").await;
    let html_groups = groups(&html.body);
    assert_eq!(group_names(&html.body), ["manual.html", "manual.xhtml"]);
    assert!(html_groups.iter().all(|group| group.kind == "text"));
    assert_eq!(
        hit_hrefs(&html.body),
        [
            "/manual.html?raw=1#L1",
            "/manual.html?raw=1#L2",
            "/manual.xhtml?raw=1#L1",
        ]
    );
    let mdx = get(&state, "/search?__mirador=search&q=mdxtoken").await;
    assert_eq!(group_names(&mdx.body), ["code.mdx"]);
    assert_eq!(groups(&mdx.body)[0].kind, "text");
    assert_eq!(hit_hrefs(&mdx.body), ["/code.mdx#L1"]);
    let rs = get(&state, "/search?__mirador=search&q=rstoken").await;
    assert_eq!(group_names(&rs.body), ["code.rs"]);
    assert_eq!(groups(&rs.body)[0].kind, "text");
    assert_eq!(hit_hrefs(&rs.body), ["/code.rs#L1"]);

    // Unknown extension with plain text is sniffed as text; NUL inside the
    // first 512 bytes and image files stay File / name-only.
    let foo = get(&state, "/search?__mirador=search&q=UnknownExtNeedle").await;
    let foo_groups = groups(&foo.body);
    assert_eq!(foo_groups.len(), 1);
    assert_eq!(foo_groups[0].kind, "text");
    assert_eq!(foo_groups[0].plain_name(), "notes.foo");
    let blob = get(&state, "/search?__mirador=search&q=blob").await;
    let blob_groups = groups(&blob.body);
    assert_eq!(blob_groups.len(), 1);
    assert_eq!(blob_groups[0].kind, "file");
    assert_eq!(blob_groups[0].match_kind, "name");
    assert_eq!(hit_hrefs(&blob.body).len(), 0);
    let image = get(&state, "/search?__mirador=search&q=image").await;
    assert_eq!(groups(&image.body)[0].kind, "file");
    assert_eq!(groups(&image.body)[0].plain_href(), "/image.png");
}

#[tokio::test]
async fn archive_containers_are_name_only_and_not_search_scopes() {
    let temp = temp_root();
    let root = temp.path();
    write(root, "real.md", "archiveproof real\n");
    write_zip(
        &root.join("sample.zip"),
        &[("docs/a.md", b"archiveproof inner\n")],
    );
    let state = state_for(root);
    let content = get(&state, "/search?__mirador=search&q=archiveproof").await;
    assert_eq!(group_names(&content.body), ["real.md"]);
    let inner = get(&state, "/search?__mirador=search&q=docs").await;
    assert_eq!(groups(&inner.body).len(), 0);
    let name = get(&state, "/search?__mirador=search&q=sample").await;
    let name_groups = groups(&name.body);
    assert_eq!(name_groups.len(), 1);
    assert_eq!(name_groups[0].kind, "file");
    assert_eq!(name_groups[0].plain_href(), "/sample.zip");
    assert_eq!(name_groups[0].scene.as_deref(), Some("extract"));

    for dir in ["sample.zip", "sample.zip%2Fdocs"] {
        let scoped = get(
            &state,
            &format!("/search?__mirador=search&q=archiveproof&dir={dir}"),
        )
        .await;
        assert_eq!(scoped.status, StatusCode::FOUND, "dir={dir}");
        assert_eq!(scoped.location(), "/search?__mirador=search&q=archiveproof");
    }

    // Archive virtual pages never carry a scope into the topbar search.
    for uri in ["/sample.zip/", "/sample.zip/docs/", "/sample.zip/docs/a.md"] {
        let page = get(&state, uri).await;
        assert_eq!(page.status, StatusCode::OK, "{uri}");
        assert_eq!(
            topbar_open_href(&page.body).as_deref(),
            Some("/search?__mirador=search"),
            "{uri}"
        );
        assert_eq!(topbar_dir_input(&page.body), None, "{uri}");
    }
    // Following the canonical redirect renders the global result with no
    // stale `dir` hidden field.
    let fallback = get(&state, "/search?__mirador=search&q=archiveproof").await;
    assert!(fallback.body.contains("class=\"search-page-form\""));
    assert_eq!(page_form_dir(&fallback.body), None);
    assert_eq!(group_names(&fallback.body), ["real.md"]);
}

#[tokio::test]
async fn topbar_scope_rules_follow_real_searchable_directories() {
    let state = fixture_state("SCH-01");
    let expectations: [(&str, Option<&str>, &str); 8] = [
        ("/", None, "/search?__mirador=search"),
        (
            "/nested/",
            Some("nested"),
            "/search?__mirador=search&dir=nested",
        ),
        (
            "/nested/child.md",
            Some("nested"),
            "/search?__mirador=search&dir=nested",
        ),
        ("/doc.md", None, "/search?__mirador=search"),
        (
            "/needle-folder/",
            Some("needle-folder"),
            "/search?__mirador=search&dir=needle%2Dfolder",
        ),
        (
            "/needle-folder/inside.md",
            Some("needle-folder"),
            "/search?__mirador=search&dir=needle%2Dfolder",
        ),
        ("/.hidden/secret.md", None, "/search?__mirador=search"),
        ("/node_modules/skip.md", None, "/search?__mirador=search"),
    ];
    for (uri, dir, href) in expectations {
        let page = get(&state, uri).await;
        assert_eq!(page.status, StatusCode::OK, "{uri}");
        assert_eq!(topbar_dir_input(&page.body).as_deref(), dir, "{uri}");
        assert_eq!(topbar_open_href(&page.body).as_deref(), Some(href), "{uri}");
    }

    let scoped = get(&state, "/search?__mirador=search&q=needle&dir=nested").await;
    assert_eq!(page_form_dir(&scoped.body).as_deref(), Some("nested"));
    assert_eq!(topbar_dir_input(&scoped.body).as_deref(), Some("nested"));
    assert_eq!(topbar_q(&scoped.body).as_deref(), Some("needle"));
    assert_eq!(page_form_q(&scoped.body).as_deref(), Some("needle"));
    assert_eq!(
        topbar_open_href(&scoped.body).as_deref(),
        Some("/search?__mirador=search&dir=nested")
    );

    let missing = get(&state, "/missing-page").await;
    assert_eq!(missing.status, StatusCode::NOT_FOUND);
    assert_eq!(topbar_dir_input(&missing.body), None);
    assert_eq!(
        topbar_open_href(&missing.body).as_deref(),
        Some("/search?__mirador=search")
    );
}

fn utf32le(text: &str) -> Vec<u8> {
    let mut bytes = vec![0xff, 0xfe, 0x00, 0x00];
    for ch in text.chars() {
        bytes.extend_from_slice(&(ch as u32).to_le_bytes());
    }
    bytes
}
