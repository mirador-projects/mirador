//! EXP-05: offline package builder, prepare/download tokens and security boundary.
//!
//! The token TTL/pool constants are pinned in `tests/check-source-contracts.mjs`;
//! pool eviction, total-size budgeting and single-use token behavior are
//! exercised below.

use super::support::*;

use std::collections::BTreeSet;
use std::fs;

use axum::http::{Method, StatusCode};
use mirador::test_support::limits::{FolderZipLimits, Limits};
use mirador::test_support::offline::build_zip;
use mirador::test_support::server::app;

fn names_set(bytes: &[u8]) -> BTreeSet<String> {
    zip_names(bytes).into_iter().collect()
}

fn package_bytes(root: &std::path::Path, entry: &str, theme: &str, palette: &str) -> Vec<u8> {
    let built = build_zip(root, entry, "xcode", theme, palette).unwrap();
    fs::read(&built.temp).unwrap()
}

fn font_faces(css: &str) -> Vec<String> {
    let mut faces = Vec::new();
    let mut rest = css;
    while let Some(index) = rest.find("@font-face") {
        let after = &rest[index..];
        let Some(end) = after.find('}') else { break };
        faces.push(after[..=end].to_string());
        rest = &after[end + 1..];
    }
    faces
}

#[test]
fn build_zip_rewrites_links_css_encoding_and_collisions() {
    let root = fixture_root("EXP-05");
    let built = build_zip(&root, "doc.md", "xcode", "dark", "rose").unwrap();
    let bytes = fs::read(&built.temp).unwrap();
    let names = names_set(&bytes);
    for expected in [
        "_mirador/offline.css",
        "_mirador/highlight.min.js",
        "index.html",
        "guide.md.html",
        "sub/child.md.html",
        "sub/inner.md.html",
        "sub/a#b&c.md.html",
        "sub/index.html",
        "sub/note.txt",
        "page.html",
        "collision.md.html",
        "index.1.html",
        "dir-conflict.md.html",
        "pages/index.html",
        "pages/index.1.html",
        "encoding.md.html",
        "gbk.md.html",
        "gbk.html",
        "gbk.css",
        "assets/app.css",
        "assets/imported.css",
        "assets/app.js",
        "pic.png",
        "photo.jpg",
        "anim.gif",
        "vector.svg",
        "pixel.webp",
    ] {
        assert!(
            names.contains(expected),
            "package missing {expected}: {names:?}"
        );
    }
    assert!(
        !names
            .iter()
            .any(|name| name == "app.js" || name == "_mirador/app.js"),
        "{names:?}"
    );
    assert!(!names.contains("sub/.hidden.md") && !names.contains("sub/.hidden.md.html"));
    assert!(
        !names
            .iter()
            .any(|name| name.contains("node_modules") || name.contains("target/")),
        "{names:?}"
    );

    let index = zip_text(&bytes, "index.html");
    assert!(index.contains("lang=\"zh-CN\"") && index.contains("class=\"no-export-js\""));
    assert!(index.contains("data-theme=\"dark\"") && index.contains("data-palette=\"rose\""));
    assert!(index.contains("<link rel=\"stylesheet\" href=\"_mirador/offline.css\">"));
    assert!(index.contains("<script src=\"_mirador/highlight.min.js\"></script>"));
    assert!(index.contains("data-mirador-markdown=\"1\""));
    assert!(
        index.contains("data-table-layout") && index.contains("data-table-nowrap"),
        "offline page must inline the shared table layout runtime"
    );
    assert!(
        !index.contains("app.js")
            && !index.contains("nav-panel")
            && !index.contains("data-islands")
    );
    assert!(!index.contains("toc-rail") && !index.contains("toc-island"));
    assert!(index.contains("href=\"guide.md.html\""), "{index}");
    assert!(index.contains("href=\"sub/child.md.html\""));
    assert!(index.contains("href=\"sub/index.html\""));
    assert!(index.contains("href=\"page.html\""));
    assert!(index.contains("href=\"collision.md.html\""));
    assert!(index.contains("href=\"dir-conflict.md.html\""));
    assert!(index.contains("href=\"encoding.md.html\""));
    assert!(index.contains("src=\"pic.png\"") && index.contains("src=\"anim.gif\""));
    assert!(index.contains("src=\"vector.svg\"") && index.contains("src=\"pixel.webp\""));
    assert!(index.contains("print") && index.contains("offline"));

    // Directory page filters dotfiles/node_modules/target and encodes # and & in
    // the package-relative links.
    let sub = zip_text(&bytes, "sub/index.html");
    assert!(sub.contains("href=\"child.md.html\""));
    assert!(sub.contains("href=\"inner.md.html\""));
    assert!(sub.contains("href=\"a%23b%26c.md.html\""), "{sub}");
    assert!(sub.contains("href=\"note.txt\""));
    for hidden in [".hidden.md", "node_modules", "target/out.txt", "pkg/x.js"] {
        assert!(
            !sub.contains(hidden),
            "directory listing must hide {hidden}: {sub}"
        );
    }

    // HTML pages keep paths, get a UTF-8 meta and CSS/script/image/link rewrites.
    let page = zip_text(&bytes, "page.html");
    assert!(page.contains("<meta charset=\"utf-8\">"));
    assert!(page.contains("href=\"assets/app.css\""));
    assert!(page.contains("src=\"assets/app.js\""));
    assert!(page.contains("src=\"pic.png\""));
    assert!(page.contains("href=\"guide.md.html\""));
    assert!(page.contains("src=\"anim.gif\""));
    let app_css = zip_text(&bytes, "assets/app.css");
    assert!(
        app_css.contains("@import url(\"imported.css\")"),
        "{app_css}"
    );
    assert!(app_css.contains("url(\"../pic.png\")"), "{app_css}");
    assert_eq!(
        zip_text(&bytes, "assets/imported.css"),
        ".imported { background-image: url(\"../photo.jpg\"); }\n"
    );

    // Collision handling keeps the entry and directory pages, renaming the
    // conflicting HTML files with .1.
    let index_html = zip_text(&bytes, "index.1.html");
    assert!(index_html.contains("Root HTML") && index_html.contains("collision.md.html"));
    let collision = zip_text(&bytes, "collision.md.html");
    assert!(collision.contains("href=\"index.1.html\""), "{collision}");
    let pages_dir = zip_text(&bytes, "pages/index.html");
    assert!(pages_dir.contains("href=\"index.1.html\""), "{pages_dir}");
    assert!(zip_text(&bytes, "pages/index.1.html").contains("Pages HTML"));

    // GBK markdown/html/css are decoded to UTF-8 and carry the normalized meta.
    let gbk_md = zip_text(&bytes, "gbk.md.html");
    assert!(gbk_md.contains("中文标题") && gbk_md.contains("唯一正文标记"));
    assert!(gbk_md.contains("href=\"gbk.html\""));
    let gbk_html = zip_text(&bytes, "gbk.html");
    assert!(gbk_html.contains("charset=\"utf-8\"") && !gbk_html.contains("charset=\"gbk\""));
    assert!(gbk_html.contains("中文页面") && gbk_html.contains("href=\"gbk.css\""));
    let gbk_css = zip_text(&bytes, "gbk.css");
    assert!(gbk_css.contains("用于测试编码检测") && !gbk_css.contains('\u{FFFD}'));
    for name in ["gbk.md.html", "gbk.html", "gbk.css"] {
        assert!(!zip_text(&bytes, name).contains('\u{FFFD}'), "{name}");
    }

    // Offline CSS embeds Roboto normal/italic/mono for this doc (em + code) and
    // strips the app font faces; no Material Symbols data and no external URLs.
    let css = zip_text(&bytes, "_mirador/offline.css");
    assert_eq!(
        css.matches("@font-face").count(),
        3,
        "expected normal+italic+mono"
    );
    assert_eq!(css.matches("data:font/woff2;base64,").count(), 3);
    assert!(css.contains("font-family: \"Roboto\"") || css.contains("font-family:\"Roboto\""));
    assert!(css.contains("Roboto Mono"));
    assert!(!css.contains("material-symbols-rounded.woff2"));
    assert!(!css.contains("mirador.invalid") && !css.contains("/_assets/roboto"));
    assert!(css.contains("html.no-export-js .copy-btn"));
    assert!(css.contains("@media print"));
    assert!(css.contains(
        ".markdown-body .table-scroll{overflow:visible!important;background:transparent!important}"
    ));
    assert!(css.contains(".markdown-body table[data-table-layout]"));
    assert!(css.contains(".markdown-body col{width:auto!important}"));
    assert_eq!(
        zip_bytes(&bytes, "_mirador/highlight.min.js"),
        mirador::test_support::assets::HIGHLIGHT_JS
    );
    let all_entries = zip_names(&bytes);
    assert_eq!(
        all_entries.len(),
        names.len(),
        "no duplicate ZIP entries: {all_entries:?}"
    );
    assert_eq!(
        built.files,
        all_entries.len(),
        "files counts every actual ZIP entry"
    );
    assert!(built.size > 0);
}

