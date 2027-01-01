use crate::runtime::cli::Cli;
use std::collections::HashSet;

pub fn apply_stored(
    cli: &mut Cli,
    stored: &crate::domain::settings::StoredSettings,
    explicit: &HashSet<&'static str>,
) -> anyhow::Result<()> {
    let mut input = cli.into_input();
    crate::domain::settings::merge::apply_stored(&mut input, stored, explicit)?;
    cli.assign_input(&input);
    Ok(())
}

pub fn resolve_run_roots(
    cli: &Cli,
    stored: &crate::domain::settings::StoredSettings,
    explicit: &HashSet<&'static str>,
) -> anyhow::Result<crate::core::roots::RootSet> {
    crate::domain::settings::merge::resolve_run_roots(&cli.into_input(), stored, explicit)
}
