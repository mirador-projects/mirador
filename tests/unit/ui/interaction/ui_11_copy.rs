//! UI-11: copy and information architecture across pages, overlays and settings.

use axum::Router;
use axum::body::Body;
use axum::body::to_bytes;
use axum::http::{HeaderMap, Method, Request, StatusCode};
use mirador::server::{AppState, app};
use tower::ServiceExt;

const PAGE_FORM_RS: &str = include_str!("../../../../src/server/settings_ui/page_form.rs");
const GLOBAL_RS: &str = include_str!("../../../../src/server/settings_ui/global.rs");
const DIRZIP_TS: &str = include_str!("../../../../web/src/islands/dirzip.ts");
const EXPORT_CONFIRM_TS: &str = include_str!("../../../../web/src/islands/export/confirm.ts");
const EXPORT_RUN_TS: &str = include_str!("../../../../web/src/islands/export/run.ts");
const FILETOOLS_TS: &str = include_str!("../../../../web/src/islands/filetools.ts");
const SETTINGS_HELP_RS: &str = include_str!("../../../../src/server/settings_help.rs");

fn fixture_root(id: &str) -> std::path::PathBuf {
    std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/ui/interaction")
        .join(id)
        .join("root")
}

fn state(root: &std::path::Path) -> AppState {
    AppState::new(std::fs::canonicalize(root).unwrap(), 20 * 1024 * 1024)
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

fn title(html: &str) -> &str {
    let start = html.find("<title>").unwrap() + "<title>".len();
    let end = html[start..].find("</title>").unwrap() + start;
    &html[start..end]
}

fn assert_clean_main_copy(html: &str, label: &str) {
    for forbidden in [
        "命中",
        "真实编码",
        "mirador settings-link",
        "mirador run",
        "settings-link",
        "此目录尚未受信任",
        "仍要打开吗？",
        "信任模式",
        "安全模式",
        "安全级别",
    ] {
        assert!(
            !html.contains(forbidden),
            "{label} must not contain {forbidden:?}"
        );
    }
}

#[tokio::test]
async fn titles_language_and_page_copy_are_stable() {
    let app = app(state(&fixture_root("UI-11")));
    let pages = [
        (
            "/doc.md",
            "doc.md · mirador",
            "data-heading-content=\"文案文档\"",
        ),
        ("/src.rs", "src.rs · 源码 · mirador", "文案源码页"),
        ("/", "root · mirador", "data-page=\"dir\""),
        (
            "/missing-page",
            "页面不存在 · mirador",
            "<h1>页面不存在</h1>",
        ),
    ];
    for (uri, expected_title, needle) in pages {
        let (status, _, html) = get(app.clone(), uri).await;
        assert!(
            status == StatusCode::OK || status == StatusCode::NOT_FOUND,
            "{uri}: {status}"
        );
        assert_eq!(title(&html), expected_title, "{uri}");
        assert!(html.contains("<html lang=\"zh-CN\""), "{uri}");
        assert!(html.contains(needle), "{uri} missing {needle}");
        assert_clean_main_copy(&html, uri);
        assert!(
            !html.contains("data-islands=\"settings\""),
            "{uri} must not mount settings island"
        );
    }
    // Document metadata labels encoding honestly as 检测编码.
    let (_, _, doc) = get(app.clone(), "/doc.md").await;
    assert!(
        doc.contains("title=\"检测编码：UTF-8\">UTF-8</span>") || doc.contains("检测编码：UTF-8"),
        "{doc}"
    );
    let mut meta = 0usize;
    let mut cursor = 0usize;
    while let Some(index) = doc[cursor..].find("class=\"island-meta-item") {
        cursor += index + "class=\"island-meta-item".len();
        meta += 1;
    }
    assert_eq!(meta, 5, "document meta keeps exactly five chips");
    // Source page keeps its fixed action labels and no missing-formatter notice.
    let (_, _, source) = get(app.clone(), "/src.rs").await;
    assert!(source.contains("aria-label=\"在文件中搜索\""), "{source}");
    assert!(source.contains("id=\"find-open\""), "{source}");
    assert!(source.contains("aria-label=\"复制全文\""), "{source}");
    assert!(!source.contains("无内置格式化器"), "{source}");
}

#[tokio::test]
async fn error_title_mapping_for_reachable_statuses() {
    let router = app(state(&fixture_root("UI-11")));
    let (status, _, missing) = get(router.clone(), "/missing-page").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(title(&missing), "页面不存在 · mirador");
    assert!(missing.contains("<h1>页面不存在</h1>"));

    let post = Request::builder()
        .method(Method::POST)
        .uri("/")
        .header("accept", "text/html")
        .body(Body::empty())
        .unwrap();
    let (status, _, method) = send(router, post).await;
    assert_eq!(status, StatusCode::METHOD_NOT_ALLOWED);
    assert_eq!(title(&method), "请求无法处理 · mirador");
    assert!(method.contains("<h1>请求无法处理</h1>"));

    // 403 comes from escaping the root; folder zip is unconditionally allowed.
    let (status, _, forbidden) = get(
        app(state(&fixture_root("UI-11"))),
        "/..%2F..%2Fetc%2Fpasswd",
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(title(&forbidden), "无法访问 · mirador");
    assert!(forbidden.contains("<h1>无法访问</h1>"));
    assert!(forbidden.contains("<div class=\"error-icon\">"));
    assert!(
        !forbidden.contains("trust-"),
        "trust markup must be gone: {forbidden}"
    );
    assert!(forbidden.contains("返回上一页") && forbidden.contains("返回首页"));
}

#[tokio::test]
async fn empty_state_four_variants_keep_exact_copy() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    std::fs::create_dir_all(root.join("shallow-empty")).unwrap();
    std::fs::create_dir_all(root.join("empty/deep")).unwrap();
    // The filtered state now only comes from entries whose metadata cannot be
    // read; a mode-0444 directory lists names but cannot stat its children.
    #[cfg(unix)]
    let filtered_dir = {
        use std::os::unix::fs::PermissionsExt;
        let filtered = root.join("filtered");
        std::fs::create_dir_all(&filtered).unwrap();
        std::fs::write(filtered.join("keep.md"), "# hidden\n").unwrap();
        std::fs::set_permissions(&filtered, std::fs::Permissions::from_mode(0o444)).unwrap();
        filtered
    };
    let router = app(state(root));
    let (_, _, shallow) = get(router.clone(), "/shallow-empty/").await;
    assert!(
        shallow.contains("data-empty-state=\"shallow\""),
        "{shallow}"
    );
    assert!(
        shallow.contains("<h1 id=\"empty-title\">此目录为空</h1>"),
        "{shallow}"
    );
    assert!(
        shallow.contains("<p class=\"empty-desc\">暂无文件或子目录。</p>"),
        "{shallow}"
    );
    assert!(
        shallow.contains("data-empty-action=\"parent\"")
            && !shallow.contains("data-empty-action=\"home\""),
        "{shallow}"
    );
    let (_, _, deep) = get(router.clone(), "/empty/deep/").await;
    assert!(deep.contains("data-empty-state=\"deep\""), "{deep}");
    assert!(
        deep.contains("<h1 id=\"empty-title\">此目录为空</h1>"),
        "{deep}"
    );
    assert!(
        deep.contains("<p class=\"empty-desc\">暂无文件或子目录。</p>"),
        "{deep}"
    );
    assert!(
        deep.contains("data-empty-action=\"parent\"")
            && deep.contains("data-empty-action=\"home\""),
        "{deep}"
    );
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let metadata_restricted = std::fs::metadata(filtered_dir.join("keep.md")).is_err();
        if metadata_restricted {
            let (_, _, filtered) = get(router.clone(), "/filtered/").await;
            std::fs::set_permissions(&filtered_dir, std::fs::Permissions::from_mode(0o755))
                .unwrap();
            assert!(
                filtered.contains("data-empty-state=\"filtered\""),
                "{filtered}"
            );
            assert!(
                filtered.contains("<h1 id=\"empty-title\">目录内容未显示</h1>"),
                "{filtered}"
            );
            assert!(
                filtered.contains("<p class=\"empty-desc\">暂无可显示的内容。</p>"),
                "{filtered}"
            );
            assert!(filtered.contains("1 项未显示"), "{filtered}");
            assert!(
                !filtered.contains("安全模式") && !filtered.contains("is-safe"),
                "safe empty state must be gone: {filtered}"
            );
        } else {
            std::fs::set_permissions(&filtered_dir, std::fs::Permissions::from_mode(0o755))
                .unwrap();
        }
    }

    let empty_root = tempfile::tempdir().unwrap();
    let (_, _, root_empty) = get(app(state(empty_root.path())), "/").await;
    assert!(
        root_empty.contains("data-empty-state=\"root\""),
        "{root_empty}"
    );
    assert!(
        root_empty.contains("<h1 id=\"empty-title\">根目录为空</h1>"),
        "{root_empty}"
    );
    assert!(
        root_empty.contains("暂无文件或子目录。添加后刷新页面即可查看。"),
        "{root_empty}"
    );
    assert!(
        !root_empty.contains("data-empty-action="),
        "root empty state must not link to itself: {root_empty}"
    );
}

