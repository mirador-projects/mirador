//! Offline package zip assembly and public build entry points.

use crate::core::cancel::{CancelToken, cancelled_error, copy_with_cancel};
use std::collections::BTreeMap;
use std::io::Write;
use std::path::Path;

use crate::domain::offline::plan::{
    PackagePlan, build_page_entries, collect_package_sources, package_path_map, safe_file,
};

pub struct BuiltPackage {
    pub temp: tempfile::TempPath,
    pub size: u64,
    pub files: usize,
}

/// Write the collected entries and raw assets into a temporary zip.
fn write_package_zip(
    root: &Path,
    root_canon: &Path,
    plan: &PackagePlan,
    page_entries: BTreeMap<String, Vec<u8>>,
    cancel: &CancelToken,
) -> std::io::Result<BuiltPackage> {
    if cancel.is_cancelled() {
        return Err(cancelled_error());
    }
    let mut temp = tempfile::Builder::new()
        .prefix("mirador-offline-")
        .suffix(".zip")
        .tempfile()?;
    let mut files_count = 0usize;
    {
        let mut writer = zip::ZipWriter::new(temp.as_file_mut());
        let file_options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated)
            .unix_permissions(0o644);
        for (name, bytes) in &page_entries {
            if cancel.is_cancelled() {
                return Err(cancelled_error());
            }
            writer
                .start_file(name, file_options)
                .map_err(|e| std::io::Error::other(e.to_string()))?;
            writer.write_all(bytes)?;
            files_count += 1;
        }
        for rel in &plan.assets {
            if cancel.is_cancelled() {
                return Err(cancelled_error());
            }
            let target = plan.map.get(rel).cloned().unwrap_or_else(|| rel.clone());
            // Rewritten CSS assets already live in page_entries under their
            // mapped target; never write or count them a second time.
            if rel.to_ascii_lowercase().ends_with(".css") && page_entries.contains_key(&target) {
                continue;
            }
            let Some(path) = safe_file(root, root_canon, rel) else {
                continue;
            };
            let Ok(mut file) = std::fs::File::open(path) else {
                continue;
            };
            writer
                .start_file(&target, file_options)
                .map_err(|e| std::io::Error::other(e.to_string()))?;
            copy_with_cancel(&mut file, &mut writer, cancel)?;
            files_count += 1;
        }
        if cancel.is_cancelled() {
            return Err(cancelled_error());
        }
        writer
            .finish()
            .map_err(|e| std::io::Error::other(e.to_string()))?;
    }
    temp.as_file_mut().flush()?;
    let size = temp.as_file().metadata()?.len();
    let temp = temp.into_temp_path();
    Ok(BuiltPackage {
        temp,
        size,
        files: files_count,
    })
}

pub fn build_zip(
    root: &Path,
    entry_rel: &str,
    _style: &str,
    theme: &str,
    palette: &str,
) -> std::io::Result<BuiltPackage> {
    build_zip_with_cancel(root, entry_rel, _style, theme, palette, &CancelToken::new())
}

/// Build an offline package, stopping at entry/chunk boundaries when the
/// client disconnects. Partial temp files are removed by the dropped TempPath.
pub(crate) fn build_zip_with_cancel(
    root: &Path,
    entry_rel: &str,
    _style: &str,
    theme: &str,
    palette: &str,
    cancel: &CancelToken,
) -> std::io::Result<BuiltPackage> {
    if cancel.is_cancelled() {
        return Err(cancelled_error());
    }
    let root_canon = root.canonicalize().unwrap_or_else(|_| root.to_path_buf());
    let entry_rel = entry_rel.trim_start_matches('/').to_string();
    let (docs, assets, needs_italic, needs_mono) =
        collect_package_sources(root, &root_canon, &entry_rel, cancel)?;
    if cancel.is_cancelled() {
        return Err(cancelled_error());
    }
    let map = package_path_map(&docs, &assets, &entry_rel);
    let plan = PackagePlan {
        docs,
        assets,
        map,
        needs_italic,
        needs_mono,
    };
    let page_entries = build_page_entries(root, &root_canon, &plan, theme, palette, cancel)?;
    if cancel.is_cancelled() {
        return Err(cancelled_error());
    }
    write_package_zip(root, &root_canon, &plan, page_entries, cancel)
}
