//! Fast application shell for browser document navigations.
//!
//! The SPA shell is returned before any slow page work (archive extraction,
//! Markdown rendering, directory walking). It carries the real topbar,
//! breadcrumb and a content skeleton; `app.js` then asks the same route for the
//! structured page payload via `X-Mirador-Page` and swaps the skeleton out.
//!
//! Native documents (raw HTML/XHTML, media, downloads) and HTTP clients keep
//! the existing direct responses. Only real browser navigations (Fetch
//! Metadata) are served the shell so CLI/HTTP contracts and tests stay on the
//! server-rendered pages.

use std::collections::HashMap;
use std::ffi::OsStr;
use std::path::Path;

use axum::http::{HeaderMap, Method, StatusCode, Uri};
use axum::response::Response;

use crate::archive;
use crate::html_escape::escape_html;

use super::document::{DocumentHead, document_head};
use super::html_files as html_plugin;
use super::http::html_response;
use super::mime::{classify, is_text_ext, is_text_name};
use super::page::{
    ERROR_NETWORK_MESSAGE, PageKind, app_class, error_page_islands, error_page_template,
    error_page_titles_json, gap_crumb_html, gap_crumb_wrap, instance_info_html, nav_chrome_html,
    page_class, page_crumbs, root_attrs, shell_chrome_json, topbar_html, topbar_title_html,
};
use super::paths::resolve_path;
use super::url::{RequestRoot, ResolvedRoute, RouteTarget};
use super::{AppState, Kind, csp_header, random_nonce};

#[derive(Clone, Copy, PartialEq, Eq)]
enum SkeletonKind {
    Dir,
    Doc,
    Source,
    Generic,
}

impl SkeletonKind {
    fn key(self) -> &'static str {
        match self {
            Self::Dir => "dir",
            Self::Doc => "doc",
            Self::Source => "source",
            Self::Generic => "generic",
        }
    }

    fn page_kind(self) -> PageKind {
        match self {
            Self::Dir => PageKind::Dir,
            Self::Doc => PageKind::Doc,
            Self::Source => PageKind::Source,
            Self::Generic => PageKind::Other,
        }
    }

    fn crumbs_kind(self) -> PageKind {
        match self {
            Self::Dir => PageKind::Dir,
            _ => PageKind::Doc,
        }
    }
}

struct ShellPlan {
    skeleton: SkeletonKind,
    scene: &'static str,
    rel: String,
    title: Option<String>,
}

fn is_browser_navigation(headers: &HeaderMap) -> bool {
    if headers.get("sec-fetch-site").is_none() {
        return false;
    }
    let mode = headers
        .get("sec-fetch-mode")
        .and_then(|value| value.to_str().ok())
        .unwrap_or("");
    if !mode.eq_ignore_ascii_case("navigate") {
        return false;
    }
    if let Some(dest) = headers
        .get("sec-fetch-dest")
        .and_then(|value| value.to_str().ok())
        && matches!(
            dest.to_ascii_lowercase().as_str(),
            "iframe" | "frame" | "object" | "embed"
        )
    {
        return false;
    }
    !headers
        .get("sec-purpose")
        .or_else(|| headers.get("purpose"))
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| value.to_ascii_lowercase().contains("prefetch"))
}

fn archive_entry_skeleton(entry: &str, raw: bool) -> SkeletonKind {
    let lower = entry.to_ascii_lowercase();
    let last = lower.rsplit('/').next().unwrap_or(&lower);
    if raw {
        return SkeletonKind::Source;
    }
    if last.ends_with(".md") || last.ends_with(".markdown") {
        return SkeletonKind::Doc;
    }
    let path = Path::new(last);
    let ext = path.extension().and_then(OsStr::to_str).unwrap_or("");
    if is_text_ext(ext) || is_text_name(last) {
        return SkeletonKind::Source;
    }
    if html_plugin::is_html_path(path) {
        return SkeletonKind::Generic;
    }
    SkeletonKind::Generic
}

fn generic_plan(rel: &str) -> ShellPlan {
    let title = rel
        .trim_end_matches('/')
        .rsplit('/')
        .next()
        .filter(|name| !name.is_empty())
        .map(str::to_string);
    ShellPlan {
        skeleton: SkeletonKind::Generic,
        scene: "generic",
        rel: rel.to_string(),
        title,
    }
}

