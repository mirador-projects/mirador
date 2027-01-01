//! Run-unit configuration locations and the live runtime registry.
//!
//! Each run unit owns `instances/<name>/settings.toml` and TLS/link files.
//! Every running process registers a short process code in `run/<code>.toml`
//! and holds its own liveness lock under `run/locks/`; stale records are
//! removed once that lock is no longer held.

use std::fs::{File, OpenOptions};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use anyhow::{Context, Result, bail};
use rand::RngExt;
use serde::{Deserialize, Serialize};

use crate::core::fsutil::{self, AtomicFallback, LockMode, WriteMode};
use crate::core::roots::RootSet;

const RUN_DIR: &str = "run";
const LOCK_DIR: &str = "locks";
const INSTANCES_DIR: &str = "instances";
const CODE_ALPHABET: &[u8] = b"abcdefghjkmnpqrstuvwxyz23456789";

#[derive(Debug, Clone)]
pub struct InstanceLocation {
    /// Run-unit configuration identity.
    pub config_id: String,
    /// Directory holding this run unit's `settings.toml`, `tls/` and link file.
    pub config_dir: PathBuf,
    /// Run-unit display name.
    pub name: String,
}

impl InstanceLocation {
    pub fn settings_path(&self) -> PathBuf {
        self.config_dir.join("settings.toml")
    }

    pub fn link_path(&self) -> PathBuf {
        self.config_dir.join("settings-link.toml")
    }

    pub fn tls_dir(&self) -> PathBuf {
        self.config_dir.join("tls")
    }

    pub fn display_name(&self) -> String {
        self.name.clone()
    }
}

/// Resolved run-unit context shared with the server for footer, settings page,
/// links and runtime registration.
#[derive(Debug)]
pub struct RuntimeContext {
    pub base_dir: PathBuf,
    pub roots: RootSet,
    pub code: String,
    pub lock_path: PathBuf,
    location: Mutex<InstanceLocation>,
}

impl RuntimeContext {
    pub fn new(
        base_dir: PathBuf,
        roots: RootSet,
        code: String,
        lock_path: PathBuf,
        location: InstanceLocation,
    ) -> Self {
        Self {
            base_dir,
            roots,
            code,
            lock_path,
            location: Mutex::new(location),
        }
    }

    /// First configured root, used by single-root display and legacy settings
    /// process paths. Request handling reads the request-scoped root instead.
    pub fn primary_root(&self) -> &Path {
        self.roots.primary_path().unwrap_or_else(|| Path::new(""))
    }

    /// User-facing identity: the run-unit name.
    pub fn unit_name(&self) -> String {
        self.location().display_name()
    }

    pub fn location(&self) -> InstanceLocation {
        crate::core::util::lock_recover(&self.location).clone()
    }

    pub fn config_id(&self) -> String {
        self.location().config_id
    }

    pub fn config_dir(&self) -> PathBuf {
        self.location().config_dir
    }

    pub fn settings_path(&self) -> PathBuf {
        self.location().settings_path()
    }

    pub fn tls_dir(&self) -> PathBuf {
        self.location().tls_dir()
    }

    pub fn link_path(&self) -> PathBuf {
        self.location().link_path()
    }
}

/// Location for a run unit named `raw` under `instances/<name>/`.
pub fn location_for_run_unit(base: &Path, raw: &str) -> Result<InstanceLocation> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        bail!("运行单元名不能为空");
    }
    validate_run_unit_name(trimmed)?;
    let mut config_dir = base.join(INSTANCES_DIR).join(trimmed);
    if let Ok(canonical) = std::fs::canonicalize(&config_dir)
        && canonical.is_dir()
    {
        config_dir = canonical;
    }
    Ok(InstanceLocation {
        config_id: trimmed.to_string(),
        config_dir,
        name: trimmed.to_string(),
    })
}