#[test]
fn font_subset_follows_document_content_and_theme_falls_back() {
    let root = fixture_root("EXP-05");
    // simple.md (and its linked guide/child) has no emphasis or code.
    let bytes = package_bytes(&root, "simple.md", "dark", "rose");
    let css = zip_text(&bytes, "_mirador/offline.css");
    let faces = font_faces(&css);
    assert_eq!(faces.len(), 1, "only Roboto normal");
    assert!(faces[0].contains("Roboto") && !faces[0].contains("Roboto Mono"));
    assert!(!faces[0].contains("italic"));
    let index = zip_text(&bytes, "index.html");
    assert!(index.contains("data-theme=\"dark\"") && index.contains("data-palette=\"rose\""));
    assert!(index.contains("<title>simple.md</title>"), "{index}");

    // Invalid theme/palette fall back to light/tide; defaults match theme.json.
    let fallback = package_bytes(&root, "simple.md", "sepia", "unknown");
    let index = zip_text(&fallback, "index.html");
    assert!(index.contains("data-theme=\"light\"") && index.contains("data-palette=\"tide\""));
    let default = build_zip(&root, "simple.md", "xcode", "light", "tide").unwrap();
    let default_bytes = fs::read(&default.temp).unwrap();
    assert!(zip_text(&default_bytes, "index.html").contains("data-theme=\"light\""));

    // Italic only and mono only select exactly the needed extra face.
    let dir = temp_root("fonts");
    let root = dir.path();
    write(root, "italic.md", "# Italic\n\n*强调*。\n");
    write(root, "mono.md", "# Mono\n\n`code`。\n");
    let italic = package_bytes(root, "italic.md", "light", "tide");
    let css = zip_text(&italic, "_mirador/offline.css");
    let faces = font_faces(&css);
    assert_eq!(faces.len(), 2);
    assert!(
        faces.iter().any(|face| face.contains("italic"))
            && !faces.iter().any(|face| face.contains("Roboto Mono"))
    );
    let mono = package_bytes(root, "mono.md", "light", "tide");
    let css = zip_text(&mono, "_mirador/offline.css");
    let faces = font_faces(&css);
    assert_eq!(faces.len(), 2);
    assert!(
        faces.iter().any(|face| face.contains("Roboto Mono"))
            && !faces.iter().any(|face| face.contains("italic"))
    );
}

