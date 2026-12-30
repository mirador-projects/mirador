//! Global settings page: `mirador settings-link --global`.
//!
//! This is a link-addressed process independent from run units. It edits the
//! shared formatter paths/tools; run-unit settings are not shown here. It
//! follows the same link/session rules as the run-unit page.
//!
//! Submodules split the former monolith by responsibility:
//! - `app`: route assembly for the standalone global settings origin;
//! - `commit`: upload-limit validation and the plugins/tools commit transaction;
//! - `page`: page/fragment rendering, paths banner, formatter fields, dialog;
//! - `process`: synthetic runtime/state and the on-demand process lifecycle;
//! - `save`: save handler orchestration and success responses;
//! - `stream`: NDJSON progress streaming and save payloads.
//!
//! Session issuance/lookup and the standalone document shell are shared with
//! the run-unit page via `session.rs` and `shell.rs`; the process shutdown loop
//! lives in `process.rs`. The public surface stays `GLOBAL_SETTINGS_CODE`,
//! `global_settings_app` and `run_global_settings_process`.

mod app;
mod commit;
mod page;
mod process;
mod save;
mod stream;

pub const GLOBAL_SETTINGS_CODE: &str = "global-settings";
const GLOBAL_DIR: &str = "global-settings";

pub use app::global_settings_app;
pub use process::run_global_settings_process;
