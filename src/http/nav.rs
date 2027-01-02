//! Site-wide navigation: the `/_nav` payload, lazy directory loading and the
//! active-path spine.
//!
//! Moved out of `server.rs` as part of #170 (nav subdomain). Behaviour,
//! routes and payload fields are unchanged.

use std::collections::{HashMap, HashSet};
use std::ffi::OsStr;
use std::path::{Path, PathBuf};

use axum::Json;
use axum::extract::{Query, State};
use axum::http::{HeaderMap, Method, StatusCode, Uri, header};
use axum::response::{IntoResponse, Response};
use serde::Serialize;

use crate::core::cancel::{CancelGuard, CancelToken, cancelled_error};
use crate::core::file_types::{self, FileClass};
use crate::core::path_policy::{RelRules, is_contained, normalize_rel_with};
use crate::domain::archive;

use crate::http::html_files as html_plugin;
use crate::http::media_files as media_plugin;
use crate::http::routing::handle;
use crate::http::security::internal_marker;
use crate::http::state::AppState;
use crate::http::url::{RouteTarget, UrlSpace, resolve_route};

/// How many directory levels the initial navigation response contains. The
/// root's direct children are level 1; a level-3 directory is a placeholder
/// until the user expands it. The active path may extend one narrow spine
/// beyond this limit so the current file stays visible in one request.
const NAV_PRELOAD_DEPTH: usize = 3;
const NAV_PATH_MAX_LEN: usize = 4096;

#[derive(Serialize)]
struct NavPayload {
    root: String,
    partial: bool,
    tree: Vec<NavNode>,
}

#[derive(Serialize)]
struct NavDirPayload {
    root: String,
    dir: String,
    partial: bool,
    nodes: Vec<NavNode>,
}

#[derive(Serialize)]
struct NavNode {
    name: String,
    path: String,
    #[serde(rename = "type")]
    kind: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    href: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    file_kind: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    loading_scene: Option<&'static str>,
    /// Media viewer kind (`image`/`video`/`audio`/`unsupported`); absent for
    /// non-media files.
    #[serde(skip_serializing_if = "Option::is_none")]
    media: Option<&'static str>,
    /// `None` means "not loaded yet"; `Some([])` is a loaded empty directory.
    #[serde(skip_serializing_if = "Option::is_none")]
    children: Option<Vec<NavNode>>,
}

struct NavEntry {
    is_dir: bool,
    is_regular: bool,
    name: String,
    path: PathBuf,
    rel: String,
    sort_key: String,
}

fn nav_file_kind(path: &Path) -> &'static str {
    let name = path.file_name().and_then(OsStr::to_str).unwrap_or("");
    match file_types::class_for_name(name) {
        FileClass::Markdown => "doc",
        FileClass::Image => "image",
        FileClass::Pdf => "pdf",
        FileClass::Html | FileClass::Xhtml | FileClass::Text => "text",
        FileClass::Video | FileClass::Audio | FileClass::Binary => "binary",
    }
}

fn nav_link_scene(path: &Path) -> Option<&'static str> {
    if archive::types::ArchiveKind::detect(path).is_some() {
        return Some("extract");
    }
    if html_plugin::is_html_path(path) {
        return Some("preview");
    }
    match nav_file_kind(path) {
        "doc" => Some("preview"),
        "text" | "image" | "pdf" => Some("preview"),
        // 只有支持媒体（`media_kind`）使用 preview 场景；`unsupported` 只是
        // 查看器入口提示，文件本身按普通二进制处理，保持无 loading_scene。
        _ if media_plugin::media_kind(path).is_some() => Some("preview"),
        _ => None,
    }
}

fn nav_rel_path(root: &Path, path: &Path) -> String {
    path.strip_prefix(root)
        .unwrap_or(path)
        .to_string_lossy()
        .replace('\\', "/")
}

/// Split an internal nav path into safe components. Hidden names are ordinary
/// entries; only traversal and malformed forms are rejected.
pub(crate) fn nav_path_parts(raw: &str) -> Option<Vec<String>> {
    if raw.len() > NAV_PATH_MAX_LEN {
        return None;
    }
    normalize_rel_with(raw, RelRules::NAVIGATION).ok()
}

fn nav_active_spine(raw: &str) -> Option<HashSet<String>> {
    let parts = nav_path_parts(raw)?;
    let mut spine = HashSet::new();
    let mut prefix = String::new();
    for part in parts {
        if !prefix.is_empty() {
            prefix.push('/');
        }
        prefix.push_str(&part);
        spine.insert(prefix.clone());
    }
    Some(spine)
}

fn nav_dir_relative(raw: &str) -> Option<String> {
    let parts = nav_path_parts(raw)?;
    Some(parts.join("/"))
}

