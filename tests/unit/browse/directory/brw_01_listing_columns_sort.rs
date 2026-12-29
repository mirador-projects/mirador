//! BRW-01: directory listing columns, server-side ordering and path handling.

use crate::common::*;
use axum::http::{Method, StatusCode};

fn listing() -> Fixture {
    let fixture = Fixture::new("root");
    fixture.mkdir("alpha");
    fixture.write("alpha/child.md", "# child\n");
    fixture.mkdir("beta");
    fixture.write("beta/note.txt", "beta note\n");
    fixture.mkdir("中文目录");
    fixture.write("中文目录/文件.md", "# 文件\n");
    fixture.mkdir("node_modules/pkg");
    fixture.write("node_modules/pkg/index.js", "module.exports = 1;\n");
    fixture.mkdir(".hidden");
    fixture.write(".hidden/secret.md", "# secret\n");
    fixture.write(".env", "MODE=test\n");
    fixture.write(".DS_Store", "junk");
    fixture.write("a#b.md", "# hash\n");
    fixture.write("a&b.txt", "amp\n");
    fixture.write("a.md", "# A\n");
    fixture.write("b.md", "# B\n\nB body text\n");
    fixture.write("notes.txt", "notes\n");
    fixture.write("z.rs", "fn main() {}\n");
    fixture.write("中文 名称.md", "# 中文\n");
    fixture.write_bytes("带 空格.png", b"\x89PNG\r\n\x1a\n");
    #[cfg(unix)]
    fixture.write("a\"b?c%d.txt", "weird name\n");
    fixture
}

fn assert_mtime_shape(label: &str, value: &str) {
    assert_eq!(value.len(), 16, "{label}: {value}");
    let bytes = value.as_bytes();
    assert!(
        bytes[..4].iter().all(u8::is_ascii_digit),
        "{label}: {value}"
    );
    assert_eq!(bytes[4], b'-', "{label}: {value}");
    assert!(
        bytes[5..7].iter().all(u8::is_ascii_digit),
        "{label}: {value}"
    );
    assert_eq!(bytes[7], b'-', "{label}: {value}");
    assert!(
        bytes[8..10].iter().all(u8::is_ascii_digit),
        "{label}: {value}"
    );
    assert_eq!(bytes[10], b' ', "{label}: {value}");
    assert!(
        bytes[11..13].iter().all(u8::is_ascii_digit),
        "{label}: {value}"
    );
    assert_eq!(bytes[13], b':', "{label}: {value}");
    assert!(
        bytes[14..16].iter().all(u8::is_ascii_digit),
        "{label}: {value}"
    );
}

