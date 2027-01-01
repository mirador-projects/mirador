//! SEC-03..SEC-05, SEC-10: CSP/nonce/security headers, path boundaries,
//! internal URL markers and multi-root routing boundaries.
//!
//! The security boundary lives in the custom layer: per-response CSP, path
//! normalization and canonicalization, and marker-based internal routing. HTTP
//! contracts go through `mirador::test_support::server::app` in-process; the integration suite
//! repeats the important branches against the real binary.

#[path = "boundary/support.rs"]
mod support;

#[path = "boundary/sec_03_csp_nonce_and_headers.rs"]
mod sec_03_csp_nonce_and_headers;

#[path = "boundary/sec_04_path_normalization_symlinks_special_files.rs"]
mod sec_04_path_normalization_symlinks_special_files;

#[path = "boundary/sec_05_internal_markers_and_real_files.rs"]
mod sec_05_internal_markers_and_real_files;

#[path = "boundary/_sec_10_support.rs"]
mod sec_10_support;

#[path = "boundary/sec_10_multi_root_boundary.rs"]
mod sec_10_multi_root_boundary;
