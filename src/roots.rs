//! Root names, entries and ordered root sets shared by the CLI, persisted
//! settings, the settings page and the runtime.
//!
//! The `--root` value syntax follows the mature rsync/scp convention: a colon
//! that appears before the first `/` or `\` separates a root name from a path;
//! values that start with a path prefix (`/`, `./`, `../`, `~/`, `\`) or a
//! Windows drive are always paths. Parsing is deterministic and never probes
//! the filesystem to guess what a value means.

use std::collections::HashSet;
use std::ffi::OsStr;
use std::fmt;
use std::path::{Path, PathBuf};

use serde::de::{self, MapAccess, SeqAccess, Visitor};
use serde::ser::SerializeMap;
use serde::{Deserialize, Deserializer, Serialize, Serializer};

/// Maximum root name length in Unicode scalar values (`chars().count()`).
pub const MAX_ROOT_NAME_CHARS: usize = 24;
/// Root name used for a bare single-root path and legacy deleted `root` data.
pub const DEFAULT_ROOT_NAME: &str = "default";
/// Names reserved for origin-level internal paths; a root may not use them.
pub const RESERVED_ROOT_NAMES: [&str; 4] = ["_assets", "_format", "_nav", "_archive"];
/// Display fallback when a filesystem root has no usable file name.
const FALLBACK_DISPLAY_NAME: &str = "docs";

/// Why a root name was rejected. Messages are shared by the CLI, the settings
/// page and persisted configuration so there is exactly one wording.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RootNameError {
    Empty,
    DotSegment,
    TooLong,
    ForbiddenChar,
    UnsupportedChar,
    Reserved,
}

impl RootNameError {
    pub fn message(self, raw: &str) -> String {
        match self {
            Self::Empty => "根名不能为空。".to_string(),
            Self::DotSegment => "根名不能是 . 或 ..。".to_string(),
            Self::TooLong => "根名不能超过 24 个字符。".to_string(),
            Self::ForbiddenChar => "根名不能包含 /、\\、: 或控制字符。".to_string(),
            Self::UnsupportedChar => "根名只能包含中文、字母、数字、空格与 - _ .。".to_string(),
            Self::Reserved => format!("根名「{}」是保留名称，请换一个名称。", raw.trim()),
        }
    }
}

/// A validated, trimmed root name.
#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct RootName(String);

impl RootName {
    pub fn parse(raw: &str) -> Result<Self, RootNameError> {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            return Err(RootNameError::Empty);
        }
        if trimmed == "." || trimmed == ".." {
            return Err(RootNameError::DotSegment);
        }
        if trimmed.chars().count() > MAX_ROOT_NAME_CHARS {
            return Err(RootNameError::TooLong);
        }
        if trimmed
            .chars()
            .any(|ch| matches!(ch, '/' | '\\' | ':') || ch.is_control())
        {
            return Err(RootNameError::ForbiddenChar);
        }
        let allowed = |ch: char| {
            ch.is_alphabetic() || ch.is_numeric() || ch == ' ' || matches!(ch, '-' | '_' | '.')
        };
        if !trimmed.chars().all(allowed) {
            return Err(RootNameError::UnsupportedChar);
        }
        if RESERVED_ROOT_NAMES.contains(&trimmed) {
            return Err(RootNameError::Reserved);
        }
        Ok(Self(trimmed.to_string()))
    }

    pub fn default_name() -> Self {
        Self(DEFAULT_ROOT_NAME.to_string())
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl fmt::Display for RootName {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(&self.0)
    }
}

impl Serialize for RootName {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(&self.0)
    }
}

impl<'de> Deserialize<'de> for RootName {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let raw = String::deserialize(deserializer)?;
        Self::parse(&raw).map_err(|error| de::Error::custom(error.message(&raw)))
    }
}

/// One root in declaration order.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RootEntry {
    pub name: RootName,
    pub path: PathBuf,
}

