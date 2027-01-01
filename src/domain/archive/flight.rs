//! Per-archive first-extraction single flight and admitted extraction.
//!
//! `ArchiveStore` keeps at most one flight per cache key. The first request
//! inserts an `Acquiring` flight, takes one archive-extraction slot through
//! the shared [`crate::core::admission::Admission`] controller and hands the
//! extraction to a detached background task holding that permit. Every later
//! request for the same key waits on the same flight (counting in the shared
//! wait queue) and receives the same cached tree or the same classified
//! error; a waiter never consumes another extraction slot.
//!
//! If the initiating request goes away before extraction starts, the flight is
//! removed and marked `Retry` so waiters race to take over. Once extraction
//! has started, the detached task owns the permit and keeps running (and
//! caching) even if the initiating request disconnects.

use std::collections::hash_map::DefaultHasher;
use std::fs;
use std::hash::{Hash, Hasher};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex, PoisonError};

use tokio::sync::Notify;

use crate::core::admission::{TaskKind, with_wait_budget};
use crate::core::limits::size_label;
use crate::core::util::lock_recover;

use crate::domain::archive::error::ArchiveError;
use crate::domain::archive::extract::extract_archive;
use crate::domain::archive::types::{ArchiveRequest, Extracted};
use crate::domain::archive::{ArchiveStore, CacheKey, StoreInner, create_private_dir, evict};

/// Failure of an admitted extraction: admission busy (answer 503) or a
/// classified archive failure.
#[derive(Debug, Clone)]
pub enum ArchiveExtractError {
    Busy,
    Archive(ArchiveError),
}

/// A shared first-extraction failure. Waiters receive the same answer as the
/// initiator: either the classified archive error or the busy rejection.
#[derive(Clone)]
pub(crate) enum FlightError {
    Archive(ArchiveError),
    Busy,
}

/// What a waiter observes on a flight.
pub(crate) enum FlightResult {
    Done(Result<Arc<Extracted>, FlightError>),
    Retry,
}

enum FlightPhase {
    Acquiring,
    Running,
    Done(Result<Arc<Extracted>, FlightError>),
    Retry,
}

/// One cache key's in-flight first extraction.
pub(crate) struct Flight {
    phase: Mutex<FlightPhase>,
    sync_waiters: Condvar,
    async_waiters: Notify,
}

impl Flight {
    fn new() -> Self {
        Self {
            phase: Mutex::new(FlightPhase::Acquiring),
            sync_waiters: Condvar::new(),
            async_waiters: Notify::new(),
        }
    }

    fn transition(&self, phase: FlightPhase) {
        *lock_recover(&self.phase) = phase;
        self.sync_waiters.notify_all();
        self.async_waiters.notify_waiters();
    }

    fn is_acquiring(&self) -> bool {
        matches!(*lock_recover(&self.phase), FlightPhase::Acquiring)
    }

    fn snapshot(&self) -> Option<FlightResult> {
        match &*lock_recover(&self.phase) {
            FlightPhase::Acquiring | FlightPhase::Running => None,
            FlightPhase::Done(result) => Some(FlightResult::Done(result.clone())),
            FlightPhase::Retry => Some(FlightResult::Retry),
        }
    }

    /// Wait for completion. Registering the notification before reading the
    /// phase guarantees a transition is never missed.
    async fn wait_async(&self) -> FlightResult {
        loop {
            let notified = self.async_waiters.notified();
            tokio::pin!(notified);
            notified.as_mut().enable();
            if let Some(result) = self.snapshot() {
                return result;
            }
            notified.await;
        }
    }

    fn wait_blocking(&self) -> FlightResult {
        let mut phase = lock_recover(&self.phase);
        loop {
            match &*phase {
                FlightPhase::Acquiring | FlightPhase::Running => {
                    phase = self
                        .sync_waiters
                        .wait(phase)
                        .unwrap_or_else(PoisonError::into_inner);
                }
                FlightPhase::Done(result) => return FlightResult::Done(result.clone()),
                FlightPhase::Retry => return FlightResult::Retry,
            }
        }
    }
}

