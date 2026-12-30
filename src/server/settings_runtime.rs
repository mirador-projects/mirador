//! Running-state values shown by the settings page (actual main port and
//! editable root). Split out of `settings_ui.rs` to keep the page handler
//! readable and the file-size baseline in check.

use crate::html_escape::escape_html;
use crate::roots::{RootMap, RootSet};

use super::page::icon;
use super::{RuntimeSnapshot, StoredSettings};

fn startup_port(snapshot: &RuntimeSnapshot) -> Option<u16> {
    Some(snapshot.startup.port)
}

fn effective_port(snapshot: &RuntimeSnapshot) -> Option<u16> {
    Some(snapshot.effective.port)
}

fn actual_port(snapshot: &RuntimeSnapshot) -> Option<u16> {
    Some(snapshot.running.main_port)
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

/// Value rendered in the port input. The page starts from what the running
/// process actually bound; a save-only edit that changes the requested
/// configuration is rendered instead until a restart applies it.
pub(super) fn displayed_port(
    snapshot: &RuntimeSnapshot,
    baseline: &StoredSettings,
    has_profile: bool,
) -> Option<u16> {
    let editor = editor_port(snapshot, baseline, has_profile);
    if editor == startup_port(snapshot) {
        actual_port(snapshot).or(editor)
    } else {
        editor
    }
}

pub(super) fn displayed_port_string(
    snapshot: &RuntimeSnapshot,
    baseline: &StoredSettings,
    has_profile: bool,
) -> String {
    displayed_port(snapshot, baseline, has_profile)
        .map(|port| port.to_string())
        .unwrap_or_default()
}

fn status_row(id: &str, label: &str, value: &str, hint: &str) -> String {
    let hint = if hint.is_empty() {
        String::new()
    } else {
        format!(
            "<span class=\"settings-config-state\">{}</span>",
            escape_html(hint)
        )
    };
    format!(
        "<div class=\"settings-config-row\"><dt>{label}</dt><dd><code class=\"settings-config-inline\" id=\"{id}\">{}</code>{hint}</dd></div>",
        escape_html(value)
    )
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

/// Rows for the configured roots. A single root keeps the original
/// `根目录` path row; multiple roots show one row per root with its name.
fn root_status_rows(roots: &RootSet, id_prefix: &str, label: &str) -> String {
    if let Some(single) = roots.first()
        && roots.is_single()
    {
        return status_path_row(id_prefix, label, &single.path.to_string_lossy());
    }
    let mut rows = String::new();
    for (index, entry) in roots.iter().enumerate() {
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
            &roots.display_name(entry),
            &entry.path.to_string_lossy(),
        ));
    }
    rows
}

/// Rows for the persisted root list shown under "已保存待重启". The saved map
/// is rendered as written (single root keeps the plain path row); comparisons
/// stay on the raw name/path pair so a renamed or reordered list is pending
/// even when every directory is unchanged.
fn saved_root_rows(map: &RootMap, id_prefix: &str, label: &str) -> String {
    if map.len() == 1 {
        return status_path_row(id_prefix, label, &map.entries()[0].1);
    }
    let mut rows = String::new();
    for (index, (name, path)) in map.entries().iter().enumerate() {
        let id = if index == 0 {
            id_prefix.to_string()
        } else {
            format!("{id_prefix}-{index}")
        };
        let row_label = if index == 0 { label } else { "" };
        rows.push_str(&root_status_row_multi(&id, row_label, name.trim(), path));
    }
    rows
}

fn saved_roots_equal(map: &RootMap, running: &RootSet) -> bool {
    map.len() == running.len()
        && map
            .entries()
            .iter()
            .zip(running.iter())
            .all(|((name, path), entry)| {
                name.trim() == entry.name.as_str() && path.trim() == entry.path.to_string_lossy()
            })
}

/// Left half of the runtime card: what this process actually serves.
fn running_status_rows(snapshot: &RuntimeSnapshot) -> String {
    let running = &snapshot.running;
    format!(
        "{}{}",
        status_row(
            "settings-running-main-port",
            "监听端口",
            &running.main_port.to_string(),
            "",
        ),
        root_status_rows(&running.roots, "settings-running-root", "根目录"),
    )
}

/// Right half of the runtime card: the profile values the next start will use,
/// plus a summary of what still needs a restart.
fn saved_status_section(
    snapshot: &RuntimeSnapshot,
    has_saved: bool,
    baseline: &crate::settings::StoredSettings,
) -> String {
    if !has_saved {
        return String::new();
    }
    let running = &snapshot.running;
    let saved_roots = baseline.roots.as_ref();
    let saved_main = baseline
        .port
        .map(|port| port.to_string())
        .unwrap_or_default();
    let mut pending: Vec<&str> = Vec::new();
    let mut rows = String::new();
    let roots_changed = saved_roots.is_none_or(|saved| !saved_roots_equal(saved, &running.roots));
    if roots_changed {
        pending.push("根目录");
        match saved_roots {
            Some(saved) if !saved.is_empty() => {
                rows.push_str(&saved_root_rows(saved, "settings-saved-root", "根目录"));
            }
            _ => {
                rows.push_str(&status_path_row("settings-saved-root", "根目录", ""));
            }
        }
    }
    if baseline.port != Some(running.main_port) {
        pending.push("监听端口");
        rows.push_str(&status_row(
            "settings-saved-main-port",
            "监听端口",
            &saved_main,
            "",
        ));
    }
    if pending.is_empty() {
        return String::new();
    }
    format!(
        "<section class=\"settings-config-section\"><div class=\"settings-config-section-head\"><h2 class=\"settings-config-label\">已保存待重启</h2></div>\
         <dl class=\"settings-config-rows\">{rows}</dl></section>",
        rows = rows,
    )
}

/// The "当前运行 / 已保存待重启" card. Ports and the root are the settings the
/// running process cannot change without a restart, so the page must show both
/// the actual values and the profile values that the next start will use.
pub(super) fn runtime_status_html(
    snapshot: &RuntimeSnapshot,
    has_saved: bool,
    baseline: &crate::settings::StoredSettings,
) -> String {
    let saved_section = saved_status_section(snapshot, has_saved, baseline);
    let grid_class = if saved_section.is_empty() {
        "settings-config-grid is-single"
    } else {
        "settings-config-grid"
    };
    format!(
        "<section class=\"settings-config-banner\" id=\"settings-runtime-banner\">\
         <div class=\"settings-config-head\"><span class=\"settings-config-icon\">{icon}</span>\
         <div class=\"settings-config-heading\"><span class=\"settings-config-title\">运行状态</span></div></div>\
         <div class=\"{grid_class}\">\
         <section class=\"settings-config-section\">\
         <dl class=\"settings-config-rows\">{running_rows}</dl></section>\
         {saved_section}\
         </div></section>",
        icon = icon("info"),
        grid_class = grid_class,
        running_rows = running_status_rows(snapshot),
        saved_section = saved_section,
    )
}
