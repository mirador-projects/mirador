//! Archive domain types: kind detection, requests, extracted roots, skip
//! counters and the extraction budget. Pure data; no cache or unlock state.

use std::collections::HashSet;
use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::SystemTime;

use crate::core::limits::ArchiveLimits;
use crate::domain::archive::error::ArchiveError;

/// ZIP-based containers exposed as virtual archives. They keep their own
/// extension as the page label; extraction is always the ZIP path.
const ZIP_CONTAINER_EXT: &[&str] = &[
    "zip", "jar", "war", "ear", "apk", "aar", "whl", "nupkg", "vsix", "xpi", "ipa", "aab", "epub",
    "cbz", "kmz",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ArchiveKind {
    Zip,
    Tar,
    TarGz,
    TarBz2,
    TarXz,
    SevenZ,
}

impl ArchiveKind {
    pub fn detect(path: &Path) -> Option<Self> {
        let name = path.file_name()?.to_str()?.to_ascii_lowercase();
        if name.ends_with(".tar.gz") || name.ends_with(".tgz") {
            Some(Self::TarGz)
        } else if name.ends_with(".tar.bz2") || name.ends_with(".tbz2") || name.ends_with(".tbz") {
            Some(Self::TarBz2)
        } else if name.ends_with(".tar.xz") || name.ends_with(".txz") {
            Some(Self::TarXz)
        } else if name.ends_with(".tar") {
            Some(Self::Tar)
        } else if name.ends_with(".7z") {
            Some(Self::SevenZ)
        } else {
            let ext = path.extension()?.to_str()?.to_ascii_lowercase();
            ZIP_CONTAINER_EXT
                .contains(&ext.as_str())
                .then_some(Self::Zip)
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::Zip => "ZIP",
            Self::Tar => "tar",
            Self::TarGz => "tar.gz",
            Self::TarBz2 => "tar.bz2",
            Self::TarXz => "tar.xz",
            Self::SevenZ => "7Z",
        }
    }

    /// tar aliases normalize to their canonical compression label; ZIP
    /// containers keep the container extension visible (JAR, EPUB, CBZ).
    pub fn label_for(self, path: &Path) -> String {
        if self != Self::Zip {
            return self.label().to_string();
        }
        let ext = path
            .extension()
            .and_then(OsStr::to_str)
            .unwrap_or("zip")
            .to_ascii_uppercase();
        if ext == "ZIP" { "ZIP".to_string() } else { ext }
    }
}

#[derive(Debug, Clone)]
pub struct ArchiveRequest {
    pub path: PathBuf,
    pub archive_rel: String,
    pub entry_rel: String,
    pub kind: ArchiveKind,
    pub size: u64,
    pub mtime: SystemTime,
}

/// Counts entries an archive asked us to create that we refuse to write:
/// symlinks with invalid, absolute or out-of-root targets, hardlinks that do
/// not point at an already extracted regular file inside the archive root,
/// and character/block devices, FIFOs and other special files. They never
/// become files in the extraction cache; normal entries in the same archive
/// stay previewable and the directory page shows a notice.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct SkippedEntries {
    pub symlinks: usize,
    pub hardlinks: usize,
    pub special: usize,
}

impl SkippedEntries {
    pub fn total(self) -> usize {
        self.symlinks + self.hardlinks + self.special
    }

    pub fn is_empty(self) -> bool {
        self.total() == 0
    }

    /// Combine skip counters from every archive layer in a nested path so a
    /// directory page reports the whole chain instead of only the innermost
    /// archive.
    pub fn merged(self, other: Self) -> Self {
        Self {
            symlinks: self.symlinks + other.symlinks,
            hardlinks: self.hardlinks + other.hardlinks,
            special: self.special + other.special,
        }
    }

    /// User-visible skipped-entry notice rendered on archive directory pages.
    /// `None` when nothing was skipped, so ordinary archives stay silent.
    pub fn notice(self) -> Option<String> {
        if self.is_empty() {
            return None;
        }
        let mut parts = Vec::new();
        let links = self.symlinks + self.hardlinks;
        if links > 0 {
            parts.push(format!("链接文件 {links}"));
        }
        if self.special > 0 {
            parts.push(format!("特殊文件 {}", self.special));
        }
        Some(format!(
            "已跳过 {} 个无法处理的文件（{}）；其余内容可正常预览。",
            self.total(),
            parts.join("、")
        ))
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum SkipKind {
    Symlink,
    Hardlink,
    Special,
}

#[derive(Debug)]
pub struct Extracted {
    pub root: PathBuf,
    pub bytes: u64,
    pub entries: usize,
    pub kind: ArchiveKind,
    /// Link/device/FIFO entries that were safely skipped instead of extracted.
    pub skipped: SkippedEntries,
    pub(crate) last_used: AtomicU64,
}

impl Extracted {
    pub(crate) fn touch(&self, tick: u64) {
        self.last_used.store(tick, Ordering::Relaxed);
    }

    pub(crate) fn last_used(&self) -> u64 {
        self.last_used.load(Ordering::Relaxed)
    }
}

pub(crate) struct ExtractedMeta {
    pub(crate) bytes: u64,
    pub(crate) entries: usize,
    pub(crate) skipped: SkippedEntries,
}

#[derive(Default)]
pub(crate) struct Budget {
    pub(crate) bytes: u64,
    pub(crate) entries: usize,
    seen: HashSet<String>,
    pub(crate) skipped: SkippedEntries,
    pub(crate) limits: ArchiveLimits,
}

impl Budget {
    pub(crate) fn with_limits(limits: ArchiveLimits) -> Self {
        Self {
            limits,
            ..Self::default()
        }
    }

    pub(crate) fn add_entry(&mut self, rel: &Path) -> Result<(), ArchiveError> {
        self.entries += 1;
        if self.entries > self.limits.max_entries {
            return Err(ArchiveError::too_large(format!(
                "压缩包条目超过 {} 个",
                self.limits.max_entries
            )));
        }
        let key = if cfg!(windows) {
            rel.to_string_lossy().to_lowercase()
        } else {
            rel.to_string_lossy().into_owned()
        };
        if !self.seen.insert(key) {
            return Err(ArchiveError::new("压缩包包含重复路径"));
        }
        Ok(())
    }

    pub(crate) fn skip(&mut self, kind: SkipKind) {
        match kind {
            SkipKind::Symlink => self.skipped.symlinks += 1,
            SkipKind::Hardlink => self.skipped.hardlinks += 1,
            SkipKind::Special => self.skipped.special += 1,
        }
    }
}