pub(crate) enum FlightJoin {
    Owner(FlightOwner),
    Waiter(Arc<Flight>),
}

/// Join the existing flight for `key`, or insert a new `Acquiring` flight and
/// become its owner.
pub(crate) fn join_or_create(inner: &Arc<StoreInner>, key: &CacheKey) -> FlightJoin {
    let mut flights = lock_recover(&inner.flights);
    if let Some(flight) = flights.get(key) {
        return FlightJoin::Waiter(flight.clone());
    }
    let flight = Arc::new(Flight::new());
    flights.insert(key.clone(), flight.clone());
    FlightJoin::Owner(FlightOwner {
        inner: inner.clone(),
        key: key.clone(),
        flight,
        armed: true,
    })
}

/// Ownership of a flight that has not started extraction yet. Dropping an
/// armed owner (client disconnect while queued) removes the flight and wakes
/// waiters with `Retry` so one of them can take over.
pub(crate) struct FlightOwner {
    inner: Arc<StoreInner>,
    key: CacheKey,
    flight: Arc<Flight>,
    armed: bool,
}

impl FlightOwner {
    pub(crate) fn flight(&self) -> Arc<Flight> {
        self.flight.clone()
    }

    /// Move the flight to `Running`; from here on an extraction task holds the
    /// permit and must complete the flight.
    pub(crate) fn mark_running(&mut self) {
        self.flight.transition(FlightPhase::Running);
    }

    /// Stop owning the flight; the detached task or the sync call completes it.
    pub(crate) fn disarm(&mut self) {
        self.armed = false;
    }

    /// Publish a result and release the flight from the map.
    pub(crate) fn finish(mut self, outcome: Result<Arc<Extracted>, FlightError>) {
        self.armed = false;
        complete(&self.inner, &self.key, &self.flight, outcome);
    }

    /// Admission rejected the extraction: wake waiters with the same busy
    /// answer and remove the flight so later requests can try again.
    pub(crate) fn abandon_busy(mut self) {
        self.armed = false;
        complete(&self.inner, &self.key, &self.flight, Err(FlightError::Busy));
    }
}

impl Drop for FlightOwner {
    fn drop(&mut self) {
        if !self.armed {
            return;
        }
        // The initiating request disappeared before extraction started:
        // remove the flight and let waiters race to take over.
        let outcome = if self.flight.is_acquiring() {
            FlightPhase::Retry
        } else {
            FlightPhase::Done(Err(FlightError::Archive(ArchiveError::new(
                "压缩包解压失败",
            ))))
        };
        remove_flight(&self.inner, &self.key, &self.flight);
        self.flight.transition(outcome);
    }
}

fn remove_flight(inner: &StoreInner, key: &CacheKey, flight: &Arc<Flight>) {
    let mut flights = lock_recover(&inner.flights);
    if flights
        .get(key)
        .is_some_and(|current| Arc::ptr_eq(current, flight))
    {
        flights.remove(key);
    }
}

/// Publish a completed extraction result to waiters and remove the flight.
pub(crate) fn complete(
    inner: &StoreInner,
    key: &CacheKey,
    flight: &Arc<Flight>,
    outcome: Result<Arc<Extracted>, FlightError>,
) {
    remove_flight(inner, key, flight);
    flight.transition(FlightPhase::Done(outcome));
}

impl ArchiveStore {
    fn check_size(&self, request: &ArchiveRequest) -> Result<(), ArchiveError> {
        let limits = self.inner.limits;
        if request.size > limits.max_bytes {
            return Err(ArchiveError::too_large(format!(
                "压缩包超过 {} 上限",
                size_label(limits.max_bytes)
            )));
        }
        Ok(())
    }

    /// Look up a cached tree for `key`; a hit is the heavy-task fast path and
    /// never takes an extraction slot or a queue position.
    fn cached(&self, key: &CacheKey) -> Option<Arc<Extracted>> {
        let tick = self.inner.tick.fetch_add(1, Ordering::Relaxed);
        let mut cache = lock_recover(&self.inner.cache);
        cache.lookup(key, tick)
    }

