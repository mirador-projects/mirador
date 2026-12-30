//! Archive unlock session, access state and entry-gate policy.
//!
//! Extracted from `archive_unlock.rs` so archive browsing and the unlock
//! endpoint share the per-request session without depending on each other:
//! `archive_walk` and `browse` use [`ArchiveAccess`], and the unlock route uses
//! it plus the walk module. This module has no dependency on either.
//!
//! Password handling rules:
//! - the password only travels in a POST body (JSON fetch or native form);
//!   the URL, access log, profile and rendered HTML never contain it;
//! - it is kept in `ArchiveUnlocks` (process memory, zeroized when the session
//!   ends) and as a SHA-256 fingerprint in the extraction cache key;
//! - a fresh entry or a refresh asks again from the outermost layer; links
//!   inside the archive and the one request right after an unlock reuse the
//!   cookie session, and subresources (images/styles) ride on it too;
//! - nested encrypted layers each get their own password round.

use std::path::Path;
use std::sync::Arc;

use axum::http::{HeaderMap, StatusCode, header};
use axum::response::Response;
use percent_encoding::percent_decode_str;
use zeroize::Zeroizing;

use crate::archive::{self, ArchiveRequest};
use crate::html_escape::escape_html;
use crate::path_policy::trim_leading_slashes;

use super::AppState;
use super::page::{Page, PageKind, error_page, gap_crumb_html, html_page, icon, page_crumbs};
use super::url::{RequestRoot, UrlSpace};

/// The cookie holding the opaque unlock-session id (never the password).
const ARCHIVE_COOKIE: &str = "mirador_archive_unlock";

/// One encrypted layer that still needs a password.
#[derive(Clone)]
pub(super) struct ArchivePrompt {
    /// Virtual path of the encrypted layer (`outer.zip/inner.zip`).
    pub archive_rel: String,
    /// File name shown to the reader (`inner.zip`).
    pub label: String,
    /// Where "取消" goes: the parent virtual/real directory.
    pub cancel_href: String,
}

impl ArchivePrompt {
    fn new(archive_rel: &str, outer_archive_rel: &str, urls: &UrlSpace) -> Self {
        let label = archive_rel
            .rsplit('/')
            .next()
            .unwrap_or(archive_rel)
            .to_string();
        let cancel_href = if archive_rel == outer_archive_rel {
            match outer_archive_rel.rsplit_once('/') {
                Some((parent, _)) if !parent.is_empty() => urls.dir(parent),
                _ => urls.root_home().to_string(),
            }
        } else {
            urls.dir(outer_archive_rel.trim_end_matches('/'))
        };
        Self {
            archive_rel: archive_rel.to_string(),
            label,
            cancel_href,
        }
    }
}

enum CookieAction {
    None,
    Set(String),
    Clear,
}

/// Per-request view of the browser's unlock session. Created from the cookie
/// in `handle_archive` (or by the unlock endpoint) and dropped at the end of
/// the request; the cookie is written back through `apply_cookie`.
pub(super) struct ArchiveAccess {
    /// Root scope for URLs, prompt cancel targets, unlock grants and Referer
    /// checks. Set once when the access is created for a request.
    root: RequestRoot,
    unlocks: archive::ArchiveUnlocks,
    secure: bool,
    session_id: Option<String>,
    session: Option<Arc<archive::UnlockSession>>,
    candidate: Option<Zeroizing<String>>,
    candidate_used: bool,
    denied_grants: bool,
    /// Set when a layer still needs a password (or the supplied one failed).
    pub pending: Option<ArchivePrompt>,
    /// Set when the candidate password was rejected by the current layer.
    pub bad_password: Option<archive::ArchiveError>,
    /// Last extraction error, for the JSON unlock endpoint.
    pub last_error: Option<archive::ArchiveError>,
    cookie_action: CookieAction,
    target_rel: String,
    raw_query: String,
    outer_archive_rel: String,
}

impl ArchiveAccess {
    pub(super) fn from_request(
        state: &AppState,
        root: &RequestRoot,
        headers: &HeaderMap,
        target_rel: &str,
        query: Option<&str>,
    ) -> Self {
        let cookie_id = session_cookie(headers);
        let session = cookie_id
            .as_deref()
            .and_then(|id| state.archive_unlocks.open(id));
        let session_id = session
            .as_ref()
            .map(|_| cookie_id.clone().unwrap_or_default());
        let target_rel = trim_leading_slashes(target_rel).to_string();
        Self {
            root: root.clone(),
            unlocks: state.archive_unlocks.clone(),
            secure: state.tls,
            session_id,
            session,
            candidate: None,
            candidate_used: false,
            denied_grants: false,
            pending: None,
            bad_password: None,
            last_error: None,
            cookie_action: CookieAction::None,
            target_rel,
            raw_query: query.unwrap_or("").to_string(),
            outer_archive_rel: String::new(),
        }
    }

