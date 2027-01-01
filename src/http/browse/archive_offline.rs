//! Offline packages for Markdown entries inside archives.
//!
//! Archive entries live in an extraction cache tree, not under the real served
//! root. Eligible offline requests therefore build the package from the
//! innermost extraction root and the entry path relative to that tree, so real
//! root files never leak into the package. Eligibility gates, token binding to
//! the virtual rel and prepare/download semantics stay shared with the regular
//! `export_route::offline_package` pipeline.

use std::collections::HashMap;

use axum::response::Response;

use crate::http::archive_walk::ArchiveWalk;
use crate::http::export_route::offline_package_with_source;
use crate::http::mime::Kind;
use crate::http::mime::classify;
use crate::http::state::AppState;
use crate::http::url::RequestRoot;

/// Handle an eligible `?__mirador=offline` request for one archive file.
///
/// Returns `None` when the request is not an offline export, when an existing
/// gate rejects it (export plugin off, Markdown preview off, non-Markdown) or
/// when the entry cannot be mapped into its extraction tree. The caller then
/// falls through to the ordinary file pipeline, keeping the previous errors
/// and behaviour.
pub(crate) async fn handle_offline(
    state: &AppState,
    root: &RequestRoot,
    walk: &ArchiveWalk,
    query: &HashMap<String, String>,
    is_head: bool,
) -> Option<Response> {
    if query.get("__mirador").map(String::as_str) != Some("offline") {
        return None;
    }
    if classify(&walk.path).await.kind != Kind::Markdown {
        return None;
    }
    let win_root = walk.layers.last()?.root.clone();
    let entry_rel = walk
        .path
        .strip_prefix(&win_root)
        .ok()?
        .to_str()?
        .replace('\\', "/");
    if entry_rel.is_empty() {
        return None;
    }
    Some(
        offline_package_with_source(
            state,
            root,
            &walk.rel,
            Some((win_root, entry_rel)),
            query,
            is_head,
        )
        .await,
    )
}
