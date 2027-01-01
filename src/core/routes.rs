//! Central internal URL/marker constants and pure URL helpers shared by
//! runtime, domain and http layers. No literal marker concatenation elsewhere.

use crate::core::export_rules;

pub(crate) const SETTINGS_PATH: &str = "/settings";
pub(crate) const SETTINGS_LOCK_PATH: &str = "/settings/lock";
pub(crate) const SETTINGS_CLEAN_URL: &str = "/settings?__mirador=settings";

/// `?<marker>=<value>` query suffix for an internal endpoint.
pub(crate) fn internal_query(value: &str) -> String {
    format!("?{}={value}", export_rules::query_internal_marker())
}

/// Append the internal marker query to an existing path.
pub(crate) fn with_internal_marker(path: &str, value: &str) -> String {
    format!("{path}{}", internal_query(value))
}

/// Canonical settings link for an explicit origin and access token.
pub(crate) fn settings_link_url(origin: &str, token: &str) -> String {
    format!("{origin}{SETTINGS_CLEAN_URL}&access={token}")
}

/// HTTPS redirect location for the TLS listener (preserves historic bytes).
pub(crate) fn https_redirect_location(authority: &str, path: &str) -> String {
    format!("https://{authority}{path}")
}
