//! Uploaded formatter tool files: content-addressed paths and atomic writes.

use std::collections::HashSet;
use std::path::{Path, PathBuf};

pub(crate) fn uploaded_tool_path(base_dir: &Path, command: &str, bytes: &[u8]) -> PathBuf {
    let digest = {
        use sha2::{Digest, Sha256};
        let hash = Sha256::digest(bytes);
        let mut out = String::with_capacity(24);
        for byte in hash.iter().take(6) {
            out.push_str(&format!("{byte:02x}"));
        }
        out
    };
    let file_name = if cfg!(windows) {
        format!("{command}-{digest}.exe")
    } else {
        format!("{command}-{digest}")
    };
    base_dir.join("tools").join(file_name)
}

pub(crate) fn save_uploaded_tool(
    base_dir: &Path,
    command: &str,
    bytes: &[u8],
) -> Result<PathBuf, String> {
    use std::io::Write;
    let tools_dir = base_dir.join("tools");
    std::fs::create_dir_all(&tools_dir)
        .map_err(|error| format!("无法创建工具目录 {}：{error}", tools_dir.display()))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&tools_dir, std::fs::Permissions::from_mode(0o755));
    }
    let target = uploaded_tool_path(base_dir, command, bytes);
    let temp = tools_dir.join(format!(".{command}.tmp"));
    // Drop a stale temp left by a crashed earlier save before writing.
    let _ = std::fs::remove_file(&temp);
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o755);
    }
    let mut file = options
        .open(&temp)
        .map_err(|error| format!("无法写入上传工具 {}：{error}", temp.display()))?;
    file.write_all(bytes)
        .map_err(|error| format!("无法写入上传工具 {}：{error}", temp.display()))?;
    drop(file);
    if std::fs::rename(&temp, &target).is_err() {
        let _ = std::fs::remove_file(&target);
        if std::fs::rename(&temp, &target).is_err() {
            std::fs::write(&target, bytes)
                .map_err(|error| format!("无法保存上传工具 {}：{error}", target.display()))?;
            let _ = std::fs::remove_file(&temp);
        }
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&target, std::fs::Permissions::from_mode(0o755));
    }
    Ok(target)
}

/// True when `name` is a content-addressed uploaded tool file
/// (`<command>-<12 hex>[.exe]`). Temporary dot files and user-placed files do
/// not match and are never garbage-collected.
pub(crate) fn is_managed_tool_file(name: &str) -> bool {
    let stem = name.strip_suffix(".exe").unwrap_or(name);
    let Some((command, digest)) = stem.rsplit_once('-') else {
        return false;
    };
    if !crate::domain::plugin::discovery::is_supported_system_tool(command) {
        return false;
    }
    digest.len() == 12 && digest.chars().all(|ch| ch.is_ascii_hexdigit())
}

/// Remove uploaded tool files that are no longer referenced by the committed
/// formatter paths. Only content-addressed managed files are touched; `.tmp`
/// leftovers and files the user placed under `tools/` stay untouched.
pub(crate) fn prune_unused_tools(
    base_dir: &Path,
    formatter_paths: &std::collections::BTreeMap<String, String>,
) {
    let tools_dir = base_dir.join("tools");
    let Ok(entries) = std::fs::read_dir(&tools_dir) else {
        return;
    };
    let referenced: HashSet<String> = formatter_paths
        .values()
        .filter_map(|path| Path::new(path).file_name())
        .map(|name| name.to_string_lossy().to_string())
        .collect();
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if !is_managed_tool_file(&name) || referenced.contains(&name) {
            continue;
        }
        let _ = std::fs::remove_file(entry.path());
    }
}