async fn classify_shell(
    state: &AppState,
    root: &RequestRoot,
    raw_path: &str,
    rel: &str,
    query: &HashMap<String, String>,
) -> Option<ShellPlan> {
    let raw = query.get("raw").is_some_and(|value| value == "1");
    if let Some(request) = archive::detect(root.path(), rel).await {
        if request.entry_rel.trim_matches('/').is_empty() && !raw_path.ends_with('/') {
            return None;
        }
        let entry = request.entry_rel.trim_matches('/');
        let skeleton = if entry.is_empty() || raw_path.ends_with('/') {
            SkeletonKind::Dir
        } else {
            archive_entry_skeleton(entry, raw)
        };
        let title = if entry.is_empty() {
            None
        } else {
            entry.rsplit('/').next().map(str::to_string)
        };
        return Some(ShellPlan {
            skeleton,
            scene: "extract",
            rel: rel.to_string(),
            title,
        });
    }
    let target = match resolve_path(root.path(), rel).await {
        Ok(path) => path,
        Err(_) => return Some(generic_plan(rel)),
    };
    let metadata = match tokio::fs::metadata(&target).await {
        Ok(meta) => meta,
        Err(_) => return Some(generic_plan(rel)),
    };
    if metadata.is_dir() {
        if !raw_path.ends_with('/') {
            return None;
        }
        return Some(ShellPlan {
            skeleton: SkeletonKind::Dir,
            scene: "generic",
            rel: rel.to_string(),
            title: None,
        });
    }
    if !metadata.is_file() || raw_path.ends_with('/') {
        return Some(generic_plan(rel));
    }
    let info = classify(&target).await;
    let title = target
        .file_name()
        .and_then(OsStr::to_str)
        .map(str::to_string);
    let (skeleton, scene) = match info.kind {
        Kind::Markdown => {
            let oversized = state.max_preview > 0 && metadata.len() > state.max_preview;
            if raw || oversized {
                (SkeletonKind::Source, "preview")
            } else {
                (SkeletonKind::Doc, "preview")
            }
        }
        Kind::Html => {
            if raw {
                (SkeletonKind::Source, "preview")
            } else {
                return None;
            }
        }
        Kind::Text => (SkeletonKind::Source, "preview"),
        Kind::Binary => return None,
    };
    Some(ShellPlan {
        skeleton,
        scene,
        rel: rel.to_string(),
        title,
    })
}

fn skeleton_markup(kind: SkeletonKind) -> String {
    let head = "<div class=\"skeleton-head\"><span class=\"skeleton-chip\"></span>\
                <span class=\"skeleton-chip\"></span><span class=\"skeleton-chip\"></span>\
                <span class=\"skeleton-chip\"></span></div>";
    match kind {
        SkeletonKind::Dir => {
            let rows = ["34%", "52%", "41%", "28%", "61%", "47%", "38%", "56%"]
                .iter()
                .map(|width| {
                    format!(
                        "<div class=\"skeleton-row\"><span class=\"skeleton-box\"></span>\
                     <span class=\"skeleton-bar skeleton-name\" style=\"width:{width}\"></span>\
                     <span class=\"skeleton-bar skeleton-small\"></span>\
                     <span class=\"skeleton-bar skeleton-small\"></span>\
                     <span class=\"skeleton-bar skeleton-small\"></span></div>"
                    )
                })
                .collect::<String>();
            format!(
                "<div class=\"skeleton\" data-kind=\"dir\" aria-hidden=\"true\">{head}\
                 <div class=\"skeleton-row skeleton-row-head\"><span></span>\
                 <span class=\"skeleton-bar skeleton-small\"></span>\
                 <span class=\"skeleton-bar skeleton-small\"></span>\
                 <span class=\"skeleton-bar skeleton-small\"></span>\
                 <span class=\"skeleton-bar skeleton-small\"></span></div>{rows}</div>"
            )
        }
        SkeletonKind::Doc => format!(
            "<div class=\"skeleton skeleton-doc\" data-kind=\"doc\" aria-hidden=\"true\">{head}\
             <span class=\"skeleton-bar skeleton-title\"></span>\
             <span class=\"skeleton-line\"></span><span class=\"skeleton-line\"></span>\
             <span class=\"skeleton-line skeleton-short\"></span>\
             <span class=\"skeleton-block\"></span>\
             <span class=\"skeleton-line\"></span><span class=\"skeleton-line\"></span>\
             <span class=\"skeleton-line skeleton-short\"></span>\
             <span class=\"skeleton-line\"></span><span class=\"skeleton-line skeleton-short\"></span></div>"
        ),
        SkeletonKind::Source => {
            let gutter = "<span></span>".repeat(16);
            let code = [
                "38%", "57%", "72%", "44%", "63%", "31%", "79%", "50%", "68%", "35%", "74%", "46%",
                "60%", "29%", "81%", "42%",
            ]
            .iter()
            .map(|width| format!("<span class=\"skeleton-line\" style=\"width:{width}\"></span>"))
            .collect::<String>();
            format!(
                "<div class=\"skeleton\" data-kind=\"source\" aria-hidden=\"true\">{head}\
                 <div class=\"skeleton-source\"><div class=\"skeleton-gutter\">{gutter}</div>\
                 <div class=\"skeleton-code\">{code}</div></div></div>"
            )
        }
        SkeletonKind::Generic => {
            let lines = [
                "46%", "78%", "64%", "82%", "39%", "71%", "52%", "85%", "43%", "58%",
            ]
            .iter()
            .map(|width| format!("<span class=\"skeleton-line\" style=\"width:{width}\"></span>"))
            .collect::<String>();
            format!(
                "<div class=\"skeleton\" data-kind=\"generic\" aria-hidden=\"true\">{head}{lines}</div>"
            )
        }
    }
}

