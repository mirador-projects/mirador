//! Text candidacy, bounded reads and decoding for the search scanner.
//!
//! Classification comes from the single `file_types` registry. Archives
//! (by name), media, PDFs and known binary MIME types never contribute
//! content; unknown extensions and extensionless files are sniffed from
//! their first 512 bytes. Reads stop at [`MAX_FILE_BYTES`] and decoding
//! reuses `encoding::decode` (BOM → UTF-16 heuristic → UTF-8 → chardetng);
//! UTF-32 BOM input decodes to `None` and only contributes path matches.

use std::fs::File;
use std::io::Read;
use std::path::Path;

use crate::archive::ArchiveKind;
use crate::encoding;
use crate::file_types::FileClass;

use super::MAX_FILE_BYTES;

const SNIFF_BYTES: usize = 512;

/// Decoded text content for content matching, or `None` when the file is not
/// a text candidate, is oversized, unreadable or uses an unsupported UTF-32
/// BOM. `had_errors` decoding still returns text (replacement characters are
/// searched as-is).
pub(super) fn read_text(path: &Path, class: FileClass) -> Option<String> {
    if ArchiveKind::detect(path).is_some() {
        return None;
    }
    match class {
        FileClass::Markdown | FileClass::Html | FileClass::Xhtml | FileClass::Text => {}
        FileClass::Image | FileClass::Video | FileClass::Audio | FileClass::Pdf => return None,
        FileClass::Binary => {
            if !binary_candidate(path) {
                return None;
            }
        }
    }
    let bytes = read_bounded(path)?;
    encoding::decode(&bytes, true).map(|decoded| decoded.text)
}

/// Known `text/*` MIME types are candidates; known non-text MIME types are
/// skipped; unknown extensions and extensionless names are sniffed.
fn binary_candidate(path: &Path) -> bool {
    match mime_guess::from_path(path).first_raw() {
        Some(mime) => mime.starts_with("text/"),
        None => read_prefix(path, SNIFF_BYTES).is_some_and(|prefix| prefix_is_text(&prefix)),
    }
}

/// The 512-byte sniff rule shared by search candidates: a UTF-32 BOM is not
/// text; a UTF-16 BOM is text even though its bytes contain NUL; other NUL
/// bytes mean binary; otherwise the prefix must not look like an archive.
fn prefix_is_text(prefix: &[u8]) -> bool {
    if encoding::is_unsupported_utf32(prefix) {
        return false;
    }
    if encoding::has_utf16_bom(prefix) {
        return true;
    }
    if prefix.contains(&0) {
        return false;
    }
    !looks_like_archive(prefix)
}

fn looks_like_archive(prefix: &[u8]) -> bool {
    const MAGICS: &[&[u8]] = &[
        b"PK\x03\x04",
        b"PK\x05\x06",
        b"PK\x07\x08",
        b"\x1f\x8b",
        b"7z\xbc\xaf\x27\x1c",
        b"\xfd7zXZ\x00",
        b"BZh",
    ];
    if MAGICS.iter().any(|magic| prefix.starts_with(magic)) {
        return true;
    }
    prefix.len() >= 262 && &prefix[257..262] == b"ustar"
}

fn read_prefix(path: &Path, limit: usize) -> Option<Vec<u8>> {
    let file = File::open(path).ok()?;
    let mut buffer = Vec::new();
    file.take(limit as u64).read_to_end(&mut buffer).ok()?;
    Some(buffer)
}

/// Bounded read: skip when metadata exceeds the limit, and also when the
/// actual bytes read do (the file may have grown after metadata).
fn read_bounded(path: &Path) -> Option<Vec<u8>> {
    let metadata = std::fs::metadata(path).ok()?;
    if !metadata.is_file() || metadata.len() > MAX_FILE_BYTES {
        return None;
    }
    let file = File::open(path).ok()?;
    let mut buffer = Vec::with_capacity(metadata.len().min(MAX_FILE_BYTES) as usize);
    file.take(MAX_FILE_BYTES + 1)
        .read_to_end(&mut buffer)
        .ok()?;
    if buffer.len() as u64 > MAX_FILE_BYTES {
        return None;
    }
    Some(buffer)
}
