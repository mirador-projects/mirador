use std::collections::HashMap;
use std::path::Path;
use std::pin::Pin;
use std::task::{Context, Poll};

use axum::body::Body;
use axum::http::StatusCode;
use axum::response::Response;
use tokio::io::{AsyncRead, ReadBuf};
use tokio_util::io::ReaderStream;
use walkdir::WalkDir;

use crate::core::cancel::{CancelGuard, CancelToken, cancelled_error, copy_with_cancel};

use crate::core::admission::TaskKind;
use crate::core::copy::BUSY_PACKAGE_ERROR;
use crate::http::admission_http::busy_json;
use crate::http::mime::content_disposition;
use crate::http::page::error::error_page;
use crate::http::respond::{file_response, json_response, plain_error};
use crate::http::state::AppState;
use crate::http::url::RequestRoot;

pub(crate) fn normalize_dir_rel(rel: &str) -> String {
    let mut parts: Vec<&str> = Vec::new();
    for part in rel.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            other => parts.push(other),
        }
    }
    parts.join("/")
}

pub(crate) async fn directory_zip(
    state: &AppState,
    root: &RequestRoot,
    path: &Path,
    rel: &str,
    query: &HashMap<String, String>,
    is_head: bool,
) -> Response {
    let zip_rel = normalize_dir_rel(rel.trim_end_matches('/'));
    let root_key = root.entry.name.as_str().to_string();
    let folder = folder_zip_name(root, &zip_rel);
    if query.contains_key("check") {
        return check_dir_zip(state, path, is_head).await;
    }
    if query.contains_key("prepare") {
        return prepare_dir_zip(state, root, path, &zip_rel, &folder, is_head).await;
    }
    if let Some(token) = query.get("token") {
        return serve_dir_zip_token(state, &root_key, &zip_rel, token, is_head).await;
    }
    let source_root = path.to_path_buf();
    let prefix = folder.clone();
    let verbose = state.verbose();
    let cancel_guard = CancelGuard::new();
    let cancel = cancel_guard.token();
    // Building a folder zip is a heavy package task. The permit is owned by
    // the blocking build, so a cancelled/disconnected build frees its slot only
    // after it stops at the next entry or copy boundary.
    let permit = match state.acquire_task(TaskKind::Package).await {
        Ok(permit) => permit,
        Err(_) => return busy_json(BUSY_PACKAGE_ERROR),
    };
    match tokio::task::spawn_blocking(move || {
        let _permit = permit;
        let result = build_dir_zip(&source_root, &prefix, &cancel);
        if verbose && cancel.is_cancelled() {
            eprintln!("directory_zip: 请求已取消（客户端断开）");
        }
        result
    })
    .await
    {
        Ok(Ok(temp)) => {
            let temp_path: &Path = temp.as_ref();
            let size = std::fs::metadata(temp_path)
                .map(|meta| meta.len())
                .unwrap_or(0);
            if size > state.limits().folder_zip.max_bytes {
                return error_page(
                    state,
                    Some(root),
                    StatusCode::PAYLOAD_TOO_LARGE,
                    "文件夹过大，无法打包下载",
                    is_head,
                )
                .await;
            }
            stream_temp_zip(temp, &format!("{folder}.zip"), is_head).await
        }
        Ok(Err(error)) => {
            eprintln!("directory_zip: 打包失败: {error}");
            error_page(
                state,
                Some(root),
                StatusCode::INTERNAL_SERVER_ERROR,
                "无法压缩这个文件夹，请稍后重试",
                is_head,
            )
            .await
        }
        Err(_) => {
            error_page(
                state,
                Some(root),
                StatusCode::INTERNAL_SERVER_ERROR,
                "无法压缩这个文件夹，请稍后重试",
                is_head,
            )
            .await
        }
    }
}

pub(crate) fn folder_zip_name(root: &RequestRoot, rel: &str) -> String {
    if rel.is_empty() {
        return root.display_name.clone();
    }
    let name = rel.rsplit('/').next().unwrap_or("");
    if name.is_empty() || name == "." || name == ".." {
        root.display_name.clone()
    } else {
        name.to_string()
    }
}