#[tokio::test]
async fn removed_search_route_leaves_no_stale_copy() {
    let app = app(state(&fixture_root("UI-11")));
    for uri in [
        "/search?__mirador=search",
        "/search?__mirador=search&q=关键词",
    ] {
        let (status, _, html) = get(app.clone(), uri).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{uri}");
        assert!(
            html.contains("<title>页面不存在 · mirador</title>"),
            "{uri}: {html}"
        );
        assert!(html.contains("<h1>页面不存在</h1>"), "{uri}: {html}");
        for gone in [
            "搜索文件名和内容",
            "在上方输入关键词开始搜索。",
            "没有找到相关内容。请换一个更短的关键词。",
            "继续搜索",
            "搜索 “",
            "data-search-state",
            "search-more",
            "search-page-form",
            "search-open",
        ] {
            assert!(
                !html.contains(gone),
                "{uri} must not keep removed search markup {gone:?}"
            );
        }
    }
}

#[tokio::test]
async fn archive_notices_unlock_prompt_and_skip_copy_are_fixed() {
    let app = app(state(&fixture_root("UI-11")));
    let (_, _, links) = get(app.clone(), "/links.zip/").await;
    for needle in [
        "已跳过部分条目",
        "已跳过 4 个无法处理的文件（链接文件 1、特殊文件 3）；其余内容可正常预览。",
    ] {
        assert!(
            links.contains(needle),
            "missing archive notice copy {needle}: {links}"
        );
    }
    assert!(
        !links.contains("信任模式") && !links.contains("链接文件已按"),
        "trust link notice must be gone: {links}"
    );
    let (_, _, nested) = get(app.clone(), "/nested.zip/inner.zip/").await;
    assert!(nested.contains("已达到最深嵌套层"), "{nested}");
    assert!(
        nested.contains("已达到压缩包最大嵌套层数（2 层）；此目录中的压缩包按普通文件提供下载。"),
        "{nested}"
    );

    let (status, _, unlock) = get(app.clone(), "/encrypted.zip/").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(title(&unlock), "需要密码 · mirador");
    for needle in [
        "压缩包已加密",
        "的密码以继续预览。",
        "密码只用于本次解锁，不会保存；刷新或重新进入时会再次询问。",
        "解锁预览",
        ">取消<",
    ] {
        assert!(
            unlock.contains(needle),
            "missing unlock copy {needle}: {unlock}"
        );
    }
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
    assert!(wrong.contains("密码不正确，或加密数据已损坏。"), "{wrong}");
    assert!(
        wrong.contains("请重新输入密码；如果仍然失败，压缩包可能已经损坏。"),
        "{wrong}"
    );
    assert!(
        wrong.contains("id=\"archive-unlock-error\" role=\"alert\">密码不正确"),
        "error must be inside the dialog: {wrong}"
    );
    assert!(
        !wrong.contains("class=\"dir-row\""),
        "wrong password exposes no entries"
    );
}

