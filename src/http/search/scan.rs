//! Deterministic streaming scan core for global search.
//!
//! One request walks `WalkDir::new(root).follow_links(false).sort_by_file_name()`
//! to its natural end and streams every hit through a [`StreamSink`]: there is
//! no file/time budget, no page limit, no per-file line cap and no automatic
//! stop. The walk covers every real directory (no name-based skip list).
//! Symbolic links, archives, binary/media/oversized files and special entries
//! (FIFO, socket, device) match by path only and are never read. The content
//! scope streams one hit per matched physical line, in walk order and
//! ascending line order within a file, as soon as each line is decoded; lines
//! keep their complete displayed text and files of any size are decoded in
//! chunks (see [`text`]). The name scope walks the whole tree without reading
//! file content and emits the globally ranked entries once the walk is done
//! (basename tier, depth, lowercased path, original path). The only stop
//! conditions are the natural end of the walk and a sink that asks to stop
//! (client disconnected).

use std::path::{Component, Path};
use std::time::Instant;

use walkdir::WalkDir;

use crate::core::file_types::{self, FileClass};

use crate::http::search::PROGRESS_EVERY_FILES;
use crate::http::search::snippet;
use crate::http::search::text;

/// Receiver of streamed scan results.
///
/// Implementations return `false` to stop the scan (the client is gone);
/// [`StreamSink::stopped`] lets a scan notice a closed connection at every
/// walk entry and before every emitted line even when no event is being sent.
pub trait StreamSink {
    /// Deliver one hit (a name entry or one content line) in scope order;
    /// `false` stops the scan.
    fn hit(&mut self, hit: &StreamHit) -> bool;
    /// Heartbeat after every [`PROGRESS_EVERY_FILES`] ordinary files; `false` stops.
    fn progress(&mut self, scanned_files: usize) -> bool;
    /// True once the client is gone; checked at every walk entry and line.
    fn stopped(&self) -> bool {
        false
    }
}

/// What one stream did before it ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct StreamSummary {
    /// True only when the walk reached its natural end; false when the sink
    /// or the client stopped the scan early.
    pub complete: bool,
    /// Ordinary files actually inspected (including binary/undecodable files
    /// whose content was skipped); directories, links and special files are
    /// never counted (they only contribute path matches).
    pub scanned_files: usize,
    pub took_ms: u64,
}

/// A hit delivered by a scan: either a name-scope file/directory row or one
/// content-scope matched physical line.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum StreamHit {
    /// A file or directory row in the name scope (`kind` = `file`/`dir`).
    Entry(ScanHit),
    /// One matched physical line in the content scope (`kind` = `line`).
    Line(LineHit),
}

/// One matching file or directory row in the name scope.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ScanHit {
    /// Root-relative path with `/` separators.
    pub path: String,
    /// Whether this hit is a real directory (name/path match only).
    pub kind: HitKind,
    /// Always true: the name scope only emits entries whose path matched.
    pub path_match: bool,
}

/// One matched content line in the content scope.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LineHit {
    /// Root-relative path with `/` separators.
    pub path: String,
    /// File class deciding the line-link form (`Html`/`Xhtml`/`Markdown` use
    /// `?raw=1`).
    pub class: FileClass,
    /// Physical line number, 1-based.
    pub line: usize,
    /// Complete displayed physical line: split on `\n`, trailing `\r` removed,
    /// leading whitespace and the full text preserved (never trimmed or
    /// truncated).
    pub text: String,
    /// First match char span in the displayed line (0-based, end exclusive),
    /// including leading whitespace.
    pub match_start: usize,
    pub match_end: usize,
    /// False when the file exceeds `--max-preview` (then the line links to the
    /// ordinary file page and does not locate); true otherwise (`--max-preview=0`
    /// means unlimited, so always true).
    pub locate: bool,
}

/// Kind of a name-scope hit: an ordinary file row or a directory row. The walk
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

