//! Archive traversal: load/extract an archive layer, walk its virtual path and
//! render classified archive failures.
//!
//! Extracted from `browse.rs` so the unlock endpoint can verify a password by
//! walking the target without depending on directory browsing, and browsing can
//! use the walk without depending on the unlock route. This module depends on
//! `archive_access` only (not on `browse` or `archive_unlock`).

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::SystemTime;

use axum::http::{StatusCode, header};
use axum::response::Response;
use zeroize::Zeroizing;

use crate::core::path_policy::is_contained;
use crate::domain::archive::extract::safe_entry_path;
use crate::domain::archive::flight::ArchiveExtractError;
use crate::domain::archive::{self, types::ArchiveRequest, types::Extracted};

use crate::core::copy::{BUSY_ADVICE, BUSY_MESSAGE, BUSY_TITLE, RETRY_AFTER_SECS};
use crate::http::archive_access::{ArchiveAccess, unlock_page};
use crate::http::page::error::{error_page, error_page_titled};
use crate::http::paths::decoded_path_ends_with_slash;
use crate::http::state::AppState;
use crate::http::url::RequestRoot;

pub(crate) async fn load_archive(
    state: &AppState,
    root: &RequestRoot,
    request: &ArchiveRequest,
    is_head: bool,
    access: &mut ArchiveAccess,
) -> Result<Arc<Extracted>, Box<Response>> {
    // A password remembered by this browser session (or the one candidate
    // password from an unlock POST) is tried before asking again.
    if let Some(password) = access.password_for(&request.path) {
        match extract_archive_once(state, request, Some(password)).await {
            Ok(extracted) => return Ok(extracted),
            Err(ExtractFailure::PasswordRequired) => {}
            Err(ExtractFailure::Busy) => {
                return Err(Box::new(busy_page(state, root, is_head).await));
            }
            Err(ExtractFailure::Error(error))
                if error.kind == archive::error::ArchiveErrorKind::BadPassword =>
            {
                // The archive changed (or its password was rotated) after the
                // session grant: drop the stale session and ask again from the
                // outermost layer instead of showing a dead-end error page.
                access.revoke();
            }
            Err(ExtractFailure::Error(error)) => {
                access.last_error = Some(error.clone());
                return Err(Box::new(
                    archive_error_response(state, root, &error, is_head).await,
                ));
            }
        }
    }
    // Plain archives stay zero-touch: no password is needed or remembered.
    match extract_archive_once(state, request, None).await {
        Ok(extracted) => return Ok(extracted),
        Err(ExtractFailure::Busy) => {
            return Err(Box::new(busy_page(state, root, is_head).await));
        }
        Err(ExtractFailure::Error(error)) => {
            access.last_error = Some(error.clone());
            return Err(Box::new(
                archive_error_response(state, root, &error, is_head).await,
            ));
        }
        Err(ExtractFailure::PasswordRequired) => {}
    }
    // One unlock POST carries one candidate password; it is used for the
    // first layer that still needs one. A later encrypted layer is asked
    // separately on the next round.
    if let Some(candidate) = access.take_candidate() {
        match extract_archive_once(state, request, Some(candidate.clone())).await {
            Ok(extracted) => {
                access.grant(&request.path, &candidate);
                return Ok(extracted);
            }
            Err(ExtractFailure::PasswordRequired) => {}
            Err(ExtractFailure::Busy) => {
                return Err(Box::new(busy_page(state, root, is_head).await));
            }
            Err(ExtractFailure::Error(error)) => {
                access.last_error = Some(error.clone());
                if error.kind == archive::error::ArchiveErrorKind::BadPassword {
                    access.pending = Some(access.prompt_for(request));
                    access.bad_password = Some(error.clone());
                }
                return Err(Box::new(
                    archive_error_response(state, root, &error, is_head).await,
                ));
            }
        }
    }
    // Fresh entry/refresh: drop the grants so the outermost layer is asked
    // again. In-archive link navigation (and the request right after an
    // unlock) keeps the session and only asks for still-locked layers.
    if access.denied_grants() {
        access.revoke();
    }
    access.pending = Some(access.prompt_for(request));
    Err(Box::new(unlock_page(state, access, None, is_head).await))
}

enum ExtractFailure {
    PasswordRequired,
    /// Admission rejected the first extraction (concurrency full, queue full or
    /// wait timeout); callers render 503 + `Retry-After: 2`.
    Busy,
    Error(archive::error::ArchiveError),
}

