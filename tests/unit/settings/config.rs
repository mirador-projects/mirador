//! SET-01..SET-03: persisted configuration and global save transaction
//! contracts (`settings.toml`, global plugins + uploads save, `plugins.toml`).
//!
//! Pure file/CLI logic is exercised directly through the library surface in
//! temporary directories. Configuration-directory resolution and plugin config
//! reads/writes go through the explicit-directory APIs (`config_dir_from`,
//! `prepare_config_dir_from`, `plugins_path_display_in`, and the
//! `*_plugin_config*_in` / `format_max_upload_limit_in` family), and host
//! composition uses `PluginHost::load_with_env` with a `PluginHostEnv`, so
//! tests do not read the process-global `MIRADOR_CONFIG_DIR`.
//!
//! The child-process probe lives in `tests/unit/settings/config/_probe.rs`:
//!
//! - `helper_path()` reads paths passed through the child environment and
//!   refuses to run unless `MIRADOR_TEST_ISOLATED=1` marks a parent-launched
//!   child, so `cargo test -- --ignored` fails loudly instead of touching the
//!   real user configuration.
//! - `run_helper!` takes the helper module and function explicitly
//!   (`"config::isolated_env"`, `"helper_project_dirs_fallback"`), passes
//!   `MIRADOR_TEST_ISOLATED=1` plus the requested env vars, drains child
//!   stdout/stderr while waiting at most 30 seconds, and requires a successful
//!   exit with exactly `test result: ok. 1 passed`.
//!
//! The only remaining helper is `_isolated_env.rs::helper_project_dirs_fallback`
//! (the blank `MIRADOR_CONFIG_DIR` fallback depends on process-global
//! `HOME`/`XDG` state read by `ProjectDirs`). Its `#[ignore]` reason names the
//! single parent test that invokes it.
//!
//! Feature modules live in `tests/unit/settings/config/<module>.rs` and are
//! included here with `#[path]`, so the spec frontmatter unit paths stay
//! `tests/unit_settings.rs::config::set_01...` / `set_02...` / `set_03...`;
//! the remaining helper is listed as
//! `config::isolated_env::helper_project_dirs_fallback`.
//!
//! `config/overlay_roundtrip.rs` is an A2 configuration-contract module (not a
//! feature module): it locks all 27 persisted fields across stored / TOML /
//! effective / overlay / baseline round trips and the current TLS/plugins/
//! roots special-field rules.

use std::path::{Path, PathBuf};

const EMPTY_SHA256: &str = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
const MISSING_REVISION: &str = "missing";
const UNREADABLE_REVISION: &str = "unreadable";

fn sha256_bytes(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    let digest = Sha256::digest(bytes);
    let mut out = String::with_capacity(digest.len() * 2);
    for byte in digest {
        use std::fmt::Write as _;
        let _ = write!(&mut out, "{byte:02x}");
    }
    out
}

fn sha256_text(text: &str) -> String {
    sha256_bytes(text.as_bytes())
}

fn arg_list(items: &[&str]) -> Vec<String> {
    items.iter().map(|item| item.to_string()).collect()
}

#[cfg(unix)]
fn file_mode(path: &Path) -> u32 {
    use std::os::unix::fs::PermissionsExt;
    std::fs::metadata(path)
        .expect("metadata")
        .permissions()
        .mode()
        & 0o777
}

#[cfg(not(unix))]
fn file_mode(_path: &Path) -> u32 {
    0
}

/// Mode a plain new file gets under the current umask, used by low-level
/// `fsutil::WriteMode::Default` checks.
fn default_file_mode(dir: &Path) -> u32 {
    let probe = dir.join("__default_mode_probe");
    std::fs::write(&probe, b"probe").expect("write probe");
    file_mode(&probe)
}

#[cfg(not(windows))]
#[path = "config/_isolated_env.rs"]
mod isolated_env;
#[cfg(not(windows))]
#[path = "config/_probe.rs"]
mod probe;

#[path = "config/overlay_roundtrip.rs"]
mod overlay_roundtrip;
#[path = "config/set_01_settings_priority_tolerance_and_atomic_save.rs"]
mod set_01_settings_priority_tolerance_and_atomic_save;
#[path = "config/set_02_global_save_transaction.rs"]
mod set_02_global_save_transaction;
#[path = "config/set_03_plugins_shared_diagnostics_and_revision.rs"]
mod set_03_plugins_shared_diagnostics_and_revision;