    /// Extract once with an optional password. The cache key separates
    /// passwords so password scopes never alias each other; link handling is
    /// always the archive-root containment rule.
    ///
    /// This blocking entry point is for direct callers and tests: it keeps the
    /// per-key single-flight guarantee but bypasses the server admission
    /// controller. HTTP requests use [`Self::get_with_access_shared`].
    pub fn get_with_access(
        &self,
        request: &ArchiveRequest,
        password: Option<&str>,
    ) -> Result<Arc<Extracted>, ArchiveError> {
        self.check_size(request)?;
        let key = CacheKey::new(request, password);
        loop {
            if let Some(entry) = self.cached(&key) {
                return Ok(entry);
            }
            match join_or_create(&self.inner, &key) {
                FlightJoin::Waiter(flight) => match flight.wait_blocking() {
                    FlightResult::Done(Ok(entry)) => return Ok(entry),
                    FlightResult::Done(Err(FlightError::Archive(error))) => return Err(error),
                    FlightResult::Done(Err(FlightError::Busy)) => {
                        return Err(ArchiveError::new("压缩包解压任务繁忙"));
                    }
                    FlightResult::Retry => continue,
                },
                FlightJoin::Owner(mut owner) => {
                    // Cover the miss → flight-insert race: a concurrent
                    // extraction may have finished and cached while we checked.
                    if let Some(entry) = self.cached(&key) {
                        owner.finish(Ok(entry.clone()));
                        return Ok(entry);
                    }
                    owner.mark_running();
                    let result = self.extract_and_cache(request, &key, password);
                    match &result {
                        Ok(entry) => owner.finish(Ok(entry.clone())),
                        Err(error) => {
                            owner.finish(Err(FlightError::Archive(error.clone())));
                        }
                    }
                    return result;
                }
            }
        }
    }

    /// Extract once and return the cached tree, admitting the work through the
    /// instance-wide heavy-task limits. This is the server path: the shared
    /// concurrency cap and wait queue apply to the first extraction of a cache
    /// key only, waiters share one flight without taking another slot, a live
    /// extraction continues after its initiator disconnects, and `Busy` tells
    /// the caller to answer 503 + `Retry-After`.
    pub async fn get_with_access_shared(
        &self,
        request: &ArchiveRequest,
        password: Option<&str>,
    ) -> Result<Arc<Extracted>, ArchiveExtractError> {
        self.check_size(request)
            .map_err(ArchiveExtractError::Archive)?;
        let key = CacheKey::new(request, password);
        let budget = self.inner.admission.wait_budget();
        loop {
            if let Some(entry) = self.cached(&key) {
                return Ok(entry);
            }
            match join_or_create(&self.inner, &key) {
                FlightJoin::Waiter(flight) => {
                    let slot = self
                        .inner
                        .admission
                        .begin_wait(budget)
                        .map_err(|_| ArchiveExtractError::Busy)?;
                    let result = with_wait_budget(budget, flight.wait_async()).await;
                    drop(slot);
                    match result {
                        Ok(FlightResult::Done(Ok(entry))) => return Ok(entry),
                        Ok(FlightResult::Done(Err(FlightError::Archive(error)))) => {
                            return Err(ArchiveExtractError::Archive(error));
                        }
                        Ok(FlightResult::Done(Err(FlightError::Busy))) | Err(_) => {
                            return Err(ArchiveExtractError::Busy);
                        }
                        Ok(FlightResult::Retry) => {
                            if budget.remaining().is_none() {
                                return Err(ArchiveExtractError::Busy);
                            }
                            continue;
                        }
                    }
                }
                FlightJoin::Owner(mut owner) => {
                    if let Some(entry) = self.cached(&key) {
                        owner.finish(Ok(entry.clone()));
                        return Ok(entry);
                    }
                    let permit = match self
                        .inner
                        .admission
                        .acquire_with_budget(TaskKind::ArchiveExtract, budget)
                        .await
                    {
                        Ok(permit) => permit,
                        Err(_) => {
                            owner.abandon_busy();
                            return Err(ArchiveExtractError::Busy);
                        }
                    };
                    owner.mark_running();
                    owner.disarm();
                    let flight = owner.flight();
                    let store = self.clone();
                    let task_key = key.clone();
                    let task_flight = flight.clone();
                    let task_request = request.clone();
                    let task_password = password.map(str::to_owned);
                    tokio::spawn(async move {
                        let blocking = store.clone();
                        let extract_key = task_key.clone();
                        let extracted = tokio::task::spawn_blocking(move || {
                            // The extraction task owns the admission slot until
                            // the blocking work actually stops.
                            let _permit = permit;
                            blocking.extract_and_cache(
                                &task_request,
                                &extract_key,
                                task_password.as_deref(),
                            )
                        })
                        .await;
                        let outcome = match extracted {
                            Ok(result) => result.map_err(FlightError::Archive),
                            Err(_) => {
                                Err(FlightError::Archive(ArchiveError::new("压缩包解压失败")))
                            }
                        };
                        complete(&store.inner, &task_key, &task_flight, outcome);
                    });
                    // The initiator waits for the shared result; dropping this
                    // request does not cancel the detached extraction task.
                    return match flight.wait_async().await {
                        FlightResult::Done(Ok(entry)) => Ok(entry),
                        FlightResult::Done(Err(FlightError::Archive(error))) => {
                            Err(ArchiveExtractError::Archive(error))
                        }
                        _ => Err(ArchiveExtractError::Busy),
                    };
                }
            }
        }
    }

