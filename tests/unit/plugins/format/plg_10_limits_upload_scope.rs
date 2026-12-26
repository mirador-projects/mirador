#![allow(clippy::await_holding_lock)]
use super::*;

// ---------------------------------------------------------------------------
// PLG-10 格式化输出、并发、超时与上传限制
// ---------------------------------------------------------------------------

#[test]
fn format_limit_defaults_bounds_and_messages() {
    let defaults = Limits::default();
    assert_eq!(defaults.format.max_output_bytes, 32 * 1024 * 1024);
    assert_eq!(defaults.format.max_concurrency, 2);
    assert_eq!(DEFAULT_FORMAT_MAX_OUTPUT_BYTES, 32 * 1024 * 1024);
    assert_eq!(DEFAULT_FORMAT_MAX_CONCURRENCY, 2);
    assert_eq!(DEFAULT_FORMAT_MAX_UPLOAD_BYTES, 256 * 1024 * 1024);
    assert_eq!(MAX_FORMAT_CONCURRENCY, 16);
    assert_eq!(TEXT_FORMAT_MAX_OUTPUT_BYTES, "32M");
    assert_eq!(TEXT_FORMAT_MAX_UPLOAD_BYTES, "256M");
    assert_eq!(FormatLimits::default().max_output_bytes, 32 * 1024 * 1024);
    assert_eq!(FormatLimits::default().max_concurrency, 2);
    assert!(defaults.validate().is_ok());
    assert_eq!(size_label(32 * 1024 * 1024), "32 MB");
    assert_eq!(size_label(256 * 1024 * 1024), "256 MB");
    assert_eq!(size_label(8), "8 字节");

    let zero_output = Limits {
        format: FormatLimits {
            max_output_bytes: 0,
            ..Default::default()
        },
        ..Default::default()
    };
    assert_eq!(
        zero_output.validate().unwrap_err(),
        "格式化输出上限必须大于 0"
    );
    let zero_concurrency = Limits {
        format: FormatLimits {
            max_concurrency: 0,
            ..Default::default()
        },
        ..Default::default()
    };
    assert_eq!(
        zero_concurrency.validate().unwrap_err(),
        "格式化并发数必须大于 0"
    );
    let too_many = Limits {
        format: FormatLimits {
            max_concurrency: 17,
            ..Default::default()
        },
        ..Default::default()
    };
    assert_eq!(too_many.validate().unwrap_err(), "格式化并发数不能超过 16");
    for concurrency in [1usize, 2, 16] {
        let limits = Limits {
            format: FormatLimits {
                max_concurrency: concurrency,
                ..Default::default()
            },
            ..Default::default()
        };
        assert!(limits.validate().is_ok(), "{concurrency}");
    }
}

#[cfg(unix)]
#[tokio::test]
async fn configured_gate_uses_limits_from_with_format_limits() {
    let _lock = lock_env();
    let tmp = tempfile::tempdir().unwrap();
    let host = default_host().with_format_limits(FormatLimits {
        max_output_bytes: 4,
        max_concurrency: 1,
    });
    let six = script_provider(tmp.path(), "six", "printf '123456'", 5000);
    let failure = execute_format_provider(&host, &six, "x", "a.txt")
        .await
        .unwrap_err();
    assert_eq!(failure.kind, "output");
    assert_eq!(failure.message, "格式化输出超过上限（4 字节）。");
    let four = script_provider(tmp.path(), "four", "printf '1234'", 5000);
    assert_eq!(
        execute_format_provider(&host, &four, "x", "a.txt")
            .await
            .unwrap(),
        "1234"
    );
    // A different host with its own limits is unaffected by the first gate.
    let host2 = default_host();
    assert_eq!(
        execute_format_provider(&host2, &six, "x", "a.txt")
            .await
            .unwrap(),
        "123456"
    );
}

