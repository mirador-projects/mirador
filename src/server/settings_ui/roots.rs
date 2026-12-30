//! Root-list form contract for the settings page.
//!
//! Rows submit as paired `root_name_{id}` / `root_path_{id}` fields. The server
//! reads them by numeric id (never trusting a count or multipart order),
//! validates every row with the shared `roots.rs` rules, and returns structured
//! errors whose `field` points at the offending row input (`root_name_2`,
//! `root_path_2`) or at the whole list (`root_rows`).

use std::collections::{BTreeMap, HashMap, HashSet};

use super::super::page::icon;
use crate::html_escape::escape_html;
use crate::roots::{DEFAULT_ROOT_NAME, RootEntry, RootMap, RootName, RootSet, resolve_root_path};

/// A settings save failure with an optional form field to reveal and focus.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct SettingsFormError {
    pub(super) message: String,
    pub(super) field: Option<String>,
}

impl SettingsFormError {
    pub(super) fn plain(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            field: None,
        }
    }

    pub(super) fn field(message: impl Into<String>, field: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            field: Some(field.into()),
        }
    }
}

/// One rendered row of the root-list editor.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct RootRowValue {
    pub(super) id: u64,
    pub(super) name: String,
    pub(super) path: String,
}

/// A submitted row, in numeric id order.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct SubmittedRootRow {
    pub(super) id: u64,
    pub(super) name: String,
    pub(super) path: String,
}

/// Root rows parsed from a form.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum SubmittedRoots {
    Paired(Vec<SubmittedRootRow>),
    /// Legacy single `root` field (old forms and partial clients).
    Legacy(String),
    None,
}

/// Parse paired row fields sorted by numeric id. When no paired fields exist,
/// a legacy `root` field is treated as a single `default` root; when both are
/// present the paired fields win.
pub(super) fn submitted_root_rows(form: &HashMap<String, String>) -> SubmittedRoots {
    let mut rows: BTreeMap<u64, (String, String)> = BTreeMap::new();
    for (key, value) in form {
        let (raw_id, is_name) = if let Some(rest) = key.strip_prefix("root_name_") {
            (rest, true)
        } else if let Some(rest) = key.strip_prefix("root_path_") {
            (rest, false)
        } else {
            continue;
        };
        if raw_id.is_empty() || !raw_id.bytes().all(|byte| byte.is_ascii_digit()) {
            continue;
        }
        let Ok(id) = raw_id.parse::<u64>() else {
            continue;
        };
        let entry = rows.entry(id).or_default();
        if is_name {
            entry.0 = value.clone();
        } else {
            entry.1 = value.clone();
        }
    }
    if !rows.is_empty() {
        return SubmittedRoots::Paired(
            rows.into_iter()
                .map(|(id, (name, path))| SubmittedRootRow { id, name, path })
                .collect(),
        );
    }
    match form.get("root") {
        Some(raw) => SubmittedRoots::Legacy(raw.clone()),
        None => SubmittedRoots::None,
    }
}

/// Validated root set and its persisted name → path map (both in row order).
pub(super) struct ValidatedRoots {
    pub(super) map: RootMap,
    pub(super) set: RootSet,
}

/// Parse and validate every submitted root row. Rows are visited in numeric id
/// order; for each row the name is checked first (including duplicates against
/// earlier rows), then the path. Empty rows are errors, never skipped.
pub(super) fn roots_from_form(
    form: &HashMap<String, String>,
) -> Result<ValidatedRoots, SettingsFormError> {
    let submitted = submitted_root_rows(form);
    let mut rows: Vec<(u64, String, String)> = match submitted {
        SubmittedRoots::Paired(rows) => rows
            .into_iter()
            .map(|row| (row.id, row.name, row.path))
            .collect(),
        SubmittedRoots::Legacy(path) => vec![(0, DEFAULT_ROOT_NAME.to_string(), path)],
        SubmittedRoots::None => Vec::new(),
    };
    if rows.is_empty() {
        return Err(SettingsFormError::field(
            "至少保留一个根目录。",
            "root_rows",
        ));
    }
    let mut seen: HashSet<RootName> = HashSet::new();
    let mut ids: Vec<u64> = Vec::with_capacity(rows.len());
    let mut map_entries: Vec<(String, String)> = Vec::with_capacity(rows.len());
    let mut entries: Vec<RootEntry> = Vec::with_capacity(rows.len());
    for (id, raw_name, raw_path) in rows.drain(..) {
        let name = RootName::parse(&raw_name).map_err(|error| {
            SettingsFormError::field(error.message(&raw_name), format!("root_name_{id}"))
        })?;
        if !seen.insert(name.clone()) {
            return Err(SettingsFormError::field(
                format!("根名「{}」重复，请换一个名称。", name.as_str()),
                format!("root_name_{id}"),
            ));
        }
        let path = resolve_root_path(raw_path.trim()).map_err(|error| {
            SettingsFormError::field(error.settings_message(), format!("root_path_{id}"))
        })?;
        ids.push(id);
        map_entries.push((
            name.as_str().to_string(),
            path.to_string_lossy().to_string(),
        ));
        entries.push(RootEntry::new(name, path));
    }
    let set = RootSet::from_entries(entries).map_err(|error| {
        use crate::roots::RootSetError;
        let row_id = |index: usize| ids.get(index).copied().unwrap_or(index as u64);
        match error {
            RootSetError::Empty => SettingsFormError::field("至少保留一个根目录。", "root_rows"),
            RootSetError::Duplicate { index, name } => SettingsFormError::field(
                format!("根名「{name}」重复，请换一个名称。"),
                format!("root_name_{}", row_id(index)),
            ),
            RootSetError::Name { index, error, raw } => SettingsFormError::field(
                error.message(&raw),
                format!("root_name_{}", row_id(index)),
            ),
            RootSetError::Path { index, error } => SettingsFormError::field(
                error.settings_message(),
                format!("root_path_{}", row_id(index)),
            ),
        }
    })?;
    Ok(ValidatedRoots {
        map: RootMap::new(map_entries),
        set,
    })
}

