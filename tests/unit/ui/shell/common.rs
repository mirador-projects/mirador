//! Shared helpers for the UI shell unit modules.
#![allow(dead_code)]

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use axum::body::{Body, to_bytes};
use axum::http::{HeaderMap, Request, StatusCode};
use clap::Parser as _;
use mirador::cli::Cli;
use mirador::instance::{InstanceLocation, RuntimeContext};
use mirador::roots::RootSet;
use mirador::server::{AppState, RunningState, RuntimeSettings, RuntimeSnapshot, app};
use mirador::settings::EffectiveSettings;
use std::path::{Path, PathBuf};
use tower::ServiceExt;

pub const FIXTURE_BASE: &str = "tests/fixtures/ui/shell";

/// Absolute root of a UI shell fixture (`tests/fixtures/ui/shell/<ID>/root`).
pub fn fixture_root(id: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join(FIXTURE_BASE)
        .join(id)
        .join("root")
}

/// A real `AppState` over an existing root with full preview.
pub fn state_for(root: &Path) -> AppState {
    state_with(root, 1024 * 1024)
}

pub fn state(id: &str) -> AppState {
    state_for(&fixture_root(id))
}

pub fn state_with(root: &Path, max_preview: u64) -> AppState {
    AppState::new(std::fs::canonicalize(root).unwrap(), max_preview)
}

/// A real runtime context (run-unit name + root set) for topbar instance info.
///
/// Mirrors `mirador run`: the runtime carries the unit display name, while
/// request handling reads the request-scoped root from `AppState.roots`.
pub fn state_with_runtime(roots: RootSet, unit: &str) -> AppState {
    let cli = Cli::try_parse_from(["mirador"]).expect("minimal cli");
    let effective = EffectiveSettings::from_cli_roots(&cli, roots.clone());
    let base = PathBuf::from("/tmp/mirador-ui-unit");
    let location = InstanceLocation {
        config_id: unit.to_string(),
        config_dir: base.join("instances").join(unit),
        name: unit.to_string(),
    };
    let runtime = Arc::new(RuntimeSettings {
        snapshot: Arc::new(Mutex::new(RuntimeSnapshot {
            startup: effective.clone(),
            effective,
            running: RunningState {
                roots: roots.clone(),
                main_port: 8000,
            },
            listening_tls: false,
            default_root: None,
        })),
        csrf: "ui-test-csrf".to_string(),
        settings_sessions: Arc::new(Mutex::new(HashMap::new())),
        restart: Arc::new(tokio::sync::Notify::new()),
        instance: Arc::new(RuntimeContext::new(
            base.clone(),
            roots.clone(),
            "uiunit".to_string(),
            base.join("run").join("locks").join("uiunit.lock"),
            location,
        )),
        save_lock: Arc::new(tokio::sync::Mutex::new(())),
    });
    AppState::with_roots(roots, 1024 * 1024).with_runtime(runtime)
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

    pub fn csp(&self) -> Option<String> {
        self.headers
            .get("content-security-policy")
            .map(|value| value.to_str().unwrap().to_string())
    }
}

/// Dispatch one GET through the real axum app without a socket.
pub async fn get(state: &AppState, uri: &str) -> Fetched {
    let request = Request::builder()
        .method("GET")
        .uri(uri)
        .body(Body::empty())
        .unwrap();
    let response = app(state.clone()).oneshot(request).await.unwrap();
    let status = response.status();
    let headers = response.headers().clone();
    let bytes = to_bytes(response.into_body(), 16 * 1024 * 1024)
        .await
        .unwrap();
    Fetched {
        status,
        headers,
        body: String::from_utf8_lossy(&bytes).into_owned(),
    }
}

/// Everything from `<!doctype` through `</head>` (inclusive).
pub fn head_of(body: &str) -> &str {
    let end = body.find("</head>").map(|index| index + "</head>".len());
    let start = body.find("<head>").unwrap_or(0);
    end.map(|end| &body[start..end]).unwrap_or("")
}

/// Application CSS source files concatenated in `web/src/app.ts` cascade order.
///
/// The shipped bundle is minified by esbuild; static contract assertions keep
/// reading the authored stylesheets so selectors stay readable and stable.
/// The import order is read from `app.ts` so a newly added stylesheet cannot
/// silently drift out of this helper.
pub fn css() -> String {
    let repo = Path::new(env!("CARGO_MANIFEST_DIR"));
    let app_ts = std::fs::read_to_string(repo.join("web/src/app.ts"))
        .expect("read web/src/app.ts for the CSS cascade order");
    let mut files = Vec::new();
    for line in app_ts.lines() {
        let line = line.trim();
        let Some(rest) = line.strip_prefix("import ") else {
            continue;
        };
        let rest = rest.trim();
        let Some(rest) = rest
            .strip_prefix("'./styles/")
            .or_else(|| rest.strip_prefix("\"./styles/"))
        else {
            continue;
        };
        let Some(file) = rest.split(['\'', '"']).next() else {
            continue;
        };
        if file.ends_with(".css") {
            files.push(file.to_string());
        }
    }
    assert!(
        !files.is_empty(),
        "web/src/app.ts should import at least one ./styles/*.css file"
    );
    let dir = repo.join("web/src/styles");
    let mut out = String::new();
    for file in files {
        out.push_str(
            &std::fs::read_to_string(dir.join(&file)).unwrap_or_else(|error| {
                panic!("read authored stylesheet {file}: {error}");
            }),
        );
        out.push('\n');
    }
    out
}

