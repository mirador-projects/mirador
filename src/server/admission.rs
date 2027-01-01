//! Global heavy-task admission: per-category hard concurrency caps, one
//! shared bounded wait queue and a single wait timeout.
//!
//! Three heavy-task categories are limited independently (archive first
//! extraction, global search, packaging/offline export). Every kind has its
//! own semaphore; when a category is full the request joins the one shared
//! wait queue (bounded by `task_queue_limit`) and waits up to
//! `task_wait_timeout_secs`. There is no per-IP accounting: a single client
//! can occupy every slot and every queue position.
//!
//! Queued requests are released when the client disconnects (dropping the
//! handler future drops the wait slot) or when the wait budget runs out.
//! Running tasks are never interrupted: a [`TaskPermit`] lives until the task
//! that owns it finishes.

use std::future::Future;
use std::sync::Arc;
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{Duration, Instant};

use axum::body::Body;
use axum::http::{StatusCode, header};
use axum::response::Response;
use tokio::sync::{OwnedSemaphorePermit, Semaphore};

use crate::limits::TaskLimits;

/// `Retry-After` value sent with every busy (503) response.
pub(crate) const RETRY_AFTER_SECS: &str = "2";
/// Busy error page / unlock error heading.
pub(crate) const BUSY_TITLE: &str = "当前操作较多";
/// Busy error page / unlock error message.
pub(crate) const BUSY_MESSAGE: &str = "正在处理的任务已满，请稍后重试。";
/// Busy error page / unlock error advice.
pub(crate) const BUSY_ADVICE: &str = "稍等几秒后再试。";
/// Body error for folder zip / offline package busy responses.
pub(crate) const BUSY_PACKAGE_ERROR: &str = "当前操作较多，请稍后重试。";
/// Body error for the global search busy response.
pub(crate) const BUSY_SEARCH_ERROR: &str = "busy";

/// The three independent heavy-task categories.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TaskKind {
    ArchiveExtract,
    Search,
    Package,
}

/// Why a request could not enter a task.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Busy {
    /// The category is full and there is no wait-queue position (queue limit
    /// reached, or no immediate slot and no queueing).
    QueueFull,
    /// Waiting is disabled (`task_wait_timeout_secs = 0`) or the wait budget
    /// expired before a slot or shared result arrived.
    WaitTimeout,
}

struct AdmissionInner {
    limits: TaskLimits,
    archive: Arc<Semaphore>,
    search: Arc<Semaphore>,
    package: Arc<Semaphore>,
    waiting: AtomicU32,
}

/// Shared admission controller for one process run. Cloning shares the same
/// semaphores and queue accounting.
#[derive(Clone)]
pub struct Admission {
    inner: Arc<AdmissionInner>,
}

impl Admission {
    pub fn new(limits: TaskLimits) -> Self {
        Self {
            inner: Arc::new(AdmissionInner {
                limits,
                archive: Arc::new(Semaphore::new(limits.archive_extract_concurrency as usize)),
                search: Arc::new(Semaphore::new(limits.search_concurrency as usize)),
                package: Arc::new(Semaphore::new(limits.package_concurrency as usize)),
                waiting: AtomicU32::new(0),
            }),
        }
    }

    fn semaphore(&self, kind: TaskKind) -> &Arc<Semaphore> {
        match kind {
            TaskKind::ArchiveExtract => &self.inner.archive,
            TaskKind::Search => &self.inner.search,
            TaskKind::Package => &self.inner.package,
        }
    }

    /// Start a fresh wait budget from the configured wait timeout. A budget is
    /// created once per request so every wait it performs (queue slot, then a
    /// shared archive result) shares the same total limit.
    pub fn wait_budget(&self) -> WaitBudget {
        WaitBudget::after(self.inner.limits.wait_timeout_secs)
    }

    /// Currently waiting requests across all categories.
    pub fn waiting(&self) -> u32 {
        self.inner.waiting.load(Ordering::Acquire)
    }

    fn try_take(&self, kind: TaskKind) -> Option<TaskPermit> {
        self.semaphore(kind)
            .clone()
            .try_acquire_owned()
            .ok()
            .map(|permit| TaskPermit { _permit: permit })
    }

    /// Take a slot immediately without queueing.
    pub fn try_acquire(&self, kind: TaskKind) -> Result<TaskPermit, Busy> {
        self.try_take(kind).ok_or(Busy::QueueFull)
    }

