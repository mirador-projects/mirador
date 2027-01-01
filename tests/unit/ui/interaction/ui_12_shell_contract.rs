//! Cross-layer page-shell/error/island contracts for the application shell
//! (arch-frontend F1/F2/F5/F6 + UI-A4/A6): the server owns the error-page
//! content, chrome and island manifest; the client consumes server contracts
//! instead of keeping a second copy.

use std::path::{Path, PathBuf};

use axum::Router;
use axum::body::Body;
use axum::body::to_bytes;
use axum::http::{HeaderMap, HeaderValue, Method, Request, StatusCode};
use mirador::test_support::roots::{RootEntry, RootName, RootSet};
use mirador::test_support::server::{AppState, app};
use serde_json::Value;
use tower::ServiceExt;

fn fixture_root(id: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/ui/interaction")
        .join(id)
        .join("root")
}

fn state(root: &Path) -> AppState {
    AppState::new(std::fs::canonicalize(root).unwrap(), 20 * 1024 * 1024)
        .with_isolated_archive_temp()
}

fn multi_state(names: &[&str]) -> AppState {
    // Canonicalize like `state()` and the runtime root loader: on Windows a
    // non-canonical root keeps its drive prefix while `resolve_under_async`
    // canonicalizes the target to `\\?\...`, which breaks containment.
    let root = std::fs::canonicalize(fixture_root("UI-12")).unwrap();
    let entries = names
        .iter()
        .map(|name| {
            RootEntry::new(
                RootName::parse(name).expect("valid test name"),
                root.clone(),
            )
        })
        .collect();
    AppState::with_roots(
        RootSet::from_entries(entries).expect("valid root set"),
        20 * 1024 * 1024,
    )
    .with_isolated_archive_temp()
}

fn nav_headers() -> HeaderMap {
    let mut headers = HeaderMap::new();
    headers.insert("sec-fetch-site", HeaderValue::from_static("none"));
    headers.insert("sec-fetch-mode", HeaderValue::from_static("navigate"));
    headers.insert("sec-fetch-dest", HeaderValue::from_static("document"));
    headers.insert("accept", HeaderValue::from_static("text/html"));
    headers
}

fn page_api_headers() -> HeaderMap {
    let mut headers = HeaderMap::new();
    headers.insert("x-mirador-page", HeaderValue::from_static("1"));
    headers.insert("accept", HeaderValue::from_static("application/json"));
    headers
}

async fn get(app: Router, uri: &str, headers: HeaderMap) -> (StatusCode, HeaderMap, String) {
    let mut builder = Request::builder().method(Method::GET).uri(uri);
    let target = builder.headers_mut().unwrap();
    for (name, value) in &headers {
        target.insert(name.clone(), value.clone());
    }
    let response = app
        .oneshot(builder.body(Body::empty()).unwrap())
        .await
        .unwrap();
    let status = response.status();
    let headers = response.headers().clone();
    let body = to_bytes(response.into_body(), 20_000_000).await.unwrap();
    (status, headers, String::from_utf8_lossy(&body).into_owned())
}

fn json(body: &str) -> Value {
    serde_json::from_str(body).unwrap_or_else(|error| panic!("invalid json: {error}\n{body}"))
}

fn unescape_html(value: &str) -> String {
    value
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&amp;", "&")
}

/// Raw attribute value from the shell HTML (decoded from HTML entities).
fn attr_value(html: &str, name: &str) -> String {
    let needle = format!("{name}=\"");
    let start = html
        .find(&needle)
        .unwrap_or_else(|| panic!("missing attribute {name}"))
        + needle.len();
    let end = html[start..]
        .find('"')
        .unwrap_or_else(|| panic!("unterminated attribute {name}"))
        + start;
    unescape_html(&html[start..end])
}

fn between<'a>(text: &'a str, start: &str, end: &str) -> &'a str {
    let from = text
        .find(start)
        .unwrap_or_else(|| panic!("missing start marker {start:?}"))
        + start.len();
    let until = text[from..]
        .find(end)
        .unwrap_or_else(|| panic!("missing end marker {end:?}"))
        + from;
    &text[from..until]
}

