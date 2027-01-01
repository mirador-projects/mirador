//! Offline package planning: document classification, safe containment,
//! resource collection, package path mapping and page entry construction.

use crate::core::assets::{APP_CSS, HIGHLIGHT_CSS, HIGHLIGHT_JS, MARKDOWN_CSS};
use crate::core::cancel::{CancelToken, cancelled_error};
use crate::core::encoding;
use crate::core::html_escape::escape_html;
use crate::core::path_policy::{is_contained, normalize_rel};
use crate::domain::render::render_markdown_with_sourcepos;
use std::collections::{BTreeMap, BTreeSet, VecDeque};
use std::path::{Path, PathBuf};

use crate::domain::offline::html::normalize_html_charset;
use crate::domain::offline::refs::{
    decode_html_entities, extract_css_refs, extract_html_refs, extract_markdown_refs,
    package_link_target,
};
use crate::domain::offline::rewrite::{encode_url_segment, rewrite_css_text, rewrite_html_text};
use crate::domain::offline::template::{
    OFFLINE_EXTRA_CSS, offline_fonts_css, offline_page_html, strip_font_faces,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum DocKind {
    Markdown,
    Html,
    Dir,
}

pub(crate) fn doc_kind(rel: &str) -> Option<DocKind> {
    match crate::core::export_rules::export_doc_kind(Path::new(rel)) {
        Some(crate::core::export_rules::ExportDocKind::Markdown) => Some(DocKind::Markdown),
        Some(crate::core::export_rules::ExportDocKind::Html) => Some(DocKind::Html),
        None => None,
    }
}

pub(crate) fn read_decoded(path: &Path) -> Option<String> {
    let bytes = std::fs::read(path).ok()?;
    let decoded = encoding::decode(&bytes, true)?;
    Some(decoded.text)
}

pub(crate) fn safe_file(root: &Path, root_canon: &Path, rel: &str) -> Option<PathBuf> {
    safe_canonical(root, root_canon, rel).filter(|path| path.is_file())
}

pub(crate) fn safe_dir(root: &Path, root_canon: &Path, rel: &str) -> Option<PathBuf> {
    safe_canonical(root, root_canon, rel).filter(|path| path.is_dir())
}

/// Lexically validate `rel`, canonicalize it under `root` and require it to
/// stay inside `root_canon`; callers then narrow to file or directory.
pub(crate) fn safe_canonical(root: &Path, root_canon: &Path, rel: &str) -> Option<PathBuf> {
    normalize_rel(rel).ok()?;
    let canon = root.join(rel).canonicalize().ok()?;
    is_contained(&canon, root_canon).then_some(canon)
}

pub(crate) fn markdown_page_path(rel: &str, entry_rel: &str) -> String {
    if rel == entry_rel {
        "index.html".to_string()
    } else {
        format!("{rel}.html")
    }
}

pub(crate) fn package_path(rel: &str, kind: Option<DocKind>, entry_rel: &str) -> String {
    match kind {
        Some(DocKind::Markdown) => markdown_page_path(rel, entry_rel),
        Some(DocKind::Dir) => format!("{rel}/index.html"),
        _ => rel.to_string(),
    }
}

pub(crate) fn unique_package_path(candidate: String, used: &mut BTreeSet<String>) -> String {
    if used.insert(candidate.clone()) {
        return candidate;
    }
    let slash = candidate.rfind('/').map(|index| index + 1).unwrap_or(0);
    let dot = candidate[slash..].rfind('.').map(|index| slash + index);
    let (stem, ext) = match dot {
        Some(index) if index > slash => (&candidate[..index], &candidate[index..]),
        _ => (candidate.as_str(), ""),
    };
    let mut counter = 1usize;
    loop {
        let next = format!("{stem}.{counter}{ext}");
        if used.insert(next.clone()) {
            return next;
        }
        counter += 1;
    }
}

/// Build a simple semantic directory listing reused by offline export pages
/// and link discovery.
pub(crate) fn dir_listing_html(root: &Path, root_canon: &Path, rel: &str) -> Option<String> {
    let dir = safe_dir(root, root_canon, rel)?;
    let mut entries: Vec<(bool, String)> = Vec::new();
    for entry in std::fs::read_dir(dir).ok()?.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        let is_dir = entry.file_type().map(|kind| kind.is_dir()).unwrap_or(false);
        if is_dir && matches!(name.as_str(), "node_modules" | "target") {
            continue;
        }
        entries.push((is_dir, name));
    }
    entries.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
    let name = rel.rsplit('/').next().unwrap_or(rel);
    let mut html = format!("<h1>{}/</h1>", escape_html(name));
    if entries.is_empty() {
        html.push_str("<p>这个目录是空的。</p>");
        return Some(html);
    }
    html.push_str("<ul>");
    let rel_encoded = rel
        .split('/')
        .map(encode_url_segment)
        .collect::<Vec<_>>()
        .join("/");
    for (is_dir, entry) in entries {
        let suffix = if is_dir { "/" } else { "" };
        let href = format!("/{rel_encoded}/{}{suffix}", encode_url_segment(&entry));
        html.push_str(&format!(
            "<li><a href=\"{}\">{}{}</a></li>",
            escape_html(&href),
            escape_html(&entry),
            suffix
        ));
    }
    html.push_str("</ul>");
    Some(html)
}