    pub(super) fn with_candidate(mut self, password: Zeroizing<String>) -> Self {
        self.candidate = Some(password);
        self
    }

    pub(super) fn set_outer_archive(&mut self, archive_rel: &str) {
        self.outer_archive_rel = archive_rel.to_string();
    }

    pub(super) fn outer_archive_rel(&self) -> &str {
        &self.outer_archive_rel
    }

    pub(super) fn target_rel(&self) -> &str {
        &self.target_rel
    }

    pub(super) fn raw_query(&self) -> &str {
        &self.raw_query
    }

    /// Prompt for the layer named by `request`, with a cancel target derived
    /// from where the layer sits in the nesting chain.
    pub(super) fn prompt_for(&self, request: &ArchiveRequest) -> ArchivePrompt {
        let outer = if self.outer_archive_rel.is_empty() {
            request.archive_rel.as_str()
        } else {
            self.outer_archive_rel.as_str()
        };
        ArchivePrompt::new(&request.archive_rel, outer, &self.root.urls)
    }

    pub(super) fn has_grants(&self) -> bool {
        self.session.as_ref().is_some_and(|s| s.has_grants())
    }

    /// Password for one archive layer when this session unlocked it. Denied
    /// grants (fresh entry/refresh) never expose the session's passwords.
    pub(super) fn password_for(&self, archive: &Path) -> Option<Zeroizing<String>> {
        if self.denied_grants {
            return None;
        }
        let scope = self.root.entry.name.as_str();
        self.session.as_ref()?.password_for_scoped(scope, archive)
    }

    /// The one candidate password from an unlock POST; consumed at most once.
    pub(super) fn take_candidate(&mut self) -> Option<Zeroizing<String>> {
        if self.candidate_used {
            return None;
        }
        self.candidate_used = true;
        self.candidate.take()
    }

    /// Remember a verified password and keep the session (creating the
    /// cookie on first grant).
    pub(super) fn grant(&mut self, archive: &Path, password: &str) {
        let created = self.session.is_none();
        let scope = self.root.entry.name.as_str().to_string();
        let id = self
            .unlocks
            .grant_scoped(self.session_id.as_deref(), &scope, archive, password);
        if created || self.session_id.as_deref() != Some(id.as_str()) {
            self.cookie_action = CookieAction::Set(id.clone());
        }
        self.session_id = Some(id.clone());
        self.session = self.unlocks.open(&id);
    }

    pub(super) fn set_unlock_pass(&self) {
        if let Some(session) = &self.session {
            session.set_unlock_pass();
        }
    }

    fn take_unlock_pass(&self) -> bool {
        self.session
            .as_ref()
            .is_some_and(|session| session.take_unlock_pass())
    }

    pub(super) fn deny_grants(&mut self) {
        self.denied_grants = true;
    }

    pub(super) fn denied_grants(&self) -> bool {
        self.denied_grants
    }

    pub(super) fn revoke(&mut self) {
        if let Some(id) = self.session_id.take() {
            self.unlocks.revoke(&id);
            self.cookie_action = CookieAction::Clear;
        }
        self.session = None;
    }

    /// Attach the session cookie change (created, revoked, or unchanged).
    pub(super) fn apply_cookie(&mut self, response: &mut Response) {
        let secure = if self.secure { "; Secure" } else { "" };
        let value = match &self.cookie_action {
            CookieAction::None => return,
            CookieAction::Set(id) => {
                format!("{ARCHIVE_COOKIE}={id}; Path=/; HttpOnly; SameSite=Lax{secure}")
            }
            CookieAction::Clear => {
                format!("{ARCHIVE_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0{secure}")
            }
        };
        self.cookie_action = CookieAction::None;
        if let Ok(header_value) = axum::http::HeaderValue::from_str(&value) {
            response
                .headers_mut()
                .append(header::SET_COOKIE, header_value);
        }
    }
}

