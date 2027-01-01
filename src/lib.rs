//! mirador library surface.
//!
//! The binary is a thin wrapper; modules are public so integration tests can
//! exercise the renderer and server without going through the process boundary.
//!
//! Accepted-boundary (test harness): the in-process harnesses under
//! `tests/unit/**` build `server::{RunningState, RuntimeSnapshot,
//! RuntimeSettings}` and read a few `AppState` fields directly. Those fields
//! stay `pub` so the shared test helper in `tests/support/runtime_fixture.rs`
//! can keep the harnesses aligned; a future `test-support` feature can replace
//! this with a narrow composition/accessor surface and make the fields private.

pub mod archive;
pub mod assets;
pub(crate) mod cancel;
pub mod cli;
pub mod config_dir;
pub mod encoding;
pub mod file_icons;
pub mod file_types;
pub mod fsutil;
mod html_escape;
pub mod instance;
pub mod instances_cli;
pub mod limits;
pub mod net_addr;
pub mod offline;
pub mod path_policy;
pub mod plugin;
mod plugins;
pub mod render;
pub mod roots;
pub mod server;
pub mod settings;
pub mod settings_link;
pub mod theme;
mod util;