async fn extract_archive_once(
    state: &AppState,
    request: &ArchiveRequest,
    password: Option<Zeroizing<String>>,
) -> Result<Arc<Extracted>, ExtractFailure> {
    match state
        .archive_store()
        .get_with_access_shared(request, password.as_ref().map(|p| p.as_str()))
        .await
    {
        Ok(extracted) => Ok(extracted),
        Err(ArchiveExtractError::Busy) => Err(ExtractFailure::Busy),
        Err(ArchiveExtractError::Archive(error)) => match error.kind {
            archive::error::ArchiveErrorKind::PasswordRequired => {
                Err(ExtractFailure::PasswordRequired)
            }
            _ => Err(ExtractFailure::Error(error)),
        },
    }
}

/// Busy (503) error page for archive previews and nested archive entries: the
/// regular error-page shell with the busy copy and `Retry-After: 2`.
async fn busy_page(state: &AppState, root: &RequestRoot, is_head: bool) -> Response {
    let mut response = error_page_titled(
        state,
        Some(root),
        StatusCode::SERVICE_UNAVAILABLE,
        BUSY_TITLE,
        BUSY_MESSAGE,
        BUSY_ADVICE,
        is_head,
    )
    .await;
    response.headers_mut().insert(
        header::RETRY_AFTER,
        axum::http::HeaderValue::from_static(RETRY_AFTER_SECS),
    );
    response
}

async fn archive_error_response(
    state: &AppState,
    root: &RequestRoot,
    error: &archive::error::ArchiveError,
    is_head: bool,
) -> Response {
    let status = if error.is_too_large() {
        StatusCode::PAYLOAD_TOO_LARGE
    } else {
        StatusCode::BAD_REQUEST
    };
    let copy = error.copy();
    error_page_titled(
        state,
        Some(root),
        status,
        copy.title,
        &copy.message,
        copy.advice,
        is_head,
    )
    .await
}

/// Where a walked virtual path ended up.
pub(crate) enum WalkKind {
    Dir,
    File,
    /// An archive that is allowed to be entered by the depth limit, but was
    /// requested as a file (`/a.zip/b.zip` without a trailing slash, a
    /// container download, or the static HTML origin).
    Container {
        size: u64,
    },
}

pub(crate) struct ArchiveWalk {
    /// Outermost-to-innermost extractions. Keeping every `Arc` alive for the
    /// duration of the request prevents cache eviction from deleting a parent
    /// tree while a nested entry is still being served.
    pub(crate) layers: Vec<Arc<Extracted>>,
    pub(crate) archive_size: u64,
    /// Virtual URL prefix of the innermost archive (`outer.zip/inner.zip`).
    pub(crate) archive_rel: String,
    /// Real path in the innermost extraction cache.
    pub(crate) path: PathBuf,
    /// Virtual rel of the target (`outer.zip/inner.zip/docs/a.md`).
    pub(crate) rel: String,
    pub(crate) kind: WalkKind,
}

/// Bad-walk outcomes share one error page.
#[derive(Clone, Copy)]
enum WalkFault {
    BadPath,
    NotFound,
    Forbidden,
}

impl WalkFault {
    fn status(self) -> StatusCode {
        match self {
            Self::BadPath => StatusCode::BAD_REQUEST,
            Self::NotFound => StatusCode::NOT_FOUND,
            Self::Forbidden => StatusCode::FORBIDDEN,
        }
    }

    fn message(self) -> &'static str {
        match self {
            Self::BadPath => "压缩包路径不正确",
            Self::NotFound => "压缩包中没有这个条目",
            Self::Forbidden => "无法打开这个地址",
        }
    }
}

async fn walk_fault(
    state: &AppState,
    root: &RequestRoot,
    fault: WalkFault,
    is_head: bool,
) -> Response {
    error_page(state, Some(root), fault.status(), fault.message(), is_head).await
}

