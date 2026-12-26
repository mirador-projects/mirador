//! SCH-05: result links, line targets and search-page UI contracts.

use super::support::*;
use axum::http::StatusCode;

#[tokio::test]
async fn result_groups_link_to_documents_text_files_and_html_raw_lines() {
    let state = fixture_state("SCH-05");
    let page = get(&state, "/search?__mirador=search&q=needle").await;
    assert_eq!(page.status, StatusCode::OK);
    assert_eq!(meta_labels(&page.body), ["7 个文件", "8 条结果"]);
    assert_eq!(
        group_names(&page.body),
        [
            "A&B #tag.md",
            "doc.md",
            "结果 目录/inside.md",
            "code.rs",
            "manual.html",
            "manual.xhtml",
            "plain.txt",
        ]
    );
    let parsed = groups(&page.body);
    assert_eq!(
        parsed
            .iter()
            .map(|group| group.kind.as_str())
            .collect::<Vec<_>>(),
        ["doc", "doc", "doc", "text", "text", "text", "text"]
    );
    assert!(parsed.iter().all(|group| group.match_kind == "content"));
    assert_eq!(
        parsed
            .iter()
            .map(|group| group.plain_href())
            .collect::<Vec<_>>(),
        [
            "/A&B%20%23tag.md",
            "/doc.md",
            "/%E7%BB%93%E6%9E%9C%20%E7%9B%AE%E5%BD%95/inside.md",
            "/code.rs",
            "/manual.html",
            "/manual.xhtml",
            "/plain.txt",
        ]
    );
    assert_eq!(
        parsed
            .iter()
            .map(|group| group.plain_aria())
            .collect::<Vec<_>>(),
        [
            "打开 A&B #tag.md",
            "打开 doc.md",
            "打开 结果 目录/inside.md",
            "打开 code.rs",
            "打开 manual.html",
            "打开 manual.xhtml",
            "打开 plain.txt",
        ]
    );
    assert!(
        parsed
            .iter()
            .all(|group| group.scene.as_deref() == Some("preview"))
    );
    // No standalone "open document/source" buttons or old wording.
    for forbidden in ["打开文档", "打开源码", "源码 Ln", "命中", "实时扫描"] {
        assert!(!page.body.contains(forbidden), "unexpected {forbidden}");
    }
    for section in group_sections(&page.body) {
        assert_eq!(section.matches("<a class=\"result-head\"").count(), 1);
    }

    assert_eq!(
        hit_hrefs(&page.body),
        [
            "/A&B%20%23tag.md#L1",
            "/doc.md#L3",
            "/doc.md#L5",
            "/%E7%BB%93%E6%9E%9C%20%E7%9B%AE%E5%BD%95/inside.md#L1",
            "/code.rs#L2",
            "/manual.html?raw=1#L2",
            "/manual.xhtml?raw=1#L2",
            "/plain.txt#L2",
        ]
    );
    let hit_list = hits(&page.body);
    assert_eq!(
        hit_list.iter().map(|hit| hit.line).collect::<Vec<_>>(),
        [1, 3, 5, 1, 2, 2, 2, 2]
    );
    assert_eq!(
        hit_list
            .iter()
            .map(|hit| hit.plain_aria())
            .collect::<Vec<_>>(),
        [
            "打开 A&B #tag.md 第 1 行",
            "打开 doc.md 第 3 行",
            "打开 doc.md 第 5 行",
            "打开 结果 目录/inside.md 第 1 行",
            "打开 code.rs 第 2 行",
            "打开 manual.html 第 2 行",
            "打开 manual.xhtml 第 2 行",
            "打开 plain.txt 第 2 行",
        ]
    );
    assert!(
        hit_list
            .iter()
            .all(|hit| hit.scene.as_deref() == Some("preview"))
    );
    assert_eq!(hit_list[0].plain_snippet(), "ampneedle body");
    assert_eq!(hit_list[1].plain_snippet(), "first needle line");
    assert_eq!(hit_list[3].plain_snippet(), "needle inside dir");
    // HTML/XHTML content hits open the source page on the main origin.
    assert_eq!(hit_list[5].href, "/manual.html?raw=1#L2");
    assert_eq!(hit_list[6].href, "/manual.xhtml?raw=1#L2");
    assert_eq!(hit_list[7].href, "/plain.txt#L2");
    assert!(!hit_list[0].href.contains("?raw=1"));
    assert!(!hit_list[1].href.contains("?raw=1"));
}

