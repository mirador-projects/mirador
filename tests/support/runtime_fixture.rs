//! Shared in-process runtime construction for unit harnesses.
//!
//! The four unit harnesses build the same `RunningState` / `RuntimeSnapshot` /
//! `RuntimeSettings` / `RuntimeContext` values that `composition::boot::build_runtime`
//! assembles at process startup. This module centralizes that value
//! construction so a new snapshot field only needs one default; each harness
//! keeps its own roots, port, TLS flag, csrf and location choices.
//!
//! It only builds values from explicit inputs: no process environment, config
//! directory discovery or file writes happen here. Production runtime types keep
//! their fields private; harnesses build them through the narrow constructors
//! and read them through accessors exposed by `test_support`.
#![allow(dead_code)]

use std::path::PathBuf;
use std::sync::Arc;

use mirador::test_support::instance::{InstanceLocation, RuntimeContext};
use mirador::test_support::roots::RootSet;
use mirador::test_support::server::{RunningState, RuntimeSettings, RuntimeSnapshot};
use mirador::test_support::settings::EffectiveSettings;

/// Startup snapshot pair used by in-process test harnesses.
///
/// Production `build_runtime` also starts with `startup == effective`;
/// `default_root` is `None` because no unit harness simulates a CLI default
/// root override.
pub fn snapshot(
    effective: EffectiveSettings,
    roots: RootSet,
    main_port: u16,
    listening_tls: bool,
) -> RuntimeSnapshot {
    RuntimeSnapshot::new(
        effective.clone(),
        effective,
        RunningState::new(roots, main_port),
        listening_tls,
        None,
    )
}

/// Build `RuntimeSettings` around an already-built snapshot and runtime context.
pub fn runtime_settings(
    snapshot: RuntimeSnapshot,
    instance: RuntimeContext,
    csrf: &str,
) -> Arc<RuntimeSettings> {
    Arc::new(RuntimeSettings::new(
        snapshot,
        csrf.to_string(),
        Arc::new(instance),
    ))
}

/// Runtime context for one throwaway run unit.
pub fn runtime_context(
    base_dir: PathBuf,
    roots: RootSet,
    code: &str,
    lock_path: PathBuf,
    location: InstanceLocation,
) -> RuntimeContext {
    RuntimeContext::new(base_dir, roots, code.to_string(), lock_path, location)
}

/// Instance location for a harness-created run unit.
pub fn location(config_id: &str, config_dir: PathBuf, name: &str) -> InstanceLocation {
    InstanceLocation {
        config_id: config_id.to_string(),
        config_dir,
        name: name.to_string(),
    }
}
