//! Text candidacy and chunked streaming decoding for the search scanner.
//!
//! Classification comes from the single `file_types` registry. Archives (by
//! name), media, PDFs and known binary MIME types never contribute content;
//! unknown extensions and extensionless files are sniffed from their first
//! 512 bytes. Candidate files are never loaded whole: a bounded initial window
//! chooses the encoding once (BOM → UTF-16 heuristic → UTF-8 → chardetng,
//! reusing `encoding::detect_prefix`), then `encoding_rs` decodes fixed-size
//! chunks incrementally and splits physical lines on `\n` (dropping a trailing
//! `\r`). Lines keep their complete displayed text — there is no size, line
//! count or line length cap — and only the current line plus the decode buffer
//! stay in memory. UTF-32 BOM input is skipped (path matches only).

use std::fs::File;
use std::io::Read;
use std::path::Path;

use crate::core::encoding;
use crate::core::file_types::FileClass;
use crate::domain::archive::types::ArchiveKind;

const SNIFF_BYTES: usize = 512;
/// Bytes read per decode step; the same window drives the one-time encoding
/// detection (`encoding::DETECT_WINDOW`).
const READ_CHUNK: usize = encoding::DETECT_WINDOW;

/// Stream the decoded physical lines of `path` to `on_line` until EOF or until
/// `on_line` returns `false` (the sink/client stopped).
///
/// Returns `false` when the file is not a content candidate, is unreadable or
/// starts with an unsupported UTF-32 BOM; `true` once its text was streamed.
/// `on_line` receives the 1-based physical line number and the complete
/// displayed line (split on `\n`, trailing `\r` removed; leading whitespace
/// and arbitrarily long lines are preserved verbatim).
pub(crate) fn stream_lines(
    path: &Path,
    class: FileClass,
    on_line: &mut dyn FnMut(usize, &str) -> bool,
) -> bool {
    if ArchiveKind::detect(path).is_some() {
        return false;
    }
    match class {
        FileClass::Markdown | FileClass::Html | FileClass::Xhtml | FileClass::Text => {}
        FileClass::Image | FileClass::Video | FileClass::Audio | FileClass::Pdf => return false,
        FileClass::Binary => {
            if !binary_candidate(path) {
                return false;
            }
        }
    }
    let Ok(mut file) = File::open(path) else {
        return false;
    };
    // Read one byte beyond the detection window so a full window is known to
    // be truncated while an exactly-sized file is still detected as complete.
    let mut buf = vec![0u8; READ_CHUNK + 1];
    let Ok(first_len) = fill(&mut file, &mut buf) else {
        return false;
    };
    let detect_len = first_len.min(READ_CHUNK);
    let truncated = first_len > READ_CHUNK;
    let Some(detected) = encoding::detect_prefix(&buf[..detect_len], true, truncated) else {
        return false;
    };
    let mut decoder = detected.encoding.new_decoder_with_bom_removal();
    let mut pending = buf[..first_len].to_vec();
    let mut eof = first_len < READ_CHUNK + 1;
    let mut carry = String::new();
    let mut decoded = String::new();
    let mut line_no = 0usize;
    loop {
        decoded.clear();
        // decode_to_string writes only into existing capacity, so reserve for
        // worst-case expansion and keep growing while it reports OutputFull
        // (this also flushes pending decoder state on the final call).
        decoded.reserve(pending.len().saturating_mul(4) + 64);
        let mut offset = 0usize;
        loop {
            let (result, read, _) = decoder.decode_to_string(&pending[offset..], &mut decoded, eof);
            offset += read;
            if result == encoding_rs::CoderResult::InputEmpty {
                break;
            }
            decoded.reserve((pending.len() - offset).saturating_mul(4) + 64);
        }
        carry.push_str(&decoded);
        if !drain_lines(&mut carry, &mut line_no, on_line) {
            return true;
        }
        if eof {
            break;
        }
        let Ok(read) = fill(&mut file, &mut buf[..READ_CHUNK]) else {
            return true;
        };
        pending.clear();
        pending.extend_from_slice(&buf[..read]);
        if read < READ_CHUNK {
            eof = true;
        }
    }
    if !carry.is_empty() {
        let line = carry.strip_suffix('\r').unwrap_or(&carry);
        line_no += 1;
        on_line(line_no, line);
    }
    true
}

/// Deliver every complete `\n`-terminated line currently in `carry`; returns
/// `false` when `on_line` stopped the scan. The remaining partial line stays
/// in `carry` for the next chunk.
fn drain_lines(
    carry: &mut String,
    line_no: &mut usize,
    on_line: &mut dyn FnMut(usize, &str) -> bool,
) -> bool {
    let mut start = 0usize;
    while let Some(offset) = carry[start..].find('\n') {
        let end = start + offset;
        let raw = &carry[start..end];
        let line = raw.strip_suffix('\r').unwrap_or(raw);
        *line_no += 1;
        if !on_line(*line_no, line) {
            return false;
        }
        start = end + 1;
    }
    if start > 0 {
        carry.drain(..start);
    }
    true
}

/// Read until `buf` is full or EOF, retrying interrupted reads.
fn fill(file: &mut File, buf: &mut [u8]) -> std::io::Result<usize> {
    let mut filled = 0usize;
    while filled < buf.len() {
        match file.read(&mut buf[filled..]) {
            Ok(0) => break,
            Ok(read) => filled += read,
            Err(error) if error.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(error) => return Err(error),
        }
    }
    Ok(filled)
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
        b"7z\xbc\xaf'\x1c",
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