fn shell_response(state: &AppState, root: &RequestRoot, plan: ShellPlan) -> Response {
    let nonce = random_nonce();
    let version = crate::assets::asset_version();
    let attrs = root_attrs(Some(root));
    let root_display = escape_html(&attrs.name);
    let crumbs = page_crumbs(root, &plan.rel, plan.skeleton.crumbs_kind());
    let gap_crumb = gap_crumb_wrap(gap_crumb_html(&crumbs).as_deref());
    let app_class = app_class(!gap_crumb.is_empty());
    let page_class = page_class(plan.skeleton.page_kind());
    let current_path = plan.rel.as_str();
    let current_is_dir = if plan.skeleton == SkeletonKind::Dir {
        "1"
    } else {
        "0"
    };
    let base_title = plan
        .title
        .clone()
        .unwrap_or_else(|| root.display_name.clone());
    let head = document_head(
        version,
        &nonce,
        &DocumentHead {
            html_class: "js",
            title: &base_title,
            description: Some("mirador：单文件、零外部请求的离线只读目录与工作区浏览服务器"),
            noindex: false,
            style_links: "",
            scripts: "",
        },
    );
    let topbar_title = topbar_title_html(plan.title.as_deref());
    let instance_info = instance_info_html(state, Some(root));
    let topbar = topbar_html(
        &topbar_title,
        &instance_info,
        &crate::theme::palette_options_html(),
        Some(root),
    );
    let nav_chrome = nav_chrome_html(Some(root));
    // Error-page contract: the server owns the title table, error card markup,
    // network failure copy and island manifest; the client clones the inert
    // template and fills in the heading/message on a failed page API request.
    let error_islands = escape_html(&error_page_islands(true));
    let error_titles = escape_html(&error_page_titles_json());
    let error_message = escape_html(ERROR_NETWORK_MESSAGE);
    let error_template = error_page_template(&attrs.home);
    let shell_chrome = escape_html(&shell_chrome_json());
    let skeleton = skeleton_markup(plan.skeleton);
    let html = format!(
        "{head}<body data-totop=\"1\" data-page=\"{page_class}\" data-islands=\"\" data-app-shell=\"1\" \
         data-skeleton=\"{skeleton_key}\" data-route-scene=\"{scene}\" \
         data-asset-version=\"{version}\" \
         data-shell-chrome=\"{shell_chrome}\" \
         data-error-islands=\"{error_islands}\" data-error-titles=\"{error_titles}\" \
         data-error-network-message=\"{error_message}\" \
         data-current-path=\"{current_path}\" data-current-dir=\"{current_is_dir}\" \
         data-root-name=\"{root_display}\" data-root-prefix=\"{root_prefix}\" \
         data-root-home=\"{root_home}\" data-multi-root=\"{multi}\" \
         data-nav-api=\"{nav_api}\">\
         <div class=\"{app_class}\">{topbar}{gap_crumb}{nav_chrome}\
         <div class=\"shell\" id=\"shell\"><main class=\"main\" aria-busy=\"true\">\
         <div class=\"content-card skeleton-card\" aria-busy=\"true\">{skeleton}</div>\
         </main></div></div>{error_template}</body></html>",
        skeleton_key = plan.skeleton.key(),
        scene = plan.scene,
        current_path = escape_html(current_path),
        root_prefix = escape_html(&attrs.prefix),
        root_home = escape_html(&attrs.home),
        multi = attrs.multi,
        nav_api = escape_html(&attrs.nav_api),
        error_template = error_template,
    );
    let extra_headers = vec![("Content-Security-Policy", csp_header(&nonce))];
    html_response(StatusCode::OK, html, false, &extra_headers)
}

/// Return the fast shell for a real browser document navigation, or `None`
/// when the request must go through the normal route (HTTP clients, raw
/// documents, downloads, redirects, internal endpoints).
pub(super) async fn maybe_shell_response(
    state: &AppState,
    route: &ResolvedRoute,
    method: &Method,
    uri: &Uri,
    headers: &HeaderMap,
    query: &HashMap<String, String>,
) -> Option<Response> {
    if method != Method::GET || !is_browser_navigation(headers) {
        return None;
    }
    let raw_path = uri.path();
    let RouteTarget::Root {
        root,
        rel,
        redirect_root,
    } = &route.target
    else {
        return None;
    };
    if *redirect_root {
        return None;
    }
    if query.contains_key("__mirador")
        || query.contains_key("download")
        || query.contains_key("prepare")
        || query.contains_key("token")
    {
        return None;
    }
    let plan = if rel.contains('\0') || rel.contains('\\') {
        generic_plan(rel)
    } else {
        classify_shell(state, root, raw_path, rel, query).await?
    };
    Some(shell_response(state, root, plan))
}
