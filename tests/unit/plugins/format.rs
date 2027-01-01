//! PLG-05..10: format providers, source-page formatting contract, /_format
//! error classification, Prettier workers, content-preservation gate and
//! formatter limits/uploads.
//!
//! Front-end pure functions (content gate, conservative layout, Prettier
//! options) cannot run inside Rust; their contract is pinned against the
//! actual TypeScript sources and exercised for real by the browser scenario.
//! Server-side formatter execution is covered with throwaway scripts only;
//! shared harness lives in `common.rs`.

#[cfg(unix)]
use std::collections::BTreeMap;
use std::path::Path;
#[cfg(unix)]
use std::time::Duration;

use mirador::test_support::assets::{
    FORMATWORKER_CORE_JS, FORMATWORKER_JAVA_JS, TREE_SITTER_JAVA_WASM, WEB_TREE_SITTER_WASM,
};
use mirador::test_support::limits::{
    DEFAULT_FORMAT_MAX_CONCURRENCY, DEFAULT_FORMAT_MAX_OUTPUT_BYTES,
    DEFAULT_FORMAT_MAX_UPLOAD_BYTES, FormatLimits, Limits, MAX_FORMAT_CONCURRENCY,
    TEXT_FORMAT_MAX_OUTPUT_BYTES, TEXT_FORMAT_MAX_UPLOAD_BYTES, size_label,
};
use mirador::test_support::plugin::FormatFailure;
#[cfg(unix)]
use mirador::test_support::plugin::{PluginHost, execute_format_provider};

use crate::common::*;

#[path = "format/plg_05_providers_priority_candidates.rs"]
mod plg_05_providers_priority_candidates;
#[path = "format/plg_06_source_format_entry_contract.rs"]
mod plg_06_source_format_entry_contract;
#[path = "format/plg_07_format_contract_errors.rs"]
mod plg_07_format_contract_errors;
#[path = "format/plg_08_prettier_workers_languages.rs"]
mod plg_08_prettier_workers_languages;
#[path = "format/plg_09_content_gate_fallbacks.rs"]
mod plg_09_content_gate_fallbacks;
#[path = "format/plg_10_limits_upload_scope.rs"]
mod plg_10_limits_upload_scope;
