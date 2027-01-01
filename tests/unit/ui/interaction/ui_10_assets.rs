//! UI-10: fonts, icons, on-demand assets, compression and zero external requests.

use std::sync::Arc;

use axum::Router;
use axum::body::Body;
use axum::body::to_bytes;
use axum::http::{HeaderMap, Method, Request, StatusCode};
use mirador::test_support::assets::{app_css, asset_version};
use mirador::test_support::file_icons::{file_icon_name, file_icon_svg};
use mirador::test_support::server::{AppState, app};
use tower::ServiceExt;

#[path = "../../../support/plugin_host.rs"]
pub(super) mod plugin_host;

const FILE_ICON_NAMES: [&str; 40] = [
    "markdown",
    "json",
    "javascript",
    "typescript",
    "python",
    "go",
    "rust",
    "java",
    "kotlin",
    "c",
    "cpp",
    "csharp",
    "ruby",
    "php",
    "lua",
    "console",
    "html",
    "css",
    "sass",
    "less",
    "xml",
    "yaml",
    "toml",
    "settings",
    "docker",
    "makefile",
    "zip",
    "jar",
    "epub",
    "pdf",
    "word",
    "powerpoint",
    "table",
    "image",
    "audio",
    "video",
    "font",
    "svg",
    "document",
    "database",
];

fn fixture_root(id: &str) -> std::path::PathBuf {
    std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/ui/interaction")
        .join(id)
        .join("root")
}

fn state(root: &std::path::Path) -> AppState {
    AppState::new(std::fs::canonicalize(root).unwrap(), 20 * 1024 * 1024)
        .with_isolated_archive_temp()
}

async fn send(
    app: Router,
    uri: &str,
    headers: &[(&str, &str)],
) -> (StatusCode, HeaderMap, Vec<u8>) {
    let mut builder = Request::builder().method(Method::GET).uri(uri);
    for (name, value) in headers {
        builder = builder.header(*name, *value);
    }
    let response = app
        .oneshot(builder.body(Body::empty()).unwrap())
        .await
        .unwrap();
    let status = response.status();
    let headers = response.headers().clone();
    let body = to_bytes(response.into_body(), 60_000_000)
        .await
        .unwrap()
        .to_vec();
    (status, headers, body)
}

async fn html(app: Router, uri: &str) -> (StatusCode, String) {
    let (status, _, body) = send(app, uri, &[]).await;
    (status, String::from_utf8_lossy(&body).into_owned())
}

fn header<'a>(headers: &'a HeaderMap, name: &str) -> &'a str {
    headers
        .get(name)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("")
}

fn islands(html: &str) -> String {
    let marker = "data-islands=\"";
    let start = html
        .find(marker)
        .unwrap_or_else(|| panic!("missing data-islands in {html}"))
        + marker.len();
    let end = html[start..].find('"').unwrap() + start;
    html[start..end].to_string()
}

#[tokio::test]
async fn head_preloads_four_fonts_and_uses_marked_versioned_assets() {
    let version = asset_version();
    let app = app(state(&fixture_root("UI-10")));
    let (status, doc) = html(app, "/doc-plain.md").await;
    assert_eq!(status, StatusCode::OK);
    let head_end = doc.find("</head>").unwrap();
    let head = &doc[..head_end];
    assert!(
        doc.contains("<html lang=\"zh-CN\" class=\"js\" data-palette=\"tide\">"),
        "{doc}"
    );
    for name in [
        "roboto-latin-wght-normal.woff2",
        "roboto-latin-wght-italic.woff2",
        "roboto-mono-latin-wght-normal.woff2",
        "material-symbols-rounded-ui.woff2",
    ] {
        let tag = format!(
            "<link rel=\"preload\" href=\"/_assets/{name}?__mirador=asset&v={version}\" as=\"font\" type=\"font/woff2\" crossorigin>"
        );
        assert!(head.contains(&tag), "missing font preload {name}: {head}");
    }
    for asset in ["markdown.css", "app.css", "app.js"] {
        assert!(
            head.contains(&format!("/_assets/{asset}?__mirador=asset&v={version}")),
            "missing versioned asset {asset}: {head}"
        );
    }
    assert!(
        !head.contains("https://") && !head.contains("http://"),
        "head must stay zero-external: {head}"
    );
    assert!(
        !head.contains("mirador.invalid"),
        "placeholder host must never leak: {head}"
    );
    assert!(doc.contains("<meta name=\"description\" content=\"mirador：单文件、零外部请求的离线只读目录与工作区浏览服务器\">"), "{doc}");
}