    /// Take a slot for `kind`, queueing in the shared bounded wait queue when
    /// the category is full.
    pub async fn acquire(&self, kind: TaskKind) -> Result<TaskPermit, Busy> {
        self.acquire_with_budget(kind, self.wait_budget()).await
    }

    /// Like [`Self::acquire`] but shares one wait budget with the caller.
    pub(crate) async fn acquire_with_budget(
        &self,
        kind: TaskKind,
        budget: WaitBudget,
    ) -> Result<TaskPermit, Busy> {
        if let Some(permit) = self.try_take(kind) {
            return Ok(permit);
        }
        if budget.remaining().is_none() {
            return Err(Busy::WaitTimeout);
        }
        let slot = self.enter_queue()?;
        let semaphore = self.semaphore(kind).clone();
        let result = with_wait_budget(budget, semaphore.acquire_owned()).await;
        drop(slot);
        match result {
            Ok(Ok(permit)) => Ok(TaskPermit { _permit: permit }),
            Ok(Err(_)) => Err(Busy::QueueFull),
            Err(busy) => Err(busy),
        }
    }

    /// Account a single-flight waiter in the shared wait queue. The returned
    /// guard releases the queue position when the wait ends, times out, or the
    /// request future is dropped on disconnect.
    pub(crate) fn begin_wait(&self, budget: WaitBudget) -> Result<WaitSlot, Busy> {
        if budget.remaining().is_none() {
            return Err(Busy::WaitTimeout);
        }
        self.enter_queue()
    }

    fn enter_queue(&self) -> Result<WaitSlot, Busy> {
        let limit = self.inner.limits.queue_limit;
        let mut current = self.inner.waiting.load(Ordering::Acquire);
        loop {
            if current >= limit {
                return Err(Busy::QueueFull);
            }
            match self.inner.waiting.compare_exchange_weak(
                current,
                current + 1,
                Ordering::AcqRel,
                Ordering::Acquire,
            ) {
                Ok(_) => {
                    return Ok(WaitSlot {
                        inner: self.inner.clone(),
                    });
                }
                Err(actual) => current = actual,
            }
        }
    }
}

/// Remaining wait time for one request. `limit == None` means waiting is
/// disabled (`task_wait_timeout_secs = 0`); a zero remaining duration is
/// treated as expired.
#[derive(Debug, Clone, Copy)]
pub struct WaitBudget {
    limit: Option<Duration>,
    started: Instant,
}

impl WaitBudget {
    fn after(secs: u32) -> Self {
        Self {
            limit: (secs > 0).then(|| Duration::from_secs(u64::from(secs))),
            started: Instant::now(),
        }
    }

    /// Time left before the budget expires; `None` when waiting is disabled or
    /// already spent.
    pub(crate) fn remaining(&self) -> Option<Duration> {
        let limit = self.limit?;
        let remaining = limit.saturating_sub(self.started.elapsed());
        (!remaining.is_zero()).then_some(remaining)
    }
}

/// Run `future` under the wait budget; `Err(Busy::WaitTimeout)` when the budget
/// is disabled or expires first. The future is dropped on timeout, so a
/// semaphore waiter leaves its queue and a flight waiter stops waiting.
pub(crate) async fn with_wait_budget<F: Future>(
    budget: WaitBudget,
    future: F,
) -> Result<F::Output, Busy> {
    let Some(remaining) = budget.remaining() else {
        return Err(Busy::WaitTimeout);
    };
    match tokio::time::timeout(remaining, future).await {
        Ok(output) => Ok(output),
        Err(_) => Err(Busy::WaitTimeout),
    }
}

/// A reserved position in the shared wait queue. Dropping it returns the
/// position immediately.
pub(crate) struct WaitSlot {
    inner: Arc<AdmissionInner>,
}

impl Drop for WaitSlot {
    fn drop(&mut self) {
        self.inner.waiting.fetch_sub(1, Ordering::AcqRel);
    }
}

/// One admitted heavy-task slot. Dropping it releases the category slot.
#[derive(Debug)]
pub struct TaskPermit {
    _permit: OwnedSemaphorePermit,
}

