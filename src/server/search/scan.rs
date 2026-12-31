//! Deterministic scan core for global search.
//!
//! A page walks `WalkDir::new(root).follow_links(false).sort_by_file_name()`,
//! yields path and content hits, applies the fixed budgets and sorts the
//! collected entries. The walk covers every real directory (no name-based
//! skip list) and yields directory hits as well as file hits. Symbolic links,
//! archives, binary/media/oversized files and special entries (FIFO, socket,
//! device) match by path only and are never read. Pagination resumes by
//! skipping walk entries, so the skipped prefix is neither re-read nor
//! charged to the page's budgets. `content_only` pages keep the same walk and
//! budgets but only return files with content matches (no directories and no
//! path-only hits). The name scope instead walks the whole tree without
//! reading file content, ranks path matches globally and pages by offset.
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
    /// First match char span in the displayed physical line (0-based, end
    /// exclusive), including whitespace trimmed from the start before matching.
    pub match_start: usize,
    pub match_end: usize,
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
    scan_walk_page(root, query, budget, resume_entries, false)
}

/// Scan one content-only page: the same walk, budgets, cursor skip and
/// lookahead as [`scan_root_page`], but only ordinary files with at least one
/// matched content line are returned. Directories and path-only files are
/// skipped (they still occupy walk entries for cursor resumption), and page
/// ordering is by lowercased path (there is no path-match section).
pub fn scan_content_page(
    root: &Path,
    query: &str,
    budget: &SearchBudget,
    resume_entries: usize,
) -> ScanOutcome {
    scan_walk_page(root, query, budget, resume_entries, true)
}

fn scan_walk_page(
    root: &Path,
    query: &str,
    budget: &SearchBudget,
    resume_entries: usize,
    content_only: bool,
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
                // Content-scope pages never return directory rows.
                if content_only {
                    continue;
                }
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
            if content_only {
                // Content scope: only files with matched content lines; a
                // symlink or special entry never has content.
                if !regular || line_count == 0 {
                    continue;
                }
            } else if !path_match && line_count == 0 {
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
    let next_skip = next_walk_skip(stop, last_hit_end, resume_entries, page_entries);
    sort_walk_items(&mut items, content_only);
    ScanOutcome {
        items,
        partial: matches!(stop, StopReason::Files | StopReason::Time),
        stop,
        next_skip,
        scanned_files,
        took_ms: started.elapsed().as_millis() as u64,
    }
}

/// Walk position the next page resumes at, or `None` when the walk is done
/// or already unreachable. See the caller for why a budget that expires before
/// any entry is consumed cannot advance.
fn next_walk_skip(
    stop: StopReason,
    last_hit_end: Option<usize>,
    resume_entries: usize,
    page_entries: usize,
) -> Option<usize> {
    match stop {
        StopReason::Complete => None,
        // Resume after the last returned hit, so the lookahead hit is returned
        // first on the next page. With a zero result cap no hit is ever
        // returned, so consume the lookahead entry to make progress.
        StopReason::Results => Some(last_hit_end.unwrap_or(resume_entries + page_entries)),
        // Resume at the first entry not processed on this page.
        StopReason::Files | StopReason::Time => {
            let position = resume_entries + page_entries;
            (position > resume_entries).then_some(position)
        }
    }
}

/// Sort one walk page: path order only for content-only pages, otherwise path
/// matches before content-only hits and then path order.
fn sort_walk_items(items: &mut [ScanHit], content_only: bool) {
    items.sort_by(|left, right| {
        let path_order = left
            .path
            .to_lowercase()
            .cmp(&right.path.to_lowercase())
            .then_with(|| left.path.cmp(&right.path));
        if content_only {
            path_order
        } else {
            right.path_match.cmp(&left.path_match).then(path_order)
        }
    });
}

/// Result of one name-scope page. `next_offset` is the global rank offset the
/// next page starts at; `None` when the walk is complete or timed out.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NameOutcome {
    pub items: Vec<ScanHit>,
    /// True only when the path walk hit this page's time budget before reaching
    /// the natural end of the tree (no cursor is issued in that case).
    pub partial: bool,
    pub stop: StopReason,
    pub next_offset: Option<usize>,
    /// Ordinary files visited by the path walk (metadata only, never read).
    pub scanned_files: usize,
    pub took_ms: u64,
}

