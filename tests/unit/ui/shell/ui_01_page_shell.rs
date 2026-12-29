//! UI-01: page shell, top bar, breadcrumbs, main island and PageHead contracts.

use super::common::*;
use mirador::roots::{RootEntry, RootName, RootSet};

fn named_roots(entries: &[(&str, &std::path::Path)]) -> RootSet {
    RootSet::from_entries(
        entries
            .iter()
            .map(|(name, path)| {
                RootEntry::new(
                    RootName::parse(name).expect("valid root name"),
                    path.to_path_buf(),
                )
            })
            .collect(),
    )
    .expect("valid root set")
}

fn actions(fragment: &str) -> Vec<String> {
    let start = fragment
        .find("<div class=\"island-actions\">")
        .expect("island-actions");
    let rest = &fragment[start..];
    let end = rest
        .find("<div class=\"more-menu island-more\">")
        .unwrap_or(rest.len());
    tips_in(&rest[..end])
}

fn meta_labels(fragment: &str) -> Vec<String> {
    let start = fragment
        .find("<div class=\"island-meta\">")
        .expect("island-meta");
    let rest = &fragment[start..];
    let end = rest
        .find("<div class=\"more-menu island-meta-menu\">")
        .unwrap_or(rest.len());
    let segment = &rest[..end];
    let mut labels = Vec::new();
    let mut cursor = segment;
    while let Some(index) = cursor.find("<span class=\"island-meta-item") {
        let after = &cursor[index..];
        let text_start = after.find('>').unwrap();
        let content = &after[text_start + 1..];
        let text_end = content.find("</span>").unwrap();
        labels.push(content[..text_end].to_string());
        cursor = &content[text_end + "</span>".len()..];
    }
    labels
}

fn error_action_labels(body: &str) -> Vec<String> {
    let start = body
        .find("<div class=\"page-actions\">")
        .expect("page-actions");
    let rest = &body[start..];
    let segment = &rest[..rest.find("</div>").unwrap_or(rest.len())];
    segment
        .split("<a class=\"action")
        .skip(1)
        .filter_map(|part| part.split("<span>").nth(1))
        .filter_map(|rest| rest.split("</span>").next())
        .map(|label| label.trim().to_string())
        .collect()
}

#[tokio::test]
async fn head_carries_meta_fonts_theme_boot_and_assets() {
    let state = state("UI-01");
    let page = get(&state, "/plain.md").await;
    assert_eq!(page.status, 200);
    assert!(
        page.header("content-type")
            .starts_with("text/html; charset=utf-8")
    );
    assert_eq!(page.header("cache-control"), "no-store");
    assert_eq!(page.header("x-content-type-options"), "nosniff");

    let html = &page.body;
    assert!(
        html.starts_with("<!doctype html><html lang=\"zh-CN\" class=\"js\" data-palette=\"tide\">")
    );
    let head = head_of(html);
    let preloads = [
        "roboto-latin-wght-normal.woff2",
        "roboto-latin-wght-italic.woff2",
        "roboto-mono-latin-wght-normal.woff2",
        "material-symbols-rounded-ui.woff2",
    ];
    let mut last = 0usize;
    for name in preloads {
        let marker = format!("<link rel=\"preload\" href=\"/_assets/{name}?__mirador=asset&v=");
        let index = head
            .find(&marker)
            .unwrap_or_else(|| panic!("missing preload {name}"));
        assert!(index >= last, "preload order drifted at {name}");
        last = index;
        assert!(head.contains("as=\"font\" type=\"font/woff2\" crossorigin"));
    }
    for needle in [
        "<meta charset=\"utf-8\">",
        "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">",
        "<meta name=\"description\" content=\"mirador：单文件、零外部请求的离线只读目录与工作区浏览服务器\">",
        "<title>plain.md · mirador</title>",
        "<link rel=\"icon\" href=\"data:,\">",
    ] {
        assert!(head.contains(needle), "head missing {needle}");
    }
    assert!(!head.contains("name=\"robots\""));
    assert!(!head.contains("https://") && !head.contains("http://"));

    let boot_at = head.find("<script nonce=\"").expect("theme boot script");
    let markdown_css = head
        .find("/_assets/markdown.css?__mirador=asset&v=")
        .unwrap();
    let app_css = head.find("/_assets/app.css?__mirador=asset&v=").unwrap();
    let app_js = head.find("/_assets/app.js?__mirador=asset&v=").unwrap();
    assert!(boot_at < markdown_css && markdown_css < app_css && app_css < app_js);
    let nonce = attr(&head[boot_at..], "nonce");
    assert_eq!(nonce.len(), 32, "nonce should be 16 random bytes hex");
    assert!(head.contains(&format!(
        "<script nonce=\"{nonce}\" src=\"/_assets/app.js?__mirador=asset&v="
    )));
    assert!(head.contains("defer></script>"));
    let version = head[markdown_css..]
        .split("v=")
        .nth(1)
        .unwrap()
        .split('"')
        .next()
        .unwrap()
        .to_string();
    assert_eq!(version.len(), 16);
    assert!(version.chars().all(|ch| ch.is_ascii_hexdigit()));
    assert_eq!(
        count(head, &format!("v={version}")),
        7,
        "four fonts + markdown.css + app.css + app.js share one asset version"
    );

    // Boot script: whitelist-driven theme/palette defaults (no-js fallback removed).
    for needle in [
        "var t=localStorage.getItem('mirador-theme')",
        "var p=localStorage.getItem('mirador-palette')",
        "if(t==='light'||t==='dark'){d.dataset.theme=t;d.dataset.themeMode=t;}",
        "else if(t==='system'){d.dataset.themeMode='system';}",
        "p==='tide'||p==='fog'||p==='moss'||p==='clay'||p==='dusk'||p==='rose'",
        "else{d.dataset.palette='tide';}",
    ] {
        assert!(head.contains(needle), "boot script missing {needle}");
    }
}

