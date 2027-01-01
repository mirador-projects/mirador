//! HTTP request state (`AppState`) plus the private caches it owns.
//!
//! All fields are private; handlers use the narrow accessor methods and the
//! cache/token helpers below. Construction is limited to composition and the
//! test-support facade.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime};

use crate::core::admission::{Busy, TaskKind, TaskPermit};
use crate::core::limits::Limits;
use crate::core::roots::RootSet;
use crate::core::util::{lock_recover, random_hex};
use crate::domain::archive::{self, ArchiveStore};
use crate::domain::plugin::host::PluginHost;
use crate::runtime::state::RuntimeSettings;

const ZIP_TOKEN_TTL: Duration = Duration::from_secs(600);
const MAX_ZIP_TOKENS: usize = 8;

/// One rendered Markdown entry. Kept beside the cache so request modules do
/// not need to know the map layout.
#[derive(Debug, Clone)]
pub(crate) struct CacheEntry {
    pub(crate) mtime: SystemTime,
    pub(crate) size: u64,
    pub(crate) rel: String,
    pub(crate) encoding: String,
    pub(crate) charset: String,
    pub(crate) lines: usize,
    pub(crate) html: String,
}

/// Rendered Markdown cache. The key includes the root name so two roots that
/// mount the same physical directory never share prefixed HTML.
#[derive(Clone)]
pub(crate) struct MarkdownCache {
    entries: Arc<Mutex<HashMap<(String, PathBuf), CacheEntry>>>,
}