#[cfg(unix)]
#[test]
fn in_root_linked_documents_are_followed_while_outside_targets_stay_out() {
    use std::os::unix::fs::symlink;
    let parent = temp_root("symlink-follow");
    let root = parent.path().join("root");
    fs::create_dir_all(&root).unwrap();
    write(parent.path(), "outside.md", "# Outside\n\nOUTSIDE SECRET\n");
    write(parent.path(), "outside-dir/escape.txt", "OUTSIDE DIR\n");
    write(
        &root,
        "doc.md",
        "# Doc\n\n[Guide](guide.md) [Outside](../outside.md) [Linked](linked.md) \
         [EscapeLink](escape.md) [EscapeDir](escape-dir/escape.txt)\n",
    );
    write(&root, "guide.md", "# Guide\n\n[Back](doc.md)\n");
    write(&root, "real.md", "# Real\n");
    symlink(root.join("real.md"), root.join("linked.md")).unwrap();
    // Symlinks whose canonical target leaves the root must be refused by the
    // safe_file/safe_dir canonical containment check, just like lexical `..`
    // links; neither the link nor its target may enter the package.
    symlink(parent.path().join("outside.md"), root.join("escape.md")).unwrap();
    symlink(parent.path().join("outside-dir"), root.join("escape-dir")).unwrap();
    let bytes = package_bytes(&root, "doc.md", "light", "tide");
    let names = names_set(&bytes);
    assert!(names.contains("guide.md.html"), "{names:?}");
    assert!(
        names.contains("linked.md.html"),
        "in-root symlinked document is followed: {names:?}"
    );
    assert!(
        !names
            .iter()
            .any(|name| name.contains("outside") || name.contains("escape")),
        "outside-root target and escaping symlinks stay out: {names:?}"
    );
    for name in zip_names(&bytes) {
        let content = zip_bytes(&bytes, &name);
        assert!(
            !content
                .windows(b"OUTSIDE SECRET".len())
                .any(|window| window == b"OUTSIDE SECRET".as_slice())
                && !content
                    .windows(b"OUTSIDE DIR".len())
                    .any(|window| window == b"OUTSIDE DIR".as_slice()),
            "outside content leaked into {name}"
        );
    }
    let index = zip_text(&bytes, "index.html");
    assert!(index.contains("href=\"guide.md.html\""), "{index}");
    assert!(index.contains("href=\"linked.md.html\""), "{index}");
    assert!(!index.contains("outside.md.html"), "{index}");
    assert!(
        !index.contains("escape.md.html") && !index.contains("escape-dir/escape.txt.html"),
        "escaping symlink targets must not be rewritten into package pages: {index}"
    );
}