impl RootEntry {
    pub fn new(name: RootName, path: PathBuf) -> Self {
        Self { name, path }
    }

    pub fn default_named(path: PathBuf) -> Self {
        Self {
            name: RootName::default_name(),
            path,
        }
    }
}

/// A non-empty ordered set of roots with unique names.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct RootSet(Vec<RootEntry>);

impl RootSet {
    pub fn single_default(path: PathBuf) -> Self {
        Self(vec![RootEntry::default_named(path)])
    }

    pub fn from_single(name: RootName, path: PathBuf) -> Self {
        Self(vec![RootEntry::new(name, path)])
    }

    /// Build a set from pre-validated names; rejects an empty list or a
    /// duplicate name (including names that collide after trimming).
    pub fn from_entries(entries: Vec<RootEntry>) -> Result<Self, RootSetError> {
        if entries.is_empty() {
            return Err(RootSetError::Empty);
        }
        let mut seen = HashSet::new();
        for (index, entry) in entries.iter().enumerate() {
            if !seen.insert(entry.name.clone()) {
                return Err(RootSetError::Duplicate {
                    index,
                    name: entry.name.as_str().to_string(),
                });
            }
        }
        Ok(Self(entries))
    }

    pub fn entries(&self) -> &[RootEntry] {
        &self.0
    }

    pub fn into_entries(self) -> Vec<RootEntry> {
        self.0
    }

    pub fn len(&self) -> usize {
        self.0.len()
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    pub fn is_single(&self) -> bool {
        self.0.len() == 1
    }

    pub fn first(&self) -> Option<&RootEntry> {
        self.0.first()
    }

    /// Primary root path used by code paths that have not been made
    /// root-aware yet. Prefer explicit request context in new code.
    pub fn primary_path(&self) -> Option<&Path> {
        self.0.first().map(|entry| entry.path.as_path())
    }

    pub fn iter(&self) -> std::slice::Iter<'_, RootEntry> {
        self.0.iter()
    }

    pub fn get(&self, name: &str) -> Option<&RootEntry> {
        self.0.iter().find(|entry| entry.name.as_str() == name)
    }

    /// Display name rule: a single root named `default` keeps showing the
    /// directory basename (the existing `--root` behaviour); every other root
    /// shows its root name.
    pub fn display_name(&self, entry: &RootEntry) -> String {
        if self.0.len() == 1 && entry.name.as_str() == DEFAULT_ROOT_NAME {
            return path_basename(&entry.path);
        }
        entry.name.as_str().to_string()
    }

    pub fn display_names(&self) -> Vec<String> {
        self.0
            .iter()
            .map(|entry| self.display_name(entry))
            .collect()
    }

    pub fn first_display_name(&self) -> String {
        self.0
            .first()
            .map(|entry| self.display_name(entry))
            .unwrap_or_else(|| FALLBACK_DISPLAY_NAME.to_string())
    }

    /// Ordered name → path map for `settings.toml`.
    pub fn to_map(&self) -> RootMap {
        RootMap(
            self.0
                .iter()
                .map(|entry| {
                    (
                        entry.name.as_str().to_string(),
                        entry.path.to_string_lossy().to_string(),
                    )
                })
                .collect(),
        )
    }
}

impl Serialize for RootSet {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        self.0.serialize(serializer)
    }
}

impl<'de> Deserialize<'de> for RootSet {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct RootSetVisitor;

        impl<'de> Visitor<'de> for RootSetVisitor {
            type Value = RootSet;

            fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
                formatter.write_str("one root path or an ordered list of { name, path } roots")
            }

            fn visit_str<E: de::Error>(self, value: &str) -> Result<Self::Value, E> {
                Ok(RootSet::single_default(PathBuf::from(value)))
            }

            fn visit_string<E: de::Error>(self, value: String) -> Result<Self::Value, E> {
                Ok(RootSet::single_default(PathBuf::from(value)))
            }

