//! BRW-09: multi-root URL prefixes, breadcrumbs, empty states and navigation.

use crate::common::*;

use std::io::Write as _;
use std::path::Path;

use axum::Router;
use axum::http::StatusCode;
use mirador::test_support::roots::{RootEntry, RootName, RootSet};
use mirador::test_support::server::AppState;

fn multi_router(entries: &[(&str, &Path)]) -> Router {
    let roots = entries
        .iter()
        .map(|(name, path)| {
            RootEntry::new(RootName::parse(name).expect("root name"), canonical(path))
        })
        .collect();
    let set = RootSet::from_entries(roots).expect("root set");
    router(AppState::with_roots(set, 0).with_isolated_archive_temp())
}

fn prefixed(segment: &str) -> String {
    format!("/{}/", url_segment(segment))
}

fn encoded(rel: &str) -> String {
    rel.split('/')
        .map(url_segment)
        .collect::<Vec<_>>()
        .join("/")
}

fn write_encrypted_zip(path: &Path, entries: &[(&str, &[u8])], password: &str) {
    use zip::unstable::write::FileOptionsExt as _;
    let file = std::fs::File::create(path).unwrap();
    let mut zip = zip::ZipWriter::new(file);
    for (name, data) in entries {
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Stored)
            .with_deprecated_encryption(password.as_bytes())
            .unwrap();
        zip.start_file(*name, options).unwrap();
        zip.write_all(data).unwrap();
    }
    zip.finish().unwrap();
}

fn islands(html: &str) -> Vec<String> {
    let needle = "data-islands=\"";
    let start = html.find(needle).expect("data-islands") + needle.len();
    let end = html[start..].find('"').expect("islands end") + start;
    html[start..end]
        .split_whitespace()
        .map(str::to_string)
        .collect()
}

fn find_nav<'a>(nodes: &'a serde_json::Value, name: &str) -> Option<&'a serde_json::Value> {
    for node in nodes.as_array()? {
        if node.get("name").and_then(|value| value.as_str()) == Some(name) {
            return Some(node);
        }
        if let Some(children) = node.get("children")
            && let Some(found) = find_nav(children, name)
        {
            return Some(found);
        }
    }
    None
}

fn find_nav_path<'a>(nodes: &'a serde_json::Value, path: &str) -> Option<&'a serde_json::Value> {
    for node in nodes.as_array()? {
        if node.get("path").and_then(|value| value.as_str()) == Some(path) {
            return Some(node);
        }
        if let Some(children) = node.get("children")
            && let Some(found) = find_nav_path(children, path)
        {
            return Some(found);
        }
    }
    None
}

fn nav_hrefs(nodes: &serde_json::Value, out: &mut Vec<String>) {
    for node in nodes.as_array().into_iter().flatten() {
        if let Some(href) = node.get("href").and_then(|value| value.as_str()) {
            out.push(href.to_string());
        }
        if let Some(children) = node.get("children") {
            nav_hrefs(children, out);
        }
    }
}

fn readme_markdown() -> &'static str {
    "# BRW-09 多根导航\n\nbrw09_readme_marker\n\n- [guide](/guide.md)\n- [intro](docs/intro.md)\n- [home](/) \n- [pic](media/pic.png)\n\n![pic](/media/pic.png)\n\n<img src=\"media/pic.png\" alt=\"raw_html_image\">\n\n<script>window.__brw09Raw = 1</script>\n"
}

fn browse_fixture() -> Fixture {
    let fixture = Fixture::new("root");
    fixture.mkdir("empty");
    fixture.mkdir("parent/child-empty");
    fixture.mkdir("中文 目录/空");
    fixture.mkdir("sub/deep/more");
    fixture.mkdir("docs/nested");
    fixture.write("README.md", readme_markdown());
    fixture.write("guide.md", "# Guide\n\nbrw09_guide_marker\n");
    fixture.write(
        "docs/intro.md",
        "# Intro\n\nbrw09_intro_marker\n\n- [readme](../README.md)\n- [guide](/guide.md)\n",
    );
    fixture.write("docs/nested/leaf.md", "# Leaf\n\nbrw09_leaf_marker\n");
    fixture.write("sub/child.md", "# Child\n\nbrw09_child_marker\n");
    fixture.write("sub/deep/leaf.md", "# Deep\n\nbrw09_deep_leaf_marker\n");
    fixture.write("sub/deep/more/last.md", "# Last\n\nbrw09_last_marker\n");
    fixture.write("中文 目录/说明.md", "# 说明\n\nbrw09_zh_marker\n");
    fixture.write("plain.txt", "brw09_plain_marker\n");
    fixture.write(
        "page.html",
        "<!doctype html><html><body><h1>BRW-09 HTML</h1></body></html>\n",
    );
    fixture.write_bytes("media/pic.png", b"\x89PNG\r\n\x1a\n");
    write_zip_with_dirs(
        &fixture.path("bundle.zip"),
        &["docs/", "empty/"],
        &[
            (
                "docs/a.md",
                b"# Archive A\n\narchive_a_marker\n\n- [guide](/guide.md)\n",
            ),
            ("docs/b.md", b"# Archive B\n\narchive_b_marker\n"),
            ("root.txt", b"archive root marker\n"),
        ],
    );
    write_zip(&fixture.path("void.zip"), &[]);
    write_encrypted_zip(
        &fixture.path("encrypted.zip"),
        &[("secret.txt", b"secret payload\n")],
        "secret",
    );
    write_encrypted_zip(
        &fixture.path("sub/encrypted.zip"),
        &[("secret.txt", b"nested secret payload\n")],
        "secret",
    );
    fixture
}

fn design_fixture() -> Fixture {
    let fixture = Fixture::new("design");
    fixture.write("README.md", readme_markdown());
    fixture.write("note.md", "# Note\n\nbrw09_design_marker\n");
    fixture.write_bytes("media/pic.png", b"\x89PNG\r\n\x1a\n");
    write_zip(
        &fixture.path("bundle.zip"),
        &[("docs/a.md", b"# Design A\n")],
    );
    fixture
}

