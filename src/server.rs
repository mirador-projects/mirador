use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Instant, SystemTime};

use axum::Router;
use axum::extract::{Request, State};
use axum::http::{Uri, header};
use axum::middleware::{self, Next};
use axum::response::Response;
use axum::routing::{any, get};
use time::OffsetDateTime;
use tower_http::compression::CompressionLayer;

use crate::archive::{self, ArchiveStore};
use crate::instance::RuntimeContext;
use crate::limits::Limits;
use crate::plugin::PluginHost;
use crate::roots::RootSet;
use crate::settings::{EffectiveSettings, StoredSettings};
use crate::util::random_hex;

mod addr;
pub mod admission;
mod app_shell;
mod archive_access;
mod archive_unlock;
mod archive_walk;
mod asset_routes;
mod boot;
mod browse;
mod connections;
mod content;
mod dirzip;
mod document;
mod export_route;
mod file_service;
mod format_route;
mod html_files;
mod http;
mod media_files;
mod mime;
mod nav;
mod page;
mod page_icon;
mod paths;
mod root_page;
mod routing;
pub mod search;
mod settings_help;
mod settings_runtime;
mod settings_ui;
mod source;
mod state;
mod tls;
mod url;
pub use boot::run;
use format_route::format_source;
use nav::nav;
use routing::handle;
use search::search;
pub use settings_ui::{
    GLOBAL_SETTINGS_CODE, global_settings_app, run_global_settings_process, run_settings_process,
    settings_app,
};
pub use tls::load_tls;
pub use url::{encode_path, encode_segment};

/// Source pages above this size are still rendered in full, but split into
/// fixed-height chunks so `content-visibility: auto` can skip offscreen layout
/// and paint. Line anchors and syntax highlighting are added lazily per chunk.
const CHUNKED_SOURCE_THRESHOLD: u64 = 256 * 1024;
const SOURCE_CHUNK_LINES: usize = 500;
const DEFAULT_EXPORT_MAX_BYTES: u64 = 50 * 1024 * 1024;
const DEFAULT_EXPORT_MAX_PAGES: u32 = 200;
const DEFAULT_EXPORT_MAX_DEPTH: u32 = 16;

/// The standalone HTML preview runs in an opaque origin: scripts may execute,
/// but they cannot read the mirador origin, local files or storage.
/// Direct SVG navigation is sandboxed as well. Links still work after a user
/// click, but embedded `<script>` elements do not run.
const SVG_SANDBOX_CSP: &str = "sandbox allow-top-navigation-by-user-activation";

/// Actual listener and root values of the running process. These are fixed at
/// startup: a save-only edit moves `RuntimeSnapshot.effective` forward for the
/// next start but must never change what this process is serving.
#[derive(Clone)]
pub struct RunningState {
    pub roots: RootSet,
    pub main_port: u16,
}

#[derive(Clone)]
pub struct RuntimeSnapshot {
    /// Settings-page snapshot for the next start. It begins as the launch
    /// configuration and follows save-only edits.
    pub effective: EffectiveSettings,
    /// Configuration this process was launched with (CLI overrides applied).
    /// Used to tell an actual fallback port from a saved but unapplied edit.
    pub startup: EffectiveSettings,
    /// What the process is actually serving right now; save-only never touches it.
    pub running: RunningState,
    pub listening_tls: bool,
    /// Canonical working directory captured at startup: the default `--root`
    /// when neither a profile value nor an explicit flag provides one. The
    /// settings process runs separately, so it cannot read the main cwd.
    pub default_root: Option<String>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum SettingsFlash {
    Saved,
}

#[derive(Clone)]
pub struct SettingsSession {
    expires: Instant,
    link_hash: String,
    flash: Option<SettingsFlash>,
    last_seen: Instant,
    pending_lock: Option<Instant>,
}

#[derive(Clone)]
pub struct RuntimeSettings {
    pub snapshot: Arc<Mutex<RuntimeSnapshot>>,
    pub csrf: String,
    pub settings_sessions: Arc<Mutex<HashMap<String, SettingsSession>>>,
    pub restart: Arc<tokio::sync::Notify>,
    pub instance: Arc<RuntimeContext>,
    pub save_lock: Arc<tokio::sync::Mutex<()>>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RunOutcome {
    Stopped,
    Restart { profile: Option<String> },
}

#[derive(Clone)]
pub struct AppState {
    pub roots: RootSet,
    pub runtime: Option<Arc<RuntimeSettings>>,
    pub plugins: Arc<PluginHost>,
    pub max_preview: u64,
    pub export_max_bytes: u64,
    pub export_max_pages: u32,
    pub export_max_depth: u32,
    /// User-tunable resource limits (#207), fixed for this process run.
    pub limits: Limits,
    /// Instance-wide heavy-task admission (per-category hard concurrency caps
    /// plus the shared bounded wait queue), fixed for this process run.
    pub admission: admission::Admission,
    /// Maximum archive nesting layers, with the outermost archive counted as
    /// layer 1 (default 2 = one nested archive; configurable 1..=5).
    pub archive_max_depth: u32,
    pub verbose: bool,
    /// Actual bound main and settings listener ports, used for settings
    /// preflight validation (skipping sockets held by this process).
    pub main_port: Option<u16>,
    pub tls: bool,
    pub archives: ArchiveStore,
    /// Cookie-scoped in-memory unlock grants for encrypted archives (#215).
    pub archive_unlocks: archive::ArchiveUnlocks,
    zip_tokens: state::ZipTokenPool,
    cache: state::MarkdownCache,
}

impl AppState {
    pub fn new(root: PathBuf, max_preview: u64) -> Self {
        Self::with_roots(RootSet::single_default(root), max_preview)
    }

