use std::collections::HashMap;
use std::path::{Path, PathBuf};

use crate::fsutil;
use crate::limits::{
    TEXT_ARCHIVE_CACHE_BYTES, TEXT_ARCHIVE_MAX_BYTES, TEXT_ARCHIVE_MAX_ENTRY_BYTES,
    TEXT_ARCHIVE_MAX_EXTRACTED_BYTES, TEXT_FOLDER_ZIP_MAX_BYTES, TEXT_FORMAT_MAX_OUTPUT_BYTES,
};
use crate::roots::RootSet;
use crate::settings::StoredSettings;

use super::super::AppState;
use super::super::addr::format_addr;
use super::super::tls::load_tls;
use super::roots::{SettingsFormError, roots_from_form};

pub(super) fn form_checkbox(form: &HashMap<String, String>, name: &str) -> bool {
    form.get(name)
        .is_some_and(|value| matches!(value.as_str(), "on" | "1" | "true"))
}

pub(crate) fn split_size_display(raw: &str) -> (String, String) {
    let text = raw.trim();
    if text == "0" {
        return ("0".to_string(), "B".to_string());
    }
    let upper = text.to_ascii_uppercase();
    for unit in ["K", "M", "G"] {
        if let Some(number) = upper.strip_suffix(unit) {
            let original_number = &text[..number.len()];
            if !original_number.is_empty() && original_number.chars().all(|ch| ch.is_ascii_digit())
            {
                return (original_number.to_string(), unit.to_string());
            }
        }
    }
    (text.to_string(), "B".to_string())
}

pub(super) fn form_size_value(
    form: &HashMap<String, String>,
    field: &str,
    flag: &str,
    missing_default: Option<&str>,
) -> Result<String, String> {
    form_size_value_field(form, field, flag, missing_default).map_err(|error| error.message)
}

/// Field-aware size parsing for the run-unit form: every parse/format failure
/// points at the visible `{field}_value` input instead of relying on a
/// message lookup. The shared `form_size_value` wrapper keeps its string
/// result for callers outside this form (the global page).
fn form_size_value_field(
    form: &HashMap<String, String>,
    field: &str,
    flag: &str,
    missing_default: Option<&str>,
) -> Result<String, SettingsFormError> {
    let value_field = format!("{field}_value");
    let fail = |message: String| SettingsFormError::field(message, value_field.clone());
    if let Some(raw_value) = form.get(&format!("{field}_value")) {
        let number = raw_value.trim();
        if number.is_empty() {
            return Err(fail(format!("{flag} 不能为空")));
        }
        if !number.chars().all(|ch| ch.is_ascii_digit()) {
            return Err(fail(format!("{flag} 必须是 0 或正整数")));
        }
        let unit = form
            .get(&format!("{field}_unit"))
            .map(|value| value.trim().to_ascii_uppercase())
            .unwrap_or_else(|| "B".to_string());
        if !matches!(unit.as_str(), "B" | "K" | "M" | "G") {
            return Err(fail(format!("{flag} 单位必须是 B/K/M/G")));
        }
        let combined = if number == "0" {
            "0".to_string()
        } else if unit == "B" {
            number.to_string()
        } else {
            format!("{number}{unit}")
        };
        crate::limits::parse_size_for(&combined, flag).map_err(|err| fail(err.to_string()))?;
        Ok(combined)
    } else if form.contains_key(field) {
        let raw = form.get(field).map(|value| value.trim()).unwrap_or("");
        crate::limits::parse_size_for(raw, flag).map_err(|err| fail(err.to_string()))?;
        Ok(raw.to_string())
    } else if let Some(default) = missing_default {
        // Older/partial forms predate the resource-limit fields. Keep them
        // loadable by falling back to the built-in default; an explicitly
        // empty or malformed value is still rejected.
        Ok(default.to_string())
    } else {
        Err(fail(format!("{flag} 不能为空")))
    }
}

