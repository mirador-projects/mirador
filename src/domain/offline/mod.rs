//! Complete offline package builder for the current Markdown document.
//!
//! The package keeps the root-relative directory layout, copies original
//! assets, renders reachable Markdown documents to offline HTML and copies
//! reachable HTML documents with their local links rewritten.
//!
//! Module split:
//! - refs: reference extraction and link-target classification;
//! - plan: resource collection and package path/entry planning;
//! - template: embedded fonts/CSS, page script and offline HTML shell;
//! - zip: package zip assembly and the public build entry points;
//! - html/rewrite: document normalization and resource rewriting.

pub(crate) mod html;
pub(crate) mod plan;
pub(crate) mod refs;
pub(crate) mod rewrite;
pub(crate) mod template;
pub(crate) mod zip;
