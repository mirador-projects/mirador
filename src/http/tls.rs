use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use anyhow::Context;
use rustls::pki_types::pem::PemObject;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

use crate::http::addr::format_addr;
use crate::http::connections::{ConnectionCounter, ConnectionGuard, ConnectionSource};

pub fn load_tls(cert_path: &Path, key_path: &Path) -> anyhow::Result<tokio_rustls::TlsAcceptor> {
    let cert_bytes = std::fs::read(cert_path)
        .with_context(|| format!("无法读取 TLS 证书: {}", cert_path.display()))?;
    let certs = rustls::pki_types::CertificateDer::pem_slice_iter(&cert_bytes)
        .collect::<Result<Vec<_>, _>>()
        .with_context(|| format!("无法解析 TLS 证书: {}", cert_path.display()))?;
    if certs.is_empty() {
        anyhow::bail!("TLS 证书文件不包含有效证书: {}", cert_path.display());
    }
    let key_bytes = std::fs::read(key_path)
        .with_context(|| format!("无法读取 TLS 私钥: {}", key_path.display()))?;
    let key = rustls::pki_types::PrivateKeyDer::from_pem_slice(&key_bytes)
        .with_context(|| format!("无法解析 TLS 私钥: {}", key_path.display()))?;
    #[allow(deprecated)]
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let config = rustls::ServerConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .context("TLS 协议版本初始化失败")?
        .with_no_client_auth()
        .with_single_cert(certs, key)
        .context("TLS 证书与私钥不匹配或格式无效")?;
    Ok(tokio_rustls::TlsAcceptor::from(Arc::new(config)))
}

pub(crate) fn host_has_port(host: &str) -> bool {
    if host.starts_with('[') {
        return host
            .find(']')
            .is_some_and(|end| host[end + 1..].starts_with(':'));
    }
    host.rsplit_once(':').is_some_and(|(name, port)| {
        !name.is_empty() && !port.is_empty() && port.chars().all(|ch| ch.is_ascii_digit())
    })
}

/// Build the 308 redirect response for a plaintext HTTP request arriving on a
/// TLS listener port. Returns None when the request line is malformed or the
/// Host header contains unsafe characters.
pub(crate) fn https_redirect_response(
    request: &str,
    local: std::net::SocketAddr,
) -> Option<String> {
    let first_line = request.lines().next()?.trim_end_matches('\r');
    let mut parts = first_line.split_whitespace();
    let _method = parts.next()?;
    let target = parts.next()?;
    if target.is_empty() || target.chars().any(|ch| ch.is_control()) {
        return None;
    }
    let mut host: Option<&str> = None;
    for line in request.lines().skip(1) {
        let line = line.trim_end_matches('\r');
        if line.is_empty() {
            break;
        }
        if let Some((name, value)) = line.split_once(':')
            && name.trim().eq_ignore_ascii_case("host")
        {
            let value = value.trim();
            if value.is_empty() {
                continue;
            }
            if value.chars().any(|ch| {
                ch.is_control() || ch.is_whitespace() || matches!(ch, '/' | '\\' | '@' | '?' | '#')
            }) {
                return None;
            }
            host = Some(value);
            break;
        }
    }
    let fallback = format_addr(&local.ip().to_string(), local.port());
    let authority = match host {
        Some(value) if host_has_port(value) => value.to_string(),
        Some(value) => {
            if local.port() == 443 {
                value.to_string()
            } else {
                format!("{value}:{}", local.port())
            }
        }
        None => fallback,
    };
    let path = if let Some(rest) = target
        .strip_prefix("http://")
        .or_else(|| target.strip_prefix("https://"))
    {
        match rest.find(['/', '?']) {
            Some(index) if rest.as_bytes()[index] == b'/' => rest[index..].to_string(),
            Some(index) => format!("/{}", &rest[index..]),
            None => "/".to_string(),
        }
    } else if target.starts_with('/') {
        target.to_string()
    } else {
        format!("/{target}")
    };
    let location = crate::core::routes::https_redirect_location(&authority, &path);
    Some(format!(
        "HTTP/1.1 308 Permanent Redirect\r\nLocation: {location}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
    ))
}