#[test]
fn css_embeds_fonts_and_ui_icon_ligatures_without_external_urls() {
    let version = asset_version();
    assert_eq!(version.len(), 16);
    assert!(version.chars().all(|ch| ch.is_ascii_hexdigit()));
    let css = app_css();
    assert!(!css.contains("__MIRADOR_ASSET_VERSION__"));
    assert!(!css.contains("mirador.invalid"));
    assert!(
        !css.contains("url(http") && !css.contains("url(\"http") && !css.contains("@import"),
        "bundled CSS must not fetch external resources"
    );
    assert!(
        !css.contains("https://"),
        "bundled CSS must not reference external hosts"
    );
    for needle in [
        "@font-face{font-family:Roboto;font-style:normal;font-weight:100 900;font-display:swap;src:url(/_assets/roboto-latin-wght-normal.woff2?__mirador=asset&v=",
        "@font-face{font-family:Roboto;font-style:italic;",
        "@font-face{font-family:Roboto Mono;",
        "@font-face{font-family:Material Symbols Rounded;font-style:normal;font-weight:100 700;font-display:block;",
        "@font-face{font-family:Material Symbols Rounded UI;",
        "font-family:Material Symbols Rounded UI,Material Symbols Rounded",
        ".icon.material-symbols-rounded:before{content:attr(data-icon)}",
    ] {
        assert!(css.contains(needle), "missing CSS contract: {needle}");
    }
    assert!(css.contains(&format!(
        "material-symbols-rounded-ui.woff2?__mirador=asset&v={version}"
    )));
    assert!(css.contains(&format!(
        "material-symbols-rounded.woff2?__mirador=asset&v={version}"
    )));
    // Mobile directory sorting uses swap_vert from the embedded UI subset.
    assert!(
        css.contains("[data-icon=swap_vert]"),
        "swap_vert must hit the UI icon subset selector"
    );
}

#[test]
fn ui_icon_subset_contains_swap_vert_for_directory_sorting() {
    let repo = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
    let bytes = std::fs::read(repo.join("assets/fonts/material-symbols-rounded-ui.woff2"))
        .expect("embedded Material Symbols UI subset");
    assert_eq!(&bytes[..4], b"wOF2", "UI subset keeps the woff2 magic");
    // 64 icons after adding swap_vert to the 63-icon subset.
    assert_eq!(
        bytes.len(),
        56_532,
        "rebuild the UI subset with tools/build-assets/subset-material-symbols.py after icon changes"
    );
    let css = app_css();
    assert!(
        css.contains("font-family:Material Symbols Rounded UI,Material Symbols Rounded"),
        "UI subset stays the first font in the icon selector"
    );
}

#[tokio::test]
async fn asset_routes_return_real_mime_immutable_cache_and_404_without_marker() {
    let version = asset_version();
    let app = app(state(&fixture_root("UI-10")));
    let specs: [(&str, &str); 16] = [
        ("app.js", "text/javascript; charset=utf-8"),
        ("app.css", "text/css; charset=utf-8"),
        ("tablelayout.js", "text/javascript; charset=utf-8"),
        ("markdown.css", "text/css; charset=utf-8"),
        ("highlight.js", "text/javascript; charset=utf-8"),
        ("highlight.css", "text/css; charset=utf-8"),
        ("hlworker.js", "text/javascript; charset=utf-8"),
        ("formatworker-core.js", "text/javascript; charset=utf-8"),
        ("formatworker-java.js", "text/javascript; charset=utf-8"),
        ("web-tree-sitter.wasm", "application/wasm"),
        ("tree-sitter-java_orchard.wasm", "application/wasm"),
        ("roboto-latin-wght-normal.woff2", "font/woff2"),
        ("roboto-latin-wght-italic.woff2", "font/woff2"),
        ("roboto-mono-latin-wght-normal.woff2", "font/woff2"),
        ("material-symbols-rounded.woff2", "font/woff2"),
        ("material-symbols-rounded-ui.woff2", "font/woff2"),
    ];
    for (name, mime) in specs {
        let uri = format!("/_assets/{name}?__mirador=asset&v={version}");
        let (status, headers, body) = send(app.clone(), &uri, &[]).await;
        assert_eq!(status, StatusCode::OK, "{name}");
        assert_eq!(header(&headers, "content-type"), mime, "{name}");
        assert_eq!(
            header(&headers, "cache-control"),
            "public, max-age=31536000, immutable",
            "{name}"
        );
        assert_eq!(
            header(&headers, "x-content-type-options"),
            "nosniff",
            "{name}"
        );
        assert!(!body.is_empty(), "{name} body");
        if mime == "font/woff2" {
            assert_eq!(&body[..4], b"wOF2", "{name} woff2 magic");
        }
        if mime == "application/wasm" {
            assert_eq!(&body[..4], b"\0asm", "{name} wasm magic");
        }
        if name == "tablelayout.js" {
            let source = String::from_utf8_lossy(&body);
            assert!(source.contains("data-table-layout"), "{source}");
            assert!(source.contains("data-table-nowrap"), "{source}");
        }
        if name == "material-symbols-rounded.woff2" {
            assert!(
                body.len() > 4_000_000,
                "full icon font stays the large fallback"
            );
        }
    }
    let (status, _, _) = send(app.clone(), "/_assets/app.js", &[]).await;
    assert_eq!(
        status,
        StatusCode::NOT_FOUND,
        "missing marker must fall through to the file handler"
    );
    let (status, _, _) = send(app.clone(), "/_assets/app.css?__mirador=nav", &[]).await;
    assert_eq!(
        status,
        StatusCode::NOT_FOUND,
        "wrong marker must not serve the asset"
    );
}