#[tokio::test]
async fn directory_rows_and_actions_use_the_root_prefix() {
    let root = browse_fixture();
    let design = design_fixture();
    let app = multi_router(&[("文档", root.root()), ("设计", design.root())]);
    let doc = prefixed("文档");

    let page = nav_page(&app, "/%E6%96%87%E6%A1%A3/").await;
    assert_eq!(page.status, StatusCode::OK);
    let html = page.text();
    for needle in [
        "data-page=\"dir\"".to_string(),
        "data-current-path=\"\"".to_string(),
        "data-root-name=\"文档\"".to_string(),
        format!("data-root-prefix=\"{doc}\""),
        format!("data-root-home=\"{doc}\""),
        "data-multi-root=\"1\"".to_string(),
        format!("data-nav-api=\"{doc}_nav\""),
        "id=\"nav-panel\" data-root=\"文档\"".to_string(),
        format!("<a href=\"{doc}\" data-loading-scene=\"generic\">文档</a>"),
        format!("<a class=\"icon-btn brand\" href=\"{doc}\" aria-label=\"返回首页\""),
        "<a class=\"icon-btn roots-back\" id=\"roots-back\" href=\"/\" aria-label=\"返回目录页\" data-tip=\"返回目录页\" data-loading-scene=\"generic\">".to_string(),
    ] {
        assert!(html.contains(&needle), "missing {needle}: {html}");
    }
    let back_at = html
        .find("class=\"icon-btn roots-back\"")
        .expect("roots back");
    let brand_at = html.find("class=\"icon-btn brand\"").expect("brand");
    let nav_at = html.find("id=\"nav-toggle\"").expect("nav toggle");
    assert!(
        back_at < brand_at && brand_at < nav_at,
        "topbar order should be roots-back, brand, nav: {html}"
    );
    let page_islands = islands(&html);
    assert!(
        page_islands.contains(&"nav".to_string()),
        "{page_islands:?}"
    );
    assert!(
        page_islands.contains(&"dirrows".to_string()),
        "{page_islands:?}"
    );

    // Directory row: name + folder zip.
    let sub = row_html(&html, "data-kind=\"dir\" data-name=\"sub\"").expect("sub row");
    assert!(
        sub.contains(&format!("class=\"nm\" href=\"{doc}sub/\"")),
        "{sub}"
    );
    assert!(
        sub.contains(&format!("href=\"{doc}sub/?download=zip\"")),
        "{sub}"
    );
    assert!(sub.contains("data-zip=\"1\""), "{sub}");
    // File rows: link, download, HTML source; no raw link on Markdown.
    let readme = row_html(&html, "data-file=\"README.md\"").expect("README row");
    assert!(
        readme.contains(&format!("class=\"nm\" href=\"{doc}README.md\"")),
        "{readme}"
    );
    assert!(
        readme.contains(&format!("href=\"{doc}README.md?download=1\"")),
        "{readme}"
    );
    assert!(!readme.contains("?raw=1"), "{readme}");
    let html_row = row_html(&html, "data-file=\"page.html\"").expect("html row");
    assert!(
        html_row.contains(&format!("href=\"{doc}page.html?raw=1\"")),
        "{html_row}"
    );
    assert!(
        html_row.contains(&format!("href=\"{doc}page.html?download=1\"")),
        "{html_row}"
    );
    // Media row: media source and download carry the prefix.
    let media_page = nav_page(&app, "/%E6%96%87%E6%A1%A3/media/").await;
    let media_html = media_page.text();
    let pic = row_html(&media_html, "data-file=\"pic.png\"").expect("media row");
    assert!(
        pic.contains(&format!("data-media-src=\"{doc}media/pic.png\"")),
        "{pic}"
    );
    assert!(pic.contains("data-media=\"image\""), "{pic}");
    assert!(
        pic.contains(&format!("class=\"nm\" href=\"{doc}media/pic.png\"")),
        "{pic}"
    );
    assert!(
        pic.contains(&format!("href=\"{doc}media/pic.png?download=1\"")),
        "{pic}"
    );
    assert!(
        !media_html.contains("data-media-src=\"/media/pic.png\""),
        "{media_html}"
    );
    // Archive row.
    let bundle = row_html(&html, "data-file=\"bundle.zip\"").expect("archive row");
    assert!(
        bundle.contains(&format!("class=\"nm\" href=\"{doc}bundle.zip\"")),
        "{bundle}"
    );
    assert!(
        bundle.contains(&format!("href=\"{doc}bundle.zip?download=1\"")),
        "{bundle}"
    );
    // No unprefixed row/action URL survives in a multi-root listing.
    for unprefixed in [
        "href=\"/sub/\"",
        "href=\"/sub/?download=zip\"",
        "href=\"/README.md\"",
        "href=\"/README.md?download=1\"",
        "href=\"/page.html?raw=1\"",
        "data-media-src=\"/media/pic.png\"",
        "href=\"/bundle.zip\"",
        "href=\"/bundle.zip?download=1\"",
    ] {
        assert!(
            !html.contains(unprefixed),
            "unprefixed {unprefixed}: {html}"
        );
    }
    assert!(!html.contains(&format!("{doc}{doc}")), "{html}");

    // Subdirectory rows and archive virtual rows also carry the prefix.
    let sub_page = nav_page(&app, "/%E6%96%87%E6%A1%A3/sub/").await;
    let sub_html = sub_page.text();
    assert!(
        sub_html.contains(&format!("class=\"nm\" href=\"{doc}sub/child.md\"")),
        "{sub_html}"
    );
    assert!(
        sub_html.contains(&format!("href=\"{doc}sub/child.md?download=1\"")),
        "{sub_html}"
    );
    assert!(
        sub_html.contains(&format!("href=\"{doc}sub/deep/?download=zip\"")),
        "{sub_html}"
    );
    let archive_page = nav_page(&app, "/%E6%96%87%E6%A1%A3/bundle.zip/").await;
    assert_eq!(archive_page.status, StatusCode::OK);
    let archive_html = archive_page.text();
    assert!(
        archive_html.contains(&format!("href=\"{doc}bundle.zip?download=1\"")),
        "{archive_html}"
    );
    let docs_row =
        row_html(&archive_html, "data-kind=\"dir\" data-name=\"docs\"").expect("docs row");
    assert!(
        docs_row.contains(&format!("class=\"nm\" href=\"{doc}bundle.zip/docs/\"")),
        "{docs_row}"
    );
    assert!(
        docs_row.contains(&format!("href=\"{doc}bundle.zip/docs/?download=zip\"")),
        "{docs_row}"
    );
    let root_file = row_html(&archive_html, "data-file=\"root.txt\"").expect("archive file row");
    assert!(
        root_file.contains(&format!("class=\"nm\" href=\"{doc}bundle.zip/root.txt\"")),
        "{root_file}"
    );
    assert!(
        root_file.contains(&format!("href=\"{doc}bundle.zip/root.txt?download=1\"")),
        "{root_file}"
    );

    // Encoded directory row.
    let zh = format!("/{}/{}/", encoded("文档"), encoded("中文 目录"));
    let zh_page = nav_page(&app, &zh).await;
    let zh_html = zh_page.text();
    assert!(
        zh_html.contains(&format!(
            "class=\"nm\" href=\"{}{}/{}\"",
            doc,
            encoded("中文 目录"),
            encoded("说明.md")
        )),
        "{zh_html}"
    );
    assert!(!zh_html.contains("href=\"//"), "{zh_html}");

    // Second root only links under its own prefix.
    let design_page = nav_page(&app, "/%E8%AE%BE%E8%AE%A1/").await;
    let design_html = design_page.text();
    assert!(
        design_html.contains("data-root-name=\"设计\""),
        "{design_html}"
    );
    assert!(
        design_html.contains("data-root-prefix=\"/%E8%AE%BE%E8%AE%A1/\""),
        "{design_html}"
    );
    assert!(
        design_html.contains("class=\"nm\" href=\"/%E8%AE%BE%E8%AE%A1/note.md\""),
        "{design_html}"
    );
    assert!(
        !design_html.contains(&format!("href=\"{doc}")),
        "{design_html}"
    );
}