#[tokio::test]
async fn csp_is_strict_and_nonce_rotates() {
    let state = state("UI-01");
    let mut previous = String::new();
    for _ in 0..2 {
        let page = get(&state, "/plain.md").await;
        let nonce = attr(head_of(&page.body), "nonce").to_string();
        let csp = page.csp().expect("HTML shell always sends a CSP");
        assert!(csp.starts_with("default-src 'none'; "));
        assert!(csp.contains(&format!("script-src 'nonce-{nonce}';")));
        let script_src = csp
            .split("script-src ")
            .nth(1)
            .unwrap()
            .split(';')
            .next()
            .unwrap();
        assert!(
            !script_src.contains("'self'"),
            "script-src must not trust self"
        );
        assert!(!script_src.contains("'unsafe-inline'"));
        assert!(csp.contains("frame-src 'none'; worker-src 'self'; form-action 'self'; connect-src 'self'; base-uri 'none'; object-src 'none'"));
        for needle in [
            "img-src 'self' https: data:;",
            "style-src 'self' 'unsafe-inline' https: data:;",
            "font-src 'self' https: data:;",
        ] {
            assert!(csp.contains(needle), "strict CSP missing {needle}: {csp}");
        }
        assert!(!csp.contains("http:"), "no extra level sources: {csp}");
        assert_ne!(nonce, previous, "nonce must rotate per response");
        previous = nonce;
    }
}

#[tokio::test]
async fn highlight_assets_follow_rendered_content() {
    let state = state("UI-01");
    let plain = get(&state, "/plain.md").await.body;
    assert!(!plain.contains("highlight.css"));
    assert!(!plain.contains("highlight.js"));

    let snippet = get(&state, "/snippet.md").await.body;
    let css_at = snippet.find("highlight.css").expect("highlight.css");
    let markdown_at = snippet.find("markdown.css").unwrap();
    let app_css_at = snippet.find("app.css").unwrap();
    assert!(markdown_at < css_at && css_at < app_css_at);
    let js_at = snippet.find("highlight.js").expect("highlight.js");
    assert!(snippet.find("app.js").unwrap() < js_at);
    assert!(snippet.contains("defer></script>"));

    let notes = get(&state, "/notes.txt").await.body;
    assert!(notes.contains("highlight.js") && notes.contains("highlight.css"));
    for uri in ["/", "/missing"] {
        let body = get(&state, uri).await.body;
        assert!(
            !body.contains("highlight.js"),
            "{uri} should not load highlight"
        );
        assert!(
            !body.contains("highlight.css"),
            "{uri} should not load highlight css"
        );
    }
}