/// True for fields that belong to the root-list editor.
pub(super) fn is_root_error_field(field: &str) -> bool {
    field == "root_rows" || field.starts_with("root_name_") || field.starts_with("root_path_")
}

fn baseline_root_rows(map: &RootMap) -> Vec<RootRowValue> {
    map.entries()
        .iter()
        .enumerate()
        .map(|(index, (name, path))| RootRowValue {
            id: index as u64,
            name: name.clone(),
            path: path.clone(),
        })
        .collect()
}

/// Rows echoed into the editor on GET or after a failed save.
pub(super) fn root_editor_values(
    form: Option<&HashMap<String, String>>,
    baseline: &RootMap,
    error_field: Option<&str>,
) -> Vec<RootRowValue> {
    match form {
        None => baseline_root_rows(baseline),
        Some(form) => match submitted_root_rows(form) {
            SubmittedRoots::Paired(rows) => rows
                .into_iter()
                .map(|row| RootRowValue {
                    id: row.id,
                    name: row.name,
                    path: row.path,
                })
                .collect(),
            SubmittedRoots::Legacy(path) => vec![RootRowValue {
                id: 0,
                name: DEFAULT_ROOT_NAME.to_string(),
                path,
            }],
            SubmittedRoots::None => {
                if error_field == Some("root_rows") {
                    Vec::new()
                } else {
                    baseline_root_rows(baseline)
                }
            }
        },
    }
}

fn delete_aria_label(name: &str) -> String {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        "删除根目录".to_string()
    } else {
        format!("删除根目录 {trimmed}")
    }
}

fn root_row_html(row: &RootRowValue, error: Option<(&str, &str)>, only_row: bool) -> String {
    let name_field = format!("root_name_{}", row.id);
    let path_field = format!("root_path_{}", row.id);
    let name_invalid = error.is_some_and(|(_, field)| field == name_field);
    let path_invalid = error.is_some_and(|(_, field)| field == path_field);
    let mut error_html = String::new();
    if let Some((message, field)) = error
        && (field == name_field || field == path_field)
    {
        error_html = format!(
            "<p class=\"settings-field-error settings-root-error\" id=\"settings-error-{field}\" role=\"alert\">{message}</p>",
            field = escape_html(field),
            message = escape_html(message),
        );
    }
    format!(
        "<div class=\"settings-root-row\" data-root-row data-root-id=\"{id}\">\
         <input class=\"settings-root-input settings-root-name\" type=\"text\" name=\"{name_field}\" value=\"{name}\" placeholder=\"名称\" aria-label=\"根目录名称\" data-label=\"根目录\" autocomplete=\"off\" spellcheck=\"false\"{name_invalid_attr}>\
         <input class=\"settings-root-input settings-root-path\" type=\"text\" name=\"{path_field}\" value=\"{path}\" placeholder=\"目录路径\" aria-label=\"根目录路径\" data-label=\"根目录\" autocomplete=\"off\" spellcheck=\"false\"{path_invalid_attr}>\
         <button class=\"icon-btn settings-root-delete\" type=\"button\" data-root-delete aria-label=\"{aria}\" title=\"删除根目录\"{disabled}>{delete_icon}</button>\
         {error_html}</div>",
        id = row.id,
        name_field = name_field,
        path_field = path_field,
        name = escape_html(&row.name),
        path = escape_html(&row.path),
        name_invalid_attr = if name_invalid {
            " aria-invalid=\"true\""
        } else {
            ""
        },
        path_invalid_attr = if path_invalid {
            " aria-invalid=\"true\""
        } else {
            ""
        },
        aria = escape_html(&delete_aria_label(&row.name)),
        disabled = if only_row { " disabled" } else { "" },
        delete_icon = icon("delete"),
        error_html = error_html,
    )
}

/// Root-list editor markup: column headers, rows, group error and add button.
pub(super) fn roots_editor_html(rows: &[RootRowValue], error: Option<(&str, &str)>) -> String {
    let group_invalid = error.is_some_and(|(_, field)| field == "root_rows");
    let mut rows_html = String::new();
    let only_row = rows.len() == 1;
    for row in rows {
        rows_html.push_str(&root_row_html(row, error, only_row));
    }
    let group_error = match error {
        Some((message, "root_rows")) => format!(
            "<p class=\"settings-field-error settings-roots-error\" id=\"settings-error-root_rows\" role=\"alert\">{}</p>",
            escape_html(message)
        ),
        _ => String::new(),
    };
    format!(
        "<div class=\"settings-roots\" data-roots-editor{invalid}>\
         <div class=\"settings-root-columns\" aria-hidden=\"true\"><span>名称</span><span>目录路径</span><span></span></div>\
         <div class=\"settings-roots-list\" data-roots-list>{rows_html}</div>\
         {group_error}\
         <button class=\"action settings-root-add\" type=\"button\" data-root-add data-label=\"添加根目录\">{add_icon}<span>添加根目录</span></button>\
         </div>",
        invalid = if group_invalid {
            " aria-invalid=\"true\""
        } else {
            ""
        },
        add_icon = icon("add"),
    )
}
