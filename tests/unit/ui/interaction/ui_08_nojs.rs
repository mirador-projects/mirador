//! UI-08: no-JS baseline, blocked app.js intermediate state and CSP boundary.

use axum::Router;
use axum::body::Body;
use axum::body::to_bytes;
use axum::http::{HeaderMap, Method, Request, StatusCode};
use mirador::assets::app_css;
use mirador::server::{AppState, app};
use mirador::theme::theme_boot_script;
use tower::ServiceExt;

fn fixture_root(id: &str) -> std::path::PathBuf {
    std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/ui/interaction")
        .join(id)
        .join("root")
}

fn state(root: &std::path::Path) -> AppState {
    AppState::new(
        std::fs::canonicalize(root).unwrap(),
        false,
        20 * 1024 * 1024,
    )
}

async fn send(app: Router, request: Request<Body>) -> (StatusCode, HeaderMap, String) {
    let response = app.oneshot(request).await.unwrap();
    let status = response.status();
    let headers = response.headers().clone();
    let body = to_bytes(response.into_body(), 20_000_000).await.unwrap();
    (status, headers, String::from_utf8_lossy(&body).into_owned())
}

async fn get(app: Router, uri: &str) -> (StatusCode, HeaderMap, String) {
    let request = Request::builder()
        .method(Method::GET)
        .uri(uri)
        .body(Body::empty())
        .unwrap();
    send(app, request).await
}

async fn fresh_nojs_pages(app: Router) -> Vec<(StatusCode, HeaderMap, String)> {
    let mut pages = Vec::new();
    for uri in ["/doc.md", "/code.rs", "/", "/missing-page"] {
        pages.push(get(app.clone(), uri).await);
    }
    pages
}

#[test]
fn no_js_css_hides_dead_controls_and_flattens_help() {
    let css = app_css();
    for needle in [
        "html.no-js .appearance-toggle,html.no-js .instance-toggle,html.no-js .instance-pop,html.no-js .toc-rail,html.no-js .toc-inline,html.no-js .search-pop{display:none!important}",
        "html.no-js .export-action{display:none!important}",
        "html.no-js .nav-toggle,html.no-js .nav-panel,html.no-js .nav-scrim{display:none!important}",
        "html.no-js .dir-sort{margin:0;padding:0;pointer-events:none;cursor:default}",
        "html.no-js .sort-mark{display:none}",
        "html.no-js .shell.has-toc,html.no-js .shell.has-toc.no-toc{grid-template-columns:minmax(0,1fr)}",
        "html.no-js .field-help-trigger{display:none}",
        "html.no-js .field-help{display:block;width:auto;max-width:none",
        "html.no-js .field-help__scroll{max-height:none;overflow:visible;padding:12px}",
    ] {
        assert!(css.contains(needle), "missing no-JS CSS rule: {needle}");
    }
}

#[test]
fn boot_script_switches_to_js_class_and_feeds_the_nonce_csp() {
    let script = theme_boot_script("nonce-abc");
    assert!(script.contains("<script nonce=\"nonce-abc\">"), "{script}");
    assert!(script.contains("d.classList.remove('no-js')"), "{script}");
    assert!(script.contains("d.classList.add('js')"), "{script}");
    assert!(
        script.contains("localStorage.getItem('mirador-theme')"),
        "{script}"
    );
    assert!(script.contains("d.dataset.palette"), "{script}");
    assert!(
        !script.contains("http://") && !script.contains("https://"),
        "boot script must stay inline"
    );
}