pub fn validate_run_unit_name(name: &str) -> Result<()> {
    if name.len() > 64
        || name == "."
        || name == ".."
        || name.ends_with('.')
        || !name
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_' | '.'))
    {
        bail!("运行单元名只能包含字母、数字、'-'、'_'、'.'，长度不超过 64 且不能以 '.' 结尾");
    }
    let upper = name.to_ascii_uppercase();
    // Windows reserves device names case-insensitively for the whole name and
    // for any extension form (for example `CON.txt`); base names use COM1–9
    // and LPT1–9, while COM0/COM10/LPT0/LPT10 are ordinary names.
    let stem = upper.split('.').next().unwrap_or(upper.as_str());
    let reserved = matches!(stem, "CON" | "PRN" | "AUX" | "NUL")
        || (stem.len() == 4
            && (stem.starts_with("COM") || stem.starts_with("LPT"))
            && stem.as_bytes()[3].is_ascii_digit()
            && stem.as_bytes()[3] != b'0');
    if reserved {
        bail!("运行单元名不能使用系统保留名：{name}");
    }
    Ok(())
}

pub fn short_hash(text: &str) -> String {
    crate::core::util::sha256_hex_prefix(text, 6)
}

/// Stable settings-process key for a run unit. Unlike the per-launch runtime
/// code, this does not change when the unit stops or restarts: the settings
/// page is addressed by unit name and detects the live state on every render.
pub fn settings_unit_key(name: &str) -> String {
    format!(
        "unit-settings-{}",
        crate::core::util::sha256_hex_prefix(&format!("unit-settings:{name}"), 12)
    )
}

pub fn run_dir(base: &Path) -> PathBuf {
    base.join(RUN_DIR)
}

fn locks_dir(base: &Path) -> PathBuf {
    run_dir(base).join(LOCK_DIR)
}

pub fn lock_path_for_code(base: &Path, code: &str) -> PathBuf {
    locks_dir(base).join(format!("{code}.lock"))
}

pub fn settings_stop_path(base: &Path, code: &str) -> PathBuf {
    run_dir(base).join(format!("{code}.settings.stop"))
}

pub fn settings_ready_path(base: &Path, code: &str) -> PathBuf {
    run_dir(base).join(format!("{code}.settings.ready"))
}

pub fn settings_process_lock_path(base: &Path, code: &str) -> PathBuf {
    locks_dir(base).join(format!("settings-{code}.lock"))
}

/// Durable origin of the currently running settings process for one stable
/// settings key. It bridges stop/restart of the main instance: a settings
/// process started while the unit was stopped can still be reported by
/// `instances` once a main instance appears, without requiring a new link.
pub fn settings_origin_path(base: &Path, key: &str) -> PathBuf {
    run_dir(base).join(format!("{key}.settings.origin"))
}

#[derive(Debug, Serialize, Deserialize)]
struct SettingsOriginRecord {
    origin: String,
    port: u16,
}

pub fn write_settings_origin(base: &Path, key: &str, origin: &str, port: u16) -> Result<()> {
    let path = settings_origin_path(base, key);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .with_context(|| format!("无法创建设置页来源目录: {}", parent.display()))?;
    }
    let record = SettingsOriginRecord {
        origin: origin.to_string(),
        port,
    };
    let text = toml::to_string(&record).context("无法序列化设置页来源")?;
    fsutil::write_atomic(
        &path,
        text.as_bytes(),
        WriteMode::Private,
        AtomicFallback::Memory,
    )?;
    Ok(())
}

pub fn remove_settings_origin(base: &Path, key: &str) {
    let _ = std::fs::remove_file(settings_origin_path(base, key));
}

fn read_settings_origin(path: &Path) -> Option<(String, u16)> {
    let text = std::fs::read_to_string(path).ok()?;
    let record: SettingsOriginRecord = toml::from_str(&text).ok()?;
    let origin = record.origin.trim().to_string();
    (!origin.is_empty()).then_some((origin, record.port))
}

fn persist_runtime_record(base: &Path, record: &RuntimeRecord) {
    let path = run_dir(base).join(format!("{}.toml", record.code));
    let Ok(text) = toml::to_string_pretty(record) else {
        return;
    };
    let _ = fsutil::write_atomic(
        &path,
        text.as_bytes(),
        WriteMode::Private,
        AtomicFallback::Memory,
    );
}

