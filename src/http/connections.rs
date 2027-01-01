//! Instance-wide connection protection for the main listener.
//!
//! Every accepted connection takes one slot from a single global counter
//! (including connections still in the TLS peek/handshake stage); once
//! `max_connections` is reached, new connections are closed immediately
//! instead of being queued. No per-IP accounting is applied.
//!
//! Each connection also receives a request-header/idle read timeout: hyper
//! arms it while waiting for a request head (initial request and idle
//! keep-alive) and disarms it while a request body or response is in flight,
//! so slow headers and idle keep-alive connections close on time without
//! cutting active work.

use std::future::Future;
use std::io::ErrorKind;
use std::pin::pin;
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;

use axum::Router;
use hyper_util::rt::{TokioExecutor, TokioIo, TokioTimer};
use hyper_util::server::conn::auto::Builder;
use hyper_util::service::TowerToHyperService;
use tokio::io::{AsyncRead, AsyncWrite};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::watch;

use crate::core::limits::ConnectionLimits;

/// Effective connection protection for this process run.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct ConnectionConfig {
    pub max_connections: u32,
    pub read_timeout: Duration,
}

impl ConnectionConfig {
    pub(crate) fn from_limits(limits: ConnectionLimits) -> Self {
        Self {
            max_connections: limits.max_connections,
            read_timeout: Duration::from_secs(u64::from(limits.read_timeout_secs)),
        }
    }
}

/// Global connection counter shared by every accept path of the main listener.
#[derive(Debug)]
pub(crate) struct ConnectionCounter {
    active: AtomicUsize,
    max: usize,
}

impl ConnectionCounter {
    pub(crate) fn new(max_connections: u32) -> Self {
        Self {
            active: AtomicUsize::new(0),
            max: max_connections as usize,
        }
    }

    /// Reserve one slot, or return `None` when the instance is at its cap.
    pub(crate) fn try_acquire(self: &Arc<Self>) -> Option<ConnectionGuard> {
        let mut current = self.active.load(Ordering::Relaxed);
        loop {
            if current >= self.max {
                return None;
            }
            match self.active.compare_exchange_weak(
                current,
                current + 1,
                Ordering::AcqRel,
                Ordering::Relaxed,
            ) {
                Ok(_) => {
                    return Some(ConnectionGuard {
                        counter: Arc::clone(self),
                    });
                }
                Err(observed) => current = observed,
            }
        }
    }

    #[cfg(test)]
    pub(crate) fn active(&self) -> usize {
        self.active.load(Ordering::Acquire)
    }
}

/// RAII connection slot; dropping it (normal close, error or task abort)
/// releases the slot.
pub(crate) struct ConnectionGuard {
    counter: Arc<ConnectionCounter>,
}

impl Drop for ConnectionGuard {
    fn drop(&mut self) {
        self.counter.active.fetch_sub(1, Ordering::AcqRel);
    }
}

/// Accept source for the main listener. Implementations return only
/// connections that already hold a global slot; over-limit connections are
/// closed inside `accept`.
pub(crate) trait ConnectionSource: Send {
    type Io: AsyncRead + AsyncWrite + Unpin + Send + 'static;

    fn accept(&mut self) -> impl Future<Output = Option<(Self::Io, ConnectionGuard)>> + Send;
}

/// Plain TCP listener for an instance without TLS.
pub(crate) struct PlainListener {
    listener: TcpListener,
    counter: Arc<ConnectionCounter>,
}

impl PlainListener {
    pub(crate) fn new(listener: TcpListener, counter: Arc<ConnectionCounter>) -> Self {
        Self { listener, counter }
    }
}

impl ConnectionSource for PlainListener {
    type Io = TcpStream;

    async fn accept(&mut self) -> Option<(Self::Io, ConnectionGuard)> {
        loop {
            let (stream, _addr) = match self.listener.accept().await {
                Ok(accepted) => accepted,
                Err(error) => {
                    // Match the previous listener behaviour: retry connection
                    // errors immediately and pause on resource errors.
                    if !matches!(
                        error.kind(),
                        ErrorKind::ConnectionRefused
                            | ErrorKind::ConnectionAborted
                            | ErrorKind::ConnectionReset
                    ) {
                        tokio::time::sleep(Duration::from_secs(1)).await;
                    }
                    continue;
                }
            };
            let Some(guard) = self.counter.try_acquire() else {
                // At the instance cap: close immediately, never queue.
                drop(stream);
                continue;
            };
            return Some((stream, guard));
        }
    }
}

