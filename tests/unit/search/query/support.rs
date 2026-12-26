//! Shared helpers for the search unit modules.
#![allow(dead_code)]

use std::path::{Path, PathBuf};

use axum::body::{Body, to_bytes};
use axum::http::{HeaderMap, Method, Request, StatusCode};
use mirador::limits::{Limits, SearchLimits};
use mirador::plugin::{PluginHost, ServiceKind};
use mirador::server::{AppState, app};
use tower::ServiceExt;

pub const FIXTURE_BASE: &str = "tests/fixtures/search/query";

pub fn fixture_root(id: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join(FIXTURE_BASE)
        .join(id)
        .join("root")
}

/// Default fixture state: search enabled, unlimited preview, built-in plugins.
pub fn state_for(root: &Path) -> AppState {
    build_state(root, Options::default())
}

pub fn fixture_state(id: &str) -> AppState {
    state_for(&fixture_root(id))
}

#[derive(Default)]
pub struct Options {
    pub no_search: bool,
    pub max_preview: u64,
    pub limits: Limits,
    pub plugins: Option<PluginHost>,
}

impl Options {
    pub fn no_search(mut self) -> Self {
        self.no_search = true;
        self
    }

    pub fn max_preview(mut self, bytes: u64) -> Self {
        self.max_preview = bytes;
        self
    }

    pub fn search_limits(mut self, limits: SearchLimits) -> Self {
        self.limits.search = limits;
        self
    }

    pub fn without_content_search(mut self) -> Self {
        self.plugins = Some(without_content_search());
        self
    }
}

pub fn build_state(root: &Path, options: Options) -> AppState {
    let canonical = std::fs::canonicalize(root).expect("fixture root must exist");
    let state = AppState::new(canonical, options.no_search, options.max_preview)
        .with_limits(options.limits);
    match options.plugins {
        Some(plugins) => state.with_plugins(std::sync::Arc::new(plugins)),
        None => state,
    }
}

/// Built-in host with the `ContentSearch` service removed (content plugin off).
pub fn without_content_search() -> PluginHost {
    let mut host = PluginHost::builtins();
    host.services
        .retain(|contribution| contribution.service != ServiceKind::ContentSearch);
    host
}

pub fn limits(
    scan_files: usize,
    scan_time_ms: u64,
    max_groups: usize,
    max_hits: usize,
    hits_per_file: usize,
) -> SearchLimits {
    SearchLimits {
        scan_files,
        scan_time_ms,
        max_groups,
        max_hits,
        hits_per_file,
    }
}

pub struct Fetched {
    pub status: StatusCode,
    pub headers: HeaderMap,
    pub body: String,
}

impl Fetched {
    pub fn header(&self, name: &str) -> String {
        self.headers
            .get(name)
            .and_then(|value| value.to_str().ok())
            .unwrap_or_default()
            .to_string()
    }

    pub fn location(&self) -> String {
        self.header("location")
    }

    pub fn content_type(&self) -> String {
        self.header("content-type")
    }
}

pub async fn send(state: &AppState, method: Method, uri: &str) -> Fetched {
    let request = Request::builder()
        .method(method)
        .uri(uri)
        .body(Body::empty())
        .expect("valid test request");
    let response = app(state.clone()).oneshot(request).await.unwrap();
    let status = response.status();
    let headers = response.headers().clone();
    let bytes = to_bytes(response.into_body(), 32 * 1024 * 1024)
        .await
        .unwrap();
    Fetched {
        status,
        headers,
        body: String::from_utf8_lossy(&bytes).into_owned(),
    }
}

pub async fn get(state: &AppState, uri: &str) -> Fetched {
    send(state, Method::GET, uri).await
}

pub async fn head(state: &AppState, uri: &str) -> Fetched {
    send(state, Method::HEAD, uri).await
}

pub async fn post(state: &AppState, uri: &str) -> Fetched {
    send(state, Method::POST, uri).await
}

// ---------------------------------------------------------------------------
// Tiny HTML extraction helpers. The search page markup is stable and small;
// these helpers keep assertions readable without adding a regex dependency.
// ---------------------------------------------------------------------------

pub fn decode_entities(value: &str) -> String {
    value
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&amp;", "&")
}

pub fn attr(tag: &str, name: &str) -> Option<String> {
    let needle = format!("{name}=\"");
    let start = tag.find(&needle)? + needle.len();
    let rest = &tag[start..];
    let end = rest.find('"')?;
    Some(rest[..end].to_string())
}

pub fn between<'a>(text: &'a str, start: &str, end: &str) -> Option<&'a str> {
    let from = text.find(start)? + start.len();
    let to = text[from..].find(end)? + from;
    Some(&text[from..to])
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Group {
    pub kind: String,
    pub match_kind: String,
    pub hits: usize,
    pub truncated: bool,
    pub href: String,
    pub scene: Option<String>,
    pub return_dir: Option<String>,
    pub return_file: Option<String>,
    pub aria: String,
    pub dir: String,
    pub name: String,
    pub count: String,
}