/// Reconcile the runtime record's settings origin with the actual settings
/// process: read the origin file while the stable unit settings lock is held,
/// keep a legacy per-code record only while its lock is held, and clear values
/// whose settings process is gone (crash, TTL, early exit).
fn refresh_settings_origin(base: &Path, record: &mut RuntimeRecord) {
    let key = record
        .profile
        .as_deref()
        .or(record.config_id.as_deref())
        .map(settings_unit_key);
    let mut resolved: Option<(String, Option<u16>)> = None;
    if let Some(key) = key.as_deref() {
        let origin_path = settings_origin_path(base, key);
        let alive = lock_held(&settings_process_lock_path(base, key));
        match read_settings_origin(&origin_path) {
            Some((origin, port)) if alive => resolved = Some((origin, Some(port))),
            Some(_) => {
                let _ = std::fs::remove_file(&origin_path);
            }
            None => {
                if origin_path.exists() {
                    let _ = std::fs::remove_file(&origin_path);
                }
                if alive && !record.settings_origin.trim().is_empty() {
                    resolved = Some((record.settings_origin.clone(), record.settings_port));
                }
            }
        }
    }
    if resolved.is_none()
        && !record.settings_origin.trim().is_empty()
        && lock_held(&settings_process_lock_path(base, &record.code))
    {
        resolved = Some((record.settings_origin.clone(), record.settings_port));
    }
    let (origin, port) = match resolved {
        Some((origin, port)) => (origin, port),
        None => (String::new(), None),
    };
    if origin != record.settings_origin || port != record.settings_port {
        record.settings_origin = origin;
        record.settings_port = port;
        persist_runtime_record(base, record);
    }
}

pub fn restart_request_path(base: &Path, code: &str) -> PathBuf {
    run_dir(base).join(format!("{code}.restart.toml"))
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct RestartRequest {
    #[serde(default)]
    pub profile: Option<String>,
}

pub fn request_restart(base: &Path, code: &str, profile: Option<&str>) -> Result<()> {
    let path = restart_request_path(base, code);
    let request = RestartRequest {
        profile: profile.map(str::to_string),
    };
    let text = toml::to_string(&request).context("无法序列化重启请求")?;
    fsutil::write_atomic(
        &path,
        text.as_bytes(),
        WriteMode::Private,
        AtomicFallback::Memory,
    )?;
    Ok(())
}

pub fn restart_request_pending(base: &Path, code: &str) -> bool {
    restart_request_path(base, code).exists()
}

pub fn take_restart_request(base: &Path, code: &str) -> Option<Option<String>> {
    let path = restart_request_path(base, code);
    let text = std::fs::read_to_string(&path).ok()?;
    let _ = std::fs::remove_file(&path);
    let request: RestartRequest = toml::from_str(&text).unwrap_or_default();
    Some(request.profile)
}

pub fn runtime_lock_held(lock_path: &Path) -> bool {
    lock_held(lock_path)
}

pub fn read_runtime_record_unchecked(base: &Path, code: &str) -> Option<RuntimeRecord> {
    if !code_is_valid(code) {
        return None;
    }
    let path = run_dir(base).join(format!("{code}.toml"));
    let text = std::fs::read_to_string(path).ok()?;
    toml::from_str(&text).ok()
}

pub fn update_runtime_settings_origin(
    base: &Path,
    code: &str,
    origin: &str,
    port: Option<u16>,
) -> Result<()> {
    let dir = run_dir(base);
    let path = dir.join(format!("{code}.toml"));
    let Ok(text) = std::fs::read_to_string(&path) else {
        return Ok(());
    };
    let Ok(mut record) = toml::from_str::<RuntimeRecord>(&text) else {
        return Ok(());
    };
    record.settings_origin = origin.to_string();
    record.settings_port = port;
    let text = toml::to_string_pretty(&record).context("无法序列化实例运行信息")?;
    fsutil::write_atomic(
        &path,
        text.as_bytes(),
        WriteMode::Private,
        AtomicFallback::Memory,
    )?;
    Ok(())
}

/// Exclusive OS file lock held for the lifetime of the serving process.
pub struct InstanceLock {
    path: PathBuf,
    file: Option<File>,
}

impl InstanceLock {
    pub fn acquire_code(base: &Path, code: &str) -> Result<Self> {
        let lock_path = lock_path_for_code(base, code);
        let parent = lock_path.parent().expect("lock path has parent");
        std::fs::create_dir_all(parent)
            .with_context(|| format!("无法创建运行锁目录: {}", parent.display()))?;
        let file = fsutil::open_lock(&lock_path)
            .with_context(|| format!("无法打开实例锁: {}", lock_path.display()))?;
        match fsutil::acquire_lock(&file, LockMode::Immediate) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                bail!("运行进程 {code} 的锁已被占用，请重试");
            }
            Err(error) => {
                bail!("无法锁定实例 {}: {error}", lock_path.display());
            }
        }
        Ok(Self {
            path: lock_path,
            file: Some(file),
        })
    }

    pub fn path(&self) -> &Path {
        &self.path
    }
}

