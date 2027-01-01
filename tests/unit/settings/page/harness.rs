//! In-process contract harness for the SET-04..SET-11 settings page specs.
//!
//! It builds the real settings router around a temporary run unit so tests can
//! exercise session exchange, rendering, form parsing, revision checks and TLS
//! editing without spawning the binary.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::http::{HeaderMap, Method, Request, StatusCode};
use clap::Parser;
use mirador::test_support::cli::Cli;
use mirador::test_support::roots::{RootEntry, RootName, RootSet};
use mirador::test_support::server::{
    AppState, RuntimeSettings, app, global_settings_app, settings_app,
};
use mirador::test_support::settings::{self, EffectiveSettings, StoredSettings};
use mirador::test_support::settings_link::{self, GeneratedLink};
use tempfile::TempDir;
use tower::ServiceExt;

#[path = "../../../support/runtime_fixture.rs"]
mod runtime_fixture;

pub const CLEAN: &str = "/settings?__mirador=settings";
pub const BOUNDARY: &str = "----mirador-unit-page-boundary";

#[derive(Clone)]
pub struct Options {
    pub unit: String,
    pub code: String,
    pub global: bool,
    /// Simulate a live run unit (runtime record + held main lock).
    pub running: bool,
    pub port: u16,
    pub listening_tls: bool,
    pub tls_cert: Option<PathBuf>,
    pub tls_key: Option<PathBuf>,
    /// Extra run roots (`name`, directory) in declaration order; empty keeps
    /// the default single `default` root.
    pub roots: Vec<(String, PathBuf)>,
}

impl Default for Options {
    fn default() -> Self {
        Self {
            unit: "unit-a".to_string(),
            code: "abcd2345".to_string(),
            global: false,
            running: true,
            port: 8000,
            listening_tls: false,
            tls_cert: None,
            tls_key: None,
            roots: Vec::new(),
        }
    }
}

pub struct Harness {
    pub _dir: TempDir,
    pub base_dir: PathBuf,
    pub root: PathBuf,
    pub instance_dir: PathBuf,
    pub settings_path: PathBuf,
    pub link_path: PathBuf,
    pub runtime: Arc<RuntimeSettings>,
    pub unit: String,
    pub live_code: Option<String>,
    runtime_record_path: PathBuf,
    main_lock_path: PathBuf,
    main_lock: Option<std::fs::File>,
    pub port: u16,
    pub app: Router,
    pub main_app: Router,
}

impl Harness {
    pub fn new() -> Self {
        Self::with(Options::default())
    }

    pub fn global() -> Self {
        Self::with(Options {
            unit: "--global".to_string(),
            code: mirador::test_support::server::GLOBAL_SETTINGS_CODE.to_string(),
            global: true,
            port: 0,
            ..Options::default()
        })
    }