pub(super) struct LimitFields {
    archive_max_bytes: String,
    archive_max_extracted_bytes: String,
    archive_max_entries: usize,
    archive_max_entry_bytes: String,
    archive_cache_bytes: String,
    folder_zip_max_bytes: String,
    format_max_output_bytes: String,
    format_max_concurrency: usize,
    max_connections: u32,
    connection_read_timeout_secs: u32,
    archive_extract_concurrency: u32,
    search_concurrency: u32,
    package_concurrency: u32,
    task_queue_limit: u32,
    task_wait_timeout_secs: u32,
}

/// Parse the `资源限制` form group. Missing fields fall back to defaults so a
/// partial form remains compatible; explicit zero/out-of-range values fail.
pub(super) fn resource_limits_from_form(
    form: &HashMap<String, String>,
) -> Result<LimitFields, SettingsFormError> {
    let default_limits = crate::limits::Limits::default();
    let size = |field: &str, flag: &str, default: &str| -> Result<String, SettingsFormError> {
        form_size_value_field(form, field, flag, Some(default))
    };
    let count = |name: &str, label: &str, default: usize| -> Result<usize, SettingsFormError> {
        match form.get(name).map(|value| value.trim()) {
            None => Ok(default),
            Some("") => Err(SettingsFormError::field(format!("{label}不能为空"), name)),
            Some(raw) => raw
                .parse::<usize>()
                .map_err(|_| SettingsFormError::field(format!("{label}必须是正整数"), name)),
        }
    };
    // Connection/task limits: positive integer fields reject 0; queue/wait
    // allow 0 (no queue / no wait). The only upper bound is the u32 storage
    // maximum; there are no arbitrary small upper caps.
    let numeric = |name: &str,
                   label: &str,
                   default: u32,
                   allow_zero: bool,
                   seconds: bool|
     -> Result<u32, SettingsFormError> {
        let suffix = if seconds { "（秒）" } else { "" };
        let min = if allow_zero { 0 } else { 1 };
        let range_message = format!("{label}必须是 {min}–4294967295 的整数{suffix}");
        match form.get(name).map(|value| value.trim()) {
            None => Ok(default),
            Some("") => Err(SettingsFormError::field(format!("{label}不能为空"), name)),
            Some(raw) => {
                let parsed = raw
                    .bytes()
                    .all(|byte| byte.is_ascii_digit())
                    .then(|| raw.parse::<u32>().ok())
                    .flatten();
                match parsed {
                    Some(value) if value > 0 || allow_zero => Ok(value),
                    _ => Err(SettingsFormError::field(range_message, name)),
                }
            }
        }
    };
    let traffic = default_limits.traffic;
    Ok(LimitFields {
        archive_max_bytes: size(
            "archive_max_bytes",
            "--archive-max-bytes",
            TEXT_ARCHIVE_MAX_BYTES,
        )?,
        archive_max_extracted_bytes: size(
            "archive_max_extracted_bytes",
            "--archive-max-extracted-bytes",
            TEXT_ARCHIVE_MAX_EXTRACTED_BYTES,
        )?,
        archive_max_entries: count(
            "archive_max_entries",
            "压缩包最多条目数",
            default_limits.archive.max_entries,
        )?,
        archive_max_entry_bytes: size(
            "archive_max_entry_bytes",
            "--archive-max-entry-bytes",
            TEXT_ARCHIVE_MAX_ENTRY_BYTES,
        )?,
        archive_cache_bytes: size(
            "archive_cache_bytes",
            "--archive-cache-bytes",
            TEXT_ARCHIVE_CACHE_BYTES,
        )?,
        folder_zip_max_bytes: size(
            "folder_zip_max_bytes",
            "--folder-zip-max-bytes",
            TEXT_FOLDER_ZIP_MAX_BYTES,
        )?,
        format_max_output_bytes: size(
            "format_max_output_bytes",
            "--format-max-output-bytes",
            TEXT_FORMAT_MAX_OUTPUT_BYTES,
        )?,
        format_max_concurrency: count(
            "format_max_concurrency",
            "格式化并发数",
            default_limits.format.max_concurrency,
        )?,
        max_connections: numeric(
            "max_connections",
            "最大连接数",
            traffic.connections.max_connections,
            false,
            false,
        )?,
        connection_read_timeout_secs: numeric(
            "connection_read_timeout_secs",
            "连接读超时",
            traffic.connections.read_timeout_secs,
            false,
            true,
        )?,
        archive_extract_concurrency: numeric(
            "archive_extract_concurrency",
            "压缩包解压并发",
            traffic.tasks.archive_extract_concurrency,
            false,
            false,
        )?,
        search_concurrency: numeric(
            "search_concurrency",
            "搜索并发",
            traffic.tasks.search_concurrency,
            false,
            false,
        )?,
        package_concurrency: numeric(
            "package_concurrency",
            "打包与离线导出并发",
            traffic.tasks.package_concurrency,
            false,
            false,
        )?,
        task_queue_limit: numeric(
            "task_queue_limit",
            "重任务等待队列",
            traffic.tasks.queue_limit,
            true,
            false,
        )?,
        task_wait_timeout_secs: numeric(
            "task_wait_timeout_secs",
            "最长排队等待",
            traffic.tasks.wait_timeout_secs,
            true,
            true,
        )?,
    })
}

