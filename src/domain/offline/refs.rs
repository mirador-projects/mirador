//! Offline package reference extraction: HTML/Markdown/CSS link discovery,
//! entity decoding and package-internal link target classification.

use crate::core::path_policy::{LinkResolution, LinkRules, resolve_doc_link};

pub(crate) fn decode_html_entities(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    let mut rest = value;
    while let Some(index) = rest.find('&') {
        out.push_str(&rest[..index]);
        let tail = &rest[index..];
        let Some(semicolon) = tail.find(';').filter(|&end| end <= 12) else {
            out.push('&');
            rest = &tail[1..];
            continue;
        };
        let entity = &tail[1..semicolon];
        let decoded = match entity {
            "amp" => Some('&'),
            "lt" => Some('<'),
            "gt" => Some('>'),
            "quot" => Some('"'),
            "apos" | "#39" | "#x27" | "#X27" => Some('\''),
            _ if entity.starts_with("#x") || entity.starts_with("#X") => {
                u32::from_str_radix(&entity[2..], 16)
                    .ok()
                    .and_then(char::from_u32)
            }
            _ if entity.starts_with('#') => {
                entity[1..].parse::<u32>().ok().and_then(char::from_u32)
            }
            _ => None,
        };
        if let Some(decoded) = decoded {
            out.push(decoded);
            rest = &tail[semicolon + 1..];
        } else {
            out.push('&');
            rest = &tail[1..];
        }
    }
    out.push_str(rest);
    out
}

/// Resolve an in-package link target against the document that contains it
/// with the shared document-link rules ([`LinkRules::OFFLINE`]). Returns the
/// normalized root-relative target path, or `None` for external, escaping,
/// empty or query/fragment-only targets.
pub(crate) fn package_link_target(base_doc: &str, raw: &str) -> Option<String> {
    match resolve_doc_link(raw, base_doc, LinkRules::OFFLINE) {
        LinkResolution::InRoot { segments, .. } if !segments.is_empty() => Some(segments.join("/")),
        _ => None,
    }
}

pub(crate) fn extract_html_refs(text: &str) -> Vec<String> {
    let mut refs = Vec::new();
    let bytes = text.as_bytes();
    let mut index = 0;
    while index < bytes.len() {
        let ch = bytes[index] as char;
        if ch.is_ascii_alphabetic() || ch == '_' {
            let start = index;
            while index < bytes.len() && {
                let b = bytes[index] as char;
                b.is_ascii_alphanumeric() || b == '-' || b == '_'
            } {
                index += 1;
            }
            let name = &text[start..index];
            let lower = name.to_ascii_lowercase();
            let wanted = matches!(lower.as_str(), "href" | "src" | "poster" | "srcset");
            let mut cursor = index;
            while cursor < bytes.len() && bytes[cursor].is_ascii_whitespace() {
                cursor += 1;
            }
            if wanted && cursor < bytes.len() && bytes[cursor] == b'=' {
                cursor += 1;
                while cursor < bytes.len() && bytes[cursor].is_ascii_whitespace() {
                    cursor += 1;
                }
                if cursor < bytes.len() && (bytes[cursor] == b'"' || bytes[cursor] == b'\'') {
                    let quote = bytes[cursor] as char;
                    cursor += 1;
                    let value_start = cursor;
                    while cursor < bytes.len() && bytes[cursor] as char != quote {
                        cursor += 1;
                    }
                    let value = &text[value_start..cursor];
                    if lower == "srcset" {
                        for candidate in value.split(',') {
                            if let Some(url) = candidate.split_whitespace().next() {
                                refs.push(url.to_string());
                            }
                        }
                    } else {
                        refs.push(value.to_string());
                    }
                    index = cursor;
                }
            }
            continue;
        }
        index += 1;
    }
    refs
}

pub(crate) fn extract_markdown_refs(text: &str) -> Vec<String> {
    let mut refs = extract_html_refs(text);
    let bytes = text.as_bytes();
    let mut mode = 0u8; // 1 = ordinary link, 2 = code span, 3 = fence
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'`' {
            let tick = bytes[index] as char;
            let _ = tick;
            if index + 1 < bytes.len() && bytes[index + 1] == b'`' {
                mode = if mode == 3 { 0 } else { 3 };
                index += 2;
                continue;
            }
            mode = if mode == 2 {
                0
            } else if mode == 0 {
                2
            } else {
                mode
            };
            index += 1;
            continue;
        }
        if mode == 0 && bytes[index] == b'\n' {
            // reset inline code state at line end
            mode = mode.min(1);
            index += 1;
            continue;
        }
        if mode <= 1 && bytes[index] == b']' && index + 1 < bytes.len() && bytes[index + 1] == b'('
        {
            let mut cursor = index + 2;
            while cursor < bytes.len() && bytes[cursor].is_ascii_whitespace() {
                cursor += 1;
            }
            let start = cursor;
            if cursor < bytes.len() && bytes[cursor] == b'<' {
                cursor += 1;
                let close_start = cursor;
                while cursor < bytes.len() && bytes[cursor] != b'>' {
                    cursor += 1;
                }
                refs.push(text[close_start..cursor.min(text.len())].to_string());
            } else {
                let mut depth = 0usize;
                while cursor < bytes.len() {
                    let Some(ch) = text[cursor..].chars().next() else {
                        break;
                    };
                    if ch == '(' {
                        depth += 1;
                    } else if ch == ')' && depth == 0 {
                        break;
                    } else if ch == ')' {
                        depth -= 1;
                    } else if ch.is_whitespace() {
                        break;
                    }
                    cursor += ch.len_utf8();
                }
                refs.push(text[start..cursor].to_string());
            }
            index = cursor;
            continue;
        }
        if mode == 2 && bytes[index] == b'`' {
            mode = 0;
        }
        let _ = mode;
        index += 1;
    }
    refs
}

pub(crate) fn extract_css_refs(text: &str) -> Vec<String> {
    let mut refs = Vec::new();
    let lower = text.to_ascii_lowercase();
    let mut index = 0;
    while let Some(found) = lower[index..].find("url(") {
        let start = index + found + 4;
        let Some(end_rel) = text[start..].find(')') else {
            break;
        };
        let value = text[start..start + end_rel]
            .trim()
            .trim_matches(['"', '\''])
            .trim();
        if !value.is_empty() {
            refs.push(value.to_string());
        }
        index = start + end_rel + 1;
    }
    let mut index = 0;
    while let Some(found) = lower[index..].find("@import") {
        let start = index + found + 7;
        let tail = &text[start..];
        let trimmed = tail.trim_start();
        let offset = start + (tail.len() - trimmed.len());
        let value = if let Some(rest) = trimmed.strip_prefix("url(") {
            rest.split(')')
                .next()
                .unwrap_or("")
                .trim()
                .trim_matches(['"', '\''])
        } else if let Some(rest) = trimmed.strip_prefix('"') {
            rest.split('"').next().unwrap_or("")
        } else if let Some(rest) = trimmed.strip_prefix('\'') {
            rest.split('\'').next().unwrap_or("")
        } else {
            ""
        };
        if !value.is_empty() {
            refs.push(value.to_string());
        }
        index = offset + value.len().max(1);
    }
    refs
}
