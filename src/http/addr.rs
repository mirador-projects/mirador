//! Listener address formatting shared by startup logging, the TLS redirect
//! fallback and settings preflight.
//!
//! Kept in its own module so `boot` and `tls` share host:port formatting
//! without depending on each other.

/// Format `host:port`, bracketing colon-containing IPv6 hosts.
pub(crate) fn format_addr(host: &str, port: u16) -> String {
    if host.contains(':') && !host.starts_with('[') {
        format!("[{host}]:{port}")
    } else {
        format!("{host}:{port}")
    }
}
