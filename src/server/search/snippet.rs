//! Case-insensitive literal line matching and snippet windows.
//!
//! The query and each trimmed line are compared through Rust's Unicode
//! `to_lowercase()` mapping (not full case folding: `ß` does not match `SS`).
//! Snippets are pure text; the client renders them with text nodes. For a
//! line longer than [`SNIPPET_CHARS`] the window is centered on the first
//! match and `…` marks a trimmed side.

use super::SNIPPET_CHARS;

/// Whether a trimmed physical line contains the lowercased query.
pub(super) fn matches(trimmed_line: &str, query_lower: &str) -> bool {
    trimmed_line.to_lowercase().contains(query_lower)
}

/// Snippet text plus the first match's char span in the trimmed line.
pub(super) struct Snippet {
    pub(super) text: String,
    /// Char offsets of the first match in the trimmed line (end exclusive).
    pub(super) match_start: usize,
    pub(super) match_end: usize,
}

/// Build the plain-text snippet for a line that matched, together with the
/// first match's char span in the trimmed line.
pub(super) fn snippet(trimmed_line: &str, query_lower: &str) -> Snippet {
    let total_chars = trimmed_line.chars().count();
    let Some((match_start, match_end)) = first_match_char_span(trimmed_line, query_lower) else {
        return Snippet {
            text: take_chars(trimmed_line, 0, SNIPPET_CHARS),
            match_start: 0,
            match_end: 0,
        };
    };
    if total_chars <= SNIPPET_CHARS {
        return Snippet {
            text: trimmed_line.to_string(),
            match_start,
            match_end,
        };
    }
    let match_len = match_end.saturating_sub(match_start);
    let center = match_start + match_len / 2;
    let mut start = center.saturating_sub(SNIPPET_CHARS / 2);
    if start + SNIPPET_CHARS > total_chars {
        start = total_chars - SNIPPET_CHARS;
    }
    let end = start + SNIPPET_CHARS;
    let mut out = String::new();
    if start > 0 {
        out.push('…');
    }
    out.push_str(&take_chars(trimmed_line, start, end - start));
    if end < total_chars {
        out.push('…');
    }
    Snippet {
        text: out,
        match_start,
        match_end,
    }
}

fn take_chars(text: &str, skip: usize, take: usize) -> String {
    text.chars().skip(skip).take(take).collect()
}

/// Character span of the first case-insensitive match in the original line.
///
/// `to_lowercase()` can change byte and character lengths (for example
/// `İ` expands to two code points), so lowercased byte offsets are mapped
/// back through the original char boundaries instead of slicing the lower
/// string at those offsets.
fn first_match_char_span(trimmed_line: &str, query_lower: &str) -> Option<(usize, usize)> {
    // Use the same whole-string lowercase as `matches` (Rust applies the
    // Greek final-sigma rule contextually). Per-char lowercasing only supplies
    // the byte lengths for boundary mapping; sigma variants keep the same
    // byte length, so the boundaries describe the whole-string lowercase.
    let lower = trimmed_line.to_lowercase();
    let mut boundaries: Vec<(usize, usize)> = Vec::new();
    let mut lower_byte = 0usize;
    for (orig_byte, ch) in trimmed_line.char_indices() {
        boundaries.push((lower_byte, orig_byte));
        lower_byte += ch.to_lowercase().map(char::len_utf8).sum::<usize>();
    }
    if lower_byte != lower.len() {
        return None;
    }
    boundaries.push((lower.len(), trimmed_line.len()));
    let lower_start = lower.find(query_lower)?;
    let lower_end = lower_start + query_lower.len();
    let start_index = boundaries
        .partition_point(|&(lower_byte, _)| lower_byte <= lower_start)
        .saturating_sub(1);
    let orig_start = boundaries[start_index].1;
    let end_index = boundaries.partition_point(|&(lower_byte, _)| lower_byte < lower_end);
    let orig_end = boundaries
        .get(end_index)
        .map_or(trimmed_line.len(), |&(_, orig_byte)| orig_byte);
    let start_char = trimmed_line[..orig_start].chars().count();
    let end_char = trimmed_line[..orig_end].chars().count().max(start_char + 1);
    Some((start_char, end_char))
}