/// Preflight for a folder zip: walk the same tree `build_dir_zip` packs and
/// list every entry it would skip, without compressing or opening any file.
/// JSON shape: `{"skipped":[{"path":"…","reason":"链接文件"|"特殊文件"}]}`.
pub(crate) async fn check_dir_zip(state: &AppState, path: &Path, is_head: bool) -> Response {
    if is_head {
        return plain_error(StatusCode::METHOD_NOT_ALLOWED, "Method Not Allowed", true);
    }
    let permit = match state.acquire_task(TaskKind::Package).await {
        Ok(permit) => permit,
        Err(_) => return busy_json(BUSY_PACKAGE_ERROR),
    };
    let source_root = path.to_path_buf();
    let verbose = state.verbose();
    let cancel_guard = CancelGuard::new();
    let cancel = cancel_guard.token();
    match tokio::task::spawn_blocking(move || {
        let _permit = permit;
        let result = preflight_dir_zip(&source_root, &cancel);
        if verbose && cancel.is_cancelled() {
            eprintln!("directory_zip_check: 请求已取消（客户端断开）");
        }
        result
    })
    .await
    {
        Ok(Ok(skipped)) => json_response(StatusCode::OK, serde_json::json!({ "skipped": skipped })),
        Ok(Err(error)) => {
            eprintln!("check_dir_zip: 检查失败: {error}");
            json_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                serde_json::json!({ "error": "无法压缩这个文件夹，请稍后重试" }),
            )
        }
        Err(_) => json_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            serde_json::json!({ "error": "无法压缩这个文件夹，请稍后重试" }),
        ),
    }
}

pub(crate) async fn prepare_dir_zip(
    state: &AppState,
    root: &RequestRoot,
    path: &Path,
    rel: &str,
    folder: &str,
    is_head: bool,
) -> Response {
    if is_head {
        return plain_error(StatusCode::METHOD_NOT_ALLOWED, "Method Not Allowed", true);
    }
    let permit = match state.acquire_task(TaskKind::Package).await {
        Ok(permit) => permit,
        Err(_) => return busy_json(BUSY_PACKAGE_ERROR),
    };
    let source_root = path.to_path_buf();
    let prefix = folder.to_string();
    let verbose = state.verbose();
    let cancel_guard = CancelGuard::new();
    let cancel = cancel_guard.token();
    let temp = match tokio::task::spawn_blocking(move || {
        let _permit = permit;
        let result = build_dir_zip(&source_root, &prefix, &cancel);
        if verbose && cancel.is_cancelled() {
            eprintln!("directory_zip: 请求已取消（客户端断开）");
        }
        result
    })
    .await
    {
        Ok(Ok(temp)) => temp,
        Ok(Err(error)) => {
            eprintln!("prepare_dir_zip: 打包失败: {error}");
            return json_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                serde_json::json!({ "error": "无法压缩这个文件夹，请稍后重试" }),
            );
        }
        Err(_) => {
            return json_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                serde_json::json!({ "error": "无法压缩这个文件夹，请稍后重试" }),
            );
        }
    };
    let name = format!("{folder}.zip");
    let temp_path: &Path = temp.as_ref();
    let size = std::fs::metadata(temp_path)
        .map(|meta| meta.len())
        .unwrap_or(0);
    let root_key = root.entry.name.as_str();
    let Some(token) = state.store_zip_token(root_key, rel, name.clone(), temp, size) else {
        return json_response(
            StatusCode::PAYLOAD_TOO_LARGE,
            serde_json::json!({ "error": "文件夹过大，无法打包下载" }),
        );
    };
    json_response(
        StatusCode::OK,
        serde_json::json!({ "token": token, "name": name }),
    )
}

pub(crate) async fn serve_dir_zip_token(
    state: &AppState,
    root_key: &str,
    rel: &str,
    token: &str,
    is_head: bool,
) -> Response {
    let Some((temp, name)) = state
        .take_zip_token(root_key, rel, token)
        .map(|entry| entry.into_parts())
    else {
        return plain_error(StatusCode::GONE, "下载链接已失效，请重新点击下载", is_head);
    };
    stream_temp_zip(temp, &name, is_head).await
}

/// Open the prepared zip and stream it. `CleanupFile` deletes the temp file
/// once the response body is dropped, including when the client aborts.
pub(crate) async fn stream_temp_zip(
    temp: tempfile::TempPath,
    name: &str,
    is_head: bool,
) -> Response {
    let temp_path: &Path = temp.as_ref();
    let size = std::fs::metadata(temp_path)
        .map(|meta| meta.len())
        .unwrap_or(0);
    let disposition = Some(content_disposition(name));
    if is_head {
        drop(temp);
        return file_response("application/zip", size, disposition, &[], Body::empty());
    }
    let file = match tokio::fs::File::open(temp_path).await {
        Ok(file) => file,
        Err(_) => {
            drop(temp);
            return plain_error(StatusCode::INTERNAL_SERVER_ERROR, "无法读取压缩包", false);
        }
    };
    let cleanup = CleanupFile {
        file: Some(Box::pin(file)),
        temp: Some(temp),
    };
    file_response(
        "application/zip",
        size,
        disposition,
        &[],
        Body::from_stream(ReaderStream::new(cleanup)),
    )
}