/// Stream the content scope of `root` for `query`.
///
/// Emits one [`LineHit`] per matched physical line of every ordinary text file
/// in walk order (the walk is sorted by file name at each level) and ascending
/// line order within a file; directories, path-only hits, links and special
/// entries are absent. Each file is decoded in chunks and hits are emitted as
/// soon as a line matches. There is no query length, file size, line count or
/// line length limit: `max_preview` only decides whether lines can be located
/// (`locate = false` when `max_preview > 0 && size > max_preview`; `0` means
/// unlimited). No budget, no page limit and no automatic stop: the scan ends
/// at the natural end of the walk or when the sink/client stops it. `query` is
/// trimmed defensively; an empty query emits nothing and reports a complete
/// scan with zero scanned files.
pub fn stream_content(
    root: &Path,
    query: &str,
    max_preview: u64,
    sink: &mut dyn StreamSink,
) -> StreamSummary {
    let started = Instant::now();
    let query_lower = query.trim().to_lowercase();
    let mut scanned_files = 0usize;
    let mut complete = true;
    if !query_lower.is_empty() {
        let walker = WalkDir::new(root)
            .follow_links(false)
            .sort_by_file_name()
            .into_iter();
        for item in walker {
            if sink.stopped() {
                complete = false;
                break;
            }
            let Ok(entry) = item else {
                // Unreadable entries are skipped; the walk continues.
                continue;
            };
            // The root itself is never a hit and is not counted as a file.
            if entry.depth() == 0 {
                continue;
            }
            // Only ordinary files are read and counted; directories, symlinks
            // and special entries never contribute content.
            if !entry.file_type().is_file() {
                continue;
            }
            scanned_files += 1;
            if scanned_files.is_multiple_of(PROGRESS_EVERY_FILES) && !sink.progress(scanned_files) {
                complete = false;
                break;
            }
            let Some(rel) = relative_path(root, entry.path()) else {
                continue;
            };
            let name = rel.rsplit('/').next().unwrap_or("");
            let class = file_types::class_for_name(name);
            // File size from the walk metadata decides the link form once for
            // every matched line of this file; search never skips a file
            // because of its size.
            let size = entry.metadata().map(|meta| meta.len()).unwrap_or(0);
            let locate = max_preview == 0 || size <= max_preview;
            let mut stopped = false;
            text::stream_lines(entry.path(), class, &mut |line, displayed| {
                if sink.stopped() {
                    stopped = true;
                    return false;
                }
                let Some((match_start, match_end)) = snippet::first_match(displayed, &query_lower)
                else {
                    return true;
                };
                let hit = StreamHit::Line(LineHit {
                    path: rel.clone(),
                    class,
                    line,
                    text: displayed.to_string(),
                    match_start,
                    match_end,
                    locate,
                });
                if !sink.hit(&hit) {
                    stopped = true;
                    return false;
                }
                true
            });
            if stopped {
                complete = false;
                break;
            }
        }
    }
    StreamSummary {
        complete,
        scanned_files,
        took_ms: started.elapsed().as_millis() as u64,
    }
}

/// Stream the name scope of `root` for `query`.
///
/// The walk covers every real directory (same scope as the directory listing)
/// but never reads file content. Matching entries whose root-relative path
/// contains the trimmed, lowercased query are ranked globally and then emitted
/// in rank order:
///
/// 1. basename tier: exact match, prefix match, substring match, path-only;
/// 2. fewer path segments first;
/// 3. lowercased path, then original path.
///
/// Directories and files share one ranked list; directories match by their
/// relative path (no trailing slash is added for matching). The full ranking
/// needs the whole tree, so hits start after the walk finishes; a client that
/// disconnects during the walk stops at the next entry and receives nothing
/// further. No budget, no page limit and no automatic stop.
pub fn stream_names(root: &Path, query: &str, sink: &mut dyn StreamSink) -> StreamSummary {
    let started = Instant::now();
    let query_lower = query.trim().to_lowercase();
    let mut ranked: Vec<(u8, usize, String, ScanHit)> = Vec::new();
    let mut scanned_files = 0usize;
    let mut complete = true;
    if !query_lower.is_empty() {
        let walker = WalkDir::new(root)
            .follow_links(false)
            .sort_by_file_name()
            .into_iter();
        for item in walker {
            if sink.stopped() {
                complete = false;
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
            if file_type.is_file() {
                scanned_files += 1;
                if scanned_files.is_multiple_of(PROGRESS_EVERY_FILES)
                    && !sink.progress(scanned_files)
                {
                    complete = false;
                    break;
                }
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
                },
            ));
        }
    }
    if complete {
        ranked.sort_by(|left, right| {
            left.0
                .cmp(&right.0)
                .then_with(|| left.1.cmp(&right.1))
                .then_with(|| left.2.cmp(&right.2))
                .then_with(|| left.3.path.cmp(&right.3.path))
        });
        for (_, _, _, hit) in ranked {
            if sink.stopped() || !sink.hit(&StreamHit::Entry(hit)) {
                complete = false;
                break;
            }
        }
    }
    StreamSummary {
        complete,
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
