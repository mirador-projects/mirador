//! UI shell unit/contract tests (UI-01..UI-05, UI-13).
//!
//! The feature modules live in `tests/unit/ui/shell/`; each one maps to a
//! `mod ui_0N_*` entry and its spec frontmatter.

#[path = "shell/common.rs"]
mod common;
#[path = "shell/ui_01_page_shell.rs"]
mod ui_01_page_shell;
#[path = "shell/ui_02_responsive.rs"]
mod ui_02_responsive;
#[path = "shell/ui_03_scroll.rs"]
mod ui_03_scroll;
#[path = "shell/ui_04_theme.rs"]
mod ui_04_theme;
#[path = "shell/ui_05_toc.rs"]
mod ui_05_toc;
#[path = "shell/ui_13_roots_page.rs"]
mod ui_13_roots_page;
