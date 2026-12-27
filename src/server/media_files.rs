//! Media kind detection shared by directory rows and the site navigation.

use std::path::Path;

/// 目录行与导航里可以交给全局媒体查看器的媒体类型。文件本身仍按原字节服务。
pub(crate) fn media_kind(path: &Path) -> Option<&'static str> {
    let ext = path.extension()?.to_str()?.to_ascii_lowercase();
    match ext.as_str() {
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "avif" | "bmp" | "ico" | "svg" => Some("image"),
        "mp4" | "m4v" | "webm" | "ogv" | "mov" => Some("video"),
        "mp3" | "wav" | "ogg" | "oga" | "flac" | "m4a" | "aac" | "opus" => Some("audio"),
        _ => None,
    }
}
