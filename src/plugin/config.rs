use super::*;

#[derive(Debug, Default, Clone, Serialize, Deserialize)]
pub(super) struct PluginConfigFile {
    // Legacy shared `[plugins]` tables are intentionally not modeled: serde
    // ignores unknown tables, so old files load silently and the next save
    // writes the canonical shape without them.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    format_max_upload_bytes: Option<String>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    formatter_paths: BTreeMap<String, String>,
}

#[derive(Debug, Clone)]
pub struct PluginConfig {
    pub formatter_paths: BTreeMap<String, String>,
    pub format_max_upload_bytes: String,
}

/// Failure from a shared `plugins.toml` update.
///
/// `RevisionConflict` is a typed control-flow signal for the settings save
/// handlers: they map it to HTTP 409 without inspecting the human-readable
/// message, so the copy can change independently of the status code.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PluginConfigError {
    /// The config changed between rendering the form and preparing the save.
    RevisionConflict,
    /// Any other staging, validation, lock, or write failure.
    Other(String),
}

impl PluginConfigError {
    /// True only for the typed stale-revision case; intentionally never looks
    /// at the display text.
    pub fn is_revision_conflict(&self) -> bool {
        matches!(self, Self::RevisionConflict)
    }
}

impl std::fmt::Display for PluginConfigError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::RevisionConflict => {
                formatter.write_str("插件配置已被其他实例修改，请刷新设置页后重试")
            }
            Self::Other(message) => formatter.write_str(message),
        }
    }
}

impl std::error::Error for PluginConfigError {}

impl From<String> for PluginConfigError {
    fn from(message: String) -> Self {
        Self::Other(message)
    }
}

impl Default for PluginConfig {
    fn default() -> Self {
        Self {
            formatter_paths: BTreeMap::new(),
            format_max_upload_bytes: crate::limits::TEXT_FORMAT_MAX_UPLOAD_BYTES.to_string(),
        }
    }
}

/// Shared formatter settings from `<config>/plugins.toml`:
/// ```toml
/// format_max_upload_bytes = "256M"
///
/// [formatter_paths]
/// biome = "/opt/homebrew/bin/biome"
/// ```
///
/// The old `[plugins]` table is no longer effective and is ignored silently
/// like any other unknown key; the next save writes the canonical shape
/// without it. Plugin switches live in each run unit's `settings.toml`
/// (`[plugins]`), not in this shared file.
pub fn load_plugin_config() -> (PluginConfig, Vec<String>) {
    let dir = crate::config_dir::config_dir();
    load_plugin_config_in(dir.as_deref())
}

/// Read `<dir>/plugins.toml` without consulting the process environment.
/// `None` behaves like a missing config directory.
pub fn load_plugin_config_in(dir: Option<&Path>) -> (PluginConfig, Vec<String>) {
    let Some(dir) = dir else {
        return (PluginConfig::default(), Vec::new());
    };
    let path = dir.join("plugins.toml");
    if !path.exists() {
        return (PluginConfig::default(), Vec::new());
    }
    match std::fs::read_to_string(&path) {
        Ok(text) => match toml::from_str::<PluginConfigFile>(&text) {
            Ok(file) => {
                let mut diagnostics = Vec::new();
                let mut formatter_paths = BTreeMap::new();
                for (command, raw_path) in file.formatter_paths {
                    if !is_supported_system_tool(&command) {
                        diagnostics.push(format!("未知的格式化器路径配置: {command}"));
                        continue;
                    }
                    let trimmed = raw_path.trim();
                    if trimmed.is_empty() {
                        continue;
                    }
                    formatter_paths.insert(command, trimmed.to_string());
                }
                let format_max_upload_bytes =
                    validated_upload_limit(file.format_max_upload_bytes, &mut diagnostics);
                (
                    PluginConfig {
                        formatter_paths,
                        format_max_upload_bytes,
                    },
                    diagnostics,
                )
            }
            Err(error) => (
                PluginConfig::default(),
                vec![format!("插件配置 {} 解析失败: {error}", path.display())],
            ),
        },
        Err(error) => (
            PluginConfig::default(),
            vec![format!("插件配置 {} 无法读取: {error}", path.display())],
        ),
    }
}

fn validated_upload_limit(raw: Option<String>, diagnostics: &mut Vec<String>) -> String {
    let default = crate::limits::TEXT_FORMAT_MAX_UPLOAD_BYTES.to_string();
    let Some(raw) = raw else {
        return default;
    };
    match crate::limits::parse_size_for(&raw, "格式化器上传上限") {
        Ok(0) => {
            diagnostics.push("格式化器上传上限必须大于 0，已使用默认值".to_string());
            default
        }
        Ok(_) => raw.trim().to_string(),
        Err(error) => {
            diagnostics.push(format!("{error}，已使用默认值"));
            default
        }
    }
}

/// Effective global formatter executable upload cap from `plugins.toml`.
pub fn format_max_upload_limit() -> u64 {
    let dir = crate::config_dir::config_dir();
    format_max_upload_limit_in(dir.as_deref())
}

