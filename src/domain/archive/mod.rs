//! Read-only archive preview backed by a process-private extraction cache.
//!
//! The server exposes an archive as a virtual directory (`/a.zip/docs/x.md`).
//! Nested archives (`/outer.zip/inner.zip/docs/x.md`) are entered lazily, one
//! layer per path segment, up to the configured depth. This module only
//! detects archive paths, extracts them safely and caches each extracted tree
//! independently. Layer walking, the depth limit and page rendering stay in
//! `http/browse.rs` and `http/routing.rs`.

use std::collections::HashMap;
use std::fs::{self, File};
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicU64;
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use crate::core::admission::Admission;
use crate::core::limits::{ArchiveLimits, TaskLimits};
use crate::core::util::lock_recover;

use crate::domain::archive::error::ArchiveError;
use crate::domain::archive::types::{ArchiveKind, ArchiveRequest, Extracted};
use crate::domain::archive::unlock::password_fingerprint;

use flight::Flight;

const STALE_AGE: Duration = Duration::from_secs(24 * 60 * 60);
const OWNER_LOCK_FILE: &str = ".mirador-owner.lock";
/// XZ blocks declare their own dictionary size. Cap the decoder allocation so
/// a tiny archive cannot reserve gigabytes before the extracted-size budget is
/// applied; 128 MiB still allows the common `xz -9` preset.
pub(crate) const XZ_MEM_LIMIT_KB: u32 = 128 * 1024;
pub(crate) const SEVEN_Z_MEM_LIMIT_KB: usize = 128 * 1024;
/// Longest symlink target we materialize from an archive. Linux `PATH_MAX` is
/// 4096 bytes; anything longer cannot be created on common filesystems and is
/// skipped and counted instead of failing the whole archive.
pub(crate) const MAX_SYMLINK_TARGET: usize = 4096;
#[derive(Clone, Debug, Hash, PartialEq, Eq)]
pub(crate) struct CacheKey {
    path: PathBuf,
    mtime_secs: u64,
    mtime_nanos: u32,
    size: u64,
    /// `None` for plain archives; a domain-separated SHA-256 fingerprint of the
    /// password otherwise. The plaintext password never enters a cache key,
    /// log line or Debug output.
    password: Option<String>,
}

impl CacheKey {
    fn new(request: &ArchiveRequest, password: Option<&str>) -> Self {
        let (mtime_secs, mtime_nanos) = request
            .mtime
            .duration_since(UNIX_EPOCH)
            .map(|duration| (duration.as_secs(), duration.subsec_nanos()))
            .unwrap_or((0, 0));
        Self {
            path: request.path.clone(),
            mtime_secs,
            mtime_nanos,
            size: request.size,
            password: password.map(password_fingerprint),
        }
    }
}

#[derive(Default)]
struct CacheState {
    entries: HashMap<CacheKey, Arc<Extracted>>,
    total_bytes: u64,
}

pub(crate) struct StoreInner {
    temp: Mutex<Option<TempRoot>>,
    /// Base directory the per-process temp root is created in: the system
    /// temp directory by default, or an injected/isolated base for tests.
    temp_base: TempBase,
    cache: Mutex<CacheState>,
    /// Active first-extraction flights, one per cache key (see `flight.rs`).
    flights: Mutex<HashMap<CacheKey, Arc<Flight>>>,
    tick: AtomicU64,
    limits: ArchiveLimits,
    admission: Admission,
}

/// Read-only archive extraction cache. Production stores create their private
/// temp root under the system temp directory (0700, owner lock, 24h stale
/// cleanup); tests inject an explicit caller-owned base or a store-owned
/// isolated base so archive temp roots never share the system temp namespace.
#[derive(Clone)]
pub struct ArchiveStore {
    inner: Arc<StoreInner>,
}

impl Default for ArchiveStore {
    fn default() -> Self {
        Self::new()
    }
}

impl CacheState {
    /// Return a cached tree only while its extraction directory still exists.
    /// A stale entry (temp cleaner, another process, interrupted cleanup) is
    /// dropped so the caller re-extracts instead of serving permanent 404s.
    fn lookup(&mut self, key: &CacheKey, tick: u64) -> Option<Arc<Extracted>> {
        let live = self
            .entries
            .get(key)
            .is_some_and(|entry| entry.root.is_dir());
        if live {
            let entry = self.entries.get(key).unwrap();
            entry.touch(tick);
            return Some(entry.clone());
        }
        if let Some(stale) = self.entries.remove(key) {
            self.total_bytes = self.total_bytes.saturating_sub(stale.bytes);
            fs::remove_dir_all(&stale.root).ok();
        }
        None
    }
}

struct TempRoot {
    dir: tempfile::TempDir,
    _lock: File,
}