#[tokio::test]
async fn folder_file_and_fallback_result_links_have_the_right_shape() {
    let state = fixture_state("SCH-05");
    // Folder result: directory link, generic loading scene, no row links.
    let folder = get(&state, "/search?__mirador=search&q=%E7%9B%AE%E5%BD%95").await;
    let folder_groups = groups(&folder.body);
    assert_eq!(folder_groups.len(), 1);
    assert_eq!(folder_groups[0].kind, "folder");
    assert_eq!(folder_groups[0].match_kind, "folder");
    assert_eq!(
        folder_groups[0].plain_href(),
        "/%E7%BB%93%E6%9E%9C%20%E7%9B%AE%E5%BD%95/"
    );
    assert_eq!(folder_groups[0].plain_aria(), "打开 结果 目录/");
    assert_eq!(folder_groups[0].scene.as_deref(), Some("generic"));
    assert_eq!(hits(&folder.body).len(), 0);
    assert_eq!(
        meta_labels(&folder.body),
        ["0 个文件", "1 个文件夹", "1 条结果"]
    );

    // Image file: name hit links to the file itself with a preview scene.
    let image = get(&state, "/search?__mirador=search&q=image").await;
    let image_groups = groups(&image.body);
    assert_eq!(image_groups.len(), 1);
    assert_eq!(image_groups[0].kind, "file");
    assert_eq!(image_groups[0].plain_href(), "/image.png");
    assert_eq!(image_groups[0].scene.as_deref(), Some("preview"));
    assert_eq!(image_groups[0].plain_aria(), "打开 image.png");
    assert_eq!(hits(&image.body).len(), 0);

    // Binary .dat download: no preview loading scene at all.
    let blob = get(&state, "/search?__mirador=search&q=blob").await;
    let blob_groups = groups(&blob.body);
    assert_eq!(blob_groups.len(), 1);
    assert_eq!(blob_groups[0].kind, "file");
    assert_eq!(blob_groups[0].plain_href(), "/blob.dat");
    assert_eq!(blob_groups[0].scene, None);
    let blob_section = group_sections(&blob.body)[0];
    assert!(!blob_section.contains("data-loading-scene"));

    // UTF-32 BOM Markdown with a basename hit falls back to the parent
    // directory, carrying return-position attributes for the directory row.
    let fallback = get(&state, "/search?__mirador=search&q=broken").await;
    let fallback_groups = groups(&fallback.body);
    assert_eq!(fallback_groups.len(), 1);
    let group = &fallback_groups[0];
    assert_eq!(group.kind, "doc");
    assert_eq!(group.match_kind, "name");
    assert_eq!(group.hits, 1);
    assert_eq!(group.plain_href(), "/sub/");
    assert_eq!(group.return_dir.as_deref(), Some("/sub/"));
    assert_eq!(group.return_file.as_deref(), Some("broken-utf32.md"));
    assert_eq!(group.scene.as_deref(), Some("generic"));
    assert_eq!(group.plain_aria(), "打开 sub/broken-utf32.md");
    assert_eq!(hits(&fallback.body).len(), 0);
    let fallback_section = group_sections(&fallback.body)[0];
    assert!(fallback_section.contains("data-return-dir=\"/sub/\""));
    assert!(fallback_section.contains("data-return-file=\"broken-utf32.md\""));
    assert!(fallback_section.contains("data-loading-scene=\"generic\""));
}

#[tokio::test]
async fn encoded_chinese_paths_and_html_line_links_keep_display_names_decoded() {
    let state = fixture_state("SCH-05");
    let chinese = get(
        &state,
        "/search?__mirador=search&q=%E5%85%B3%E9%94%AE%E8%AF%8D",
    )
    .await;
    let parsed = groups(&chinese.body);
    assert_eq!(parsed.len(), 1);
    assert_eq!(parsed[0].plain_name(), "中文 关键词.md");
    assert_eq!(
        parsed[0].plain_href(),
        "/%E4%B8%AD%E6%96%87%20%E5%85%B3%E9%94%AE%E8%AF%8D.md"
    );
    assert_eq!(parsed[0].aria, "打开 中文 关键词.md");
    assert_eq!(parsed[0].plain_dir(), "");
    assert_eq!(parsed[0].hits, 3);
    assert_eq!(
        hit_hrefs(&chinese.body),
        [
            "/%E4%B8%AD%E6%96%87%20%E5%85%B3%E9%94%AE%E8%AF%8D.md#L1",
            "/%E4%B8%AD%E6%96%87%20%E5%85%B3%E9%94%AE%E8%AF%8D.md#L3",
        ]
    );
    assert_eq!(hits(&chinese.body)[0].aria, "打开 中文 关键词.md 第 1 行");

    // XHTML substring: `htmlneedle` also matches `xhtmlneedle`; the more
    // specific token only hits manual.xhtml. Both hits use `?raw=1#L2`.
    let html = get(&state, "/search?__mirador=search&q=htmlneedle").await;
    assert_eq!(
        hit_hrefs(&html.body),
        ["/manual.html?raw=1#L2", "/manual.xhtml?raw=1#L2"]
    );
    assert_eq!(group_names(&html.body), ["manual.html", "manual.xhtml"]);
    let xhtml = get(&state, "/search?__mirador=search&q=xhtmlneedle").await;
    assert_eq!(group_names(&xhtml.body), ["manual.xhtml"]);
    assert_eq!(hit_hrefs(&xhtml.body), ["/manual.xhtml?raw=1#L2"]);

    // Special characters stay escaped in both the link and the aria label.
    let special = get(&state, "/search?__mirador=search&q=ampneedle").await;
    let special_groups = groups(&special.body);
    assert_eq!(special_groups.len(), 1);
    assert_eq!(special_groups[0].href, "/A&amp;B%20%23tag.md");
    assert_eq!(special_groups[0].plain_href(), "/A&B%20%23tag.md");
    assert_eq!(special_groups[0].aria, "打开 A&amp;B #tag.md");
    assert_eq!(hits(&special.body)[0].href, "/A&amp;B%20%23tag.md#L1");
    assert_eq!(hits(&special.body)[0].aria, "打开 A&amp;B #tag.md 第 1 行");
}

