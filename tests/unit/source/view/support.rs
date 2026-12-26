//! Shared helpers for the SRC-01..SRC-04 unit modules.
//!
//! Tests build throwaway roots, drive the real Axum router and inspect the
//! generated source markup; browser interactions live in the integration
//! scenario instead.

use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::http::{HeaderMap, Method, Request, StatusCode};
use mirador::plugin::{ActionKind, AssetKind, IslandKind, PluginHost, PreviewKind, ServiceKind};
use mirador::server::AppState;
pub(super) use mirador::server::app as router;
use tower::ServiceExt as _;

/// Browser-like navigation headers. Node's bare `fetch` sends `Accept: */*`
/// and can be treated as a subresource for `.json`/`.js`/`.css`; unit requests
/// always declare a document navigation unless a test asks otherwise.
pub(super) const NAV: &[(&str, &str)] = &[
    ("Accept", "text/html"),
    ("Sec-Fetch-Mode", "navigate"),
    ("Sec-Fetch-Dest", "document"),
];

pub(super) fn write_files(root: &Path, files: &[(&str, &str)]) {
    for (name, content) in files {
        let path = root.join(name);
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).unwrap();
        }
        std::fs::write(path, content).unwrap();
    }
}

pub(super) fn write_bytes(root: &Path, name: &str, bytes: &[u8]) {
    let path = root.join(name);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).unwrap();
    }
    std::fs::write(path, bytes).unwrap();
}

pub(super) fn write_zip(path: &Path, entries: &[(&str, &[u8])]) {
    let file = std::fs::File::create(path).unwrap();
    let mut zip = zip::ZipWriter::new(file);
    let options =
        zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    for (name, data) in entries {
        zip.start_file(*name, options).unwrap();
        zip.write_all(data).unwrap();
    }
    zip.finish().unwrap();
}

pub(super) fn root_of(dir: &tempfile::TempDir) -> PathBuf {
    std::fs::canonicalize(dir.path()).unwrap()
}

pub(super) fn state_with(root: &Path, max_preview: u64) -> AppState {
    AppState::new(std::fs::canonicalize(root).unwrap(), false, max_preview)
}

pub(super) fn state(root: &Path) -> AppState {
    state_with(root, 0)
}

/// Built-in host with `ext-source` disabled: source preview/action/islands and
/// the highlight plugin that depends on `ext.source` are all gone.
pub(super) fn host_without_source() -> PluginHost {
    let mut host = PluginHost::builtins();
    host.previews
        .retain(|processor| processor.kind != PreviewKind::Source);
    host.actions
        .retain(|action| action.action != ActionKind::HtmlSource);
    host.islands.retain(|island| {
        island.island != IslandKind::Source && island.island != IslandKind::Minimap
    });
    host.services
        .retain(|service| service.service != ServiceKind::Highlight);
    host.assets.retain(|asset| {
        asset.asset != AssetKind::HighlightCss && asset.asset != AssetKind::HighlightJs
    });
    host
}

/// Built-in host with only `ext-highlight` disabled.
pub(super) fn host_without_highlight() -> PluginHost {
    let mut host = PluginHost::builtins();
    host.services
        .retain(|service| service.service != ServiceKind::Highlight);
    host.assets.retain(|asset| {
        asset.asset != AssetKind::HighlightCss && asset.asset != AssetKind::HighlightJs
    });
    host
}

pub(super) fn with_plugins(state: AppState, host: PluginHost) -> AppState {
    state.with_plugins(Arc::new(host))
}

pub(super) async fn request(
    app: Router,
    method: Method,
    uri: &str,
    headers: &[(&str, &str)],
) -> (StatusCode, HeaderMap, Vec<u8>) {
    let mut builder = Request::builder().method(method).uri(uri);
    for (name, value) in headers {
        builder = builder.header(*name, *value);
    }
    let request = builder
        .body(Body::empty())
        .unwrap_or_else(|error| panic!("invalid request {uri}: {error}"));
    let response = app.oneshot(request).await.unwrap();
    let status = response.status();
    let headers = response.headers().clone();
    let body = to_bytes(response.into_body(), 32_000_000)
        .await
        .unwrap()
        .to_vec();
    (status, headers, body)
}

pub(super) async fn get_nav(app: &Router, uri: &str) -> (StatusCode, HeaderMap, Vec<u8>) {
    request(app.clone(), Method::GET, uri, NAV).await
}

pub(super) async fn head_nav(app: &Router, uri: &str) -> (StatusCode, HeaderMap, Vec<u8>) {
    request(app.clone(), Method::HEAD, uri, NAV).await
}

pub(super) async fn page(app: &Router, uri: &str) -> (StatusCode, HeaderMap, String) {
    let (status, headers, body) = get_nav(app, uri).await;
    (status, headers, body_text(&body))
}

pub(super) fn header<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers.get(name).and_then(|value| value.to_str().ok())
}

pub(super) fn body_text(body: &[u8]) -> String {
    String::from_utf8(body.to_vec()).expect("response body should be UTF-8")
}

pub(super) fn assert_page_headers(headers: &HeaderMap) {
    assert_eq!(header(headers, "cache-control"), Some("no-store"));
    assert_eq!(header(headers, "x-content-type-options"), Some("nosniff"));
    assert!(
        header(headers, "content-security-policy")
            .is_some_and(|csp| csp.contains("script-src 'nonce-")),
        "page CSP missing: {:?}",
        header(headers, "content-security-policy")
    );
    assert_eq!(header(headers, "x-frame-options"), None);
}