impl MarkdownCache {
    pub fn new() -> Self {
        Self {
            entries: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    fn get(
        &self,
        key: &(String, PathBuf),
        mtime: SystemTime,
        size: u64,
        rel: &str,
    ) -> Option<CacheEntry> {
        let cache = lock_recover(&self.entries);
        cache
            .get(key)
            .filter(|entry| entry.mtime == mtime && entry.size == size && entry.rel == rel)
            .cloned()
    }

    fn insert(&self, key: (String, PathBuf), entry: CacheEntry) {
        let mut cache = lock_recover(&self.entries);
        if cache.len() > 128 {
            cache.clear();
        }
        cache.insert(key, entry);
    }
}

/// A folder zip that has been built into the system temp directory and waits
/// for the browser to fetch it. Dropping the entry deletes the temp file.
pub(crate) struct ZipToken {
    /// Name of the root that created this token; one-time tokens never cross
    /// roots even when two roots share the same relative path.
    root: String,
    rel: String,
    name: String,
    path: tempfile::TempPath,
    expires: Instant,
    created: Instant,
    size: u64,
}

impl ZipToken {
    pub fn into_parts(self) -> (tempfile::TempPath, String) {
        (self.path, self.name)
    }
}

/// One-time folder-zip download tokens shared by directory zip and offline
/// package downloads for this process run.
#[derive(Clone)]
pub(crate) struct ZipTokenPool {
    tokens: Arc<Mutex<HashMap<String, ZipToken>>>,
}

impl ZipTokenPool {
    pub fn new() -> Self {
        Self {
            tokens: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    fn store(
        &self,
        root: &str,
        rel: &str,
        name: String,
        path: tempfile::TempPath,
        size: u64,
        max_bytes: u64,
    ) -> Option<String> {
        if size > max_bytes {
            return None;
        }
        let token = random_hex(16);
        let now = Instant::now();
        let mut tokens = lock_recover(&self.tokens);
        tokens.retain(|_, entry| entry.expires > now);
        while tokens.len() >= MAX_ZIP_TOKENS
            || tokens.values().map(|entry| entry.size).sum::<u64>() + size > max_bytes
        {
            let Some(oldest) = tokens
                .iter()
                .min_by_key(|(_, entry)| entry.created)
                .map(|(key, _)| key.clone())
            else {
                break;
            };
            tokens.remove(&oldest);
        }
        tokens.insert(
            token.clone(),
            ZipToken {
                root: root.to_string(),
                rel: rel.to_string(),
                name,
                path,
                expires: now + ZIP_TOKEN_TTL,
                created: now,
                size,
            },
        );
        Some(token)
    }

    fn take(&self, root_key: &str, rel: &str, token: &str) -> Option<ZipToken> {
        let now = Instant::now();
        let mut tokens = lock_recover(&self.tokens);
        tokens.retain(|_, entry| entry.expires > now);
        // Do not burn the one-time token on a URL that does not match its
        // folder; only the matching spelling consumes it.
        if tokens
            .get(token)
            .is_some_and(|entry| entry.root == root_key && entry.rel == rel)
        {
            tokens.remove(token)
        } else {
            None
        }
    }
}

impl AppState {
    /// Take one instance-wide heavy-task slot (`Search` or `Package`), queueing
    /// in the shared bounded wait queue when the category is full. `Err` means
    /// the request must be answered with 503 + `Retry-After: 2`.
    pub(crate) async fn acquire_task(&self, kind: TaskKind) -> Result<TaskPermit, Busy> {
        self.admission.acquire(kind).await
    }

    /// Look up a rendered Markdown entry when the file identity still matches.
    pub(crate) fn cached_markdown(
        &self,
        key: &(String, PathBuf),
        mtime: SystemTime,
        size: u64,
        rel: &str,
    ) -> Option<CacheEntry> {
        self.cache.get(key, mtime, size, rel)
    }

    /// Store a rendered Markdown entry; once the cache holds more than 128
    /// entries it is cleared before the new entry is inserted.
    pub(crate) fn store_markdown(&self, key: (String, PathBuf), entry: CacheEntry) {
        self.cache.insert(key, entry);
    }

    /// Remember a built folder zip for one download under this process's
    /// folder-zip limits. Expired entries are purged and the oldest entries are
    /// evicted until the count and byte budgets fit.
    pub fn store_zip_token(
        &self,
        root: &str,
        rel: &str,
        name: String,
        path: tempfile::TempPath,
        size: u64,
    ) -> Option<String> {
        self.zip_tokens.store(
            root,
            rel,
            name,
            path,
            size,
            self.limits.folder_zip.max_bytes,
        )
    }

    /// Consume a token only when root and relative folder match; wrong
    /// spellings leave the token intact.
    pub(crate) fn take_zip_token(
        &self,
        root_key: &str,
        rel: &str,
        token: &str,
    ) -> Option<ZipToken> {
        self.zip_tokens.take(root_key, rel, token)
    }
}

#[derive(Clone)]
pub struct AppState {
    roots: RootSet,
    runtime: Option<Arc<RuntimeSettings>>,
    plugins: Arc<PluginHost>,
    max_preview: u64,
    export_max_bytes: u64,
    export_max_pages: u32,
    export_max_depth: u32,
    /// User-tunable resource limits (#207), fixed for this process run.
    limits: Limits,
    /// Instance-wide heavy-task admission (per-category hard concurrency caps
    /// plus the shared bounded wait queue), fixed for this process run.
    admission: crate::core::admission::Admission,
    /// Maximum archive nesting layers, with the outermost archive counted as
    /// layer 1 (default 2 = one nested archive; configurable 1..=5).
    archive_max_depth: u32,
    verbose: bool,
    /// Actual bound main and settings listener ports, used for settings
    /// preflight validation (skipping sockets held by this process).
    main_port: Option<u16>,
    tls: bool,
    archives: ArchiveStore,
    /// Cookie-scoped in-memory unlock grants for encrypted archives (#215).
    archive_unlocks: archive::unlock::ArchiveUnlocks,
    zip_tokens: ZipTokenPool,
    cache: MarkdownCache,
}

impl AppState {
    pub fn new(root: PathBuf, max_preview: u64) -> Self {
        Self::with_roots(RootSet::single_default(root), max_preview)
    }

    pub fn with_roots(roots: RootSet, max_preview: u64) -> Self {
        let limits = Limits::default();
        let admission = crate::core::admission::Admission::new(limits.traffic.tasks);
        Self {
            roots,
            runtime: None,
            plugins: Arc::new(PluginHost::builtins()),
            max_preview,
            export_max_bytes: crate::core::export_rules::export_default_max_bytes(),
            export_max_pages: crate::core::export_rules::export_default_max_pages(),
            export_max_depth: crate::core::export_rules::export_default_max_depth(),
            limits,
            admission: admission.clone(),
            archive_max_depth: crate::core::limits::DEFAULT_ARCHIVE_MAX_DEPTH,
            verbose: false,
            main_port: None,
            tls: false,
            archives: ArchiveStore::with_limits_and_admission(limits.archive, admission),
            archive_unlocks: archive::unlock::ArchiveUnlocks::new(),
            zip_tokens: ZipTokenPool::new(),
            cache: MarkdownCache::new(),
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
        self.admission = crate::core::admission::Admission::new(limits.traffic.tasks);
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

impl AppState {
    pub fn roots(&self) -> &RootSet {
        &self.roots
    }
    pub fn runtime(&self) -> Option<&Arc<RuntimeSettings>> {
        self.runtime.as_ref()
    }
    pub fn plugins(&self) -> &Arc<PluginHost> {
        &self.plugins
    }
    pub fn max_preview(&self) -> u64 {
        self.max_preview
    }
    pub fn export_max_bytes(&self) -> u64 {
        self.export_max_bytes
    }
    pub fn export_max_pages(&self) -> u32 {
        self.export_max_pages
    }
    pub fn export_max_depth(&self) -> u32 {
        self.export_max_depth
    }
    pub fn limits(&self) -> &Limits {
        &self.limits
    }
    pub fn archive_max_depth(&self) -> u32 {
        self.archive_max_depth
    }
    pub fn verbose(&self) -> bool {
        self.verbose
    }
    pub fn main_port(&self) -> Option<u16> {
        self.main_port
    }
    pub fn tls(&self) -> bool {
        self.tls
    }
    pub fn archive_store(&self) -> &ArchiveStore {
        &self.archives
    }
    pub fn archive_unlocks(&self) -> &archive::unlock::ArchiveUnlocks {
        &self.archive_unlocks
    }
}

#[cfg(feature = "test-support")]
impl AppState {
    /// Test-support narrow mutator (only reachable through test_support).
    pub fn set_max_preview(&mut self, value: u64) {
        self.max_preview = value;
    }

    /// Test-support narrow mutator for the folder-zip byte budget.
    pub fn set_folder_zip_max_bytes(&mut self, bytes: u64) {
        self.limits.folder_zip.max_bytes = bytes;
    }

    /// Rebuild the archive store with a self-owned isolated temp base so this
    /// state never creates archive temp roots in the system temp directory.
    pub fn with_isolated_archive_temp(mut self) -> Self {
        self.archives = ArchiveStore::with_limits_and_admission_isolated(
            self.limits.archive,
            self.admission.clone(),
        );
        self
    }
}