#[test]
fn cli_settings_and_upload_field_mapping_contract() {
    let cli = source_text("src/cli.rs");
    for needle in [
        "format_max_output_bytes",
        "--format-max-output-bytes",
        "format_max_concurrency",
        "format-max-concurrency",
        "max_preview",
        "--max-preview",
    ] {
        assert!(cli.contains(needle), "cli.rs missing {needle:?}");
    }
    assert!(cli.contains("TEXT_FORMAT_MAX_OUTPUT_BYTES"));
    let settings = source_text("src/settings.rs");
    for needle in [
        "pub format_max_output_bytes: Option<String>",
        "pub format_max_concurrency: Option<usize>",
        "format_max_output_bytes: String",
        "format_max_concurrency: usize",
        "max_output_bytes: size(",
        "max_concurrency: self",
        "default_format_max_concurrency",
    ] {
        assert!(settings.contains(needle), "settings.rs missing {needle:?}");
    }
    let page_form = source_text("src/server/settings_ui/page_form.rs");
    for needle in [
        "format_max_output_bytes_value",
        "format_max_upload_bytes_value",
        "format_max_concurrency",
    ] {
        assert!(
            page_form.contains(needle),
            "page_form.rs missing {needle:?}"
        );
    }
    let form_helpers = source_text("src/server/settings_ui/form_helpers.rs");
    for needle in [
        "limit_size_field_html",
        "resource_limits_fields_html",
        "{field}_unit",
        "{field}_value",
    ] {
        assert!(
            form_helpers.contains(needle),
            "form_helpers.rs missing {needle:?}"
        );
    }
    assert!(page_form.contains("0 不表示不限制"));
    let form = source_text("src/server/settings_ui/form.rs");
    for needle in [
        "\"format_max_output_bytes\"",
        "\"--format-max-output-bytes\"",
        "\"format_max_concurrency\"",
        "TEXT_FORMAT_MAX_OUTPUT_BYTES",
        "\"格式化并发数\"",
    ] {
        assert!(form.contains(needle), "form.rs missing {needle:?}");
    }
    let global = source_text("src/server/settings_ui/global.rs");
    for needle in [
        "format_max_upload_bytes_value",
        "formatter_file_",
        "validate_formatter_upload_sizes",
        "format_max_upload_bytes",
    ] {
        assert!(global.contains(needle), "global.rs missing {needle:?}");
    }
    let global_tx = source_text("src/server/settings_ui/global_tx.rs");
    for needle in ["uploaded_tool_path", "\"tools\"", "save_uploaded_tool"] {
        assert!(
            global_tx.contains(needle),
            "global_tx.rs missing {needle:?}"
        );
    }
    let config = source_text("src/plugin/config.rs");
    for needle in [
        "format_max_upload_bytes",
        "formatter_paths",
        "validated_upload_limit",
        "格式化器上传上限必须大于 0，已使用默认值",
        "format_max_upload_limit",
    ] {
        assert!(config.contains(needle), "config.rs missing {needle:?}");
    }
    let content = source_text("src/server/content.rs");
    assert!(content.contains("33 * 1024 * 1024"));
    assert!(content.contains("let hard_limit = 32 * 1024 * 1024u64;"));
    let boot = source_text("src/server/boot.rs");
    let process = source_text("src/server/settings_ui/process.rs");
    for text in [&boot, &process] {
        assert!(text.contains("with_format_limits(limits.format)"));
    }
    // `--from` copies only the run-unit settings (plus managed TLS files);
    // global plugins.toml is shared and never copied into the unit.
    let main = source_text("src/main.rs");
    assert!(main.contains("source.settings_path()"));
    assert!(main.contains("copy_tls_for_run_unit"));
    assert!(!main.contains("plugins.toml"));
    let link = source_text("src/settings_link.rs");
    assert!(!link.contains("plugins.toml"));
}

#[cfg(unix)]
#[test]
fn upload_limit_defaults_and_validation_from_config() {
    let _lock = lock_env();
    let (env, _scope) = ControlEnv::new();
    assert_eq!(format_max_upload_limit(), 256 * 1024 * 1024);
    let file = env.config.join("plugins.toml");
    for (raw, expected_limit, expected_value) in [
        ("16M", 16 * 1024 * 1024u64, "16M"),
        ("1024", 1024, "1024"),
        ("0", 256 * 1024 * 1024, "256M"),
        ("bad", 256 * 1024 * 1024, "256M"),
    ] {
        write_plain(&file, &format!("format_max_upload_bytes = \"{raw}\"\n"));
        let (config, diagnostics) = load_plugin_config();
        assert_eq!(config.format_max_upload_bytes, expected_value, "{raw}");
        assert_eq!(format_max_upload_limit(), expected_limit, "{raw}");
        if raw == "0" || raw == "bad" {
            assert!(!diagnostics.is_empty(), "{raw}");
        } else {
            assert!(diagnostics.is_empty(), "{raw}: {diagnostics:?}");
        }
    }
    // Run-unit settings.toml does not carry the global upload cap.
    let settings = source_text("src/settings.rs");
    assert!(!settings.contains("format_max_upload_bytes"));
    let plugin = source_text("src/plugin.rs");
    assert!(plugin.contains("format_max_upload_limit"));
    let config_src = source_text("src/plugin/config.rs");
    assert!(config_src.contains("pub fn format_max_upload_limit"));
}

#[test]
fn format_plugin_cards_use_supported_tool_allowlist() {
    let plugins = source_text("src/server/settings_ui/plugins.rs");
    assert!(plugins.contains("is_supported_system_tool(command)"));
    assert!(plugins.contains("format-system-"));
    assert!(plugins.contains("formatter_paths_from_form"));
    assert!(plugins.contains("is_format_plugin"));
    let module = source_text("src/plugins/format/mod.rs");
    assert!(module.contains("id: \"format-prettier\""));
    assert!(module.contains("id: \"format-prettier-java\""));
    assert!(module.contains("prettier_plugin") || module.contains("PrettierPlugin"));
    let core = source_text("src/plugins/format/core.rs");
    assert!(core.contains("file_names: &[\".editorconfig\"]"));
    assert!(core.contains("file_names: &[\".env\", \".env.local\"]"));
    assert!(core.contains("extensions: &[\"xml\", \"xsd\"]"));
}