fn has_class(html: &str, class: &str) -> bool {
    let needle = format!("class=\"{class}");
    let mut haystack = html;
    while let Some(pos) = haystack.find(&needle) {
        let rest = &haystack[pos + needle.len()..];
        if rest.starts_with('"') || rest.starts_with(' ') {
            return true;
        }
        haystack = rest;
    }
    false
}

fn selector_present(html: &str, selector: &str) -> bool {
    if let Some(class) = selector.strip_prefix('.') {
        has_class(html, class)
    } else if let Some(id) = selector.strip_prefix('#') {
        html.contains(&format!("id=\"{id}\""))
    } else {
        false
    }
}

fn topbar(html: &str) -> &str {
    let start = html.find("<header class=\"topbar\">").expect("topbar");
    let end = html[start..].find("</header>").expect("topbar end") + start + "</header>".len();
    &html[start..end]
}

fn gap_crumb(html: &str) -> &str {
    let Some(start) = html.find("<div class=\"gap-crumb\">") else {
        return "";
    };
    let end = html[start..].find("</div>").expect("crumb end") + start + "</div>".len();
    &html[start..end]
}

fn app_open(html: &str) -> &str {
    let start = html.find("<div class=\"app").expect("app div");
    let end = html[start..].find('>').expect("app open") + start + 1;
    &html[start..end]
}

/// Server error body with the heading and message blanked, i.e. what the
/// shell's inert error-page template must contain.
fn blank_error_body(body: &str) -> String {
    let start = body.find("<h1>").expect("error heading");
    let end = body[start..].find("</p>").expect("error message") + start + "</p>".len();
    format!("{}<h1></h1><p></p>{}", &body[..start], &body[end..])
}

fn repo() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).to_path_buf()
}

fn read(relative: &str) -> String {
    std::fs::read_to_string(repo().join(relative))
        .unwrap_or_else(|error| panic!("cannot read {relative}: {error}"))
}

fn read_rust_tree(dir: &Path, out: &mut String) {
    for entry in std::fs::read_dir(dir).unwrap_or_else(|error| panic!("read_dir {dir:?}: {error}"))
    {
        let entry = entry.unwrap();
        let path = entry.path();
        if path.is_dir() {
            read_rust_tree(&path, out);
        } else if path.extension().and_then(|ext| ext.to_str()) == Some("rs") {
            out.push_str(&std::fs::read_to_string(&path).unwrap_or_default());
            out.push('\n');
        }
    }
}

#[tokio::test]
async fn shell_publishes_server_error_page_contract() {
    let app = app(state(&fixture_root("UI-12")));
    let (status, _, shell) = get(app.clone(), "/home.md", nav_headers()).await;
    assert_eq!(status, StatusCode::OK);

    // Island manifest: server-derived, no local client list.
    let islands = attr_value(&shell, "data-error-islands");
    assert_eq!(islands, "appearance nav totop scrollbar");
    let titles: Value = json(&attr_value(&shell, "data-error-titles"));
    assert_eq!(titles["default"], "请求无法处理");
    assert_eq!(titles["serverError"], "服务异常");
    for (code, title) in [
        ("400", "请求无法处理"),
        ("403", "无法访问"),
        ("404", "页面不存在"),
        ("405", "请求无法处理"),
        ("413", "无法预览"),
        ("500", "服务异常"),
        ("503", "当前操作较多"),
    ] {
        assert_eq!(titles[code], title, "title for {code}");
    }
    assert!(titles.get("502").is_none(), "5xx class uses serverError");
    assert_eq!(
        attr_value(&shell, "data-error-network-message"),
        "页面加载失败，请稍后重试"
    );

    // The inert template is exactly the direct error-page body with the
    // heading/message blanked, so markup/icons/actions have a single source.
    assert!(shell.contains("<template id=\"error-page-template\">"));
    let (status, _, api) = get(app.clone(), "/missing-page", page_api_headers()).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let payload = json(&api);
    let body = payload["body"].as_str().expect("error payload body");
    assert!(body.contains("data-error-page=\"1\""), "{body}");
    let template = between(
        &shell,
        "<template id=\"error-page-template\">",
        "</template>",
    );
    assert_eq!(template, blank_error_body(body));
    assert!(template.contains("class=\"error-icon\""));
    assert!(template.contains("data-history-back"));
    assert!(template.contains("<span>返回上一页</span>"));
    assert!(template.contains("<span>返回首页</span>"));
    assert!(template.contains("data-icon=\"error\""));
    assert!(template.contains("data-icon=\"arrow_back\""));
    assert!(template.contains("data-icon=\"home\""));
    assert!(
        !template.contains("error-advice"),
        "fallback has no advice paragraph"
    );

    // The API payload keeps the real 404 heading/message and the same manifest.
    assert_eq!(payload["title"], "页面不存在");
    assert!(
        body.contains("<h1>页面不存在</h1>"),
        "payload keeps the heading: {body}"
    );
    let manifest: Vec<&str> = payload["islands"]
        .as_array()
        .unwrap()
        .iter()
        .map(|value| value.as_str().unwrap())
        .collect();
    assert_eq!(manifest, islands.split_whitespace().collect::<Vec<_>>());
    let (_, _, direct) = get(app.clone(), "/missing-page", HeaderMap::new()).await;
    assert!(
        direct.contains(&format!("<main class=\"main\">{body}</main>")),
        "direct error page body must equal the payload body"
    );
    assert_eq!(
        shell
            .matches("<template id=\"error-page-template\">")
            .count(),
        1
    );
}