/// Read every entry in `dir` in the same way the directory listing does:
/// hidden names, `.DS_Store`, symlinks and special files are all included.
/// Directories stay directories; symlinks (including links to directories) and
/// special files become file-like navigation nodes, matching the listing's
/// non-following metadata.
fn read_nav_entries(
    root: &Path,
    dir: &Path,
    partial: &mut bool,
    cancel: &CancelToken,
) -> std::io::Result<Vec<NavEntry>> {
    if cancel.is_cancelled() {
        return Err(cancelled_error());
    }
    let read_dir = std::fs::read_dir(dir)?;
    let mut entries = Vec::new();
    for entry in read_dir {
        if cancel.is_cancelled() {
            return Err(cancelled_error());
        }
        let entry = match entry {
            Ok(entry) => entry,
            Err(error) => {
                eprintln!("nav: 目录 {} 中有条目无法读取: {error}", dir.display());
                *partial = true;
                continue;
            }
        };
        let name = entry.file_name().to_string_lossy().to_string();
        let file_type = match entry.file_type() {
            Ok(file_type) => file_type,
            Err(error) => {
                eprintln!("nav: 无法读取条目类型 {}: {error}", entry.path().display());
                *partial = true;
                continue;
            }
        };
        let is_dir = file_type.is_dir();
        let is_regular = file_type.is_file();
        entries.push(NavEntry {
            is_dir,
            is_regular,
            rel: nav_rel_path(root, &entry.path()),
            sort_key: name.to_lowercase(),
            name,
            path: entry.path(),
        });
    }
    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.sort_key.cmp(&b.sort_key))
    });
    Ok(entries)
}

#[allow(clippy::too_many_arguments)]
fn nav_children(
    root: &Path,
    urls: &UrlSpace,
    dir: &Path,
    depth: usize,
    max_depth: usize,
    spine: &HashSet<String>,
    partial: &mut bool,
    cancel: &CancelToken,
) -> std::io::Result<Vec<NavNode>> {
    if cancel.is_cancelled() {
        return Err(cancelled_error());
    }
    let entries = read_nav_entries(root, dir, partial, cancel)?;
    let mut nodes = Vec::with_capacity(entries.len());
    for entry in entries {
        if cancel.is_cancelled() {
            return Err(cancelled_error());
        }
        if entry.is_dir {
            let load_children = depth + 1 < max_depth || spine.contains(&entry.rel);
            let children = if load_children {
                match nav_children(
                    root,
                    urls,
                    &entry.path,
                    depth + 1,
                    max_depth,
                    spine,
                    partial,
                    cancel,
                ) {
                    Ok(children) => Some(children),
                    Err(error) => {
                        if cancel.is_cancelled() {
                            return Err(error);
                        }
                        eprintln!("nav: 无法读取目录 {}: {error}", entry.path.display());
                        *partial = true;
                        None
                    }
                }
            } else {
                None
            };
            nodes.push(NavNode {
                name: entry.name,
                path: entry.rel,
                kind: "dir",
                href: None,
                file_kind: None,
                loading_scene: None,
                media: None,
                children,
            });
        } else {
            nodes.push(NavNode {
                name: entry.name,
                href: Some(urls.page(&entry.rel)),
                path: entry.rel,
                kind: "file",
                file_kind: Some(nav_file_kind(&entry.path)),
                // Match directory rows: links and special files still render,
                // but they do not opt into a loading scene because the target
                // may be outside the root or not openable.
                loading_scene: if entry.is_regular {
                    nav_link_scene(&entry.path)
                } else {
                    None
                },
                media: media_plugin::media_open_kind(&entry.path),
                children: None,
            });
        }
    }
    Ok(nodes)
}

fn nav_payload(
    root: &Path,
    display_name: &str,
    urls: &UrlSpace,
    active: Option<&str>,
    cancel: &CancelToken,
) -> std::io::Result<NavPayload> {
    if cancel.is_cancelled() {
        return Err(cancelled_error());
    }
    let spine = active.and_then(nav_active_spine).unwrap_or_default();
    let mut partial = false;
    let tree = nav_children(
        root,
        urls,
        root,
        0,
        NAV_PRELOAD_DEPTH,
        &spine,
        &mut partial,
        cancel,
    )?;
    Ok(NavPayload {
        root: display_name.to_string(),
        partial,
        tree,
    })
}