#[tokio::test]
async fn page_islands_match_page_kind() {
    let state = state("UI-01");
    let doc = get(&state, "/plain.md").await.body;
    let doc_islands = attr(&doc, "data-islands");
    assert_eq!(
        doc_islands,
        "appearance nav islandhead more totop scrollbar filetools toc code linetarget export"
    );
    for island in [
        "appearance",
        "nav",
        "islandhead",
        "more",
        "totop",
        "scrollbar",
        "filetools",
        "toc",
        "code",
        "linetarget",
        "export",
    ] {
        assert!(
            doc_islands.split_whitespace().any(|entry| entry == island),
            "doc islands missing {island}: {doc_islands}"
        );
    }
    assert!(
        !doc_islands.split_whitespace().any(|entry| entry == "media"),
        "the media viewer is a global service, not a page island: {doc_islands}"
    );
    let source = get(&state, "/notes.txt").await.body;
    assert_eq!(
        attr(&source, "data-islands"),
        "appearance nav islandhead more totop scrollbar filetools source minimap"
    );
    assert!(
        source.contains("filetools") && source.contains("source") && source.contains("minimap")
    );
    assert!(
        !source.contains(" toc ") && !source.contains(" code ") && !source.contains(" linetarget ")
    );
    assert!(!source.contains("toc-rail") && !source.contains("content-card doc-card"));

    let dir = get(&state, "/").await.body;
    let dir_islands = attr(&dir, "data-islands");
    assert_eq!(
        dir_islands,
        "appearance nav dirrows dirzip more totop scrollbar"
    );
    assert!(dir_islands.contains("dirrows") && dir_islands.contains("dirzip"));
    assert!(!dir_islands.split_whitespace().any(|entry| entry == "media"));
    assert!(!dir.contains("toc-rail") && !dir.contains(" filetools "));
    assert!(!dir.contains("islandhead") && !dir.contains(" source "));

    // The removed /search route falls through to the other/error page shell.
    let removed_search = get(&state, "/search?__mirador=search&q=Shell").await;
    assert_eq!(removed_search.status, 404);
    assert!(
        removed_search
            .body
            .contains("data-islands=\"appearance nav totop scrollbar\"")
    );
    assert!(!removed_search.body.contains("toc-rail"));
    assert!(!removed_search.body.contains("search-open"));

    let missing = get(&state, "/missing").await.body;
    assert!(missing.contains("data-islands=\"appearance nav totop scrollbar\""));
    assert!(!missing.contains("toc-rail") && !missing.contains("island-head"));

    // --max-preview lightweight source drops source/minimap islands.
    let lite_state = state_with(&fixture_root("UI-01"), 64);
    let lite = get(&lite_state, "/plain.md?raw=1").await.body;
    assert!(lite.contains("data-source-lite=\"1\""));
    assert!(
        lite.contains("data-islands=\"appearance nav islandhead more totop scrollbar filetools\"")
    );
    assert!(!lite.contains(" minimap") && !lite.contains(" toc "));
}