/// Serve the main router until `shutdown` resolves, then drain in-flight
/// connections gracefully. Connections are counted globally at accept time and
/// every connection gets the configured header/idle read timeout.
pub(crate) async fn serve<L>(
    mut source: L,
    app: Router,
    config: ConnectionConfig,
    shutdown: impl Future<Output = ()> + Send + 'static,
) -> std::io::Result<()>
where
    L: ConnectionSource,
{
    let (signal_tx, signal_rx) = watch::channel(());
    tokio::spawn(async move {
        shutdown.await;
        drop(signal_rx);
    });
    let (close_tx, close_rx) = watch::channel(());
    loop {
        let accepted = tokio::select! {
            accepted = source.accept() => accepted,
            _ = signal_tx.closed() => break,
        };
        let Some((io, guard)) = accepted else {
            break;
        };
        spawn_connection(
            io,
            guard,
            app.clone(),
            &signal_tx,
            &close_rx,
            config.read_timeout,
        );
    }
    drop(close_rx);
    drop(source);
    close_tx.closed().await;
    Ok(())
}

fn spawn_connection<L>(
    io: L,
    guard: ConnectionGuard,
    app: Router,
    signal_tx: &watch::Sender<()>,
    close_rx: &watch::Receiver<()>,
    read_timeout: Duration,
) where
    L: AsyncRead + AsyncWrite + Unpin + Send + 'static,
{
    let io = TokioIo::new(io);
    let service = TowerToHyperService::new(app);
    let signal_tx = signal_tx.clone();
    let close_rx = close_rx.clone();
    tokio::spawn(async move {
        let _guard = guard;
        let builder = connection_builder(read_timeout);
        let mut connection = pin!(builder.serve_connection(io, service));
        let mut draining = false;
        loop {
            tokio::select! {
                result = connection.as_mut() => {
                    // Client disconnects, header timeouts and malformed
                    // requests end this connection without affecting others.
                    let _ = result;
                    break;
                }
                _ = signal_tx.closed(), if !draining => {
                    draining = true;
                    connection.as_mut().graceful_shutdown();
                }
            }
        }
        drop(close_rx);
    });
}

/// Build the HTTP/1 connection configuration shared by every connection.
///
/// The Tokio timer is required for `header_read_timeout` to take effect; the
/// timeout covers the initial request head and idle keep-alive requests only.
fn connection_builder(read_timeout: Duration) -> Builder<TokioExecutor> {
    let mut builder = Builder::new(TokioExecutor::new());
    builder
        .http1()
        .timer(TokioTimer::new())
        .header_read_timeout(read_timeout);
    builder
}

#[cfg(test)]
mod tests {
    use std::net::SocketAddr;
    use std::sync::Arc;
    use std::time::Duration;

    use axum::Router;
    use axum::routing::{get, post};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpStream;
    use tokio::sync::oneshot;
    use tokio::task::JoinHandle;
    use tokio::time::timeout;

    use super::{ConnectionConfig, ConnectionCounter, ConnectionGuard, PlainListener, serve};
    use crate::core::limits::ConnectionLimits;

    struct TestServer {
        addr: SocketAddr,
        counter: Arc<ConnectionCounter>,
        shutdown: Option<oneshot::Sender<()>>,
        handle: JoinHandle<std::io::Result<()>>,
    }

    impl TestServer {
        fn stop(&mut self) {
            if let Some(sender) = self.shutdown.take() {
                let _ = sender.send(());
            }
        }

        async fn wait(mut self) {
            self.stop();
            timeout(Duration::from_secs(5), &mut self.handle)
                .await
                .expect("server should stop in time")
                .expect("server task")
                .expect("server result");
        }

        async fn shutdown(self) {
            self.wait().await;
        }
    }

    async fn start_server(app: Router, config: ConnectionConfig) -> TestServer {
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
            .await
            .unwrap();
        let addr = listener.local_addr().unwrap();
        let counter = Arc::new(ConnectionCounter::new(config.max_connections));
        let source = PlainListener::new(listener, Arc::clone(&counter));
        let (shutdown_tx, shutdown_rx) = oneshot::channel::<()>();
        let handle = tokio::spawn(async move {
            serve(source, app, config, async move {
                let _ = shutdown_rx.await;
            })
            .await
        });
        TestServer {
            addr,
            counter,
            shutdown: Some(shutdown_tx),
            handle,
        }
    }

