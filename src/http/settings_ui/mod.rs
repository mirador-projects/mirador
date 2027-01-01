//! Settings origin: pages, session/save handlers, templates and the
//! standalone settings-process runner.
//!
//! Moved out of `server.rs` as part of #161 (settings / instance configuration
//! subdomain). Behaviour, routes and copy are unchanged.
//!
//! Each submodule declares its own imports; this file only declares the module
//! tree and the narrow public surface consumed by `server.rs`.

pub(crate) mod editor;
pub(crate) mod form;
pub(crate) mod form_helpers;
pub(crate) mod formatter_validate;
pub(crate) mod global;
pub(crate) mod global_tx;
pub(crate) mod page_form;
pub(crate) mod plugins;
pub(crate) mod preflight;
pub(crate) mod process;
pub(crate) mod response;
pub(crate) mod roots;
pub(crate) mod save;
pub(crate) mod save_form;
pub(crate) mod session;
pub(crate) mod shell;
pub(crate) mod state_sync;
pub(crate) mod tls_form;
pub(crate) mod upload;