#[tokio::test]
async fn listing_uses_fixed_five_columns_and_folder_first_name_order() {
    let fixture = listing();
    let app = router(app_state(fixture.root()));
    let reply = nav_page(&app, "/").await;
    assert_eq!(reply.status, StatusCode::OK);
    let html = reply.text();

    // Header: icon cell + name/size/time/actions; sortable columns start unsorted.
    assert!(
        html.contains("<div class=\"dir-head\" role=\"row\">"),
        "{html}"
    );
    assert!(
        html.contains("class=\"head-icon\" aria-hidden=\"true\""),
        "{html}"
    );
    for (class, label) in [
        ("head-name", "名称"),
        ("head-size", "大小"),
        ("head-time", "修改时间"),
        ("head-actions", "操作"),
    ] {
        assert!(
            html.contains(&format!("class=\"head-col {class}\"")),
            "{html}"
        );
        assert!(html.contains(label), "{html}");
    }
    // The default name · ascending order is aligned between the desktop header
    // and the mobile toolbar summary.
    assert!(
        html.contains("role=\"columnheader\" aria-sort=\"ascending\""),
        "{html}"
    );
    assert_eq!(html.matches("aria-sort=\"none\"").count(), 2, "{html}");
    assert!(!html.contains("aria-sort=\"descending\""));
    for key in ["name", "size", "time"] {
        assert!(
            html.contains(&format!("data-sort=\"{key}\"")),
            "missing sort control {key}"
        );
    }
    // Sort controls are server-disabled until the dirrows island enables them.
    assert_eq!(
        html.matches("class=\"dir-sort\" type=\"button\"").count(),
        3
    );
    assert!(html.matches("disabled>").count() >= 3);

    // Mobile sorting skeleton: a sticky toolbar with the default summary and a
    // server-disabled 排序 button, plus the hidden bottom sheet. No-JS users
    // still see the default order with a readable summary.
    for needle in [
        "<div class=\"dir-toolbar\" data-dir-toolbar role=\"region\" aria-label=\"目录排序\">",
        "<span class=\"dir-sort-caption\">当前排序：</span>",
        "<span class=\"dir-sort-value\" data-dir-sort-value>名称 · 升序</span>",
        "<button class=\"dir-sort-open\" type=\"button\" aria-haspopup=\"dialog\" aria-controls=\"dir-sort-sheet\" aria-expanded=\"false\" disabled>",
        "data-icon=\"swap_vert\" aria-hidden=\"true\"></span><span>排序</span>",
        "<div class=\"dir-sheet-scrim\" data-dir-scrim hidden></div>",
        "<section class=\"dir-sheet\" id=\"dir-sort-sheet\" role=\"dialog\" aria-modal=\"true\" aria-labelledby=\"dir-sort-title\" hidden>",
        "<h2 id=\"dir-sort-title\" tabindex=\"-1\">排序</h2>",
        "class=\"dir-sheet-close\" type=\"button\" aria-label=\"关闭排序\"",
        "id=\"dir-field-label\">排序依据</div>",
        "role=\"radio\" aria-checked=\"true\" data-sort-field=\"name\"",
        "data-sort-field=\"size\"",
        "data-sort-field=\"time\"",
        "id=\"dir-dir-label\">排列顺序</div>",
        "role=\"radio\" aria-checked=\"true\" data-sort-dir=\"asc\">升序</button>",
        "role=\"radio\" aria-checked=\"false\" data-sort-dir=\"desc\">降序</button>",
        "class=\"dir-sort-hint\" id=\"dir-sort-hint\">名称：A → Z</p>",
        "class=\"dir-sheet-done\" type=\"button\">完成</button>",
    ] {
        assert!(
            html.contains(needle),
            "missing mobile sort skeleton {needle}: {html}"
        );
    }
    assert_eq!(
        html.matches("data-sort-field=\"").count(),
        3,
        "three field radios: {html}"
    );
    assert_eq!(
        html.matches("data-sort-dir=\"").count(),
        2,
        "two direction segments: {html}"
    );
    // The toolbar sits above the list and the sheet outside the card; the
    // desktop table header is still rendered in the HTML for >720 layouts.
    let toolbar_at = html.find("data-dir-toolbar").expect("toolbar");
    let head_at = html.find("class=\"dir-head\"").expect("dir head");
    let list_at = html.find("class=\"dir-list\"").expect("dir list");
    let sheet_at = html.find("id=\"dir-sort-sheet\"").expect("sort sheet");
    assert!(
        toolbar_at < list_at && list_at < head_at && head_at < sheet_at,
        "toolbar/list/head/sheet order: {html}"
    );

    let rows = row_tags(&html);
    // Directories first, then files, each group lowercased-name ascending.
    #[cfg(unix)]
    let expected = [
        ".hidden",
        "alpha",
        "beta",
        "node_modules",
        "中文目录",
        ".DS_Store",
        ".env",
        "a&quot;b?c%d.txt",
        "a#b.md",
        "a&amp;b.txt",
        "a.md",
        "b.md",
        "notes.txt",
        "z.rs",
        "中文 名称.md",
        "带 空格.png",
    ];
    #[cfg(not(unix))]
    let expected = [
        ".hidden",
        "alpha",
        "beta",
        "node_modules",
        "中文目录",
        ".DS_Store",
        ".env",
        "a#b.md",
        "a&amp;b.txt",
        "a.md",
        "b.md",
        "notes.txt",
        "z.rs",
        "中文 名称.md",
        "带 空格.png",
    ];
    assert_eq!(rows.len(), expected.len(), "{rows:?}");
    for (row, name) in rows.iter().zip(expected) {
        let attr_name = if row.contains("data-kind=\"dir\"") {
            attr(row, "data-name").expect("data-name")
        } else {
            attr(row, "data-file").expect("data-file")
        };
        assert_eq!(attr_name, name, "{row}");
    }
    // Every real entry is listed by default: hidden directories, node_modules
    // and .DS_Store are ordinary rows, matching hidden files like .env.
    let hidden_dir =
        row_html(&html, "data-kind=\"dir\" data-name=\".hidden\"").expect(".hidden row");
    assert!(hidden_dir.contains("href=\"/.hidden/\""), "{hidden_dir}");
    assert!(
        hidden_dir.contains("href=\"/.hidden/?download=zip\""),
        "{hidden_dir}"
    );
    let modules_dir =
        row_html(&html, "data-kind=\"dir\" data-name=\"node_modules\"").expect("node_modules row");
    assert!(
        modules_dir.contains("href=\"/node_modules/\""),
        "{modules_dir}"
    );
    let ds_store = row_html(&html, "data-file=\".DS_Store\"").expect(".DS_Store row");
    assert!(ds_store.contains("data-kind=\"file\""), "{ds_store}");
    assert!(ds_store.contains("href=\"/.DS_Store\""), "{ds_store}");
    assert!(html.contains("data-file=\".env\""), "{html}");

    let dir_row = row_html(&html, "data-kind=\"dir\" data-name=\"alpha\"").expect("alpha row");
    assert!(dir_row.contains("class=\"file-icon folder\""), "{dir_row}");
    assert!(
        dir_row.contains("class=\"meta-size\">—</span>"),
        "{dir_row}"
    );
    assert!(dir_row.contains("class=\"meta-time\">"), "{dir_row}");
    assert!(
        dir_row.contains(
            "class=\"nm\" href=\"/alpha/\" title=\"alpha\" data-loading-scene=\"generic\""
        ),
        "{dir_row}"
    );
    assert!(
        dir_row.contains("href=\"/alpha/?download=zip\""),
        "{dir_row}"
    );
    assert!(dir_row.contains("data-zip=\"1\""), "{dir_row}");
    assert!(dir_row.contains("data-mtime=\""), "{dir_row}");
    assert_mtime_shape("dir time", &text_after(dir_row, "class=\"meta-time\">"));

    let file_row = row_html(&html, "data-file=\"a.md\"").expect("a.md row");
    assert!(file_row.contains("data-kind=\"file\""), "{file_row}");
    assert!(file_row.contains("data-size=\"4\""), "{file_row}");
    assert!(file_row.contains("data-mtime=\""), "{file_row}");
    assert!(
        file_row.contains("href=\"/a.md\" title=\"a.md\" data-loading-scene=\"preview\""),
        "{file_row}"
    );
    assert!(file_row.contains("href=\"/a.md?download=1\""), "{file_row}");
    assert!(file_row.contains("meta-size\"><1 KB</span>"), "{file_row}");
    assert_mtime_shape("file time", &text_after(file_row, "class=\"meta-time\">"));
}