#[tokio::test]
async fn shell_and_direct_pages_share_chrome_contract() {
    let app = app(state(&fixture_root("UI-12")));
    let (_, _, direct) = get(app.clone(), "/home.md", HeaderMap::new()).await;
    let (_, _, shell) = get(app.clone(), "/home.md", nav_headers()).await;

    // Chrome contract is escaped in the attribute and parses as JSON.
    let raw_attr = between(&shell, "data-shell-chrome=\"", "\"");
    assert!(
        raw_attr.contains("&quot;selectors&quot;"),
        "attribute must HTML-escape JSON quotes: {raw_attr}"
    );
    let chrome: Value = json(&attr_value(&shell, "data-shell-chrome"));
    let selectors = chrome["selectors"].as_object().expect("selectors");
    let expected = [
        ("topbar", ".topbar"),
        ("title", ".topbar-title"),
        ("actions", ".topbar-actions"),
        ("app", ".app"),
        ("crumbs", ".gap-crumb"),
        ("nav", ".nav-panel"),
        ("shell", "#shell"),
        ("toc", "#toc-rail"),
        ("main", ".main"),
        ("card", ".content-card"),
    ];
    for (key, selector) in expected {
        assert_eq!(selectors[key], selector, "selector {key}");
        assert!(
            selector_present(&direct, selector),
            "direct page must render {selector}"
        );
        if key != "toc" {
            assert!(
                selector_present(&shell, selector),
                "shell must render {selector}"
            );
        }
    }
    // The TOC rail is created client-side from the server creation spec on the
    // shell path and rendered directly on document pages.
    assert!(
        !shell.contains("id=\"toc-rail\""),
        "shell renders no TOC rail"
    );
    assert!(
        direct
            .contains("<aside class=\"toc-rail\" id=\"toc-rail\" aria-label=\"本页目录\"></aside>")
    );
    assert_eq!(chrome["create"]["title"]["tag"], "div");
    assert_eq!(chrome["create"]["title"]["class"], "topbar-title");
    assert_eq!(chrome["create"]["crumbs"]["tag"], "div");
    assert_eq!(chrome["create"]["crumbs"]["class"], "gap-crumb");
    assert_eq!(chrome["create"]["toc"]["tag"], "aside");
    assert_eq!(chrome["create"]["toc"]["class"], "toc-rail");
    assert_eq!(chrome["create"]["toc"]["id"], "toc-rail");
    assert_eq!(chrome["create"]["toc"]["label"], "本页目录");
    assert_eq!(chrome["states"]["gapCrumb"], "has-gap-crumb");
    assert_eq!(chrome["states"]["toc"], "has-toc");

    // Shared chrome blocks are byte-identical between direct page and shell.
    assert_eq!(topbar(&direct), topbar(&shell));
    assert_eq!(gap_crumb(&direct), gap_crumb(&shell));
    assert_eq!(app_open(&direct), app_open(&shell));
    assert!(direct.contains("<div class=\"shell has-toc\" id=\"shell\">"));
    assert!(shell.contains("<div class=\"shell\" id=\"shell\">"));
    for attr in [
        "data-page",
        "data-current-path",
        "data-current-dir",
        "data-root-name",
        "data-root-prefix",
        "data-root-home",
        "data-multi-root",
        "data-nav-api",
    ] {
        assert_eq!(
            attr_value(&direct, attr),
            attr_value(&shell, attr),
            "shared body attribute {attr}"
        );
    }
    assert_eq!(attr_value(&shell, "data-page"), "doc");

    // Directory route: same shared builders, no title/TOC on either side.
    let (_, _, dir_direct) = get(app.clone(), "/", HeaderMap::new()).await;
    let (_, _, dir_shell) = get(app.clone(), "/", nav_headers()).await;
    assert_eq!(topbar(&dir_direct), topbar(&dir_shell));
    assert_eq!(gap_crumb(&dir_direct), gap_crumb(&dir_shell));
    assert_eq!(app_open(&dir_direct), app_open(&dir_shell));
    assert_eq!(attr_value(&dir_shell, "data-page"), "dir");
    assert_eq!(attr_value(&dir_shell, "data-current-dir"), "1");
    assert!(!dir_direct.contains("id=\"toc-rail\""));
    assert!(!dir_shell.contains("id=\"toc-rail\""));
}