impl Drop for InstanceLock {
    fn drop(&mut self) {
        self.file.take();
        let _ = std::fs::remove_file(&self.path);
    }
}

/// Exclusive lock for one run unit. The file is intentionally left in place:
/// removing a lock file after unlocking lets a new process lock a fresh inode
/// while another process still holds the old one.
pub struct RunUnitLock {
    _file: File,
}

impl RunUnitLock {
    pub fn acquire(location: &InstanceLocation) -> Result<Self> {
        std::fs::create_dir_all(&location.config_dir)
            .with_context(|| format!("无法创建运行单元目录: {}", location.config_dir.display()))?;
        let lock_path = location.config_dir.join("run.lock");
        let file = fsutil::open_lock(&lock_path)
            .with_context(|| format!("无法打开运行单元锁: {}", lock_path.display()))?;
        match fsutil::acquire_lock(&file, LockMode::Immediate) {
            Ok(()) => Ok(Self { _file: file }),
            Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                bail!("运行单元 {} 已在运行", location.display_name())
            }
            Err(error) => {
                bail!("无法锁定运行单元 {}: {error}", lock_path.display());
            }
        }
    }
}

fn lock_held(lock_path: &Path) -> bool {
    let Ok(file) = OpenOptions::new().read(true).write(true).open(lock_path) else {
        return false;
    };
    match fsutil::acquire_lock(&file, LockMode::Immediate) {
        Ok(()) => {
            let _ = file.unlock();
            false
        }
        Err(_) => true,
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RuntimeRecord {
    pub code: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub profile: Option<String>,
    pub pid: u32,
    pub started_unix: u64,
    pub version: String,
    pub roots: RootSet,
    /// Canonical startup working directory: the default `--root` for this
    /// instance. The settings process uses it to tell a CLI root override
    /// apart from the built-in default.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_root: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub config_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub config_dir: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub settings_path: Option<String>,
    pub lock_path: String,
    pub main_origin: String,
    pub main_port: u16,
    pub settings_origin: String,
    pub settings_port: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub effective: Option<crate::domain::settings::EffectiveSettings>,
}

pub struct RuntimeFileGuard {
    path: PathBuf,
}

impl RuntimeFileGuard {
    pub fn path(&self) -> &Path {
        &self.path
    }
}

impl Drop for RuntimeFileGuard {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.path);
    }
}

pub fn now_unix() -> u64 {
    crate::core::util::now_unix()
}

pub fn generate_code(base: &Path) -> String {
    let dir = run_dir(base);
    let mut rng = rand::rng();
    loop {
        let mut code = String::with_capacity(8);
        for _ in 0..8 {
            let index = rng.random_range(0..CODE_ALPHABET.len());
            code.push(CODE_ALPHABET[index] as char);
        }
        // Never reuse a code that still has a pending restart request: a later
        // instance with the same code could consume a request meant for an
        // earlier (already stopped) instance.
        if !dir.join(format!("{code}.toml")).exists()
            && !dir.join(format!("{code}.restart.toml")).exists()
        {
            return code;
        }
    }
}

/// Write `run/<code>.toml` atomically; the returned guard removes it on normal exit.
pub fn write_runtime(base: &Path, record: &RuntimeRecord) -> Result<RuntimeFileGuard> {
    let dir = run_dir(base);
    std::fs::create_dir_all(&dir)
        .with_context(|| format!("无法创建运行目录: {}", dir.display()))?;
    let path = dir.join(format!("{}.toml", record.code));
    let text = toml::to_string_pretty(record).context("无法序列化实例运行信息")?;
    fsutil::write_atomic(
        &path,
        text.as_bytes(),
        WriteMode::Private,
        AtomicFallback::Memory,
    )?;
    Ok(RuntimeFileGuard { path })
}