#[tokio::test]
async fn special_names_encode_links_and_escape_attributes() {
    let fixture = Fixture::new("root");
    fixture.mkdir("中文 目录");
    fixture.write("中文 目录/文件.md", "# 文件\n");
    fixture.mkdir("img dir");
    fixture.write_bytes("img dir/nested pic.png", b"\x89PNG\r\n\x1a\n");
    fixture.write("a#b.md", "# hash\n");
    fixture.write("a&b.txt", "amp\n");
    fixture.write_bytes("带 空格.png", b"\x89PNG\r\n\x1a\n");
    #[cfg(unix)]
    fixture.write("a\"b?c%d.txt", "weird name\n");
    let app = router(app_state(fixture.root()));

    let html = nav_page(&app, "/").await.text();
    assert!(
        html.contains("href=\"/%E4%B8%AD%E6%96%87%20%E7%9B%AE%E5%BD%95/\""),
        "{html}"
    );
    assert!(html.contains("href=\"/img%20dir/\""), "{html}");
    assert!(html.contains("href=\"/a%23b.md\""), "{html}");
    assert!(html.contains("href=\"/a&amp;b.txt\""), "{html}");
    assert!(
        html.contains("href=\"/%E5%B8%A6%20%E7%A9%BA%E6%A0%BC.png\""),
        "{html}"
    );
    // Quotes, question mark and percent sign are invalid in Windows names;
    // they are escaped/encoded in both href and text on Unix.
    #[cfg(unix)]
    {
        assert!(html.contains("href=\"/a%22b%3Fc%25d.txt\""), "{html}");
        assert!(html.contains("data-file=\"a&quot;b?c%d.txt\""), "{html}");
        assert!(html.contains("title=\"a&quot;b?c%d.txt\""), "{html}");
    }
    assert!(!html.contains("href=\"//"), "{html}");

    // Every encoded directory is addressable and nests without double slashes.
    let chinese = nav_page(&app, "/%E4%B8%AD%E6%96%87%20%E7%9B%AE%E5%BD%95/").await;
    assert_eq!(chinese.status, StatusCode::OK);
    let chinese_html = chinese.text();
    assert!(
        chinese_html.contains("data-file=\"文件.md\""),
        "{chinese_html}"
    );
    assert!(
        chinese_html
            .contains("href=\"/%E4%B8%AD%E6%96%87%20%E7%9B%AE%E5%BD%95/%E6%96%87%E4%BB%B6.md\""),
        "{chinese_html}"
    );
    assert!(!chinese_html.contains("//文件.md"), "{chinese_html}");

    let images = nav_page(&app, "/img%20dir/").await;
    assert_eq!(images.status, StatusCode::OK);
    assert!(
        images
            .text()
            .contains("href=\"/img%20dir/nested%20pic.png\""),
        "{}",
        images.text()
    );

    #[cfg_attr(not(unix), allow(unused_mut))]
    let mut encoded_paths = vec![
        "/a%23b.md",
        "/a&b.txt",
        "/%E5%B8%A6%20%E7%A9%BA%E6%A0%BC.png",
    ];
    #[cfg(unix)]
    encoded_paths.push("/a%22b%3Fc%25d.txt");
    for encoded in encoded_paths {
        let reply = nav_page(&app, encoded).await;
        assert_eq!(reply.status, StatusCode::OK, "{encoded}");
    }
}