pub(crate) async fn handle_plain_http(mut stream: tokio::net::TcpStream) {
    let local = stream
        .local_addr()
        .unwrap_or_else(|_| std::net::SocketAddr::from(([127, 0, 0, 1], 443)));
    let mut buffer = Vec::with_capacity(1024);
    let mut chunk = [0u8; 1024];
    loop {
        match stream.read(&mut chunk).await {
            Ok(0) => break,
            Ok(read) => {
                buffer.extend_from_slice(&chunk[..read]);
                if buffer.windows(4).any(|window| window == b"\r\n\r\n") || buffer.len() >= 8192 {
                    break;
                }
            }
            Err(_) => return,
        }
    }
    let request = String::from_utf8_lossy(&buffer);
    if let Some(response) = https_redirect_response(&request, local) {
        let _ = stream.write_all(response.as_bytes()).await;
        let _ = stream.shutdown().await;
    }
}

const TLS_PEEK_TIMEOUT: Duration = Duration::from_secs(5);
const TLS_HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(10);
const TLS_MAX_HANDSHAKES: usize = 128;

pub(crate) struct TlsListener {
    accepted: tokio::sync::mpsc::UnboundedReceiver<(
        tokio_rustls::server::TlsStream<tokio::net::TcpStream>,
        ConnectionGuard,
    )>,
    accept_task: tokio::task::JoinHandle<()>,
}

impl TlsListener {
    pub(crate) fn new(
        tcp: tokio::net::TcpListener,
        acceptor: tokio_rustls::TlsAcceptor,
        counter: Arc<ConnectionCounter>,
    ) -> Self {
        let (tx, accepted) = tokio::sync::mpsc::unbounded_channel();
        let semaphore = Arc::new(tokio::sync::Semaphore::new(TLS_MAX_HANDSHAKES));
        let accept_task = tokio::spawn(async move {
            loop {
                let (stream, _addr) = match tcp.accept().await {
                    Ok(ok) => ok,
                    Err(_) => continue,
                };
                // Count every accepted connection (including the ones still
                // peeking/handshaking) and close immediately at the cap.
                let Some(guard) = counter.try_acquire() else {
                    drop(stream);
                    continue;
                };
                let acceptor = acceptor.clone();
                let tx = tx.clone();
                let Ok(permit) = semaphore.clone().acquire_owned().await else {
                    return;
                };
                tokio::spawn(async move {
                    let permit = permit;
                    let mut first = [0u8; 1];
                    let peek =
                        tokio::time::timeout(TLS_PEEK_TIMEOUT, stream.peek(&mut first)).await;
                    match peek {
                        Ok(Ok(1)) if first[0] == 0x16 => {
                            if let Ok(Ok(tls)) =
                                tokio::time::timeout(TLS_HANDSHAKE_TIMEOUT, acceptor.accept(stream))
                                    .await
                            {
                                // The guard travels with the TLS stream and is
                                // released when the HTTP connection ends.
                                let _ = tx.send((tls, guard));
                            }
                        }
                        Ok(Ok(0)) | Ok(Err(_)) | Err(_) => {}
                        Ok(Ok(_)) => {
                            tokio::spawn(async move {
                                let _permit = permit;
                                let _guard = guard;
                                let _ = tokio::time::timeout(
                                    TLS_PEEK_TIMEOUT,
                                    handle_plain_http(stream),
                                )
                                .await;
                            });
                        }
                    }
                });
            }
        });
        Self {
            accepted,
            accept_task,
        }
    }
}

impl Drop for TlsListener {
    fn drop(&mut self) {
        self.accept_task.abort();
    }
}

impl ConnectionSource for TlsListener {
    type Io = tokio_rustls::server::TlsStream<tokio::net::TcpStream>;

