//! Thin adapter over the file-type registry for directory rows and navigation.
//!
//! The authoritative MED-01 media extension table lives in `src/core/file_types.rs`
//! (`media_kind`); rows, navigation and MIME classification all query that
//! single source.

use std::path::Path;

/// 目录行与导航里可以交给全局媒体查看器的媒体类型。文件本身仍按原字节服务。
pub(crate) fn media_kind(path: &Path) -> Option<&'static str> {
    crate::core::file_types::media_kind(path)
}
