use std::collections::HashMap;
use std::time::SystemTime;

use axum::extract::{Query, State};
use axum::http::{HeaderMap, Method, StatusCode, Uri, header};
use axum::response::Response;
use serde::Serialize;

use crate::archive;

use super::AppState;
use super::admission::{BUSY_MESSAGE, BUSY_PACKAGE_ERROR, RETRY_AFTER_SECS, busy_json};
use super::app_shell;
use super::browse::{handle_archive, list_dir};
use super::dirzip::directory_zip;
use super::file_service::{handle_file, preflight_path};
use super::http::{json_response, redirect};
use super::page::{PagePayload, error_page};
use super::paths::{decoded_path_ends_with_slash, resolve_path};
use super::root_page;
use super::url::{RequestRoot, ResolvedRoute, RouteTarget, resolve_route};

pub(super) async fn handle(
    State(state): State<AppState>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
    Query(query): Query<HashMap<String, String>>,
) -> Response {
    let route = resolve_route(&state.roots, uri.path());
    if headers.get(PAGE_API_HEADER).is_some() {
        // A page-data request asks for the same route classification and
        // rendering as a browser document navigation, but wants the structured
        // payload instead of a full HTML document. Synthetic Fetch Metadata
        // keeps the existing content negotiation (raw HTML, source pages,
        // downloads) identical to a real navigation.
        let mut api_headers = headers.clone();
        if api_headers.get("x-mirador-nav").is_none() {
            // A cold URL load (typed URL, refresh, new tab) must not look like
            // an in-archive link click just because the API fetch carries the
            // archive URL as its Referer. In-app navigation opts in explicitly.
            api_headers.remove(header::REFERER);
        }
        api_headers.insert(
            axum::http::header::HeaderName::from_static("sec-fetch-mode"),
            axum::http::HeaderValue::from_static("navigate"),
        );
        api_headers.insert(
            axum::http::header::HeaderName::from_static("sec-fetch-dest"),
            axum::http::HeaderValue::from_static("document"),
        );
        let secure = state.tls;
        let response = handle_inner(state, route, method, uri.clone(), api_headers, query).await;
        let mut response = page_api_response(response).await;
        if response.headers().get(PAGE_API_BYPASS_HEADER).is_some() {
            response.headers_mut().remove(PAGE_API_BYPASS_HEADER);
            append_cookie(
                &mut response,
                &format!(
                    "{SHELL_BYPASS_COOKIE}={}; Path=/; HttpOnly; SameSite=Lax; Max-Age=30{}",
                    bypass_token(&uri),
                    if secure { "; Secure" } else { "" }
                ),
            );
        }
        return response;
    }
    if is_browser_navigation(&headers) && bypass_cookie_matches(&headers, &uri) {
        let secure = state.tls;
        let mut response = handle_inner(state, route, method, uri, headers, query).await;
        append_cookie(
            &mut response,
            &format!(
                "{SHELL_BYPASS_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0{}",
                if secure { "; Secure" } else { "" }
            ),
        );
        return response;
    }
    if let Some(response) =
        app_shell::maybe_shell_response(&state, &route, &method, &uri, &headers, &query).await
    {
        return response;
    }
    handle_inner(state, route, method, uri, headers, query).await
}

const PAGE_API_HEADER: &str = "x-mirador-page";
const PAGE_API_BYPASS_HEADER: &str = "x-mirador-bypass";
const PAGE_API_ERROR_LIMIT: usize = 64 * 1024;
const SHELL_BYPASS_COOKIE: &str = "mirador_shell_bypass";

fn bypass_token(uri: &Uri) -> String {
    let mut hash = 0xcbf29ce484222325u64;
    for byte in uri
        .path()
        .bytes()
        .chain(std::iter::once(b'?'))
        .chain(uri.query().unwrap_or("").bytes())
    {
        hash ^= u64::from(byte);
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("{hash:016x}")
}

fn is_browser_navigation(headers: &HeaderMap) -> bool {
    headers.get("sec-fetch-site").is_some()
        && headers
            .get("sec-fetch-mode")
            .and_then(|value| value.to_str().ok())
            .is_some_and(|mode| mode.eq_ignore_ascii_case("navigate"))
}

fn bypass_cookie_matches(headers: &HeaderMap, uri: &Uri) -> bool {
    let expected = bypass_token(uri);
    let Some(cookie) = headers
        .get(header::COOKIE)
        .and_then(|value| value.to_str().ok())
    else {
        return false;
    };
    cookie.split(';').any(|part| {
        part.trim().split_once('=').is_some_and(|(name, value)| {
            name.trim() == SHELL_BYPASS_COOKIE && value.trim() == expected
        })
    })
}

fn append_cookie(response: &mut Response, value: &str) {
    if let Ok(value) = axum::http::HeaderValue::from_str(value) {
        response.headers_mut().append(header::SET_COOKIE, value);
    }
}

/// JSON envelope for `X-Mirador-Page` requests.
///
/// Page routes return the structured [`PagePayload`]; other responses become
/// small instructions so the browser can perform the native lifecycle
/// (redirect, open raw document/media, download, or show an error).
#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum PageApiResponse {
    Page {
        #[serde(flatten)]
        payload: Box<PagePayload>,
    },
    Redirect {
        status: u16,
        location: String,
    },
    Document {
        status: u16,
    },
    File {
        status: u16,
    },
    Error {
        status: u16,
        message: String,
    },
}