/// Scan one name-scope page of `root` for `query`.
///
/// The walk covers every real directory (same scope as the directory listing)
/// but never reads file content. Entries whose root-relative path contains the
/// trimmed, lowercased query are ranked globally:
///
/// 1. basename tier: exact match, prefix match, substring match, path-only;
/// 2. fewer path segments first;
/// 3. lowercased path, then original path.
///
/// Directories and files share one ranked list; directories match by their
/// relative path (no trailing slash is added for matching) and never read
/// content. The page is `offset..offset + max_result_files` of that global
/// order; `next_offset` continues it. Unlike walk pages, there is no per-page
/// file cap; `budget.time_budget` only guards the full-tree walk.
pub fn scan_names_page(
    root: &Path,
    query: &str,
    budget: &SearchBudget,
    offset: usize,
) -> NameOutcome {
    let started = Instant::now();
    let query_lower = query.trim().to_lowercase();
    let mut ranked: Vec<(u8, usize, String, ScanHit)> = Vec::new();
    let mut scanned_files = 0usize;
    let mut timed_out = false;
    if !query_lower.is_empty() {
        let walker = WalkDir::new(root)
            .follow_links(false)
            .sort_by_file_name()
            .into_iter();
        for item in walker {
            if started.elapsed() >= budget.time_budget {
                timed_out = true;
                break;
            }
            let Ok(entry) = item else {
                continue;
            };
            // The root itself has no relative path and is never a hit.
            if entry.depth() == 0 {
                continue;
            }
            let file_type = entry.file_type();
            let regular = file_type.is_file();
            if regular {
                scanned_files += 1;
            }
            let Some(rel) = relative_path(root, entry.path()) else {
                continue;
            };
            let rel_lower = rel.to_lowercase();
            if !rel_lower.contains(&query_lower) {
                continue;
            }
            let name = rel.rsplit('/').next().unwrap_or("");
            let base_lower = name.to_lowercase();
            let tier: u8 = if base_lower == query_lower {
                0
            } else if base_lower.starts_with(&query_lower) {
                1
            } else if base_lower.contains(&query_lower) {
                2
            } else {
                3
            };
            let depth = rel.split('/').count();
            let class = file_types::class_for_name(name);
            let kind = if file_type.is_dir() {
                HitKind::Dir
            } else {
                HitKind::File
            };
            // A directory's relative path matches without a trailing slash;
            // symlinks and special entries are file rows by name/path only.
            ranked.push((
                tier,
                depth,
                rel_lower,
                ScanHit {
                    path: rel,
                    kind,
                    path_match: true,
                    class,
                    line_count: 0,
                    lines: Vec::new(),
                },
            ));
        }
    }
    ranked.sort_by(|left, right| {
        left.0
            .cmp(&right.0)
            .then_with(|| left.1.cmp(&right.1))
            .then_with(|| left.2.cmp(&right.2))
            .then_with(|| left.3.path.cmp(&right.3.path))
    });
    let total = ranked.len();
    let start = offset.min(total);
    let end = (start + budget.max_result_files).min(total);
    let items: Vec<ScanHit> = ranked
        .into_iter()
        .skip(start)
        .take(end - start)
        .map(|(_, _, _, hit)| hit)
        .collect();
    let has_more = !timed_out && end < total;
    NameOutcome {
        items,
        partial: timed_out,
        stop: if timed_out {
            StopReason::Time
        } else if has_more {
            StopReason::Results
        } else {
            StopReason::Complete
        },
        next_offset: has_more.then_some(end),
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
        let display = raw.strip_suffix('\r').unwrap_or(raw);
        let line = display.trim();
        if !snippet::matches(line, query_lower) {
            continue;
        }
        line_count += 1;
        if lines.len() < MAX_LINES_PER_FILE {
            // Offsets in the displayed line: add back whitespace trimmed from
            // the start so a source-page highlight lands on the real match.
            let lead = display.chars().count() - display.trim_start().chars().count();
            let snip = snippet::snippet(line, query_lower);
            lines.push(ScanLine {
                line: index + 1,
                text: snip.text,
                match_start: lead + snip.match_start,
                match_end: lead + snip.match_end,
            });
        }
    }
    (line_count, lines)
}
