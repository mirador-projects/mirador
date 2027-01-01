//! `?__mirador=offline`: offline package preparation for Markdown entries.
//!
//! Kept apart from the Markdown render/stream pipeline in `content.rs`; regular
//! document requests and archive entries share this one preparation path
//! (archive callers supply the extraction-tree root through
//! `offline_package_with_source`).

use std::collections::HashMap;
use std::path::PathBuf;

use axum::http::StatusCode;
use axum::response::Response;

use crate::core::cancel::CancelGuard;

use crate::core::admission::TaskKind;
use crate::core::copy::BUSY_PACKAGE_ERROR;
use crate::http::admission_http::busy_json;
use crate::http::dirzip::serve_dir_zip_token;
use crate::http::respond::{json_response, plain_error};
use crate::http::state::AppState;
use crate::http::url::RequestRoot;

pub(crate) async fn offline_package(
    state: &AppState,
    root: &RequestRoot,
    rel: &str,
    query: &HashMap<String, String>,
    is_head: bool,
) -> Response {
    offline_package_with_source(state, root, rel, None, query, is_head).await
}

/// Build the offline package for one Markdown entry. `source` optionally
/// overrides the package root for virtual archive entries: the innermost
/// extraction tree root and the entry path relative to that tree. The token
/// still binds to the virtual `rel`, and the download name derives from it.
pub(crate) async fn offline_package_with_source(
    state: &AppState,
    root: &RequestRoot,
    rel: &str,
    source: Option<(PathBuf, String)>,
    query: &HashMap<String, String>,
    is_head: bool,
) -> Response {
    let root_key = root.entry.name.as_str().to_string();
    if let Some(token) = query.get("token") {
        return serve_dir_zip_token(state, &root_key, rel, token, is_head).await;
    }
    if query.get("prepare").map(|value| value == "1") != Some(true) {
        return json_response(
            StatusCode::BAD_REQUEST,
            serde_json::json!({ "error": "缺少 prepare 参数" }),
        );
    }
    if is_head {
        return plain_error(StatusCode::METHOD_NOT_ALLOWED, "Method Not Allowed", true);
    }
    let (root, entry_rel) = match source {
        Some((root, entry_rel)) => (root, entry_rel),
        None => (root.path().to_path_buf(), rel.to_string()),
    };
    let style = query
        .get("style")
        .cloned()
        .unwrap_or_else(|| "xcode".to_string());
    let theme = query
        .get("theme")
        .cloned()
        .unwrap_or_else(|| crate::core::theme::export_default_theme().to_string());
    let palette = query
        .get("palette")
        .cloned()
        .unwrap_or_else(|| crate::core::theme::default_palette().to_string());
    let verbose = state.verbose();
    let cancel_guard = CancelGuard::new();
    let cancel = cancel_guard.token();
    // Generating an offline package is a heavy package task; the permit stays
    // with the blocking build until it finishes or stops on cancellation.
    let permit = match state.acquire_task(TaskKind::Package).await {
        Ok(permit) => permit,
        Err(_) => return busy_json(BUSY_PACKAGE_ERROR),
    };
    let built = match tokio::task::spawn_blocking(move || {
        let _permit = permit;
        let result = crate::domain::offline::zip::build_zip_with_cancel(
            &root, &entry_rel, &style, &theme, &palette, &cancel,
        );
        if verbose && cancel.is_cancelled() {
            eprintln!("offline: 请求已取消（客户端断开）");
        }
        result
    })
    .await
    {
        Ok(Ok(built)) => built,
        Ok(Err(error)) => {
            eprintln!("offline_package: 打包失败: {error}");
            return json_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                serde_json::json!({ "error": "无法生成离线包，请稍后重试" }),
            );
        }
        Err(_) => {
            return json_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                serde_json::json!({ "error": "无法生成离线包，请稍后重试" }),
            );
        }
    };
    let stem = rel
        .rsplit('/')
        .next()
        .unwrap_or("document")
        .trim_end_matches(".markdown")
        .trim_end_matches(".md");
    let name = format!("{stem}.zip");
    let size = built.size;
    let files = built.files;
    let Some(token) = state.store_zip_token(&root_key, rel, name.clone(), built.temp, size) else {
        return json_response(
            StatusCode::PAYLOAD_TOO_LARGE,
            serde_json::json!({ "error": "离线包过大，无法导出" }),
        );
    };
    json_response(
        StatusCode::OK,
        serde_json::json!({ "token": token, "name": name, "size": size, "files": files }),
    )
}
