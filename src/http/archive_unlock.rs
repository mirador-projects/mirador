//! Password prompt, in-memory unlock sessions and the
//! `/_archive?__mirador=archive` unlock endpoint for encrypted archives.
//!
//! Password handling rules:
//! - the password only travels in a POST body (JSON fetch or native form);
//!   the URL, access log, profile and rendered HTML never contain it;
//! - it is kept in `ArchiveUnlocks` (process memory, zeroized when the session
//!   ends) and as a SHA-256 fingerprint in the extraction cache key;
//! - a fresh entry or a refresh asks again from the outermost layer; links
//!   inside the archive and the one request right after an unlock reuse the
//!   cookie session, and subresources (images/styles) ride on it too;
//! - nested encrypted layers each get their own password round.

use std::collections::HashMap;

use axum::extract::{Query, Request, State};
use axum::http::{HeaderMap, Method, StatusCode, header};
use axum::response::Response;
use percent_encoding::percent_decode_str;
use zeroize::Zeroizing;

use crate::core::path_policy::{self, RelRules, normalize_rel_with};
use crate::domain::archive::{self, types::ArchiveRequest};

use crate::http::admission_http as admission;
use crate::http::archive_access::{ArchiveAccess, ArchivePrompt, unlock_page};
use crate::http::archive_walk::{load_archive, walk_archive};
use crate::http::page::error::error_page;
use crate::http::respond::{json_response, see_other, text_response};
use crate::http::routing::handle;
use crate::http::security::internal_marker;
use crate::http::state::AppState;
use crate::http::url::{RequestRoot, RouteTarget, archive_target_path, resolve_route};

const MAX_UNLOCK_BODY_BYTES: usize = 64 * 1024;
const MAX_PASSWORD_BYTES: usize = 1024;
const MAX_TARGET_BYTES: usize = 8192;
const MAX_QUERY_BYTES: usize = 4096;

struct UnlockForm {
    path: String,
    query: String,
    password: Zeroizing<String>,
}

fn parse_unlock_form(body: &[u8]) -> Result<UnlockForm, &'static str> {
    let text = std::str::from_utf8(body).map_err(|_| "请求格式不正确")?;
    let mut path = None;
    let mut query = None;
    let mut password = None;
    for pair in text.split('&') {
        if pair.is_empty() {
            continue;
        }
        let (raw_key, raw_value) = pair.split_once('=').unwrap_or((pair, ""));
        let key = decode_form_component(raw_key).ok_or("请求格式不正确")?;
        let value = decode_form_component(raw_value).ok_or("请求格式不正确")?;
        match key.as_str() {
            "path" => path = Some(value),
            "query" => query = Some(value),
            "password" => password = Some(Zeroizing::new(value)),
            _ => {}
        }
    }
    Ok(UnlockForm {
        path: path.unwrap_or_default(),
        query: query.unwrap_or_default(),
        password: password.unwrap_or_else(|| Zeroizing::new(String::new())),
    })
}

fn decode_form_component(raw: &str) -> Option<String> {
    let replaced = raw.replace('+', " ");
    percent_decode_str(&replaced)
        .decode_utf8()
        .ok()
        .map(|value| value.into_owned())
}

/// Normalize the target URL path carried in the POST body. It is the decoded
/// relative path (the hidden field rendered by the prompt, or `location` for
/// the island), never the password.
fn normalize_target(raw: &str) -> Result<String, &'static str> {
    if raw.is_empty() || raw.len() > MAX_TARGET_BYTES {
        return Err("压缩包路径不正确");
    }
    let trimmed = path_policy::trim_leading_slashes(raw);
    normalize_rel_with(trimmed, RelRules::UNLOCK_TARGET).map_err(|_| "压缩包路径不正确")?;
    Ok(trimmed.to_string())
}

fn normalize_query(raw: &str) -> Result<String, &'static str> {
    let trimmed = raw.trim_start_matches('?');
    if trimmed.len() > MAX_QUERY_BYTES
        || !trimmed.is_ascii()
        || trimmed.bytes().any(|byte| byte < 0x20 || byte == 0x7f)
    {
        return Err("地址格式不正确");
    }
    Ok(trimmed.to_string())
}

fn target_location(root: &RequestRoot, rel: &str, query: &str) -> String {
    let path = root.urls.page(rel);
    if query.is_empty() {
        path
    } else {
        format!("{path}?{query}")
    }
}

fn parse_query_map(raw: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    for pair in raw.split('&') {
        if pair.is_empty() {
            continue;
        }
        let (key, value) = pair.split_once('=').unwrap_or((pair, ""));
        if let (Some(key), Some(value)) = (decode_form_component(key), decode_form_component(value))
        {
            map.insert(key, value);
        }
    }
    map
}

