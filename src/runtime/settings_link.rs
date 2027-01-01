//! Ten-minute settings page links.
//!
//! `mirador settings-link <运行单元名>` writes a random link token hash (plus a
//! ten-minute expiry) into the selected instance's `settings-link.toml` and
//! prints the URL. The link can be opened repeatedly within its lifetime;
//! generating a new link replaces it, and "save and restart" revokes it.

use std::path::{Path, PathBuf};
use std::time::Duration;

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};

use crate::core::util::{random_hex, sha256_hex};

use crate::core::fsutil::{self, AtomicFallback, LockMode, WriteMode};

pub const LINK_TTL: Duration = Duration::from_secs(10 * 60);
const LINK_FILE: &str = "settings-link.toml";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LinkRecord {
    pub hash: String,
    pub expires_unix: u64,
}

#[derive(Debug, Clone)]
pub struct GeneratedLink {
    pub token: String,
    pub expires_unix: u64,
    pub expires_label: String,
}

pub fn link_path_in(dir: &Path) -> PathBuf {
    dir.join(LINK_FILE)
}

pub fn now_unix() -> u64 {
    crate::core::util::now_unix()
}

pub fn link_url(origin: &str, token: &str) -> String {
    crate::core::routes::settings_link_url(origin, token)
}

pub fn generate_in_dir(dir: &Path) -> Result<GeneratedLink> {
    std::fs::create_dir_all(dir).with_context(|| format!("无法创建配置目录: {}", dir.display()))?;
    generate_at_path(&link_path_in(dir))
}

pub fn generate_at_path(path: &Path) -> Result<GeneratedLink> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .with_context(|| format!("无法创建配置目录: {}", parent.display()))?;
    }
    let token = random_hex(32);
    let expires_unix = now_unix().saturating_add(LINK_TTL.as_secs());
    let record = LinkRecord {
        hash: sha256_hex(&token),
        expires_unix,
    };
    let _lock = acquire_lock(path)?;
    let text = toml::to_string(&record).context("无法序列化设置链接")?;
    fsutil::write_atomic(
        path,
        text.as_bytes(),
        WriteMode::Private,
        AtomicFallback::Memory,
    )?;
    Ok(GeneratedLink {
        token,
        expires_unix,
        expires_label: format_unix(expires_unix),
    })
}

pub fn load_active(path: &Path) -> Option<LinkRecord> {
    let text = match std::fs::read_to_string(path) {
        Ok(text) => text,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return None,
        Err(_) => return None,
    };
    let record: LinkRecord = match toml::from_str(&text) {
        Ok(record) => record,
        Err(_) => {
            // A corrupt link cannot authorize anything; remove it so it also
            // cannot keep a dead settings origin alive.
            let _ = std::fs::remove_file(path);
            return None;
        }
    };
    if record.expires_unix <= now_unix() {
        let _ = std::fs::remove_file(path);
        return None;
    }
    Some(record)
}

/// Match a supplied token against the active link without consuming it.
/// Expired records are removed; a wrong token leaves the link intact.
pub fn validate_active(path: &Path, supplied: &str) -> Option<LinkRecord> {
    let supplied = supplied.trim();
    if supplied.is_empty() {
        return None;
    }
    let _lock = acquire_lock(path).ok()?;
    let text = std::fs::read_to_string(path).ok()?;
    let record: LinkRecord = match toml::from_str(&text) {
        Ok(record) => record,
        Err(_) => {
            let _ = std::fs::remove_file(path);
            return None;
        }
    };
    if record.expires_unix <= now_unix() {
        let _ = std::fs::remove_file(path);
        return None;
    }
    let candidate = sha256_hex(supplied);
    if !constant_time_eq(candidate.as_bytes(), record.hash.as_bytes()) {
        return None;
    }
    Some(record)
}

/// Remove a link only when it still belongs to the expected token hash, so an
/// exiting older settings process cannot delete a newer process's link.
pub fn revoke_if_hash(path: &Path, expected_hash: &str) -> Result<bool> {
    let _lock = acquire_lock(path)?;
    let Ok(text) = std::fs::read_to_string(path) else {
        return Ok(false);
    };
    let Ok(record) = toml::from_str::<LinkRecord>(&text) else {
        return Ok(false);
    };
    if record.hash != expected_hash {
        return Ok(false);
    }
    match std::fs::remove_file(path) {
        Ok(()) => Ok(true),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error).with_context(|| format!("无法移除设置链接 {}", path.display())),
    }
}

/// Remove the active link so it cannot be reopened. Used by "save and restart".
pub fn revoke(path: &Path) -> Result<()> {
    let _lock = acquire_lock(path)?;
    match std::fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error).with_context(|| format!("无法移除设置链接 {}", path.display())),
    }
}

struct SettingsLock {
    _file: std::fs::File,
}

fn acquire_lock(target: &Path) -> Result<SettingsLock> {
    let lock_path = target.with_extension("lock");
    let file = fsutil::open_lock(&lock_path)
        .with_context(|| format!("无法打开设置链接锁 {}", lock_path.display()))?;
    match fsutil::acquire_lock(&file, LockMode::Retry) {
        Ok(()) => Ok(SettingsLock { _file: file }),
        Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
            anyhow::bail!("等待设置链接锁超时")
        }
        Err(error) => anyhow::bail!("无法锁定设置链接: {error}"),
    }
}

/// Best-effort TCP check for a local settings origin recorded in a runtime file.
pub fn origin_reachable(origin: &str) -> bool {
    use std::net::{TcpStream, ToSocketAddrs};
    use std::time::Duration;

    let Some((scheme, rest)) = origin.split_once("://") else {
        return false;
    };
    if scheme != "http" && scheme != "https" {
        return false;
    }
    let host_port = rest.split('/').next().unwrap_or(rest);
    let default_port = if scheme == "https" { 443 } else { 80 };
    let (host, port) = if let Some(rest) = host_port.strip_prefix('[') {
        let Some((host, tail)) = rest.split_once(']') else {
            return false;
        };
        let port = tail
            .strip_prefix(':')
            .and_then(|value| value.parse::<u16>().ok())
            .unwrap_or(default_port);
        (host.to_string(), port)
    } else if let Some((host, port)) = host_port.rsplit_once(':')
        && let Ok(port) = port.parse::<u16>()
    {
        (host.to_string(), port)
    } else {
        (host_port.to_string(), default_port)
    };
    if host.is_empty() {
        return false;
    }
    let Ok(addresses) = (host.as_str(), port).to_socket_addrs() else {
        return false;
    };
    for address in addresses.take(4) {
        if TcpStream::connect_timeout(&address, Duration::from_millis(300)).is_ok() {
            return true;
        }
    }
    false
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (left, right) in a.iter().zip(b.iter()) {
        diff |= left ^ right;
    }
    diff == 0
}

fn format_unix(secs: u64) -> String {
    let offset = time::UtcOffset::current_local_offset().unwrap_or(time::UtcOffset::UTC);
    match time::OffsetDateTime::from_unix_timestamp(secs as i64) {
        Ok(datetime) => {
            let local = datetime.to_offset(offset);
            format!(
                "{:04}-{:02}-{:02} {:02}:{:02}:{:02}",
                local.year(),
                local.month() as u8,
                local.day(),
                local.hour(),
                local.minute(),
                local.second()
            )
        }
        Err(_) => format!("unix:{secs}"),
    }
}
