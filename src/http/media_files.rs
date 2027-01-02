//! Thin adapter over the file-type registry for directory rows and navigation.
//!
//! The authoritative MED-01 media extension table lives in `src/core/file_types.rs`
//! (`media_kind`); rows, navigation and MIME classification all query that
//! single source.

use std::ffi::OsStr;
use std::path::Path;

use crate::core::file_types::{self, FileClass};

/// 目录行与导航里可以交给全局媒体查看器的支持媒体类型。文件本身仍按原字节服务。
pub(crate) fn media_kind(path: &Path) -> Option<&'static str> {
    file_types::media_kind(path)
}

/// 目录行与导航的查看器入口类型：支持媒体返回 `image`/`video`/`audio`，
/// 其他可在查看器里提示“类型不支持”的媒体类文件返回 `unsupported`。
///
/// 该判定只决定查看器入口标记，不改变 `file_types` 分类、MIME、嗅探、原字节
/// 响应或安全边界：`media_kind` 仍是支持类型的唯一来源；`unsupported` 仅当
/// 登记表把文件归为 `Binary` 且 `mime_guess` 的扩展 MIME 以 `image/`、
/// `audio/` 或 `video/` 开头时成立，从而排除 TypeScript `.ts`/`.mts` 等文本
/// 类型（`mime_guess` 会把它们映射为视频 MIME）。PDF、归档与普通二进制仍
/// 保持无媒体标记。
pub(crate) fn media_open_kind(path: &Path) -> Option<&'static str> {
    if let Some(kind) = media_kind(path) {
        return Some(kind);
    }
    let name = path.file_name().and_then(OsStr::to_str)?;
    if file_types::class_for_name(name) != FileClass::Binary {
        return None;
    }
    let mime = mime_guess::from_path(path).first_raw()?;
    if mime.starts_with("image/") || mime.starts_with("audio/") || mime.starts_with("video/") {
        Some("unsupported")
    } else {
        None
    }
}