#[tokio::test]
async fn multi_root_shell_keeps_chrome_contract_and_escapes_json() {
    let app = app(multi_state(&["docs", "copy"]));
    let (_, _, direct) = get(app.clone(), "/docs/home.md", HeaderMap::new()).await;
    let (_, _, shell) = get(app.clone(), "/docs/home.md", nav_headers()).await;
    for attr in [
        "data-page",
        "data-current-path",
        "data-current-dir",
        "data-root-name",
        "data-root-prefix",
        "data-root-home",
        "data-multi-root",
        "data-nav-api",
    ] {
        assert_eq!(
            attr_value(&direct, attr),
            attr_value(&shell, attr),
            "shared multi-root body attribute {attr}"
        );
    }
    assert_eq!(attr_value(&shell, "data-root-name"), "docs");
    assert_eq!(attr_value(&shell, "data-root-prefix"), "/docs/");
    assert_eq!(attr_value(&shell, "data-root-home"), "/docs/");
    assert_eq!(attr_value(&shell, "data-multi-root"), "1");
    assert_eq!(attr_value(&shell, "data-nav-api"), "/docs/_nav");
    assert_eq!(topbar(&direct), topbar(&shell));
    assert_eq!(gap_crumb(&direct), gap_crumb(&shell));
    assert!(topbar(&shell).contains("id=\"roots-back\""));
    let chrome: Value = json(&attr_value(&shell, "data-shell-chrome"));
    assert_eq!(chrome["selectors"]["main"], ".main");
    assert_eq!(
        attr_value(&shell, "data-error-islands"),
        "appearance nav totop scrollbar"
    );
    let template = between(
        &shell,
        "<template id=\"error-page-template\">",
        "</template>",
    );
    assert!(
        template.contains("href=\"/docs/\" data-history-back data-history-fallback=\"/docs/\""),
        "multi-root error fallback must return to the current root home: {template}"
    );
}

