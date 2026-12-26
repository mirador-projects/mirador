//! PLG-05..10: format providers, source-page formatting contract, /_format
//! error classification, Prettier workers, content-preservation gate and
//! formatter limits/uploads.
//!
//! Front-end pure functions (content gate, conservative layout, Prettier
//! options) cannot run inside Rust; their contract is pinned against the
//! actual TypeScript sources and exercised for real by the browser scenario.
//! Server-side formatter execution is covered with throwaway scripts only.

use std::collections::BTreeMap;
use std::path::Path;
use std::time::Duration;

use mirador::assets::{
    FORMATWORKER_CORE_JS, FORMATWORKER_JAVA_JS, TREE_SITTER_JAVA_WASM, WEB_TREE_SITTER_WASM,
};
use mirador::limits::{
    DEFAULT_FORMAT_MAX_CONCURRENCY, DEFAULT_FORMAT_MAX_OUTPUT_BYTES,
    DEFAULT_FORMAT_MAX_UPLOAD_BYTES, FormatLimits, Limits, MAX_FORMAT_CONCURRENCY,
    TEXT_FORMAT_MAX_OUTPUT_BYTES, TEXT_FORMAT_MAX_UPLOAD_BYTES, size_label,
};
use mirador::plugin::{
    FormatEngine, FormatFailure, FormatProvider, PluginHost, execute_format_provider,
    format_max_upload_limit, load_plugin_config,
};

use crate::host::{ControlEnv, EnvScope, lock_env, write_plain, write_script};

fn script(body: &str) -> String {
    format!("#!/bin/sh\n{body}\n")
}

fn overrides(pairs: &[(&str, bool)]) -> BTreeMap<String, bool> {
    pairs
        .iter()
        .map(|(id, value)| ((*id).to_string(), *value))
        .collect()
}

#[allow(clippy::too_many_arguments)]
fn sys_provider(
    id: &str,
    plugin_id: &str,
    extensions: &[&str],
    program: &Path,
    args: &[&str],
    fallback_args: &[&[&str]],
    env: &[(&str, &str)],
    timeout_ms: u64,
    priority: u16,
) -> FormatProvider {
    FormatProvider {
        id: id.to_string(),
        plugin_id: plugin_id.to_string(),
        label: id.to_string(),
        extensions: extensions.iter().map(|ext| ext.to_string()).collect(),
        file_names: Vec::new(),
        engine: FormatEngine::System {
            program: program.to_path_buf(),
            args: args.iter().map(|arg| arg.to_string()).collect(),
            fallback_args: fallback_args
                .iter()
                .map(|set| set.iter().map(|arg| arg.to_string()).collect())
                .collect(),
            env: env
                .iter()
                .map(|(key, value)| (key.to_string(), value.to_string()))
                .collect(),
            timeout_ms,
        },
        priority,
    }
}

fn prettier_provider(
    id: &str,
    plugin_id: &str,
    extensions: &[&str],
    priority: u16,
) -> FormatProvider {
    FormatProvider {
        id: id.to_string(),
        plugin_id: plugin_id.to_string(),
        label: id.to_string(),
        extensions: extensions.iter().map(|ext| ext.to_string()).collect(),
        file_names: Vec::new(),
        engine: FormatEngine::Prettier {
            parser: "json".to_string(),
            worker: "core",
        },
        priority,
    }
}

fn chain(host: &PluginHost, path: &str) -> Vec<String> {
    host.format_providers(Path::new(path))
        .into_iter()
        .map(|provider| provider.id.clone())
        .collect()
}

fn script_provider(dir: &Path, name: &str, body: &str, timeout_ms: u64) -> FormatProvider {
    let program = write_script(dir, name, &script(body));
    sys_provider(
        "test-provider",
        "test-plugin",
        &["txt"],
        &program,
        &[],
        &[],
        &[],
        timeout_ms,
        1,
    )
}

fn default_host() -> PluginHost {
    PluginHost::builtins()
}

async fn wait_file(path: &Path) {
    let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
    while !path.exists() {
        assert!(
            tokio::time::Instant::now() < deadline,
            "timed out waiting for {path:?}"
        );
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
}

fn source_text(path: &str) -> String {
    std::fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join(path)).unwrap()
}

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