            fn visit_seq<A: SeqAccess<'de>>(
                self,
                mut sequence: A,
            ) -> Result<Self::Value, A::Error> {
                let mut entries = Vec::new();
                while let Some(entry) = sequence.next_element::<RootEntry>()? {
                    entries.push(entry);
                }
                RootSet::from_entries(entries).map_err(de::Error::custom)
            }
        }

        deserializer.deserialize_any(RootSetVisitor)
    }
}

/// Parsed representation of one `--root` value.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RootValue {
    /// The original command-line value, used in error messages.
    pub raw: String,
    pub kind: RootValueKind,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RootValueKind {
    /// A bare path (trimmed); a single root stores it as `default`.
    Path(String),
    /// A `name:path` pair (both trimmed).
    Named { name: String, path: String },
    /// A value that looks like `name:path` but has an empty name or path.
    InvalidNamed,
}

fn is_windows_drive_absolute(value: &str) -> bool {
    let mut chars = value.chars();
    matches!(chars.next(), Some(ch) if ch.is_ascii_alphabetic())
        && matches!(chars.next(), Some(':'))
        && matches!(chars.next(), Some('/' | '\\'))
}

fn has_path_prefix(value: &str) -> bool {
    value.starts_with('/')
        || value.starts_with("./")
        || value.starts_with("../")
        || value.starts_with("~/")
        || value.starts_with('\\')
}

/// Split one `--root` value into a path or a `name:path` pair.
///
/// Rules (in order):
/// 1. values starting with `/`, `./`, `../`, `~/`, `\` or a Windows drive
///    absolute path (`X:\`, `X:/`) are paths;
/// 2. otherwise, a colon before the first `/` or `\` splits `name:path` at the
///    first colon (the name cannot contain a colon, the path may);
/// 3. everything else is a path.
pub fn parse_root_value(raw: &str) -> RootValue {
    let trimmed = raw.trim();
    if has_path_prefix(trimmed) || is_windows_drive_absolute(trimmed) {
        return RootValue {
            raw: raw.to_string(),
            kind: RootValueKind::Path(trimmed.to_string()),
        };
    }
    let first_colon = trimmed.find(':');
    let first_separator = trimmed.find(['/', '\\']);
    match first_colon {
        Some(colon) if first_separator.is_none_or(|separator| colon < separator) => {
            let name = trimmed[..colon].trim();
            let path = trimmed[colon + 1..].trim();
            if name.is_empty() || path.is_empty() {
                RootValue {
                    raw: raw.to_string(),
                    kind: RootValueKind::InvalidNamed,
                }
            } else {
                RootValue {
                    raw: raw.to_string(),
                    kind: RootValueKind::Named {
                        name: name.to_string(),
                        path: path.to_string(),
                    },
                }
            }
        }
        _ => RootValue {
            raw: raw.to_string(),
            kind: RootValueKind::Path(trimmed.to_string()),
        },
    }
}

/// Why a root path could not be used. CLI/startup and settings wording differ
/// only in punctuation and whether the canonical path is shown.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RootPathError {
    Empty { raw: String },
    Unresolvable { raw: String },
    NotDirectory { raw: String, resolved: PathBuf },
    Unreadable { raw: String, resolved: PathBuf },
}

impl RootPathError {
    /// CLI and persisted-configuration wording.
    pub fn cli_message(&self) -> String {
        match self {
            Self::Empty { raw } => format!("无法解析根目录: {raw}"),
            Self::Unresolvable { raw } => format!("无法解析根目录: {raw}"),
            Self::NotDirectory { resolved, .. } => {
                format!("根目录不是目录: {}", resolved.display())
            }
            Self::Unreadable { resolved, .. } => {
                format!("根目录无法读取（权限不足）: {}", resolved.display())
            }
        }
    }

