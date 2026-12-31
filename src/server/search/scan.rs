//! Deterministic scan core for global search.
//!
//! A page walks `WalkDir::new(root).follow_links(false).sort_by_file_name()`,
//! yields path and content hits, applies the fixed budgets and sorts the
//! collected entries. The walk covers every real directory (no name-based
//! skip list) and yields directory hits as well as file hits. Symbolic links,
//! archives, binary/media/oversized files and special entries (FIFO, socket,
//! device) match by path only and are never read. Pagination resumes by
//! skipping walk entries, so the skipped prefix is neither re-read nor
//! charged to the page's budgets.
//! The HTTP handler passes [`SearchBudget::default`]; unit tests inject small
//! budgets through the same public functions.

use std::path::{Component, Path};
use std::time::{Duration, Instant};

use walkdir::WalkDir;

use crate::file_types::{self, FileClass};

use super::snippet;
use super::text;
use super::{MAX_FILES_SCANNED, MAX_LINES_PER_FILE, MAX_RESULT_FILES, TIME_BUDGET_MS};

/// Why a page stopped before the walk ended.
///
/// `Results` means the page is full and more hits remain (the next page
/// resumes after the last returned hit); `Files`/`Time` mean the page's own
/// budget ran out. `Complete` means the walk reached its natural end.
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
    /// Whether this hit is a real directory (name/path match only).
    pub kind: HitKind,
    pub path_match: bool,
    /// File class deciding the line-link form (`Html`/`Xhtml` use `?raw=1`).
    pub class: FileClass,
    /// All matched content lines, including lines beyond the returned ones.
    pub line_count: usize,
    /// Up to [`MAX_LINES_PER_FILE`] snippets in ascending line order.
    pub lines: Vec<ScanLine>,
}

/// Kind of a search hit: an ordinary file row or a directory row. The walk
/// never enters archives, symlink targets or special files, so every hit is a
/// real entry directly below the current root.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HitKind {
    File,
    Dir,
}

impl HitKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::File => "file",
            Self::Dir => "dir",
        }
    }
}

/// Result of one scan page.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ScanOutcome {
    pub items: Vec<ScanHit>,
    /// True only when this page stopped on the per-page file/time budget.
    /// A full page (`stop == Results`) is not partial: the rest is reachable
    /// through `next_skip`. Kept as a diagnostic; the UI does not use it.
    pub partial: bool,
    pub stop: StopReason,
    /// Walk entries the next page must skip to continue after this page.
    /// `None` when the walk is complete or when a stopped page consumed no
    /// entry at all (a non-advancing cursor would loop forever).
    pub next_skip: Option<usize>,
    /// Ordinary files actually inspected (including binary/oversized/undecodable
    /// files whose content was skipped); directories, links and special files
    /// are never counted (they only contribute path matches). Only files on
    /// this page count; the skipped prefix is free and lookahead files examined
    /// before a full page are charged here.
    pub scanned_files: usize,
    pub took_ms: u64,
}

/// Scan the first page of `root` for `query` and return bounded, sorted results.
///
/// `query` is trimmed defensively; the handler validates it before calling.
/// An empty query returns an empty complete result.
pub fn scan_root(root: &Path, query: &str, budget: &SearchBudget) -> ScanOutcome {
    scan_root_page(root, query, budget, 0)
}