#[tokio::test]
async fn breadcrumbs_and_empty_states_follow_the_root_context() {
    let root = browse_fixture();
    let design = design_fixture();
    let empty_root = Fixture::new("emptyroot");
    let app = multi_router(&[
        ("文档", root.root()),
        ("设计", design.root()),
        ("emptyroot", empty_root.root()),
    ]);
    let doc = prefixed("文档");
    let design = prefixed("设计");

    // Root and nested breadcrumbs: root name links to the current root home.
    let home = nav_page(&app, "/%E6%96%87%E6%A1%A3/").await.text();
    assert!(
        home.contains(&format!(
            "<a href=\"{doc}\" data-loading-scene=\"generic\">文档</a>"
        )),
        "{home}"
    );
    assert!(!home.contains("class=\"current\""), "{home}");
    let sub = nav_page(&app, "/%E6%96%87%E6%A1%A3/sub/").await.text();
    assert!(
        sub.contains(&format!(
            "<a href=\"{doc}\" data-loading-scene=\"generic\">文档</a>"
        )),
        "{sub}"
    );
    assert!(sub.contains("<span class=\"current\">sub</span>"), "{sub}");
    assert!(!sub.contains(&format!("href=\"{doc}sub/\"")), "{sub}");
    let leaf = nav_page(&app, "/%E6%96%87%E6%A1%A3/sub/deep/leaf.md")
        .await
        .text();
    assert!(
        leaf.contains(&format!(
            "<a href=\"{doc}\" data-loading-scene=\"generic\">文档</a>"
        )),
        "{leaf}"
    );
    assert!(
        leaf.contains(&format!(
            "<a href=\"{doc}sub/\" data-loading-scene=\"generic\">sub</a>"
        )),
        "{leaf}"
    );
    assert!(
        leaf.contains(&format!(
            "<a href=\"{doc}sub/deep/\" data-loading-scene=\"generic\">deep</a>"
        )),
        "{leaf}"
    );
    assert!(
        leaf.contains("<span class=\"current\">leaf.md</span>"),
        "{leaf}"
    );
    assert!(
        !leaf.contains(&format!("href=\"{doc}sub/deep/leaf.md\"")),
        "{leaf}"
    );

    let zh_dir = encoded("中文 目录");
    let zh = nav_page(
        &app,
        &format!("/{}/{}/{}", encoded("文档"), zh_dir, encoded("说明.md")),
    )
    .await
    .text();
    assert!(
        zh.contains(&format!(
            "<a href=\"{doc}{zh_dir}/\" data-loading-scene=\"generic\">中文 目录</a>"
        )),
        "{zh}"
    );
    assert!(
        zh.contains("<span class=\"current\">说明.md</span>"),
        "{zh}"
    );
    let design_home = nav_page(&app, "/%E8%AE%BE%E8%AE%A1/").await.text();
    assert!(
        design_home.contains(&format!(
            "<a href=\"{design}\" data-loading-scene=\"generic\">设计</a>"
        )),
        "{design_home}"
    );

    // Multi-root empty states: root / shallow / deep.
    let empty_page = nav_page(&app, "/emptyroot/").await;
    assert_eq!(empty_page.status, StatusCode::OK);
    let empty_text = empty_page.text();
    let section = empty_state_html(&empty_text).expect("empty root state");
    assert!(section.contains("data-empty-state=\"root\""), "{section}");
    assert!(section.contains("data-empty-root=\"1\""), "{section}");
    assert!(
        section.contains("<h1 id=\"empty-title\">根目录为空</h1>"),
        "{section}"
    );
    assert!(!section.contains("data-empty-action"), "{section}");

    let shallow = nav_page(&app, "/%E6%96%87%E6%A1%A3/empty/").await.text();
    let section = empty_state_html(&shallow).expect("shallow empty state");
    assert!(
        section.contains("data-empty-state=\"shallow\""),
        "{section}"
    );
    assert!(section.contains("data-empty-kind=\"empty\""), "{section}");
    assert!(!section.contains("data-empty-root"), "{section}");
    assert!(
        section.contains("<h1 id=\"empty-title\">此目录为空</h1>"),
        "{section}"
    );
    assert!(
        section.contains(&format!(
            "href=\"{doc}\" data-empty-action=\"parent\" data-loading-scene=\"generic\""
        )),
        "{section}"
    );
    // Same rule as single-root: a shallow empty directory only goes up.
    assert!(!section.contains("data-empty-action=\"home\""), "{section}");
    assert!(
        section.contains("class=\"action primary\" href=\""),
        "{section}"
    );

    let deep = nav_page(&app, "/%E6%96%87%E6%A1%A3/parent/child-empty/")
        .await
        .text();
    let section = empty_state_html(&deep).expect("deep empty state");
    assert!(section.contains("data-empty-state=\"deep\""), "{section}");
    assert!(
        section.contains(&format!(
            "href=\"{doc}parent/\" data-empty-action=\"parent\" data-loading-scene=\"generic\""
        )),
        "{section}"
    );
    assert!(
        section.contains(&format!(
            "href=\"{doc}\" data-empty-action=\"home\" data-loading-scene=\"generic\""
        )),
        "{section}"
    );
    let parent_at = section.find("data-empty-action=\"parent\"").unwrap();
    let home_at = section.find("data-empty-action=\"home\"").unwrap();
    assert!(parent_at < home_at, "{section}");
    assert!(
        section[..home_at].contains("class=\"action primary\""),
        "{section}"
    );

    let zh_empty = nav_page(
        &app,
        &format!("/{}/{}/{}/", encoded("文档"), zh_dir, encoded("空")),
    )
    .await
    .text();
    let section = empty_state_html(&zh_empty).expect("zh empty state");
    assert!(section.contains("data-empty-state=\"deep\""), "{section}");
    assert!(
        section.contains(&format!(
            "href=\"{doc}{zh_dir}/\" data-empty-action=\"parent\""
        )),
        "{section}"
    );
    assert!(
        section.contains(&format!("href=\"{doc}\" data-empty-action=\"home\"")),
        "{section}"
    );
    assert!(!section.contains("href=\"//"), "{section}");

    // Archive virtual empty states reuse the parent/home rules.
    let zip_empty = nav_page(&app, "/%E6%96%87%E6%A1%A3/bundle.zip/empty/")
        .await
        .text();
    let section = empty_state_html(&zip_empty).expect("archive empty state");
    assert!(section.contains("data-empty-state=\"deep\""), "{section}");
    assert!(
        section.contains(&format!(
            "href=\"{doc}bundle.zip/\" data-empty-action=\"parent\" data-loading-scene=\"extract\""
        )),
        "{section}"
    );
    assert!(
        section.contains(&format!(
            "href=\"{doc}\" data-empty-action=\"home\" data-loading-scene=\"generic\""
        )),
        "{section}"
    );
    let void = nav_page(&app, "/%E6%96%87%E6%A1%A3/void.zip/").await.text();
    let section = empty_state_html(&void).expect("empty archive root state");
    assert!(
        section.contains("data-empty-state=\"shallow\""),
        "{section}"
    );
    assert!(
        section.contains(&format!(
            "href=\"{doc}\" data-empty-action=\"parent\" data-loading-scene=\"generic\""
        )),
        "{section}"
    );
    assert!(!section.contains("data-empty-action=\"home\""), "{section}");
    assert!(void.contains("class=\"island-head\""), "{void}");

    // Single-root empty states keep the historic sparse parent/home actions.
    let single = router(app_state(root.root()));
    let shallow = nav_page(&single, "/empty/").await.text();
    let section = empty_state_html(&shallow).expect("single shallow empty state");
    assert!(
        section.contains("data-empty-state=\"shallow\""),
        "{section}"
    );
    assert!(
        section.contains("href=\"/\" data-empty-action=\"parent\" data-loading-scene=\"generic\""),
        "{section}"
    );
    assert!(!section.contains("data-empty-action=\"home\""), "{section}");
    let deep = nav_page(&single, "/parent/child-empty/").await.text();
    let section = empty_state_html(&deep).expect("single deep empty state");
    assert!(section.contains("data-empty-state=\"deep\""), "{section}");
    assert!(
        section.contains("href=\"/parent/\" data-empty-action=\"parent\""),
        "{section}"
    );
    assert!(
        section.contains("href=\"/\" data-empty-action=\"home\""),
        "{section}"
    );
    let single_empty = router(app_state(empty_root.root()));
    let root_empty = nav_page(&single_empty, "/").await.text();
    let section = empty_state_html(&root_empty).expect("single empty root state");
    assert!(section.contains("data-empty-state=\"root\""), "{section}");
    assert!(!section.contains("data-empty-action"), "{section}");
}

