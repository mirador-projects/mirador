//! Server-rendered error pages and the error-page contract shared with the
//! application shell.
//!
//! `error_page` / `error_page_titled` render the direct error document. The
//! shell serializes the same title table, body template, network failure
//! message and island manifest into its body so the client fallback no longer
//! maintains a second copy of the error page.

use axum::http::StatusCode;
use axum::response::Response;

use crate::core::copy;
use crate::core::html_escape::escape_html;

use crate::http::page::{Page, PageKind, html_page, page_islands};
use crate::http::page_icon::icon;
use crate::http::state::AppState;
use crate::http::url::RequestRoot;

/// Message used when the page API request itself fails (network/parse error).
pub(crate) const ERROR_NETWORK_MESSAGE: &str = "页面加载失败，请稍后重试";

const ERROR_TITLE_DEFAULT: &str = copy::ERROR_TITLE_DEFAULT;

/// Status → error page heading table. Shared with the shell's client fallback
/// through `error_page_titles_json`.
const ERROR_TITLES: &[(u16, &str)] = &[
    (400, copy::ERROR_TITLE_DEFAULT),
    (403, "无法访问"),
    (404, copy::PAGE_NOT_FOUND),
    (405, copy::ERROR_TITLE_DEFAULT),
    (413, "无法预览"),
    (500, "服务异常"),
    (503, copy::BUSY_TITLE),
];

fn lookup_error_title(status: u16) -> Option<&'static str> {
    ERROR_TITLES
        .iter()
        .find(|(code, _)| *code == status)
        .map(|(_, title)| *title)
}

/// Heading for a server-rendered error page, keyed by status class.
pub(crate) fn error_title(status: u16) -> &'static str {
    lookup_error_title(status)
        .or_else(|| {
            (500..=599)
                .contains(&status)
                .then(|| lookup_error_title(500))
                .flatten()
        })
        .unwrap_or(ERROR_TITLE_DEFAULT)
}

/// JSON title table consumed by the client fallback: exact statuses, the
/// default heading and the 5xx class heading.
pub(crate) fn error_page_titles_json() -> String {
    let mut map = serde_json::Map::new();
    map.insert(
        "default".to_string(),
        serde_json::Value::String(ERROR_TITLE_DEFAULT.to_string()),
    );
    map.insert(
        "serverError".to_string(),
        serde_json::Value::String(error_title(500).to_string()),
    );
    for (code, title) in ERROR_TITLES {
        map.insert(
            code.to_string(),
            serde_json::Value::String((*title).to_string()),
        );
    }
    serde_json::Value::Object(map).to_string()
}

pub(crate) async fn error_page(
    state: &AppState,
    root: Option<&RequestRoot>,
    status: StatusCode,
    message: &str,
    is_head: bool,
) -> Response {
    error_page_titled(
        state,
        root,
        status,
        error_title(status.as_u16()),
        message,
        "",
        is_head,
    )
    .await
}

/// Error page variant with a caller-provided heading and an optional next-step
/// paragraph (used by classified archive errors, #233).
pub(crate) async fn error_page_titled(
    state: &AppState,
    root: Option<&RequestRoot>,
    status: StatusCode,
    title: &str,
    message: &str,
    advice: &str,
    is_head: bool,
) -> Response {
    let home_href = root
        .map(|root| root.urls.root_home())
        .unwrap_or_else(|| "/");
    let body = error_page_body(title, message, advice, home_href);
    html_page(
        state,
        root,
        status,
        Page {
            title: title.to_string(),
            rel: String::new(),
            kind: PageKind::Other,
            body,
            archive_unlock: false,
            dir_empty: false,
            dir_has_files: false,
            topbar_title: None,
            gap_crumb: None,
            island_head: None,
        },
        is_head,
    )
    .await
}

/// Error card markup shared by server-rendered error pages and the shell's
/// inert `<template id="error-page-template">`.
fn error_page_body(title: &str, message: &str, advice: &str, home_href: &str) -> String {
    let advice_html = if advice.is_empty() {
        String::new()
    } else {
        format!("<p class=\"error-advice\">{}</p>", escape_html(advice))
    };
    format!(
        "<div class=\"content-card\"><div class=\"empty-state\" data-error-page=\"1\">\
         <div class=\"error-icon\">{error_icon}</div><h1>{title}</h1>\
         <p>{message}</p>{advice_html}<div class=\"page-actions\">\
         <a class=\"action primary\" href=\"{home_href}\" data-history-back data-history-fallback=\"{home_href}\" data-loading-scene=\"generic\">{back_icon}<span>返回上一页</span></a>\
         <a class=\"action\" href=\"{home_href}\" data-loading-scene=\"generic\">{home_icon}<span>返回首页</span></a></div></div></div>",
        error_icon = icon("error"),
        back_icon = icon("arrow-left"),
        home_icon = icon("home"),
        home_href = escape_html(home_href),
        title = escape_html(title),
        message = escape_html(message),
        advice_html = advice_html
    )
}

/// Inert error-page template embedded in the application shell: the client
/// clones it and fills the heading/message when the page API request fails.
pub(crate) fn error_page_template(home_href: &str) -> String {
    format!(
        "<template id=\"error-page-template\">{}</template>",
        error_page_body("", "", "", home_href)
    )
}

/// Manifest of the server-rendered error page (and the shell fallback),
/// derived from the same `page_islands` builder as every other page.
pub(crate) fn error_page_islands(show_nav: bool) -> String {
    let page = Page {
        title: String::new(),
        rel: String::new(),
        kind: PageKind::Other,
        body: String::new(),
        archive_unlock: false,
        dir_empty: false,
        dir_has_files: false,
        topbar_title: None,
        gap_crumb: None,
        island_head: None,
    };
    page_islands(&page, false, false, show_nav)
}
