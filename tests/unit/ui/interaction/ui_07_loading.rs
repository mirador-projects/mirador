//! UI-07: loading overlay markup, scenes, lifecycle constants and CSS.

use axum::Router;
use axum::body::Body;
use axum::body::to_bytes;
use axum::http::{HeaderMap, Method, Request, StatusCode};
use mirador::assets::app_css;
use mirador::server::{AppState, app};
use tower::ServiceExt;

const LOADING_TS: &str = include_str!("../../../../web/src/ui/loading.ts");
const SCENES_TS: &str = include_str!("../../../../web/src/ui/loading-scenes.ts");
const LOADING_CSS: &str = include_str!("../../../../web/src/styles/loading.css");
const DIRZIP_TS: &str = include_str!("../../../../web/src/islands/dirzip.ts");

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

async fn get(app: Router, uri: &str) -> (StatusCode, HeaderMap, String) {
    let request = Request::builder()
        .method(Method::GET)
        .uri(uri)
        .body(Body::empty())
        .unwrap();
    let response = app.oneshot(request).await.unwrap();
    let status = response.status();
    let headers = response.headers().clone();
    let body = to_bytes(response.into_body(), 20_000_000).await.unwrap();
    (status, headers, String::from_utf8_lossy(&body).into_owned())
}

#[test]
fn navigation_loading_constants_and_whitelist_are_stable() {
    assert!(LOADING_TS.contains("const NAVIGATION_DELAY = 180;"));
    assert!(LOADING_TS.contains("const NAVIGATION_TIMEOUT = 15000;"));
    // Folder zip runs the real timeout branch at test speed; pin the real value.
    assert!(DIRZIP_TS.contains("const ZIP_TIMEOUT = 120000;"));
    for message in [
        "正在解压…",
        "正在搜索…",
        "正在格式化…",
        "正在导出…",
        "正在加载…",
    ] {
        assert!(
            LOADING_TS.contains(message),
            "missing navigation copy: {message}"
        );
    }
    for exclusion in [
        "anchor.hasAttribute('download')",
        "anchor.hasAttribute('data-no-loading')",
        "anchor.matches('a[data-zip], a.search-more')",
        "url.searchParams.has('download')",
        "samePageTarget(url)",
        "targetAttr !== '_self'",
        "url.origin !== window.location.origin",
        "formtarget",
        "method !== 'get' && method !== 'post'",
    ] {
        assert!(
            LOADING_TS.contains(exclusion),
            "missing navigation-loading rule: {exclusion}"
        );
    }
    assert!(LOADING_TS.contains("document.addEventListener('click', onClickCapture, true)"));
    assert!(LOADING_TS.contains("document.addEventListener('submit', onSubmitCapture, true)"));
    assert!(LOADING_TS.contains("window.addEventListener('pagehide', clearNavigationLoading)"));
    assert!(LOADING_TS.contains("window.addEventListener('pageshow', clearNavigationLoading)"));
}

#[test]
fn loading_scenes_cover_six_inline_svg_frames_and_error_stage() {
    for scene in [
        "extract", "format", "search", "preview", "export", "generic",
    ] {
        assert!(
            SCENES_TS.contains(&format!("  {scene}: `")),
            "missing scene {scene}"
        );
    }
    assert!(SCENES_TS.contains("export const LOADING_SCENES: readonly LoadingScene[]"));
    assert!(SCENES_TS.contains("LOADING_ERROR_ICON"));
    assert!(SCENES_TS.contains("data-icon=\"error\""));
    assert!(SCENES_TS.contains("export function loadingSceneSvg"));
    assert!(SCENES_TS.contains("export function isLoadingScene"));
    assert!(SCENES_TS.contains("viewBox=\"0 0 48 48\""));
    assert!(
        !SCENES_TS.contains("<script"),
        "scenes must stay static inline SVG"
    );
    assert!(
        !SCENES_TS.contains("https://"),
        "scenes must not reference external resources"
    );
    // The unified controller exposes one overlay with status/progress/cancel roles.
    for needle in [
        "root.className = 'loading-overlay'",
        "root.dataset.loadingOverlay = '1'",
        "card.setAttribute('role', 'status')",
        "card.setAttribute('aria-live', 'polite')",
        "progress.setAttribute('role', 'progressbar')",
        "progress.setAttribute('aria-valuemin', '0')",
        "progress.setAttribute('aria-valuemax', '100')",
        "cancel.className = 'action loading-cancel'",
        "id: 'loading-overlay'",
        "dismissOnOutside: false",
        "export function showLoading",
        "export function installNavigationLoading",
    ] {
        assert!(
            LOADING_TS.contains(needle),
            "missing loading controller contract: {needle}"
        );
    }
}

#[test]
fn loading_css_keeps_static_reduced_motion_frame_and_hides_on_print() {
    for needle in [
        "animation: loading-overlay-in 160ms ease-out",
        "animation: loading-card-in 180ms cubic-bezier",
        ".loading-overlay[data-tone=\"error\"] .loading-message",
        ".loading-overlay[data-dock=\"bottom\"]",
        "@keyframes loading-overlay-in",
        "@keyframes loading-card-in",
        "@media (prefers-reduced-motion: reduce)",
        "animation: none !important",
        "@media print",
        ".loading-overlay { display: none !important; }",
    ] {
        assert!(
            LOADING_CSS.contains(needle),
            "missing loading CSS: {needle}"
        );
    }
    let css = app_css();
    assert!(
        css.contains(".loading-overlay{position:fixed;inset:0;z-index:210"),
        "overlay base missing"
    );
    assert!(
        css.contains("@media(prefers-reduced-motion:reduce){.loading-overlay,.loading-overlay *{animation:none!important;transition:none!important}"),
        "reduced-motion loading rule missing"
    );
    assert!(
        css.contains("@media print{.loading-overlay{display:none!important}"),
        "print loading rule missing"
    );
}

