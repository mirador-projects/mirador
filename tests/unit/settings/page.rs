//! SET-04..SET-11: settings page, save, help, TLS and root-list contracts.
//!
//! The scenario modules live under `tests/unit/settings/page/`; `harness.rs`
//! builds the real settings router around a temporary run unit.

#[path = "page/field_completeness.rs"]
mod field_completeness;
#[path = "page/harness.rs"]
mod harness;
#[path = "page/process_ready_cleanup.rs"]
mod process_ready_cleanup;
#[path = "page/set04.rs"]
mod set_04_link_session_lock;
#[path = "page/set05.rs"]
mod set_05_page_fields_shell;
#[path = "page/set06.rs"]
mod set_06_global_page;
#[path = "page/set07.rs"]
mod set_07_form_validation;
#[path = "page/set08.rs"]
mod set_08_save_confirm_feedback;
#[path = "page/set09.rs"]
mod set_09_help_disclosure;
#[path = "page/set10.rs"]
mod set_10_tls_editor_https;
#[path = "page/set11.rs"]
mod set_11_root_list_editor;
