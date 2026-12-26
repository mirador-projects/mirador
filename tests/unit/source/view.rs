//! SRC-01..SRC-04: source and text pages.
//!
//! Shared helpers live in `view/support.rs`; each feature point has its own
//! module under `tests/unit/source/view/` so the 1500-line test-file limit
//! stays satisfied.

#[path = "view/support.rs"]
mod support;

#[path = "view/src_01_source_page_entry_head_actions_line_anchors.rs"]
mod src_01_source_page_entry_head_actions_line_anchors;

#[path = "view/src_02_chunked_source_worker_soft_wrap.rs"]
mod src_02_chunked_source_worker_soft_wrap;

#[path = "view/src_03_lightweight_source_mode.rs"]
mod src_03_lightweight_source_mode;

#[path = "view/src_04_find_copy_download_minimap_scroll_and_line_target.rs"]
mod src_04_find_copy_download_minimap_scroll_and_line_target;