#[test]
fn client_shell_consumes_server_contracts_and_url_helpers() {
    // Stage 4A splits the shell entry into app-shell/{page,route,router,
    // highlight,state,types}.ts. Every module must keep sharing the chrome,
    // error-page and asset-url helpers instead of copying server markup/copy.
    let mut app_shell = read("web/src/shell/app-shell.ts");
    for module in ["page", "route", "router", "highlight", "state", "types"] {
        app_shell.push_str(&read(&format!("web/src/shell/app-shell/{module}.ts")));
    }
    for forbidden in [
        "ERROR_PAGE_ISLANDS",
        "页面加载失败，请稍后重试",
        "页面不存在",
        "请求无法处理",
        "data-error-page=\"1\"",
        "function setTopbarTitle",
        "document.querySelector<HTMLElement>('.topbar')",
        "document.querySelector<HTMLElement>('.main')",
        "document.querySelector<HTMLElement>('.content-card')",
        "link[href*=\"__mirador=asset\"]",
    ] {
        assert!(
            !app_shell.contains(forbidden),
            "app-shell modules must not keep a local copy: {forbidden}"
        );
    }
    let shell_entry = read("web/src/shell/app-shell.ts");
    for required in [
        "from './app-shell/router'",
        "from './app-shell/route'",
        "installRouter();",
        "loadRoute(location.href",
        "DATA_ATTRS.routeScene",
        "resolveLoadingScene",
    ] {
        assert!(
            shell_entry.contains(required),
            "app-shell.ts entry must delegate to the split shell modules: {required}"
        );
    }
    let page = read("web/src/shell/app-shell/page.ts");
    for required in [
        "from \"../chrome\"",
        "from \"../error-page\"",
        "errorPageContract()",
        "errorPageTitle(status, contract.titles)",
        "renderErrorPageBody(contract, title, message)",
        "shellChrome()",
        "chrome.selectors.main",
        "chrome.selectors.card",
        "setTopbarTitle(chrome, payload.topbarTitle)",
        "setCrumbs(chrome, payload.gapCrumb)",
        "setTocRail(chrome, payload.hasToc)",
        "queryDom<HTMLElement>(document, chrome.selectors.main)",
        "queryDom<HTMLElement>(document, chrome.selectors.card)",
    ] {
        assert!(
            page.contains(required),
            "app-shell/page.ts must use the shared contract/helper: {required}"
        );
    }
    let highlight = read("web/src/shell/app-shell/highlight.ts");
    for required in [
        "from \"../../ui/asset-url\"",
        "assetUrl('highlight.css', version)",
        "assetUrl('highlight.js', version)",
    ] {
        assert!(
            highlight.contains(required),
            "app-shell/highlight.ts must use the shared asset helper: {required}"
        );
    }
    let router = read("web/src/shell/app-shell/router.ts");
    for required in [
        "from \"../../ui/navigation-intent\"",
        "resolveAnchorIntent",
        "resolveFormIntent",
    ] {
        assert!(
            router.contains(required),
            "app-shell/router.ts must use the shared navigation intent helpers: {required}"
        );
    }

    let chrome = read("web/src/shell/chrome.ts");
    for forbidden in [
        "'.topbar'",
        "'.topbar-title'",
        "'.topbar-actions'",
        "'.app'",
        "'.gap-crumb'",
        "'.nav-panel'",
        "'#shell'",
        "'#toc-rail'",
        "'.main'",
        "'.content-card'",
        "'has-gap-crumb'",
        "'has-toc'",
    ] {
        assert!(
            !chrome.contains(forbidden),
            "chrome.ts must read {forbidden} from data-shell-chrome"
        );
    }
    for required in [
        "from '../contracts/dom'",
        "document.body.getAttribute(DATA_ATTRS.shellChrome)",
        "chrome.selectors.topbar",
        "chrome.selectors.title",
        "chrome.selectors.actions",
        "chrome.selectors.app",
        "chrome.selectors.crumbs",
        "chrome.selectors.nav",
        "chrome.selectors.shell",
        "chrome.selectors.toc",
        "chrome.states.gapCrumb",
        "chrome.states.toc",
        "chrome.create.title",
        "chrome.create.crumbs",
        "chrome.create.toc",
        "aria-label",
    ] {
        assert!(chrome.contains(required), "chrome.ts missing {required}");
    }

    let error_page = read("web/src/shell/error-page.ts");
    for forbidden in [
        "ERROR_PAGE_ISLANDS",
        "data-error-page",
        "页面不存在",
        "请求无法处理",
        "无法访问",
        "无法预览",
        "服务异常",
        "页面加载失败",
        "返回上一页",
        "返回首页",
    ] {
        assert!(
            !error_page.contains(forbidden),
            "error-page.ts must not keep a local copy: {forbidden}"
        );
    }
    for required in [
        "from '../contracts/dom'",
        "getElementById(\"error-page-template\")",
        "body.getAttribute(DATA_ATTRS.errorIslands)",
        "body.getAttribute(DATA_ATTRS.errorTitles)",
        "body.getAttribute(DATA_ATTRS.errorNetworkMessage)",
        "contract.template.content.cloneNode(true)",
        "errorPageTitle",
    ] {
        assert!(
            error_page.contains(required),
            "error-page.ts missing {required}"
        );
    }

    let asset = read("web/src/ui/asset-url.ts");
    for required in [
        "ASSET_PATH_PREFIX = \"/_assets/\"",
        "from \"../contracts/export-rules\"",
        "INTERNAL_QUERY = CONTRACT_INTERNAL_QUERY",
        "ASSET_MARKER = EXPORT_QUERY_MARKERS.asset",
        "INTERNAL_QUERY_MARKERS = CONTRACT_SHELL_EXCLUDED_MARKERS",
        "export function assetUrl",
        "export function assetVersion",
        "export function withInternalMarker",
        "export function isAssetPath",
        "from '../contracts/dom'",
        "document.body.getAttribute(DATA_ATTRS.assetVersion)",
    ] {
        assert!(asset.contains(required), "asset-url.ts missing {required}");
    }
    let app_shell = read("src/http/app_shell.rs");
    let export_rules = read("src/core/export_rules.rs");
    let export_contract = read("web/src/contracts/export-rules.json");
    assert!(
        export_rules.contains("shell_excluded_markers"),
        "export_rules.rs must read shellExcluded from the shared contract"
    );
    assert!(
        app_shell.contains("export_rules::shell_excluded_markers()")
            && app_shell.contains("query.contains_key(marker.as_str())"),
        "app_shell.rs must consume the shared shell-excluded markers"
    );
    for marker in ["__mirador", "download", "prepare", "token"] {
        assert!(
            export_contract.contains(&format!("\"{marker}\"")),
            "export-rules.json shellExcluded missing internal marker {marker}"
        );
    }
    let standalone = read("web/src/islands/export/standalone.ts");
    assert!(standalone.contains("assetUrl('tablelayout.js', assetVersion())"));
    assert!(!standalone.contains("tablelayout.js?__mirador=asset"));
    assert!(read("web/src/islands/export/fonts.ts").contains("fetch(assetUrl(name)"));
    let run = read("web/src/islands/export/run.ts");
    assert_eq!(run.matches("withInternalMarker(").count(), 2);
    assert!(!run.contains("searchParams.set('__mirador', 'offline')"));
    let nav = read("web/src/ui/navigation-intent.ts");
    assert!(nav.contains("isAssetPath(url.pathname)"));
    assert!(nav.contains("INTERNAL_QUERY_MARKERS.some"));
    assert!(nav.contains("DOWNLOAD_QUERY"));
    assert!(!nav.contains("url.pathname.startsWith(\"/_assets/\")"));
}