/// Build the complete zip package. `entry_rel` is the Markdown document
/// currently open in the browser.
/// Collected package contents: documents to render, assets to copy and the
/// package path for every source file.
pub(crate) struct PackagePlan {
    pub(crate) docs: Vec<(String, DocKind)>,
    pub(crate) assets: BTreeSet<String>,
    pub(crate) map: BTreeMap<String, String>,
    pub(crate) needs_italic: bool,
    pub(crate) needs_mono: bool,
}

type PackageSources = (Vec<(String, DocKind)>, BTreeSet<String>, bool, bool);

/// Walk the entry document's link graph, collecting in-root documents and
/// assets, and note which font styles are needed.
pub(crate) fn collect_package_sources(
    root: &Path,
    root_canon: &Path,
    entry_rel: &str,
    cancel: &CancelToken,
) -> std::io::Result<PackageSources> {
    let mut docs: Vec<(String, DocKind)> = Vec::new();
    let mut assets: BTreeSet<String> = BTreeSet::new();
    let mut seen_docs: BTreeSet<String> = BTreeSet::new();
    let mut seen_assets: BTreeSet<String> = BTreeSet::new();
    let mut needs_italic = false;
    let mut needs_mono = false;
    let mut queue: VecDeque<(String, DocKind)> = VecDeque::new();
    if let Some(kind) = doc_kind(entry_rel)
        && kind == DocKind::Markdown
    {
        queue.push_back((entry_rel.to_string(), kind));
        seen_docs.insert(entry_rel.to_string());
    }
    while let Some((rel, kind)) = queue.pop_front() {
        if cancel.is_cancelled() {
            return Err(cancelled_error());
        }
        docs.push((rel.clone(), kind));
        let text = match kind {
            DocKind::Markdown => {
                let Some(path) = safe_file(root, root_canon, &rel) else {
                    continue;
                };
                match read_decoded(&path) {
                    Some(source) => render_markdown_with_sourcepos(&source, &rel),
                    None => continue,
                }
            }
            DocKind::Html => {
                let Some(path) = safe_file(root, root_canon, &rel) else {
                    continue;
                };
                read_decoded(&path).unwrap_or_default()
            }
            DocKind::Dir => match dir_listing_html(root, root_canon, &rel) {
                Some(html) => html,
                None => continue,
            },
        };
        let lower = text.to_ascii_lowercase();
        needs_italic |= lower.contains("<em")
            || lower.contains("<i>")
            || lower.contains("<i ")
            || lower.contains("<cite")
            || lower.contains("<var")
            || lower.contains("<dfn");
        needs_mono |= lower.contains("<code")
            || lower.contains("<pre")
            || lower.contains("<kbd")
            || lower.contains("<samp");
        let refs = if kind == DocKind::Markdown {
            extract_markdown_refs(&text)
        } else {
            extract_html_refs(&text)
        };
        for raw in refs {
            if cancel.is_cancelled() {
                return Err(cancelled_error());
            }
            let raw = decode_html_entities(&raw);
            let Some(target) = package_link_target(&rel, &raw) else {
                continue;
            };
            if let Some(target_path) = safe_file(root, root_canon, &target) {
                match doc_kind(&target) {
                    Some(target_kind) => {
                        if seen_docs.insert(target.clone()) {
                            queue.push_back((target.clone(), target_kind));
                        }
                    }
                    None => {
                        if seen_assets.insert(target.clone()) {
                            assets.insert(target.clone());
                            if target.to_ascii_lowercase().ends_with(".css")
                                && let Some(css) = read_decoded(&target_path)
                            {
                                for css_raw in extract_css_refs(&css) {
                                    let Some(css_target) = package_link_target(&target, &css_raw)
                                    else {
                                        continue;
                                    };
                                    if safe_file(root, root_canon, &css_target).is_some()
                                        && doc_kind(&css_target).is_none()
                                        && seen_assets.insert(css_target.clone())
                                    {
                                        assets.insert(css_target);
                                    }
                                }
                            }
                        }
                    }
                }
            } else if safe_dir(root, root_canon, &target).is_some()
                && seen_docs.insert(target.clone())
            {
                queue.push_back((target.clone(), DocKind::Dir));
            }
        }
    }
    Ok((docs, assets, needs_italic, needs_mono))
}