    pub fn with_roots(roots: RootSet, max_preview: u64) -> Self {
        let limits = Limits::default();
        let admission = admission::Admission::new(limits.traffic.tasks);
        Self {
            roots,
            runtime: None,
            plugins: Arc::new(PluginHost::builtins()),
            max_preview,
            export_max_bytes: DEFAULT_EXPORT_MAX_BYTES,
            export_max_pages: DEFAULT_EXPORT_MAX_PAGES,
            export_max_depth: DEFAULT_EXPORT_MAX_DEPTH,
            limits,
            admission: admission.clone(),
            archive_max_depth: crate::cli::DEFAULT_ARCHIVE_MAX_DEPTH,
            verbose: false,
            main_port: None,
            tls: false,
            archives: ArchiveStore::with_limits_and_admission(limits.archive, admission),
            archive_unlocks: archive::ArchiveUnlocks::new(),
            zip_tokens: state::ZipTokenPool::new(),
            cache: state::MarkdownCache::new(),
        }
    }

    /// First configured root. Handlers that have not been migrated to the
    /// request-scoped root yet read this; new code must use the request root.
    pub fn primary_root(&self) -> &Path {
        self.roots.primary_path().unwrap_or_else(|| Path::new(""))
    }

    pub fn with_verbose(mut self, verbose: bool) -> Self {
        self.verbose = verbose;
        self
    }

    pub fn with_export_limits(mut self, max_bytes: u64, max_pages: u32, max_depth: u32) -> Self {
        self.export_max_bytes = max_bytes;
        self.export_max_pages = max_pages;
        self.export_max_depth = max_depth;
        self
    }

    /// Apply validated resource limits and rebuild the archive cache store
    /// with the matching archive budget.
    pub fn with_limits(mut self, limits: Limits) -> Self {
        self.limits = limits;
        self.admission = admission::Admission::new(limits.traffic.tasks);
        self.archives =
            ArchiveStore::with_limits_and_admission(limits.archive, self.admission.clone());
        self
    }

    pub fn with_archive_max_depth(mut self, max_depth: u32) -> Self {
        self.archive_max_depth = max_depth;
        self
    }

    pub fn with_listen_ports(mut self, main_port: u16) -> Self {
        self.main_port = Some(main_port);
        self
    }

    pub fn with_tls(mut self, tls: bool) -> Self {
        self.tls = tls;
        self
    }

    pub fn with_runtime(mut self, runtime: Arc<RuntimeSettings>) -> Self {
        self.runtime = Some(runtime);
        self
    }

