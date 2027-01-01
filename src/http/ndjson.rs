//! Shared NDJSON response helpers for streaming endpoints (search and the
//! global settings save progress stream).

use std::pin::Pin;
use std::task::{Context, Poll};

use axum::body::{Body, Bytes};
use axum::http::{StatusCode, header};
use axum::response::Response;
use futures_core::Stream;
use tokio::sync::mpsc;

/// One NDJSON line: compact JSON followed by a newline.
pub(crate) fn ndjson_line(value: serde_json::Value) -> String {
    format!("{value}\n")
}

/// Stream one NDJSON line per channel message. Dropping the body drops the
/// receiver, which closes the channel and stops the producer.
pub(crate) fn ndjson_response(receiver: mpsc::Receiver<String>) -> Response {
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "application/x-ndjson; charset=utf-8")
        .header(header::CACHE_CONTROL, "no-store")
        .header("X-Content-Type-Options", "nosniff")
        .body(Body::from_stream(NdjsonStream(receiver)))
        .expect("ndjson response has valid headers")
}

struct NdjsonStream(mpsc::Receiver<String>);

impl Stream for NdjsonStream {
    type Item = Result<Bytes, std::convert::Infallible>;

    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        match self.0.poll_recv(cx) {
            Poll::Ready(Some(line)) => Poll::Ready(Some(Ok(Bytes::from(line)))),
            Poll::Ready(None) => Poll::Ready(None),
            Poll::Pending => Poll::Pending,
        }
    }
}