/// Wraps the temp zip so the file is removed after the response finishes.
pub(crate) struct CleanupFile {
    file: Option<Pin<Box<tokio::fs::File>>>,
    temp: Option<tempfile::TempPath>,
}

impl AsyncRead for CleanupFile {
    fn poll_read(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &mut ReadBuf<'_>,
    ) -> Poll<std::io::Result<()>> {
        match self.file.as_mut() {
            Some(file) => file.as_mut().poll_read(cx, buf),
            None => Poll::Ready(Ok(())),
        }
    }
}

impl Drop for CleanupFile {
    fn drop(&mut self) {
        self.file.take();
        self.temp.take();
    }
}

/// Why `build_dir_zip` leaves an entry out of the archive. The preflight scan
/// and the zip builder share this decision so the confirmation list matches
/// the skipped entries exactly.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum SkippedKind {
    Link,
    Special,
}

impl SkippedKind {
    fn reason(self) -> &'static str {
        match self {
            SkippedKind::Link => "链接文件",
            SkippedKind::Special => "特殊文件",
        }
    }
}

fn skipped_kind(file_type: walkdir::FileType) -> Option<SkippedKind> {
    if file_type.is_symlink() {
        Some(SkippedKind::Link)
    } else if !file_type.is_dir() && !file_type.is_file() {
        Some(SkippedKind::Special)
    } else {
        None
    }
}

/// List every entry `build_dir_zip` would skip. Paths are relative to `root`,
/// use `/` separators, keep no top-level prefix and sort by path. The scan
/// reads metadata only (never file contents) and stops at entry boundaries
/// when `cancel` is set, so FIFOs/sockets never block and the same read or
/// traversal errors as the zip builder surface as an error.
pub(crate) fn preflight_dir_zip(
    root: &Path,
    cancel: &CancelToken,
) -> std::io::Result<Vec<serde_json::Value>> {
    if cancel.is_cancelled() {
        return Err(cancelled_error());
    }
    let mut skipped: Vec<(String, &'static str)> = Vec::new();
    for entry in WalkDir::new(root).follow_links(false) {
        if cancel.is_cancelled() {
            return Err(cancelled_error());
        }
        let entry = entry.map_err(std::io::Error::other)?;
        let path = entry.path();
        if path == root {
            continue;
        }
        let Some(kind) = skipped_kind(entry.file_type()) else {
            continue;
        };
        let Ok(relative) = path.strip_prefix(root) else {
            continue;
        };
        skipped.push((relative.to_string_lossy().replace('\\', "/"), kind.reason()));
    }
    skipped.sort_by(|left, right| left.0.cmp(&right.0));
    Ok(skipped
        .into_iter()
        .map(|(path, reason)| serde_json::json!({ "path": path, "reason": reason }))
        .collect())
}

/// Build `<folder>/…` into a temp zip. Symlinks and special files are skipped
/// so a folder download cannot escape the served root.
pub(crate) fn build_dir_zip(
    root: &Path,
    prefix: &str,
    cancel: &CancelToken,
) -> std::io::Result<tempfile::TempPath> {
    if cancel.is_cancelled() {
        return Err(cancelled_error());
    }
    let zip_error = |error: zip::result::ZipError| std::io::Error::other(error.to_string());
    let mut temp = tempfile::Builder::new()
        .prefix("mirador-zip-")
        .suffix(".zip")
        .tempfile()?;
    {
        let mut writer = zip::ZipWriter::new(temp.as_file_mut());
        let file_options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated)
            .unix_permissions(0o644);
        let dir_options = file_options.unix_permissions(0o755);
        writer
            .add_directory(format!("{prefix}/"), dir_options)
            .map_err(zip_error)?;
        for entry in WalkDir::new(root).follow_links(false) {
            if cancel.is_cancelled() {
                return Err(cancelled_error());
            }
            let entry = entry.map_err(std::io::Error::other)?;
            let path = entry.path();
            if path == root {
                continue;
            }
            let file_type = entry.file_type();
            if skipped_kind(file_type).is_some() {
                continue;
            }
            let Ok(relative) = path.strip_prefix(root) else {
                continue;
            };
            let name = format!("{prefix}/{}", relative.to_string_lossy().replace('\\', "/"));
            if file_type.is_dir() {
                writer
                    .add_directory(format!("{name}/"), dir_options)
                    .map_err(zip_error)?;
                continue;
            }
            let mut file = std::fs::File::open(path)?;
            writer.start_file(name, file_options).map_err(zip_error)?;
            copy_with_cancel(&mut file, &mut writer, cancel)?;
        }
        if cancel.is_cancelled() {
            return Err(cancelled_error());
        }
        writer.finish().map_err(zip_error)?;
    }
    std::io::Write::flush(temp.as_file_mut())?;
    Ok(temp.into_temp_path())
}