/// Where a store creates its per-process private temp root and where stale-root
/// cleanup looks. Dropping an `Isolated` base removes it after the temp root.
enum TempBase {
    System,
    Injected(PathBuf),
    #[cfg(feature = "test-support")]
    Isolated(tempfile::TempDir),
}

impl TempBase {
    fn path(&self) -> PathBuf {
        match self {
            Self::System => std::env::temp_dir(),
            Self::Injected(base) => base.clone(),
            #[cfg(feature = "test-support")]
            Self::Isolated(base) => base.path().to_path_buf(),
        }
    }
}

impl ArchiveStore {
    pub fn new() -> Self {
        Self::with_limits(ArchiveLimits::default())
    }

    /// Build a store with explicit archive limits. Limits come from the
    /// effective CLI/profile configuration and are fixed for this process.
    pub fn with_limits(limits: ArchiveLimits) -> Self {
        Self::with_limits_and_admission(limits, Admission::new(TaskLimits::default()))
    }

    /// Build a store with explicit archive limits and the instance-wide
    /// admission controller shared with search and packaging. Limits come from
    /// the effective CLI/profile configuration and are fixed for this process.
    pub fn with_limits_and_admission(limits: ArchiveLimits, admission: Admission) -> Self {
        Self::with_temp_base(limits, admission, TempBase::System)
    }

    /// Build a store whose temp roots live under the caller-owned `base`.
    /// Stale-root cleanup only inspects `base`, and the caller owns removing
    /// it; used by tests to isolate archive temp roots from the system temp
    /// directory.
    pub fn with_limits_in(limits: ArchiveLimits, base: PathBuf) -> Self {
        Self::with_limits_and_admission_in(limits, Admission::new(TaskLimits::default()), base)
    }

    pub fn with_limits_and_admission_in(
        limits: ArchiveLimits,
        admission: Admission,
        base: PathBuf,
    ) -> Self {
        Self::with_temp_base(limits, admission, TempBase::Injected(base))
    }

    fn with_temp_base(limits: ArchiveLimits, admission: Admission, temp_base: TempBase) -> Self {
        Self {
            inner: Arc::new(StoreInner {
                temp: Mutex::new(None),
                temp_base,
                cache: Mutex::new(CacheState::default()),
                flights: Mutex::new(HashMap::new()),
                tick: AtomicU64::new(1),
                limits,
                admission,
            }),
        }
    }

    /// Extract an archive once and return the cached tree. This is blocking;
    /// callers run it inside `spawn_blocking`. Links are materialized only when
    /// they resolve inside the archive root; absolute/escaping links and
    /// special entries are skipped and counted.
    pub fn get(&self, request: &ArchiveRequest) -> Result<Arc<Extracted>, ArchiveError> {
        self.get_with_access(request, None)
    }

    /// Extract an encrypted archive (or reuse the cached tree) with `password`.
    /// The password is converted to a cache-key fingerprint here and never
    /// stored in the cache, logs or extracted paths.
    pub fn get_with_password(
        &self,
        request: &ArchiveRequest,
        password: &str,
    ) -> Result<Arc<Extracted>, ArchiveError> {
        self.get_with_access(request, Some(password))
    }

    fn temp_root(&self) -> Result<PathBuf, ArchiveError> {
        let mut guard = lock_recover(&self.inner.temp);
        if let Some(root) = guard.as_ref() {
            return Ok(root.dir.path().to_path_buf());
        }
        let base = self.inner.temp_base.path();
        cleanup_stale_in(&base);
        let dir = tempfile::Builder::new()
            .prefix("mirador-archive-")
            .tempdir_in(&base)
            .map_err(|error| ArchiveError::new(format!("无法创建解压临时目录: {error}")))?;
        restrict_temp_root(dir.path())?;
        let lock_path = dir.path().join(OWNER_LOCK_FILE);
        let lock = File::options()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(&lock_path)
            .map_err(|error| ArchiveError::new(format!("无法创建解压临时目录: {error}")))?;
        lock.try_lock()
            .map_err(|error| ArchiveError::new(format!("无法锁定解压临时目录: {error}")))?;
        let path = dir.path().to_path_buf();
        *guard = Some(TempRoot { dir, _lock: lock });
        Ok(path)
    }
}

#[cfg(feature = "test-support")]
impl ArchiveStore {
    /// Build a store with a self-owned isolated temp base. Archive temp roots
    /// and stale-root cleanup stay inside that base, and dropping the store
    /// removes it.
    pub fn isolated() -> Self {
        Self::with_limits_isolated(ArchiveLimits::default())
    }

    /// Isolated-base variant of [`ArchiveStore::with_limits`].
    pub fn with_limits_isolated(limits: ArchiveLimits) -> Self {
        Self::with_limits_and_admission_isolated(limits, Admission::new(TaskLimits::default()))
    }

