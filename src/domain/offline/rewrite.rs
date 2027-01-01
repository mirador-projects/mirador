use std::collections::BTreeMap;

use crate::core::html_escape::escape_html;
use crate::core::path_policy::{LinkResolution, LinkRules, resolve_doc_link};
use crate::domain::offline::refs::decode_html_entities;

pub(crate) fn relative_url(from_pkg: &str, target_pkg: &str) -> String {
    let from_parts: Vec<&str> = from_pkg.split('/').collect();
    let to_parts: Vec<&str> = target_pkg.split('/').collect();
    let from_dir = &from_parts[..from_parts.len().saturating_sub(1)];
    let to_dir = &to_parts[..to_parts.len().saturating_sub(1)];
    let mut common = 0;
    while common < from_dir.len() && common < to_dir.len() && from_dir[common] == to_dir[common] {
        common += 1;
    }
    let mut parts: Vec<String> = Vec::new();
    for _ in common..from_dir.len() {
        parts.push("..".to_string());
    }
    for part in &to_dir[common..] {
        parts.push((*part).to_string());
    }
    if let Some(last) = to_parts.last() {
        parts.push((*last).to_string());
    }
    if parts.is_empty() {
        ".".to_string()
    } else {
        parts.join("/")
    }
}

pub(crate) fn encode_url_segment(segment: &str) -> String {
    let mut out = String::with_capacity(segment.len());
    for ch in segment.chars() {
        if !ch.is_ascii() {
            out.push(ch);
            continue;
        }
        let encode = ch.is_ascii_control()
            || ch.is_ascii_whitespace()
            || matches!(
                ch,
                '%' | '#' | '?' | '&' | '"' | '\'' | '<' | '>' | '\\' | '`' | '{' | '}' | '|'
            );
        if encode {
            out.push_str(&format!("%{:02X}", ch as u8));
        } else {
            out.push(ch);
        }
    }
    out
}

pub(crate) fn encode_relative_url(path: &str) -> String {
    path.split('/')
        .map(|segment| {
            if segment == ".." || segment == "." {
                segment.to_string()
            } else {
                encode_url_segment(segment)
            }
        })
        .collect::<Vec<_>>()
        .join("/")
}

pub(crate) fn rewrite_url(
    current_rel: &str,
    current_pkg: &str,
    raw: &str,
    map: &BTreeMap<String, String>,
) -> String {
    let trimmed = raw.trim();
    // Target classification (external schemes, `//`, `#`, empty, query-only),
    // decoding, `.`/`..` folding and the raw query/fragment suffix come from
    // the shared `path_policy::resolve_doc_link` rules.
    let LinkResolution::InRoot { segments, suffix } =
        resolve_doc_link(trimmed, current_rel, LinkRules::OFFLINE)
    else {
        return trimmed.to_string();
    };
    if segments.is_empty() {
        return trimmed.to_string();
    }
    let target_rel = segments.join("/");
    let Some(target_pkg) = map.get(&target_rel) else {
        return trimmed.to_string();
    };
    let rel_url = encode_relative_url(&relative_url(current_pkg, target_pkg));
    format!("{rel_url}{suffix}")
}

pub(crate) fn rewrite_srcset(
    current_rel: &str,
    current_pkg: &str,
    value: &str,
    map: &BTreeMap<String, String>,
) -> String {
    value
        .split(',')
        .map(|candidate| {
            let trimmed = candidate.trim();
            if trimmed.is_empty() {
                return String::new();
            }
            let mut parts = trimmed.split_whitespace();
            let url = parts.next().unwrap_or("");
            let descriptor = parts.collect::<Vec<_>>().join(" ");
            let rewritten = rewrite_url(current_rel, current_pkg, url, map);
            if descriptor.is_empty() {
                rewritten
            } else {
                format!("{rewritten} {descriptor}")
            }
        })
        .collect::<Vec<_>>()
        .join(", ")
}

pub(crate) fn rewrite_html_text(
    text: &str,
    current_rel: &str,
    current_pkg: &str,
    map: &BTreeMap<String, String>,
) -> String {
    let mut out = String::with_capacity(text.len());
    let bytes = text.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        let ch = bytes[i] as char;
        if ch.is_ascii_alphabetic() || ch == '_' {
            let start = i;
            while i < bytes.len() && {
                let b = bytes[i] as char;
                b.is_ascii_alphanumeric() || b == '-' || b == '_'
            } {
                i += 1;
            }
            let name = &text[start..i];
            let lower = name.to_ascii_lowercase();
            out.push_str(name);
            if matches!(lower.as_str(), "href" | "src" | "poster" | "srcset") {
                let mut cursor = i;
                while cursor < bytes.len() && bytes[cursor].is_ascii_whitespace() {
                    cursor += 1;
                }
                if cursor < bytes.len() && bytes[cursor] == b'=' {
                    out.push_str(&text[i..=cursor]);
                    cursor += 1;
                    while cursor < bytes.len() && bytes[cursor].is_ascii_whitespace() {
                        out.push(bytes[cursor] as char);
                        cursor += 1;
                    }
                    if cursor < bytes.len() && (bytes[cursor] == b'"' || bytes[cursor] == b'\'') {
                        let quote = bytes[cursor] as char;
                        out.push(quote);
                        cursor += 1;
                        let value_start = cursor;
                        while cursor < bytes.len() && bytes[cursor] as char != quote {
                            cursor += 1;
                        }
                        let value = decode_html_entities(&text[value_start..cursor]);
                        let rewritten = if lower == "srcset" {
                            rewrite_srcset(current_rel, current_pkg, &value, map)
                        } else {
                            rewrite_url(current_rel, current_pkg, &value, map)
                        };
                        out.push_str(&escape_html(&rewritten));
                        if cursor < bytes.len() {
                            out.push(quote);
                            cursor += 1;
                        }
                        i = cursor;
                        continue;
                    }
                }
            }
            continue;
        }
        let c = text[i..].chars().next().unwrap();
        out.push(c);
        i += c.len_utf8();
    }
    out
}

pub(crate) fn rewrite_css_text(
    text: &str,
    current_rel: &str,
    current_pkg: &str,
    map: &BTreeMap<String, String>,
) -> String {
    let mut out = text.to_string();
    let lower = out.to_ascii_lowercase();
    let mut positions = Vec::new();
    let mut index = 0;
    while let Some(found) = lower[index..].find("url(") {
        let start = index + found + 4;
        let Some(end_rel) = out[start..].find(')') else {
            break;
        };
        let raw = out[start..start + end_rel].trim().to_string();
        let unquoted = raw.trim_matches(['"', '\'']).trim();
        positions.push((start, start + end_rel, unquoted.to_string()));
        index = start + end_rel + 1;
    }
    for (start, end, value) in positions.into_iter().rev() {
        let rewritten = rewrite_url(current_rel, current_pkg, &value, map);
        let escaped = rewritten.replace('\\', "\\\\").replace('"', "\\\"");
        out.replace_range(start..end, &format!("\"{escaped}\""));
    }
    out
}
