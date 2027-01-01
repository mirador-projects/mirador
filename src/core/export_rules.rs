//! Shared export/format rules consumed from the cross-layer contract JSON
//! (`web/src/contracts/export-rules.json`). Single source of defaults,
//! thresholds, exportable document extensions and internal query markers.

use std::path::Path;
use std::sync::OnceLock;

use serde::Deserialize;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ExportRulesRaw {
    schema_version: u32,
    export_defaults: ExportDefaultsRaw,
    highlight_skip_chars: usize,
    copy_feedback_ms: u64,
    doc_extensions: DocExtensionsRaw,
    query_markers: QueryMarkersRaw,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ExportDefaultsRaw {
    max_bytes: u64,
    max_pages: u32,
    max_depth: u32,
}

#[derive(Debug, Deserialize)]
struct DocExtensionsRaw {
    markdown: Vec<String>,
    html: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct QueryMarkersRaw {
    internal: String,
    values: Vec<String>,
    reserved: Vec<String>,
    shell_excluded: Vec<String>,
}

#[derive(Debug)]
#[allow(dead_code)]
pub(crate) struct ExportRules {
    pub(crate) schema_version: u32,
    pub(crate) max_bytes: u64,
    pub(crate) max_pages: u32,
    pub(crate) max_depth: u32,
    pub(crate) highlight_skip_chars: usize,
    pub(crate) copy_feedback_ms: u64,
    pub(crate) markdown_extensions: Vec<String>,
    pub(crate) html_extensions: Vec<String>,
    pub(crate) internal_marker: String,
    pub(crate) marker_values: Vec<String>,
    pub(crate) reserved_markers: Vec<String>,
    pub(crate) shell_excluded_markers: Vec<String>,
}

static RULES: OnceLock<ExportRules> = OnceLock::new();

pub(crate) fn rules() -> &'static ExportRules {
    RULES.get_or_init(|| {
        let raw: ExportRulesRaw =
            serde_json::from_str(include_str!("../../web/src/contracts/export-rules.json"))
                .expect("export-rules.json 必须是合法契约");
        ExportRules {
            schema_version: raw.schema_version,
            max_bytes: raw.export_defaults.max_bytes,
            max_pages: raw.export_defaults.max_pages,
            max_depth: raw.export_defaults.max_depth,
            highlight_skip_chars: raw.highlight_skip_chars,
            copy_feedback_ms: raw.copy_feedback_ms,
            markdown_extensions: raw.doc_extensions.markdown,
            html_extensions: raw.doc_extensions.html,
            internal_marker: raw.query_markers.internal,
            marker_values: raw.query_markers.values,
            reserved_markers: raw.query_markers.reserved,
            shell_excluded_markers: raw.query_markers.shell_excluded,
        }
    })
}

pub(crate) fn export_default_max_bytes() -> u64 {
    rules().max_bytes
}
pub(crate) fn export_default_max_pages() -> u32 {
    rules().max_pages
}
pub(crate) fn export_default_max_depth() -> u32 {
    rules().max_depth
}

/// CLI-oriented human spelling of the byte default (`50M`), derived from the
/// contract value so the flag default and the numeric value cannot drift.
pub(crate) fn export_default_max_bytes_text() -> String {
    human_size(rules().max_bytes)
}

fn human_size(bytes: u64) -> String {
    const KIB: u64 = 1024;
    if bytes.is_multiple_of(KIB * KIB) {
        format!("{}M", bytes / (KIB * KIB))
    } else if bytes.is_multiple_of(KIB) {
        format!("{}K", bytes / KIB)
    } else {
        bytes.to_string()
    }
}

pub(crate) fn highlight_skip_chars() -> usize {
    rules().highlight_skip_chars
}
pub(crate) fn copy_feedback_ms() -> u64 {
    rules().copy_feedback_ms
}
pub(crate) fn query_internal_marker() -> &'static str {
    rules().internal_marker.as_str()
}
pub(crate) fn shell_excluded_markers() -> &'static [String] {
    rules().shell_excluded_markers.as_slice()
}

/// Exportable document classification driven by `docExtensions`.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(crate) enum ExportDocKind {
    Markdown,
    Html,
}

pub(crate) fn export_doc_kind(path: &Path) -> Option<ExportDocKind> {
    let ext = path
        .extension()
        .and_then(|value| value.to_str())?
        .to_ascii_lowercase();
    let rules = rules();
    if rules
        .markdown_extensions
        .iter()
        .any(|candidate| candidate.eq_ignore_ascii_case(&ext))
    {
        Some(ExportDocKind::Markdown)
    } else if rules
        .html_extensions
        .iter()
        .any(|candidate| candidate.eq_ignore_ascii_case(&ext))
    {
        Some(ExportDocKind::Html)
    } else {
        None
    }
}

/// True when the file name has an exportable Markdown document extension.
pub(crate) fn is_markdown_doc_name(name: &str) -> bool {
    Path::new(name)
        .extension()
        .and_then(|value| value.to_str())
        .is_some_and(|ext| {
            rules()
                .markdown_extensions
                .iter()
                .any(|candidate| candidate.eq_ignore_ascii_case(ext))
        })
}

/// Strip an exportable Markdown document extension from a file name.
/// Returns None when the name is not a Markdown document (caller keeps name).
pub(crate) fn markdown_extension_stem(name: &str) -> Option<&str> {
    let (stem, ext) = name.rsplit_once('.')?;
    if rules()
        .markdown_extensions
        .iter()
        .any(|candidate| candidate.eq_ignore_ascii_case(ext))
    {
        Some(stem)
    } else {
        None
    }
}