/// Parsed run-unit settings: the persisted profile plus the already validated
/// root set, so save-only does not canonicalize the roots a second time.
pub(crate) struct ParsedSettings {
    pub(crate) stored: StoredSettings,
    pub(crate) roots: RootSet,
}

pub(crate) fn settings_from_form(
    form: &HashMap<String, String>,
) -> Result<ParsedSettings, SettingsFormError> {
    let text = |name: &str| {
        form.get(name)
            .map(|value| value.trim().to_string())
            .unwrap_or_default()
    };
    let host = text("host");
    if host.is_empty() || host.chars().any(char::is_whitespace) {
        return Err(SettingsFormError::field(
            "监听地址不能为空，也不能包含空白字符",
            "host",
        ));
    }
    let port: u16 = text("port")
        .parse()
        .ok()
        .filter(|port| *port > 0)
        .ok_or_else(|| SettingsFormError::field(crate::cli::RUN_PORT_RANGE_MESSAGE, "port"))?;
    let roots = roots_from_form(form)?;
    let max_preview = form_size_value_field(form, "max_preview", "--max-preview", None)?;
    let export_max_bytes =
        form_size_value_field(form, "export_max_bytes", "--export-max-bytes", None)?;
    let export_max_pages: u32 = text("export_max_pages")
        .parse()
        .map_err(|_| SettingsFormError::field("导出最大页数必须是整数", "export_max_pages"))?;
    let export_max_depth: u32 = text("export_max_depth")
        .parse()
        .map_err(|_| SettingsFormError::field("导出最大深度必须是整数", "export_max_depth"))?;
    let limits = resource_limits_from_form(form)?;
    let archive_max_depth = match form.get("archive_max_depth") {
        Some(raw) => {
            let value: u32 = raw.trim().parse().map_err(|_| {
                SettingsFormError::field("压缩包最大嵌套深度必须是 1–5 的整数", "archive_max_depth")
            })?;
            if !(1..=5).contains(&value) {
                return Err(SettingsFormError::field(
                    "压缩包最大嵌套深度必须是 1–5 的整数",
                    "archive_max_depth",
                ));
            }
            value
        }
        // Older form payloads that predate the field keep the built-in default.
        None => crate::cli::DEFAULT_ARCHIVE_MAX_DEPTH,
    };
    let stored = StoredSettings {
        host: Some(host),
        port: Some(port),
        plugins: Default::default(),
        roots: Some(roots.map),
        max_preview: Some(max_preview),
        export_max_bytes: Some(export_max_bytes),
        export_max_pages: Some(export_max_pages),
        export_max_depth: Some(export_max_depth),
        archive_max_bytes: Some(limits.archive_max_bytes),
        archive_max_extracted_bytes: Some(limits.archive_max_extracted_bytes),
        archive_max_entries: Some(limits.archive_max_entries),
        archive_max_entry_bytes: Some(limits.archive_max_entry_bytes),
        archive_cache_bytes: Some(limits.archive_cache_bytes),
        folder_zip_max_bytes: Some(limits.folder_zip_max_bytes),
        format_max_output_bytes: Some(limits.format_max_output_bytes),
        format_max_concurrency: Some(limits.format_max_concurrency),
        max_connections: Some(limits.max_connections),
        connection_read_timeout_secs: Some(limits.connection_read_timeout_secs),
        archive_extract_concurrency: Some(limits.archive_extract_concurrency),
        search_concurrency: Some(limits.search_concurrency),
        package_concurrency: Some(limits.package_concurrency),
        task_queue_limit: Some(limits.task_queue_limit),
        task_wait_timeout_secs: Some(limits.task_wait_timeout_secs),
        archive_max_depth: Some(archive_max_depth),
        tls_cert: None,
        tls_key: None,
        verbose: Some(form_checkbox(form, "verbose")),
    };
    if let Err(message) = stored.limits() {
        let field = limits_error_field(&stored);
        return Err(match field {
            Some(field) => SettingsFormError::field(message, field),
            None => SettingsFormError::plain(message),
        });
    }
    Ok(ParsedSettings {
        stored,
        roots: roots.set,
    })
}