#[tokio::test]
async fn compression_negotiates_gzip_and_brotli_with_vary() {
    let version = asset_version();
    let app = app(state(&fixture_root("UI-10")));
    let (status, headers, body) =
        send(app.clone(), "/doc-plain.md", &[("accept-encoding", "gzip")]).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header(&headers, "content-encoding"), "gzip");
    assert!(
        header(&headers, "vary")
            .to_ascii_lowercase()
            .contains("accept-encoding")
    );
    assert_eq!(&body[..2], &[0x1f, 0x8b], "gzip magic");

    let css_uri = format!("/_assets/app.css?__mirador=asset&v={version}");
    let (_, gz_headers, gz_body) =
        send(app.clone(), &css_uri, &[("accept-encoding", "gzip")]).await;
    assert_eq!(header(&gz_headers, "content-encoding"), "gzip");
    let (_, br_headers, br_body) = send(app.clone(), &css_uri, &[("accept-encoding", "br")]).await;
    assert_eq!(header(&br_headers, "content-encoding"), "br");
    assert!(
        header(&br_headers, "vary")
            .to_ascii_lowercase()
            .contains("accept-encoding")
    );
    let (_, identity_headers, identity_body) =
        send(app.clone(), &css_uri, &[("accept-encoding", "identity")]).await;
    assert_eq!(header(&identity_headers, "content-encoding"), "");
    assert!(gz_body.len() < identity_body.len() && br_body.len() < identity_body.len());
    assert!(
        identity_body.starts_with(b"@font-face")
            || identity_body.windows(10).any(|w| w == b"@font-face")
    );
}