#[tokio::test]
async fn directory_redirects_keep_query_and_files_with_slash_are_404() {
    let fixture = listing();
    let app = router(app_state(fixture.root()));

    let redirect = call(&app, Method::GET, "/alpha?x=1&y=a%20b").await;
    assert_eq!(redirect.status, StatusCode::MOVED_PERMANENTLY);
    assert_eq!(redirect.location(), "/alpha/?x=1&y=a%20b");
    assert_eq!(redirect.header("x-content-type-options"), "nosniff");
    assert_eq!(redirect.header("cache-control"), "");
    assert_eq!(redirect.header("content-length"), "0");
    assert!(redirect.body.is_empty());

    let encoded = call(
        &app,
        Method::GET,
        "/%E4%B8%AD%E6%96%87%E7%9B%AE%E5%BD%95?download=1",
    )
    .await;
    assert_eq!(encoded.status, StatusCode::MOVED_PERMANENTLY);
    assert_eq!(
        encoded.location(),
        "/%E4%B8%AD%E6%96%87%E7%9B%AE%E5%BD%95/?download=1"
    );

    // Query strings survive the redirect even when they request a folder zip.
    let zip_redirect = call(&app, Method::GET, "/alpha?download=zip").await;
    assert_eq!(zip_redirect.status, StatusCode::MOVED_PERMANENTLY);
    assert_eq!(zip_redirect.location(), "/alpha/?download=zip");

    for uri in ["/a.md/", "/a.md%2f", "/a.md%2F", "/alpha/../a.md/"] {
        let reply = call(&app, Method::GET, uri).await;
        assert_eq!(reply.status, StatusCode::NOT_FOUND, "{uri}");
        let head_reply = call(&app, Method::HEAD, uri).await;
        assert_eq!(head_reply.status, StatusCode::NOT_FOUND, "HEAD {uri}");
        assert!(head_reply.body.is_empty());
    }
    // A directory with trailing slash stays a normal listing.
    assert_eq!(nav_page(&app, "/alpha/").await.status, StatusCode::OK);
}