    /// Isolated-base variant of [`ArchiveStore::with_limits_and_admission`].
    pub fn with_limits_and_admission_isolated(limits: ArchiveLimits, admission: Admission) -> Self {
        let base = tempfile::Builder::new()
            .prefix("mirador-test-archive-")
            .tempdir()
            .expect("create isolated archive temp base");
        Self::with_temp_base(limits, admission, TempBase::Isolated(base))
    }
}

fn evict(cache: &mut CacheState, max_cache_bytes: u64) {
    while cache.total_bytes > max_cache_bytes && cache.entries.len() > 1 {
        let victim = cache
            .entries
            .iter()
            .filter(|(_, entry)| Arc::strong_count(entry) == 1)
            .min_by_key(|(_, entry)| entry.last_used())
            .map(|(key, _)| key.clone());
        let Some(key) = victim else {
            break;
        };
        if let Some(entry) = cache.entries.remove(&key) {
            cache.total_bytes = cache.total_bytes.saturating_sub(entry.bytes);
            fs::remove_dir_all(&entry.root).ok();
        } else {
            break;
        }
    }
}

fn cleanup_stale_in(base: &Path) {
    let Ok(entries) = fs::read_dir(base) else {
        return;
    };
    let now = SystemTime::now();
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(name) = name.to_str() else {
            continue;
        };
        if !name.starts_with("mirador-archive-") {
            continue;
        }
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        // Age-check BEFORE opening/trying another store's owner-lock file.
        // Freshly created temp roots may not be locked by their owner yet;
        // grabbing that lock from cleanup would make the owner's try_lock fail
        // (observed as a Windows parallel-test race). Only stale directories
        // are candidates for ownership probing/removal.
        let Ok(metadata) = entry.metadata() else {
            continue;
        };
        let stale = metadata
            .modified()
            .ok()
            .and_then(|mtime| now.duration_since(mtime).ok())
            .is_some_and(|age| age > STALE_AGE);
        if !stale {
            continue;
        }
        let lock_path = path.join(OWNER_LOCK_FILE);
        if let Ok(lock) = File::open(&lock_path) {
            match lock.try_lock() {
                Ok(()) => {
                    // No live process owns this stale temp root.
                }
                Err(_) => continue,
            }
        }
        fs::remove_dir_all(&path).ok();
    }
}

#[cfg(unix)]
fn restrict_temp_root(path: &Path) -> Result<(), ArchiveError> {
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(path, fs::Permissions::from_mode(0o700))
        .map_err(|error| ArchiveError::new(format!("无法设置解压临时目录权限: {error}")))
}

#[cfg(not(unix))]
fn restrict_temp_root(_path: &Path) -> Result<(), ArchiveError> {
    Ok(())
}

#[cfg(unix)]
fn create_private_dir(path: &Path) -> Result<(), ArchiveError> {
    use std::os::unix::fs::DirBuilderExt;
    fs::DirBuilder::new()
        .mode(0o700)
        .create(path)
        .map_err(|error| ArchiveError::new(format!("无法创建解压目录: {error}")))
}

#[cfg(not(unix))]
fn create_private_dir(path: &Path) -> Result<(), ArchiveError> {
    fs::create_dir(path).map_err(|error| ArchiveError::new(format!("无法创建解压目录: {error}")))
}

/// Find the first path segment that is a real archive file. A real directory
/// named `foo.zip` wins and is traversed as a normal directory.
pub async fn detect(root: &Path, rel: &str) -> Option<ArchiveRequest> {
    let segments: Vec<&str> = rel.split('/').filter(|part| !part.is_empty()).collect();
    let mut prefix = String::new();
    for (index, segment) in segments.iter().enumerate() {
        if !prefix.is_empty() {
            prefix.push('/');
        }
        prefix.push_str(segment);
        let candidate = root.join(&prefix);
        let canonical = tokio::fs::canonicalize(&candidate).await.ok()?;
        if !canonical.starts_with(root) {
            return None;
        }
        let metadata = tokio::fs::metadata(&canonical).await.ok()?;
        if metadata.is_dir() {
            continue;
        }
        if !metadata.is_file() {
            return None;
        }
        let kind = ArchiveKind::detect(&canonical)?;
        return Some(ArchiveRequest {
            path: canonical,
            archive_rel: prefix,
            entry_rel: segments[index + 1..].join("/"),
            kind,
            size: metadata.len(),
            mtime: metadata.modified().unwrap_or(UNIX_EPOCH),
        });
    }
    None
}

pub(crate) mod error;
pub(crate) mod extract;
pub(crate) mod flight;
pub(crate) mod types;
pub(crate) mod unlock;