#[tokio::test]
async fn island_manifest_matches_each_page_kind() {
    let app = app(state(&fixture_root("UI-10")));
    let expected = [
        (
            "/doc-plain.md",
            "appearance nav islandhead more totop scrollbar filetools toc code linetarget export",
        ),
        (
            "/doc-code.md",
            "appearance nav islandhead more totop scrollbar filetools toc code linetarget export",
        ),
        (
            "/doc-with-archive-attr.md",
            "appearance nav islandhead more totop scrollbar filetools toc code linetarget export",
        ),
        (
            "/code.rs",
            "appearance nav islandhead more totop scrollbar filetools source minimap",
        ),
        (
            "/code.rs?raw=1",
            "appearance nav islandhead more totop scrollbar filetools source minimap",
        ),
        ("/", "appearance nav dirrows dirzip more totop scrollbar"),
        (
            "/icons/",
            "appearance nav dirrows dirzip more totop scrollbar",
        ),
        (
            "/sample.zip/",
            "appearance nav islandhead more dirrows dirzip totop scrollbar",
        ),
        ("/encrypted.zip/", "appearance nav archive totop scrollbar"),
    ];
    for (uri, manifest) in expected {
        let (status, body) = html(app.clone(), uri).await;
        assert_eq!(status, StatusCode::OK, "{uri}");
        assert_eq!(islands(&body), manifest, "island manifest for {uri}");
        assert!(
            !islands(&body).split(' ').any(|name| name == "search"),
            "search island is removed: {uri}"
        );
        assert!(
            !islands(&body).split(' ').any(|name| name == "settings"),
            "settings island is settings-page only"
        );
        let document_only = ["toc", "code", "linetarget", "export"];
        if uri.starts_with("/code.rs") || uri == "/" || uri == "/icons/" {
            for name in document_only {
                assert!(
                    !islands(&body).split(' ').any(|entry| entry == name),
                    "{uri} must not mount {name}"
                );
            }
        }
    }
    // Only the encrypted password prompt mounts the archive island.
    let (_, sample) = html(app.clone(), "/sample.zip/").await;
    let (_, encrypted) = html(app.clone(), "/encrypted.zip/").await;
    assert!(!islands(&sample).contains("archive"));
    assert!(islands(&encrypted).contains("archive"));
    assert!(encrypted.contains("data-archive-unlock=\"1\""));
    // A normal document that merely contains the marker text is not the
    // encrypted-archive prompt; island selection uses the explicit page flag.
    let (_, decoy) = html(app.clone(), "/doc-with-archive-attr.md").await;
    assert!(decoy.contains("data-archive-unlock=\"1\""));
    assert!(!islands(&decoy).contains("archive"));
}

#[tokio::test]
async fn lightweight_source_skips_assets_while_highlight_stays_on() {
    // Lightweight source via a small --max-preview equivalent.
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("big.txt"), "line\n".repeat(60)).unwrap();
    let lite =
        AppState::new(std::fs::canonicalize(dir.path()).unwrap(), 150).with_isolated_archive_temp();
    let (status, html_body) = html(app(lite), "/big.txt").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html_body.contains("data-source-lite=\"1\""), "{html_body}");
    assert_eq!(
        islands(&html_body),
        "appearance nav islandhead more totop scrollbar filetools"
    );
    assert!(!html_body.contains("/_assets/highlight.js"));
    assert!(!html_body.contains("/_assets/highlight.css"));
    assert!(
        html_body.contains("line\nline"),
        "lightweight source keeps the full text: {html_body}"
    );

    // Formatter switches never touch the source page: highlight assets,
    // language class and source islands stay on; only the format action goes.
    let off =
        state(&fixture_root("UI-10")).with_plugins(Arc::new(plugin_host::formatters_disabled()));
    let (status, html_body) = html(app(off), "/code.rs").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html_body.contains("/_assets/highlight.js"), "{html_body}");
    assert!(html_body.contains("/_assets/highlight.css"), "{html_body}");
    assert!(
        html_body.contains("language-rust"),
        "highlight language class stays on: {html_body}"
    );
    assert!(
        html_body.contains("let answer = 42"),
        "source text remains readable"
    );
    assert_eq!(
        islands(&html_body),
        "appearance nav islandhead more totop scrollbar filetools source minimap"
    );
    // A source file with a built-in formatter keeps its normalized islands but
    // loses the format action when every formatter is off.
    let (_, with_format) = html(app(state(&fixture_root("UI-10"))), "/icons/b.json").await;
    assert!(
        with_format.contains("id=\"format-toggle\""),
        "{with_format}"
    );
    let (_, without_format) = html(
        app(state(&fixture_root("UI-10"))
            .with_plugins(Arc::new(plugin_host::formatters_disabled()))),
        "/icons/b.json",
    )
    .await;
    assert!(
        !without_format.contains("id=\"format-toggle\""),
        "no format action when every formatter is off: {without_format}"
    );
    assert!(
        !without_format.contains("data-format-provider="),
        "{without_format}"
    );
    assert!(
        without_format.contains("class=\"source-wrap\""),
        "{without_format}"
    );
    assert!(without_format.contains("language-json"), "{without_format}");
}

