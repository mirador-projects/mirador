//! Media preview unit/contract tests: identity/bytes/MIME/security (MED-01),
//! island/playlist/opener contract (MED-02) and keyboard/fullscreen/motion
//! static contracts (MED-03).
//!
//! Each feature point lives in its own file under `unit/media/preview/` so the
//! 1500-line test-file limit stays satisfied. Shared helpers live in `common.rs`.

#[path = "preview/common.rs"]
mod common;

#[path = "preview/med_01_identity_bytes_mime_security.rs"]
mod med_01_identity_bytes_mime_security;

#[path = "preview/med_02_island_playlist_controls.rs"]
mod med_02_island_playlist_controls;

#[path = "preview/med_03_keyboard_focus_fullscreen_motion.rs"]
mod med_03_keyboard_focus_fullscreen_motion;
