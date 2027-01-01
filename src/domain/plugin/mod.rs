//! Plugin domain: API types, host state, configuration, discovery, formatter
//! execution and identity probes. Built-in plugin composition lives in
//! `composition::plugins`; this module depends only on core and its own leaf
//! submodules.

pub(crate) mod config;
pub(crate) mod discovery;
pub(crate) mod format;
pub(crate) mod format_env;
pub(crate) mod host;
pub(crate) mod identity;
pub(crate) mod types;