fn busy_response(body: serde_json::Value) -> Response {
    let text = body.to_string();
    let length = text.len();
    Response::builder()
        .status(StatusCode::SERVICE_UNAVAILABLE)
        .header(header::CONTENT_TYPE, "application/json; charset=utf-8")
        .header(header::CONTENT_LENGTH, length.to_string())
        .header(header::CACHE_CONTROL, "no-store")
        .header("X-Content-Type-Options", "nosniff")
        .header(header::RETRY_AFTER, RETRY_AFTER_SECS)
        .body(Body::from(text))
        .expect("busy response has valid headers")
}

/// `503` + `Retry-After: 2` + `{"error": error}`. Search sends `"busy"`;
/// folder zip and offline package send the shared busy copy.
pub(crate) fn busy_json(error: &str) -> Response {
    busy_response(serde_json::json!({ "error": error }))
}

/// `503` + `Retry-After: 2` JSON for the encrypted-archive unlock endpoint:
/// `{status, title, message, advice}` matching the other unlock errors.
pub(crate) fn busy_unlock_json() -> Response {
    busy_response(serde_json::json!({
        "status": "error",
        "title": BUSY_TITLE,
        "message": BUSY_MESSAGE,
        "advice": BUSY_ADVICE,
    }))
}

#[cfg(test)]
mod tests {
    use super::{Admission, Busy, TaskKind};
    use crate::limits::TaskLimits;
    use std::time::{Duration, Instant};

