// ---------------------------------------------------------------------------
// PLG-04 插件开关、作用域、设置页卡片与诊断
// ---------------------------------------------------------------------------

#[cfg(unix)]
use super::*;
#[cfg(unix)]
use mirador::test_support::plugin::{
    load_plugin_config_in, plugin_config_revision_in, update_plugin_config_in,
};
use mirador::test_support::settings::{StoredSettings, load_stored_from, save_stored_to};

#[test]
fn run_unit_settings_plugins_roundtrip_and_scope_isolation() {
    let tmp = tempfile::tempdir().unwrap();
    let a_path = tmp.path().join("unit-a").join("settings.toml");
    let b_path = tmp.path().join("unit-b").join("settings.toml");
    let mut a = StoredSettings::default();
    a.plugins.insert("format-prettier".to_string(), false);
    a.plugins.insert("format-prettier-java".to_string(), false);
    let mut b = StoredSettings::default();
    b.plugins.insert("format-system-rustfmt".to_string(), false);
    save_stored_to(&a_path, &a).unwrap();
    save_stored_to(&b_path, &b).unwrap();
    let loaded_a = load_stored_from(&a_path);
    let loaded_b = load_stored_from(&b_path);
    assert_eq!(loaded_a.plugins.get("format-prettier"), Some(&false));
    assert_eq!(loaded_a.plugins.get("format-prettier-java"), Some(&false));
    assert_eq!(loaded_a.plugins.get("format-system-rustfmt"), None);
    assert_eq!(loaded_b.plugins.get("format-system-rustfmt"), Some(&false));
    assert_eq!(loaded_b.plugins.get("format-prettier"), None);
    let text = std::fs::read_to_string(&a_path).unwrap();
    assert!(text.contains("[plugins]"), "{text}");
    assert!(text.contains("format-prettier = false"), "{text}");
    assert!(text.contains("format-prettier-java = false"), "{text}");
    // A core plugin saved into a stale config is still carried through the
    // settings file and ignored by the host with a diagnostic.
    let mut c = StoredSettings::default();
    c.plugins.insert("core-fs".to_string(), false);
    let c_path = tmp.path().join("unit-c").join("settings.toml");
    save_stored_to(&c_path, &c).unwrap();
    assert_eq!(
        load_stored_from(&c_path).plugins.get("core-fs"),
        Some(&false)
    );
}

#[cfg(unix)]
#[test]
fn unit_switches_only_affect_their_own_host() {
    let env = ControlEnv::new();
    let a_overrides = overrides(&[("format-prettier", false), ("format-prettier-java", false)]);
    let b_overrides = BTreeMap::new();
    let host_a = PluginHost::load_with_env(&env.host_env(), &a_overrides);
    let host_b = PluginHost::load_with_env(&env.host_env(), &b_overrides);
    assert!(host_a.format_provider(Path::new("data.json")).is_none());
    assert!(host_a.format_provider(Path::new("Sample.java")).is_none());
    assert_eq!(
        record(&host_a, "format-prettier").status,
        PluginStatus::Disabled
    );
    assert_eq!(
        record(&host_a, "format-prettier-java").status,
        PluginStatus::Disabled
    );
    assert!(!host_a.capabilities.contains("format"));
    assert!(host_b.format_provider(Path::new("data.json")).is_some());
    assert!(host_b.format_provider(Path::new("Sample.java")).is_some());
    assert_eq!(
        record(&host_b, "format-prettier").status,
        PluginStatus::Active
    );
    assert_eq!(
        record(&host_b, "format-prettier-java").status,
        PluginStatus::Active
    );
    assert!(host_b.capabilities.contains("format"));
    assert!(host_b.capabilities.contains("format:format-prettier"));
    assert!(host_b.capabilities.contains("format:format-prettier-java"));
}

#[cfg(unix)]
#[test]
fn shared_plugins_table_is_not_consumed_by_host() {
    let env = ControlEnv::new();
    write_plain(
        &env.config.join("plugins.toml"),
        "[plugins]\nformat-prettier = false\n",
    );
    // Reading a legacy shared config ignores the table silently; it does not
    // expose overrides any more (the load/revision/update contract itself
    // belongs to SET-02/03).
    let (_config, diagnostics) = load_plugin_config_in(Some(&env.config));
    assert!(
        diagnostics.is_empty(),
        "legacy shared [plugins] table is ignored silently: {diagnostics:?}"
    );

    // The host is composed from the run unit's overrides; the legacy shared
    // `[plugins]` table has no effect on composition and produces no
    // diagnostic.
    let host = PluginHost::load_with_env(&env.host_env(), &BTreeMap::new());
    assert_eq!(
        record(&host, "format-prettier").status,
        PluginStatus::Active
    );
    assert!(host.format_provider(Path::new("data.json")).is_some());
    assert!(
        host.diagnostics.is_empty(),
        "legacy shared [plugins] table is ignored silently: {:?}",
        host.diagnostics
    );

    // Explicit run-unit overrides (the supported source of plugin switches)
    // still take effect.
    let explicit =
        PluginHost::load_with_env(&env.host_env(), &overrides(&[("format-prettier", false)]));
    assert_eq!(
        record(&explicit, "format-prettier").status,
        PluginStatus::Disabled
    );

    // The next shared save writes the canonical shape without the legacy
    // `[plugins]` table, so a later read has nothing to ignore or diagnose.
    let revision = plugin_config_revision_in(&env.config);
    update_plugin_config_in(&env.config, &revision, |config| {
        config
            .formatter_paths
            .insert("biome".to_string(), "/opt/biome".to_string());
        Ok(())
    })
    .unwrap();
    let rewritten = std::fs::read_to_string(env.config.join("plugins.toml")).unwrap();
    assert!(!rewritten.contains("[plugins]"), "{rewritten}");
    assert!(!rewritten.contains("format-prettier"), "{rewritten}");
    assert!(rewritten.contains("biome = \"/opt/biome\""), "{rewritten}");
    let (_, after) = load_plugin_config_in(Some(&env.config));
    assert!(after.is_empty(), "{after:?}");
}

#[cfg(unix)]
#[test]
fn shared_formatter_paths_take_effect_in_host() {
    let env = ControlEnv::new();
    let rustfmt = write_script(
        &env.config.join("tools"),
        "rustfmt",
        &script("printf 'CUSTOM'; /bin/cat"),
    );
    write_plain(
        &env.config.join("plugins.toml"),
        &format!("[formatter_paths]\nrustfmt = \"{}\"\n", rustfmt.display()),
    );
    let host = PluginHost::load_with_env(&env.host_env(), &BTreeMap::new());
    assert_eq!(
        record(&host, "format-system-rustfmt").effective_path,
        Some(rustfmt)
    );
}