/// Effective formatter upload cap read from `<dir>/plugins.toml`.
pub fn format_max_upload_limit_in(dir: Option<&Path>) -> u64 {
    let (config, _) = load_plugin_config_in(dir);
    crate::limits::parse_size_for(&config.format_max_upload_bytes, "格式化器上传上限")
        .ok()
        .filter(|value| *value > 0)
        .unwrap_or(crate::limits::DEFAULT_FORMAT_MAX_UPLOAD_BYTES)
}

/// Raw-byte revision of `<dir>/plugins.toml`; a missing file hashes as empty.
pub fn plugin_config_revision_in(dir: &Path) -> String {
    use sha2::{Digest, Sha256};
    let bytes = std::fs::read(dir.join("plugins.toml")).unwrap_or_default();
    let digest = Sha256::digest(&bytes);
    let mut out = String::with_capacity(digest.len() * 2);
    for byte in digest {
        out.push_str(&format!("{byte:02x}"));
    }
    out
}

pub fn plugin_config_revision() -> String {
    let Some(dir) = crate::config_dir::config_dir() else {
        return String::new();
    };
    plugin_config_revision_in(&dir)
}

pub(super) fn lock_plugin_config_dir(dir: &Path) -> Result<std::fs::File, String> {
    std::fs::create_dir_all(dir)
        .map_err(|error| format!("无法创建配置目录 {}：{error}", dir.display()))?;
    let path = dir.join("plugins.lock");
    let file = fsutil::open_lock(&path)
        .map_err(|error| format!("无法打开插件配置锁 {}：{error}", path.display()))?;
    fsutil::acquire_lock(&file, LockMode::Blocking)
        .map_err(|error| format!("无法锁定插件配置 {}：{error}", path.display()))?;
    Ok(file)
}

/// A validated `plugins.toml` update whose new contents stay in memory.
///
/// The config file lock stays held until [`commit`](Self::commit) (or drop),
/// so a concurrent instance cannot save between the revision check and the
/// settings save that calls commit.
pub struct PreparedPluginConfigUpdate {
    lock: Option<std::fs::File>,
    path: PathBuf,
    text: String,
}

impl PreparedPluginConfigUpdate {
    /// Write the staged config while keeping the plugins lock held, so a caller
    /// coordinating multiple config files can roll back before releasing it.
    pub fn write(&self) -> Result<(), PluginConfigError> {
        fsutil::write_atomic(
            &self.path,
            self.text.as_bytes(),
            WriteMode::Private,
            crate::fsutil::AtomicFallback::ReadTempOrEmpty,
        )
        .map_err(|error| PluginConfigError::Other(error.to_message()))
    }

    pub fn commit(mut self) -> Result<(), PluginConfigError> {
        let result = self.write();
        drop(self.lock.take());
        result
    }
}

/// Validate the revision and stage the shared `plugins.toml` update under a
/// file lock without making it visible. `expected_revision` is the revision
/// rendered into the settings form; if another instance saved in the meantime
/// the prepare is rejected so changes are not clobbered.
pub fn prepare_plugin_config_update(
    expected_revision: &str,
    update: impl FnOnce(&mut PluginConfig) -> Result<(), String>,
) -> Result<PreparedPluginConfigUpdate, PluginConfigError> {
    let Some(dir) = crate::config_dir::config_dir() else {
        return Err(PluginConfigError::Other("配置目录不可用".to_string()));
    };
    prepare_plugin_config_update_in(&dir, expected_revision, update)
}

/// Same staged update as [`prepare_plugin_config_update`], against an explicit
/// config directory. Both the revision and the loaded config come from `dir`,
/// so no process environment or second config directory is consulted.
pub fn prepare_plugin_config_update_in(
    dir: &Path,
    expected_revision: &str,
    update: impl FnOnce(&mut PluginConfig) -> Result<(), String>,
) -> Result<PreparedPluginConfigUpdate, PluginConfigError> {
    let lock = lock_plugin_config_dir(dir)?;
    if expected_revision != plugin_config_revision_in(dir) {
        return Err(PluginConfigError::RevisionConflict);
    }
    let (mut config, _) = load_plugin_config_in(Some(dir));
    update(&mut config)?;
    let file = PluginConfigFile {
        formatter_paths: config.formatter_paths,
        format_max_upload_bytes: Some(config.format_max_upload_bytes),
    };
    let text = toml::to_string_pretty(&file)
        .map_err(|error| PluginConfigError::Other(format!("无法序列化插件配置：{error}")))?;
    let path = dir.join("plugins.toml");
    Ok(PreparedPluginConfigUpdate {
        lock: Some(lock),
        path,
        text,
    })
}

/// Update the shared `plugins.toml` under a file lock. Kept as the
/// prepare-and-commit shortcut for callers that do not need to stage other
/// files in the same transaction.
pub fn update_plugin_config(
    expected_revision: &str,
    update: impl FnOnce(&mut PluginConfig) -> Result<(), String>,
) -> Result<(), PluginConfigError> {
    prepare_plugin_config_update(expected_revision, update)?.commit()
}

/// Update `<dir>/plugins.toml` under a file lock, reading the current config
/// from `dir` only.
pub fn update_plugin_config_in(
    dir: &Path,
    expected_revision: &str,
    update: impl FnOnce(&mut PluginConfig) -> Result<(), String>,
) -> Result<(), PluginConfigError> {
    prepare_plugin_config_update_in(dir, expected_revision, update)?.commit()
}