    fn limits(archive: u32, search: u32, package: u32, queue: u32, wait: u32) -> TaskLimits {
        TaskLimits {
            archive_extract_concurrency: archive,
            search_concurrency: search,
            package_concurrency: package,
            queue_limit: queue,
            wait_timeout_secs: wait,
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

    #[test]
    fn categories_have_independent_hard_caps() {
        let admission = Admission::new(limits(1, 2, 1, 0, 0));
        let archive = admission.try_acquire(TaskKind::ArchiveExtract).unwrap();
        let search_a = admission.try_acquire(TaskKind::Search).unwrap();
        let search_b = admission.try_acquire(TaskKind::Search).unwrap();
        let package = admission.try_acquire(TaskKind::Package).unwrap();
        assert_eq!(
            admission.try_acquire(TaskKind::ArchiveExtract).unwrap_err(),
            Busy::QueueFull
        );
        assert_eq!(
            admission.try_acquire(TaskKind::Search).unwrap_err(),
            Busy::QueueFull
        );
        assert_eq!(
            admission.try_acquire(TaskKind::Package).unwrap_err(),
            Busy::QueueFull
        );
        drop(archive);
        assert!(admission.try_acquire(TaskKind::ArchiveExtract).is_ok());
        drop(search_a);
        assert!(admission.try_acquire(TaskKind::Search).is_ok());
        drop(search_b);
        drop(package);
        assert!(admission.try_acquire(TaskKind::Package).is_ok());
    }

    #[tokio::test]
    async fn queued_waiter_runs_after_the_running_task_releases_its_slot() {
        let admission = Admission::new(limits(1, 1, 1, 4, 5));
        let held = admission.acquire(TaskKind::Search).await.unwrap();
        let waiter = {
            let admission = admission.clone();
            tokio::spawn(async move { admission.acquire(TaskKind::Search).await })
        };
        wait_until(&admission, 1).await;
        assert!(admission.try_acquire(TaskKind::Search).is_err());
        drop(held);
        let permit = tokio::time::timeout(Duration::from_secs(2), waiter)
            .await
            .expect("waiter admitted after release")
            .expect("waiter task joins")
            .expect("waiter gets the slot");
        assert_eq!(admission.waiting(), 0);
        drop(permit);
    }

    #[tokio::test]
    async fn queue_limit_is_shared_across_categories_but_free_slots_skip_the_queue() {
        let admission = Admission::new(limits(1, 1, 1, 1, 5));
        let archive = admission.acquire(TaskKind::ArchiveExtract).await.unwrap();
        let search = admission.acquire(TaskKind::Search).await.unwrap();
        let waiter = {
            let admission = admission.clone();
            tokio::spawn(async move { admission.acquire(TaskKind::ArchiveExtract).await })
        };
        wait_until(&admission, 1).await;
        // The single queue position is taken by the archive waiter, so another
        // full category is rejected immediately.
        assert_eq!(
            admission.acquire(TaskKind::Search).await.unwrap_err(),
            Busy::QueueFull
        );
        // A category with free concurrency never needs the queue.
        let package = admission.acquire(TaskKind::Package).await.unwrap();
        drop(archive);
        drop(search);
        let archive_permit = tokio::time::timeout(Duration::from_secs(2), waiter)
            .await
            .expect("queued archive waiter admitted")
            .expect("task joins")
            .expect("archive slot granted");
        assert_eq!(admission.waiting(), 0);
        drop(package);
        drop(archive_permit);
    }

    #[tokio::test]
    async fn queue_limit_zero_rejects_immediately_without_touching_the_queue() {
        let admission = Admission::new(limits(1, 1, 1, 0, 5));
        let held = admission.acquire(TaskKind::Search).await.unwrap();
        assert_eq!(
            admission.acquire(TaskKind::Search).await.unwrap_err(),
            Busy::QueueFull
        );
        assert_eq!(admission.waiting(), 0);
        drop(held);
    }

    #[tokio::test]
    async fn wait_timeout_zero_rejects_busy_immediately_and_keeps_running_tasks() {
        let admission = Admission::new(limits(1, 1, 1, 8, 0));
        let held = admission.acquire(TaskKind::Package).await.unwrap();
        assert_eq!(
            admission.acquire(TaskKind::Package).await.unwrap_err(),
            Busy::WaitTimeout
        );
        assert_eq!(admission.waiting(), 0);
        // The running task is untouched by the rejected request.
        drop(held);
        assert!(admission.acquire(TaskKind::Package).await.is_ok());
    }

    #[tokio::test]
    async fn wait_timeout_expires_in_the_queue_and_running_task_keeps_its_slot() {
        let admission = Admission::new(limits(1, 1, 1, 4, 1));
        let held = admission.acquire(TaskKind::Search).await.unwrap();
        let started = Instant::now();
        let busy = admission.acquire(TaskKind::Search).await.unwrap_err();
        assert_eq!(busy, Busy::WaitTimeout);
        assert!(started.elapsed() >= Duration::from_millis(900));
        assert_eq!(admission.waiting(), 0);
        assert!(admission.try_acquire(TaskKind::Search).is_err());
        drop(held);
        assert!(admission.try_acquire(TaskKind::Search).is_ok());
    }

    #[tokio::test]
    async fn dropping_a_queued_future_releases_its_queue_position() {
        let admission = Admission::new(limits(1, 1, 1, 1, 5));
        let held = admission.acquire(TaskKind::Search).await.unwrap();
        let waiter = {
            let admission = admission.clone();
            tokio::spawn(async move { admission.acquire(TaskKind::Search).await })
        };
        wait_until(&admission, 1).await;
        waiter.abort();
        let _ = waiter.await;
        wait_until(&admission, 0).await;
        drop(held);
        let again =
            tokio::time::timeout(Duration::from_secs(2), admission.acquire(TaskKind::Search))
                .await
                .expect("slot released after disconnect");
        assert!(again.is_ok());
    }

    #[tokio::test]
    async fn shared_flight_waiter_slots_use_the_same_queue_accounting() {
        let admission = Admission::new(limits(1, 1, 1, 2, 5));
        let budget = admission.wait_budget();
        let first = admission.begin_wait(budget).unwrap();
        let second = admission.begin_wait(budget).unwrap();
        assert_eq!(admission.waiting(), 2);
        assert_eq!(admission.begin_wait(budget).err(), Some(Busy::QueueFull));
        drop(first);
        assert_eq!(admission.waiting(), 1);
        drop(second);
        assert_eq!(admission.waiting(), 0);
    }

    #[tokio::test]
    async fn wait_budget_zero_disables_waiting_for_shared_flights() {
        let admission = Admission::new(limits(1, 1, 1, 4, 0));
        assert_eq!(
            admission.begin_wait(admission.wait_budget()).err(),
            Some(Busy::WaitTimeout)
        );
        assert_eq!(admission.waiting(), 0);
    }

    #[tokio::test]
    async fn u32_max_limits_do_not_overflow_and_still_admit() {
        let admission = Admission::new(TaskLimits {
            archive_extract_concurrency: u32::MAX,
            search_concurrency: u32::MAX,
            package_concurrency: u32::MAX,
            queue_limit: u32::MAX,
            wait_timeout_secs: u32::MAX,
        });
        assert!(admission.wait_budget().remaining().is_some());
        let first = admission.acquire(TaskKind::Search).await.unwrap();
        let second = admission.try_acquire(TaskKind::Search).unwrap();
        drop(first);
        drop(second);
        assert_eq!(admission.waiting(), 0);
    }
}