#[tokio::test]
async fn topbar_appearance_and_favicon_contract() {
    let state = state("UI-01");
    let body = get(&state, "/plain.md").await.body;
    let topbar = between(&body, "<header class=\"topbar\">", "</header>");
    let brand = between(topbar, "<a class=\"icon-btn brand\"", "</a>");
    assert!(brand.contains("data-icon=\"house\""), "{brand}");
    assert!(brand.contains("data-tip=\"返回首页\""), "{brand}");
    assert!(brand.contains("aria-label=\"返回首页\""), "{brand}");
    assert!(!brand.contains("<span>") || !brand.contains("mirador"));
    assert!(!brand.contains(">mirador<"));
    assert!(topbar.contains("id=\"nav-toggle\""));
    assert!(topbar.contains("aria-label=\"打开全站导航\""));
    assert!(
        between(topbar, "<div class=\"topbar-title\">", "</div>").contains("<h1>plain.md</h1>")
    );
    assert!(
        topbar.find("class=\"icon-btn brand\"").unwrap()
            < topbar.find("id=\"nav-toggle\"").unwrap()
    );
    assert!(
        topbar.find("id=\"nav-toggle\"").unwrap() < topbar.find("class=\"topbar-title\"").unwrap()
    );
    assert!(
        topbar.find("class=\"topbar-title\"").unwrap()
            < topbar.find("class=\"topbar-actions\"").unwrap()
    );
    let actions = between(topbar, "<div class=\"topbar-actions\">", "</header>");
    assert!(
        !actions.contains("instance-wrap"),
        "no runtime -> no instance info"
    );
    // Topbar search entry, popover and form are removed.
    assert!(!actions.contains("search-wrap"));
    assert!(!actions.contains("search-open"));
    assert!(!actions.contains("search-pop"));
    assert!(!actions.contains("__mirador\" value=\"search\""));
    assert!(
        actions.starts_with("<div class=\"appearance-wrap\">"),
        "appearance is the first topbar action"
    );
    assert!(actions.contains("aria-controls=\"appearance-pop\""));
    assert!(actions.contains("id=\"appearance-pop\" hidden"));
    assert!(actions.contains("id=\"appearance-palette-label\">色板<"));
    assert!(actions.contains("id=\"appearance-theme-label\">明暗<"));
    assert_eq!(actions.matches("data-palette-opt=\"").count(), 6);
    assert_eq!(actions.matches("data-theme-opt=\"").count(), 3);
    assert!(
        actions.contains("data-theme-opt=\"system\"")
            && actions.contains("data-theme-opt=\"light\"")
            && actions.contains("data-theme-opt=\"dark\"")
    );
    assert_eq!(
        body.matches("<link rel=\"icon\" href=\"data:,\">").count(),
        1
    );
}

#[tokio::test]
async fn instance_info_names_the_current_directory() {
    let root = std::fs::canonicalize(fixture_root("UI-01")).expect("fixture root");

    // Single `default` root: the directory row matches the breadcrumb basename.
    let single = state_with_runtime(RootSet::single_default(root.clone()), "ui-shell");
    let page = get(&single, "/plain.md").await.body;
    assert!(
        page.contains("<span class=\"instance-value instance-profile\">ui-shell</span>"),
        "runtime unit missing from instance info"
    );
    assert!(
        page.contains("aria-label=\"运行信息\" aria-expanded=\"false\" aria-controls=\"instance-pop\" data-tip=\"运行信息\""),
        "topbar button should use the confirmed 运行信息 copy for label and tip"
    );
    assert!(
        page.contains("role=\"dialog\" aria-label=\"运行信息\""),
        "topbar dialog should use the confirmed 运行信息 copy"
    );
    let pop = &page[page.find("id=\"instance-pop\"").expect("instance popover")..];
    assert!(
        pop.contains("<span class=\"instance-title\">运行信息</span>"),
        "popover title should use the confirmed 运行信息 copy"
    );
    assert!(
        pop.find("运行单元").expect("unit row") < pop.find("目录").expect("directory row"),
        "目录 must follow 运行单元"
    );
    assert!(
        pop.contains("<span class=\"instance-value instance-root\">root</span>"),
        "single default root should show the directory basename"
    );
    assert!(
        pop.contains("<span class=\"instance-key\">目录</span>"),
        "the directory row uses the confirmed 目录 label"
    );

    // Named single root: the row shows the root name instead of the basename.
    let named = state_with_runtime(named_roots(&[("文档", root.as_path())]), "ui-shell");
    let named_page = get(&named, "/plain.md").await.body;
    assert!(
        named_page.contains("<span class=\"instance-value instance-root\">文档</span>"),
        "named single root should show its root name"
    );

    // Multi-root: each root page names its own root, including spaces.
    let multi = state_with_runtime(
        named_roots(&[("文档", root.as_path()), ("Design 2026", root.as_path())]),
        "ui-shell",
    );
    let docs = get(&multi, "/%E6%96%87%E6%A1%A3/plain.md").await.body;
    assert!(
        docs.contains("<span class=\"instance-value instance-root\">文档</span>"),
        "文档 page should name 文档"
    );
    let design = get(&multi, "/Design%202026/plain.md").await.body;
    assert!(
        design.contains("<span class=\"instance-value instance-root\">Design 2026</span>"),
        "Design 2026 page should name Design 2026"
    );

    // No root context: site-level errors keep the unit row but omit 目录.
    let unknown = get(&multi, "/nope/").await;
    assert_eq!(unknown.status, 404);
    assert!(
        unknown
            .body
            .contains("<span class=\"instance-value instance-profile\">ui-shell</span>"),
        "unit row should still render on site-level errors"
    );
    assert!(
        !unknown.body.contains("instance-root")
            && !unknown
                .body
                .contains("<span class=\"instance-key\">目录</span>"),
        "site-level errors have no current directory"
    );

    // The selection page has no topbar, hence no instance info at all.
    let selection = get(&multi, "/").await.body;
    assert!(selection.contains("data-page=\"roots\""));
    assert!(!selection.contains("instance-wrap"));
}

