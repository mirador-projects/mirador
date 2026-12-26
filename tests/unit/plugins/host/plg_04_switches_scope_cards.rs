// ---------------------------------------------------------------------------
// PLG-04 插件开关、作用域、设置页卡片与诊断
// ---------------------------------------------------------------------------

use super::*;
use mirador::plugin::{
    format_max_upload_limit, load_plugin_config, plugin_config_revision,
    prepare_plugin_config_update, update_plugin_config,
};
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
    let _lock = lock_env();
    let (env, _scope) = ControlEnv::new();
    let a_overrides = overrides(&[("format-prettier", false), ("ext-highlight", false)]);
    let b_overrides = BTreeMap::new();
    let host_a = PluginHost::load(&a_overrides);
    let host_b = PluginHost::load(&b_overrides);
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
    let _ = env;
}

#[cfg(unix)]
#[test]
fn global_plugins_toml_overrides_are_retained_but_not_composed() {
    let _lock = lock_env();
    let (env, _scope) = ControlEnv::new();
    let rustfmt = write_script(&env.bin, "rustfmt", &script("/bin/cat"));
    write_plain(
        &env.config.join("plugins.toml"),
        &format!(
            "format_max_upload_bytes = \"16M\"\n\n[plugins]\nformat-prettier = false\n\n[formatter_paths]\nrustfmt = \"{}\"\n",
            rustfmt.display()
        ),
    );
    let (config, diagnostics) = load_plugin_config();
    assert!(diagnostics.is_empty(), "{diagnostics:?}");
    assert_eq!(config.overrides.get("format-prettier"), Some(&false));
    assert_eq!(
        config.formatter_paths.get("rustfmt").map(String::as_str),
        Some(rustfmt.to_str().unwrap())
    );
    assert_eq!(config.format_max_upload_bytes, "16M");
    assert_eq!(format_max_upload_limit(), 16 * 1024 * 1024);

    // Current behavior: the host is composed from the run unit's overrides;
    // `[plugins]` in the shared plugins.toml is loaded/round-tripped but has
    // no effect on composition.
    let host = PluginHost::load(&BTreeMap::new());
    assert_eq!(
        record(&host, "format-prettier").status,
        PluginStatus::Active
    );
    assert!(host.format_provider(Path::new("data.json")).is_some());
    // `formatter_paths` from the same file *does* take effect.
    assert_eq!(
        record(&host, "format-system-rustfmt").effective_path,
        Some(rustfmt.clone())
    );
    let explicit = PluginHost::load(&config.overrides);
    assert_eq!(
        record(&explicit, "format-prettier").status,
        PluginStatus::Disabled
    );

    // Saving global plugins.toml preserves the dormant [plugins] table and
    // updates the upload limit.
    let revision = plugin_config_revision();
    update_plugin_config(&revision, |config| {
        config.format_max_upload_bytes = "32M".to_string();
        Ok(())
    })
    .unwrap();
    let saved = std::fs::read_to_string(env.config.join("plugins.toml")).unwrap();
    assert!(saved.contains("[plugins]"), "{saved}");
    assert!(saved.contains("format-prettier = false"), "{saved}");
    assert!(
        saved.contains("format_max_upload_bytes = \"32M\""),
        "{saved}"
    );
    assert_eq!(format_max_upload_limit(), 32 * 1024 * 1024);
    let after = load_plugin_config().0;
    assert_eq!(after.overrides.get("format-prettier"), Some(&false));
    assert_eq!(after.format_max_upload_bytes, "32M");
}

#[cfg(unix)]
#[test]
fn plugin_config_revision_conflict_and_update_contract() {
    let _lock = lock_env();
    let (env, _scope) = ControlEnv::new();
    // Missing file still yields a stable revision (hash of empty bytes).
    let initial = plugin_config_revision();
    assert_eq!(initial.len(), 64);
    assert!(initial.chars().all(|ch| ch.is_ascii_hexdigit()));
    let prepared = prepare_plugin_config_update(&initial, |config| {
        config
            .formatter_paths
            .insert("ruff".to_string(), "/opt/bin/ruff".to_string());
        Ok(())
    })
    .unwrap();
    // Not committed yet: the file is still absent.
    assert!(!env.config.join("plugins.toml").exists());
    prepared.commit().unwrap();
    let after = plugin_config_revision();
    assert_ne!(after, initial);
    let saved = std::fs::read_to_string(env.config.join("plugins.toml")).unwrap();
    assert!(saved.contains("[formatter_paths]"), "{saved}");
    assert!(saved.contains("ruff = \"/opt/bin/ruff\""), "{saved}");
    assert!(
        saved.contains("format_max_upload_bytes = \"256M\""),
        "{saved}"
    );

    let stale = update_plugin_config(&initial, |_| {
        panic!("stale update must not run the closure");
    });
    assert_eq!(
        stale.unwrap_err(),
        "插件配置已被其他实例修改，请刷新设置页后重试"
    );
    // A rejected validation inside the closure leaves the file untouched.
    let current = plugin_config_revision();
    let rejected = prepare_plugin_config_update(&current, |_| Err("拒绝".to_string()));
    assert_eq!(rejected.err().as_deref(), Some("拒绝"));
    assert_eq!(plugin_config_revision(), current);
}