/// The cookie holding the opaque unlock-session id (never the password).
pub(super) fn session_cookie(headers: &HeaderMap) -> Option<String> {
    let cookie = headers.get(header::COOKIE)?.to_str().ok()?;
    for part in cookie.split(';') {
        let Some((name, value)) = part.trim().split_once('=') else {
            continue;
        };
        if name == ARCHIVE_COOKIE
            && !value.is_empty()
            && value.len() <= 128
            && value.bytes().all(|byte| byte.is_ascii_hexdigit())
        {
            return Some(value.to_string());
        }
    }
    None
}

/// A document navigation (as opposed to an image/style/fetch subresource).
/// Missing `Sec-Fetch-Dest` is treated as a page entry so non-browser clients
/// cannot skip the password prompt.
pub(super) fn is_document_request(headers: &HeaderMap) -> bool {
    match headers
        .get("sec-fetch-dest")
        .and_then(|value| value.to_str().ok())
    {
        Some(dest) => matches!(dest, "document" | "iframe" | "frame"),
        None => true,
    }
}

/// Chrome/Firefox mark reloads (F5, `location.reload()`) and the redirect that
/// follows a native form POST with `Cache-Control: max-age=0`; hard reloads
/// add `no-cache`/`Pragma`. The one-shot unlock pass set by a successful
/// unlock lets the post-unlock request through before this check applies.
pub(super) fn is_reload(headers: &HeaderMap) -> bool {
    let cache_control = headers
        .get(header::CACHE_CONTROL)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();
    let pragma = headers
        .get(header::PRAGMA)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();
    cache_control
        .split(',')
        .any(|directive| matches!(directive.trim(), "max-age=0" | "no-cache"))
        || pragma
            .split(',')
            .any(|directive| directive.trim() == "no-cache")
}

/// True when the Referer is a page inside the same archive tree. Used only to
/// decide whether an existing cookie session may be reused on an in-archive
/// link click (the cookie itself is the security boundary; a missing Referer
/// just asks again).
pub(super) fn referer_inside_archive(
    headers: &HeaderMap,
    archive_rel: &str,
    root_prefix: &str,
) -> bool {
    let archive_rel = archive_rel.trim_matches('/');
    if archive_rel.is_empty() {
        return false;
    }
    let Some(referer) = headers
        .get(header::REFERER)
        .and_then(|value| value.to_str().ok())
    else {
        return false;
    };
    let Some(path) = referer_path(headers, referer, root_prefix) else {
        return false;
    };
    path == archive_rel || path.starts_with(&format!("{archive_rel}/"))
}

fn referer_path(headers: &HeaderMap, referer: &str, root_prefix: &str) -> Option<String> {
    let without_fragment = referer.split('#').next().unwrap_or(referer);
    let without_query = without_fragment
        .split('?')
        .next()
        .unwrap_or(without_fragment);
    let path = if let Some(rest) = without_query
        .strip_prefix("http://")
        .or_else(|| without_query.strip_prefix("https://"))
    {
        let slash = rest.find('/')?;
        // Only same-origin pages count as "inside the archive": an external
        // page whose path happens to be `/a.zip/` must not reuse the session.
        let authority = &rest[..slash];
        let host = headers
            .get(header::HOST)
            .and_then(|value| value.to_str().ok())
            .unwrap_or("")
            .trim();
        if host.is_empty() || !authority.eq_ignore_ascii_case(host) {
            return None;
        }
        &rest[slash..]
    } else if without_query.starts_with('/') {
        without_query
    } else {
        return None;
    };
    // Decode both sides before stripping: the URL path may encode the root name
    // (`/%E6%96%87%E6%A1%A3/...`) while `root_prefix` already carries that
    // percent-encoded form, and browsers may also send literal UTF-8 paths.
    let decoded = percent_decode_str(path).decode_utf8().ok()?;
    let decoded_prefix = percent_decode_str(root_prefix).decode_utf8().ok()?;
    let without_leading = decoded.strip_prefix('/').unwrap_or(&decoded);
    let relative = match decoded_prefix.strip_prefix('/') {
        Some("") => without_leading,
        Some(prefix) => without_leading.strip_prefix(prefix)?,
        None => without_leading,
    };
    Some(relative.trim_matches('/').to_string())
}

/// Entry gate for archive document requests: reuse the session only for
/// in-archive link navigation (or the one request after an unlock); a refresh,
/// a new tab/typed URL or an external link drops the grants so the outermost
/// encrypted layer is asked again.
pub(super) fn apply_entry_gate(access: &mut ArchiveAccess, headers: &HeaderMap) {
    if !access.has_grants() || !is_document_request(headers) {
        return;
    }
    if access.take_unlock_pass() {
        return;
    }
    let root_prefix = access.root.urls.mount_prefix().to_string();
    if !is_reload(headers)
        && referer_inside_archive(headers, access.outer_archive_rel(), &root_prefix)
    {
        return;
    }
    access.deny_grants();
}