    /// Settings-page wording.
    pub fn settings_message(&self) -> String {
        match self {
            Self::Empty { .. } => "根目录不能为空".to_string(),
            Self::Unresolvable { raw } => format!("根目录不存在或无法访问：{raw}"),
            Self::NotDirectory { raw, .. } => format!("根目录不是目录：{raw}"),
            Self::Unreadable { raw, .. } => format!("根目录无法读取（权限不足）：{raw}"),
        }
    }
}

/// Canonicalize and validate a directory path used as a root.
pub fn resolve_root_path(raw: &str) -> Result<PathBuf, RootPathError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(RootPathError::Empty {
            raw: raw.to_string(),
        });
    }
    let resolved = std::fs::canonicalize(trimmed).map_err(|_| RootPathError::Unresolvable {
        raw: raw.to_string(),
    })?;
    if !resolved.is_dir() {
        return Err(RootPathError::NotDirectory {
            raw: raw.to_string(),
            resolved,
        });
    }
    if std::fs::read_dir(&resolved).is_err() {
        return Err(RootPathError::Unreadable {
            raw: raw.to_string(),
            resolved,
        });
    }
    Ok(resolved)
}

/// Errors while resolving the root set from the CLI or persisted `[roots]`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RootSetError {
    Empty,
    Name {
        index: usize,
        error: RootNameError,
        raw: String,
    },
    Duplicate {
        index: usize,
        name: String,
    },
    Path {
        index: usize,
        error: RootPathError,
    },
}

impl RootSetError {
    pub fn cli_message(&self) -> String {
        match self {
            Self::Empty => "至少保留一个根目录。".to_string(),
            Self::Name { error, raw, .. } => error.message(raw),
            Self::Duplicate { name, .. } => format!("根名「{name}」重复，请换一个名称。"),
            Self::Path { error, .. } => error.cli_message(),
        }
    }
}

impl fmt::Display for RootSetError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(&self.cli_message())
    }
}

impl std::error::Error for RootSetError {}

/// Errors from `--root` values specifically. Only the CLI produces these.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CliRootError {
    /// `name:path` expected because the value split on a colon but one side is
    /// empty (`:path`, `docs:`).
    NamedFormat {
        raw: String,
    },
    /// A bare path appeared while more than one root was declared.
    MultiBarePath {
        raw: String,
    },
    Name {
        error: RootNameError,
        raw: String,
    },
    Duplicate {
        name: String,
    },
    Path(RootPathError),
    Set(RootSetError),
    CurrentDir(String),
}

impl CliRootError {
    pub fn message(&self) -> String {
        match self {
            Self::NamedFormat { raw } => format!("--root 需要 name:path 格式：{raw}"),
            Self::MultiBarePath { raw } => {
                format!("--root 多根时每项都需要 name:path 格式：{raw}")
            }
            Self::Name { error, raw } => error.message(raw),
            Self::Duplicate { name } => format!("根名「{name}」重复，请换一个名称。"),
            Self::Path(error) => error.cli_message(),
            Self::Set(error) => error.cli_message(),
            Self::CurrentDir(message) => message.clone(),
        }
    }
}

impl fmt::Display for CliRootError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(&self.message())
    }
}

impl std::error::Error for CliRootError {}

/// Resolve one or more `--root` values into an ordered root set.
///
/// A single value may be a bare path (stored as `default`) or `name:path`.
/// With two or more values every value must be `name:path`.
pub fn roots_from_cli_values(values: &[String]) -> Result<RootSet, CliRootError> {
    if values.is_empty() {
        return Err(CliRootError::Set(RootSetError::Empty));
    }
    let multiple = values.len() > 1;
    let mut entries: Vec<RootEntry> = Vec::with_capacity(values.len());
    let mut names: HashSet<RootName> = HashSet::new();
    for raw in values {
        let parsed = parse_root_value(raw);
        match parsed.kind {
            RootValueKind::InvalidNamed => {
                return Err(CliRootError::NamedFormat { raw: parsed.raw });
            }
            RootValueKind::Path(path) => {
                if multiple {
                    return Err(CliRootError::MultiBarePath { raw: parsed.raw });
                }
                let resolved = resolve_root_path(&path).map_err(CliRootError::Path)?;
                entries.push(RootEntry::default_named(resolved));
            }
            RootValueKind::Named { name, path } => {
                let parsed_name = RootName::parse(&name).map_err(|error| CliRootError::Name {
                    error,
                    raw: name.clone(),
                })?;
                if !names.insert(parsed_name.clone()) {
                    return Err(CliRootError::Duplicate {
                        name: parsed_name.as_str().to_string(),
                    });
                }
                let resolved = resolve_root_path(&path).map_err(CliRootError::Path)?;
                entries.push(RootEntry::new(parsed_name, resolved));
            }
        }
    }
    RootSet::from_entries(entries).map_err(CliRootError::Set)
}

