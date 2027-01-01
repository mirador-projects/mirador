//! Case-insensitive literal line matching and first-match character spans.
//!
//! The query and each complete displayed physical line are compared through
//! Rust's Unicode `to_lowercase()` mapping (not full case folding: `ß` does
//! not match `SS`). Lines are never trimmed or truncated: matching and the
//! returned span describe the full displayed physical line, including leading
//! whitespace and any text after the match. There is no snippet window; the
//! client renders the full line and the source page uses the first-match span
//! for `#L<n>C<start>-<end>`.

/// First match of the lowercased query in the complete displayed line.
///
/// Returns the 0-based char span in the original displayed line (start
/// inclusive, end exclusive), or `None` when the line does not contain the
/// query. `to_lowercase()` can change byte and character lengths (for example
/// `İ` expands to two code points), so lowercased byte offsets are mapped back
/// through the original char boundaries instead of slicing the lower string at
/// those offsets.
pub(crate) fn first_match(display_line: &str, query_lower: &str) -> Option<(usize, usize)> {
    if query_lower.is_empty() {
        return None;
    }
    // Use the same whole-string lowercase as literal containment (Rust applies
    // the Greek final-sigma rule contextually). Per-char lowercasing only
    // supplies the byte lengths for boundary mapping; sigma variants keep the
    // same byte length, so the boundaries describe the whole-string lowercase.
    let lower = display_line.to_lowercase();
    let mut boundaries: Vec<(usize, usize)> = Vec::new();
    let mut lower_byte = 0usize;
    for (orig_byte, ch) in display_line.char_indices() {
        boundaries.push((lower_byte, orig_byte));
        lower_byte += ch.to_lowercase().map(char::len_utf8).sum::<usize>();
    }
    if lower_byte != lower.len() {
        return None;
    }
    boundaries.push((lower.len(), display_line.len()));
    let lower_start = lower.find(query_lower)?;
    let lower_end = lower_start + query_lower.len();
    let start_index = boundaries
        .partition_point(|&(lower_byte, _)| lower_byte <= lower_start)
        .saturating_sub(1);
    let orig_start = boundaries[start_index].1;
    let end_index = boundaries.partition_point(|&(lower_byte, _)| lower_byte < lower_end);
    let orig_end = boundaries
        .get(end_index)
        .map_or(display_line.len(), |&(_, orig_byte)| orig_byte);
    let start_char = display_line[..orig_start].chars().count();
    let end_char = display_line[..orig_end].chars().count().max(start_char + 1);
    Some((start_char, end_char))
}