/// Response for a document that needs a password: the same page shell with a
/// `<dialog open>` password prompt (upgraded to a modal by the archive island;
/// the plain form POST still works without JS). No archive entries are read or
/// rendered before a password verifies.
pub(super) async fn unlock_page(
    state: &AppState,
    access: &ArchiveAccess,
    error: Option<&str>,
    is_head: bool,
) -> Response {
    let Some(prompt) = access.pending.clone() else {
        return error_page(
            state,
            Some(&access.root),
            StatusCode::BAD_REQUEST,
            "压缩包无法预览",
            is_head,
        )
        .await;
    };
    let target = access.target_rel();
    let query = access.raw_query();
    let label = escape_html(&prompt.label);
    let target_attr = escape_html(target);
    let query_attr = escape_html(query);
    let cancel_attr = escape_html(&prompt.cancel_href);
    let endpoint = format!("{}?__mirador=archive", access.root.urls.archive_api());
    let (error_hidden, error_text) = match error {
        Some(message) => ("", escape_html(message)),
        None => (" hidden", String::new()),
    };
    let dialog = format!(
        "<dialog class=\"archive-lock-dialog\" id=\"archive-unlock-dialog\" aria-modal=\"true\" \
         aria-labelledby=\"archive-unlock-title\" open data-archive-unlock=\"1\" \
         data-archive-endpoint=\"{endpoint}\" data-archive-path=\"{target_attr}\" \
         data-archive-query=\"{query_attr}\" data-archive-cancel=\"{cancel_attr}\">\
         <form class=\"archive-lock-form\" id=\"archive-unlock-form\" method=\"post\" action=\"{endpoint}\">\
         <input type=\"hidden\" name=\"path\" value=\"{target_attr}\">\
         <input type=\"hidden\" name=\"query\" value=\"{query_attr}\">\
         <div class=\"archive-lock-head\"><span class=\"archive-lock-icon\">{lock}</span>\
         <div class=\"archive-lock-heading\"><h2 class=\"archive-lock-title\" id=\"archive-unlock-title\">压缩包已加密</h2>\
         <p class=\"archive-lock-desc\">请输入 <strong id=\"archive-unlock-layer\">{label}</strong> 的密码以继续预览。</p></div></div>\
         <label class=\"archive-lock-field\"><span>密码</span>\
         <input class=\"archive-lock-input\" id=\"archive-unlock-password\" name=\"password\" type=\"password\" \
         maxlength=\"512\" autocomplete=\"off\" autocapitalize=\"off\" spellcheck=\"false\" \
         aria-required=\"true\" aria-describedby=\"archive-unlock-error\" autofocus></label>\
         <p class=\"archive-lock-hint\">密码只用于本次解锁，不会保存；刷新或重新进入时会再次询问。</p>\
         <p class=\"archive-lock-error\" id=\"archive-unlock-error\" role=\"alert\"{error_hidden}>{error_text}</p>\
         <div class=\"archive-lock-actions\"><a class=\"action\" id=\"archive-unlock-cancel\" href=\"{cancel_attr}\" data-loading-scene=\"generic\">取消</a>\
         <button class=\"action primary\" id=\"archive-unlock-submit\" type=\"submit\">解锁预览</button></div>\
         </form></dialog>",
        endpoint = escape_html(&endpoint),
        lock = icon("lock"),
    );
    let body = format!("<div class=\"content-card archive-lock-page\">{dialog}</div>");
    let trimmed = target.trim_end_matches('/');
    let crumb_kind = if target.ends_with('/') {
        PageKind::Dir
    } else {
        PageKind::Doc
    };
    let crumbs = page_crumbs(&access.root, trimmed, crumb_kind);
    let gap_crumb = gap_crumb_html(&crumbs);
    let title = trimmed.rsplit('/').next().unwrap_or("压缩包").to_string();
    html_page(
        state,
        Some(&access.root),
        StatusCode::OK,
        Page {
            title: "需要密码".to_string(),
            rel: trimmed.to_string(),
            kind: PageKind::Other,
            body,
            archive_unlock: true,
            dir_empty: false,
            dir_has_files: false,
            topbar_title: Some(title),
            gap_crumb,
            island_head: None,
        },
        is_head,
    )
    .await
}