fn page_api_json(response: PageApiResponse) -> Response {
    match serde_json::to_value(response) {
        Ok(value) => json_response(StatusCode::OK, value),
        Err(_) => json_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            serde_json::json!({ "kind": "error", "status": 500, "message": "页面数据生成失败" }),
        ),
    }
}

async fn page_api_response(response: Response) -> Response {
    let status = response.status();
    if status == StatusCode::SERVICE_UNAVAILABLE {
        // Busy pages arrive as server-rendered HTML error pages (which also
        // carry a page payload). The page API reports the structured busy
        // envelope instead, so the shell fallback applies the shared 503
        // title/message rather than rendering or echoing the HTML body.
        let value = match serde_json::to_value(PageApiResponse::Error {
            status: status.as_u16(),
            message: BUSY_MESSAGE.to_string(),
        }) {
            Ok(value) => value,
            Err(_) => serde_json::json!({
                "kind": "error",
                "status": status.as_u16(),
                "message": BUSY_MESSAGE,
            }),
        };
        let mut response = json_response(status, value);
        response.headers_mut().insert(
            header::RETRY_AFTER,
            axum::http::HeaderValue::from_static(RETRY_AFTER_SECS),
        );
        return response;
    }
    if let Some(payload) = response.extensions().get::<PagePayload>().cloned() {
        let payload_status = payload.status;
        return match serde_json::to_value(PageApiResponse::Page {
            payload: Box::new(payload),
        }) {
            Ok(value) => json_response(status, value),
            Err(_) => json_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                serde_json::json!({
                    "kind": "error",
                    "status": payload_status,
                    "message": "页面数据生成失败"
                }),
            ),
        };
    }
    let headers = response.headers();
    if status.is_redirection()
        && let Some(location) = headers
            .get(header::LOCATION)
            .and_then(|value| value.to_str().ok())
    {
        return page_api_json(PageApiResponse::Redirect {
            status: status.as_u16(),
            location: location.to_string(),
        });
    }
    if headers.get(header::CONTENT_DISPOSITION).is_some() {
        let mut response = page_api_json(PageApiResponse::File {
            status: status.as_u16(),
        });
        response.headers_mut().insert(
            PAGE_API_BYPASS_HEADER,
            axum::http::HeaderValue::from_static("1"),
        );
        return response;
    }
    if status.is_success() {
        // Raw HTML/XHTML, media and other streamed files are opened natively by
        // the browser; the page-data request only warmed server-side work
        // (for example archive extraction) before that navigation.
        let mut response = page_api_json(PageApiResponse::Document {
            status: status.as_u16(),
        });
        response.headers_mut().insert(
            PAGE_API_BYPASS_HEADER,
            axum::http::HeaderValue::from_static("1"),
        );
        return response;
    }
    let content_type = headers
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("")
        .to_string();
    let bytes = axum::body::to_bytes(response.into_body(), PAGE_API_ERROR_LIMIT)
        .await
        .unwrap_or_default();
    let mut message = String::from_utf8_lossy(&bytes).trim().to_string();
    if content_type.starts_with("application/json")
        && let Ok(value) = serde_json::from_slice::<serde_json::Value>(&bytes)
    {
        if let Some(error) = value.get("error").and_then(|value| value.as_str()) {
            message = error.to_string();
        } else if let Some(text) = value.get("message").and_then(|value| value.as_str()) {
            message = text.to_string();
        }
    }
    if message.chars().count() > 512 {
        message = format!("{}…", message.chars().take(512).collect::<String>());
    }
    match serde_json::to_value(PageApiResponse::Error {
        status: status.as_u16(),
        message,
    }) {
        Ok(value) => json_response(status, value),
        Err(_) => json_response(
            status,
            serde_json::json!({ "kind": "error", "status": status.as_u16(), "message": "请求失败" }),
        ),
    }
}