#[tokio::test]
async fn crumbs_cover_root_nested_unicode_archive_and_other() {
    let state = state("UI-01");
    let root = get(&state, "/").await.body;
    assert!(root.contains("<div class=\"app has-gap-crumb\">"));
    let crumb = between(&root, "<div class=\"gap-crumb\">", "</div>");
    assert!(crumb.contains("data-icon=\"folder\""));
    assert!(crumb.contains("<a href=\"/\" data-loading-scene=\"generic\">root</a>"));
    assert!(!crumb.contains("class=\"current\""));
    assert!(
        root.find("<header class=\"topbar\">").unwrap()
            < root.find("<div class=\"gap-crumb\">").unwrap()
    );
    assert!(
        root.find("<div class=\"gap-crumb\">").unwrap()
            < root.find("<div class=\"shell\"").unwrap()
    );

    let nested = get(&state, "/sub/child.md").await.body;
    let crumb = between(&nested, "<div class=\"gap-crumb\">", "</div>");
    assert!(crumb.contains("<a href=\"/sub/\" data-loading-scene=\"generic\">sub</a>"));
    assert!(crumb.contains("<span class=\"current\">child.md</span>"));
    assert!(crumb.find(">sub</a>").unwrap() < crumb.find("child.md").unwrap());

    let spaced = get(
        &state,
        "/%E4%B8%AD%E6%96%87%20%E7%9B%AE%E5%BD%95/%E5%B8%A6%20%E7%A9%BA%E6%A0%BC.md",
    )
    .await
    .body;
    let crumb = between(&spaced, "<div class=\"gap-crumb\">", "</div>");
    assert!(crumb.contains("href=\"/%E4%B8%AD%E6%96%87%20%E7%9B%AE%E5%BD%95/\""));
    assert!(crumb.contains(">中文 目录</a>"));
    assert!(crumb.contains("<span class=\"current\">带 空格.md</span>"));
    assert!(spaced.contains("data-current-path=\"中文 目录/带 空格.md\""));

    let archive = get(&state, "/sample.zip/docs/a.md").await.body;
    let crumb = between(&archive, "<div class=\"gap-crumb\">", "</div>");
    assert!(crumb.contains("href=\"/sample.zip/\"") && crumb.contains(">sample.zip</a>"));
    assert!(crumb.contains("href=\"/sample.zip/docs/\"") && crumb.contains(">docs</a>"));
    assert!(crumb.contains("<span class=\"current\">a.md</span>"));

    for uri in ["/missing", "/search?__mirador=search&q=Shell"] {
        let other = get(&state, uri).await.body;
        assert!(other.contains("<div class=\"app\">"));
        assert!(!other.contains("gap-crumb"));
        assert!(other.contains("data-page=\"other\""));
    }
}