#[tokio::test]
async fn pages_start_as_no_js_and_reference_the_inline_script_with_csp_nonce() {
    let app = app(state(&fixture_root("UI-08")));
    let (status, headers, html) = get(app, "/doc.md").await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        html.contains("<html lang=\"zh-CN\" class=\"no-js\""),
        "{html}"
    );
    let csp = headers
        .get("content-security-policy")
        .and_then(|value| value.to_str().ok())
        .unwrap_or("");
    let nonce = csp
        .split("script-src 'nonce-")
        .nth(1)
        .and_then(|rest| rest.split('\'').next())
        .unwrap_or_else(|| panic!("CSP script nonce missing: {csp}"));
    let script_src = csp
        .split("script-src ")
        .nth(1)
        .and_then(|rest| rest.split(';').next())
        .unwrap_or("");
    assert!(
        !script_src.contains("'self'") && !script_src.contains("'unsafe-inline'"),
        "script-src must stay nonce-only: {csp}"
    );
    assert!(
        html.contains(&format!(
            "<script nonce=\"{nonce}\">(function(){{var d=document.documentElement;"
        )),
        "{html}"
    );
    assert!(
        html.contains(&format!(
            "<script nonce=\"{nonce}\" src=\"/_assets/app.js?__mirador=asset&v="
        )),
        "{html}"
    );
    let inline_at = html
        .find(&format!("<script nonce=\"{nonce}\">(function()"))
        .unwrap();
    let app_at = html.find("/_assets/app.js?__mirador=asset&v=").unwrap();
    assert!(
        inline_at < app_at,
        "theme boot script must run before app.js"
    );
    assert!(
        !html.contains("loading-overlay"),
        "no loading overlay markup is server-rendered: {html}"
    );
    assert!(
        !html.contains("md-ripple"),
        "no ripple element is server-rendered"
    );
}

#[tokio::test]
async fn server_rendered_fallbacks_stay_usable_without_js() {
    let app = app(state(&fixture_root("UI-08")));
    let pages = fresh_nojs_pages(app.clone()).await;
    let (doc_status, _, doc) = &pages[0];
    assert_eq!(*doc_status, StatusCode::OK);
    assert!(
        doc.contains("data-heading-content=\"无脚本文档\"")
            && doc.contains("正文段落，在禁用脚本时仍然可以阅读。"),
        "{doc}"
    );
    assert!(
        doc.contains("<a class=\"zoom\" href=\"/pic.png\"><img src=\"/pic.png\""),
        "image link must degrade to the original file: {doc}"
    );
    assert!(
        doc.contains("data-heading-content=\"小节\""),
        "document headings are server-rendered for the no-JS TOC"
    );
    assert!(
        doc.contains("<details class=\"toc\"><summary>本页目录</summary>"),
        "{doc}"
    );

    let (source_status, _, source) = &pages[1];
    assert_eq!(*source_status, StatusCode::OK);
    assert!(source.contains("hello from no-js fixture"), "{source}");
    assert!(source.contains("class=\"source-wrap\""), "{source}");
    assert!(
        source.contains("id=\"copy-file\""),
        "copy button stays in server markup: {source}"
    );
    assert!(
        source.contains("id=\"find-open\""),
        "find button stays in server markup: {source}"
    );

    let (dir_status, _, dir) = &pages[2];
    assert_eq!(*dir_status, StatusCode::OK);
    assert!(
        dir.contains("<a class=\"nm\" href=\"/doc.md\" title=\"doc.md\""),
        "{dir}"
    );
    assert!(
        dir.contains("<a class=\"nm\" href=\"/sub/\" title=\"sub\""),
        "{dir}"
    );
    assert!(
        dir.contains("<a href=\"/\" data-loading-scene=\"generic\">root</a>"),
        "{dir}"
    );

    let (error_status, _, error) = &pages[3];
    assert_eq!(*error_status, StatusCode::NOT_FOUND);
    assert!(error.contains("<h1>页面不存在</h1>"), "{error}");
    assert!(
        error.contains("data-history-back data-history-fallback=\"/\""),
        "error page keeps a real home link: {error}"
    );
    assert!(
        error.contains("<span>返回上一页</span>") && error.contains("<span>返回首页</span>"),
        "{error}"
    );
}