#[tokio::test]
async fn highlight_assets_load_only_for_source_or_documents_with_pre() {
    let app = app(state(&fixture_root("UI-10")));
    let (_, code) = html(app.clone(), "/code.rs").await;
    assert!(
        code.contains("/_assets/highlight.js?__mirador=asset&v="),
        "source page loads highlight.js"
    );
    assert!(
        code.contains("/_assets/highlight.css?__mirador=asset&v="),
        "source page loads highlight.css"
    );
    let (_, doc_code) = html(app.clone(), "/doc-code.md").await;
    assert!(
        doc_code.contains("/_assets/highlight.js?__mirador=asset&v="),
        "document with <pre> loads highlight.js"
    );
    assert!(
        doc_code.contains("/_assets/highlight.css?__mirador=asset&v="),
        "document with <pre> loads highlight.css"
    );
    let (_, doc_plain) = html(app.clone(), "/doc-plain.md").await;
    assert!(
        !doc_plain.contains("highlight.js") && !doc_plain.contains("highlight.css"),
        "document without code must not load highlight assets"
    );
    let (_, dir) = html(app.clone(), "/").await;
    assert!(
        !dir.contains("highlight.js") && !dir.contains("highlight.css"),
        "directory page must not load highlight assets"
    );
    let (_, error) = html(app, "/missing-page").await;
    assert!(
        !error.contains("highlight.js") && !error.contains("highlight.css"),
        "error page must not load highlight assets"
    );
}

#[tokio::test]
async fn file_icon_inventory_and_icon_markup_contract() {
    for name in FILE_ICON_NAMES {
        let svg = file_icon_svg(name).unwrap_or_else(|| panic!("missing embedded icon {name}"));
        assert!(svg.starts_with("<svg "), "{name}");
        assert!(
            svg.contains(&format!("file-type-icon-{name}")),
            "{name} class"
        );
        assert!(
            svg.contains("fill=\"currentColor\""),
            "{name} inherits currentColor"
        );
        assert!(svg.contains("viewBox="), "{name} viewBox");
        assert!(
            !svg.contains("<script") && !svg.contains("href=\"http") && !svg.contains("url(http"),
            "{name} must stay inline"
        );
    }
    assert!(file_icon_svg("no-such-icon").is_none());
    for (file, expected) in [
        ("README.MD", "markdown"),
        ("package.json", "json"),
        ("app.mjs", "javascript"),
        ("main.tsx", "typescript"),
        ("Dockerfile.prod", "docker"),
        ("Makefile", "makefile"),
        ("go.mod", "go"),
        (".env.local", "settings"),
        ("archive.tar.gz", "zip"),
        ("report.pdf", "pdf"),
        ("photo.JPEG", "image"),
        ("clip.mp4", "video"),
        ("schema.sql", "database"),
        (".gitignore", "settings"),
        (".gitmodules", "settings"),
        (".gitattributes", "settings"),
        (".editorconfig", "settings"),
        (".npmrc", "settings"),
        (".nvmrc", "settings"),
        ("Cargo.lock", "toml"),
        ("go.sum", "go"),
        ("Gemfile", "ruby"),
        ("notes.rst", "document"),
        ("legacy.dtd", "xml"),
        ("page.shtml", "html"),
        ("sample.mts", "typescript"),
        ("sample.webmanifest", "json"),
        ("sample.jsonl", "json"),
        ("sample.prop", "settings"),
        ("sample.mf", "settings"),
        (".dockerignore", "docker"),
        ("docker-compose.yml", "docker"),
        ("Makefile.dev", "makefile"),
        ("sample.sass", "sass"),
        ("sample.csv", "table"),
        ("sample.tsv", "table"),
    ] {
        assert_eq!(file_icon_name(file), Some(expected), "{file}");
    }
    assert_eq!(file_icon_name("sample.document"), None);
    assert_eq!(file_icon_name("sample.settings"), Some("settings"));
    assert_eq!(file_icon_name("sample.svg"), Some("svg"));
    assert_eq!(file_icon_name("unknown.xyz"), None);
    assert_eq!(file_icon_name("noextension"), None);

    let app = app(state(&fixture_root("UI-10")));
    let (_, dir) = html(app, "/icons/").await;
    for (file, icon) in [
        ("a.md", "markdown"),
        ("b.json", "json"),
        ("c.js", "javascript"),
        ("d.rs", "rust"),
        ("e.css", "css"),
        ("Dockerfile", "docker"),
        ("Makefile", "makefile"),
        (".env", "settings"),
        (".gitignore", "settings"),
        (".gitmodules", "settings"),
        (".gitattributes", "settings"),
        (".editorconfig", "settings"),
        (".npmrc", "settings"),
        (".nvmrc", "settings"),
        ("Cargo.lock", "toml"),
    ] {
        let row = dir
            .split(&format!("data-file=\"{file}\""))
            .nth(1)
            .unwrap_or_else(|| panic!("missing row for {file}"));
        let row = &row[..row.find("</div>").unwrap_or(row.len())];
        assert!(
            row.contains(&format!("file-type-icon file-type-icon-{icon}")),
            "{file}: {row}"
        );
        assert!(
            row.contains("class=\"file-icon\">"),
            "shared file-icon wrapper for {file}"
        );
    }
    let unknown_row = dir.split("data-file=\"unknown.xyz\"").nth(1).unwrap();
    assert!(
        unknown_row[..unknown_row.find("</div>").unwrap()].contains("data-icon=\"draft\""),
        "unknown types fall back to draft"
    );
    let folder_row = dir.split("data-name=\"subdir\"").nth(1).unwrap();
    assert!(
        folder_row[..folder_row.find("</div>").unwrap()].contains("data-icon=\"folder\""),
        "folders use the folder glyph"
    );
    assert!(
        !dir.contains("<img "),
        "file icons stay inline SVG, never <img>"
    );
    assert!(!dir.contains("href=\"http"), "no external icon reference");
}