/// Assign every document and asset a collision-free package path.
pub(crate) fn package_path_map(
    docs: &[(String, DocKind)],
    assets: &BTreeSet<String>,
    entry_rel: &str,
) -> BTreeMap<String, String> {
    let mut used_paths: BTreeSet<String> = BTreeSet::new();
    used_paths.insert("_mirador/offline.css".to_string());
    used_paths.insert("_mirador/highlight.min.js".to_string());
    let mut map: BTreeMap<String, String> = BTreeMap::new();
    for (rel, kind) in docs {
        let candidate = package_path(rel, Some(*kind), entry_rel);
        let target = unique_package_path(candidate, &mut used_paths);
        map.insert(rel.clone(), target);
    }
    for rel in assets {
        let candidate = rel.clone();
        let target = unique_package_path(candidate, &mut used_paths);
        map.insert(rel.clone(), target);
    }
    map
}

/// Render every document and rewrite every CSS asset into its final bytes.
pub(crate) fn build_page_entries(
    root: &Path,
    root_canon: &Path,
    plan: &PackagePlan,
    theme: &str,
    palette: &str,
    cancel: &CancelToken,
) -> std::io::Result<BTreeMap<String, Vec<u8>>> {
    let mut page_entries: BTreeMap<String, Vec<u8>> = BTreeMap::new();
    // Cascade order matches the online document head (markdown.css → highlight.css →
    // app.css) and the single-file export; offline-only overrides stay last.
    let css = format!(
        "{}
{}
{}
{}
{}",
        offline_fonts_css(plan.needs_italic, plan.needs_mono),
        MARKDOWN_CSS,
        HIGHLIGHT_CSS,
        strip_font_faces(APP_CSS),
        OFFLINE_EXTRA_CSS
    );
    page_entries.insert("_mirador/offline.css".to_string(), css.into_bytes());
    page_entries.insert(
        "_mirador/highlight.min.js".to_string(),
        HIGHLIGHT_JS.to_vec(),
    );

    let normalized_theme = crate::core::theme::normalize_export_theme(theme);
    let normalized_palette = crate::core::theme::normalize_palette(palette);

    for (rel, kind) in &plan.docs {
        if cancel.is_cancelled() {
            return Err(cancelled_error());
        }
        let pkg_path = plan.map.get(rel).cloned().unwrap_or_else(|| rel.clone());
        match kind {
            DocKind::Markdown => {
                let Some(path) = safe_file(root, root_canon, rel) else {
                    continue;
                };
                let Some(source) = read_decoded(&path) else {
                    continue;
                };
                let rendered = render_markdown_with_sourcepos(&source, rel);
                let rewritten = rewrite_html_text(&rendered, rel, &pkg_path, &plan.map);
                let depth = pkg_path.matches('/').count();
                let prefix = "../".repeat(depth);
                let title = Path::new(rel)
                    .file_name()
                    .and_then(|name| name.to_str())
                    .unwrap_or("document");
                let title = escape_html(title);
                let page = offline_page_html(
                    &title,
                    &prefix,
                    &rewritten,
                    normalized_theme,
                    normalized_palette,
                );
                page_entries.insert(pkg_path, page.into_bytes());
            }
            DocKind::Html => {
                let Some(path) = safe_file(root, root_canon, rel) else {
                    continue;
                };
                let Some(text) = read_decoded(&path) else {
                    continue;
                };
                let rewritten = rewrite_html_text(&text, rel, &pkg_path, &plan.map);
                let rewritten = normalize_html_charset(&rewritten);
                page_entries.insert(pkg_path, rewritten.into_bytes());
            }
            DocKind::Dir => {
                let Some(listing) = dir_listing_html(root, root_canon, rel) else {
                    continue;
                };
                let rewritten = rewrite_html_text(&listing, rel, &pkg_path, &plan.map);
                let depth = pkg_path.matches('/').count();
                let prefix = "../".repeat(depth);
                let title = rel.rsplit('/').next().unwrap_or("目录");
                let title = escape_html(title);
                let page = offline_page_html(
                    &title,
                    &prefix,
                    &rewritten,
                    normalized_theme,
                    normalized_palette,
                );
                page_entries.insert(pkg_path, page.into_bytes());
            }
        }
    }

    for rel in &plan.assets {
        if cancel.is_cancelled() {
            return Err(cancelled_error());
        }
        let Some(path) = safe_file(root, root_canon, rel) else {
            continue;
        };
        if rel.to_ascii_lowercase().ends_with(".css") {
            let Some(text) = read_decoded(&path) else {
                continue;
            };
            let target = plan.map.get(rel).cloned().unwrap_or_else(|| rel.clone());
            let rewritten = rewrite_css_text(&text, rel, &target, &plan.map);
            page_entries.insert(target, rewritten.into_bytes());
        }
    }
    Ok(page_entries)
}
