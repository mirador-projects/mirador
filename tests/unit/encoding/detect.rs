//! Rust unit/contract tests for ENC-01..ENC-02 (encoding/detect).
//!
//! Each feature point lives in its own file under `unit/encoding/detect/` so
//! the 1500-line test-file limit stays satisfied. Shared router helpers are in
//! `support.rs`.

#[path = "detect/support.rs"]
mod support;

#[path = "detect/enc_01_detection_and_consumption.rs"]
mod enc_01_detection_and_consumption;

#[path = "detect/enc_02_charset_and_sniffing.rs"]
mod enc_02_charset_and_sniffing;
