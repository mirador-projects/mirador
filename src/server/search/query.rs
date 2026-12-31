//! Query parsing for the root-scoped search endpoint.
//!
//! Search does not use axum's `Query` extractor for `q`: its rejection is
//! plain text, while every search error is a JSON envelope. The raw query
//! string is parsed once: `+` and `%XX` decode to bytes and the result must
//! be valid UTF-8.

use std::collections::HashMap;

/// A rejected search query; [`SearchQueryError::code`] is the JSON `error`
/// value.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SearchQueryError {
    EmptyQuery,
    QueryTooLong,
    InvalidQuery,
    /// A supplied `cursor` is empty, malformed, or does not match the
    /// current query/root/scope.
    InvalidCursor,
    /// A supplied `scope` is not one of `all`, `name`, `content`.
    InvalidScope,
}

/// Search scope selected by the optional `scope` parameter.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SearchScope {
    /// Default: legacy mixed list (path hits first, then content hits).
    All,
    /// Name scope: files and directories ranked by name/path, no content.
    Name,
    /// Content scope: only files with matched content lines, no directories.
    Content,
}

impl SearchScope {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::All => "all",
            Self::Name => "name",
            Self::Content => "content",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "all" => Some(Self::All),
            "name" => Some(Self::Name),
            "content" => Some(Self::Content),
            _ => None,
        }
    }
}

impl SearchQueryError {
    pub fn code(self) -> &'static str {
        match self {
            Self::EmptyQuery => "empty_query",
            Self::QueryTooLong => "query_too_long",
            Self::InvalidQuery => "invalid_query",
            Self::InvalidCursor => "invalid_cursor",
            Self::InvalidScope => "invalid_scope",
        }
    }
}

/// Parse `q`: decode once, `trim()`, reject empty or over-long queries.
///
/// Duplicate `q` parameters keep the last value (the `HashMap` convention
/// used by every other internal endpoint). A malformed percent escape or
/// non-UTF-8 sequence in any parameter is `invalid_query`.
pub fn parse_query(raw: Option<&str>) -> Result<String, SearchQueryError> {
    let pairs = parse_pairs(raw, true).map_err(|_| SearchQueryError::InvalidQuery)?;
    let value = pairs
        .iter()
        .rev()
        .find(|(name, _)| name == "q")
        .map(|(_, value)| value.as_str())
        .unwrap_or("");
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err(SearchQueryError::EmptyQuery);
    }
    if trimmed.chars().count() > super::MAX_QUERY_CHARS {
        return Err(SearchQueryError::QueryTooLong);
    }
    Ok(trimmed.to_string())
}

/// Parse the optional `cursor` parameter: absent means first page; a present
/// value is kept verbatim for [`super::cursor::decode_cursor`]. An empty
/// value is already an invalid cursor. Duplicate `cursor` keeps the last one.
///
/// URL-level encoding problems in any parameter stay `invalid_query` (the
/// same strict pass as `q`); only cursor content problems are
/// `invalid_cursor`.
pub fn parse_cursor(raw: Option<&str>) -> Result<Option<String>, SearchQueryError> {
    let pairs = parse_pairs(raw, true).map_err(|_| SearchQueryError::InvalidQuery)?;
    let value = pairs
        .iter()
        .rev()
        .find(|(name, _)| name == "cursor")
        .map(|(_, value)| value.as_str());
    match value {
        None => Ok(None),
        Some("") => Err(SearchQueryError::InvalidCursor),
        Some(token) => Ok(Some(token.to_string())),
    }
}

/// Parse the optional `scope` parameter: absent means `all`; a present value
/// must be `all`, `name` or `content`. Empty or unknown values are
/// `invalid_scope`; duplicate `scope` keeps the last one. URL-level encoding
/// problems in any parameter stay `invalid_query`.
pub fn parse_scope(raw: Option<&str>) -> Result<SearchScope, SearchQueryError> {
    let pairs = parse_pairs(raw, true).map_err(|_| SearchQueryError::InvalidQuery)?;
    let value = pairs
        .iter()
        .rev()
        .find(|(name, _)| name == "scope")
        .map(|(_, value)| value.as_str());
    match value {
        None => Ok(SearchScope::All),
        Some(value) => SearchScope::parse(value).ok_or(SearchQueryError::InvalidScope),
    }
}

/// Lenient query map used for marker detection and ordinary-file fallback.
///
/// This mirrors what the axum `Query<HashMap<String, String>>` extractor
/// hands to the other internal routes: invalid encodings are replaced
/// instead of rejected, and a later duplicate wins.
pub(super) fn lenient_query(raw: Option<&str>) -> HashMap<String, String> {
    match parse_pairs(raw, false) {
        Ok(pairs) => pairs.into_iter().collect(),
        Err(()) => HashMap::new(),
    }
}

fn parse_pairs(raw: Option<&str>, strict: bool) -> Result<Vec<(String, String)>, ()> {
    let Some(raw) = raw else {
        return Ok(Vec::new());
    };
    let mut pairs = Vec::new();
    for part in raw.split('&') {
        if part.is_empty() {
            continue;
        }
        let (name, value) = match part.split_once('=') {
            Some((name, value)) => (name, Some(value)),
            None => (part, None),
        };
        let name = decode_component(name, strict)?;
        let value = match value {
            Some(value) => decode_component(value, strict)?,
            None => String::new(),
        };
        pairs.push((name, value));
    }
    Ok(pairs)
}

/// Decode one `application/x-www-form-urlencoded` component. In strict mode a
/// malformed escape or invalid UTF-8 is an error; otherwise bytes are
/// replaced lossily like `serde_urlencoded`.
fn decode_component(raw: &str, strict: bool) -> Result<String, ()> {
    let bytes = raw.as_bytes();
    let mut decoded = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        match bytes[index] {
            b'%' => {
                let escape = bytes
                    .get(index + 1)
                    .and_then(|byte| hex_value(*byte))
                    .zip(bytes.get(index + 2).and_then(|byte| hex_value(*byte)));
                match escape {
                    Some((high, low)) => {
                        decoded.push((high << 4) | low);
                        index += 3;
                    }
                    // Lenient decoding keeps a malformed escape literal so
                    // marker detection still reaches the handler, which then
                    // rejects `q` through the strict parse.
                    None if strict => return Err(()),
                    None => {
                        decoded.push(b'%');
                        index += 1;
                    }
                }
            }
            b'+' => {
                decoded.push(b' ');
                index += 1;
            }
            byte => {
                decoded.push(byte);
                index += 1;
            }
        }
    }
    match String::from_utf8(decoded) {
        Ok(text) => Ok(text),
        Err(_) if strict => Err(()),
        Err(error) => Ok(String::from_utf8_lossy(error.as_bytes()).into_owned()),
    }
}

fn hex_value(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}