#[test]
fn island_runtime_root_and_singleton_semantics() {
    let runtime = read("web/src/shell/island-runtime.ts");
    for required in [
        "const MISSING_ROOT_MESSAGE = 'island root is missing';",
        "const SINGLETON_CLEANUP_MESSAGE = 'singleton islands must not return a cleanup';",
        "const root = island.root ? island.root() : document.body;",
        "this.report(name, new Error(MISSING_ROOT_MESSAGE));",
        "this.report(name, new Error(SINGLETON_CLEANUP_MESSAGE));",
    ] {
        assert!(
            runtime.contains(required),
            "island-runtime.ts missing {required}"
        );
    }
    assert!(
        !runtime.contains("?? document.body"),
        "missing roots must be skipped, never attached to document.body"
    );
    assert!(!runtime.contains("if (!island) continue;"));

    // Only document-lifetime islands may be singletons; roots returns a
    // tooltip cleanup and is managed like other page islands.
    let islands = read("web/src/islands.ts");
    let dom = read("web/src/contracts/dom.ts");
    assert!(
        islands.contains("from './contracts/dom'"),
        "islands.ts must consume the shared DOM contract registry"
    );
    assert!(
        islands.matches("DOM_SELECTORS.").count() >= 10
            && islands.matches("queryDom(").count() >= 10
            && islands.contains("DATA_ATTRS."),
        "islands.ts must resolve shared root selectors through DOM_SELECTORS/queryDom/DATA_ATTRS"
    );
    let roots_block = between(&islands, "  roots: {", "\n  },");
    assert!(
        !roots_block.contains("singleton: true"),
        "roots must not be a singleton because its cleanup is per-page"
    );
    assert_eq!(
        islands.matches("singleton: true").count(),
        3,
        "only appearance/dirzip/totop remain document singletons"
    );
    assert!(islands.contains("mountRoots"));
    let roots_island = read("web/src/islands/roots.ts");
    assert!(
        roots_island.contains("return () => {"),
        "roots still returns a cleanup"
    );

    // Root selectors stay in the registry (one per island), and every marker
    // must still exist in the server markup (a server rename turns into a
    // runtime missing-root diagnostic covered by _island-runtime.mjs).
    let mut server = String::new();
    read_rust_tree(&repo().join("src"), &mut server);
    assert_eq!(
        islands.matches("root: () =>").count(),
        18,
        "every registered island declares its mount root"
    );
    for token in [
        "appearance-toggle",
        "nav-toggle",
        "island-head",
        "more-menu",
        "dir-row",
        "toc-rail",
        "markdown-body",
        "source-wrap",
        "content-card",
        "archive-unlock-dialog",
        "settings-page",
        "export-png",
        "export-html",
        "data-roots-grid",
        "data-totop",
    ] {
        assert!(
            islands.contains(token) || dom.contains(token),
            "island root selector marker {token} missing from islands.ts and contracts/dom.ts"
        );
        assert!(
            server.contains(token),
            "server markup no longer exposes {token}"
        );
    }

    // Document teardown releases page-level listeners; bfcache restores keep
    // the live document intact.
    let app = read("web/src/app.ts");
    assert!(app.contains("if (!event.persisted) runtime.cleanupPage();"));
}