/// Text between two literal markers (first occurrence after `from`).
pub fn between<'a>(text: &'a str, start: &str, end: &str) -> &'a str {
    let Some(begin) = text.find(start) else {
        return "";
    };
    let rest = &text[begin + start.len()..];
    match rest.find(end) {
        Some(finish) => &rest[..finish],
        None => rest,
    }
}

/// Extract the value of the first `name="..."` / `name='...'` attribute.
pub fn attr<'a>(text: &'a str, name: &str) -> &'a str {
    let needle = format!("{name}=\"");
    if let Some(start) = text.find(&needle) {
        let rest = &text[start + needle.len()..];
        return rest.split('"').next().unwrap_or("");
    }
    ""
}

/// Normalize CSS for selector/declaration lookups: strip comments, collapse
/// whitespace so line/indent changes in source files do not break assertions.
pub fn normalized_css() -> String {
    let raw = css();
    let mut out = String::with_capacity(raw.len());
    let mut chars = raw.chars().peekable();
    let mut in_comment = false;
    let mut in_string = false;
    let mut quote = '"';
    while let Some(ch) = chars.next() {
        if in_comment {
            if ch == '*' && chars.peek() == Some(&'/') {
                chars.next();
                in_comment = false;
            }
            continue;
        }
        if in_string {
            out.push(ch);
            if ch == quote {
                in_string = false;
            } else if ch == '\\'
                && let Some(next) = chars.next()
            {
                out.push(next);
            }
            continue;
        }
        if ch == '/' && chars.peek() == Some(&'*') {
            chars.next();
            in_comment = true;
            continue;
        }
        if ch == '"' || ch == '\'' {
            in_string = true;
            quote = ch;
            out.push(ch);
            continue;
        }
        if ch.is_whitespace() {
            if !out.ends_with(' ') {
                out.push(' ');
            }
        } else {
            out.push(ch);
        }
    }
    out
}

/// Body of the first `marker { ... }` block in normalized CSS (brace-matched).
pub fn css_block(css: &str, marker: &str) -> String {
    let needle = format!("{marker} {{");
    let Some(start) = css.find(&needle) else {
        return String::new();
    };
    let rest = &css[start + needle.len()..];
    let mut depth = 1usize;
    for (index, ch) in rest.char_indices() {
        match ch {
            '{' => depth += 1,
            '}' => {
                depth -= 1;
                if depth == 0 {
                    return rest[..index].to_string();
                }
            }
            _ => {}
        }
    }
    rest.to_string()
}

/// `--token: value` declarations inside a block, normalized to trimmed strings.
pub fn css_tokens(block: &str) -> Vec<(String, String)> {
    let mut tokens = Vec::new();
    for part in block.split(';') {
        let part = part.trim();
        let Some((name, value)) = part.split_once(':') else {
            continue;
        };
        let name = name.trim();
        if !name.starts_with("--") {
            continue;
        }
        tokens.push((
            name.to_string(),
            value.trim().trim_end_matches(',').trim().to_string(),
        ));
    }
    tokens
}

/// Ordered list of labels from `data-tip="..."` inside an HTML fragment.
pub fn tips_in(fragment: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = fragment;
    while let Some(index) = rest.find("data-tip=\"") {
        let after = &rest[index + "data-tip=\"".len()..];
        let value = after.split('"').next().unwrap_or_default().to_string();
        let len = value.len();
        out.push(value);
        rest = &after[len..];
    }
    out
}

/// Extract outer text of elements matching a literal `<tag ... class="...">`.
/// Only used for simple, server-rendered chip spans/buttons without nested tags.
pub fn texts_of(body: &str, open_marker: &str, close: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = body;
    while let Some(index) = rest.find(open_marker) {
        let after_open = &rest[index..];
        let Some(tag_end) = after_open.find('>') else {
            break;
        };
        let content = &after_open[tag_end + 1..];
        let Some(close_at) = content.find(close) else {
            break;
        };
        out.push(
            content[..close_at]
                .split('<')
                .next()
                .unwrap_or_default()
                .trim()
                .to_string(),
        );
        rest = &content[close_at + close.len()..];
    }
    out
}

pub fn count(haystack: &str, needle: &str) -> usize {
    haystack.matches(needle).count()
}
