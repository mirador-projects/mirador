//! Private mutable state owned by [`AppState`]: the rendered Markdown cache
//! and the one-time folder-zip token pool.
//!
//! Request modules go through the narrow [`AppState`] methods below instead of
//! locking raw mutexes. Both components recover poisoned locks
//! (`PoisonError::into_inner`), matching `ArchiveStore`, so a panic while
//! holding one does not permanently disable caching or downloads. Eviction and
//! expiry rules live with the state they protect.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant, SystemTime};

use super::admission::{Busy, TaskKind, TaskPermit};
use super::{AppState, random_nonce};

const ZIP_TOKEN_TTL: Duration = Duration::from_secs(600);
const MAX_ZIP_TOKENS: usize = 8;

/// One rendered Markdown entry. Kept beside the cache so request modules do
/// not need to know the map layout.
#[derive(Debug, Clone)]
pub(super) struct CacheEntry {
    pub(super) mtime: SystemTime,
    pub(super) size: u64,
    pub(super) rel: String,
    pub(super) encoding: String,
    pub(super) charset: String,
    pub(super) lines: usize,
    pub(super) html: String,
}

/// Rendered Markdown cache. The key includes the root name so two roots that
/// mount the same physical directory never share prefixed HTML.
#[derive(Clone)]
pub(super) struct MarkdownCache {
    entries: Arc<Mutex<HashMap<(String, PathBuf), CacheEntry>>>,
}

impl MarkdownCache {
    pub(super) fn new() -> Self {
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
pub(super) struct ZipToken {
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
    pub(super) fn into_parts(self) -> (tempfile::TempPath, String) {
        (self.path, self.name)
    }
}

/// One-time folder-zip download tokens shared by directory zip and offline
/// package downloads for this process run.
#[derive(Clone)]
pub(super) struct ZipTokenPool {
    tokens: Arc<Mutex<HashMap<String, ZipToken>>>,
}

impl ZipTokenPool {
    pub(super) fn new() -> Self {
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
        let token = random_nonce();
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

fn lock_recover<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

impl AppState {
    /// Take one instance-wide heavy-task slot (`Search` or `Package`), queueing
    /// in the shared bounded wait queue when the category is full. `Err` means
    /// the request must be answered with 503 + `Retry-After: 2`.
    pub(super) async fn acquire_task(&self, kind: TaskKind) -> Result<TaskPermit, Busy> {
        self.admission.acquire(kind).await
    }

    /// Look up a rendered Markdown entry when the file identity still matches.
    pub(super) fn cached_markdown(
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
    pub(super) fn store_markdown(&self, key: (String, PathBuf), entry: CacheEntry) {
        self.cache.insert(key, entry);
    }

    /// Remember a built folder zip for one download under this process's
    /// folder-zip limits. Expired entries are purged and the oldest entries are
    /// evicted until the count and byte budgets fit.
    pub(super) fn store_zip_token(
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
    pub(super) fn take_zip_token(
        &self,
        root_key: &str,
        rel: &str,
        token: &str,
    ) -> Option<ZipToken> {
        self.zip_tokens.take(root_key, rel, token)
    }
}
