// ---------------------------------------------------------------------------
// PLG-04 插件开关、作用域、设置页卡片与诊断
// ---------------------------------------------------------------------------

#[cfg(unix)]
use super::*;
#[cfg(unix)]
use mirador::plugin::load_plugin_config_in;
use mirador::settings::{StoredSettings, load_stored_from, save_stored_to};

#[test]
fn run_unit_settings_plugins_roundtrip_and_scope_isolation() {
    let tmp = tempfile::tempdir().unwrap();
    let a_path = tmp.path().join("unit-a").join("settings.toml");
    let b_path = tmp.path().join("unit-b").join("settings.toml");
    let mut a = StoredSettings::default();
    a.plugins.insert("format-prettier".to_string(), false);
    a.plugins.insert("ext-highlight".to_string(), false);
    let mut b = StoredSettings::default();
    b.plugins.insert("ext-html".to_string(), false);
    save_stored_to(&a_path, &a).unwrap();
    save_stored_to(&b_path, &b).unwrap();
    let loaded_a = load_stored_from(&a_path);
    let loaded_b = load_stored_from(&b_path);
    assert_eq!(loaded_a.plugins.get("format-prettier"), Some(&false));
    assert_eq!(loaded_a.plugins.get("ext-highlight"), Some(&false));
    assert_eq!(loaded_a.plugins.get("ext-html"), None);
    assert_eq!(loaded_b.plugins.get("ext-html"), Some(&false));
    assert_eq!(loaded_b.plugins.get("format-prettier"), None);
    let text = std::fs::read_to_string(&a_path).unwrap();
    assert!(text.contains("[plugins]"), "{text}");
    assert!(text.contains("format-prettier = false"), "{text}");
    assert!(text.contains("ext-highlight = false"), "{text}");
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
    let a_overrides = overrides(&[("format-prettier", false), ("ext-highlight", false)]);
    let b_overrides = BTreeMap::new();
    let host_a = PluginHost::load_with_env(&env.host_env(), &a_overrides);
    let host_b = PluginHost::load_with_env(&env.host_env(), &b_overrides);
    assert!(host_a.format_provider(Path::new("data.json")).is_none());
    assert!(!host_a.highlight_enabled());
    assert_eq!(
        record(&host_a, "format-prettier").status,
        PluginStatus::Disabled
    );
    assert!(host_b.format_provider(Path::new("data.json")).is_some());
    assert!(host_b.highlight_enabled());
    assert_eq!(
        record(&host_b, "format-prettier").status,
        PluginStatus::Active
    );
    assert!(host_a.format_provider(Path::new("Sample.java")).is_some());
}

#[cfg(unix)]
#[test]
fn shared_plugins_table_is_not_consumed_by_host() {
    let env = ControlEnv::new();
    write_plain(
        &env.config.join("plugins.toml"),
        "[plugins]\nformat-prettier = false\n",
    );
    // Reading the shared config only prepares explicit overrides; the load and
    // revision/update contract itself belongs to SET-02/03.
    let (config, _diagnostics) = load_plugin_config_in(Some(&env.config));

    // Current behavior: the host is composed from the run unit's overrides;
    // `[plugins]` in the shared plugins.toml is loaded/round-tripped but has
    // no effect on composition.
    let host = PluginHost::load_with_env(&env.host_env(), &BTreeMap::new());
    assert_eq!(
        record(&host, "format-prettier").status,
        PluginStatus::Active
    );
    assert!(host.format_provider(Path::new("data.json")).is_some());
    let explicit = PluginHost::load_with_env(&env.host_env(), &config.overrides);
    assert_eq!(
        record(&explicit, "format-prettier").status,
        PluginStatus::Disabled
    );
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
