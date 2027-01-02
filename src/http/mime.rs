#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Kind {
    Markdown,
    Html,
    Text,
    Binary,
}

#[derive(Debug, Clone)]
pub(crate) struct FileInfo {
    pub(crate) kind: Kind,
    pub(crate) mime: String,
}

use std::ffi::OsStr;
use std::path::Path;

use percent_encoding::{NON_ALPHANUMERIC, utf8_percent_encode};
use tokio::io::AsyncReadExt;

use crate::core::encoding;
use crate::core::file_types::{self, FileClass};
use crate::domain::archive;

pub(crate) async fn classify(path: &Path) -> FileInfo {
    let ext = path
        .extension()
        .and_then(OsStr::to_str)
        .unwrap_or("")
        .to_ascii_lowercase();
    let name = path.file_name().and_then(OsStr::to_str).unwrap_or("");
    // The extension facts (Markdown, HTML family, media kind, PDF, text) come
    // from the single `file_types` registry; sniffing and `mime_guess`
    // fallbacks below stay here.
    let class = file_types::class_for_name(name);

    if (is_text_ext(&ext) || is_text_name(name))
        && let Some(prefix) = read_prefix(path, 512).await
        && encoding::is_unsupported_utf32(&prefix)
    {
        return FileInfo {
            kind: Kind::Binary,
            mime: "application/octet-stream".to_string(),
        };
    }

    match class {
        FileClass::Markdown => {
            return FileInfo {
                kind: Kind::Markdown,
                mime: "text/markdown; charset=utf-8".to_string(),
            };
        }
        FileClass::Html => {
            return FileInfo {
                kind: Kind::Html,
                mime: "text/html".to_string(),
            };
        }
        FileClass::Xhtml => {
            return FileInfo {
                kind: Kind::Html,
                mime: "application/xhtml+xml".to_string(),
            };
        }
        // Images and audio/video are always raw media, even when their bytes
        // look like text to the sniffer (D3); media rows and direct requests
        // must agree on the raw bytes/MIME.
        FileClass::Image | FileClass::Video | FileClass::Audio => {
            return FileInfo {
                kind: Kind::Binary,
                mime: guess_binary_mime(&ext),
            };
        }
        FileClass::Pdf => {
            return FileInfo {
                kind: Kind::Binary,
                mime: "application/pdf".to_string(),
            };
        }
        FileClass::Text => {
            // Archive detection historically ran before the text branch, so
            // text-prefixed names such as `dockerfile.zip` stay archives.
            if archive::types::ArchiveKind::detect(path).is_some() {
                return FileInfo {
                    kind: Kind::Binary,
                    mime: guess_binary_mime(&ext),
                };
            }
            let mime = match ext.as_str() {
                "json" => "application/json",
                "xml" => "application/xml",
                _ => "text/plain",
            };
            return FileInfo {
                kind: Kind::Text,
                mime: format!("{mime}; charset=utf-8"),
            };
        }
        FileClass::Binary => {}
    }
    if archive::types::ArchiveKind::detect(path).is_some() {
        return FileInfo {
            kind: Kind::Binary,
            mime: guess_binary_mime(&ext),
        };
    }

    if sniff_text(path, ext.is_empty()).await == Some(true) {
        return FileInfo {
            kind: Kind::Text,
            mime: "text/plain; charset=utf-8".to_string(),
        };
    }
    FileInfo {
        kind: Kind::Binary,
        mime: guess_binary_mime(&ext),
    }
}

pub(crate) async fn read_prefix(path: &Path, limit: usize) -> Option<Vec<u8>> {
    let file = tokio::fs::File::open(path).await.ok()?;
    let mut buffer = Vec::new();
    file.take(limit as u64)
        .read_to_end(&mut buffer)
        .await
        .ok()?;
    Some(buffer)
}

pub(crate) async fn sniff_text(path: &Path, allow_bom: bool) -> Option<bool> {
    let mut file = tokio::fs::File::open(path).await.ok()?;
    let mut buffer = [0u8; 512];
    let read = file.read(&mut buffer).await.ok()?;
    let prefix = &buffer[..read];
    if allow_bom && encoding::is_unsupported_utf32(prefix) {
        return Some(false);
    }
    if allow_bom && encoding::has_utf16_bom(prefix) {
        return Some(true);
    }
    Some(!prefix.contains(&0))
}

pub(crate) fn is_text_ext(ext: &str) -> bool {
    crate::core::file_types::is_text_ext(ext)
}

pub(crate) fn is_text_name(name: &str) -> bool {
    crate::core::file_types::is_text_name(name)
}

