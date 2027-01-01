//! Single navigation classifier shared by the app shell, the bypass-cookie
//! path and native-document handling.
//!
//! Top-level document navigation requires all of:
//! - \`Sec-Fetch-Site\` present (Fetch Metadata aware browser);
//! - \`Sec-Fetch-Mode: navigate\`;
//! - \`Sec-Fetch-Dest: document\` (missing dest means a direct response, never
//!   the shell; iframe/frame/object/embed destinations are never top-level);
//! - no \`Sec-Purpose\`/\`Purpose\` prefetch or prerender hint.
//!
//! Only such a navigation may enter the shell or consume the one-time bypass
//! cookie. Archive entry gating keeps treating iframe/frame document requests
//! as page entries so security prompts are not skipped.

use axum::http::HeaderMap;

fn header<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers.get(name).and_then(|value| value.to_str().ok())
}

/// True only for a top-level document navigation (strict Fetch Metadata
/// rule). Missing \`Sec-Fetch-Dest\`, frame-like destinations and prefetch or
/// prerender hints stay on the direct path and never consume the bypass cookie.
pub fn is_browser_navigation(headers: &HeaderMap) -> bool {
    if header(headers, "sec-fetch-site").is_none() {
        return false;
    }
    if !header(headers, "sec-fetch-mode").is_some_and(|mode| mode.eq_ignore_ascii_case("navigate"))
    {
        return false;
    }
    if !header(headers, "sec-fetch-dest").is_some_and(|dest| dest.eq_ignore_ascii_case("document"))
    {
        return false;
    }
    !header(headers, "sec-purpose")
        .or_else(|| header(headers, "purpose"))
        .is_some_and(|value| {
            let value = value.to_ascii_lowercase();
            value.contains("prefetch") || value.contains("prerender")
        })
}

/// A document navigation (as opposed to an image/style/fetch subresource).
/// Missing \`Sec-Fetch-Dest\` is treated as a page entry so non-browser clients
/// cannot skip the archive password prompt; iframe/frame remain document
/// requests for the archive gate and keep the sandboxed HTML boundary.
pub fn is_document_request(headers: &HeaderMap) -> bool {
    match header(headers, "sec-fetch-dest") {
        Some(dest) => matches!(
            dest.to_ascii_lowercase().as_str(),
            "document" | "iframe" | "frame"
        ),
        None => true,
    }
}