#[test]
fn standalone_boot_skips_shell_infrastructure() {
    let app = read("web/src/app.ts");
    let standalone = between(
        &app,
        "function bootStandalone(runtime: IslandRuntime): void {",
        "\n}\n",
    );
    assert!(standalone.contains("installNavigationLoading();"));
    assert!(standalone.contains("initRipple();"));
    assert!(standalone.contains("runtime.mountManifest"));
    assert!(
        !standalone.contains("installTableLayout()"),
        "standalone pages have no Markdown tables"
    );
    assert!(
        !standalone.contains("initHistoryBack()"),
        "standalone pages have no history-back links"
    );
    let legacy = between(
        &app,
        "function bootLegacy(runtime: IslandRuntime): void {",
        "\n}\n",
    );
    for required in [
        "installNavigationLoading();",
        "installTableLayout();",
        "initRipple();",
        "initHistoryBack();",
        "runtime.mountManifest",
    ] {
        assert!(legacy.contains(required), "legacy boot missing {required}");
    }
    assert_eq!(standalone.matches("runtime.mountManifest").count(), 1);
    assert_eq!(app.matches("bootStandalone(runtime);").count(), 2);
    assert_eq!(app.matches("bootLegacy(runtime);").count(), 1);
}

#[test]
fn export_defaults_and_highlight_threshold_match_server() {
    // Server defaults and the live-page data attributes are authoritative; the
    // client fallbacks only cover offline/embedded documents that carry no
    // export button. Both languages derive from web/src/contracts/export-rules.json;
    // the Rust contract consumer and live-page data attributes are locked here.
    let contract = read("web/src/contracts/export-rules.json");
    for required in [
        "\"maxBytes\": 52428800",
        "\"maxPages\": 200",
        "\"maxDepth\": 16",
        "\"highlightSkipChars\": 262144",
    ] {
        assert!(
            contract.contains(required),
            "export-rules.json missing {required}"
        );
    }
    let rules = read("src/core/export_rules.rs");
    for required in [
        "include_str!(\"../../web/src/contracts/export-rules.json\")",
        "export_default_max_bytes",
        "export_default_max_pages",
        "export_default_max_depth",
        "highlight_skip_chars",
    ] {
        assert!(
            rules.contains(required),
            "export_rules.rs missing {required}"
        );
    }
    let content = read("src/http/content.rs");
    for required in [
        ".data(\"export-max-bytes\", state.export_max_bytes().to_string())",
        ".data(\"export-max-pages\", state.export_max_pages().to_string())",
        ".data(\"export-max-depth\", state.export_max_depth().to_string())",
    ] {
        assert!(content.contains(required), "content.rs missing {required}");
    }
    let base = read("web/src/islands/export/base.ts");
    for required in [
        "export const DEFAULT_EXPORT_MAX_BYTES = EXPORT_DEFAULTS.maxBytes;",
        "export const DEFAULT_EXPORT_MAX_PAGES = EXPORT_DEFAULTS.maxPages;",
        "export const DEFAULT_EXPORT_MAX_DEPTH = EXPORT_DEFAULTS.maxDepth;",
        "from '../../contracts/dom'",
        "getAttribute(DATA_ATTRS.exportMaxBytes)",
        "getAttribute(DATA_ATTRS.exportMaxPages)",
        "getAttribute(DATA_ATTRS.exportMaxDepth)",
    ] {
        assert!(base.contains(required), "export/base.ts missing {required}");
    }
    let limits = read("web/src/ui/limits.ts");
    assert!(
        limits.contains(
            "import { HIGHLIGHT_SKIP_CHARS as CONTRACT_HIGHLIGHT_SKIP_CHARS } from \"../contracts/export-rules\";"
        ) && limits.contains("export const HIGHLIGHT_SKIP_CHARS = CONTRACT_HIGHLIGHT_SKIP_CHARS;"),
        "limits.ts must derive the shared highlight-skip threshold from the contract"
    );
    for file in [
        "web/src/islands/export/code-blocks.ts",
        "web/src/islands/export/resources.ts",
    ] {
        let source = read(file);
        assert!(
            source.contains("HIGHLIGHT_SKIP_CHARS"),
            "{file} must use the shared highlight-skip threshold"
        );
        assert!(
            !source.contains("256 * 1024"),
            "{file} must not keep a private 256K copy"
        );
    }
}