#[tokio::test]
async fn navigation_api_is_root_scoped_with_relative_paths() {
    let root = browse_fixture();
    let design = design_fixture();
    let app = multi_router(&[("文档", root.root()), ("设计", design.root())]);
    let doc = prefixed("文档");

    let reply = get(&app, "/%E6%96%87%E6%A1%A3/_nav?__mirador=nav").await;
    assert_eq!(reply.status, StatusCode::OK);
    assert!(reply.content_type().starts_with("application/json"));
    let nav = reply.json();
    assert_eq!(nav["root"], "文档");
    assert_eq!(nav["partial"], false);
    let tree = &nav["tree"];
    let sub = find_nav(tree, "sub").expect("sub dir node");
    assert_eq!(sub["type"], "dir");
    assert_eq!(sub["path"], "sub");
    assert!(sub.get("href").is_none(), "{sub}");
    let child = find_nav_path(tree, "sub/child.md").expect("sub child node");
    assert_eq!(child["href"], format!("{doc}sub/child.md").as_str());
    assert_eq!(child["path"], "sub/child.md");
    assert_eq!(child["type"], "file");
    assert_eq!(child["loading_scene"], "preview");
    let intro = find_nav_path(tree, "docs/intro.md").expect("docs intro node");
    assert_eq!(intro["href"], format!("{doc}docs/intro.md").as_str());
    let zh = find_nav(tree, "中文 目录").expect("zh dir node");
    assert_eq!(zh["path"], "中文 目录");
    assert!(zh.get("href").is_none(), "{zh}");
    let zh_note = find_nav_path(tree, "中文 目录/说明.md").expect("zh file node");
    assert_eq!(
        zh_note["href"],
        format!("{doc}{}/{}", encoded("中文 目录"), encoded("说明.md")).as_str()
    );
    let pic = find_nav_path(tree, "media/pic.png").expect("media node");
    assert_eq!(pic["href"], format!("{doc}media/pic.png").as_str());
    assert_eq!(pic["media"], "image");
    let bundle = find_nav(tree, "bundle.zip").expect("archive node");
    assert_eq!(bundle["href"], format!("{doc}bundle.zip").as_str());
    assert_eq!(bundle["loading_scene"], "extract");
    let mut hrefs = Vec::new();
    nav_hrefs(tree, &mut hrefs);
    assert!(!hrefs.is_empty());
    assert!(
        hrefs.iter().all(|href| href.starts_with(&doc)),
        "all nav hrefs are prefixed: {hrefs:?}"
    );
    assert!(
        !tree.to_string().contains("\"path\":\"%E6%96%87"),
        "paths stay root relative: {tree}"
    );

    // Active spine is a root-relative path.
    let active = get(
        &app,
        "/%E6%96%87%E6%A1%A3/_nav?__mirador=nav&active=sub/deep/leaf.md",
    )
    .await
    .json();
    let active_leaf = find_nav_path(&active["tree"], "sub/deep/leaf.md").expect("active leaf");
    assert_eq!(
        active_leaf["href"],
        format!("{doc}sub/deep/leaf.md").as_str()
    );

    // Lazy loading: root-relative dir, prefixed node hrefs, placeholder-free children.
    let lazy = get(
        &app,
        "/%E6%96%87%E6%A1%A3/_nav?__mirador=nav&dir=sub/deep/more",
    )
    .await
    .json();
    assert_eq!(lazy["root"], "文档");
    assert_eq!(lazy["dir"], "sub/deep/more");
    assert_eq!(lazy["partial"], false);
    let last = find_nav(&lazy["nodes"], "last.md").expect("lazy last.md");
    assert_eq!(last["href"], format!("{doc}sub/deep/more/last.md").as_str());
    assert_eq!(last["path"], "sub/deep/more/last.md");

    // The other root's nav never leaks the first root's prefix.
    let design_nav = get(&app, "/%E8%AE%BE%E8%AE%A1/_nav?__mirador=nav")
        .await
        .json();
    assert_eq!(design_nav["root"], "设计");
    let mut design_hrefs = Vec::new();
    nav_hrefs(&design_nav["tree"], &mut design_hrefs);
    assert!(
        design_hrefs
            .iter()
            .all(|href| href.starts_with("/%E8%AE%BE%E8%AE%A1/")),
        "{design_hrefs:?}"
    );
    assert!(
        !design_hrefs.iter().any(|href| href.starts_with(&doc)),
        "{design_hrefs:?}"
    );

    // Root-scoped nav only: origin-level and unprefixed paths do not answer.
    for uri in [
        "/_nav?__mirador=nav",
        "/_nav",
        "/%E8%AE%BE%E8%AE%A1/_nav",
        "/%E6%96%87%E6%A1%A3/_nav?__mirador=wrong",
    ] {
        let reply = get(&app, uri).await;
        assert_eq!(
            reply.status,
            StatusCode::NOT_FOUND,
            "{uri}: {}",
            reply.text()
        );
    }

    // Single-root nav keeps the origin endpoint, unprefixed hrefs and basename root.
    let single = router(app_state(root.root()));
    let reply = get(&single, "/_nav?__mirador=nav").await;
    assert_eq!(reply.status, StatusCode::OK);
    let single_nav = reply.json();
    assert_eq!(single_nav["root"], "root");
    let child = find_nav_path(&single_nav["tree"], "sub/child.md").expect("single child node");
    assert_eq!(child["href"], "/sub/child.md");
    let mut single_hrefs = Vec::new();
    nav_hrefs(&single_nav["tree"], &mut single_hrefs);
    assert!(
        single_hrefs.iter().all(|href| !href.starts_with("/root/")),
        "{single_hrefs:?}"
    );
}