    pub fn with_plugins(mut self, plugins: Arc<PluginHost>) -> Self {
        self.plugins = plugins;
        self
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Kind {
    Markdown,
    Html,
    Text,
    Binary,
}

#[derive(Debug, Clone)]
struct FileInfo {
    kind: Kind,
    mime: String,
}

pub fn app(state: AppState) -> Router {
    let mut routes = Router::new()
        .route("/_format", any(format_source))
        .route("/_nav", get(nav))
        .route("/_search", get(search))
        .route("/_archive", any(archive_unlock::archive_unlock_route));
    if !state.roots.is_single() {
        // Root-scoped internal endpoints exist only for multi-root profiles;
        // single-root routing keeps exactly the origin-level paths above (a
        // real `/<dir>/_nav` keeps its previous ordinary file/directory path).
        routes = routes
            .route("/{root}/_nav", get(nav))
            .route("/{root}/_search", get(search))
            .route(
                "/{root}/_archive",
                any(archive_unlock::archive_unlock_route),
            );
    }
    asset_routes::with_main_assets(routes)
        .fallback(handle)
        .with_state(state.clone())
        .layer(middleware::from_fn_with_state(state, log_request))
        .layer(CompressionLayer::new())
}

/// `--verbose` access log. Request paths are enough to tell whether the browser
/// asked for CSS; one-time archive tokens are redacted so logs can be shared.
async fn log_request(State(state): State<AppState>, request: Request, next: Next) -> Response {
    if !state.verbose {
        return next.run(request).await;
    }
    let method = request.method().clone();
    let uri = request.uri().clone();
    let dest = request
        .headers()
        .get("sec-fetch-dest")
        .and_then(|value| value.to_str().ok())
        .unwrap_or("-")
        .to_string();
    let started = Instant::now();
    let response = next.run(request).await;
    let content_type = response
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("-");
    let content_length = response
        .headers()
        .get(header::CONTENT_LENGTH)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("-");
    eprintln!(
        "{} {} dest={} -> {} type={} len={} ({} ms)",
        method,
        loggable_uri(&uri),
        dest,
        response.status().as_u16(),
        content_type,
        content_length,
        started.elapsed().as_millis()
    );
    response
}

fn loggable_uri(uri: &Uri) -> String {
    let Some(query) = uri.query() else {
        return uri.path().to_string();
    };
    let mut redacted = String::new();
    for (index, part) in query.split('&').enumerate() {
        if index > 0 {
            redacted.push('&');
        }
        let (name, value) = match part.split_once('=') {
            Some((name, value)) => (name, Some(value)),
            None => (part, None),
        };
        // Match decoded parameter names so an encoded name such as `%71`
        // (query `q`) cannot bypass redaction. Search queries, archive tokens
        // and access tokens always log their value as `***`.
        let decoded_name = percent_encoding::percent_decode_str(&name.replace('+', " "))
            .decode_utf8_lossy()
            .to_string();
        let sensitive = ["q", "token", "access"]
            .iter()
            .any(|key| decoded_name.eq_ignore_ascii_case(key));
        if sensitive {
            redacted.push_str(name);
            redacted.push_str("=***");
        } else if let Some(value) = value {
            redacted.push_str(name);
            redacted.push('=');
            redacted.push_str(value);
        } else {
            redacted.push_str(name);
        }
    }
    format!("{}?{}", uri.path(), redacted)
}

fn internal_marker(query: &HashMap<String, String>) -> Option<&str> {
    query.get(url::INTERNAL_QUERY_KEY).map(String::as_str)
}

/// Strict Content-Security-Policy shared by every mirador page shell: script
/// execution is limited to the per-response nonce, and only the highlight
/// Worker may load from `'self'`. Settings pages append `frame-ancestors 'none'`.
fn csp_header(nonce: &str) -> String {
    format!(
        "default-src 'none'; img-src 'self' https: data:; \
         media-src 'self' https: data:; script-src 'nonce-{nonce}'; \
         style-src 'self' 'unsafe-inline' https: data:; \
         font-src 'self' https: data:; frame-src 'none'; \
         worker-src 'self'; \
         form-action 'self'; connect-src 'self'; base-uri 'none'; object-src 'none'"
    )
}

fn random_nonce() -> String {
    random_hex(16)
}

fn format_mtime(time: SystemTime) -> String {
    let offset = time::UtcOffset::current_local_offset().unwrap_or(time::UtcOffset::UTC);
    let datetime = OffsetDateTime::from(time).to_offset(offset);
    format!(
        "{:04}-{:02}-{:02} {:02}:{:02}",
        datetime.year(),
        datetime.month() as u8,
        datetime.day(),
        datetime.hour(),
        datetime.minute()
    )
}

fn format_size(bytes: u64) -> String {
    if bytes == 0 {
        return "0 KB".to_string();
    }
    const KIB: u64 = 1024;
    if bytes < KIB {
        return "<1 KB".to_string();
    }
    const UNITS: [&str; 5] = ["KB", "MB", "GB", "TB", "PB"];
    let mut value = bytes as f64 / KIB as f64;
    let mut unit = 0usize;
    while value >= 1024.0 && unit + 1 < UNITS.len() {
        value /= 1024.0;
        unit += 1;
    }
    let mut rounded = (value * 10.0).round() / 10.0;
    if rounded >= 1024.0 && unit + 1 < UNITS.len() {
        rounded /= 1024.0;
        unit += 1;
        rounded = (rounded * 10.0).round() / 10.0;
    }
    if rounded.fract() == 0.0 {
        format!("{} {}", rounded as u64, UNITS[unit])
    } else {
        format!("{rounded:.1} {}", UNITS[unit])
    }
}