    pub fn with(opts: Options) -> Self {
        let dir = tempfile::tempdir().expect("tempdir");
        let base_dir =
            std::fs::canonicalize(dir.path()).unwrap_or_else(|_| dir.path().to_path_buf());
        let root = if opts.global {
            base_dir.clone()
        } else {
            let root = base_dir.join("root");
            std::fs::create_dir_all(&root).unwrap();
            std::fs::write(root.join("doc.md"), "# settings fixture\n").unwrap();
            root
        };
        let instance_dir = if opts.global {
            base_dir.join("global-settings")
        } else {
            base_dir.join("instances").join(&opts.unit)
        };
        std::fs::create_dir_all(&instance_dir).unwrap();
        let settings_path = instance_dir.join("settings.toml");
        let link_path = instance_dir.join("settings-link.toml");

        let mut args = vec![
            "mirador".to_string(),
            "--root".to_string(),
            root.to_string_lossy().to_string(),
        ];
        if opts.port > 0 {
            args.push("--port".to_string());
            args.push(opts.port.to_string());
        }
        let cli = Cli::try_parse_from(args).expect("built-in CLI defaults must parse");
        let mut effective = EffectiveSettings::from_cli(&cli, &root);
        let mut roots = RootSet::single_default(root.clone());
        if !opts.roots.is_empty() {
            let entries: Vec<RootEntry> = opts
                .roots
                .iter()
                .map(|(name, path)| {
                    let name = RootName::parse(name).expect("test root name must be valid");
                    let path = std::fs::canonicalize(path).unwrap_or_else(|_| path.clone());
                    RootEntry::new(name, path)
                })
                .collect();
            roots = RootSet::from_entries(entries).expect("test roots must be valid");
        }
        effective.roots = roots.clone();
        if opts.global {
            effective.roots = RootSet::single_default(base_dir.clone());
            roots = RootSet::single_default(base_dir.clone());
        }
        effective.tls_cert = opts.tls_cert.clone();
        effective.tls_key = opts.tls_key.clone();
        if !opts.global {
            // `mirador run` persists the launch configuration before serving;
            // the settings editor starts from that stored profile baseline.
            settings::save_stored_to(&settings_path, &effective.to_stored())
                .expect("write initial settings.toml");
        }
        let run_dir = base_dir.join("run");
        std::fs::create_dir_all(run_dir.join("locks")).unwrap();
        let runtime_record_path = run_dir.join(format!("{}.toml", opts.code));
        let main_lock_path = run_dir.join("locks").join(format!("{}.lock", opts.code));
        let mut main_lock = None;
        let live_code = if !opts.global && opts.running {
            let file = mirador::test_support::fsutil::open_lock(&main_lock_path).unwrap();
            mirador::test_support::fsutil::acquire_lock(
                &file,
                mirador::test_support::fsutil::LockMode::Immediate,
            )
            .unwrap();
            let record = mirador::test_support::instance::RuntimeRecord {
                code: opts.code.clone(),
                profile: Some(opts.unit.clone()),
                pid: 4242,
                started_unix: 1,
                version: "test".to_string(),
                roots: roots.clone(),
                default_root: Some(root.to_string_lossy().to_string()),
                config_id: Some(opts.unit.clone()),
                config_dir: Some(instance_dir.to_string_lossy().to_string()),
                settings_path: Some(settings_path.to_string_lossy().to_string()),
                lock_path: main_lock_path.to_string_lossy().to_string(),
                main_origin: format!("http://127.0.0.1:{}", opts.port),
                main_port: opts.port,
                settings_origin: String::new(),
                settings_port: None,
                effective: Some(effective.clone()),
            };
            std::fs::write(
                &runtime_record_path,
                toml::to_string(&record).expect("serialize runtime record"),
            )
            .unwrap();
            main_lock = Some(file);
            Some(opts.code.clone())
        } else {
            None
        };
        let main_port = if opts.global { 0 } else { opts.port };
        let snapshot =
            runtime_fixture::snapshot(effective, roots.clone(), main_port, opts.listening_tls);
        let code = if opts.global {
            opts.code.clone()
        } else {
            mirador::test_support::instance::settings_unit_key(&opts.unit)
        };
        let location = runtime_fixture::location(
            if opts.global {
                "global"
            } else {
                opts.unit.as_str()
            },
            instance_dir.clone(),
            &opts.unit,
        );
        let lock_path = base_dir
            .join("run")
            .join("locks")
            .join(format!("{code}.lock"));
        let instance =
            runtime_fixture::runtime_context(base_dir.clone(), roots, &code, lock_path, location);
        let runtime = runtime_fixture::runtime_settings(snapshot, instance, "unit-test-csrf");
        // The settings process only binds loopback and is always plain HTTP;
        // `listening_tls` describes the main instance, which keeps its own TLS
        // state (used by the main app and the editor's status text).
        let mut settings_state = AppState::new(root.clone(), 0)
            .with_runtime(runtime.clone())
            .with_isolated_archive_temp();
        let mut main_state = settings_state.clone().with_tls(opts.listening_tls);
        if !opts.global {
            settings_state = settings_state.with_listen_ports(opts.port);
            main_state = main_state.with_listen_ports(opts.port);
        }
        let (app, main_app) = if opts.global {
            (
                global_settings_app(settings_state.clone()),
                global_settings_app(main_state),
            )
        } else {
            (settings_app(settings_state), app(main_state))
        };
        Self {
            _dir: dir,
            base_dir,
            root,
            instance_dir,
            settings_path,
            link_path,
            runtime,
            unit: opts.unit.clone(),
            live_code,
            runtime_record_path,
            main_lock_path,
            main_lock,
            port: if opts.global { 8000 } else { opts.port },
            app,
            main_app,
        }
    }

