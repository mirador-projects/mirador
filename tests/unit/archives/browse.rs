//! ARC-01..ARC-06: archive detection, virtual paths, nesting, budgets/cache,
//! link containment, encrypted unlock sessions and archive preview boundaries.
//!
//! Each feature point lives in its own file under `unit/archives/browse/` so
//! the 1500-line test-file limit stays satisfied. Shared HTTP/fixture helpers
//! are in `support.rs`.

#[path = "browse/support.rs"]
mod support;

#[path = "browse/arc_01_format_paths.rs"]
mod arc_01_format_paths;

#[path = "browse/arc_02_nested_depth.rs"]
mod arc_02_nested_depth;

#[path = "browse/arc_03_budget_cache_errors.rs"]
mod arc_03_budget_cache_errors;

#[path = "browse/arc_04_links_containment.rs"]
mod arc_04_links_containment;

#[path = "browse/arc_05_encrypted_unlock.rs"]
mod arc_05_encrypted_unlock;

#[path = "browse/arc_06_preview_nav_folder_zip.rs"]
mod arc_06_preview_nav_folder_zip;