impl Group {
    pub fn plain_dir(&self) -> String {
        decode_entities(&self.dir)
    }

    pub fn plain_name(&self) -> String {
        decode_entities(&self.name)
    }

    pub fn plain_href(&self) -> String {
        decode_entities(&self.href)
    }

    pub fn plain_aria(&self) -> String {
        decode_entities(&self.aria)
    }

    pub fn plain_count(&self) -> String {
        decode_entities(&self.count)
    }

    pub fn display(&self) -> String {
        format!("{}{}", self.plain_dir(), self.plain_name())
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Hit {
    pub href: String,
    pub line: usize,
    pub snippet: String,
    pub aria: String,
    pub scene: Option<String>,
}

impl Hit {
    pub fn plain_href(&self) -> String {
        decode_entities(&self.href)
    }

    pub fn plain_snippet(&self) -> String {
        decode_entities(&self.snippet)
    }

    pub fn plain_aria(&self) -> String {
        decode_entities(&self.aria)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct More {
    pub attrs: String,
    pub href: String,
    pub note: String,
}

impl More {
    pub fn plain_href(&self) -> String {
        decode_entities(&self.href)
    }

    pub fn plain_note(&self) -> String {
        decode_entities(&self.note)
    }
}

pub fn group_sections(html: &str) -> Vec<&str> {
    let mut sections = Vec::new();
    let mut rest = html;
    while let Some(start) = rest.find("<section class=\"result-group\"") {
        let after = &rest[start..];
        let end = after
            .find("</section>")
            .map_or(after.len(), |index| index + 10);
        sections.push(&after[..end]);
        rest = &after[end..];
    }
    sections
}

pub fn groups(html: &str) -> Vec<Group> {
    group_sections(html)
        .into_iter()
        .map(|section| {
            let open_end = section.find('>').expect("result group open tag");
            let open = &section[..=open_end];
            let head_start = section
                .find("<a class=\"result-head\"")
                .expect("result head");
            let head_end = head_start + section[head_start..].find('>').unwrap();
            let head_tag = &section[head_start..=head_end];
            let head_body = &section[head_end..section.len() - "</section>".len()];
            let dir = between(head_body, "<span class=\"result-dir\">", "</span>").unwrap_or("");
            let name = between(head_body, "<span class=\"result-name\">", "</span>").unwrap_or("");
            let count = between(head_body, "<span class=\"badge\">", "</span>").unwrap_or("");
            Group {
                kind: attr(open, "data-kind").unwrap_or_default(),
                match_kind: attr(open, "data-match").unwrap_or_default(),
                hits: attr(open, "data-hits")
                    .and_then(|value| value.parse().ok())
                    .unwrap_or(0),
                truncated: attr(open, "data-truncated").as_deref() == Some("1"),
                href: attr(head_tag, "href").unwrap_or_default(),
                scene: attr(head_tag, "data-loading-scene"),
                return_dir: attr(head_tag, "data-return-dir"),
                return_file: attr(head_tag, "data-return-file"),
                aria: attr(head_tag, "aria-label").unwrap_or_default(),
                dir: dir.to_string(),
                name: name.to_string(),
                count: count.to_string(),
            }
        })
        .collect()
}

pub fn group_names(html: &str) -> Vec<String> {
    groups(html)
        .into_iter()
        .map(|group| format!("{}{}", group.plain_dir(), group.plain_name()))
        .collect()
}

pub fn hits(html: &str) -> Vec<Hit> {
    let mut out = Vec::new();
    let mut rest = html;
    while let Some(start) = rest.find("<a class=\"hit\"") {
        let after = &rest[start..];
        let end = after.find("</a>").map_or(after.len(), |index| index + 4);
        let anchor = &after[..end];
        let open_end = anchor.find('>').unwrap();
        let open = &anchor[..=open_end];
        let body = &anchor[open_end..];
        let line = between(body, "<span>第 ", " 行</span>")
            .and_then(|value| value.parse().ok())
            .unwrap_or(0);
        out.push(Hit {
            href: attr(open, "href").unwrap_or_default(),
            line,
            snippet: between(body, "<p class=\"hit-snippet\">", "</p>")
                .unwrap_or("")
                .to_string(),
            aria: attr(open, "aria-label").unwrap_or_default(),
            scene: attr(open, "data-loading-scene"),
        });
        rest = &after[end..];
    }
    out
}

pub fn hit_hrefs(html: &str) -> Vec<String> {
    hits(html).into_iter().map(|hit| hit.plain_href()).collect()
}

pub fn more_link(html: &str) -> Option<More> {
    let start = html.find("<div class=\"search-more-wrap\"")?;
    let after = &html[start..];
    let open_end = after.find('>')?;
    let open = &after[..=open_end];
    let note = between(after, "<p class=\"search-note\">", "</p>").unwrap_or("");
    let anchor_start = after.find("<a class=\"action search-more\"")?;
    let anchor_end = anchor_start + after[anchor_start..].find('>')?;
    let anchor = &after[anchor_start..=anchor_end];
    Some(More {
        attrs: open[..open.len() - 1].to_string(),
        href: attr(anchor, "href").unwrap_or_default(),
        note: note.to_string(),
    })
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Meta {
    pub exact: String,
    pub labels: Vec<String>,
}

pub fn meta(html: &str) -> Option<Meta> {
    let start = html.find("<div class=\"page-meta\"")?;
    let after = &html[start..];
    let open_end = after.find('>')?;
    let open = &after[..=open_end];
    let body = &after[open_end..];
    let labels = body
        .split("<span class=\"badge-label\">")
        .skip(1)
        .filter_map(|part| part.split("</span>").next())
        .map(decode_entities)
        .collect();
    Some(Meta {
        exact: attr(open, "data-search-exact").unwrap_or_default(),
        labels,
    })
}

pub fn meta_labels(html: &str) -> Vec<String> {
    meta(html).map(|meta| meta.labels).unwrap_or_default()
}

/// Opening `.page-body` tag attributes (including the leading space), or "".
pub fn body_attrs(html: &str) -> String {
    let Some(rest) = html.split("<div class=\"page-body\"").nth(1) else {
        return String::new();
    };
    let end = rest.find('>').unwrap_or(0);
    rest[..end].to_string()
}

pub fn page_form(html: &str) -> String {
    let Some(start) = html.find("<form class=\"search-page-form\"") else {
        return String::new();
    };
    let rest = &html[start..];
    let end = rest.find("</form>").map_or(rest.len(), |index| index + 7);
    rest[..end].to_string()
}

pub fn topbar_form(html: &str) -> String {
    let Some(start) = html.find("<form class=\"search-form\" id=\"search-form\"") else {
        return String::new();
    };
    let rest = &html[start..];
    let end = rest.find("</form>").map_or(rest.len(), |index| index + 7);
    rest[..end].to_string()
}

pub fn page_form_dir(html: &str) -> Option<String> {
    let form = page_form(html);
    let input = form
        .split("<input ")
        .find(|tag| tag.contains("name=\"dir\""))?;
    let tag = format!("<input {input}");
    attr(&tag, "value")
}

pub fn page_form_q(html: &str) -> Option<String> {
    let form = page_form(html);
    let input = form
        .split("<input ")
        .find(|tag| tag.contains("name=\"q\""))?;
    let tag = format!("<input {input}");
    attr(&tag, "value")
}

pub fn page_form_placeholder(html: &str) -> Option<String> {
    let form = page_form(html);
    let input = form
        .split("<input ")
        .find(|tag| tag.contains("name=\"q\""))?;
    let tag = format!("<input {input}");
    attr(&tag, "placeholder")
}

pub fn topbar_dir_input(html: &str) -> Option<String> {
    let form = topbar_form(html);
    let input = form
        .split("<input ")
        .find(|tag| tag.contains("name=\"dir\""))?;
    let tag = format!("<input {input}");
    attr(&tag, "value")
}

pub fn topbar_placeholder(html: &str) -> Option<String> {
    let form = topbar_form(html);
    let input = form
        .split("<input ")
        .find(|tag| tag.contains("id=\"search-input\""))?;
    let tag = format!("<input {input}");
    attr(&tag, "placeholder")
}

pub fn topbar_q(html: &str) -> Option<String> {
    let form = topbar_form(html);
    let input = form
        .split("<input ")
        .find(|tag| tag.contains("id=\"search-input\""))?;
    let tag = format!("<input {input}");
    attr(&tag, "value")
}

pub fn topbar_open_tag(html: &str) -> Option<String> {
    let start = html.find("<a class=\"icon-btn search-open\"")?;
    let rest = &html[start..];
    let end = rest.find('>')?;
    Some(rest[..=end].to_string())
}

pub fn topbar_open_href(html: &str) -> Option<String> {
    attr(&topbar_open_tag(html)?, "href")
}

pub fn has_empty(html: &str, text: &str) -> bool {
    html.contains("<div class=\"empty-state\">") && html.contains(text)
}

// ---------------------------------------------------------------------------
// Temporary roots.
// ---------------------------------------------------------------------------

pub fn write(root: &Path, rel: &str, content: impl AsRef<[u8]>) {
    let path = root.join(rel);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).unwrap();
    }
    std::fs::write(&path, content).unwrap();
}

pub fn temp_root() -> tempfile::TempDir {
    tempfile::tempdir().expect("temp root")
}

/// A small stored ZIP without pulling extra test-only crates into the manifest.
pub fn write_zip(path: &Path, entries: &[(&str, &[u8])]) {
    use std::io::Write;

    let file = std::fs::File::create(path).unwrap();
    let mut writer = zip::ZipWriter::new(file);
    for (name, content) in entries {
        writer
            .start_file(*name, zip::write::SimpleFileOptions::default())
            .unwrap();
        writer.write_all(content).unwrap();
    }
    writer.finish().unwrap();
}
