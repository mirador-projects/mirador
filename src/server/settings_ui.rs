//! Settings origin: pages, session/save handlers, templates and the
//! standalone settings-process runner.
//!
//! Moved out of `server.rs` as part of #161 (settings / instance configuration
//! subdomain). Behaviour, routes and copy are unchanged.
//!
//! Each submodule declares its own imports; this file only declares the module
//! tree and the narrow public surface consumed by `server.rs`.

mod process;
pub use process::{run_settings_process, settings_app};
mod global;
pub use global::{GLOBAL_SETTINGS_CODE, global_settings_app, run_global_settings_process};
mod editor;
mod form;
mod form_helpers;
mod formatter_validate;
mod global_tx;
mod page_form;
mod plugins;
mod roots;
mod save;
mod save_form;
mod session;
mod shell;