    async fn accept(&mut self) -> Option<(Self::Io, ConnectionGuard)> {
        self.accepted.recv().await
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;
    use std::time::Duration;

    use axum::Router;
    use axum::routing::get;
    use rustls::pki_types::pem::PemObject;
    use tokio::io::{AsyncRead, AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpStream;
    use tokio::sync::oneshot;
    use tokio::time::timeout;

    use super::{TlsListener, load_tls};
    use crate::http::connections::{ConnectionConfig, ConnectionCounter, serve};

    // Test-only CA and localhost leaf certificate (SAN: localhost, 127.0.0.1)
    // used to exercise the real TLS listener and handshake connection counting.
    // The server chain is leaf + CA; the client trusts the CA.
    const TEST_CHAIN_PEM: &str = r"-----BEGIN CERTIFICATE-----
MIIBgjCCASmgAwIBAgIUc3MieNfuswqysP/cH3kpX6/ct88wCgYIKoZIzj0EAwIw
GjEYMBYGA1UEAwwPTWlyYWRvciBUZXN0IENBMCAXDTI3MDEwMTEyMzE0M1oYDzIx
MjYxMjA4MTIzMTQzWjAUMRIwEAYDVQQDDAlsb2NhbGhvc3QwWTATBgcqhkjOPQIB
BggqhkjOPQMBBwNCAARWH3kg1qbOwLLZMOKU58arUMbBRHS8fchofWFGKVaaeOt8
LD03p+DW43+bvpi7Z6dimuEXQv9USiBdnDQDj/+eo1EwTzAMBgNVHRMBAf8EAjAA
MA4GA1UdDwEB/wQEAwIHgDATBgNVHSUEDDAKBggrBgEFBQcDATAaBgNVHREEEzAR
gglsb2NhbGhvc3SHBH8AAAEwCgYIKoZIzj0EAwIDRwAwRAIgWhktzoZUyqDGG44v
5fRnwOtJwzz4y2M/aBYFWZCF7bgCIC9cP2NLeZJTRUKU4vJMizloahz0WYsV+fYo
1arX41js
-----END CERTIFICATE-----
-----BEGIN CERTIFICATE-----
MIIBeTCCASCgAwIBAgIULNne6rZp4AyZzPZnqByv2W9DhLgwCgYIKoZIzj0EAwIw
GjEYMBYGA1UEAwwPTWlyYWRvciBUZXN0IENBMCAXDTI3MDEwMTEyMzE0M1oYDzIx
MjYxMjA4MTIzMTQzWjAaMRgwFgYDVQQDDA9NaXJhZG9yIFRlc3QgQ0EwWTATBgcq
hkjOPQIBBggqhkjOPQMBBwNCAAQRqRGIcJILThGIuRFBMrtFs2cJI5+lY5oF6SJo
1KfxJP/sl16RqbIiZKuyIOzvLub6L00e39JSNlBmUxiFWY6/o0IwQDAdBgNVHQ4E
FgQU2onPwPFwzD8TYWDJOdSH3yuYOP4wDwYDVR0TAQH/BAUwAwEB/zAOBgNVHQ8B
Af8EBAMCAQYwCgYIKoZIzj0EAwIDRwAwRAIgKThJi1m/qO0nSiEJ9/d8fMlT3Cot
1YwriUhII0KL9XwCIFHPfWTifLaJGdVZ3U2QohvcoQV/hriHRlvOJj3IWQ1h
-----END CERTIFICATE-----
";

    const TEST_CA_PEM: &str = r"-----BEGIN CERTIFICATE-----
MIIBeTCCASCgAwIBAgIULNne6rZp4AyZzPZnqByv2W9DhLgwCgYIKoZIzj0EAwIw
GjEYMBYGA1UEAwwPTWlyYWRvciBUZXN0IENBMCAXDTI3MDEwMTEyMzE0M1oYDzIx
MjYxMjA4MTIzMTQzWjAaMRgwFgYDVQQDDA9NaXJhZG9yIFRlc3QgQ0EwWTATBgcq
hkjOPQIBBggqhkjOPQMBBwNCAAQRqRGIcJILThGIuRFBMrtFs2cJI5+lY5oF6SJo
1KfxJP/sl16RqbIiZKuyIOzvLub6L00e39JSNlBmUxiFWY6/o0IwQDAdBgNVHQ4E
FgQU2onPwPFwzD8TYWDJOdSH3yuYOP4wDwYDVR0TAQH/BAUwAwEB/zAOBgNVHQ8B
Af8EBAMCAQYwCgYIKoZIzj0EAwIDRwAwRAIgKThJi1m/qO0nSiEJ9/d8fMlT3Cot
1YwriUhII0KL9XwCIFHPfWTifLaJGdVZ3U2QohvcoQV/hriHRlvOJj3IWQ1h
-----END CERTIFICATE-----
";

    const TEST_KEY_PEM: &str = r"-----BEGIN EC PRIVATE KEY-----
MHcCAQEEIE5hEaTSHcJalsHAasJfUrP7q9dkbJ9j+8q1FWVN3oGJoAoGCCqGSM49
AwEHoUQDQgAEVh95INamzsCy2TDilOfGq1DGwUR0vH3IaH1hRilWmnjrfCw9N6fg
1uN/m76Yu2enYprhF0L/VEogXZw0A4//ng==
-----END EC PRIVATE KEY-----
";

    struct TlsServer {
        addr: std::net::SocketAddr,
        counter: Arc<ConnectionCounter>,
        shutdown: Option<oneshot::Sender<()>>,
        handle: tokio::task::JoinHandle<std::io::Result<()>>,
    }

    impl TlsServer {
        async fn wait(mut self) {
            if let Some(sender) = self.shutdown.take() {
                let _ = sender.send(());
            }
            timeout(Duration::from_secs(5), &mut self.handle)
                .await
                .expect("TLS server should stop in time")
                .expect("TLS server task")
                .expect("TLS server result");
        }
    }

    async fn start_tls_server(app: Router, max_connections: u32) -> TlsServer {
        let dir = tempfile::tempdir().unwrap();
        let cert_path = dir.path().join("cert.pem");
        let key_path = dir.path().join("key.pem");
        std::fs::write(&cert_path, TEST_CHAIN_PEM).unwrap();
        std::fs::write(&key_path, TEST_KEY_PEM).unwrap();
        let acceptor = load_tls(&cert_path, &key_path).expect("test certificate should load");
        drop(dir);

        let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
            .await
            .unwrap();
        let addr = listener.local_addr().unwrap();
        let counter = Arc::new(ConnectionCounter::new(max_connections));
        let source = TlsListener::new(listener, acceptor, Arc::clone(&counter));
        let (shutdown_tx, shutdown_rx) = oneshot::channel::<()>();
        let config = ConnectionConfig {
            max_connections,
            read_timeout: Duration::from_secs(5),
        };
        let handle = tokio::spawn(async move {
            serve(source, app, config, async move {
                let _ = shutdown_rx.await;
            })
            .await
        });
        TlsServer {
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

    async fn read_until_all<S: AsyncRead + Unpin>(stream: &mut S, needles: &[&str]) -> String {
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
                "connection closed before {needles:?}; received {:?}",
                String::from_utf8_lossy(&buffer)
            );
            buffer.extend_from_slice(&chunk[..read]);
            let text = String::from_utf8_lossy(&buffer).into_owned();
            if needles.iter().all(|needle| text.contains(needle)) {
                return text;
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

    fn tls_connector() -> tokio_rustls::TlsConnector {
        let mut roots = rustls::RootCertStore::empty();
        let certs = rustls::pki_types::CertificateDer::pem_slice_iter(TEST_CA_PEM.as_bytes())
            .collect::<Result<Vec<_>, _>>()
            .unwrap();
        for cert in certs {
            roots.add(cert).unwrap();
        }
        #[allow(deprecated)]
        let provider = Arc::new(rustls::crypto::ring::default_provider());
        let config = rustls::ClientConfig::builder_with_provider(provider)
            .with_safe_default_protocol_versions()
            .unwrap()
            .with_root_certificates(roots)
            .with_no_client_auth();
        tokio_rustls::TlsConnector::from(Arc::new(config))
    }

    #[tokio::test]
    async fn tls_counts_handshaking_connections_and_rejects_over_limit() {
        let app = Router::new().route("/ok", get(|| async { "tls-ok-body" }));
        let server = start_tls_server(app, 1).await;

        // Raw TCP connection: the TLS handshake is not complete yet, but the
        // connection already occupies the single global slot.
        let raw = TcpStream::connect(server.addr).await.unwrap();
        wait_for_active(&server.counter, 1).await;

        let mut over_limit = TcpStream::connect(server.addr).await.unwrap();
        expect_closed(&mut over_limit).await;
        assert_eq!(server.counter.active(), 1);

        // The counted connection can still finish its handshake and be served.
        let connector = tls_connector();
        let server_name = rustls::pki_types::ServerName::try_from("localhost").unwrap();
        let mut tls = connector
            .connect(server_name, raw)
            .await
            .expect("TLS handshake should succeed");
        tls.write_all(b"GET /ok HTTP/1.1\r\nHost: localhost\r\n\r\n")
            .await
            .unwrap();
        read_until_all(&mut tls, &["tls-ok-body"]).await;
        drop(tls);

        wait_for_active(&server.counter, 0).await;
        server.wait().await;
    }

    #[tokio::test]
    async fn plain_http_on_tls_port_redirects_and_releases_connection_slot() {
        let app = Router::new().route("/ok", get(|| async { "tls-ok-body" }));
        let server = start_tls_server(app, 1).await;

        let mut plain = TcpStream::connect(server.addr).await.unwrap();
        wait_for_active(&server.counter, 1).await;
        plain
            .write_all(b"GET /doc.md HTTP/1.1\r\nHost: localhost:8443\r\n\r\n")
            .await
            .unwrap();
        let response = read_until_all(
            &mut plain,
            &["308 Permanent Redirect", "https://localhost:8443/doc.md"],
        )
        .await;
        assert!(response.contains("Location: https://localhost:8443/doc.md"));
        expect_closed(&mut plain).await;
        wait_for_active(&server.counter, 0).await;
        server.wait().await;
    }
}
