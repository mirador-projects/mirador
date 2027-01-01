//! `/_format?__mirador=format`: server-side formatter endpoint.
//!
//! Kept apart from the Markdown/document pipeline in `content.rs` so the format
//! route depends on routing/file dispatch without making the content pipeline
//! depend back on the top-level router.

use std::collections::HashMap;

use axum::extract::{Query, Request, State};
use axum::http::{Method, StatusCode};
use axum::response::Response;
use serde::Deserialize;

use crate::domain::plugin::format::execute_format_provider;
use crate::domain::plugin::types::FormatEngine;

use crate::http::respond::{json_response, text_response};
use crate::http::routing::handle;
use crate::http::security::internal_marker;
use crate::http::state::AppState;

#[derive(Deserialize)]
struct FormatRequest {
    provider: String,
    #[serde(default)]
    filename: String,
    content: String,
}

pub(crate) async fn format_source(
    State(state): State<AppState>,
    Query(query): Query<HashMap<String, String>>,
    request: Request,
) -> Response {
    if internal_marker(&query) != Some("format") {
        let method = request.method().clone();
        let uri = request.uri().clone();
        let headers = request.headers().clone();
        return handle(State(state), method, uri, headers, Query(query)).await;
    }
    if request.method() != Method::POST {
        return text_response(StatusCode::METHOD_NOT_ALLOWED, "这个操作暂时不支持");
    }
    let body = match axum::body::to_bytes(request.into_body(), 33 * 1024 * 1024).await {
        Ok(bytes) => bytes,
        Err(_) => return text_response(StatusCode::PAYLOAD_TOO_LARGE, "请求体过大"),
    };
    let request: FormatRequest = match serde_json::from_slice(&body) {
        Ok(request) => request,
        Err(_) => return text_response(StatusCode::BAD_REQUEST, "请求格式不正确"),
    };
    let Some(provider) = state.plugins().provider_by_id(&request.provider).cloned() else {
        return text_response(StatusCode::BAD_REQUEST, "找不到对应的格式化器");
    };
    if !matches!(provider.engine, FormatEngine::System { .. }) {
        return text_response(StatusCode::BAD_REQUEST, "该格式化器在浏览器端运行");
    }
    let hard_limit = 32 * 1024 * 1024u64;
    let limit = if state.max_preview() > 0 {
        state.max_preview().min(hard_limit)
    } else {
        hard_limit
    };
    if request.content.len() as u64 > limit {
        return text_response(
            StatusCode::PAYLOAD_TOO_LARGE,
            "文件超过预览上限，无法格式化",
        );
    }
    match execute_format_provider(
        state.plugins(),
        &provider,
        &request.content,
        &request.filename,
    )
    .await
    {
        Ok(formatted) => text_response(StatusCode::OK, formatted),
        Err(error) => json_response(
            StatusCode::UNPROCESSABLE_ENTITY,
            serde_json::json!({
                "kind": error.kind,
                "message": error.message,
                "hint": error.hint,
            }),
        ),
    }
}
