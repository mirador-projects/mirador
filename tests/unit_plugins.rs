//! Rust unit/contract tests for the plugins category.
// Shell-script formatter probes are Unix-only; the shared harness lives in
// `common.rs`, and the portable provider/record contracts compile on Windows.
#[path = "unit/plugins/common.rs"]
mod common;
#[path = "unit/plugins/format.rs"]
mod format;
#[path = "unit/plugins/host.rs"]
mod host;