#[tokio::test]
async fn topbar_forms_and_loading_scene_markers_on_non_search_pages() {
    let state = fixture_state("SCH-05");
    for (uri, dir) in [
        ("/doc.md", None),
        ("/sub/", Some("sub")),
        ("/sub/ok.md", Some("sub")),
        (
            "/%E7%BB%93%E6%9E%9C%20%E7%9B%AE%E5%BD%95/",
            Some("结果 目录"),
        ),
        (
            "/%E7%BB%93%E6%9E%9C%20%E7%9B%AE%E5%BD%95/inside.md",
            Some("结果 目录"),
        ),
    ] {
        let page = get(&state, uri).await;
        assert_eq!(page.status, StatusCode::OK, "{uri}");
        let form = topbar_form(&page.body);
        assert!(
            form.contains("action=\"/search\" method=\"get\" role=\"search\""),
            "{uri}"
        );
        assert!(form.contains("data-loading-scene=\"search\""), "{uri}");
        assert!(
            form.contains("<input type=\"hidden\" name=\"__mirador\" value=\"search\">"),
            "{uri}"
        );
        assert_eq!(topbar_dir_input(&page.body).as_deref(), dir, "{uri}");
        let open = topbar_open_tag(&page.body).expect("topbar search link");
        assert!(open.contains("data-loading-scene=\"generic\""), "{uri}");
        assert!(open.contains("aria-label=\"全局搜索\""), "{uri}");
        assert_eq!(
            topbar_placeholder(&page.body).as_deref(),
            Some("搜索文件名和内容"),
            "{uri}"
        );
        let expected_href = match dir {
            None => "/search?__mirador=search".to_string(),
            Some("sub") => "/search?__mirador=search&dir=sub".to_string(),
            Some(other) => format!(
                "/search?__mirador=search&dir={}",
                other
                    .chars()
                    .map(|ch| match ch {
                        ' ' => "%20".to_string(),
                        c if c.is_ascii_alphanumeric() => c.to_string(),
                        c => c
                            .to_string()
                            .as_bytes()
                            .iter()
                            .map(|byte| format!("%{byte:02X}"))
                            .collect::<String>(),
                    })
                    .collect::<String>()
            ),
        };
        assert_eq!(
            topbar_open_href(&page.body).as_deref(),
            Some(expected_href.as_str()),
            "{uri}"
        );
    }

    // The search page itself carries both forms, the same marker and the
    // `search` loading scene; continue-search links opt out of the overlay.
    let limited = build_state(
        &fixture_root("SCH-05"),
        Options::default().search_limits(limits(100, 60_000, 1, 100, 5)),
    );
    let search = get(&limited, "/search?__mirador=search&q=needle").await;
    assert!(search.body.contains("data-page=\"search\""));
    let page_form = page_form(&search.body);
    assert!(page_form.contains("action=\"/search\" method=\"get\" role=\"search\""));
    assert!(page_form.contains("data-loading-scene=\"search\""));
    assert!(page_form.contains("<input type=\"hidden\" name=\"__mirador\" value=\"search\">"));
    assert!(page_form.contains("autocomplete=\"off\""));
    let top_form = topbar_form(&search.body);
    assert!(top_form.contains("data-loading-scene=\"search\""));
    assert_eq!(topbar_q(&search.body).as_deref(), Some("needle"));
    let more = more_link(&search.body).unwrap();
    assert_eq!(
        more.plain_note(),
        "这一轮搜索了 1 个文件，还有更多文件未搜索。"
    );
    let more_anchor = search
        .body
        .split("<a class=\"action search-more\"")
        .nth(1)
        .unwrap();
    let more_anchor = &more_anchor[..more_anchor.find('>').unwrap()];
    assert!(!more_anchor.contains("data-loading-scene"));
    assert!(more_anchor.contains("href=\"/search?__mirador=search&amp;q=needle&amp;cursor="));
}