fn nav_dir_payload(
    root: &Path,
    display_name: &str,
    urls: &UrlSpace,
    raw: &str,
    cancel: &CancelToken,
) -> Result<NavDirPayload, StatusCode> {
    if cancel.is_cancelled() {
        return Err(StatusCode::INTERNAL_SERVER_ERROR);
    }
    let rel = nav_dir_relative(raw).ok_or(StatusCode::NOT_FOUND)?;
    let mut path = root.to_path_buf();
    for part in rel.split('/') {
        if cancel.is_cancelled() {
            return Err(StatusCode::INTERNAL_SERVER_ERROR);
        }
        path.push(part);
        let metadata = std::fs::symlink_metadata(&path).map_err(|_| StatusCode::NOT_FOUND)?;
        if metadata.file_type().is_symlink() || !metadata.is_dir() {
            return Err(StatusCode::NOT_FOUND);
        }
    }
    let canonical = std::fs::canonicalize(&path).map_err(|_| StatusCode::NOT_FOUND)?;
    if !is_contained(&canonical, root) {
        return Err(StatusCode::FORBIDDEN);
    }
    let mut partial = false;
    let nodes = nav_children(
        root,
        urls,
        &canonical,
        NAV_PRELOAD_DEPTH,
        NAV_PRELOAD_DEPTH,
        &HashSet::new(),
        &mut partial,
        cancel,
    )
    .map_err(|error| {
        eprintln!("nav: 无法读取目录 {}: {error}", canonical.display());
        StatusCode::INTERNAL_SERVER_ERROR
    })?;
    Ok(NavDirPayload {
        root: display_name.to_string(),
        dir: rel,
        partial,
        nodes,
    })
}

fn nav_dir_error_text(status: StatusCode) -> &'static str {
    match status {
        StatusCode::FORBIDDEN => "目录不可访问",
        StatusCode::NOT_FOUND => "目录不存在",
        _ => "导航加载失败",
    }
}

pub(crate) async fn nav(
    State(state): State<AppState>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
    Query(query): Query<HashMap<String, String>>,
) -> Response {
    let route = resolve_route(state.roots(), uri.path());
    let matched = internal_marker(&query) == Some("nav")
        && matches!(
            &route.target,
            RouteTarget::Root { root, rel, .. }
                if rel == "_nav" && root.urls.is_multi() == !state.roots().is_single()
        );
    if !matched {
        return handle(State(state), method, uri, headers, Query(query)).await;
    }
    let Some(root) = route.target.root().cloned() else {
        return crate::http::error::file_not_found_page(&state, None, false).await;
    };
    let root_path = root.entry.path.clone();
    let root_label = root.display_name.clone();
    let display_name = root.display_name.clone();
    let urls = root.urls.clone();
    let dir = query.get("dir").cloned();
    let active = query.get("active").cloned();
    let verbose = state.verbose();
    let cancel_guard = CancelGuard::new();
    let cancel = cancel_guard.token();

    if let Some(dir) = dir {
        return match tokio::task::spawn_blocking(move || {
            let result = nav_dir_payload(&root_path, &display_name, &urls, &dir, &cancel);
            if verbose && cancel.is_cancelled() {
                eprintln!("nav: 请求已取消（客户端断开）");
            }
            result
        })
        .await
        {
            Ok(Ok(payload)) => {
                if payload.partial {
                    eprintln!("nav: 目录 {} 中部分条目无法读取", payload.dir);
                }
                ([(header::CACHE_CONTROL, "no-store")], Json(payload)).into_response()
            }
            Ok(Err(status)) => {
                eprintln!("nav: 目录加载失败 root={root_label}: {status}");
                (status, nav_dir_error_text(status)).into_response()
            }
            Err(error) => {
                eprintln!("nav: 导航任务失败 root={root_label}: {error}");
                (StatusCode::INTERNAL_SERVER_ERROR, "导航加载失败").into_response()
            }
        };
    }

    let cancel_move = cancel;
    match tokio::task::spawn_blocking(move || {
        let result = nav_payload(
            &root_path,
            &display_name,
            &urls,
            active.as_deref(),
            &cancel_move,
        );
        if verbose && cancel_move.is_cancelled() {
            eprintln!("nav: 请求已取消（客户端断开）");
        }
        result
    })
    .await
    {
        Ok(Ok(payload)) => {
            if payload.partial {
                eprintln!("nav: 部分目录无法读取，已返回不完整树");
            }
            ([(header::CACHE_CONTROL, "no-store")], Json(payload)).into_response()
        }
        Ok(Err(error)) => {
            eprintln!("nav: 构建导航失败 root={root_label}: {error}");
            (StatusCode::INTERNAL_SERVER_ERROR, "导航加载失败").into_response()
        }
        Err(error) => {
            eprintln!("nav: 导航任务失败 root={root_label}: {error}");
            (StatusCode::INTERNAL_SERVER_ERROR, "导航加载失败").into_response()
        }
    }
}