#[tokio::test]
async fn directory_zip_requires_download_zip_and_zip_and_download_one_are_ignored() {
    let fixture = Fixture::new("root");
    fixture.mkdir("alpha");
    fixture.write("alpha/child.md", "# child\n");
    fixture.write("alpha/extra.txt", "extra\n");
    let app = router(app_state(fixture.root()));

    // `?zip=1` and `?download=1` are not folder downloads: they should render the listing.
    for uri in ["/alpha/?zip=1", "/alpha/?download=1"] {
        let reply = nav_page(&app, uri).await;
        assert_eq!(reply.status, StatusCode::OK, "{uri}");
        let html = reply.text();
        assert_eq!(reply.content_type(), "text/html; charset=utf-8", "{uri}");
        assert!(html.contains("class=\"dir-head\""), "{uri}");
        assert!(html.contains("data-file=\"child.md\""), "{uri}");
        assert!(!html.starts_with("PK"), "{uri}");
    }

    let zip = call(&app, Method::GET, "/alpha/?download=zip").await;
    assert_eq!(zip.status, StatusCode::OK);
    assert_eq!(zip.content_type(), "application/zip");
    assert!(zip.body.starts_with(b"PK"), "zip magic");
    assert!(
        zip.disposition().contains("alpha.zip"),
        "{}",
        zip.disposition()
    );
    let names = zip_names(&zip.body);
    assert!(
        names.iter().any(|name| name == "alpha/child.md"),
        "{names:?}"
    );
    assert!(
        names.iter().any(|name| name == "alpha/extra.txt"),
        "{names:?}"
    );

    let prepared = call(&app, Method::GET, "/alpha/?download=zip&prepare=1").await;
    assert_eq!(prepared.status, StatusCode::OK);
    assert!(prepared.content_type().starts_with("application/json"));
    let json = prepared.json();
    assert_eq!(json["name"], "alpha.zip");
    assert!(
        json["token"]
            .as_str()
            .is_some_and(|token| !token.is_empty())
    );

    // HEAD on the direct stream still advertises the zip without a body.
    let head_zip = call(&app, Method::HEAD, "/alpha/?download=zip").await;
    assert_eq!(head_zip.status, StatusCode::OK);
    assert_eq!(head_zip.content_type(), "application/zip");
    assert!(head_zip.body.is_empty());
    assert!(head_zip.header("content-length").parse::<u64>().unwrap() > 0);
}

#[tokio::test]
async fn real_directory_named_zip_wins_over_archive_detection() {
    let fixture = Fixture::new("root");
    fixture.mkdir("fake.zip");
    fixture.write("fake.zip/note.md", "# real directory\n");
    write_zip(&fixture.path("real.zip"), &[("docs/a.md", b"# archive\n")]);
    let app = router(app_state(fixture.root()));

    let listing = nav_page(&app, "/fake.zip/").await;
    assert_eq!(listing.status, StatusCode::OK);
    let html = listing.text();
    assert!(html.contains("class=\"dir-head\""), "{html}");
    assert!(html.contains("data-file=\"note.md\""), "{html}");
    assert!(!html.contains("下载压缩包"), "{html}");
    assert!(!html.contains("data-loading-scene=\"extract\""), "{html}");
    // The real directory path is a normal directory for file requests too.
    let note = nav_page(&app, "/fake.zip/note.md").await;
    assert_eq!(note.status, StatusCode::OK);
    assert!(note.text().contains("markdown-body"), "{}", note.text());
    // The real archive beside it still opens as a virtual directory.
    let archive = nav_page(&app, "/real.zip/").await;
    assert_eq!(archive.status, StatusCode::OK);
    assert!(archive.text().contains("下载压缩包"), "{}", archive.text());
    assert!(
        archive.text().contains("data-name=\"docs\""),
        "{}",
        archive.text()
    );
}