#[test]
fn roots_validation_shares_client_module_and_matches_server() {
    let ts = read("web/src/roots-validation.ts");
    let rs = read("src/core/roots.rs");
    for text in [
        "MAX_ROOT_NAME_CHARS = 24",
        "\"_assets\"",
        "\"_format\"",
        "\"_nav\"",
        "\"_archive\"",
        "\"_search\"",
        "根名不能为空。",
        "根名不能是 . 或 ..。",
        "根名不能超过 24 个字符。",
        "根名不能包含 /、\\\\、: 或控制字符。",
        "根名只能包含中文、字母、数字、空格与 - _ .。",
        "是保留名称，请换一个名称。",
        "根目录不能为空",
    ] {
        assert!(ts.contains(text), "roots-validation.ts missing {text}");
    }
    for text in [
        "MAX_ROOT_NAME_CHARS: usize = 24",
        "RESERVED_ROOT_NAMES: [&str; 5] = [\"_assets\", \"_format\", \"_nav\", \"_archive\", \"_search\"]",
        "\"根名不能为空。\"",
        "\"根名不能是 . 或 ..。\"",
        "\"根名不能超过 24 个字符。\"",
        "\"根名不能包含 /、\\\\、: 或控制字符。\"",
        "\"根名只能包含中文、字母、数字、空格与 - _ .。\"",
        "是保留名称，请换一个名称。",
    ] {
        assert!(rs.contains(text), "roots.rs missing {text}");
    }
    // The settings editor consumes the shared module instead of mirroring the
    // rules locally; the server stays authoritative.
    let editor = read("web/src/islands/settings-roots.ts");
    assert!(editor.contains("from \"../roots-validation\""));
    assert!(!editor.contains("const MAX_ROOT_NAME_CHARS"));
    assert!(!editor.contains("const RESERVED_ROOT_NAMES"));
    assert!(!editor.contains("根名不能为空。"));
    assert!(!editor.contains("根名不能超过 24 个字符。"));
}
