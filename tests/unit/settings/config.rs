//! SET-01..SET-03: persisted configuration and global save transaction
//! contracts (`settings.toml`, global plugins + uploads save, `plugins.toml`).
//!
//! Pure file/CLI logic is exercised directly through the library surface in
//! temporary directories. Functions that resolve `MIRADOR_CONFIG_DIR` read
//! process-global environment state, so each of those checks runs an ignored
//! helper in a child copy of this test binary with an isolated environment;
//! the parent asserts the child result and inspects the files it produced.
//!
//! Feature modules live in `tests/unit/settings/config/<module>.rs` and are
//! included here with `#[path]`, so the spec frontmatter unit paths stay
//! `tests/unit_settings.rs::config::<module>`.

use std::path::{Path, PathBuf};
use std::process::Command;

const EMPTY_SHA256: &str = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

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

fn helper_path(name: &str) -> PathBuf {
    assert!(
        std::env::var_os("MIRADOR_TEST_ISOLATED").is_some(),
        "isolated helpers only run from their parent test"
    );
    std::env::var_os(name)
        .map(PathBuf::from)
        .unwrap_or_else(|| panic!("isolated helper requires {name}"))
}

/// Run `helper_*` from this module in a child test binary with extra env vars.
macro_rules! run_helper {
    ($name:literal, $($key:literal => $value:expr),* $(,)?) => {{
        let module = module_path!();
        let module = module
            .strip_prefix(concat!(env!("CARGO_CRATE_NAME"), "::"))
            .unwrap_or(module);
        let full = format!("{module}::{}", $name);
        let mut command = Command::new(std::env::current_exe().expect("test binary"));
        command.args(["--exact", &full, "--ignored", "--nocapture"]);
        command.env("MIRADOR_TEST_ISOLATED", "1");
        $(command.env($key, $value);)*
        let output = command.output().expect("spawn isolated helper");
        let stdout = String::from_utf8_lossy(&output.stdout);
        assert!(
            output.status.success() && stdout.contains("1 passed"),
            "isolated helper {full} did not run exactly one passing test\n--- stdout ---\n{stdout}\n--- stderr ---\n{}",
            String::from_utf8_lossy(&output.stderr)
        );
        output
    }};
}

#[path = "config/set_01_settings_priority_tolerance_and_atomic_save.rs"]
mod set_01_settings_priority_tolerance_and_atomic_save;
#[path = "config/set_02_global_save_transaction.rs"]
mod set_02_global_save_transaction;
#[path = "config/set_03_plugins_shared_diagnostics_and_revision.rs"]
mod set_03_plugins_shared_diagnostics_and_revision;