#[tokio::test]
async fn pagehead_doc_actions_and_meta_order() {
    let state = state("UI-01");
    let body = get(&state, "/plain.md").await.body;
    assert!(!body.contains("<header class=\"page-head"));
    assert!(body.contains("<article class=\"content-card doc-card\">"));
    assert!(body.contains("<div class=\"island-head\" data-has-meta=\"1\">"));
    assert!(body.contains("<div class=\"topbar-title\"><h1>plain.md</h1></div>"));
    assert_eq!(
        actions(&body),
        [
            "搜索",
            "复制",
            "下载",
            "源码",
            "导出图片",
            "导出 PDF",
            "导出 HTML"
        ]
    );
    assert!(body.contains("id=\"find-open\""));
    assert!(body.contains("id=\"find-panel\" role=\"search\" aria-label=\"在文件中查找\" hidden"));
    assert!(!body.contains("search-open"));
    assert!(body.contains("id=\"copy-file\"") && body.contains("data-charset=\"UTF-8\""));
    assert!(body.contains("href=\"/plain.md?download=1\""));
    assert!(body.contains("href=\"/plain.md?raw=1\""));
    assert!(
        body.contains("id=\"export-png\"")
            && body.contains("id=\"export-pdf\"")
            && body.contains("id=\"export-html\"")
    );
    assert!(body.contains("data-export-offline-url=\"/plain.md?__mirador=offline\""));

    let meta = meta_labels(&body);
    assert_eq!(meta.len(), 5, "five metadata chips: {meta:?}");
    assert_eq!(meta[0], "Markdown");
    assert!(meta[1].ends_with("KB"), "size chip: {}", meta[1]);
    assert_eq!(meta[2], "UTF-8");
    assert!(meta[3].ends_with(" 行"));
    assert_eq!(meta[4].len(), 16, "mtime is YYYY-MM-DD HH:MM");

    // The breadcrumb stays in the gap, not inside the main island.
    let gap_at = body.find("<div class=\"gap-crumb\">").unwrap();
    let shell_at = body.find("<div class=\"shell has-toc\"").unwrap();
    let card_at = body
        .find("<article class=\"content-card doc-card\">")
        .unwrap();
    assert!(gap_at < shell_at && shell_at < card_at);
    assert!(
        !between(
            &body[card_at..],
            "<article class=\"content-card doc-card\">",
            "<div class=\"doc-prose\">"
        )
        .contains("crumbs")
    );
}

#[tokio::test]
async fn source_and_error_identity() {
    let state = state("UI-01");

    let notes = get(&state, "/notes.txt").await.body;
    assert!(notes.contains("<div class=\"topbar-title\"><h1>notes.txt</h1></div>"));
    assert!(notes.contains("<title>notes.txt · 源码 · mirador</title>"));
    assert_eq!(actions(&notes), ["搜索", "复制"]);
    let meta = meta_labels(&notes);
    assert_eq!(meta[0], "文本");
    assert_eq!(meta[2], "UTF-8");

    let raw = get(&state, "/plain.md?raw=1").await.body;
    assert!(raw.contains("<title>plain.md · 源码 · mirador</title>"));
    assert_eq!(actions(&raw), ["搜索", "格式化", "复制", "预览"]);
    assert!(raw.contains("href=\"/plain.md\" data-loading-scene=\"preview\""));
    assert_eq!(meta_labels(&raw)[0], "Markdown");

    // The removed /search page is now the ordinary 404 identity.
    let removed_search = get(&state, "/search?__mirador=search&q=Shell").await;
    assert_eq!(removed_search.status, 404);
    assert!(
        removed_search
            .body
            .contains("<title>页面不存在 · mirador</title>")
    );
    assert!(!removed_search.body.contains("search-head"));
    assert!(!removed_search.body.contains("search-page-form"));

    let missing = get(&state, "/missing").await.body;
    assert!(missing.contains("<title>页面不存在 · mirador</title>"));
    assert!(missing.contains("<div class=\"empty-state\" data-error-page=\"1\">"));
    assert!(missing.contains("<div class=\"error-icon\">"));
    assert!(missing.contains("<h1>页面不存在</h1>"));
    assert!(missing.contains("data-history-back data-history-fallback=\"/\""));
    let error_actions = error_action_labels(&missing);
    assert_eq!(error_actions, ["返回上一页", "返回首页"]);
    assert!(missing.contains("class=\"action primary\" href=\"/\" data-history-back"));
}

