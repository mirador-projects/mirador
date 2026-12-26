//! Rust unit/contract tests for the archives category.
//!
//! Archive detection, extraction budgets, cache behaviour, link containment,
//! error classification and unlock sessions are exercised through the public
//! `mirador::archive` and `mirador::server` APIs. Browser interactions live in
//! `tests/integration/archives/browse.mjs`.
#[path = "unit/archives/browse.rs"]
mod browse;
