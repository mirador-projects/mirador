//! Stateless opaque pagination cursors for global search.
//!
//! A cursor records how many walk entries one page already consumed, bound to
//! the trimmed query and the current root's mount prefix. It carries no server
//! state and never exposes paths or content. Tokens come from the client, so
//! every field is validated: a token for another query, another root, a
//! corrupted checksum or a non-canonical encoding is rejected (the handler
//! answers `invalid_cursor`) instead of silently restarting or skipping.

/// Cursor format version; bump when the field layout or checksum changes.
const VERSION: &str = "v1";
const HASH_HEX_LEN: usize = 16;
const FNV_OFFSET: u64 = 0xcbf2_9ce4_8422_2325;
const FNV_PRIME: u64 = 0x0000_0100_0000_01b3;
/// Domain separator so cursor checksums never collide with other FNV uses.
const DOMAIN: &[u8] = b"mirador-search-cursor\0v1\0";

/// Build the cursor that resumes after the first `skip_entries` walk entries.
///
/// Callers only encode a cursor when the next page can make progress, so
/// `skip_entries` is always at least 1.
pub fn encode_cursor(query: &str, root_prefix: &str, skip_entries: usize) -> String {
    let skip = skip_entries.to_string();
    let sum = checksum(&skip, query, root_prefix);
    format!("{VERSION}.{skip}.{sum}")
}

/// Decode a cursor for `query` and `root_prefix`; `None` for any token that
/// is malformed, tampered with, or bound to different parameters.
pub fn decode_cursor(token: &str, query: &str, root_prefix: &str) -> Option<usize> {
    let rest = token.strip_prefix(VERSION)?.strip_prefix('.')?;
    let (skip_text, sum) = rest.split_once('.')?;
    // Canonical decimal: ASCII digits only, no sign, no leading zero, at least 1.
    if skip_text.is_empty() || !skip_text.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    if skip_text.len() > 1 && skip_text.starts_with('0') {
        return None;
    }
    let skip: usize = skip_text.parse().ok()?;
    if skip == 0 {
        return None;
    }
    if sum.len() != HASH_HEX_LEN
        || !sum
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
    {
        return None;
    }
    if sum != checksum(skip_text, query, root_prefix) {
        return None;
    }
    Some(skip)
}

/// FNV-1a 64 over version, skip, query and root prefix, rendered as 16 hex
/// digits. The checksum covers every field (including the skip) so editing
/// any part of the token invalidates it.
fn checksum(skip_text: &str, query: &str, root_prefix: &str) -> String {
    let mut hash = fnv1a(DOMAIN, FNV_OFFSET);
    for field in [skip_text, query, root_prefix] {
        // Length-prefix each field: queries may contain any character (even
        // NUL through percent decoding), so separators alone are ambiguous.
        hash = fnv1a(&(field.len() as u64).to_le_bytes(), hash);
        hash = fnv1a(field.as_bytes(), hash);
    }
    format!("{hash:016x}")
}

fn fnv1a(bytes: &[u8], mut hash: u64) -> u64 {
    for &byte in bytes {
        hash ^= u64::from(byte);
        hash = hash.wrapping_mul(FNV_PRIME);
    }
    hash
}