#[test]
fn subdirectory_entry_reserved_collision_and_path_escape_are_handled() {
    let root = fixture_root("EXP-05");
    let bytes = package_bytes(&root, "nested/entry.md", "light", "tide");
    let names = names_set(&bytes);
    assert!(names.contains("index.html"), "{names:?}");
    assert!(names.contains("nested/sibling.md.html"), "{names:?}");
    assert!(names.contains("pic.png"), "{names:?}");
    let index = zip_text(&bytes, "index.html");
    assert!(index.contains("href=\"nested/sibling.md.html\""), "{index}");
    assert!(index.contains("src=\"pic.png\""));
    let sibling = zip_text(&bytes, "nested/sibling.md.html");
    assert!(sibling.contains("href=\"../index.html\""), "{sibling}");

    // A real asset named _mirador/offline.css collides with the generated file:
    // it is renamed to offline.1.css and the HTML link follows the rename.
    let dir = temp_root("reserved");
    let root = dir.path();
    write(root, "doc.md", "# Doc\n\n[Page](page.html)\n");
    write(
        root,
        "page.html",
        "<!doctype html><html><head><link rel=\"stylesheet\" href=\"_mirador/offline.css\"></head><body>Page</body></html>",
    );
    write(
        root,
        "_mirador/offline.css",
        ".real { color: rgb(1, 2, 3); }\n",
    );
    let bytes = package_bytes(root, "doc.md", "light", "tide");
    let names = names_set(&bytes);
    assert!(
        names.contains("_mirador/offline.css") && names.contains("_mirador/offline.1.css"),
        "{names:?}"
    );
    let generated = zip_text(&bytes, "_mirador/offline.css");
    assert!(
        generated.contains("@font-face") && !generated.contains(".real"),
        "generated file must stay intact"
    );
    assert_eq!(
        zip_text(&bytes, "_mirador/offline.1.css"),
        ".real { color: rgb(1, 2, 3); }\n"
    );
    let page = zip_text(&bytes, "page.html");
    assert!(page.contains("href=\"_mirador/offline.1.css\""), "{page}");
    let all_entries = zip_names(&bytes);
    assert_eq!(
        all_entries.len(),
        names.len(),
        "renamed CSS assets are written and counted once: {all_entries:?}"
    );
    let built = build_zip(root, "doc.md", "xcode", "light", "tide").unwrap();
    assert_eq!(
        built.files,
        names.len(),
        "files matches the actual entry count"
    );

    // Path traversal in the entry or in links never leaves the served root.
    let parent = temp_root("escape");
    let root = parent.path().join("root");
    fs::create_dir_all(&root).unwrap();
    write(parent.path(), "outside.md", "# Outside\n");
    write(&root, "doc.md", "# Doc\n\n[Outside](../outside.md)\n");
    let bytes = package_bytes(&root, "../outside.md", "light", "tide");
    let names = names_set(&bytes);
    assert_eq!(
        names,
        ["_mirador/highlight.min.js", "_mirador/offline.css"]
            .into_iter()
            .map(str::to_string)
            .collect::<BTreeSet<_>>(),
        "outside entry must not be packaged: {names:?}"
    );
    let bytes = package_bytes(&root, "doc.md", "light", "tide");
    let names = names_set(&bytes);
    assert!(
        names.contains("index.html") && !names.iter().any(|name| name.contains("outside")),
        "{names:?}"
    );
}

#[test]
fn offline_link_rewrites_follow_shared_document_link_rules() {
    let dir = temp_root("link-rules");
    let root = dir.path().join("root");
    fs::create_dir_all(&root).unwrap();
    write(
        dir.path(),
        "outside.md",
        "# Outside\n\nOUTSIDE_LINK_SECRET\n",
    );
    write(
        &root,
        "doc.md",
        "# Link Rules\n\n[Page](page.html) [Guide](guide.md) [Trail](sub/) [Back](sub\\child.md) \
         [Encoded](sub%2Fchild.md) [Here](./) [Query](?raw=1#x) [Outside](../outside.md) \
         [EncodedOutside](%2e%2e/outside.md) [DoubleOutside](%252e%252e/outside.md) \
         [External](https://example.com/x) [Proto](//cdn.example/x) [Ftp](ftp://example.com/f)\n",
    );
    write(&root, "guide.md", "# Guide\n\n[Home](doc.md)\n");
    write(&root, "sub/child.md", "# Child\n\n[Up](../guide.md)\n");
    write(
        &root,
        "page.html",
        "<!doctype html><html><body>\
         <a href=\"guide.md\">guide</a>\
         <a href=\"sub\\child.md\">back</a>\
         <a href=\"sub/\">dir</a>\
         <a href=\"%2Fguide.md\">root-guide</a>\
         <a href=\".\">dot</a>\
         <a href=\"/\">root</a>\
         <a href=\"?raw=1#h\">query</a>\
         <a href=\"../outside.md\">outside</a>\
         <a href=\"%2e%2e/outside.md\">encoded-outside</a>\
         <a href=\"%252e%252e/outside.md\">double-outside</a>\
         <a href=\"https://example.com/x\">external</a>\
         <a href=\"//cdn.example/x\">proto</a>\
         <a href=\"ftp://example.com/f\">ftp</a>\
         </body></html>\n",
    );
    let bytes = package_bytes(&root, "doc.md", "light", "tide");
    let names = names_set(&bytes);
    assert!(
        !names.iter().any(|name| name.contains("outside")),
        "escaping link targets never enter the package: {names:?}"
    );

    // Markdown links feed the renderer output into the offline rewrite:
    // backslashes survive the renderer as %5C and become separators offline,
    // while `/`, `?`-only and escaping targets keep their existing forms.
    let index = zip_text(&bytes, "index.html");
    for expected in [
        "href=\"page.html\"",
        "href=\"guide.md.html\"",
        "href=\"sub/index.html\"",
        "href=\"sub/child.md.html\"",
        "href=\"index.html?raw=1#x\"",
        "href=\"/\"",
        "href=\"../outside.md\"",
        "href=\"%2e%2e/outside.md\"",
        "href=\"%252e%252e/outside.md\"",
        "href=\"https://example.com/x\"",
        "href=\"//cdn.example/x\"",
        "href=\"ftp://example.com/f\"",
    ] {
        assert!(
            index.contains(expected),
            "index.html missing {expected}: {index}"
        );
    }

    // Raw HTML links are resolved directly by the offline rewrite: `.`/`/`
    // empty results stay verbatim, query-only stays verbatim, trailing slash
    // resolves to the directory page, and encoded traversal never escapes.
    let page = zip_text(&bytes, "page.html");
    for expected in [
        "href=\"guide.md.html\"",
        "href=\"sub/child.md.html\"",
        "href=\"sub/index.html\"",
        "href=\".\"",
        "href=\"/\"",
        "href=\"?raw=1#h\"",
        "href=\"../outside.md\"",
        "href=\"%2e%2e/outside.md\"",
        "href=\"%252e%252e/outside.md\"",
        "href=\"https://example.com/x\"",
        "href=\"//cdn.example/x\"",
        "href=\"ftp://example.com/f\"",
    ] {
        assert!(
            page.contains(expected),
            "page.html missing {expected}: {page}"
        );
    }

    let child = zip_text(&bytes, "sub/child.md.html");
    assert!(child.contains("href=\"../guide.md.html\""), "{child}");
    let guide = zip_text(&bytes, "guide.md.html");
    assert!(guide.contains("href=\"index.html\""), "{guide}");
}

