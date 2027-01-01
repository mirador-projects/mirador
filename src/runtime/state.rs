//! Process runtime state shared by the settings page, lifecycle and tests.
//!
//! Poisoned locks are recovered through the single `lock_recover` helper from
//! `core::util` (re-exported here as the runtime lock policy).

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Instant;

use crate::core::roots::RootSet;
use crate::domain::settings::EffectiveSettings;
use crate::runtime::instance::RuntimeContext;

/// Recover a poisoned mutex instead of cascading panics (runtime lock policy;
/// delegates to the single implementation in core::util).
pub(crate) fn lock_recover<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    crate::core::util::lock_recover(mutex)
}

/// Actual listener and root values of the running process. These are fixed at
/// startup: a save-only edit moves `RuntimeSnapshot.effective` forward for the
/// next start but must never change what this process is serving.
#[derive(Clone)]
pub struct RunningState {
    roots: RootSet,
    main_port: u16,
}

impl RunningState {
    pub fn new(roots: RootSet, main_port: u16) -> Self {
        Self { roots, main_port }
    }

    /// Roots this process is actually serving.
    pub fn roots(&self) -> &RootSet {
        &self.roots
    }

    /// Main listener port this process actually bound.
    pub fn main_port(&self) -> u16 {
        self.main_port
    }
}

#[derive(Clone)]
pub struct RuntimeSnapshot {
    /// Settings-page snapshot for the next start. It begins as the launch
    /// configuration and follows save-only edits.
    effective: EffectiveSettings,
    /// Configuration this process was launched with (CLI overrides applied).
    /// Used to tell an actual fallback port from a saved but unapplied edit.
    startup: EffectiveSettings,
    /// What the process is actually serving right now; save-only never touches it.
    running: RunningState,
    listening_tls: bool,
    /// Canonical working directory captured at startup: the default `--root`
    /// when neither a profile value nor an explicit flag provides one. The
    /// settings process runs separately, so it cannot read the main cwd.
    default_root: Option<String>,
}

impl RuntimeSnapshot {
    pub fn new(
        effective: EffectiveSettings,
        startup: EffectiveSettings,
        running: RunningState,
        listening_tls: bool,
        default_root: Option<String>,
    ) -> Self {
        Self {
            effective,
            startup,
            running,
            listening_tls,
            default_root,
        }
    }

    /// Launch configuration this process started with (CLI overrides applied).
    pub fn startup(&self) -> &EffectiveSettings {
        &self.startup
    }

    /// Settings-page effective configuration for the next start.
    pub fn effective(&self) -> &EffectiveSettings {
        &self.effective
    }

    /// Replace the settings-page effective configuration.
    pub fn set_effective(&mut self, effective: EffectiveSettings) {
        self.effective = effective;
    }

    /// Listener and roots this process is actually serving.
    pub fn running(&self) -> &RunningState {
        &self.running
    }

    /// Whether the main listener is actually serving TLS right now.
    pub fn listening_tls(&self) -> bool {
        self.listening_tls
    }

    /// Canonical startup working directory used as the default `--root`.
    pub fn default_root(&self) -> Option<&str> {
        self.default_root.as_deref()
    }
}

#[cfg(feature = "test-support")]
impl RuntimeSnapshot {
    /// Test-support narrow mutator for the live listener TLS state.
    pub fn set_listening_tls(&mut self, listening_tls: bool) {
        self.listening_tls = listening_tls;
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum SettingsFlash {
    Saved,
}

#[derive(Clone)]
pub struct SettingsSession {
    pub(crate) expires: Instant,
    pub(crate) link_hash: String,
    pub(crate) flash: Option<SettingsFlash>,
    pub(crate) last_seen: Instant,
    pub(crate) pending_lock: Option<Instant>,
    /// Number of settings page GETs served for this session. A lock arriving
    /// right after a fresh page view is treated as a stale pagehide beacon;
    /// a lock before any page view (for example an explicit lock right after
    /// the link exchange) is always honored.
    pub(crate) page_views: u64,
}

#[derive(Clone)]
pub struct RuntimeSettings {
    snapshot: Arc<Mutex<RuntimeSnapshot>>,
    csrf: String,
    settings_sessions: Arc<Mutex<HashMap<String, SettingsSession>>>,
    restart: Arc<tokio::sync::Notify>,
    instance: Arc<RuntimeContext>,
    save_lock: Arc<tokio::sync::Mutex<()>>,
}

impl RuntimeSettings {
    /// Build the per-process runtime state; sessions and the save lock start
    /// empty and the restart signal starts idle.
    pub fn new(snapshot: RuntimeSnapshot, csrf: String, instance: Arc<RuntimeContext>) -> Self {
        Self {
            snapshot: Arc::new(Mutex::new(snapshot)),
            csrf,
            settings_sessions: Arc::new(Mutex::new(HashMap::new())),
            restart: Arc::new(tokio::sync::Notify::new()),
            instance,
            save_lock: Arc::new(tokio::sync::Mutex::new(())),
        }
    }

    /// Shared settings-page snapshot; recover its mutex through `lock_recover`.
    pub fn snapshot(&self) -> &Arc<Mutex<RuntimeSnapshot>> {
        &self.snapshot
    }

    /// Per-process CSRF token embedded in settings forms.
    pub fn csrf(&self) -> &str {
        &self.csrf
    }

    /// Live settings sessions keyed by their opaque cookie token.
    pub fn settings_sessions(&self) -> &Arc<Mutex<HashMap<String, SettingsSession>>> {
        &self.settings_sessions
    }

    /// Restart signal passed to the main process shutdown watcher.
    pub fn restart(&self) -> &Arc<tokio::sync::Notify> {
        &self.restart
    }

    /// Runtime context (paths, roots, unit name) this instance serves.
    pub fn instance(&self) -> &Arc<RuntimeContext> {
        &self.instance
    }

    /// Lock serializing settings saves against each other.
    pub fn save_lock(&self) -> &Arc<tokio::sync::Mutex<()>> {
        &self.save_lock
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RunOutcome {
    Stopped,
    Restart { profile: Option<String> },
}
