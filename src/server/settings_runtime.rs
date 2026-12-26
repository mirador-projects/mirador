//! Running-state values shown by the settings page (actual main port and
//! editable root). Split out of `settings_ui.rs` to keep the page handler
//! readable and the file-size baseline in check.

use super::*;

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

/// Left half of the runtime card: what this process actually serves.
fn running_status_rows(snapshot: &RuntimeSnapshot) -> String {
    let running = &snapshot.running;
    let running_root = running.root.to_string_lossy().to_string();
    format!(
        "{}{}",
        status_row(
            "settings-running-main-port",
            "监听端口",
            &running.main_port.to_string(),
            "",
        ),
        status_path_row("settings-running-root", "根目录", &running_root),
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
    let saved_root = baseline.root.clone().unwrap_or_default();
    let saved_main = baseline
        .port
        .map(|port| port.to_string())
        .unwrap_or_default();
    let mut pending: Vec<&str> = Vec::new();
    let mut rows = String::new();
    if saved_root != running.root.to_string_lossy() {
        pending.push("根目录");
        rows.push_str(&status_path_row(
            "settings-saved-root",
            "根目录",
            &saved_root,
        ));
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