/// Map the cross-field limit errors produced by [`StoredSettings::limits`]
/// back to the visible input that caused them. The order mirrors
/// `Limits::validate` so the field matches the first error message. Parse
/// failures never reach here: each field is parsed and field-tagged before
/// this check.
fn limits_error_field(stored: &StoredSettings) -> Option<&'static str> {
    let is_zero = |raw: Option<&str>, flag: &str| -> bool {
        raw.and_then(|raw| crate::limits::parse_size_for(raw, flag).ok()) == Some(0)
    };
    if is_zero(stored.archive_max_bytes.as_deref(), "--archive-max-bytes") {
        return Some("archive_max_bytes_value");
    }
    if is_zero(
        stored.archive_max_extracted_bytes.as_deref(),
        "--archive-max-extracted-bytes",
    ) {
        return Some("archive_max_extracted_bytes_value");
    }
    if stored.archive_max_entries == Some(0) {
        return Some("archive_max_entries");
    }
    if is_zero(
        stored.archive_max_entry_bytes.as_deref(),
        "--archive-max-entry-bytes",
    ) {
        return Some("archive_max_entry_bytes_value");
    }
    if is_zero(
        stored.archive_cache_bytes.as_deref(),
        "--archive-cache-bytes",
    ) {
        return Some("archive_cache_bytes_value");
    }
    if is_zero(
        stored.folder_zip_max_bytes.as_deref(),
        "--folder-zip-max-bytes",
    ) {
        return Some("folder_zip_max_bytes_value");
    }
    if is_zero(
        stored.format_max_output_bytes.as_deref(),
        "--format-max-output-bytes",
    ) {
        return Some("format_max_output_bytes_value");
    }
    if stored
        .format_max_concurrency
        .is_some_and(|value| value == 0 || value > crate::limits::MAX_FORMAT_CONCURRENCY)
    {
        return Some("format_max_concurrency");
    }
    None
}