#[test]
fn css_layout_contracts_for_shell() {
    let css = normalized_css();
    for needle in [
        ".app { width: 100%; margin: 0 auto; padding: 16px 16px 56px;",
        ".topbar { position: sticky; top: 12px;",
        ".gap-crumb { display: flex; align-items: center; min-height: var(--island-gap);",
        "--island-gap: 32px;",
        "--toc-island-width: var(--toc-width);",
        "--toc-island-gap: var(--island-gap);",
        ".island-head { position: sticky; top: 0;",
        "--read-width: min(1200px, calc(100vw - var(--toc-island-width) - 108px));",
        "body[data-page=\"dir\"] .dir-list, body[data-page=\"dir\"] .empty-state:not([data-empty-kind]) { width: min(1100px, 100%); margin-left: auto; margin-right: auto;",
        ".doc-prose .markdown-body { width: 100%; max-width: min(1200px, 100%); margin: 0 auto;",
        ".topbar-title { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); max-width: min(40vw, 420px); pointer-events: auto; }",
        ".topbar-title h1 { margin: 0; padding: 0; border: 0; font-size: 20px;",
        ".ui-tooltip { position: fixed; top: 0; left: 0; z-index: 80; box-sizing: border-box; width: max-content; max-width: min(400px, calc(100vw - 16px));",
        ".ui-tooltip[hidden] { display: none !important; }",
    ] {
        assert!(css.contains(needle), "CSS missing {needle}");
    }
    assert!(css.contains("--toc-width: clamp(160px, 13vw, 240px);"));
    assert!(css.contains(".shell.has-toc { grid-template-columns: minmax(0, 1fr) var(--toc-island-width); column-gap: var(--toc-island-gap);"));
    assert!(css.contains(".shell.has-toc.no-toc { grid-template-columns: minmax(0, 1fr); }"));
    assert!(css.contains(".error-icon { display: inline-flex;"));
    assert!(css.contains(".empty-state[data-error-page=\"1\"] .error-icon { background: var(--md-sys-color-error-container);"));
    for gone in [
        ".trust-panel",
        ".trust-path",
        ".trust-actions",
        ".trust-icon",
    ] {
        assert!(!css.contains(gone), "trust style must be removed: {gone}");
    }
    for gone in [
        ".search-pop",
        ".search-form",
        ".search-wrap",
        ".search-page-form",
        ".search-head",
        ".page-body",
        ".has-aside",
        "body[data-page=\"search\"]",
    ] {
        assert!(!css.contains(gone), "search style must be removed: {gone}");
    }
}

#[test]
fn topbar_title_tooltip_reuses_the_shared_floating_tooltip() {
    let repo = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
    let tooltip = std::fs::read_to_string(repo.join("web/src/ui/tooltip.ts"))
        .expect("shared floating tooltip module");
    assert!(tooltip.contains("export class FloatingTooltip"));
    assert!(tooltip.contains("document.body.appendChild(tooltip)"));
    assert!(tooltip.contains("tooltip.setAttribute('role', 'tooltip')"));
    assert!(tooltip.contains("tooltip.setAttribute('aria-hidden', 'true')"));
    assert!(tooltip.contains("event.key !== 'Escape'"));
    assert!(tooltip.contains("this.hoverMedia.matches"));
    assert!(tooltip.contains("this.reducedMotion.matches"));

    let title_tooltip = std::fs::read_to_string(repo.join("web/src/shell/title-tooltip.ts"))
        .expect("title tooltip module");
    assert!(title_tooltip.contains("new FloatingTooltip("));
    assert!(title_tooltip.contains("(hover: hover) and (min-width: 901px)"));
    assert!(title_tooltip.contains("heading.scrollWidth > heading.clientWidth"));
    assert!(title_tooltip.contains("belowContainer: '.topbar'"));
    assert!(title_tooltip.contains("mirador:route-change"));

    let app = std::fs::read_to_string(repo.join("web/src/app.ts")).expect("app entry");
    assert!(app.contains("mountTitleTooltip();"));
    let roots =
        std::fs::read_to_string(repo.join("web/src/islands/roots.ts")).expect("roots island");
    assert!(roots.contains("from '../ui/tooltip'"));
    assert!(!roots.contains("class RootTooltip"));
}