pub(super) async fn handle_inner(
    state: AppState,
    route: ResolvedRoute,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
    query: HashMap<String, String>,
) -> Response {
    let root = route.target.root().cloned();
    if method != Method::GET && method != Method::HEAD {
        return error_page(
            &state,
            root.as_ref(),
            StatusCode::METHOD_NOT_ALLOWED,
            "这个操作暂时不支持",
            false,
        )
        .await;
    }
    let is_head = method == Method::HEAD;

    let raw_path = uri.path();
    let (root_entry, rel) = match resolve_scoped_target(&state, route, &uri, is_head).await {
        Ok(target) => target,
        Err(response) => return response,
    };
    let root = Some(&root_entry);
    let root_path = root_entry.entry.path.as_path();

    if let Some(refused) = preflight_path(&state, root, rel.as_str(), is_head).await {
        return refused;
    }

    if let Some(request) = archive::detect(root_path, &rel).await {
        let response = handle_archive(
            &state,
            &root_entry,
            &request,
            &rel,
            raw_path,
            &uri,
            &query,
            &headers,
            is_head,
        )
        .await;
        // Folder-zip and offline-package clients parse `{error}` from the
        // response body. A busy answer produced by the archive extraction
        // stage before packaging starts must keep that JSON shape.
        if response.status() == StatusCode::SERVICE_UNAVAILABLE && query.contains_key("prepare") {
            return busy_json(BUSY_PACKAGE_ERROR);
        }
        return response;
    }

    serve_root_target(
        &state,
        &root_entry,
        raw_path,
        &rel,
        &uri,
        &headers,
        &query,
        is_head,
    )
    .await
}

/// Resolve non-content targets (selection page, error pages, root redirect)
/// and return the root + root-relative path for content requests.
async fn resolve_scoped_target(
    state: &AppState,
    route: ResolvedRoute,
    uri: &Uri,
    is_head: bool,
) -> Result<(RequestRoot, String), Response> {
    match route.target {
        RouteTarget::BadPath => Err(error_page(
            state,
            None,
            StatusCode::BAD_REQUEST,
            "地址格式不正确",
            is_head,
        )
        .await),
        RouteTarget::Selection => Err(root_page::selection_page(state, is_head).await),
        RouteTarget::UnknownRoot => Err(error_page(
            state,
            None,
            StatusCode::NOT_FOUND,
            "这个文件不存在，或已被移动",
            is_head,
        )
        .await),
        RouteTarget::Root {
            root,
            rel,
            redirect_root,
        } => {
            if redirect_root {
                let location = match uri.query() {
                    Some(query) => format!("{}?{query}", root.urls.root_home()),
                    None => root.urls.root_home().to_string(),
                };
                return Err(redirect(&location));
            }
            Ok((root, rel))
        }
    }
}

/// Serve the resolved file/directory/archive path inside one root.
#[allow(clippy::too_many_arguments)]
async fn serve_root_target(
    state: &AppState,
    root_entry: &RequestRoot,
    raw_path: &str,
    rel: &str,
    uri: &Uri,
    headers: &HeaderMap,
    query: &HashMap<String, String>,
    is_head: bool,
) -> Response {
    let root = Some(root_entry);
    let target = match resolve_path(root_entry.path(), rel).await {
        Ok(path) => path,
        Err(status) => {
            let message = if status == StatusCode::FORBIDDEN {
                "无法打开这个地址"
            } else {
                "这个文件不存在，或已被移动"
            };
            return error_page(state, root, status, message, is_head).await;
        }
    };
    let metadata = match tokio::fs::metadata(&target).await {
        Ok(meta) => meta,
        Err(_) => {
            return error_page(
                state,
                root,
                StatusCode::NOT_FOUND,
                "这个文件不存在，或已被移动",
                is_head,
            )
            .await;
        }
    };
    if metadata.is_dir() {
        if !raw_path.ends_with('/') {
            let location = root_entry.urls.dir_query(rel, uri.query().unwrap_or(""));
            return redirect(&location);
        }
        if query.get("download").is_some_and(|value| value == "zip") {
            return directory_zip(state, root_entry, &target, rel, query, is_head).await;
        }
        return list_dir(state, root_entry, &target, rel, is_head).await;
    }
    if !metadata.is_file() {
        return error_page(
            state,
            root,
            StatusCode::NOT_FOUND,
            "这个文件无法预览",
            is_head,
        )
        .await;
    }
    // A file path ending in `/` (literal or encoded `%2f`) names a collection,
    // not the file. Python's static server and our archive entries both 404 it.
    if decoded_path_ends_with_slash(raw_path) {
        return error_page(
            state,
            root,
            StatusCode::NOT_FOUND,
            "这个文件不存在，或已被移动",
            is_head,
        )
        .await;
    }
    handle_file(
        state,
        root_entry,
        &target,
        rel,
        metadata.len(),
        metadata.modified().unwrap_or(SystemTime::UNIX_EPOCH),
        headers,
        query,
        is_head,
    )
    .await
}
