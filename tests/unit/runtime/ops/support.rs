#![allow(dead_code)]

use std::path::{Path, PathBuf};
use std::sync::Arc;

use clap::Parser;
use mirador::test_support::cli::Cli;
use mirador::test_support::instance::InstanceLocation;
use mirador::test_support::roots::RootSet;
use mirador::test_support::server::RuntimeSettings;
use mirador::test_support::settings::EffectiveSettings;

#[path = "../../../support/runtime_fixture.rs"]
mod runtime_fixture;

pub use crate::shared::{record, sha256_hex, touch};

pub fn runtime_settings(
    base: &Path,
    root: &Path,
    code: &str,
    location: InstanceLocation,
    lock_path: PathBuf,
) -> Arc<RuntimeSettings> {
    let cli = Cli::try_parse_from(["mirador"]).unwrap();
    let effective = EffectiveSettings::from_cli(&cli, root);
    let roots = RootSet::single_default(root.to_path_buf());
    let snapshot = runtime_fixture::snapshot(effective, roots.clone(), 0, false);
    let instance =
        runtime_fixture::runtime_context(base.to_path_buf(), roots, code, lock_path, location);
    runtime_fixture::runtime_settings(snapshot, instance, "test-csrf")
}