/// Scan one page of `root` for `query`, resuming after the first
/// `resume_entries` walk entries the walker yields.
///
/// The skipped prefix is not read and does not consume the page's file or
/// time budget; the page gets a fresh budget. `resume_entries` is the
/// `next_skip` of the previous page (0 for the first page).
pub fn scan_root_page(
    root: &Path,
    query: &str,
    budget: &SearchBudget,
    resume_entries: usize,
) -> ScanOutcome {
    let started = Instant::now();
    let query_lower = query.trim().to_lowercase();
    let mut items: Vec<ScanHit> = Vec::new();
    let mut scanned_files = 0usize;
    let mut stop = StopReason::Complete;
    // Entries consumed on this page (after the skipped prefix).
    let mut page_entries = 0usize;
    // Global entry count just after the last hit pushed on this page; the
    // next page skips through it so the lookahead hit is returned exactly once.
    let mut last_hit_end: Option<usize> = None;
    if !query_lower.is_empty() {
        let walker = WalkDir::new(root)
            .follow_links(false)
            .sort_by_file_name()
            .into_iter();
        for (index, item) in walker.enumerate() {
            if index < resume_entries {
                continue;
            }
            let Ok(entry) = item else {
                // Walk errors still occupy an entry slot so the next page
                // resumes at the same place.
                page_entries += 1;
                continue;
            };
            // Budgets are checked at the start of every entry on this page: a
            // reached file or time budget stops before consuming the current
            // entry (the next page starts there); reaching the limit on the
            // last entry finishes natural traversal and stays `complete`.
            if scanned_files >= budget.max_files_scanned {
                stop = StopReason::Files;
                break;
            }
            if started.elapsed() >= budget.time_budget {
                stop = StopReason::Time;
                break;
            }
            page_entries += 1;
            // The root itself is never a hit and is not counted as a file.
            if entry.depth() == 0 {
                continue;
            }
            let file_type = entry.file_type();
            // Only ordinary files are read and counted against the scan budget;
            // directories, symlinks and special entries match by path only.
            let regular = file_type.is_file();
            if regular {
                scanned_files += 1;
            }
            let Some(rel) = relative_path(root, entry.path()) else {
                continue;
            };
            let name = rel.rsplit('/').next().unwrap_or("");
            let class = file_types::class_for_name(name);
            let path_match = rel.to_lowercase().contains(&query_lower);
            if file_type.is_dir() {
                // Directories are hits by name/path only: no content, no
                // content lines and no symlink traversal.
                if !path_match {
                    continue;
                }
                if items.len() >= budget.max_result_files {
                    stop = StopReason::Results;
                    break;
                }
                items.push(ScanHit {
                    path: rel,
                    kind: HitKind::Dir,
                    path_match: true,
                    class,
                    line_count: 0,
                    lines: Vec::new(),
                });
                last_hit_end = Some(index + 1);
                continue;
            }
            let (line_count, lines) = if regular {
                match text::read_text(entry.path(), class) {
                    Some(content) => scan_content(&content, &query_lower),
                    None => (0, Vec::new()),
                }
            } else {
                // Symlinks (never followed) and special entries (FIFO, socket,
                // device) are ordinary file rows on the directory page; search
                // matches their names/paths only and never reads them.
                (0, Vec::new())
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
                kind: HitKind::File,
                path_match,
                class,
                line_count,
                lines,
            });
            last_hit_end = Some(index + 1);
        }
    }
    let next_skip = match stop {
        StopReason::Complete => None,
        // Resume after the last returned hit, so the lookahead hit is returned
        // first on the next page. With a zero result cap no hit is ever
        // returned, so consume the lookahead entry to make progress.
        StopReason::Results => Some(last_hit_end.unwrap_or(resume_entries + page_entries)),
        // Resume at the first entry not processed on this page. A budget that
        // expires before any entry is consumed cannot advance: report no more.
        StopReason::Files | StopReason::Time => {
            let position = resume_entries + page_entries;
            (position > resume_entries).then_some(position)
        }
    };
    items.sort_by(|left, right| {
        right
            .path_match
            .cmp(&left.path_match)
            .then_with(|| left.path.to_lowercase().cmp(&right.path.to_lowercase()))
            .then_with(|| left.path.cmp(&right.path))
    });
    ScanOutcome {
        items,
        partial: matches!(stop, StopReason::Files | StopReason::Time),
        stop,
        next_skip,
        scanned_files,
        took_ms: started.elapsed().as_millis() as u64,
    }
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
