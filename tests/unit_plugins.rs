//! Rust unit/contract tests for the plugins category.
// Shell-script formatter probes are Unix-only; their shared helpers and
// imports stay compiled on Windows for the portable tests.
#![cfg_attr(windows, allow(dead_code, unused_imports))]
#[path = "unit/plugins/format.rs"]
mod format;
#[path = "unit/plugins/host.rs"]
mod host;