/// Remove runtime files whose instance lock is no longer held, plus stale temp files.
pub fn cleanup_stale_runtime(base: &Path) {
    let dir = run_dir(base);
    let Ok(entries) = std::fs::read_dir(&dir) else {
        return;
    };
    let mut live_codes = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        let Some(name) = path.file_name().and_then(|value| value.to_str()) else {
            continue;
        };
        if name.ends_with(".tmp") {
            let _ = std::fs::remove_file(&path);
            continue;
        }
        // Restart requests are cross-process mailboxes, not runtime records.
        // They are handled after `live_codes` is known so a live process can
        // consume its pending request.
        if name.ends_with(".restart.toml") {
            continue;
        }
        if !name.ends_with(".toml") || name.ends_with(".link.toml") {
            continue;
        }
        let Some(text) = std::fs::read_to_string(&path).ok() else {
            continue;
        };
        match toml::from_str::<RuntimeRecord>(&text) {
            Ok(record) => {
                if lock_held(Path::new(&record.lock_path)) {
                    live_codes.push(record.code.clone());
                } else {
                    let _ = std::fs::remove_file(&path);
                    let _ = std::fs::remove_file(&record.lock_path);
                }
            }
            Err(_) => {
                let _ = std::fs::remove_file(&path);
            }
        }
    }
    if let Ok(entries) = std::fs::read_dir(&dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            let Some(name) = path.file_name().and_then(|value| value.to_str()) else {
                continue;
            };
            if let Some(code) = name.strip_suffix(".restart.toml") {
                if !live_codes.iter().any(|live| live == code) {
                    let _ = std::fs::remove_file(&path);
                }
                continue;
            }
            if let Some(code) = name.strip_suffix(".link.toml")
                && !live_codes.iter().any(|live| live == code)
            {
                let _ = std::fs::remove_file(path.with_extension("lock"));
                let _ = std::fs::remove_file(&path);
            }
            if let Some(key) = name.strip_suffix(".settings.origin")
                && !lock_held(&settings_process_lock_path(base, key))
            {
                let _ = std::fs::remove_file(&path);
            }
        }
    }
}

fn code_is_valid(code: &str) -> bool {
    (6..=16).contains(&code.len())
        && code
            .chars()
            .all(|ch| ch.is_ascii_lowercase() || ch.is_ascii_digit())
}

pub fn read_runtime_record(base: &Path, code: &str) -> Option<RuntimeRecord> {
    if !code_is_valid(code) {
        return None;
    }
    let dir = run_dir(base);
    let path = dir.join(format!("{code}.toml"));
    let text = std::fs::read_to_string(&path).ok()?;
    let record: RuntimeRecord = toml::from_str(&text).ok()?;
    if record.code != code {
        return None;
    }
    if !lock_held(Path::new(&record.lock_path)) {
        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_file(&record.lock_path);
        return None;
    }
    Some(record)
}

/// Find the live runtime record whose config directory belongs to the run
/// unit named `name` (stored under `<config>/instances/<name>`).
pub fn find_live_run_unit(base: &Path, name: &str) -> Option<RuntimeRecord> {
    let location = location_for_run_unit(base, name).ok()?;
    let wanted = std::fs::canonicalize(&location.config_dir).unwrap_or(location.config_dir);
    list_live_instances(base).into_iter().find(|record| {
        record
            .config_dir
            .as_deref()
            .is_some_and(|dir| Path::new(dir) == wanted)
    })
}

pub fn list_live_instances(base: &Path) -> Vec<RuntimeRecord> {
    cleanup_stale_runtime(base);
    let dir = run_dir(base);
    let Ok(entries) = std::fs::read_dir(&dir) else {
        return Vec::new();
    };
    let mut records = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|value| value.to_str()) != Some("toml") {
            continue;
        }
        if path
            .file_name()
            .and_then(|value| value.to_str())
            .is_some_and(|name| name.ends_with(".link.toml") || name.ends_with(".restart.toml"))
        {
            continue;
        }
        let Ok(text) = std::fs::read_to_string(&path) else {
            continue;
        };
        let Ok(record) = toml::from_str::<RuntimeRecord>(&text) else {
            continue;
        };
        if lock_held(Path::new(&record.lock_path)) {
            let mut record = record;
            refresh_settings_origin(base, &mut record);
            records.push(record);
        } else {
            let _ = std::fs::remove_file(&path);
            let _ = std::fs::remove_file(&record.lock_path);
        }
    }
    records.sort_by(|left, right| {
        left.started_unix
            .cmp(&right.started_unix)
            .then_with(|| left.code.cmp(&right.code))
    });
    records
}
