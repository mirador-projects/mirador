//! Rust unit/contract tests for the ui interaction subcategory (UI-06..UI-11).
//!
//! Each feature point owns one module file under `tests/unit/ui/interaction/`
//! so every test file stays within the repository test-size limit.

#[path = "interaction/ui_06_nav_layer.rs"]
mod ui_06_nav_layer;

#[path = "interaction/ui_07_loading.rs"]
mod ui_07_loading;

#[path = "interaction/ui_08_nojs.rs"]
mod ui_08_nojs;

#[path = "interaction/ui_09_a11y.rs"]
mod ui_09_a11y;

#[path = "interaction/ui_10_assets.rs"]
mod ui_10_assets;

#[path = "interaction/ui_11_copy.rs"]
mod ui_11_copy;