#[tokio::test]
async fn prepare_download_tokens_are_single_use_path_bound_and_secure() {
    let root = fixture_root("EXP-05");
    let router = app(state(&root));
    let (status, headers, json) = get_json(&router, "/doc.md?__mirador=offline&prepare=1").await;
    assert_eq!(status, StatusCode::OK);
    assert!(header(&headers, "content-type").starts_with("application/json"));
    let token = json["token"].as_str().expect("token").to_string();
    assert!(token.len() >= 16, "{token}");
    assert_eq!(json["name"], "doc.zip");
    assert!(json["size"].as_u64().unwrap() > 0);
    assert!(json["files"].as_u64().unwrap() > 0);

    // Wrong path does not consume a zip token; the matching path does.
    let (status, _, body) = get_text(
        &router,
        &format!("/guide.md?__mirador=offline&token={token}"),
    )
    .await;
    assert_eq!(status, StatusCode::GONE);
    assert!(body.contains("下载链接已失效，请重新点击下载"), "{body}");
    let (status, headers, zip) =
        get(&router, &format!("/doc.md?__mirador=offline&token={token}")).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header(&headers, "content-type"), "application/zip");
    assert!(header(&headers, "content-disposition").contains("doc.zip"));
    assert!(zip.starts_with(b"PK"));
    assert!(zip_names(&zip).contains(&"index.html".to_string()));
    let (status, _, _) = get(&router, &format!("/doc.md?__mirador=offline&token={token}")).await;
    assert_eq!(status, StatusCode::GONE, "token is single use");
    let (status, _, _) = get(&router, "/doc.md?__mirador=offline&token=deadbeef").await;
    assert_eq!(status, StatusCode::GONE);

    // Prepare contract errors.
    let (status, _, body) = get_text(&router, "/doc.md?__mirador=offline").await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert!(body.contains("缺少 prepare 参数"), "{body}");
    let (status, _, body) = call(
        router.clone(),
        Method::HEAD,
        "/doc.md?__mirador=offline&prepare=1",
    )
    .await;
    assert_eq!(
        status,
        StatusCode::METHOD_NOT_ALLOWED,
        "HEAD prepare is 405"
    );
    assert!(body.is_empty());

    // Non-Markdown files are 404 before token handling; directories ignore the
    // marker and render the normal directory page (SEC-05 boundary).
    for uri in [
        "/page.html?__mirador=offline&prepare=1",
        "/page.html?__mirador=offline&token=deadbeef",
    ] {
        assert_eq!(get(&router, uri).await.0, StatusCode::NOT_FOUND, "{uri}");
    }
    let (status, _, body) = get_text(&router, "/?__mirador=offline&prepare=1").await;
    assert_eq!(status, StatusCode::OK);
    assert!(body.contains("data-page=\"dir\"") && !body.contains("\"token\""));

    // No open-token or trust gate: prepare works without any extra state and
    // a stale `open` query is simply ignored.
    let (status, _, json) =
        get_json(&router, "/doc.md?__mirador=offline&prepare=1&open=deadbeef").await;
    assert_eq!(status, StatusCode::OK, "{json}");
    let token = json["token"].as_str().expect("token").to_string();
    let (status, _, _) = get(&router, &format!("/doc.md?__mirador=offline&token={token}")).await;
    assert_eq!(status, StatusCode::OK, "zip token needs no open token");

    // Formatter switches never gate the offline entry: with every optional
    // formatter off the Markdown page still prepares a token.
    let formatters_off = app(with_formatters_disabled(state(&root)));
    let (status, _, json) = get_json(&formatters_off, "/doc.md?__mirador=offline&prepare=1").await;
    assert_eq!(status, StatusCode::OK, "{json}");
    assert!(json["token"].as_str().is_some(), "{json}");
}