#[tokio::test]
async fn markdown_links_follow_the_current_root_and_stay_cached_per_root() {
    let root = browse_fixture();
    let design = design_fixture();
    let app = multi_router(&[
        ("文档", root.root()),
        ("副本", root.root()),
        ("设计", design.root()),
    ]);
    let doc = prefixed("文档");
    let copy = prefixed("副本");
    let design_prefix = prefixed("设计");

    // Root-relative, relative, root-home and image links map to the current root.
    let page = nav_page(&app, "/%E6%96%87%E6%A1%A3/README.md").await;
    assert_eq!(page.status, StatusCode::OK);
    let html = page.text();
    for needle in [
        format!("href=\"{doc}guide.md\""),
        format!("href=\"{doc}docs/intro.md\""),
        format!("href=\"{doc}\""),
        format!("src=\"{doc}media/pic.png\""),
        format!("href=\"{doc}README.md?download=1\""),
        format!("href=\"{doc}README.md?raw=1\""),
        format!("data-export-offline-url=\"{doc}README.md?__mirador=offline\""),
        "data-current-path=\"README.md\"".to_string(),
        format!("data-root-prefix=\"{doc}\""),
        "brw09_readme_marker".to_string(),
    ] {
        assert!(html.contains(&needle), "missing {needle}: {html}");
    }
    assert!(!html.contains("href=\"/guide.md\""), "{html}");
    assert!(!html.contains("href=\"/docs/intro.md\""), "{html}");
    assert!(!html.contains("src=\"/media/pic.png\""), "{html}");
    assert!(!html.contains(&format!("href=\"{doc}{doc}")), "{html}");
    // Markdown body links themselves never fall back to an unprefixed `/`.
    let body_start = html
        .find("<article class=\"markdown-body\">")
        .expect("prose");
    let prose = &html[body_start..html[body_start..].find("</article>").unwrap() + body_start];
    assert!(!prose.contains("href=\"/\""), "{prose}");
    // Raw HTML and raw scripts are not rewritten.
    assert!(
        html.contains("<img src=\"media/pic.png\" alt=\"raw_html_image\">"),
        "{html}"
    );
    assert!(
        html.contains("<script>window.__brw09Raw = 1</script>"),
        "{html}"
    );

    // Relative `../` and root-relative links from a nested document.
    let intro = nav_page(&app, "/%E6%96%87%E6%A1%A3/docs/intro.md")
        .await
        .text();
    assert!(
        intro.contains(&format!("href=\"{doc}README.md\"")),
        "{intro}"
    );
    assert!(
        intro.contains(&format!("href=\"{doc}guide.md\"")),
        "{intro}"
    );
    assert!(intro.contains("brw09_intro_marker"), "{intro}");

    // Same physical directory under a second root: each prefix stays correct
    // when requests alternate, and a distinct root gets its own prefix too.
    let copy_html = nav_page(&app, "/%E5%89%AF%E6%9C%AC/README.md").await.text();
    for needle in [
        format!("href=\"{copy}guide.md\""),
        format!("href=\"{copy}docs/intro.md\""),
        format!("href=\"{copy}\""),
        format!("src=\"{copy}media/pic.png\""),
        "data-root-name=\"副本\"".to_string(),
    ] {
        assert!(copy_html.contains(&needle), "missing {needle}: {copy_html}");
    }
    assert!(!copy_html.contains(&format!("href=\"{doc}")), "{copy_html}");
    assert!(!copy_html.contains(&format!("src=\"{doc}")), "{copy_html}");
    let again = nav_page(&app, "/%E6%96%87%E6%A1%A3/README.md").await.text();
    assert!(
        again.contains(&format!("href=\"{doc}guide.md\"")),
        "{again}"
    );
    assert!(!again.contains(&format!("href=\"{copy}")), "{again}");
    let design_html = nav_page(&app, "/%E8%AE%BE%E8%AE%A1/README.md").await.text();
    for needle in [
        format!("href=\"{design_prefix}guide.md\""),
        format!("href=\"{design_prefix}docs/intro.md\""),
    ] {
        assert!(
            design_html.contains(&needle),
            "missing {needle}: {design_html}"
        );
    }
    assert!(
        !design_html.contains(&format!("href=\"{doc}")),
        "{design_html}"
    );

    // Source page actions are prefixed in multi-root (raw Markdown preview link).
    let raw_doc = nav_page(&app, "/%E6%96%87%E6%A1%A3/README.md?raw=1")
        .await
        .text();
    assert!(raw_doc.contains("data-page=\"source\""), "{raw_doc}");
    assert!(
        raw_doc.contains(&format!("href=\"{doc}README.md\"")),
        "{raw_doc}"
    );
    assert!(raw_doc.contains(">预览<"), "{raw_doc}");
    assert!(!raw_doc.contains("href=\"/README.md\""), "{raw_doc}");
    let plain = nav_page(&app, "/%E6%96%87%E6%A1%A3/plain.txt").await.text();
    assert!(plain.contains("data-current-path=\"plain.txt\""), "{plain}");
    assert!(
        plain.contains(&format!("data-root-prefix=\"{doc}\"")),
        "{plain}"
    );
    assert!(!plain.contains("href=\"/plain.txt\""), "{plain}");

    // Single-root Markdown stays unprefixed (zero URL change).
    let single = router(app_state(root.root()));
    let single_html = nav_page(&single, "/README.md").await.text();
    for needle in [
        "href=\"/guide.md\"",
        "href=\"/docs/intro.md\"",
        "href=\"/\"",
        "src=\"/media/pic.png\"",
        "href=\"/README.md?download=1\"",
        "href=\"/README.md?raw=1\"",
        "data-export-offline-url=\"/README.md?__mirador=offline\"",
        "data-root-prefix=\"/\"",
    ] {
        assert!(
            single_html.contains(needle),
            "missing {needle}: {single_html}"
        );
    }
    assert!(!single_html.contains("/root/guide.md"), "{single_html}");
    assert!(
        single_html.contains("<img src=\"media/pic.png\" alt=\"raw_html_image\">"),
        "{single_html}"
    );
}