async fn unlock_form_error(
    state: &AppState,
    root: &RequestRoot,
    want_json: bool,
    status: StatusCode,
    message: &str,
) -> Response {
    if want_json {
        json_response(
            status,
            serde_json::json!({ "status": "error", "message": message }),
        )
    } else {
        error_page(state, Some(root), status, message, false).await
    }
}

/// `POST /_archive?__mirador=archive` - verify a password for the next locked
/// layer of `path`. JSON (`Accept: application/json`) yields
/// `{status: ready|need|error}` for the modal island; a native form POST gets
/// a 303 back to the target on success and a re-rendered prompt on error.
/// Read and validate the unlock form. Every failure is already mapped to the
/// rendered JSON/HTML error response.
async fn read_unlock_form(
    state: &AppState,
    root: &RequestRoot,
    want_json: bool,
    body: axum::body::Body,
) -> Result<(UnlockForm, String, String), Response> {
    let bytes = match axum::body::to_bytes(body, MAX_UNLOCK_BODY_BYTES).await {
        Ok(bytes) => bytes,
        Err(_) => {
            return Err(unlock_form_error(
                state,
                root,
                want_json,
                StatusCode::PAYLOAD_TOO_LARGE,
                "请求体过大",
            )
            .await);
        }
    };
    let form = match parse_unlock_form(&bytes) {
        Ok(form) => form,
        Err(message) => {
            return Err(unlock_form_error(
                state,
                root,
                want_json,
                StatusCode::BAD_REQUEST,
                message,
            )
            .await);
        }
    };
    let target_rel = match normalize_target(&form.path) {
        Ok(target) => target,
        Err(message) => {
            return Err(unlock_form_error(
                state,
                root,
                want_json,
                StatusCode::BAD_REQUEST,
                message,
            )
            .await);
        }
    };
    let target_query = match normalize_query(&form.query) {
        Ok(query) => query,
        Err(message) => {
            return Err(unlock_form_error(
                state,
                root,
                want_json,
                StatusCode::BAD_REQUEST,
                message,
            )
            .await);
        }
    };
    Ok((form, target_rel, target_query))
}

/// Validate the submitted password against the next locked layer and build the
/// JSON or HTML response, keeping the unlock cookie attached.
#[allow(clippy::too_many_arguments)]
async fn unlock_response(
    state: &AppState,
    root: &RequestRoot,
    want_json: bool,
    headers: &HeaderMap,
    form: UnlockForm,
    target_rel: &str,
    target_query: &str,
    outer_request: ArchiveRequest,
) -> Response {
    let query_map = parse_query_map(target_query);
    let mut access =
        ArchiveAccess::from_request(state, root, headers, target_rel, Some(target_query));
    access.set_outer_archive(&outer_request.archive_rel);
    let prompt = access.prompt_for(&outer_request);
    if form.password.is_empty() || form.password.len() > MAX_PASSWORD_BYTES {
        let message = if form.password.is_empty() {
            "请输入密码"
        } else {
            "密码过长"
        };
        access.pending = Some(prompt.clone());
        let mut response = if want_json {
            json_response(
                StatusCode::BAD_REQUEST,
                serde_json::json!({ "status": "error", "message": message }),
            )
        } else {
            unlock_page(state, &access, Some(message), false).await
        };
        access.apply_cookie(&mut response);
        return response;
    }
    access = access.with_candidate(form.password);
    let attempt = unlock_attempt(
        state,
        root,
        &outer_request,
        target_rel,
        &query_map,
        &mut access,
    )
    .await;
    let mut response = match attempt {
        Ok(()) => {
            access.set_unlock_pass();
            if want_json {
                json_response(
                    StatusCode::OK,
                    serde_json::json!({
                        "status": "ready",
                        "redirect": target_location(root, target_rel, target_query),
                    }),
                )
            } else {
                see_other(&target_location(root, target_rel, target_query))
            }
        }
        Err(page) => unlock_attempt_error(state, want_json, &access, prompt, page).await,
    };
    access.apply_cookie(&mut response);
    response
}

