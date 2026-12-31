//! Stateless opaque pagination cursors for global search.
//!
//! A cursor records a scope-bound position: for `all` and `content` it is the
//! number of walk entries one page already consumed; for `name` it is the
//! global rank offset of the next page. It is bound to the trimmed query and
//! the current root mount prefix as well as the scope, carries no server state
//! and never exposes paths or content. Tokens come from the client, so every
//! field is validated: a token for another scope, query or root, a corrupted
//! checksum or a non-canonical encoding is rejected (the handler answers
//! `invalid_cursor`) instead of silently restarting or skipping.

use super::query::SearchScope;

/// Cursor format version; bump when the field layout or checksum changes.
/// `v2` adds the scope field and replaces the old `v1.<n>.<sum>` tokens.
const VERSION: &str = "v2";
const HASH_HEX_LEN: usize = 16;
const FNV_OFFSET: u64 = 0xcbf2_9ce4_8422_2325;
const FNV_PRIME: u64 = 0x0000_0100_0000_01b3;
/// Domain separator so cursor checksums never collide with other FNV uses.
const DOMAIN: &[u8] = b"mirador-search-cursor\0v2\0";

/// Build the cursor for `scope`: for `all`/`content` `position` is the number
/// of walk entries to skip; for `name` it is the global rank offset. Callers
/// only encode a cursor when the next page can make progress, so `position` is
/// always at least 1.
pub fn encode_cursor(
    scope: SearchScope,
    query: &str,
    root_prefix: &str,
    position: usize,
) -> String {
    let position_text = position.to_string();
    let sum = checksum(scope.as_str(), &position_text, query, root_prefix);
    format!("{VERSION}.{}.{}.{}", scope.as_str(), position_text, sum)
}

/// Decode a cursor for `scope`, `query` and `root_prefix`; `None` for any token
/// that is malformed, tampered with, or bound to different parameters.
pub fn decode_cursor(
    token: &str,
    scope: SearchScope,
    query: &str,
    root_prefix: &str,
) -> Option<usize> {
    let rest = token.strip_prefix(VERSION)?.strip_prefix('.')?;
    let (scope_text, rest) = rest.split_once('.')?;
    if scope_text != scope.as_str() {
        return None;
    }
    let (position_text, sum) = rest.split_once('.')?;
    // Canonical decimal: ASCII digits only, no sign, no leading zero, at least 1.
    if position_text.is_empty() || !position_text.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    if position_text.len() > 1 && position_text.starts_with('0') {
        return None;
    }
    let position: usize = position_text.parse().ok()?;
    if position == 0 {
        return None;
    }
    if sum.len() != HASH_HEX_LEN
        || !sum
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
    {
        return None;
    }
    if sum != checksum(scope.as_str(), position_text, query, root_prefix) {
        return None;
    }
    Some(position)
}

/// FNV-1a 64 over version, scope, position, query and root prefix, rendered as
/// 16 hex digits. The checksum covers every field (including the scope and
/// position) so editing any part of the token invalidates it.
fn checksum(scope: &str, position_text: &str, query: &str, root_prefix: &str) -> String {
    let mut hash = fnv1a(DOMAIN, FNV_OFFSET);
    for field in [scope, position_text, query, root_prefix] {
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