/// Walk the segments after the outermost archive one layer at a time. An
/// archive file becomes the next layer only while `layers.len() < max_depth`;
/// at the limit (and for non-archive files) it is an ordinary entry, so a
/// deeper path through it is a plain 404. Extraction is lazy: no inner
/// archive is touched until its own path segment is requested.
#[allow(clippy::too_many_arguments)]
pub(crate) async fn walk_archive(
    state: &AppState,
    root: &RequestRoot,
    request: &ArchiveRequest,
    outer: Arc<Extracted>,
    raw_path: &str,
    query: &HashMap<String, String>,
    is_head: bool,
    access: &mut ArchiveAccess,
) -> Result<ArchiveWalk, Response> {
    let entry = request.entry_rel.trim_matches('/');
    let entry_path = match safe_entry_path(entry) {
        Ok(path) => path,
        Err(_) => {
            return Err(walk_fault(state, root, WalkFault::BadPath, is_head).await);
        }
    };
    let components: Vec<String> = entry_path
        .components()
        .map(|part| part.as_os_str().to_string_lossy().into_owned())
        .collect();
    let explicit_download = query.get("download").is_some_and(|value| value == "1");
    let trailing_slash = decoded_path_ends_with_slash(raw_path);
    let max_depth = state.archive_max_depth() as usize;
    let mut layers = vec![outer];
    let mut archive_rel = request.archive_rel.clone();
    let mut archive_size = request.size;
    let mut current_root = layers[0].root.clone();
    let mut inside = PathBuf::new();
    let mut index = 0usize;

    loop {
        if index >= components.len() {
            // The target is the root directory of the innermost archive.
            return Ok(ArchiveWalk {
                layers,
                archive_size,
                archive_rel: archive_rel.clone(),
                path: current_root,
                rel: archive_rel,
                kind: WalkKind::Dir,
            });
        }
        inside.push(&components[index]);
        let target = current_root.join(&inside);
        let canonical = match tokio::fs::canonicalize(&target).await {
            Ok(path) => path,
            Err(_) => {
                return Err(walk_fault(state, root, WalkFault::NotFound, is_head).await);
            }
        };
        // Every walk target, including materialized in-archive links, must
        // stay under the canonical root of the current extraction layer.
        let current_root_canon = tokio::fs::canonicalize(&current_root)
            .await
            .unwrap_or_else(|_| current_root.clone());
        if !is_contained(&canonical, &current_root_canon) {
            return Err(walk_fault(state, root, WalkFault::Forbidden, is_head).await);
        }
        let metadata = match tokio::fs::metadata(&canonical).await {
            Ok(metadata) => metadata,
            Err(_) => {
                return Err(walk_fault(state, root, WalkFault::NotFound, is_head).await);
            }
        };
        let inner_rel = format!(
            "{}/{}",
            archive_rel,
            inside.to_string_lossy().replace('\\', "/")
        );
        let last = index + 1 == components.len();
        if metadata.is_dir() {
            if last {
                return Ok(ArchiveWalk {
                    layers,
                    archive_size,
                    archive_rel,
                    path: canonical,
                    rel: inner_rel,
                    kind: WalkKind::Dir,
                });
            }
            index += 1;
            continue;
        }
        if !metadata.is_file() {
            return Err(walk_fault(state, root, WalkFault::NotFound, is_head).await);
        }
        let size = metadata.len();
        let mtime = metadata.modified().unwrap_or(SystemTime::UNIX_EPOCH);
        if let Some(kind) = archive::types::ArchiveKind::detect(&canonical)
            && layers.len() < max_depth
        {
            if last && (explicit_download || !trailing_slash) {
                return Ok(ArchiveWalk {
                    layers,
                    archive_size,
                    archive_rel: inner_rel.clone(),
                    path: canonical,
                    rel: inner_rel,
                    kind: WalkKind::Container { size },
                });
            }
            let next = ArchiveRequest {
                path: canonical,
                archive_rel: inner_rel.clone(),
                entry_rel: String::new(),
                kind,
                size,
                mtime,
            };
            let extracted = match load_archive(state, root, &next, is_head, access).await {
                Ok(extracted) => extracted,
                Err(response) => return Err(*response),
            };
            current_root = extracted.root.clone();
            layers.push(extracted);
            archive_rel = inner_rel;
            archive_size = size;
            inside = PathBuf::new();
            index += 1;
            continue;
        }
        // An archive past the depth limit, or an ordinary file. Nothing can
        // live below a file, and a file URL must not carry a trailing slash.
        if !last || trailing_slash {
            return Err(walk_fault(state, root, WalkFault::NotFound, is_head).await);
        }
        return Ok(ArchiveWalk {
            layers,
            archive_size,
            archive_rel,
            path: canonical,
            rel: inner_rel,
            kind: WalkKind::File,
        });
    }
}