#[tokio::test]
async fn ui_icon_spans_keep_buttons_text_clean_and_use_data_icon() {
    let app = app(state(&fixture_root("UI-10")));
    let (_, doc) = html(app.clone(), "/doc-plain.md").await;
    assert!(doc.contains("id=\"appearance-toggle\""), "{doc}");
    assert!(
        doc.contains("data-icon=\"palette\" aria-hidden=\"true\"></span>"),
        "{doc}"
    );
    assert!(
        doc.contains("data-icon=\"menu\" aria-hidden=\"true\"></span>"),
        "{doc}"
    );
    assert!(
        doc.contains("data-icon=\"content_copy\" aria-hidden=\"true\"></span>"),
        "{doc}"
    );
    assert!(
        doc.contains("data-icon=\"more_horiz\" aria-hidden=\"true\"></span>"),
        "{doc}"
    );
    assert!(
        doc.contains("data-icon=\"info\" aria-hidden=\"true\"></span>"),
        "{doc}"
    );
    // Old icon keys never leak into rendered markup; they map to Symbols names.
    for old in [
        "data-icon=\"panel\"",
        "data-icon=\"copy\"",
        "data-icon=\"more\"",
        "data-icon=\"book\"",
        "data-icon=\"open-in-full\"",
    ] {
        assert!(
            !doc.contains(old),
            "old icon key leaked into doc markup: {old}"
        );
    }
    // Icon spans contain no ligature text; the glyph name lives in data-icon.
    let mut cursor = 0usize;
    let mut checked = 0usize;
    while let Some(index) = doc[cursor..].find("<span class=\"icon material-symbols-rounded\"") {
        let start = cursor + index;
        let end = start + doc[start..].find("</span>").unwrap();
        let span = &doc[start..end + "</span>".len()];
        let inner = span
            .split_once('>')
            .and_then(|(_, rest)| rest.strip_suffix("</span>"))
            .unwrap_or("");
        assert!(inner.is_empty(), "icon span must be text-empty: {span}");
        checked += 1;
        cursor = end + 1;
    }
    assert!(checked > 5, "expected icon spans, got {checked}");

    // Directory rows use the old `more` key rendered as more_vert.
    let (_, raw_markdown) = html(app.clone(), "/doc-plain.md?raw=1").await;
    assert!(
        raw_markdown.contains("data-icon=\"visibility\""),
        "old book key renders as visibility: {raw_markdown}"
    );
    assert!(
        !raw_markdown.contains("data-icon=\"book\""),
        "{raw_markdown}"
    );
    // Directory toolbar reuses the same data-icon span contract for swap_vert
    // and keeps the 排序 label as its text.
    let (_, dir) = html(app, "/").await;
    assert!(
        dir.contains("data-icon=\"more_vert\""),
        "old more key renders as more_vert: {dir}"
    );
    assert!(!dir.contains("data-icon=\"more\""), "{dir}");
    assert!(
        dir.contains(
            "class=\"dir-sort-open\" type=\"button\" aria-haspopup=\"dialog\" aria-controls=\"dir-sort-sheet\" aria-expanded=\"false\" disabled><span class=\"icon material-symbols-rounded\" data-icon=\"swap_vert\" aria-hidden=\"true\"></span><span>排序</span>"
        ),
        "{dir}"
    );
}
