//! Deterministic scan core for global search.
//!
//! One pass over `WalkDir::new(root).follow_links(false).sort_by_file_name()`
//! yields path and content hits, applies the fixed budgets and sorts the
//! collected files. The HTTP handler passes [`SearchBudget::default`]; unit
//! tests inject small budgets through the same public function.

use std::path::{Component, Path};
use std::time::{Duration, Instant};

use walkdir::WalkDir;

use crate::file_types::{self, FileClass};

use super::snippet;
use super::text;
use super::{MAX_FILES_SCANNED, MAX_LINES_PER_FILE, MAX_RESULT_FILES, TIME_BUDGET_MS};

/// Directories skipped at any depth (in addition to `.`-prefixed names).
const SKIP_DIRS: [&str; 6] = [
    "node_modules",
    "target",
    "dist",
    "build",
    "__pycache__",
    "venv",
];

/// Why a scan stopped before the walk ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StopReason {
    Complete,
    Results,
    Files,
    Time,
}

impl StopReason {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Complete => "complete",
            Self::Results => "results",
            Self::Files => "files",
            Self::Time => "time",
        }
    }
}

/// Fixed scan budgets; [`SearchBudget::default`] uses the product constants.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SearchBudget {
    pub max_files_scanned: usize,
    pub time_budget: Duration,
    pub max_result_files: usize,
}

impl Default for SearchBudget {
    fn default() -> Self {
        Self {
            max_files_scanned: MAX_FILES_SCANNED,
            time_budget: Duration::from_millis(TIME_BUDGET_MS),
            max_result_files: MAX_RESULT_FILES,
        }
    }
}

/// One matched content line.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ScanLine {
    /// Physical line number, 1-based.
    pub line: usize,
    pub text: String,
}

/// One matching file, in final response order.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ScanHit {
    /// Root-relative path with `/` separators.
    pub path: String,
    pub path_match: bool,
    /// File class deciding the line-link form (`Html`/`Xhtml` use `?raw=1`).
    pub class: FileClass,
    /// All matched content lines, including lines beyond the returned ones.
    pub line_count: usize,
    /// Up to [`MAX_LINES_PER_FILE`] snippets in ascending line order.
    pub lines: Vec<ScanLine>,
}

/// Result of one scan.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ScanOutcome {
    pub items: Vec<ScanHit>,
    pub partial: bool,
    pub stop: StopReason,
    /// Ordinary files actually inspected (including binary/oversized/undecodable
    /// files whose content was skipped); directories, links and special files
    /// are never counted.
    pub scanned_files: usize,
    pub took_ms: u64,
}

/// Scan `root` for `query` and return bounded, sorted results.
///
/// `query` is trimmed defensively; the handler validates it before calling.
/// An empty query returns an empty complete result.
pub fn scan_root(root: &Path, query: &str, budget: &SearchBudget) -> ScanOutcome {
    let started = Instant::now();
    let query_lower = query.trim().to_lowercase();
    let mut items: Vec<ScanHit> = Vec::new();
    let mut scanned_files = 0usize;
    let mut stop = StopReason::Complete;
    if !query_lower.is_empty() {
        let walker = WalkDir::new(root)
            .follow_links(false)
            .sort_by_file_name()
            .into_iter()
            .filter_entry(skip_dir);
        for entry in walker {
            let Ok(entry) = entry else {
                continue;
            };
            // Budgets are checked at the start of every yielded walk entry:
            // if another entry remains, a reached file or time budget stops
            // the scan; reaching the limit on the last entry finishes natural
            // traversal and stays `complete`.
            if scanned_files >= budget.max_files_scanned {
                stop = StopReason::Files;
                break;
            }
            if started.elapsed() >= budget.time_budget {
                stop = StopReason::Time;
                break;
            }
            if !entry.file_type().is_file() {
                continue;
            }
            scanned_files += 1;
            let Some(rel) = relative_path(root, entry.path()) else {
                continue;
            };
            let name = rel.rsplit('/').next().unwrap_or("");
            let class = file_types::class_for_name(name);
            let path_match = rel.to_lowercase().contains(&query_lower);
            let (line_count, lines) = match text::read_text(entry.path(), class) {
                Some(content) => scan_content(&content, &query_lower),
                None => (0, Vec::new()),
            };
            if !path_match && line_count == 0 {
                continue;
            }
            if items.len() >= budget.max_result_files {
                stop = StopReason::Results;
                break;
            }
            items.push(ScanHit {
                path: rel,
                path_match,
                class,
                line_count,
                lines,
            });
        }
    }
    items.sort_by(|left, right| {
        right
            .path_match
            .cmp(&left.path_match)
            .then_with(|| left.path.to_lowercase().cmp(&right.path.to_lowercase()))
            .then_with(|| left.path.cmp(&right.path))
    });
    ScanOutcome {
        items,
        partial: stop != StopReason::Complete,
        stop,
        scanned_files,
        took_ms: started.elapsed().as_millis() as u64,
    }
}

fn skip_dir(entry: &walkdir::DirEntry) -> bool {
    if entry.depth() == 0 || !entry.file_type().is_dir() {
        return true;
    }
    let name = entry.file_name().to_string_lossy();
    !(name.starts_with('.') || SKIP_DIRS.contains(&name.as_ref()))
}

/// Root-relative `/`-separated path; non-UTF-8 names and names containing a
/// backslash or NUL are unsafe and never enter results.
fn relative_path(root: &Path, path: &Path) -> Option<String> {
    let rel = path.strip_prefix(root).ok()?;
    let mut parts: Vec<&str> = Vec::new();
    for component in rel.components() {
        match component {
            Component::Normal(name) => {
                let name = name.to_str()?;
                if name.is_empty() || name.contains('\\') || name.contains('\0') {
                    return None;
                }
                parts.push(name);
            }
            Component::CurDir => {}
            _ => return None,
        }
    }
    if parts.is_empty() {
        return None;
    }
    Some(parts.join("/"))
}

/// Match physical lines (split on `\n`, trailing `\r` dropped) against the
/// lowercased query. Every matched line counts toward `line_count`; only the
/// first [`MAX_LINES_PER_FILE`] snippets are returned.
fn scan_content(content: &str, query_lower: &str) -> (usize, Vec<ScanLine>) {
    let mut line_count = 0usize;
    let mut lines = Vec::new();
    for (index, raw) in content.split('\n').enumerate() {
        let line = raw.strip_suffix('\r').unwrap_or(raw).trim();
        if !snippet::matches(line, query_lower) {
            continue;
        }
        line_count += 1;
        if lines.len() < MAX_LINES_PER_FILE {
            lines.push(ScanLine {
                line: index + 1,
                text: snippet::snippet(line, query_lower),
            });
        }
    }
    (line_count, lines)
}