pub(crate) fn guess_binary_mime(ext: &str) -> String {
    if ext.is_empty() {
        return "application/octet-stream".to_string();
    }
    if ext.eq_ignore_ascii_case("wasm") {
        return "application/wasm".to_string();
    }
    mime_guess::from_ext(ext)
        .first_raw()
        .unwrap_or("application/octet-stream")
        .to_string()
}

/// Viewer-only media MIME fallback for a binary extension outside the
/// `file_types` registry (e.g. `.tif`, `.heic`, `.avi`, `.mkv`, `.wma`,
/// `.m4b`). `media_files::media_open_kind` asks this only after
/// `file_types::class_for_name` says `Binary`, so text extensions that
/// `mime_guess` maps to video (`.ts`/`.mts`) never reach it. Keeping the
/// `mime_guess` lookup here preserves the module boundary documented in
/// `file_types`.
pub(crate) fn is_media_mime_guess(path: &Path) -> bool {
    mime_guess::from_path(path).first_raw().is_some_and(|mime| {
        mime.starts_with("image/") || mime.starts_with("audio/") || mime.starts_with("video/")
    })
}

pub(crate) fn content_type_with_charset(info: &FileInfo, charset: Option<&str>) -> String {
    // HTML/XHTML files keep their own BOM/meta/XML declaration encoding;
    // never force a charset on raw documents or their downloads/subresources.
    if is_html_mime(&info.mime) {
        return info.mime.clone();
    }
    match charset {
        Some(charset) => apply_charset(&info.mime, Some(charset)),
        None => content_type(info),
    }
}

pub(crate) fn is_html_mime(mime: &str) -> bool {
    let base = mime.split(';').next().unwrap_or(mime).trim();
    base.eq_ignore_ascii_case("text/html") || base.eq_ignore_ascii_case("application/xhtml+xml")
}

pub(crate) fn apply_charset(mime: &str, charset: Option<&str>) -> String {
    let Some(charset) = charset else {
        return mime.to_string();
    };
    if is_html_mime(mime) {
        return mime.split(';').next().unwrap_or(mime).trim().to_string();
    }
    let base = mime.split(';').next().unwrap_or(mime).trim();
    let textual = base.starts_with("text/") || base.contains("json") || base.ends_with("xml");
    if textual {
        format!("{base}; charset={}", charset.to_ascii_lowercase())
    } else {
        mime.to_string()
    }
}

pub(crate) fn content_type(info: &FileInfo) -> String {
    if info.mime.starts_with("text/") {
        if info.mime.contains("charset=") {
            info.mime.clone()
        } else {
            format!("{}; charset=utf-8", info.mime)
        }
    } else {
        info.mime.clone()
    }
}

/// Subresource requests (a stylesheet or a script inside an HTML preview) need
/// the real asset MIME. Navigation requests still get the source page.
pub(crate) fn raw_mime(path: &Path, info: &FileInfo) -> String {
    let ext = path
        .extension()
        .and_then(OsStr::to_str)
        .unwrap_or("")
        .to_ascii_lowercase();
    if let Some(mime) = file_types::html_mime_for_ext(&ext) {
        return mime.to_string();
    }
    let mime = match ext.as_str() {
        "css" => "text/css; charset=utf-8",
        "js" | "mjs" | "cjs" => "text/javascript; charset=utf-8",
        "json" | "map" => "application/json; charset=utf-8",
        "webmanifest" => "application/manifest+json; charset=utf-8",
        "xml" => "application/xml; charset=utf-8",
        "md" => "text/markdown; charset=utf-8",
        "txt" => "text/plain; charset=utf-8",
        "wasm" => "application/wasm",
        _ => {
            // Subresources and raw responses are real files: prefer the
            // extension MIME (e.g. .xhtml) over `classify`'s generic text MIME.
            // An extensionless file keeps `classify`'s text/binary decision.
            if ext.is_empty() {
                return content_type(info);
            }
            return mime_guess::from_ext(&ext)
                .first_raw()
                .map(str::to_string)
                .unwrap_or_else(|| content_type(info));
        }
    };
    mime.to_string()
}

pub(crate) fn content_disposition(name: &str) -> String {
    let fallback: String = name
        .chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_' | '.' | ' ') {
                ch
            } else {
                '_'
            }
        })
        .collect();
    let fallback = fallback.trim();
    let fallback = if fallback.is_empty() {
        "download"
    } else {
        fallback
    };
    let encoded = utf8_percent_encode(name, NON_ALPHANUMERIC);
    format!("attachment; filename=\"{fallback}\"; filename*=UTF-8''{encoded}")
}