    pub fn generate_link(&self) -> GeneratedLink {
        settings_link::generate_at_path(&self.link_path).expect("generate settings link")
    }

    pub fn revision(&self) -> String {
        settings::settings_revision(&self.settings_path)
    }

    pub fn read_settings(&self) -> String {
        std::fs::read_to_string(&self.settings_path).unwrap_or_default()
    }

    pub fn stored(&self) -> StoredSettings {
        settings::load_stored_from(&self.settings_path)
    }

    pub async fn request(
        &self,
        app: &Router,
        method: Method,
        uri: &str,
        headers: &[(&str, &str)],
        body: Vec<u8>,
    ) -> Reply {
        let mut builder = Request::builder().method(method).uri(uri);
        for (name, value) in headers {
            builder = builder.header(*name, *value);
        }
        let response = app
            .clone()
            .oneshot(builder.body(Body::from(body)).unwrap())
            .await
            .unwrap();
        let status = response.status();
        let headers = response.headers().clone();
        let bytes = to_bytes(response.into_body(), 20_000_000).await.unwrap();
        Reply::new(status, headers, bytes.to_vec())
    }

    pub async fn get(&self, uri: &str, cookie: Option<&str>) -> Reply {
        let mut headers = Vec::new();
        if let Some(cookie) = cookie {
            headers.push(("cookie", cookie));
        }
        self.request(&self.app, Method::GET, uri, &headers, Vec::new())
            .await
    }

    pub async fn exchange(&self, token: &str) -> Reply {
        let uri = format!("{CLEAN}&access={token}");
        self.get(&uri, None).await
    }

    pub async fn login(&self) -> String {
        let link = self.generate_link();
        let reply = self.exchange(&link.token).await;
        assert_eq!(reply.status, StatusCode::SEE_OTHER);
        reply.cookie().expect("session cookie")
    }

    pub async fn page(&self, cookie: &str) -> Reply {
        self.get(CLEAN, Some(cookie)).await
    }

    pub async fn page_html(&self, cookie: &str) -> String {
        let reply = self.page(cookie).await;
        assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
        reply.body
    }

    /// POST a multipart form with an optional JSON `Accept` header.
    pub async fn post(
        &self,
        cookie: &str,
        form: &FormData,
        json: bool,
        extra: &[(&str, &str)],
    ) -> Reply {
        let (content_type, body) = form.build();
        let mut headers: Vec<(&str, &str)> =
            vec![("cookie", cookie), ("content-type", &content_type)];
        if json {
            headers.push(("accept", "application/json"));
        }
        headers.extend_from_slice(extra);
        self.request(&self.app, Method::POST, CLEAN, &headers, body)
            .await
    }

    pub fn valid_form(&self) -> FormData {
        let mut form = FormData::new();
        form.text("csrf", self.runtime.csrf());
        form.text("settings_revision", self.revision());
        form.text("restart_code", self.live_code.clone().unwrap_or_default());
        form.text("host", "127.0.0.1");
        form.text("port", self.port.to_string());
        form.text("root_name_0", "default");
        form.text("root_path_0", self.root.to_string_lossy());
        form.text("max_preview_value", "20");
        form.text("max_preview_unit", "M");
        form.text("export_max_bytes_value", "50");
        form.text("export_max_bytes_unit", "M");
        form.text("export_max_pages", "200");
        form.text("export_max_depth", "16");
        form.text("action", "save");
        form
    }

