use std::path::{Path, PathBuf};

use axum::http::StatusCode;
use percent_encoding::percent_decode_str;

use crate::core::path_policy::{ResolveError, resolve_under_async};

/// Whether the raw request path ends in `/` after percent-decoding. This also
/// catches `%2f`, which the router keeps distinct from a literal slash.
pub(crate) fn decoded_path_ends_with_slash(raw_path: &str) -> bool {
    percent_decode_str(raw_path)
        .decode_utf8()
        .map(|value| value.ends_with('/'))
        .unwrap_or(false)
}

pub(crate) async fn resolve_path(root: &Path, rel: &str) -> Result<PathBuf, StatusCode> {
    resolve_under_async(root, rel)
        .await
        .map_err(|error| match error {
            ResolveError::Escape | ResolveError::Outside => StatusCode::FORBIDDEN,
            ResolveError::NotFound => StatusCode::NOT_FOUND,
        })
}