/// Attribute value inside a single start tag.
pub(super) fn attr(tag: &str, name: &str) -> Option<String> {
    let needle = format!(" {name}=\"");
    let start = tag.find(&needle)? + needle.len();
    let rest = &tag[start..];
    let end = rest.find('"')?;
    Some(rest[..end].to_string())
}

/// Opening tag that starts with `prefix`, including the closing `>`.
pub(super) fn open_tag<'a>(html: &'a str, prefix: &str) -> Option<&'a str> {
    let start = html.find(prefix)?;
    let rest = &html[start..];
    let end = rest.find('>')?;
    Some(&rest[..=end])
}

pub(super) fn body_tag(html: &str) -> &str {
    open_tag(html, "<body").expect("page should have a body tag")
}

pub(super) fn data_islands(html: &str) -> Vec<String> {
    attr(body_tag(html), "data-islands")
        .unwrap_or_default()
        .split_whitespace()
        .map(str::to_string)
        .collect()
}

/// The `.island-actions` block inside the island head.
pub(super) fn actions_block(html: &str) -> &str {
    let start = html
        .find("<div class=\"island-actions\">")
        .expect("island actions block");
    let rest = &html[start..];
    let end = rest.find("</div>").expect("end of island actions");
    &rest[..end]
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct Action {
    pub label: String,
    pub id: Option<String>,
    pub href: Option<String>,
}

pub(super) fn actions(html: &str) -> Vec<Action> {
    let block = actions_block(html);
    let mut out = Vec::new();
    let mut rest = block;
    while let Some(index) = rest.find("class=\"action") {
        let tag_start = &rest[index..];
        let Some(tag_end) = tag_start.find('>') else {
            break;
        };
        let tag = &tag_start[..tag_end];
        if let Some(label) = attr(tag, "data-tip") {
            out.push(Action {
                label,
                id: attr(tag, "id"),
                href: attr(tag, "href"),
            });
        }
        rest = &tag_start[tag_end + 1..];
    }
    out
}

pub(super) fn action_labels(html: &str) -> Vec<String> {
    actions(html)
        .into_iter()
        .map(|action| action.label)
        .collect()
}

/// The `.island-meta` block inside the island head.
pub(super) fn meta_block(html: &str) -> &str {
    let start = html
        .find("<div class=\"island-meta\">")
        .expect("island meta block");
    let rest = &html[start..];
    let end = rest.find("</div>").expect("end of island meta");
    &rest[..end]
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct MetaChip {
    pub label: String,
    pub class: String,
    pub title: Option<String>,
}

pub(super) fn metas(html: &str) -> Vec<MetaChip> {
    let block = meta_block(html);
    let mut out = Vec::new();
    let mut rest = block;
    while let Some(index) = rest.find("<span class=\"island-meta-item") {
        let tag_start = &rest[index..];
        let Some(tag_end) = tag_start.find('>') else {
            break;
        };
        let tag = &tag_start[..tag_end];
        let label_start = &tag_start[tag_end + 1..];
        let Some(label_end) = label_start.find("</span>") else {
            break;
        };
        out.push(MetaChip {
            label: label_start[..label_end].to_string(),
            class: attr(tag, "class").unwrap_or_default(),
            title: attr(tag, "title"),
        });
        rest = &label_start[label_end + 7..];
    }
    out
}

pub(super) fn meta_labels(html: &str) -> Vec<String> {
    metas(html).into_iter().map(|meta| meta.label).collect()
}

/// `.source-wrap` opening tag (the first one in the body).
pub(super) fn source_wrap_tag(html: &str) -> String {
    open_tag(html, "<div class=\"source-wrap")
        .expect("source wrap tag")
        .to_string()
}

/// Everything between the first `<pre class="code">` and its closing `</pre>`.
pub(super) fn code_inner(html: &str) -> &str {
    let start = html
        .find("<pre class=\"code\">")
        .expect("source code block");
    let rest = &html[start + "<pre class=\"code\">".len()..];
    let end = rest.find("</pre>").expect("end of code block");
    &rest[..end]
}

/// Inner HTML of the `<code>` element inside the small-source code block.
pub(super) fn code_body(html: &str) -> &str {
    let inner = code_inner(html);
    let start = inner.find('>').expect("code open tag") + 1;
    let end = inner.rfind("</code>").expect("code close tag");
    &inner[start..end]
}

pub(super) fn count_occurrences(haystack: &str, needle: &str) -> usize {
    haystack.matches(needle).count()
}

/// Text content of a prompt/notice `<p class="...">...</p>` matching a class.
pub(super) fn note_with_class<'a>(html: &'a str, class: &str) -> Option<&'a str> {
    let needle = format!("<p class=\"{class}\">");
    let start = html.find(&needle)? + needle.len();
    let rest = &html[start..];
    let end = rest.find("</p>")?;
    Some(&rest[..end])
}

/// Find the start of a chunk section tag for row index `index`.
pub(super) fn chunk_tags(html: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = html;
    while let Some(index) = rest.find("<section class=\"source-chunk\"") {
        let tag_start = &rest[index..];
        let Some(end) = tag_start.find('>') else {
            break;
        };
        out.push(tag_start[..=end].to_string());
        rest = &tag_start[end + 1..];
    }
    out
}
