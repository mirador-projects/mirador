//! Search feature contracts (SCH-01..SCH-05).
//!
//! Each feature lives in its own underscore-free sibling module file so the
//! suite stays under the test-file size limit. Behaviour is exercised through
//! the public `app(state)` router (the search handler itself is crate-private)
//! and real fixture roots or temporary directories.

#[path = "query/support.rs"]
mod support;

#[path = "query/sch_01_entry_scope_and_matching.rs"]
mod sch_01_entry_scope_and_matching;

#[path = "query/sch_02_scope_priority_sort_and_groups.rs"]
mod sch_02_scope_priority_sort_and_groups;

#[path = "query/sch_03_batches_cursor_limits_and_continue.rs"]
mod sch_03_batches_cursor_limits_and_continue;

#[path = "query/sch_04_counts_truncation_empty_and_nojs.rs"]
mod sch_04_counts_truncation_empty_and_nojs;

#[path = "query/sch_05_links_line_targets_and_search_ui.rs"]
mod sch_05_links_line_targets_and_search_ui;