    /// Stop the simulated live unit: drop the main lock and remove its record.
    pub fn stop_unit(&mut self) {
        self.main_lock.take();
        let _ = std::fs::remove_file(&self.runtime_record_path);
        let _ = std::fs::remove_file(&self.main_lock_path);
        self.live_code = None;
    }

    /// Start (or restart) the simulated live unit under a new runtime code.
    pub fn start_unit(&mut self, code: &str) {
        self.stop_unit();
        let stored = settings::load_stored_from(&self.settings_path);
        let cli = Cli::try_parse_from([
            "mirador".to_string(),
            "--root".to_string(),
            self.root.to_string_lossy().to_string(),
            "--port".to_string(),
            self.port.to_string(),
        ])
        .expect("built-in CLI defaults must parse");
        let defaults = EffectiveSettings::from_cli(&cli, &self.root);
        let mut effective = settings::effective_from_stored(&stored, &defaults);
        effective.tls_cert = stored.tls_cert.as_ref().map(PathBuf::from);
        effective.tls_key = stored.tls_key.as_ref().map(PathBuf::from);
        let run_dir = self.base_dir.join("run");
        std::fs::create_dir_all(run_dir.join("locks")).unwrap();
        self.runtime_record_path = run_dir.join(format!("{code}.toml"));
        self.main_lock_path = run_dir.join("locks").join(format!("{code}.lock"));
        let file = mirador::test_support::fsutil::open_lock(&self.main_lock_path).unwrap();
        mirador::test_support::fsutil::acquire_lock(
            &file,
            mirador::test_support::fsutil::LockMode::Immediate,
        )
        .unwrap();
        let record = mirador::test_support::instance::RuntimeRecord {
            code: code.to_string(),
            profile: Some(self.unit.clone()),
            pid: 4243,
            started_unix: 2,
            version: "test".to_string(),
            roots: effective.roots.clone(),
            default_root: Some(self.root.to_string_lossy().to_string()),
            config_id: Some(self.unit.clone()),
            config_dir: Some(self.instance_dir.to_string_lossy().to_string()),
            settings_path: Some(self.settings_path.to_string_lossy().to_string()),
            lock_path: self.main_lock_path.to_string_lossy().to_string(),
            main_origin: format!("http://127.0.0.1:{}", self.port),
            main_port: self.port,
            settings_origin: String::new(),
            settings_port: None,
            effective: Some(effective),
        };
        std::fs::write(
            &self.runtime_record_path,
            toml::to_string(&record).expect("serialize runtime record"),
        )
        .unwrap();
        self.main_lock = Some(file);
        self.live_code = Some(code.to_string());
    }

    /// A currently free loopback port for stopped-state tests whose save
    /// preflight must be able to bind the configured port.
    pub fn free_port() -> u16 {
        let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).expect("bind free port");
        listener.local_addr().unwrap().port()
    }
}

pub fn hash_token(token: &str) -> String {
    use sha2::{Digest, Sha256};
    let digest = Sha256::digest(token.as_bytes());
    let mut out = String::with_capacity(digest.len() * 2);
    for byte in digest {
        use std::fmt::Write as _;
        let _ = write!(&mut out, "{byte:02x}");
    }
    out
}

pub struct FormData {
    pub fields: Vec<(String, String)>,
    pub files: Vec<(String, String, Vec<u8>)>,
}

impl FormData {
    pub fn new() -> Self {
        Self {
            fields: Vec::new(),
            files: Vec::new(),
        }
    }

    pub fn text(&mut self, name: &str, value: impl ToString) {
        self.set(name, value.to_string());
    }

    pub fn set(&mut self, name: &str, value: impl ToString) {
        let value = value.to_string();
        if let Some(existing) = self.fields.iter_mut().find(|(key, _)| key == name) {
            existing.1 = value;
        } else {
            self.fields.push((name.to_string(), value));
        }
    }

    pub fn remove(&mut self, name: &str) {
        self.fields.retain(|(key, _)| key != name);
    }