#[tokio::test]
async fn zip_tokens_share_one_pool_and_obey_count_total_size_and_ttl() {
    let root = fixture_root("EXP-05");
    let router = app(state(&root));

    // 8-entry pool: minting a ninth offline token evicts the first.
    let mut offline_tokens = Vec::new();
    for index in 0..9 {
        let (status, _, json) = get_json(&router, "/simple.md?__mirador=offline&prepare=1").await;
        assert_eq!(status, StatusCode::OK, "prepare {index}");
        offline_tokens.push(json["token"].as_str().unwrap().to_string());
    }
    assert_eq!(
        get(
            &router,
            &format!("/simple.md?__mirador=offline&token={}", offline_tokens[0])
        )
        .await
        .0,
        StatusCode::GONE
    );
    let (status, _, _) = get(
        &router,
        &format!("/simple.md?__mirador=offline&token={}", offline_tokens[8]),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    // Offline packages and folder zips share the same pool: one offline token
    // followed by eight folder-zip tokens evicts the offline token.
    let fresh = app(state(&root));
    let (status, _, json) = get_json(&fresh, "/simple.md?__mirador=offline&prepare=1").await;
    assert_eq!(status, StatusCode::OK);
    let offline = json["token"].as_str().unwrap().to_string();
    let mut folder_tokens = Vec::new();
    for index in 0..8 {
        let (status, _, json) = get_json(&fresh, "/nested/?download=zip&prepare=1").await;
        assert_eq!(status, StatusCode::OK, "folder prepare {index}");
        assert_eq!(json["name"], "nested.zip");
        folder_tokens.push(json["token"].as_str().unwrap().to_string());
    }
    assert_eq!(
        get(
            &fresh,
            &format!("/simple.md?__mirador=offline&token={offline}")
        )
        .await
        .0,
        StatusCode::GONE,
        "folder zip tokens evicted the offline token from the shared pool"
    );
    let last = folder_tokens.last().unwrap();
    let (status, _, zip) = get(&fresh, &format!("/nested/?download=zip&token={last}")).await;
    assert_eq!(status, StatusCode::OK);
    assert!(zip.starts_with(b"PK") && zip_names(&zip).contains(&"nested/entry.md".to_string()));

    // Total size: with a limit equal to one package, a second prepare evicts
    // the first token; a package larger than the limit is refused with 413.
    let simple = build_zip(&root, "simple.md", "xcode", "light", "tide").unwrap();
    let size = simple.size;
    let limited = app(state(&root).with_limits(Limits {
        folder_zip: FolderZipLimits { max_bytes: size },
        ..Default::default()
    }));
    let (status, _, first) = get_json(&limited, "/simple.md?__mirador=offline&prepare=1").await;
    assert_eq!(status, StatusCode::OK);
    let first_token = first["token"].as_str().unwrap().to_string();
    let (status, _, second) = get_json(&limited, "/simple.md?__mirador=offline&prepare=1").await;
    assert_eq!(status, StatusCode::OK);
    let second_token = second["token"].as_str().unwrap().to_string();
    assert_eq!(
        get(
            &limited,
            &format!("/simple.md?__mirador=offline&token={first_token}")
        )
        .await
        .0,
        StatusCode::GONE,
        "total-size cap evicts the oldest token"
    );
    let (status, _, _) = get(
        &limited,
        &format!("/simple.md?__mirador=offline&token={second_token}"),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let tiny = app(state(&root).with_limits(Limits {
        folder_zip: FolderZipLimits { max_bytes: 1 },
        ..Default::default()
    }));
    let (status, _, body) = get_text(&tiny, "/simple.md?__mirador=offline&prepare=1").await;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
    assert!(body.contains("离线包过大，无法导出"), "{body}");
}

#[tokio::test]
async fn prepare_files_count_matches_zip_entries_with_rewritten_css_assets() {
    let dir = temp_root("files-count");
    let root = dir.path();
    let pic = fs::read(fixture_root("EXP-05").join("pic.png")).unwrap();
    write(
        root,
        "doc.md",
        "# Doc\n\n[Page](page.html)\n\n![pic](pic.png)\n",
    );
    write(
        root,
        "page.html",
        "<!doctype html><html><head><link rel=\"stylesheet\" href=\"assets/app.css\"></head><body>Page</body></html>",
    );
    write(
        root,
        "assets/app.css",
        "@import url(\"imported.css\");\nbody { background-image: url(\"../pic.png\"); }\n",
    );
    write(
        root,
        "assets/imported.css",
        ".imported { color: rgb(1, 2, 3); }\n",
    );
    fs::write(root.join("pic.png"), &pic).unwrap();
    let built = build_zip(root, "doc.md", "xcode", "light", "tide").unwrap();
    let bytes = fs::read(&built.temp).unwrap();
    let names = names_set(&bytes);
    assert_eq!(
        names,
        [
            "_mirador/highlight.min.js",
            "_mirador/offline.css",
            "assets/app.css",
            "assets/imported.css",
            "index.html",
            "page.html",
            "pic.png",
        ]
        .into_iter()
        .map(str::to_string)
        .collect::<BTreeSet<_>>(),
        "{names:?}"
    );
    let actual = zip_names(&bytes);
    assert_eq!(
        actual.len(),
        names.len(),
        "rewritten CSS assets are written once: {actual:?}"
    );
    assert_eq!(
        built.files,
        actual.len(),
        "files matches the actual ZIP entry count"
    );
    let server = app(state(root).with_limits(Limits::default()));
    let (status, _, json) = get_json(&server, "/doc.md?__mirador=offline&prepare=1").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        json["files"].as_u64().unwrap() as usize,
        actual.len(),
        "prepare reports the real ZIP entry count"
    );
    assert_eq!(json["files"], 7);
}

fn archive_fixture(root: &std::path::Path) -> std::path::PathBuf {
    let archive = root.join("sample.zip");
    let pic = fs::read(fixture_root("EXP-05").join("pic.png")).unwrap();
    let a_md = "# Archive A\n\n[Guide](guide.md) · ![pic](pic.png)\n";
    let guide = "# Archive Guide\n\n[Back](a.md)\n";
    write_zip(
        &archive,
        &[
            ("docs/a.md", a_md.as_bytes()),
            ("docs/guide.md", guide.as_bytes()),
            (
                "docs/page.html",
                b"<!doctype html><html><body>Archive HTML</body></html>",
            ),
            ("docs/pic.png", pic.as_slice()),
            ("docs/unused.md", b"# Unused entry\n"),
        ],
    );
    archive
}

fn archive_package_names() -> BTreeSet<String> {
    [
        "_mirador/highlight.min.js",
        "_mirador/offline.css",
        "docs/guide.md.html",
        "docs/pic.png",
        "index.html",
    ]
    .into_iter()
    .map(str::to_string)
    .collect()
}

#[tokio::test]
async fn archive_virtual_markdown_offline_package_uses_the_extraction_tree() {
    let dir = temp_root("archive-offline");
    let root = dir.path();
    write(root, "real.md", "# Real root file\n");
    write(root, "docs/real-only.md", "# Real docs only\n");
    archive_fixture(root);
    let pic = fs::read(fixture_root("EXP-05").join("pic.png")).unwrap();
    let router = app(state(root));

    // The export entry renders the archive Markdown; non-Markdown stays 404.
    let (status, _, exported) = get_doc(&router, "/sample.zip/docs/a.md?__mirador=export").await;
    assert_eq!(status, StatusCode::OK);
    assert!(exported.contains("class=\"markdown-body\"") && exported.contains("Archive A"));
    for uri in [
        "/sample.zip/docs/page.html?__mirador=export",
        "/sample.zip/docs/page.html?__mirador=offline&prepare=1",
    ] {
        assert_eq!(get(&router, uri).await.0, StatusCode::NOT_FOUND, "{uri}");
    }

    let (status, _, json) =
        get_json(&router, "/sample.zip/docs/a.md?__mirador=offline&prepare=1").await;
    assert_eq!(status, StatusCode::OK, "{json}");
    assert_eq!(json["name"], "a.zip");
    assert!(json["size"].as_u64().unwrap() > 0);
    assert_eq!(json["files"], 5);
    let token = json["token"].as_str().unwrap().to_string();

    // The token stays bound to the virtual rel: a mismatched archive entry
    // returns 410 without consuming it.
    let (status, _, _) = get(
        &router,
        &format!("/sample.zip/docs/guide.md?__mirador=offline&token={token}"),
    )
    .await;
    assert_eq!(status, StatusCode::GONE);
    let (status, headers, zip) = get(
        &router,
        &format!("/sample.zip/docs/a.md?__mirador=offline&token={token}"),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header(&headers, "content-type"), "application/zip");
    assert!(header(&headers, "content-disposition").contains("a.zip"));
    let names = names_set(&zip);
    assert_eq!(names, archive_package_names(), "{names:?}");
    let actual = zip_names(&zip);
    assert_eq!(
        actual.len(),
        names.len(),
        "no duplicate ZIP entries: {actual:?}"
    );
    assert_eq!(
        json["files"].as_u64().unwrap() as usize,
        actual.len(),
        "files equals the actual entry count"
    );
    assert!(
        names.iter().all(|name| {
            !name.starts_with("sample.zip/")
                && name != "real.md"
                && !name.contains("real-only")
                && name != "docs/unused.md"
        }),
        "real root files and unreferenced archive entries stay out: {names:?}"
    );

    let index = zip_text(&zip, "index.html");
    assert!(index.contains("Archive A"), "{index}");
    assert!(index.contains("href=\"docs/guide.md.html\""), "{index}");
    assert!(index.contains("src=\"docs/pic.png\""), "{index}");
    assert!(index.contains("<link rel=\"stylesheet\" href=\"_mirador/offline.css\">"));
    assert!(index.contains("<script src=\"_mirador/highlight.min.js\"></script>"));
    let guide = zip_text(&zip, "docs/guide.md.html");
    assert!(
        guide.contains("Archive Guide") && guide.contains("href=\"../index.html\""),
        "{guide}"
    );
    assert_eq!(zip_bytes(&zip, "docs/pic.png"), pic);
    assert!(
        zip_text(&zip, "_mirador/offline.css").contains("@font-face"),
        "offline CSS is the real asset"
    );

    let (status, _, _) = get(
        &router,
        &format!("/sample.zip/docs/a.md?__mirador=offline&token={token}"),
    )
    .await;
    assert_eq!(status, StatusCode::GONE, "token is single use");
    let (status, _, _) = get(
        &router,
        "/sample.zip/docs/a.md?__mirador=offline&token=deadbeef",
    )
    .await;
    assert_eq!(status, StatusCode::GONE);

    // Formatter switches never gate archive entries either: the same Markdown
    // entry still prepares a token when every optional formatter is off.
    let formatters_off = app(with_formatters_disabled(state(root)));
    let (status, _, json) = get_json(
        &formatters_off,
        "/sample.zip/docs/a.md?__mirador=offline&prepare=1",
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{json}");
    assert!(json["token"].as_str().is_some(), "{json}");
}

#[tokio::test]
async fn nested_archive_offline_package_uses_the_innermost_extraction_root() {
    let dir = temp_root("nested-archive-offline");
    let root = dir.path();
    let pic = fs::read(fixture_root("EXP-05").join("pic.png")).unwrap();
    let inner_path = root.join("inner.zip");
    write_zip(
        &inner_path,
        &[
            (
                "doc.md",
                "# Inner Doc\n\n[Child](sub/child.md) · ![pic](pic.png)\n".as_bytes(),
            ),
            ("sub/child.md", b"# Inner Child\n\n[Back](../doc.md)\n"),
            ("pic.png", pic.as_slice()),
            ("unused.md", b"# Inner unused\n"),
        ],
    );
    let inner = fs::read(&inner_path).unwrap();
    fs::remove_file(&inner_path).unwrap();
    write_zip(
        &root.join("outer.zip"),
        &[
            ("inner.zip", inner.as_slice()),
            ("outer-only.md", b"# Outer archive only\n"),
        ],
    );
    let router = app(state(root));
    let (status, _, json) = get_json(
        &router,
        "/outer.zip/inner.zip/doc.md?__mirador=offline&prepare=1",
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{json}");
    assert_eq!(json["name"], "doc.zip");
    assert_eq!(json["files"], 5);
    let token = json["token"].as_str().unwrap().to_string();
    let (status, _, zip) = get(
        &router,
        &format!("/outer.zip/inner.zip/doc.md?__mirador=offline&token={token}"),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let names = names_set(&zip);
    assert_eq!(
        names,
        [
            "_mirador/highlight.min.js",
            "_mirador/offline.css",
            "index.html",
            "pic.png",
            "sub/child.md.html",
        ]
        .into_iter()
        .map(str::to_string)
        .collect::<BTreeSet<_>>(),
        "{names:?}"
    );
    let actual = zip_names(&zip);
    assert_eq!(
        actual.len(),
        names.len(),
        "no duplicate ZIP entries: {actual:?}"
    );
    assert_eq!(
        json["files"].as_u64().unwrap() as usize,
        actual.len(),
        "files equals the actual entry count"
    );
    assert!(
        names
            .iter()
            .all(|name| name != "unused.md" && name != "outer-only.md"),
        "outer/inner unreferenced entries stay out: {names:?}"
    );
    let index = zip_text(&zip, "index.html");
    assert!(
        index.contains("Inner Doc")
            && index.contains("href=\"sub/child.md.html\"")
            && index.contains("src=\"pic.png\""),
        "{index}"
    );
    let child = zip_text(&zip, "sub/child.md.html");
    assert!(
        child.contains("Inner Child") && child.contains("href=\"../index.html\""),
        "{child}"
    );
}