    /// Extract into the private cache directory and insert the tree. Runs
    /// inside the blocking pool; the caller owns single-flight and admission.
    fn extract_and_cache(
        &self,
        request: &ArchiveRequest,
        key: &CacheKey,
        password: Option<&str>,
    ) -> Result<Arc<Extracted>, ArchiveError> {
        let limits = self.inner.limits;
        let temp_root = self.temp_root()?;
        let mut hasher = DefaultHasher::new();
        key.hash(&mut hasher);
        let dest = temp_root.join(format!("{:016x}", hasher.finish()));
        if dest.exists() {
            fs::remove_dir_all(&dest).ok();
        }
        create_private_dir(&dest)?;

        let extracted = match extract_archive(request, &dest, limits, password) {
            Ok(meta) => meta,
            Err(error) => {
                fs::remove_dir_all(&dest).ok();
                return Err(error);
            }
        };
        // Canonicalize once: on macOS the temp dir may be under `/var`, while
        // canonicalizing an entry returns `/private/var`.
        let root = fs::canonicalize(&dest).unwrap_or(dest);
        let tick = self.inner.tick.fetch_add(1, Ordering::Relaxed);
        let entry = Arc::new(Extracted {
            root,
            bytes: extracted.bytes,
            entries: extracted.entries,
            kind: request.kind,
            skipped: extracted.skipped,
            last_used: AtomicU64::new(tick),
        });
        {
            let mut cache = lock_recover(&self.inner.cache);
            cache.total_bytes = cache.total_bytes.saturating_add(entry.bytes);
            cache.entries.insert(key.clone(), entry.clone());
            evict(&mut cache, limits.cache_bytes);
        }
        Ok(entry)
    }
}

#[cfg(test)]
mod tests {
    use super::ArchiveExtractError;
    use crate::core::admission::{Admission, TaskKind};
    use crate::core::limits::{ArchiveLimits, TaskLimits};
    use crate::domain::archive::ArchiveStore;
    use crate::domain::archive::types::{ArchiveKind, ArchiveRequest};
    use std::fs;
    use std::io::Write as _;
    use std::path::Path;
    use std::sync::Arc;
    use std::time::Duration;
    use tempfile::tempdir;