/// Render the failed-attempt branch: bad password, next locked layer, or the
/// page/JSON error.
async fn unlock_attempt_error(
    state: &AppState,
    want_json: bool,
    access: &ArchiveAccess,
    prompt: ArchivePrompt,
    page: Response,
) -> Response {
    if page.status() == StatusCode::SERVICE_UNAVAILABLE {
        // Busy from archive extraction: JSON callers get the structured busy
        // error, native form posts keep the busy error page.
        return if want_json {
            admission::busy_unlock_json()
        } else {
            page
        };
    }
    if let Some(error) = access.bad_password.clone() {
        let prompt = access.pending.clone().unwrap_or(prompt);
        let copy = error.copy();
        if want_json {
            json_response(
                StatusCode::UNAUTHORIZED,
                serde_json::json!({
                    "status": "error",
                    "title": copy.title,
                    "message": copy.message,
                    "advice": copy.advice,
                    "layer": prompt.label,
                    "archive": prompt.archive_rel,
                }),
            )
        } else {
            let message = format!("{} {}", copy.message, copy.advice);
            unlock_page(state, access, Some(&message), false).await
        }
    } else if let Some(prompt) = access.pending.clone() {
        if want_json {
            json_response(
                StatusCode::OK,
                serde_json::json!({
                    "status": "need",
                    "layer": prompt.label,
                    "archive": prompt.archive_rel,
                    "message": "这个压缩包也已加密，请继续输入它的密码。",
                }),
            )
        } else {
            unlock_page(state, access, None, false).await
        }
    } else if want_json {
        let status = if access
            .last_error
            .as_ref()
            .is_some_and(archive::error::ArchiveError::is_too_large)
        {
            StatusCode::PAYLOAD_TOO_LARGE
        } else if page.status() == StatusCode::NOT_FOUND {
            StatusCode::NOT_FOUND
        } else {
            StatusCode::BAD_REQUEST
        };
        let copy = access
            .last_error
            .as_ref()
            .map(|error| error.copy())
            .unwrap_or_else(|| archive::error::ArchiveError::new("压缩包无法预览").copy());
        json_response(
            status,
            serde_json::json!({
                "status": "error",
                "title": copy.title,
                "message": copy.message,
                "advice": copy.advice,
            }),
        )
    } else {
        page
    }
}

pub(crate) async fn archive_unlock_route(
    State(state): State<AppState>,
    Query(query): Query<HashMap<String, String>>,
    request: Request,
) -> Response {
    let route = resolve_route(state.roots(), request.uri().path());
    let matched = internal_marker(&query) == Some("archive")
        && matches!(
            &route.target,
            RouteTarget::Root { root, rel, .. }
                if rel == "_archive" && root.urls.is_multi() == !state.roots().is_single()
        );
    if !matched
        && internal_marker(&query) == Some("archive")
        && state.roots().len() > 1
        && matches!(&route.target, RouteTarget::UnknownRoot)
    {
        // Multi-root profiles scope this endpoint under a root. An origin-level
        // `/_archive?__mirador=archive` (or a path under an unknown root) is a
        // missing page, not a content request.
        return crate::http::error::file_not_found_page(
            &state,
            None,
            request.method() == Method::HEAD,
        )
        .await;
    }
    if !matched {
        let method = request.method().clone();
        let uri = request.uri().clone();
        let headers = request.headers().clone();
        return handle(State(state), method, uri, headers, Query(query)).await;
    }
    let Some(root) = route.target.root().cloned() else {
        return crate::http::error::file_not_found_page(&state, None, false).await;
    };
    if request.method() != Method::POST {
        return text_response(StatusCode::METHOD_NOT_ALLOWED, "这个操作暂时不支持");
    }
    let (parts, body) = request.into_parts();
    let headers = parts.headers;
    let want_json = headers
        .get(header::ACCEPT)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| value.contains("application/json"));
    let (form, target_rel, target_query) =
        match read_unlock_form(&state, &root, want_json, body).await {
            Ok(parsed) => parsed,
            Err(response) => return response,
        };
    let Some(outer_request) = archive::detect(root.path(), target_rel.trim_end_matches('/')).await
    else {
        return unlock_form_error(
            &state,
            &root,
            want_json,
            StatusCode::NOT_FOUND,
            "压缩包不存在或已移动",
        )
        .await;
    };
    unlock_response(
        &state,
        &root,
        want_json,
        &headers,
        form,
        &target_rel,
        &target_query,
        outer_request,
    )
    .await
}

/// Walk to the target using the session grants plus the single candidate
/// password; a locked layer sets `access.pending` (or `bad_password`).
async fn unlock_attempt(
    state: &AppState,
    root: &RequestRoot,
    outer_request: &ArchiveRequest,
    target_rel: &str,
    query: &HashMap<String, String>,
    access: &mut ArchiveAccess,
) -> Result<(), Response> {
    let outer = match load_archive(state, root, outer_request, false, access).await {
        Ok(outer) => outer,
        Err(response) => return Err(*response),
    };
    if outer_request.entry_rel.trim_matches('/').is_empty() {
        return Ok(());
    }
    let raw_path = archive_target_path(target_rel);
    walk_archive(
        state,
        root,
        outer_request,
        outer,
        &raw_path,
        query,
        false,
        access,
    )
    .await
    .map(|_| ())
}