    /// Replace every root row with a single row (`root_name_0`/`root_path_0`).
    pub fn set_root(&mut self, name: &str, path: impl AsRef<Path>) {
        self.remove_roots();
        self.set("root_name_0", name);
        self.set("root_path_0", path.as_ref().to_string_lossy());
    }

    /// Drop paired row fields and the legacy `root` field.
    pub fn remove_roots(&mut self) {
        self.fields.retain(|(key, _)| {
            key != "root" && !key.starts_with("root_name_") && !key.starts_with("root_path_")
        });
    }

    /// Add (or replace) one row by numeric id, keeping other rows.
    pub fn set_root_row(&mut self, id: u64, name: &str, path: impl AsRef<Path>) {
        self.set(&format!("root_name_{id}"), name);
        self.set(&format!("root_path_{id}"), path.as_ref().to_string_lossy());
    }

    pub fn file(&mut self, name: &str, filename: &str, bytes: Vec<u8>) {
        self.files
            .push((name.to_string(), filename.to_string(), bytes));
    }

    pub fn build(&self) -> (String, Vec<u8>) {
        let mut body = Vec::new();
        for (name, value) in &self.fields {
            body.extend_from_slice(
                format!(
                    "--{BOUNDARY}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n{value}\r\n"
                )
                .as_bytes(),
            );
        }
        for (name, filename, bytes) in &self.files {
            body.extend_from_slice(
                format!(
                    "--{BOUNDARY}\r\nContent-Disposition: form-data; name=\"{name}\"; filename=\"{filename}\"\r\nContent-Type: application/octet-stream\r\n\r\n"
                )
                .as_bytes(),
            );
            body.extend_from_slice(bytes);
            body.extend_from_slice(b"\r\n");
        }
        body.extend_from_slice(format!("--{BOUNDARY}--\r\n").as_bytes());
        (format!("multipart/form-data; boundary={BOUNDARY}"), body)
    }
}

pub struct Reply {
    pub status: StatusCode,
    pub headers: HeaderMap,
    pub body: String,
}

impl Reply {
    pub fn new(status: StatusCode, headers: HeaderMap, bytes: Vec<u8>) -> Self {
        Self {
            status,
            headers,
            body: String::from_utf8_lossy(&bytes).to_string(),
        }
    }

    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers.get(name).and_then(|value| value.to_str().ok())
    }

    pub fn cookie(&self) -> Option<String> {
        self.header("set-cookie")
            .map(|value| value.split(';').next().unwrap_or("").to_string())
    }

    pub fn json(&self) -> serde_json::Value {
        serde_json::from_str(&self.body)
            .unwrap_or_else(|error| panic!("invalid JSON ({error}): {}", self.body))
    }
}

pub fn input_names(html: &str) -> Vec<String> {
    let mut names = Vec::new();
    let mut rest = html;
    while let Some(index) = rest.find("name=\"") {
        rest = &rest[index + 6..];
        if let Some(end) = rest.find('"') {
            let name = &rest[..end];
            if name != "viewport" && name != "robots" && name != "description" {
                names.push(name.to_string());
            }
            rest = &rest[end + 1..];
        }
    }
    names
}

pub fn summary_titles(html: &str) -> Vec<String> {
    let marker = "<span class=\"settings-summary-title\">";
    let mut out = Vec::new();
    let mut rest = html;
    while let Some(index) = rest.find(marker) {
        rest = &rest[index + marker.len()..];
        if let Some(end) = rest.find("</span>") {
            out.push(rest[..end].to_string());
            rest = &rest[end + 7..];
        }
    }
    out
}

pub fn input_value(html: &str, name: &str) -> String {
    let needle = format!("name=\"{name}\"");
    let Some(index) = html.find(&needle) else {
        return String::new();
    };
    let rest = &html[index..];
    let tag_end = rest.find('>').unwrap_or(rest.len());
    let tag = &rest[..tag_end];
    let Some(value_start) = tag.find("value=\"") else {
        return String::new();
    };
    let tail = &tag[value_start + 7..];
    decode_entities(tail.split('"').next().unwrap_or(""))
}