    async fn wait_for_active(counter: &ConnectionCounter, expected: usize) {
        let deadline = tokio::time::Instant::now() + Duration::from_secs(3);
        loop {
            if counter.active() == expected {
                return;
            }
            assert!(
                tokio::time::Instant::now() < deadline,
                "active connections never reached {expected} (currently {})",
                counter.active()
            );
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    }

    async fn read_until(stream: &mut TcpStream, needle: &str) {
        let mut buffer = Vec::new();
        let mut chunk = [0u8; 1024];
        loop {
            let read = timeout(Duration::from_secs(3), stream.read(&mut chunk))
                .await
                .expect("timed out waiting for response")
                .expect("read response");
            assert_ne!(
                read,
                0,
                "connection closed before {needle:?}; received {:?}",
                String::from_utf8_lossy(&buffer)
            );
            buffer.extend_from_slice(&chunk[..read]);
            if String::from_utf8_lossy(&buffer).contains(needle) {
                return;
            }
        }
    }

    async fn expect_closed(stream: &mut TcpStream) {
        let mut chunk = [0u8; 64];
        let result = timeout(Duration::from_secs(3), stream.read(&mut chunk))
            .await
            .expect("server should close the connection");
        assert!(
            matches!(result, Ok(0) | Err(_)),
            "expected the server to close the connection, read {result:?}"
        );
    }

    #[test]
    fn connection_counter_enforces_limit_and_releases_on_drop() {
        let counter = Arc::new(ConnectionCounter::new(2));
        let first = counter.try_acquire().expect("first slot");
        let second = counter.try_acquire().expect("second slot");
        assert_eq!(counter.active(), 2);
        assert!(counter.try_acquire().is_none());
        drop(first);
        assert_eq!(counter.active(), 1);
        let third = counter.try_acquire().expect("released slot is reusable");
        assert_eq!(counter.active(), 2);
        drop(second);
        drop(third);
        assert_eq!(counter.active(), 0);
    }

    #[test]
    fn connection_counter_caps_concurrent_acquires() {
        let counter = Arc::new(ConnectionCounter::new(4));
        let barrier = Arc::new(std::sync::Barrier::new(8));
        let handles: Vec<_> = (0..8)
            .map(|_| {
                let counter = Arc::clone(&counter);
                let barrier = Arc::clone(&barrier);
                std::thread::spawn(move || {
                    barrier.wait();
                    counter.try_acquire()
                })
            })
            .collect();
        let guards: Vec<ConnectionGuard> = handles
            .into_iter()
            .filter_map(|handle| handle.join().unwrap())
            .collect();
        assert_eq!(guards.len(), 4);
        assert_eq!(counter.active(), 4);
        assert!(counter.try_acquire().is_none());
        drop(guards);
        assert_eq!(counter.active(), 0);
    }

    #[test]
    fn connection_config_maps_limits_without_overflow() {
        let config = ConnectionConfig::from_limits(ConnectionLimits {
            max_connections: u32::MAX,
            read_timeout_secs: u32::MAX,
        });
        assert_eq!(config.max_connections, u32::MAX);
        assert_eq!(
            config.read_timeout,
            Duration::from_secs(u64::from(u32::MAX))
        );
        let config = ConnectionConfig::from_limits(ConnectionLimits {
            max_connections: 3,
            read_timeout_secs: 15,
        });
        assert_eq!(config.max_connections, 3);
        assert_eq!(config.read_timeout, Duration::from_secs(15));
    }

    #[tokio::test]
    async fn connection_limit_rejects_excess_and_serves_after_release() {
        let app = Router::new().route("/ok", get(|| async { "hello-body" }));
        let mut server = start_server(
            app,
            ConnectionConfig {
                max_connections: 1,
                read_timeout: Duration::from_secs(5),
            },
        )
        .await;

        let mut first = TcpStream::connect(server.addr).await.unwrap();
        wait_for_active(&server.counter, 1).await;

        // While the first connection occupies the only slot, a new connection
        // is closed immediately instead of being queued.
        let mut second = TcpStream::connect(server.addr).await.unwrap();
        expect_closed(&mut second).await;
        assert_eq!(server.counter.active(), 1);

        // The established connection is unaffected.
        first
            .write_all(b"GET /ok HTTP/1.1\r\nHost: test\r\n\r\n")
            .await
            .unwrap();
        read_until(&mut first, "hello-body").await;

        drop(first);
        wait_for_active(&server.counter, 0).await;

        // Once the slot is released a fresh connection is served again.
        let mut third = TcpStream::connect(server.addr).await.unwrap();
        third
            .write_all(b"GET /ok HTTP/1.1\r\nHost: test\r\n\r\n")
            .await
            .unwrap();
        read_until(&mut third, "hello-body").await;
        drop(third);
        server.stop();
        server.wait().await;
    }

    #[tokio::test]
    async fn read_timeout_closes_incomplete_request_head() {
        let app = Router::new().route("/ok", get(|| async { "hello-body" }));
        let server = start_server(
            app,
            ConnectionConfig {
                max_connections: 8,
                read_timeout: Duration::from_millis(200),
            },
        )
        .await;

        let mut slow = TcpStream::connect(server.addr).await.unwrap();
        wait_for_active(&server.counter, 1).await;
        slow.write_all(b"GET /ok HTTP/1.1\r\nHost: test\r\n")
            .await
            .unwrap();
        expect_closed(&mut slow).await;
        wait_for_active(&server.counter, 0).await;
        server.shutdown().await;
    }

    #[tokio::test]
    async fn read_timeout_closes_idle_keep_alive_connection() {
        let app = Router::new().route("/ok", get(|| async { "hello-body" }));
        let server = start_server(
            app,
            ConnectionConfig {
                max_connections: 8,
                read_timeout: Duration::from_millis(200),
            },
        )
        .await;

        let mut idle = TcpStream::connect(server.addr).await.unwrap();
        idle.write_all(b"GET /ok HTTP/1.1\r\nHost: test\r\n\r\n")
            .await
            .unwrap();
        read_until(&mut idle, "hello-body").await;
        // The response finished; the connection now waits idle for a next
        // request and must be closed by the read timeout.
        expect_closed(&mut idle).await;
        wait_for_active(&server.counter, 0).await;
        server.shutdown().await;
    }

    #[tokio::test]
    async fn read_timeout_does_not_affect_active_requests_or_request_bodies() {
        let app = Router::new()
            .route(
                "/slow",
                get(|| async {
                    tokio::time::sleep(Duration::from_millis(350)).await;
                    "slow-response-body"
                }),
            )
            .route("/echo", post(|body: String| async move { body }));
        let server = start_server(
            app,
            ConnectionConfig {
                max_connections: 8,
                read_timeout: Duration::from_millis(120),
            },
        )
        .await;

        // A handler running longer than the read timeout still responds.
        let mut slow = TcpStream::connect(server.addr).await.unwrap();
        slow.write_all(b"GET /slow HTTP/1.1\r\nHost: test\r\n\r\n")
            .await
            .unwrap();
        read_until(&mut slow, "slow-response-body").await;
        drop(slow);

        // Headers arrive first, then the body is sent after the read timeout
        // window: an in-flight request body must not be cut off.
        let mut echo = TcpStream::connect(server.addr).await.unwrap();
        echo.write_all(b"POST /echo HTTP/1.1\r\nHost: test\r\nContent-Length: 4\r\n\r\n")
            .await
            .unwrap();
        tokio::time::sleep(Duration::from_millis(300)).await;
        echo.write_all(b"body").await.unwrap();
        read_until(&mut echo, "body").await;
        drop(echo);

        server.shutdown().await;
    }

    #[tokio::test]
    async fn read_timeout_does_not_cut_active_response_body() {
        let marker = b"slow-response-end-marker";
        let mut payload = vec![b'x'; 2 * 1024 * 1024];
        payload.extend_from_slice(marker);
        let app = Router::new().route(
            "/big",
            get(move || {
                let payload = payload.clone();
                async move { axum::body::Body::from(payload) }
            }),
        );
        let server = start_server(
            app,
            ConnectionConfig {
                max_connections: 8,
                read_timeout: Duration::from_millis(120),
            },
        )
        .await;

        let mut conn = TcpStream::connect(server.addr).await.unwrap();
        conn.write_all(b"GET /big HTTP/1.1\r\nHost: test\r\nConnection: close\r\n\r\n")
            .await
            .unwrap();
        // Wait for the response head, then stop reading longer than the read
        // timeout while the server is still writing the large body.
        let mut received = Vec::new();
        let mut chunk = [0u8; 4096];
        loop {
            let read = timeout(Duration::from_secs(3), conn.read(&mut chunk))
                .await
                .expect("timed out waiting for response head")
                .expect("read response head");
            assert_ne!(read, 0, "connection closed before response head");
            received.extend_from_slice(&chunk[..read]);
            if received.windows(4).any(|window| window == b"\r\n\r\n") {
                break;
            }
        }
        tokio::time::sleep(Duration::from_millis(400)).await;
        loop {
            let read = timeout(Duration::from_secs(5), conn.read(&mut chunk))
                .await
                .expect("response body stalled after the read timeout")
                .expect("read response body");
            if read == 0 {
                break;
            }
            received.extend_from_slice(&chunk[..read]);
        }
        assert!(
            received.ends_with(marker),
            "slow response body was cut; received {} bytes",
            received.len()
        );
        server.shutdown().await;
    }

    #[tokio::test]
    async fn graceful_shutdown_drains_in_flight_response() {
        let app = Router::new().route(
            "/slow",
            get(|| async {
                tokio::time::sleep(Duration::from_millis(250)).await;
                "drained-response"
            }),
        );
        let mut server = start_server(
            app,
            ConnectionConfig {
                max_connections: 4,
                read_timeout: Duration::from_secs(5),
            },
        )
        .await;

        let mut conn = TcpStream::connect(server.addr).await.unwrap();
        conn.write_all(b"GET /slow HTTP/1.1\r\nHost: test\r\n\r\n")
            .await
            .unwrap();
        tokio::time::sleep(Duration::from_millis(50)).await;
        server.stop();
        read_until(&mut conn, "drained-response").await;
        wait_for_active(&server.counter, 0).await;
        server.wait().await;
    }
}