    fn task_limits(archive: u32, queue: u32, wait: u32) -> TaskLimits {
        TaskLimits {
            archive_extract_concurrency: archive,
            search_concurrency: 1,
            package_concurrency: 1,
            queue_limit: queue,
            wait_timeout_secs: wait,
        }
    }

    fn store(archive: u32, queue: u32, wait: u32) -> (ArchiveStore, Admission) {
        let admission = Admission::new(task_limits(archive, queue, wait));
        let store =
            ArchiveStore::with_limits_and_admission(ArchiveLimits::default(), admission.clone());
        (store, admission)
    }

    fn write_zip(path: &Path, entries: &[(&str, &[u8])]) {
        let file = fs::File::create(path).unwrap();
        let mut writer = zip::ZipWriter::new(file);
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Stored);
        for (name, bytes) in entries {
            writer.start_file(*name, options).unwrap();
            writer.write_all(bytes).unwrap();
        }
        writer.finish().unwrap();
    }

    fn request(path: &Path) -> ArchiveRequest {
        let metadata = fs::metadata(path).unwrap();
        ArchiveRequest {
            path: path.to_path_buf(),
            archive_rel: path.file_name().unwrap().to_string_lossy().into_owned(),
            entry_rel: String::new(),
            kind: ArchiveKind::Zip,
            size: metadata.len(),
            mtime: metadata.modified().unwrap(),
        }
    }

    async fn wait_until(admission: &Admission, expected: u32) {
        tokio::time::timeout(Duration::from_secs(5), async {
            while admission.waiting() != expected {
                tokio::time::sleep(Duration::from_millis(1)).await;
            }
        })
        .await
        .unwrap_or_else(|_| panic!("waiting never reached {expected}"));
    }

    async fn wait_until_below(admission: &Admission, bound: u32) {
        tokio::time::timeout(Duration::from_secs(5), async {
            while admission.waiting() >= bound {
                tokio::time::sleep(Duration::from_millis(1)).await;
            }
        })
        .await
        .unwrap_or_else(|_| panic!("waiting never dropped below {bound}"));
    }

    #[tokio::test]
    async fn concurrent_shared_requests_share_one_tree() {
        let dir = tempdir().unwrap();
        let zip_path = dir.path().join("shared.zip");
        write_zip(&zip_path, &[("x.txt", b"hello"), ("dir/y.txt", b"world")]);
        let request = request(&zip_path);
        let (store, admission) = store(2, 8, 5);
        let mut tasks = Vec::new();
        for _ in 0..6 {
            let store = store.clone();
            let request = request.clone();
            tasks.push(tokio::spawn(async move {
                store.get_with_access_shared(&request, None).await
            }));
        }
        let mut extracted = Vec::new();
        for task in tasks {
            extracted.push(task.await.unwrap().expect("extraction succeeds"));
        }
        for arc in &extracted[1..] {
            assert!(Arc::ptr_eq(&extracted[0], arc), "one shared tree");
        }
        assert_eq!(
            fs::read_to_string(extracted[0].root.join("x.txt")).unwrap(),
            "hello"
        );
        assert_eq!(admission.waiting(), 0);
        assert!(admission.try_acquire(TaskKind::ArchiveExtract).is_ok());
    }

    #[tokio::test]
    async fn same_archive_waiters_share_one_flight_and_failure() {
        let dir = tempdir().unwrap();
        let zip_path = dir.path().join("broken.zip");
        fs::write(&zip_path, b"this is not a zip archive").unwrap();
        let request = request(&zip_path);
        let (store, admission) = store(1, 2, 5);
        // Hold the only extraction slot so the first request has to queue;
        // that makes the single-flight ordering deterministic.
        let held = admission.try_acquire(TaskKind::ArchiveExtract).unwrap();
        let initiator = {
            let store = store.clone();
            let request = request.clone();
            tokio::spawn(async move { store.get_with_access_shared(&request, None).await })
        };
        wait_until(&admission, 1).await;
        let waiter = {
            let store = store.clone();
            let request = request.clone();
            tokio::spawn(async move { store.get_with_access_shared(&request, None).await })
        };
        wait_until(&admission, 2).await;
        // The shared queue is full and the flight already exists: a third
        // same-archive request is rejected instead of taking a slot.
        let third = store.get_with_access_shared(&request, None).await;
        assert!(matches!(third, Err(ArchiveExtractError::Busy)));
        assert_eq!(admission.waiting(), 2);
        drop(held);
        let first = initiator.await.unwrap();
        let second = waiter.await.unwrap();
        let first_message = match first {
            Err(ArchiveExtractError::Archive(error)) => error.message,
            other => panic!("expected an archive failure, got {other:?}"),
        };
        let second_message = match second {
            Err(ArchiveExtractError::Archive(error)) => error.message,
            other => panic!("expected an archive failure, got {other:?}"),
        };
        assert_eq!(first_message, second_message, "waiters share the failure");
        assert_eq!(admission.waiting(), 0);
        assert!(
            admission.try_acquire(TaskKind::ArchiveExtract).is_ok(),
            "slot released after the shared failure"
        );
    }

    #[tokio::test]
    async fn same_archive_waiters_share_the_successful_tree() {
        let dir = tempdir().unwrap();
        let zip_path = dir.path().join("ok.zip");
        write_zip(&zip_path, &[("x.txt", b"hello")]);
        let request = request(&zip_path);
        let (store, admission) = store(1, 4, 5);
        let held = admission.try_acquire(TaskKind::ArchiveExtract).unwrap();
        let initiator = {
            let store = store.clone();
            let request = request.clone();
            tokio::spawn(async move { store.get_with_access_shared(&request, None).await })
        };
        wait_until(&admission, 1).await;
        let waiter = {
            let store = store.clone();
            let request = request.clone();
            tokio::spawn(async move { store.get_with_access_shared(&request, None).await })
        };
        wait_until(&admission, 2).await;
        drop(held);
        let first = initiator.await.unwrap().expect("first extraction succeeds");
        let second = waiter.await.unwrap().expect("waiter shares the success");
        assert!(Arc::ptr_eq(&first, &second));
        assert_eq!(admission.waiting(), 0);
        assert!(admission.try_acquire(TaskKind::ArchiveExtract).is_ok());
        // A later request is served from the cache without taking a slot.
        let cached = store
            .get_with_access_shared(&request, None)
            .await
            .expect("cached archive");
        assert!(Arc::ptr_eq(&first, &cached));
    }

    #[tokio::test]
    async fn queued_initiator_disconnect_lets_a_waiter_take_over() {
        let dir = tempdir().unwrap();
        let zip_path = dir.path().join("takeover.zip");
        write_zip(&zip_path, &[("x.txt", b"ok")]);
        let request = request(&zip_path);
        let (store, admission) = store(1, 4, 5);
        let held = admission.try_acquire(TaskKind::ArchiveExtract).unwrap();
        let initiator = {
            let store = store.clone();
            let request = request.clone();
            tokio::spawn(async move { store.get_with_access_shared(&request, None).await })
        };
        wait_until(&admission, 1).await;
        let waiter = {
            let store = store.clone();
            let request = request.clone();
            tokio::spawn(async move { store.get_with_access_shared(&request, None).await })
        };
        wait_until(&admission, 2).await;
        // The queued initiator disconnects before extraction starts: its queue
        // position is released and the remaining waiter takes over.
        initiator.abort();
        let _ = initiator.await;
        wait_until(&admission, 1).await;
        drop(held);
        let extracted = tokio::time::timeout(Duration::from_secs(5), waiter)
            .await
            .expect("waiter finishes")
            .unwrap()
            .expect("waiter takes over the extraction");
        assert_eq!(
            fs::read_to_string(extracted.root.join("x.txt")).unwrap(),
            "ok"
        );
        assert_eq!(admission.waiting(), 0);
        assert!(admission.try_acquire(TaskKind::ArchiveExtract).is_ok());
    }

    #[tokio::test]
    async fn initiator_disconnect_after_start_leaves_the_extraction_running() {
        let dir = tempdir().unwrap();
        let zip_path = dir.path().join("detached.zip");
        write_zip(&zip_path, &[("x.txt", b"kept")]);
        let request = request(&zip_path);
        let (store, admission) = store(1, 4, 5);
        let held = admission.try_acquire(TaskKind::ArchiveExtract).unwrap();
        let initiator = {
            let store = store.clone();
            let request = request.clone();
            tokio::spawn(async move { store.get_with_access_shared(&request, None).await })
        };
        wait_until(&admission, 1).await;
        let waiter = {
            let store = store.clone();
            let request = request.clone();
            tokio::spawn(async move { store.get_with_access_shared(&request, None).await })
        };
        wait_until(&admission, 2).await;
        drop(held);
        // Waiting drops from 2 once the initiator is admitted (its queue slot
        // is released before the detached extraction task is spawned); it may
        // drop to 0 as well when the fast extraction finishes before the test
        // task wakes up, so wait for "below 2" instead of a transient exact 1.
        wait_until_below(&admission, 2).await;
        initiator.abort();
        let _ = initiator.await;
        let extracted = tokio::time::timeout(Duration::from_secs(5), waiter)
            .await
            .expect("waiter still gets the result")
            .unwrap()
            .expect("detached extraction completes");
        assert_eq!(
            fs::read_to_string(extracted.root.join("x.txt")).unwrap(),
            "kept"
        );
        assert_eq!(admission.waiting(), 0);
        assert!(admission.try_acquire(TaskKind::ArchiveExtract).is_ok());
    }

    #[tokio::test]
    async fn admission_timeout_answers_busy_for_the_shared_flight() {
        let dir = tempdir().unwrap();
        let zip_path = dir.path().join("timeout.zip");
        write_zip(&zip_path, &[("x.txt", b"late")]);
        let request = request(&zip_path);
        let (store, admission) = store(1, 4, 1);
        let held = admission.try_acquire(TaskKind::ArchiveExtract).unwrap();
        let initiator = {
            let store = store.clone();
            let request = request.clone();
            tokio::spawn(async move { store.get_with_access_shared(&request, None).await })
        };
        wait_until(&admission, 1).await;
        let waiter = {
            let store = store.clone();
            let request = request.clone();
            tokio::spawn(async move { store.get_with_access_shared(&request, None).await })
        };
        wait_until(&admission, 2).await;
        // Neither request gets a slot before the one-second wait budget ends;
        // both the queued initiator and the shared-flight waiter answer busy
        // and the running/free slot is left untouched.
        let first = tokio::time::timeout(Duration::from_secs(5), initiator)
            .await
            .expect("initiator finishes")
            .unwrap();
        let second = tokio::time::timeout(Duration::from_secs(5), waiter)
            .await
            .expect("waiter finishes")
            .unwrap();
        assert!(matches!(first, Err(ArchiveExtractError::Busy)));
        assert!(matches!(second, Err(ArchiveExtractError::Busy)));
        assert_eq!(admission.waiting(), 0);
        drop(held);
        assert!(admission.try_acquire(TaskKind::ArchiveExtract).is_ok());
    }

    #[tokio::test]
    async fn wait_disabled_rejects_archive_busy_without_queueing() {
        let dir = tempdir().unwrap();
        let zip_path = dir.path().join("nowait.zip");
        write_zip(&zip_path, &[("x.txt", b"now")]);
        let request = request(&zip_path);
        let (store, admission) = store(1, 8, 0);
        let held = admission.try_acquire(TaskKind::ArchiveExtract).unwrap();
        let busy = store.get_with_access_shared(&request, None).await;
        assert!(matches!(busy, Err(ArchiveExtractError::Busy)));
        assert_eq!(admission.waiting(), 0);
        drop(held);
        let extracted = store
            .get_with_access_shared(&request, None)
            .await
            .expect("slot free again");
        assert_eq!(
            fs::read_to_string(extracted.root.join("x.txt")).unwrap(),
            "now"
        );
    }
}
