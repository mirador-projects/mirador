//! Settings session issuance shared by the run-unit and global pages.
//!
//! Opening a valid link creates an in-memory session bound to the link hash
//! and sets the HTTP-only, SameSite=Strict cookie scoped to `/settings`; the
//! run-unit page additionally marks the cookie `Secure` when its origin uses
//! TLS. Both pages redirect to the clean settings URL after exchanging the
//! token, and both build the same expired-link message from the runtime's
//! display name (`--global` for the global process).

use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};

use axum::http::HeaderMap;
use axum::response::Response;

use crate::settings_link;
use crate::util::random_hex;

use super::super::http::see_other_with_headers;
use super::super::url::SETTINGS_CLEAN_URL;
use super::super::{RuntimeSettings, SettingsFlash, SettingsSession};
use super::process::{settings_cookie_name, settings_session_state};

/// Cookie name/value and attributes for one settings session. The run-unit
/// page over HTTPS marks it `Secure`; the global page is always plain HTTP.
fn session_cookie_header(runtime: &RuntimeSettings, session: &str, tls: bool) -> String {
    let mut cookie = format!(
        "{}={session}; Path=/settings; HttpOnly; SameSite=Strict",
        settings_cookie_name(runtime)
    );
    if tls {
        cookie.push_str("; Secure");
    }
    cookie
}

/// Issue a session bound to the validated link, expiring with it. Sessions
/// bound to a replaced link are dropped so old tabs cannot reuse them.
fn issue_session(runtime: &RuntimeSettings, record: &settings_link::LinkRecord) -> String {
    let session = random_hex(32);
    let now = Instant::now();
    let remaining = record
        .expires_unix
        .saturating_sub(settings_link::now_unix())
        .max(1);
    let mut sessions = runtime.settings_sessions.lock().unwrap();
    sessions.retain(|_, existing| existing.expires > now && existing.link_hash == record.hash);
    sessions.insert(
        session.clone(),
        SettingsSession {
            expires: now + Duration::from_secs(remaining),
            link_hash: record.hash.clone(),
            flash: None,
            last_seen: now,
            pending_lock: None,
        },
    );
    session
}

/// Exchange a validated link token for a session cookie and redirect to the
/// clean settings URL. Used by both settings origins; `tls` only controls the
/// `Secure` attribute.
pub(super) fn complete_link_access(
    runtime: &Arc<RuntimeSettings>,
    record: &settings_link::LinkRecord,
    tls: bool,
) -> Response {
    let session = issue_session(runtime, record);
    let cookie = session_cookie_header(runtime, &session, tls);
    see_other_with_headers(
        SETTINGS_CLEAN_URL,
        &[
            ("set-cookie", cookie.as_str()),
            ("referrer-policy", "no-referrer"),
        ],
    )
}

/// Message shown when a link expired or a session no longer matches it. The
/// runtime's display name is the run-unit name or `--global`, so one format
/// covers both origins.
pub(super) fn expired_link_message(runtime: &RuntimeSettings) -> String {
    format!(
        "设置链接已失效，请重新运行 mirador settings-link {} 生成新链接。",
        runtime.instance.unit_name()
    )
}

/// Outcome of resolving the page request's session after any link exchange.
pub(super) enum PageSession {
    /// Authenticated session with its remaining lifetime; `saved_flash` is
    /// true when a pending "saved" notice was consumed for this render.
    Active { session_ms: u64, saved_flash: bool },
    /// `ping=1` liveness probe with a live session.
    Ping,
    /// `ping=1` without a live session: answer 404 without rendering a page.
    MissingPing,
    /// No live session: render the origin's expired-link page.
    Ended,
}

/// Resolve the session for a settings page GET/HEAD. The caller handles the
/// `access` link-exchange branch first; from there both origins share the same
/// session lookup, `ping` probe, last-seen refresh and flash consumption.
pub(super) fn resolve_page_session(
    runtime: &Arc<RuntimeSettings>,
    headers: &HeaderMap,
    query: &HashMap<String, String>,
) -> PageSession {
    let Some((token, session_ms)) = settings_session_state(runtime, headers) else {
        if query.get("ping").is_some_and(|value| value == "1") {
            return PageSession::MissingPing;
        }
        return PageSession::Ended;
    };
    if query.get("ping").is_some_and(|value| value == "1") {
        return PageSession::Ping;
    }
    let saved_flash = {
        let mut sessions = runtime.settings_sessions.lock().unwrap();
        match sessions.get_mut(&token) {
            Some(session) => {
                session.last_seen = Instant::now();
                if session.flash == Some(SettingsFlash::Saved) {
                    session.flash.take();
                    true
                } else {
                    false
                }
            }
            None => false,
        }
    };
    PageSession::Active {
        session_ms,
        saved_flash,
    }
}