#[tokio::test]
async fn search_page_native_form_and_continue_link_work_without_js() {
    let dir = tempfile::tempdir().unwrap();
    for index in 0..45 {
        std::fs::write(
            dir.path().join(format!("needle-{index:02}.md")),
            format!("# needle {index}\n\nneedle content {index}\n"),
        )
        .unwrap();
    }
    let app = app(state(dir.path()));
    let (status, _, html) = get(app, "/search?__mirador=search&q=needle").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("<form class=\"search-page-form\" action=\"/search\" method=\"get\" role=\"search\" data-loading-scene=\"search\">"), "{html}");
    assert!(
        html.contains("<input type=\"hidden\" name=\"__mirador\" value=\"search\">"),
        "{html}"
    );
    assert!(html.contains("data-search-state=\"partial\""), "{html}");
    assert!(html.contains("data-search-exact=\"0\""), "{html}");
    assert!(
        html.contains("已显示 40 个文件") && html.contains("已显示 120 条结果"),
        "{html}"
    );
    assert!(
        html.contains(
            "class=\"action search-more\" href=\"/search?__mirador=search&amp;q=needle&amp;cursor="
        ),
        "{html}"
    );
    let more = html.split("class=\"action search-more\"").nth(1).unwrap();
    assert!(
        !more[..more.find('>').unwrap()].contains("data-loading"),
        "continue-search is a real <a> without JS wiring"
    );
}

#[tokio::test]
async fn encrypted_archive_prompt_is_a_native_open_dialog_with_a_plain_post_form() {
    let app = app(state(&fixture_root("UI-08")));
    let (status, _, html) = get(app.clone(), "/encrypted.zip/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains("<dialog class=\"archive-lock-dialog\" id=\"archive-unlock-dialog\" aria-modal=\"true\" aria-labelledby=\"archive-unlock-title\" open data-archive-unlock=\"1\""), "{html}");
    assert!(html.contains("<form class=\"archive-lock-form\" id=\"archive-unlock-form\" method=\"post\" action=\"/_archive?__mirador=archive\">"), "{html}");
    assert!(html.contains("<input class=\"archive-lock-input\" id=\"archive-unlock-password\" name=\"password\" type=\"password\""), "{html}");
    assert!(
        html.contains("aria-required=\"true\" aria-describedby=\"archive-unlock-error\" autofocus"),
        "{html}"
    );
    assert!(
        html.contains(
            "<p class=\"archive-lock-error\" id=\"archive-unlock-error\" role=\"alert\" hidden></p>"
        ),
        "{html}"
    );
    assert!(
        html.contains("id=\"archive-unlock-cancel\" href=\"/\""),
        "{html}"
    );
    assert!(
        !html.contains("class=\"dir-row\""),
        "no entries are rendered before unlocking"
    );
    assert!(
        !html.contains("secret payload"),
        "no archive content leaks before unlocking"
    );

    let form = "path=encrypted.zip%2F&query=&password=wrong";
    let request = Request::builder()
        .method(Method::POST)
        .uri("/_archive?__mirador=archive")
        .header("content-type", "application/x-www-form-urlencoded")
        .header("accept", "text/html")
        .header("sec-fetch-mode", "navigate")
        .header("sec-fetch-dest", "document")
        .body(Body::from(form))
        .unwrap();
    let (status, _, wrong) = send(app, request).await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        wrong.contains("id=\"archive-unlock-dialog\""),
        "the same dialog is re-rendered: {wrong}"
    );
    assert!(wrong.contains("open data-archive-unlock=\"1\""), "{wrong}");
    assert!(
        wrong.contains("role=\"alert\">密码不正确"),
        "the error stays inside the dialog: {wrong}"
    );
    assert!(
        !wrong.contains("class=\"dir-row\""),
        "wrong password exposes no entries"
    );
    assert!(
        !wrong.contains("secret payload"),
        "wrong password leaks no content"
    );
}
