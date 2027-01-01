//! SET-01 `ProjectDirs` fallback helper for `MIRADOR_CONFIG_DIR`.
//!
//! All other config-directory coverage in SET-01 calls the explicit-directory
//! APIs directly (`config_dir_from`, `prepare_config_dir_from`,
//! `plugins_path_display_in`). Only the blank `MIRADOR_CONFIG_DIR` fallback
//! depends on process-global `HOME`/`XDG` state read by
//! `directories::ProjectDirs`, so it alone runs as a child process launched by
//! `config_dir_env_blank_falls_back_to_project_dirs` through `run_helper!`.
//! Running it directly (for example `cargo test -- --ignored`) panics in
//! `helper_path()` before touching the user's real configuration directory.

use super::probe::helper_path;

#[cfg(not(windows))]
#[test]
#[ignore = "invoked by config_dir_env_blank_falls_back_to_project_dirs"]
fn helper_project_dirs_fallback() {
    use mirador::test_support::settings::{config_dir, prepare_config_dir};
    let home = std::fs::canonicalize(helper_path("HOME")).unwrap();
    let dir = prepare_config_dir().expect("project config dir");
    assert!(
        dir.starts_with(&home),
        "{} should live under {}",
        dir.display(),
        home.display()
    );
    assert_eq!(
        dir.file_name().and_then(|name| name.to_str()),
        Some("mirador")
    );
    assert!(dir.is_dir());
    assert_eq!(config_dir().expect("config dir"), dir);
}