#[cfg(unix)]
#[test]
fn plugin_config_validation_diagnostics_and_defaults() {
    let _lock = lock_env();
    let (env, _scope) = ControlEnv::new();
    assert_eq!(format_max_upload_limit(), 256 * 1024 * 1024);

    let file = env.config.join("plugins.toml");
    write_plain(
        &file,
        "format_max_upload_bytes = \"0\"\n\n[plugins]\next-html = false\n\n[formatter_paths]\nrustfmt = \"/abs/rustfmt\"\nblack = \"/abs/black\"\nbiome = \"\"\ngofmt = \"  \"\n",
    );
    let (config, diagnostics) = load_plugin_config();
    assert!(
        diagnostics
            .iter()
            .any(|line| line.contains("格式化器上传上限必须大于 0，已使用默认值")),
        "{diagnostics:?}"
    );
    assert!(
        diagnostics
            .iter()
            .any(|line| line.contains("未知的格式化器路径配置: black")),
        "{diagnostics:?}"
    );
    assert_eq!(config.format_max_upload_bytes, "256M");
    assert_eq!(format_max_upload_limit(), 256 * 1024 * 1024);
    assert_eq!(config.overrides.get("ext-html"), Some(&false));
    assert_eq!(config.formatter_paths.len(), 1);
    assert_eq!(
        config.formatter_paths.get("rustfmt").map(String::as_str),
        Some("/abs/rustfmt")
    );

    write_plain(&file, "format_max_upload_bytes = \"abc\"\n");
    let (config, diagnostics) = load_plugin_config();
    assert!(
        diagnostics
            .iter()
            .any(|line| line.contains("格式化器上传上限")),
        "{diagnostics:?}"
    );
    assert_eq!(config.format_max_upload_bytes, "256M");

    write_plain(&file, "format_max_upload_bytes = \"8\"\n");
    let (config, diagnostics) = load_plugin_config();
    assert!(diagnostics.is_empty(), "{diagnostics:?}");
    assert_eq!(config.format_max_upload_bytes, "8");
    assert_eq!(format_max_upload_limit(), 8);

    write_plain(&file, "not = [valid");
    let (config, diagnostics) = load_plugin_config();
    assert!(
        diagnostics.iter().any(|line| line.contains("解析失败")),
        "{diagnostics:?}"
    );
    assert_eq!(config.format_max_upload_bytes, "256M");
    assert!(config.formatter_paths.is_empty());
}

#[test]
fn settings_card_switches_and_help_structure_contract() {
    // The card renderer lives in a private server module; these static
    // assertions pin the markup hooks that the browser scenario exercises.
    let plugins_ui = include_str!("../../../../src/server/settings_ui/plugins.rs");
    for needle in [
        "data-plugin-id",
        "plugin-card",
        "plugin-switch",
        "启用插件",
        "始终启用",
        "plugin-status",
        "plugin-kind",
        "plugin-deps",
        "plugin-dep{off}",
        "is-off",
        "未声明的能力",
        "缺少依赖",
        "fmt-card-alert",
        "plugin-reason",
        "plugin-diagnostics",
        "插件目录",
        "is_format_plugin",
        "format-system-",
        "plugin.",
        "核心能力",
        "内容与预览",
        "格式化器",
    ] {
        assert!(plugins_ui.contains(needle), "plugins.rs missing {needle:?}");
    }
    let compose = include_str!("../../../../src/plugin.rs");
    for needle in [
        "插件配置中已关闭",
        "核心插件 {} 不可关闭，已忽略配置",
        "初始化失败",
    ] {
        assert!(compose.contains(needle), "plugin.rs missing {needle:?}");
    }
    let help = include_str!("../../../../src/server/settings_help.rs");
    for needle in [
        "settings-help-",
        "data-help-trigger",
        "aria-haspopup",
        "field-help__facts",
        "field-help__facts",
        "plugin_help",
        "PLUGIN_HELP",
        "ext-markdown",
        "format-prettier-java",
        "未找到可执行文件时不生效",
    ] {
        assert!(help.contains(needle), "settings_help.rs missing {needle:?}");
    }
    let global = include_str!("../../../../src/server/settings_ui/global.rs");
    for needle in [
        "formatter_path_",
        "formatter_file_",
        "limit_size_field_html",
        "format_max_upload_bytes",
        "plugins_revision",
        "可执行文件超过上传上限",
        "prepare_global_plugins",
    ] {
        assert!(global.contains(needle), "global.rs missing {needle:?}");
    }
    let form_helpers = include_str!("../../../../src/server/settings_ui/form_helpers.rs");
    for needle in ["limit_size_field_html", "{field}_unit", "{field}_value"] {
        assert!(
            form_helpers.contains(needle),
            "form_helpers.rs missing {needle:?}"
        );
    }
    let config = include_str!("../../../../src/plugin/config.rs");
    for needle in ["formatter_paths", "format_max_upload_bytes", "plugins"] {
        assert!(config.contains(needle), "config.rs missing {needle:?}");
    }
    let page_form = include_str!("../../../../src/server/settings_ui/page_form.rs");
    assert!(page_form.contains("settings-plugins-path"));
    assert!(page_form.contains("settings-config-path"));
    let save = include_str!("../../../../src/server/settings_ui/save.rs");
    assert!(save.contains("plugins_form"));
    assert!(save.contains("plugin:{}"));
    assert!(save.contains("stored.plugins.remove"));
    assert!(save.contains("stored.plugins.insert"));
    let settings = include_str!("../../../../src/settings.rs");
    assert!(settings.contains("pub plugins: BTreeMap<String, bool>"));
}