pub fn id_value(html: &str, id: &str) -> String {
    let marker = format!("id=\"{id}\"");
    let Some(index) = html.find(&marker) else {
        return String::new();
    };
    let tag_start = html[..index].rfind('<').unwrap_or(0);
    let rest = &html[tag_start..];
    let tag_end = rest.find('>').unwrap_or(rest.len());
    let tag = &rest[..tag_end];
    let Some(value_start) = tag.find("value=\"") else {
        return String::new();
    };
    decode_entities(tag[value_start + 7..].split('"').next().unwrap_or(""))
}

pub fn decode_entities(text: &str) -> String {
    text.replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&amp;", "&")
}

pub fn selected_option(html: &str, name: &str) -> String {
    let needle = format!("<select name=\"{name}\"");
    let Some(index) = html.find(&needle) else {
        return String::new();
    };
    let rest = &html[index..];
    let Some(end) = rest.find("</select>") else {
        return String::new();
    };
    let block = &rest[..end];
    let Some(sel) = block.find(" selected>") else {
        return String::new();
    };
    let before = &block[..sel];
    let Some(start) = before.rfind("value=\"") else {
        return String::new();
    };
    before[start + 7..]
        .split('"')
        .next()
        .unwrap_or("")
        .to_string()
}

/// Value of the checked radio button in a named group (host_choice).
pub fn selected_radio(html: &str, name: &str) -> String {
    let needle = format!("name=\"{name}\"");
    for tag in html.split('<').skip(1) {
        let tag = tag.split('>').next().unwrap_or("");
        if !tag.contains(&needle) || !tag.contains(" checked") {
            continue;
        }
        if let Some(start) = tag.find("value=\"") {
            return decode_entities(tag[start + 7..].split('"').next().unwrap_or(""));
        }
    }
    String::new()
}

pub fn help_trigger_keys(html: &str) -> Vec<String> {
    let mut keys = Vec::new();
    let mut rest = html;
    while let Some(index) = rest.find("data-help-trigger=\"") {
        rest = &rest[index + 19..];
        if let Some(end) = rest.find('"') {
            keys.push(rest[..end].to_string());
            rest = &rest[end + 1..];
        }
    }
    keys
}

pub fn has_input(html: &str, name: &str) -> bool {
    html.contains(&format!("name=\"{name}\""))
}

pub fn is_checked(html: &str, name: &str) -> bool {
    let needle = format!("name=\"{name}\"");
    let Some(index) = html.find(&needle) else {
        return false;
    };
    let rest = &html[index..];
    let tag = &rest[..rest.find('>').unwrap_or(rest.len())];
    tag.contains(" checked")
}

pub fn read_dir_names(path: &Path) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(path)
        .map(|entries| {
            entries
                .filter_map(|entry| entry.ok())
                .map(|entry| entry.file_name().to_string_lossy().to_string())
                .collect()
        })
        .unwrap_or_default();
    names.sort();
    names
}

/// Generate a throwaway self-signed certificate pair with `openssl`.
pub fn generate_cert(dir: &Path, label: &str) -> (PathBuf, PathBuf) {
    std::fs::create_dir_all(dir).unwrap();
    let cert = dir.join(format!("{label}-cert.pem"));
    let key = dir.join(format!("{label}-key.pem"));
    let output = std::process::Command::new("openssl")
        .args([
            "req",
            "-x509",
            "-newkey",
            "rsa:2048",
            "-nodes",
            "-keyout",
            key.to_str().unwrap(),
            "-out",
            cert.to_str().unwrap(),
            "-days",
            "2",
            "-subj",
            "/CN=localhost",
            "-addext",
            "subjectAltName=DNS:localhost,IP:127.0.0.1",
        ])
        .status()
        .expect("openssl must be available for TLS unit tests");
    assert!(output.success(), "openssl failed");
    (cert, key)
}
