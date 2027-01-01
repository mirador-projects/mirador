//! Commit transaction and upload-limit validation for the global settings
//! save: uploaded tools and the staged `plugins.toml` update commit as one
//! unit, with rollback in `global_tx`.

use std::collections::BTreeMap;
use std::path::Path;

use axum::http::StatusCode;

use crate::domain::settings::fields::{FieldId, SettingsFormError};
use crate::http::settings_ui::form::form_size_value;
use crate::http::settings_ui::global_tx::{
    commit_global_updates, snapshot_config as snapshot_global_config, write_formatter_uploads,
};

/// Snapshot `plugins.toml`, write uploaded tools and commit the staged plugins
/// update as one unit. Errors use the same product messages as the individual
/// steps; rollback runs before the plugins lock is released.
pub(crate) fn write_global_settings(
    base_dir: &Path,
    uploads: &BTreeMap<String, Vec<u8>>,
    prepared_plugins: &crate::domain::plugin::config::PreparedPluginConfigUpdate,
) -> Result<(), (String, StatusCode)> {
    let plugins_path = base_dir.join("plugins.toml");
    let plugins_snapshot = snapshot_global_config(&plugins_path);
    let created_tools = write_formatter_uploads(base_dir, uploads).map_err(|message| {
        (
            format!("保存全局设置失败：{message}"),
            StatusCode::INTERNAL_SERVER_ERROR,
        )
    })?;
    commit_global_updates(
        &plugins_path,
        &plugins_snapshot,
        prepared_plugins,
        &created_tools,
    )?;
    // The new config is committed: reclaim content-addressed tool files that
    // the committed formatter paths no longer reference. This runs only after
    // success, so a failed save never removes tools the old config uses.
    let (committed, _) = crate::domain::plugin::config::load_plugin_config_in(Some(base_dir));
    crate::http::settings_ui::upload::prune_unused_tools(base_dir, &committed.formatter_paths);
    Ok(())
}

pub(crate) fn prepare_global_plugins(
    base_dir: &Path,
    expected_revision: &str,
    formatter_paths: BTreeMap<String, String>,
    upload_limit: Option<String>,
) -> Result<crate::domain::plugin::config::PreparedPluginConfigUpdate, (String, StatusCode)> {
    crate::domain::plugin::config::prepare_plugin_config_update_in(
        base_dir,
        expected_revision,
        |config| {
            config.formatter_paths = formatter_paths;
            if let Some(limit) = upload_limit {
                config.format_max_upload_bytes = limit;
            }
            Ok(())
        },
    )
    .map_err(|error| {
        let status = if error.is_revision_conflict() {
            StatusCode::CONFLICT
        } else {
            StatusCode::INTERNAL_SERVER_ERROR
        };
        (format!("保存全局设置失败：{error}"), status)
    })
}

pub(crate) fn global_upload_limit_from_form(
    base_dir: &Path,
    form: &std::collections::HashMap<String, String>,
) -> Result<(Option<String>, u64), SettingsFormError> {
    if !form.contains_key("format_max_upload_bytes")
        && !form.contains_key("format_max_upload_bytes_value")
    {
        return Ok((
            None,
            crate::domain::plugin::config::format_max_upload_limit_in(Some(base_dir)),
        ));
    }
    let field = FieldId::FormatMaxUploadBytesValue;
    let raw = form_size_value(form, "format_max_upload_bytes", "格式化器上传上限", None)
        .map_err(|message| SettingsFormError::field(message, field.clone()))?;
    let bytes = crate::core::limits::parse_size_for(&raw, "格式化器上传上限")
        .map_err(|error| SettingsFormError::field(error.to_string(), field.clone()))?;
    if bytes == 0 {
        return Err(SettingsFormError::field(
            "格式化器上传上限必须大于 0",
            field,
        ));
    }
    Ok((Some(raw), bytes))
}

pub(crate) fn validate_formatter_upload_sizes(
    uploads: &BTreeMap<String, Vec<u8>>,
    limit: u64,
) -> Result<(), SettingsFormError> {
    for bytes in uploads.values() {
        if bytes.len() as u64 > limit {
            return Err(SettingsFormError::field(
                format!(
                    "可执行文件超过上传上限（{}）",
                    crate::core::limits::size_label(limit)
                ),
                FieldId::FormatMaxUploadBytesValue,
            ));
        }
    }
    Ok(())
}
