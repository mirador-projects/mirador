//! Cooperative cancellation for server-side blocking work.
//!
//! Axum drops the handler future when the client disconnects. A task started
//! with `spawn_blocking` keeps running after its `JoinHandle` is dropped, so
//! handlers create a [`CancelGuard`]; dropping the guard (on client disconnect
//! or normal completion) marks the shared [`CancelToken`] cancelled. Blocking
//! loops check the token and stop early, dropping partial temp files.

use std::io::{self, Read, Write};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

/// Shared cancellation flag handed to blocking work.
#[derive(Clone, Debug, Default)]
pub struct CancelToken {
    cancelled: Arc<AtomicBool>,
}

impl CancelToken {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn cancel(&self) {
        self.cancelled.store(true, Ordering::Relaxed);
    }

    pub fn is_cancelled(&self) -> bool {
        self.cancelled.load(Ordering::Relaxed)
    }
}

/// Cancels its token when dropped (handler future dropped on client disconnect).
pub struct CancelGuard {
    token: CancelToken,
}

impl CancelGuard {
    pub fn new() -> Self {
        Self {
            token: CancelToken::new(),
        }
    }

    pub fn token(&self) -> CancelToken {
        self.token.clone()
    }
}

impl Default for CancelGuard {
    fn default() -> Self {
        Self::new()
    }
}

impl Drop for CancelGuard {
    fn drop(&mut self) {
        self.token.cancel();
    }
}

/// Error returned by blocking work after observing cancellation.
pub fn cancelled_error() -> io::Error {
    io::Error::new(io::ErrorKind::Interrupted, "请求已取消")
}

/// Copy with cancellation checks between 64 KiB chunks.
pub fn copy_with_cancel<R: Read, W: Write>(
    reader: &mut R,
    writer: &mut W,
    cancel: &CancelToken,
) -> io::Result<u64> {
    let mut buffer = [0u8; 64 * 1024];
    let mut copied = 0u64;
    loop {
        if cancel.is_cancelled() {
            return Err(cancelled_error());
        }
        let read = reader.read(&mut buffer)?;
        if read == 0 {
            return Ok(copied);
        }
        writer.write_all(&buffer[..read])?;
        copied += read as u64;
    }
}