#[tokio::test]
async fn archive_virtual_directories_reuse_rows_and_mark_extract_scenes() {
    let fixture = Fixture::new("root");
    write_zip(
        &fixture.path("bundle.zip"),
        &[
            ("docs/a.md", b"# Archive A\n"),
            ("docs/sub/b.md", b"# Archive B\n"),
        ],
    );
    let app = router(app_state(fixture.root()));

    let root = nav_page(&app, "/bundle.zip/").await;
    assert_eq!(root.status, StatusCode::OK);
    let root_html = root.text();
    assert!(root_html.contains("class=\"island-head\""), "{root_html}");
    assert!(root_html.contains("下载压缩包"), "{root_html}");
    assert!(
        root_html.contains("href=\"/bundle.zip?download=1\""),
        "{root_html}"
    );
    assert!(root_html.contains("class=\"dir-head\""), "{root_html}");
    let docs = row_html(&root_html, "data-kind=\"dir\" data-name=\"docs\"").expect("docs row");
    assert!(docs.contains("class=\"meta-size\">—</span>"), "{docs}");
    assert!(
        docs.contains("href=\"/bundle.zip/docs/?download=zip\""),
        "{docs}"
    );
    assert!(docs.contains("data-zip=\"1\""), "{docs}");
    assert!(docs.contains("data-loading-scene=\"extract\""), "{docs}");

    let docs_page = nav_page(&app, "/bundle.zip/docs/").await;
    assert_eq!(docs_page.status, StatusCode::OK);
    let docs_html = docs_page.text();
    let rows = row_tags(&docs_html);
    let names: Vec<String> = rows
        .iter()
        .map(|row| {
            if row.contains("data-kind=\"dir\"") {
                attr(row, "data-name").unwrap()
            } else {
                attr(row, "data-file").unwrap()
            }
        })
        .collect();
    assert_eq!(names, ["sub", "a.md"], "{rows:?}");
    let sub = row_html(&docs_html, "data-kind=\"dir\" data-name=\"sub\"").unwrap();
    assert!(sub.contains("href=\"/bundle.zip/docs/sub/\""), "{sub}");
    assert!(
        sub.contains("href=\"/bundle.zip/docs/sub/?download=zip\""),
        "{sub}"
    );
    assert!(sub.contains("data-loading-scene=\"extract\""), "{sub}");
    let file = row_html(&docs_html, "data-file=\"a.md\"").unwrap();
    assert!(
        file.contains("data-loading-scene=\"extract\""),
        "archive file links use the extract scene: {file}"
    );
    assert!(file.contains("href=\"/bundle.zip/docs/a.md?download=1\""));
}

#[tokio::test]
async fn large_directory_lists_all_entries_without_pagination() {
    let fixture = Fixture::new("root");
    for index in 0..60 {
        fixture.write(&format!("many/file-{index:02}.md"), &format!("# {index}\n"));
    }
    let app = router(app_state(fixture.root()));
    let html = nav_page(&app, "/many/").await.text();
    assert_eq!(row_tags(&html).len(), 60);
    for index in 0..60 {
        assert!(
            html.contains(&format!("data-file=\"file-{index:02}.md\"")),
            "{index}"
        );
    }
    for marker in [
        "cursor=",
        "下一页",
        "下一批",
        "分页",
        "加载更多",
        "pagination",
    ] {
        assert!(
            !html.contains(marker),
            "unexpected pagination marker {marker}"
        );
    }
}
