//! Running-state values shown by the settings page (actual main port and
//! editable root). Split out of `settings_ui.rs` to keep the page handler
//! readable and the file-size baseline in check.

use crate::core::html_escape::escape_html;
use crate::core::roots::RootMap;

use crate::domain::settings::StoredSettings;
use crate::http::page_icon::icon;
use crate::runtime::state::RuntimeSnapshot;

fn effective_port(snapshot: &RuntimeSnapshot) -> Option<u16> {
    Some(snapshot.effective().port)
}

fn baseline_port(baseline: &StoredSettings) -> Option<u16> {
    baseline.port
}

/// Requested value that the form edits: the saved profile value when one
/// exists, otherwise the launch configuration. Keeping the profile value as
/// the source means a pending save-only value stays visible and editable even
/// if the on-demand settings process is restarted before the main process.
fn editor_port(
    snapshot: &RuntimeSnapshot,
    baseline: &StoredSettings,
    has_profile: bool,
) -> Option<u16> {
    let stored = baseline_port(baseline);
    if has_profile {
        stored
    } else {
        effective_port(snapshot)
    }
}

/// Value rendered in the port input: the saved run-unit port (or the launch
/// configuration when no profile exists). Run units no longer support `port=0`,
/// so there is no automatic-port value to display separately.
pub(crate) fn displayed_port(
    snapshot: &RuntimeSnapshot,
    baseline: &StoredSettings,
    has_profile: bool,
) -> Option<u16> {
    editor_port(snapshot, baseline, has_profile)
}

pub(crate) fn displayed_port_string(
    snapshot: &RuntimeSnapshot,
    baseline: &StoredSettings,
    has_profile: bool,
) -> String {
    displayed_port(snapshot, baseline, has_profile)
        .map(|port| port.to_string())
        .unwrap_or_default()
}

fn status_path_row(id: &str, label: &str, path: &str) -> String {
    format!(
        "<div class=\"settings-config-row\"><dt>{label}</dt><dd class=\"settings-config-path-row\">\
         <code class=\"settings-config-path\" id=\"{id}\" title=\"{path}\">{path}</code>\
         <button class=\"settings-copy-btn\" type=\"button\" data-copy-config=\"#{id}\" aria-label=\"复制{label}路径\" title=\"复制{label}路径\">{copy}</button></dd></div>",
        path = escape_html(path),
        copy = icon("copy")
    )
}

fn root_status_row_multi(id: &str, label: &str, name: &str, path: &str) -> String {
    let label_cell = if label.is_empty() {
        "<dt aria-hidden=\"true\"></dt>".to_string()
    } else {
        format!("<dt>{}</dt>", escape_html(label))
    };
    format!(
        "<div class=\"settings-config-row\">{label_cell}<dd class=\"settings-config-path-row\">\
         <span class=\"settings-root-chip\">{name}</span>\
         <code class=\"settings-config-path\" id=\"{id}\" title=\"{path}\">{path}</code>\
         <button class=\"settings-copy-btn\" type=\"button\" data-copy-config=\"#{id}\" aria-label=\"复制「{name}」的根目录路径\" title=\"复制根目录路径\">{copy}</button></dd></div>",
        name = escape_html(name),
        path = escape_html(path),
        copy = icon("copy"),
    )
}

/// Rows for the roots shown in the status card. A single root keeps the
/// original `根目录` path row; multiple roots show one row per root with its
/// name.
fn root_status_rows(roots: &RootMap, id_prefix: &str, label: &str) -> String {
    if roots.len() == 1
        && let Some((_, path)) = roots.entries().first()
    {
        return status_path_row(id_prefix, label, path.trim());
    }
    let mut rows = String::new();
    for (index, (name, path)) in roots.entries().iter().enumerate() {
        let id = if index == 0 {
            id_prefix.to_string()
        } else {
            format!("{id_prefix}-{index}")
        };
        // The `根目录` label belongs to the first row only; the others align
        // under it and carry their name chip.
        let row_label = if index == 0 { label } else { "" };
        rows.push_str(&root_status_row_multi(
            &id,
            row_label,
            name.trim(),
            path.trim(),
        ));
    }
    rows
}

/// The "运行状态" card: a live status row (green 运行中 / red 未运行) followed
/// by the roots the card describes — the live instance's serving roots while
/// running, the saved roots from `settings.toml` once stopped (with copy
/// buttons). The listening port is no longer displayed.
pub(crate) fn runtime_status_html(running: bool, roots: &RootMap) -> String {
    let status = if running {
        "<span class=\"settings-config-status\" id=\"settings-running-status\">运行中</span>"
    } else {
        "<span class=\"settings-config-status is-stopped\" id=\"settings-running-status\">未运行</span>"
    };
    let rows = format!(
        "<div class=\"settings-config-row\"><dt>状态</dt><dd>{status}</dd></div>{}",
        root_status_rows(roots, "settings-running-root", "根目录")
    );
    format!(
        "<section class=\"settings-config-banner\" id=\"settings-runtime-banner\">\
         <div class=\"settings-config-head\"><span class=\"settings-config-icon\">{icon}</span>\
         <div class=\"settings-config-heading\"><span class=\"settings-config-title\">运行状态</span></div></div>\
         <div class=\"settings-config-grid is-single\">\
         <section class=\"settings-config-section\">\
         <dl class=\"settings-config-rows\">{running_rows}</dl></section>\
         </div></section>",
        icon = icon("info"),
        running_rows = rows,
    )
}