/// Resolve the current working directory as the default single root.
pub fn default_root_set() -> Result<RootSet, CliRootError> {
    let cwd = std::env::current_dir()
        .map_err(|_| CliRootError::CurrentDir("无法获取当前目录".to_string()))?;
    let raw = cwd.to_string_lossy().to_string();
    let resolved = resolve_root_path(&raw).map_err(CliRootError::Path)?;
    Ok(RootSet::single_default(resolved))
}

/// Ordered `[roots]` table persisted in `settings.toml`.
///
/// The wrapper exists to preserve declaration order (the `toml` crate keeps
/// map order only with its `preserve_order` feature) and to validate that every
/// value is a path string with a dedicated message.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct RootMap(Vec<(String, String)>);

impl RootMap {
    pub fn new(entries: Vec<(String, String)>) -> Self {
        Self(entries)
    }

    pub fn single(name: &str, path: impl Into<String>) -> Self {
        Self(vec![(name.to_string(), path.into())])
    }

    pub fn entries(&self) -> &[(String, String)] {
        &self.0
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    pub fn len(&self) -> usize {
        self.0.len()
    }

    /// Convert to a validated runtime set: names and duplicate checks first,
    /// then canonicalize and check every directory. Order is preserved.
    pub fn to_root_set(&self) -> Result<RootSet, RootSetError> {
        if self.0.is_empty() {
            return Err(RootSetError::Empty);
        }
        let mut entries = Vec::with_capacity(self.0.len());
        let mut names: HashSet<RootName> = HashSet::new();
        for (index, (raw_name, raw_path)) in self.0.iter().enumerate() {
            let name = RootName::parse(raw_name).map_err(|error| RootSetError::Name {
                index,
                error,
                raw: raw_name.clone(),
            })?;
            if !names.insert(name.clone()) {
                return Err(RootSetError::Duplicate {
                    index,
                    name: name.as_str().to_string(),
                });
            }
            let path =
                resolve_root_path(raw_path).map_err(|error| RootSetError::Path { index, error })?;
            entries.push(RootEntry::new(name, path));
        }
        RootSet::from_entries(entries)
    }
}

impl Serialize for RootMap {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let mut map = serializer.serialize_map(Some(self.0.len()))?;
        for (name, path) in &self.0 {
            map.serialize_entry(name, path)?;
        }
        map.end()
    }
}

impl<'de> Deserialize<'de> for RootMap {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct RootMapVisitor;

        impl<'de> Visitor<'de> for RootMapVisitor {
            type Value = RootMap;

            fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
                formatter.write_str("a mapping of root names to directory paths")
            }

            fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Self::Value, A::Error> {
                let mut entries = Vec::new();
                while let Some((name, path)) = map.next_entry::<String, String>()? {
                    entries.push((name, path));
                }
                Ok(RootMap(entries))
            }
        }

        deserializer.deserialize_map(RootMapVisitor)
    }
}

/// Basename shown for a single `default` root.
pub fn path_basename(path: &Path) -> String {
    path.file_name()
        .and_then(OsStr::to_str)
        .filter(|name| !name.is_empty())
        .unwrap_or(FALLBACK_DISPLAY_NAME)
        .to_string()
}
