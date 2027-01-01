//! mirador library surface.
//!
//! The binary is a thin CLI wrapper; all implementation modules are private.
//! Production exposes only the composition entry point. Integration/unit tests
//! access internal APIs through the `test-support` feature facade.

// Without `test-support`, internals re-exported only by the test facade are
// unreachable from the production entry point. Keep production builds warning
// free while clippy/test runs (feature enabled) still report dead code.
#![cfg_attr(not(feature = "test-support"), allow(dead_code))]

pub(crate) mod composition;
pub(crate) mod core;
pub(crate) mod domain;
pub(crate) mod http;
pub(crate) mod runtime;

#[cfg(feature = "test-support")]
pub mod test_support;

pub use composition::run;
