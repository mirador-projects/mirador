//! TLS form: submitted path/upload validation, atomic managed-file moves and
//! cleanup of managed files a saved profile no longer references.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use crate::core::fsutil;
use crate::domain::settings::fields::SettingsFormError;
use crate::http::settings_ui::form::form_checkbox;
use crate::http::tls::load_tls;

pub(crate) fn parse_tls_path_field(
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
    if !crate::core::path_policy::is_server_absolute_path(trimmed) {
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
pub(crate) struct ResolvedTls {
    pub(crate) cert: Option<String>,
    pub(crate) key: Option<String>,
    pub(crate) uploaded: Vec<(&'static str, String)>,
}

/// Resolve TLS paths and uploads from one save request.
///
/// A slot holds one value: a submitted path that differs from the currently
/// saved value while a new file is also present is rejected instead of picking
/// one silently. A path equal to the current value is the old-page echo of the
/// stored managed path, so the upload replaces it.
pub(crate) fn resolve_tls_settings(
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
