//! EXP-01..EXP-05: export entry/menu/permissions, PNG/PDF/print CSS, single-file
//! HTML resource embedding, recursive link export with partial confirm, and the
//! offline package/token security boundary.
//!
//! Client-side export orchestration runs in the browser (integration suite).
//! The modules here cover the public Rust surface (offline builder, server
//! routes, CSS/markup contracts) and lock the client contracts that cannot be
//! executed in Rust (constants, copy, no-JS/print rules, file:// invariants).

#[path = "web/support.rs"]
mod support;

#[path = "web/exp_01_entry_menu_and_permissions.rs"]
mod exp_01_entry_menu_and_permissions;

#[path = "web/exp_02_png_pdf_print_styles.rs"]
mod exp_02_png_pdf_print_styles;

#[path = "web/exp_03_standalone_html_embedding.rs"]
mod exp_03_standalone_html_embedding;

#[path = "web/exp_04_standalone_recursion_confirm.rs"]
mod exp_04_standalone_recursion_confirm;

#[path = "web/exp_05_offline_package_tokens_security.rs"]
mod exp_05_offline_package_tokens_security;
