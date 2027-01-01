//! Rust unit/contract tests for SEC-06..SEC-09 (security/http).
//!
//! Each feature point lives in its own file under `unit/security/http/` so the
//! 1500-line test-file limit stays satisfied. Shared helpers are in `common.rs`.

#[path = "http/common.rs"]
mod common;

#[path = "http/sec_06_html_documents_source_download.rs"]
mod sec_06_html_documents_source_download;

#[path = "http/sec_07_subresources_svg_and_headers.rs"]
mod sec_07_subresources_svg_and_headers;

#[path = "http/sec_08_methods_errors_cache_and_compression.rs"]
mod sec_08_methods_errors_cache_and_compression;

#[path = "http/sec_09_tls_secure_cookie_and_redirect.rs"]
mod sec_09_tls_secure_cookie_and_redirect;

#[path = "http/sec_11_connection_and_task_limits.rs"]
mod sec_11_connection_and_task_limits;

#[path = "http/url_encoding.rs"]
mod url_encoding;