#[tokio::test]
async fn settings_copy_contract() {
    // Settings copy lives in the settings page templates; keep the fixed labels.
    for needle in [
        "确认保存设置",
        "确认后立即写入运行单元配置。",
        "settings-confirm-cancel",
        "确认保存",
        "保存并重启",
        "value=\\\"save\\\"",
        "value=\\\"restart\\\"",
    ] {
        assert!(
            PAGE_FORM_RS.contains(needle),
            "missing settings page copy: {needle}"
        );
    }
    for needle in [
        "全局设置已保存。",
        "确认保存设置",
        "确认后保存到全局配置。",
        "确认保存",
    ] {
        assert!(
            GLOBAL_RS.contains(needle),
            "missing global settings copy: {needle}"
        );
    }
    // Help triggers/panels are exercised through the rendered settings page and
    // browser scenario; the private helper signatures are not a public contract.
    // Trust, safe and html_port are gone from the settings templates and help.
    for (label, source) in [
        ("page_form", PAGE_FORM_RS),
        ("global", GLOBAL_RS),
        ("settings help", SETTINGS_HELP_RS),
    ] {
        for gone in [
            "Trust",
            "trust",
            "html_port",
            "html-port",
            "安全模式",
            "安全级别",
            "第二 origin",
        ] {
            assert!(!source.contains(gone), "{label} must not contain {gone:?}");
        }
    }
}

#[test]
fn overlay_scene_and_toast_copy_are_stable() {
    for needle in ["正在压缩文件夹…", "cancelLabel: '取消'"] {
        assert!(
            DIRZIP_TS.contains(needle),
            "missing folder-zip copy {needle}"
        );
    }
    assert!(DIRZIP_TS.contains("压缩失败，请稍后重试"));
    assert!(DIRZIP_TS.contains("压缩超时，请重试"));
    assert!(EXPORT_RUN_TS.contains("正在导出…"));
    assert!(EXPORT_CONFIRM_TS.contains("部分内容未内嵌"));
    assert!(EXPORT_CONFIRM_TS.contains("继续导出"));
    assert!(EXPORT_CONFIRM_TS.contains("取消"));
    assert!(FILETOOLS_TS.contains("复制失败：请允许剪贴板权限，或使用下载"));
    for needle in ["正在加载…", "正在导出…", "正在格式化…", "正在打开压缩包…"]
    {
        assert!(
            include_str!("../../../../web/src/ui/loading.ts").contains(needle),
            "missing loading copy {needle}"
        );
    }
}