#[tokio::test]
async fn archive_links_prompts_and_error_pages_use_the_root_prefix() {
    let root = browse_fixture();
    let app = multi_router(&[("文档", root.root()), ("副本", root.root())]);
    let doc = prefixed("文档");
    let copy = prefixed("副本");

    // Root listing archive row and archive download.
    let home = nav_page(&app, "/%E6%96%87%E6%A1%A3/").await.text();
    let archive_row = row_html(&home, "data-file=\"encrypted.zip\"").expect("encrypted row");
    assert!(
        archive_row.contains(&format!("class=\"nm\" href=\"{doc}encrypted.zip\"")),
        "{archive_row}"
    );
    assert!(
        archive_row.contains(&format!("href=\"{doc}encrypted.zip?download=1\"")),
        "{archive_row}"
    );
    assert!(
        archive_row.contains("data-loading-scene=\"extract\""),
        "{archive_row}"
    );

    let archive = nav_page(&app, "/%E6%96%87%E6%A1%A3/bundle.zip/").await;
    assert_eq!(archive.status, StatusCode::OK);
    let html = archive.text();
    assert!(
        html.contains(&format!("href=\"{doc}bundle.zip?download=1\"")),
        "{html}"
    );
    let crumb = html
        .split("<nav class=\"crumbs\" aria-label=\"面包屑\">")
        .nth(1)
        .and_then(|rest| rest.split("</nav>").next())
        .expect("archive crumbs");
    assert!(
        crumb.contains(&format!(
            "<a href=\"{doc}\" data-loading-scene=\"generic\">文档</a>"
        )),
        "{crumb}"
    );
    assert!(
        crumb.contains("<span class=\"current\">bundle.zip</span>"),
        "{crumb}"
    );
    assert!(
        !crumb.contains(&format!("href=\"{doc}bundle.zip/\"")),
        "{crumb}"
    );

    // Archive entry crumbs point at prefixed virtual ancestors.
    let entry = nav_page(&app, "/%E6%96%87%E6%A1%A3/bundle.zip/docs/a.md").await;
    assert_eq!(entry.status, StatusCode::OK);
    let html = entry.text();
    assert!(html.contains("archive_a_marker"), "{html}");
    let crumb = html
        .split("<nav class=\"crumbs\" aria-label=\"面包屑\">")
        .nth(1)
        .and_then(|rest| rest.split("</nav>").next())
        .expect("entry crumbs");
    assert!(
        crumb.contains(&format!(
            "<a href=\"{doc}bundle.zip/\" data-loading-scene=\"generic\">bundle.zip</a>"
        )),
        "{crumb}"
    );
    assert!(
        crumb.contains(&format!(
            "<a href=\"{doc}bundle.zip/docs/\" data-loading-scene=\"generic\">docs</a>"
        )),
        "{crumb}"
    );
    assert!(
        crumb.contains("<span class=\"current\">a.md</span>"),
        "{crumb}"
    );
    // Root-relative Markdown links inside an archive map to the current root.
    assert!(html.contains(&format!("href=\"{doc}guide.md\"")), "{html}");
    assert!(!html.contains("href=\"/guide.md\""), "{html}");

    // Encrypted prompts: endpoint/cancel/path stay root scoped/relative.
    for (uri, endpoint, path, cancel) in [
        (
            "/%E6%96%87%E6%A1%A3/encrypted.zip/".to_string(),
            format!("{doc}_archive?__mirador=archive"),
            "encrypted.zip/".to_string(),
            doc.clone(),
        ),
        (
            "/%E5%89%AF%E6%9C%AC/encrypted.zip/".to_string(),
            format!("{copy}_archive?__mirador=archive"),
            "encrypted.zip/".to_string(),
            copy.clone(),
        ),
        (
            "/%E6%96%87%E6%A1%A3/sub/encrypted.zip/".to_string(),
            format!("{doc}_archive?__mirador=archive"),
            "sub/encrypted.zip/".to_string(),
            format!("{doc}sub/"),
        ),
    ] {
        let prompt = nav_page(&app, &uri).await;
        assert_eq!(prompt.status, StatusCode::OK, "{uri}");
        let html = prompt.text();
        for needle in [
            format!("data-archive-endpoint=\"{endpoint}\""),
            format!("data-archive-path=\"{path}\""),
            format!("data-archive-cancel=\"{cancel}\""),
            format!("action=\"{endpoint}\""),
            "id=\"archive-unlock-dialog\"".to_string(),
        ] {
            assert!(html.contains(&needle), "{uri} missing {needle}: {html}");
        }
        assert!(!html.contains("secret.txt"), "{uri} leaked entry names");
        assert!(!html.contains("secret payload"), "{uri} leaked entry bytes");
    }
    let nested = nav_page(&app, "/%E6%96%87%E6%A1%A3/sub/encrypted.zip/")
        .await
        .text();
    let crumb = nested
        .split("<nav class=\"crumbs\" aria-label=\"面包屑\">")
        .nth(1)
        .and_then(|rest| rest.split("</nav>").next())
        .expect("nested unlock crumbs");
    assert!(
        crumb.contains(&format!(
            "<a href=\"{doc}sub/\" data-loading-scene=\"generic\">sub</a>"
        )),
        "{crumb}"
    );
    assert!(
        crumb.contains("<span class=\"current\">encrypted.zip</span>"),
        "{crumb}"
    );

    // Error pages: known root keeps root chrome and homes at the root; unknown
    // root is rootless and keeps `/` (the selection page) as its home.
    let missing = nav_page(&app, "/%E6%96%87%E6%A1%A3/missing.md").await;
    assert_eq!(missing.status, StatusCode::NOT_FOUND);
    let html = missing.text();
    assert!(html.contains("data-error-page=\"1\""), "{html}");
    assert!(html.contains("data-root-name=\"文档\""), "{html}");
    assert!(
        html.contains(&format!("data-root-prefix=\"{doc}\"")),
        "{html}"
    );
    assert!(html.contains("data-multi-root=\"1\""), "{html}");
    assert!(
        html.contains("id=\"nav-panel\" data-root=\"文档\""),
        "{html}"
    );
    assert!(islands(&html).contains(&"nav".to_string()), "{html}");
    assert!(!html.contains("class=\"gap-crumb\""), "{html}");
    assert!(
        html.contains(&format!(
            "<a class=\"icon-btn brand\" href=\"{doc}\" aria-label=\"返回首页\""
        )),
        "{html}"
    );
    assert!(
        html.contains("<a class=\"icon-btn roots-back\" id=\"roots-back\" href=\"/\" aria-label=\"返回目录页\" data-tip=\"返回目录页\" data-loading-scene=\"generic\">"),
        "{html}"
    );
    assert!(
        html.contains(&format!("data-history-fallback=\"{doc}\"")),
        "{html}"
    );
    assert!(
        html.contains(&format!(
            "<a class=\"action\" href=\"{doc}\" data-loading-scene=\"generic\">"
        )),
        "{html}"
    );
    let copy_missing = nav_page(&app, "/%E5%89%AF%E6%9C%AC/missing.md")
        .await
        .text();
    assert!(
        copy_missing.contains("data-root-name=\"副本\""),
        "{copy_missing}"
    );
    assert!(
        copy_missing.contains("id=\"nav-panel\" data-root=\"副本\""),
        "{copy_missing}"
    );

    let unknown = nav_page(&app, "/unknown/").await;
    assert_eq!(unknown.status, StatusCode::NOT_FOUND);
    let html = unknown.text();
    assert!(html.contains("data-error-page=\"1\""), "{html}");
    assert!(html.contains("data-root-name=\"\""), "{html}");
    assert!(html.contains("data-root-prefix=\"/\""), "{html}");
    assert!(html.contains("data-multi-root=\"0\""), "{html}");
    assert!(!html.contains("id=\"nav-panel\""), "{html}");
    assert!(!html.contains("id=\"nav-toggle\""), "{html}");
    assert!(!islands(&html).contains(&"nav".to_string()), "{html}");
    assert!(!html.contains("class=\"crumbs\""), "{html}");
    assert!(html.contains("href=\"/\""), "{html}");
    assert!(html.contains("data-history-fallback=\"/\""), "{html}");
    assert!(
        !html.contains("roots-back") && !html.contains("id=\"roots-back\""),
        "rootless pages must not show 返回目录页: {html}"
    );
}