pub(super) async fn validate_listen_preflight(
    state: &AppState,
    running_main_port: Option<u16>,
    stored: &StoredSettings,
) -> Result<(), SettingsFormError> {
    let host = stored.host.as_deref().unwrap_or("127.0.0.1");
    // The unified settings process is not bound to a fixed launch record; the
    // current live port comes from the request-time live check, with the
    // in-process test harness's `state.main_port` kept as a fallback.
    let current_port = running_main_port.or(state.main_port);
    let port = stored.port.unwrap_or(current_port.unwrap_or(8000));
    if port == 0 {
        return Err(SettingsFormError::field(
            crate::cli::RUN_PORT_RANGE_MESSAGE,
            "port",
        ));
    }
    if tokio::net::lookup_host((host, port)).await.is_err() {
        return Err(SettingsFormError::field(
            format!("监听地址无法解析：{host}"),
            "host",
        ));
    }
    if current_port != Some(port) {
        match tokio::net::TcpListener::bind(format_addr(host, port)).await {
            Ok(listener) => drop(listener),
            Err(_) => {
                return Err(SettingsFormError::field(
                    format!("无法监听 {host}:{port}，端口可能被占用"),
                    "port",
                ));
            }
        }
    }
    Ok(())
}

pub(super) fn uploaded_tool_path(base_dir: &Path, command: &str, bytes: &[u8]) -> PathBuf {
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

pub(super) fn save_uploaded_tool(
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

pub(super) fn parse_tls_path_field(
    form: &HashMap<String, String>,
    name: &str,
    label: &str,
) -> Result<Option<Option<PathBuf>>, SettingsFormError> {
    let Some(raw) = form.get(name) else {
        return Ok(None);
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(Some(None));
    }
    if !Path::new(trimmed).is_absolute() {
        return Err(SettingsFormError::field(
            format!("{label}必须是服务器上的绝对路径"),
            name,
        ));
    }
    Ok(Some(Some(PathBuf::from(trimmed))))
}

/// Remove managed TLS files that the saved profile no longer references.
///
/// Only files inside the instance-managed `tls` directory are touched; paths
/// outside it are never deleted. A managed `cert.pem`/`key.pem` is kept only
/// when the final saved `tls_cert`/`tls_key` still points at it, stale atomic
/// temp files are always cleared, and the directory itself is removed only
/// when it becomes empty (so external files placed there by the user survive).
pub(crate) fn prune_managed_tls_files(dir: &Path, cert: Option<&str>, key: Option<&str>) {
    // A saved path may spell the managed file differently: a symlink alias,
    // `..` segments, a canonicalized temp path (`/var` vs `/private/var`), or
    // case-only differences on a case-insensitive volume. Compare file identity
    // (canonical path, and dev/inode on Unix) so aliases never delete the file
    // the settings still reference.
    let same_file = |candidate: &Path, managed: &Path| -> bool {
        if candidate == managed {
            return true;
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            if let (Ok(left), Ok(right)) =
                (std::fs::metadata(candidate), std::fs::metadata(managed))
                && left.dev() == right.dev()
                && left.ino() == right.ino()
            {
                return true;
            }
        }
        match (
            std::fs::canonicalize(candidate),
            std::fs::canonicalize(managed),
        ) {
            (Ok(left), Ok(right)) => left == right,
            _ => false,
        }
    };
    let keeps = |value: Option<&str>, name: &str| {
        value.is_some_and(|path| same_file(Path::new(path), &dir.join(name)))
    };
    for (name, keep) in [
        ("cert.pem", keeps(cert, "cert.pem")),
        ("key.pem", keeps(key, "key.pem")),
    ] {
        let _ = std::fs::remove_file(dir.join(format!("{name}.tmp")));
        if !keep {
            let _ = std::fs::remove_file(dir.join(name));
        }
    }
    let _ = std::fs::remove_dir(dir);
}

/// Result of resolving the TLS form: stored paths plus the fields that were
/// really uploaded during this save (mapped to their managed paths).
pub(super) struct ResolvedTls {
    pub(super) cert: Option<String>,
    pub(super) key: Option<String>,
    pub(super) uploaded: Vec<(&'static str, String)>,
}

/// Resolve TLS paths and uploads from one save request.
///
/// A slot holds one value: a submitted path that differs from the currently
/// saved value while a new file is also present is rejected instead of picking
/// one silently. A path equal to the current value is the old-page echo of the
/// stored managed path, so the upload replaces it.
pub(super) fn resolve_tls_settings(
    form: &HashMap<String, String>,
    cert_upload: Option<&[u8]>,
    key_upload: Option<&[u8]>,
    current: &(Option<PathBuf>, Option<PathBuf>),
    tls_dir: &Path,
) -> Result<ResolvedTls, SettingsFormError> {
    let clear = form_checkbox(form, "tls_clear");
    if clear {
        if cert_upload.is_some() || key_upload.is_some() {
            return Err(SettingsFormError::field(
                "不要同时选择 TLS 文件和移除配置",
                "tls_cert_path",
            ));
        }
        return Ok(ResolvedTls {
            cert: None,
            key: None,
            uploaded: Vec::new(),
        });
    }
    let cert_field = parse_tls_path_field(form, "tls_cert_path", "TLS 证书路径")?;
    let key_field = parse_tls_path_field(form, "tls_key_path", "TLS 私钥路径")?;
    let manual_cert = match &cert_field {
        None => current.0.clone(),
        Some(value) => value.clone(),
    };
    let manual_key = match &key_field {
        None => current.1.clone(),
        Some(value) => value.clone(),
    };
    ensure_single_tls_value(
        &cert_field,
        cert_upload.is_some(),
        &current.0,
        "TLS 证书",
        "tls_cert_path",
    )?;
    ensure_single_tls_value(
        &key_field,
        key_upload.is_some(),
        &current.1,
        "TLS 私钥",
        "tls_key_path",
    )?;
    if cert_upload.is_none() && key_upload.is_none() {
        return resolve_manual_tls(manual_cert, manual_key);
    }
    resolve_uploaded_tls(cert_upload, key_upload, manual_cert, manual_key, tls_dir)
}

/// Resolve an upload branch: write the temporary files, validate the resulting
/// pair, then move the uploaded slots into place. Temporary files are removed
/// on every failure path.
fn resolve_uploaded_tls(
    cert_upload: Option<&[u8]>,
    key_upload: Option<&[u8]>,
    manual_cert: Option<PathBuf>,
    manual_key: Option<PathBuf>,
    tls_dir: &Path,
) -> Result<ResolvedTls, SettingsFormError> {
    std::fs::create_dir_all(tls_dir).map_err(|error| {
        SettingsFormError::field(
            format!("无法创建 TLS 配置目录 {}：{error}", tls_dir.display()),
            "tls_cert_path",
        )
    })?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(tls_dir, std::fs::Permissions::from_mode(0o700));
    }
    let cert_tmp = tls_dir.join("cert.pem.tmp");
    let key_tmp = tls_dir.join("key.pem.tmp");
    let cert_final = tls_dir.join("cert.pem");
    let key_final = tls_dir.join("key.pem");
    let cleanup = || {
        let _ = std::fs::remove_file(&cert_tmp);
        let _ = std::fs::remove_file(&key_tmp);
    };
    if let Some(bytes) = cert_upload
        && let Err(error) = fsutil::write_private(&cert_tmp, bytes).map_err(|error| {
            SettingsFormError::field(
                format!("无法写入 {}：{error}", cert_tmp.display()),
                "tls_cert_path",
            )
        })
    {
        cleanup();
        return Err(error);
    }
    if let Some(bytes) = key_upload
        && let Err(error) = fsutil::write_private(&key_tmp, bytes).map_err(|error| {
            SettingsFormError::field(
                format!("无法写入 {}：{error}", key_tmp.display()),
                "tls_key_path",
            )
        })
    {
        cleanup();
        return Err(error);
    }
    let cert_check = if cert_upload.is_some() {
        cert_tmp.clone()
    } else if let Some(existing) = &manual_cert {
        existing.clone()
    } else {
        cleanup();
        return Err(SettingsFormError::field(
            "启用 TLS 需要同时提供证书和私钥",
            "tls_cert_path",
        ));
    };
    let key_check = if key_upload.is_some() {
        key_tmp.clone()
    } else if let Some(existing) = &manual_key {
        existing.clone()
    } else {
        cleanup();
        return Err(SettingsFormError::field(
            "启用 TLS 需要同时提供证书和私钥",
            "tls_cert_path",
        ));
    };
    if let Err(error) = load_tls(&cert_check, &key_check) {
        cleanup();
        return Err(SettingsFormError::field(
            format!("TLS 配置无效：{error}"),
            "tls_cert_path",
        ));
    }
    let final_cert = if cert_upload.is_some() {
        let _ = std::fs::remove_file(&cert_final);
        std::fs::rename(&cert_tmp, &cert_final).map_err(|error| {
            SettingsFormError::field(format!("无法保存 TLS 证书：{error}"), "tls_cert_path")
        })?;
        cert_final.clone()
    } else {
        manual_cert.unwrap_or_else(|| cert_final.clone())
    };
    let final_key = if key_upload.is_some() {
        let _ = std::fs::remove_file(&key_final);
        std::fs::rename(&key_tmp, &key_final).map_err(|error| {
            SettingsFormError::field(format!("无法保存 TLS 私钥：{error}"), "tls_key_path")
        })?;
        key_final.clone()
    } else {
        manual_key.unwrap_or_else(|| key_final.clone())
    };
    cleanup();
    let cert_text = final_cert.to_string_lossy().to_string();
    let key_text = final_key.to_string_lossy().to_string();
    let mut uploaded = Vec::new();
    if cert_upload.is_some() {
        uploaded.push(("tls_cert_path", cert_text.clone()));
    }
    if key_upload.is_some() {
        uploaded.push(("tls_key_path", key_text.clone()));
    }
    Ok(ResolvedTls {
        cert: Some(cert_text),
        key: Some(key_text),
        uploaded,
    })
}

/// A slot holds one value: a submitted path that differs from the currently
/// saved value while a new file is also present is rejected instead of picking
/// one silently. A path equal to the current value is the old-page echo of the
/// stored managed path, so the upload replaces it.
fn ensure_single_tls_value(
    submitted: &Option<Option<PathBuf>>,
    uploading: bool,
    current_value: &Option<PathBuf>,
    label: &str,
    field: &str,
) -> Result<(), SettingsFormError> {
    if uploading
        && let Some(Some(path)) = submitted
        && current_value.as_deref() != Some(path.as_path())
    {
        return Err(SettingsFormError::field(
            format!("{label}不能既填路径又上传文件，请刷新页面后重试。"),
            field,
        ));
    }
    Ok(())
}

/// Resolve the no-upload branch: kept paths must be complete and form a valid
/// certificate/key pair; empty means TLS is off.
fn resolve_manual_tls(
    manual_cert: Option<PathBuf>,
    manual_key: Option<PathBuf>,
) -> Result<ResolvedTls, SettingsFormError> {
    if manual_cert.is_none() && manual_key.is_none() {
        return Ok(ResolvedTls {
            cert: None,
            key: None,
            uploaded: Vec::new(),
        });
    }
    let (Some(cert), Some(key)) = (&manual_cert, &manual_key) else {
        return Err(SettingsFormError::field(
            "启用 TLS 需要同时提供证书和私钥",
            "tls_cert_path",
        ));
    };
    if let Err(error) = load_tls(cert, key) {
        return Err(SettingsFormError::field(
            format!("TLS 配置无效：{error}"),
            "tls_cert_path",
        ));
    }
    Ok(ResolvedTls {
        cert: Some(cert.to_string_lossy().to_string()),
        key: Some(key.to_string_lossy().to_string()),
        uploaded: Vec::new(),
    })
}

pub(super) fn settings_field_value(
    form: Option<&HashMap<String, String>>,
    name: &str,
    fallback: String,
) -> String {
    match form {
        Some(form) => form.get(name).cloned().unwrap_or_default(),
        None => fallback,
    }
}

pub(super) fn settings_checked(
    form: Option<&HashMap<String, String>>,
    name: &str,
    fallback: bool,
) -> bool {
    match form {
        Some(form) => form_checkbox(form, name),
        None => fallback,
    }
}