#[tokio::test]
async fn server_marks_navigations_forms_rows_and_archives() {
    let app = app(state(&fixture_root("UI-07")));
    // Document: brand + source + search form carry scenes; download buttons do not.
    let (_, _, doc) = get(app.clone(), "/doc.md").await;
    assert!(
        doc.contains("href=\"/\" aria-label=\"返回首页\" data-loading-scene=\"generic\""),
        "{doc}"
    );
    assert!(
        doc.contains("<a class=\"action\" href=\"/doc.md?raw=1\" data-loading-scene=\"preview\" data-tip=\"源码\" aria-label=\"源码\">"),
        "{doc}"
    );
    assert!(doc.contains("id=\"search-form\" action=\"/search\" method=\"get\" role=\"search\" data-loading-scene=\"search\""), "{doc}");
    assert!(
        doc.contains("href=\"/doc.md?download=1\" data-tip=\"下载\""),
        "{doc}"
    );
    assert!(!doc.contains("id=\"export-png\" data-loading"), "{doc}");
    // Directory: preview files, generic folders and no scene on downloads.
    let (_, _, dir) = get(app.clone(), "/").await;
    assert!(dir.contains("<a class=\"nm\" href=\"/doc.md\" title=\"doc.md\" data-loading-scene=\"preview\">doc.md</a>"), "{dir}");
    assert!(dir.contains("<a class=\"nm\" href=\"/folder/\" title=\"folder\" data-loading-scene=\"generic\">folder</a>"), "{dir}");
    assert!(
        dir.contains("href=\"/doc.md?download=1\" data-tip=\"下载\""),
        "{dir}"
    );
    assert!(dir.contains("href=\"/folder/?download=zip\" aria-label=\"打包下载 folder\" data-tip=\"下载\" data-zip=\"1\""), "{dir}");
    assert!(
        !dir.contains("data-loading-scene=\"generic\" aria-label=\"打包下载"),
        "{dir}"
    );
    // Archive entries use the extract scene for every previewable row.
    let (_, _, archive) = get(app.clone(), "/sample.zip/docs/").await;
    for name in ["a.md", "page.html", "pic.png", "style.css"] {
        assert!(
            archive.contains(&format!("data-loading-scene=\"extract\">{name}</a>")),
            "missing extract scene for {name}: {archive}"
        );
    }
    // Search page: marked result rows and forms; continue-search link stays unmarked.
    let (_, _, search) = get(app, "/search?__mirador=search&q=关键词内容").await;
    assert!(search.contains("class=\"search-page-form\" action=\"/search\" method=\"get\" role=\"search\" data-loading-scene=\"search\""), "{search}");
    assert!(
        search.contains("class=\"result-head\" href=\"/doc.md\" data-loading-scene=\"preview\""),
        "{search}"
    );
    assert!(
        search.contains("data-loading-scene=\"preview\" aria-label=\"打开 doc.md 第"),
        "{search}"
    );

    // Continue-search link never carries a loading marker even when batches remain.
    let dir = tempfile::tempdir().unwrap();
    for index in 0..45 {
        std::fs::write(
            dir.path().join(format!("needle-{index:02}.md")),
            format!("# needle {index}\n\nneedle content {index}\n"),
        )
        .unwrap();
    }
    let batch_app = app_search_state(dir.path());
    let (_, _, more) = get(batch_app, "/search?__mirador=search&q=needle").await;
    assert!(more.contains("data-search-state=\"partial\""), "{more}");
    assert!(
        more.contains(
            "class=\"action search-more\" href=\"/search?__mirador=search&amp;q=needle&amp;cursor="
        ),
        "{more}"
    );
    let more_anchor = more.split("class=\"action search-more\"").nth(1).unwrap();
    let tag_end = more_anchor.find('>').unwrap();
    assert!(
        !more_anchor[..tag_end].contains("data-loading"),
        "continue-search must stay inline: {}",
        &more_anchor[..tag_end]
    );
}

fn app_search_state(root: &std::path::Path) -> Router {
    app(state(root))
}

#[tokio::test]
async fn error_and_empty_state_links_carry_navigation_scenes() {
    let router = app(state(&fixture_root("UI-07")));
    let (status, _, missing) = get(router, "/missing-page").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert!(
        missing.contains(
            "data-history-back data-history-fallback=\"/\" data-loading-scene=\"generic\""
        ),
        "{missing}"
    );
    assert!(
        missing.contains("href=\"/\" data-loading-scene=\"generic\">"),
        "{missing}"
    );

    // Empty states: parent link generic, root parent none; archive empty uses extract.
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(dir.path().join("empty/deep")).unwrap();
    std::fs::create_dir_all(dir.path().join("shallow-empty")).unwrap();
    let empty_app = app(state(dir.path()));
    let (_, _, deep) = get(empty_app.clone(), "/empty/deep/").await;
    assert!(
        deep.contains("data-empty-action=\"parent\" data-loading-scene=\"generic\""),
        "{deep}"
    );
    assert!(
        deep.contains("data-empty-action=\"home\" data-loading-scene=\"generic\""),
        "{deep}"
    );
    let (_, _, shallow) = get(empty_app, "/shallow-empty/").await;
    assert!(
        shallow.contains("data-empty-action=\"parent\" data-loading-scene=\"generic\""),
        "{shallow}"
    );
    assert!(!shallow.contains("data-empty-action=\"home\""), "{shallow}");
}