#[tokio::test]
async fn root_display_names_and_single_root_urls_stay_unchanged() {
    let root = browse_fixture();
    let empty_root = Fixture::new("emptyroot");
    let root_base = root
        .root()
        .file_name()
        .unwrap()
        .to_str()
        .unwrap()
        .to_string();

    // Multi-root `default` shows the root name, not the directory basename.
    let multi = multi_router(&[("default", empty_root.root()), ("文档", root.root())]);
    let default_home = nav_page(&multi, "/default/").await.text();
    assert!(
        default_home.contains("data-root-name=\"default\""),
        "{default_home}"
    );
    assert!(
        default_home.contains("data-root-prefix=\"/default/\""),
        "{default_home}"
    );
    assert!(
        default_home.contains("id=\"nav-panel\" data-root=\"default\""),
        "{default_home}"
    );
    assert!(
        default_home.contains("data-empty-state=\"root\""),
        "{default_home}"
    );
    let doc_home = nav_page(&multi, "/%E6%96%87%E6%A1%A3/").await.text();
    assert!(doc_home.contains("data-root-name=\"文档\""), "{doc_home}");
    assert!(
        doc_home.contains("id=\"nav-panel\" data-root=\"文档\""),
        "{doc_home}"
    );

    // Single root `default`: basename display name, unprefixed URLs, origin endpoints.
    let single = router(app_state(root.root()));
    let home = nav_page(&single, "/").await;
    assert_eq!(home.status, StatusCode::OK);
    let html = home.text();
    for needle in [
        "data-page=\"dir\"".to_string(),
        format!("data-root-name=\"{root_base}\""),
        "data-root-prefix=\"/\"".to_string(),
        "data-root-home=\"/\"".to_string(),
        "data-multi-root=\"0\"".to_string(),
        "data-nav-api=\"/_nav\"".to_string(),
        "data-current-path=\"\"".to_string(),
        format!("id=\"nav-panel\" data-root=\"{root_base}\""),
        format!("<a href=\"/\" data-loading-scene=\"generic\">{root_base}</a>"),
        "href=\"/sub/\"".to_string(),
        "href=\"/sub/?download=zip\"".to_string(),
        "href=\"/README.md\"".to_string(),
        "href=\"/README.md?download=1\"".to_string(),
        "href=\"/bundle.zip\"".to_string(),
        "href=\"/bundle.zip?download=1\"".to_string(),
    ] {
        assert!(html.contains(&needle), "missing {needle}: {html}");
    }
    assert!(!html.contains(&format!("href=\"/{root_base}/")), "{html}");
    assert!(
        html.contains("<a class=\"icon-btn brand\" href=\"/\" aria-label=\"返回首页\""),
        "{html}"
    );
    assert!(!html.contains("roots-back"), "{html}");
    assert!(!html.contains("data-page=\"roots\""), "{html}");
    let single_media = nav_page(&single, "/media/").await.text();
    assert!(
        single_media.contains("data-media-src=\"/media/pic.png\""),
        "{single_media}"
    );

    // Origin endpoints still work; the root name is not a URL segment.
    let reply = get(&single, "/_nav?__mirador=nav").await;
    assert_eq!(reply.status, StatusCode::OK);
    let nav = reply.json();
    assert_eq!(nav["root"], root_base.as_str());
    let child = find_nav_path(&nav["tree"], "sub/child.md").expect("single child node");
    assert_eq!(child["href"], "/sub/child.md");
    let reply = get(&single, "/_archive?__mirador=archive").await;
    assert_eq!(reply.status, StatusCode::METHOD_NOT_ALLOWED);
    let named_segment = format!("/{}/", url_segment(&root_base));
    let reply = get(&single, &named_segment).await;
    assert_eq!(
        reply.status,
        StatusCode::NOT_FOUND,
        "single root does not parse its display name"
    );
    let reply = get(&single, &format!("/{root_base}/_nav?__mirador=nav")).await;
    assert_eq!(
        reply.status,
        StatusCode::NOT_FOUND,
        "root-scoped endpoints are multi-root only"
    );

    // Subdirectory empty state in single-root mode keeps the older parent-only action.
    let shallow = nav_page(&single, "/empty/").await.text();
    let section = empty_state_html(&shallow).expect("single shallow empty state");
    assert!(
        section.contains("data-empty-state=\"shallow\""),
        "{section}"
    );
    assert!(
        section.contains("href=\"/\" data-empty-action=\"parent\" data-loading-scene=\"generic\""),
        "{section}"
    );
    assert!(!section.contains("data-empty-action=\"home\""), "{section}");

    // Single named root: `/` is a directory page, display name is the root name,
    // and `/<root-name>/` is ordinary root content (404), never a prefix route.
    let named = multi_router(&[("文档", root.root())]);
    let named_home = nav_page(&named, "/").await.text();
    assert!(named_home.contains("data-page=\"dir\""), "{named_home}");
    assert!(
        named_home.contains("data-root-name=\"文档\""),
        "{named_home}"
    );
    assert!(
        named_home.contains("data-root-prefix=\"/\""),
        "{named_home}"
    );
    assert!(named_home.contains("data-multi-root=\"0\""), "{named_home}");
    assert!(
        named_home.contains("id=\"nav-panel\" data-root=\"文档\""),
        "{named_home}"
    );
    assert!(named_home.contains("href=\"/README.md\""), "{named_home}");
    assert!(!named_home.contains("data-page=\"roots\""), "{named_home}");
    assert!(!named_home.contains("/%E6%96%87%E6%A1%A3/"), "{named_home}");
    let reply = get(&named, "/%E6%96%87%E6%A1%A3/").await;
    assert_eq!(reply.status, StatusCode::NOT_FOUND);
    let body = reply.text();
    assert!(body.contains("data-root-name=\"文档\""), "{body}");
    assert!(body.contains("id=\"nav-panel\""), "{body}");
    assert!(!body.contains("data-file=\"README.md\""), "{body}");
    let reply = get(&named, "/%E6%96%87%E6%A1%A3/README.md").await;
    assert_eq!(reply.status, StatusCode::NOT_FOUND);
    let reply = get(&named, "/_nav?__mirador=nav").await;
    assert_eq!(reply.status, StatusCode::OK);
    let nav = reply.json();
    assert_eq!(nav["root"], "文档");
    let mut hrefs = Vec::new();
    nav_hrefs(&nav["tree"], &mut hrefs);
    assert!(
        hrefs
            .iter()
            .all(|href| !href.starts_with("/%E6%96%87%E6%A1%A3/")),
        "{hrefs:?}"
    );
    let named_doc = nav_page(&named, "/README.md").await.text();
    assert!(named_doc.contains("href=\"/guide.md\""), "{named_doc}");
    assert!(
        !named_doc.contains("href=\"/%E6%96%87%E6%A1%A3/"),
        "{named_doc}"
    );

    // Display-name rule shared by all renderers.
    let single_default = RootSet::single_default(canonical(root.root()));
    assert_eq!(single_default.display_names(), vec![root_base.clone()]);
    let single_named =
        RootSet::from_single(RootName::parse("文档").unwrap(), canonical(root.root()));
    assert_eq!(single_named.display_names(), vec!["文档".to_string()]);
    let multi_set = RootSet::from_entries(vec![
        RootEntry::new(
            RootName::parse("default").unwrap(),
            canonical(empty_root.root()),
        ),
        RootEntry::new(RootName::parse("文档").unwrap(), canonical(root.root())),
    ])
    .unwrap();
    assert_eq!(
        multi_set.display_names(),
        vec!["default".to_string(), "文档".to_string()]
    );
}
