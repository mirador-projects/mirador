//! Single implementation of path-safety rules shared by HTTP routing, archive
//! extraction/walking, navigation, offline export and the unlock endpoint.
//!
//! Three layers are exposed:
//!
//! 1. **Lexical policies** (no filesystem access): [`normalize_rel`] /
//!    [`normalize_rel_with`] validate a decoded, root-relative path string;
//!    [`archive_entry_path`] is the single archive-entry parser behind
//!    `archive::safe_entry_path` and the extraction path resolver.
//! 2. **Filesystem containment**: [`resolve_under_async`] canonicalizes a
//!    request path and requires it to
//!    stay under the root, and [`is_contained`] is the one containment
//!    predicate every other caller uses after canonicalizing its own target.
//! 3. **Document links**: [`resolve_doc_link`] is the shared rule for
//!    Markdown link targets and offline package links: trim, keep external
//!    schemes / `#` / `//` verbatim, split the raw `?`/`#` suffix, decode
//!    (caller-specific rounds/strictness via [`LinkRules`]), fold empty/`.`
//!    segments, reject `..` that climbs above the document root, and treat a
//!    leading `/` as root-relative. The Markdown renderer encodes returned
//!    segments once via [`encode_link_segments`]; the offline exporter maps
//!    them to package paths. Behavior differences are explicit switches in
//!    [`LinkRules`], never a second implementation.
//!
//! Entry points keep their existing error categories by mapping the error
//! enums here; a caller-specific lexical rule (for example navigation allowing
//! redundant empty segments, or the unlock target allowing a trailing slash)
//! is expressed through [`RelRules`] instead of a second implementation.

use std::path::{Path, PathBuf};

use percent_encoding::{AsciiSet, CONTROLS, percent_decode_str, utf8_percent_encode};

/// Whether a `:` inside a path segment is rejected.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ColonPolicy {
    /// Allow `:` (it is an ordinary character on Unix and the caller already
    /// decided not to treat it as a drive/stream separator).
    Allow,
    /// Reject `:` only on Windows, matching the historical navigation rule.
    RejectOnWindows,
    /// Always reject `:` (archive entries: drive letters and alternate streams).
    Reject,
}

/// Strip leading `/` characters from a decoded path (the root-relative
/// convention shared by the unlock target and archive access state).
pub fn trim_leading_slashes(raw: &str) -> &str {
    raw.trim_start_matches('/')
}

/// Whether `raw` is an absolute filesystem path on the platform running this
/// server. This is the single rule shared by settings-page path validation
/// (TLS and formatter paths), `plugins.toml` loading and the client
/// `platform` metadata: Unix accepts POSIX `/…` paths only; Windows accepts
/// drive-qualified and UNC absolute paths.
pub fn is_server_absolute_path(raw: &str) -> bool {
    let raw = raw.trim();
    !raw.is_empty() && Path::new(raw).is_absolute()
}

/// Lower-case platform name embedded in the settings metadata manifest so the
/// client applies the same absolute-path rule as the server.
pub fn server_path_style() -> &'static str {
    if cfg!(windows) { "windows" } else { "unix" }
}

/// Lexical validation options for [`normalize_rel_with`].
///
/// Regardless of these options, an empty input, NUL, backslash and `..`
/// segments are always rejected by the lexical normalizer.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RelRules {
    /// Reject empty segments (`a//b`, leading/trailing `/`) instead of skipping
    /// them.
    pub reject_empty_segments: bool,
    /// Reject `.` segments instead of skipping them.
    pub reject_dot: bool,
    /// Reject a leading `/` as an absolute path.
    pub reject_absolute: bool,
    /// Reject CR/LF anywhere in the input.
    pub reject_newlines: bool,
    /// Colon handling for path segments.
    pub colon: ColonPolicy,
}

impl RelRules {
    /// Strict root-relative path used by offline export: no empty/`.`/`..`
    /// segment, no NUL/backslash, no leading `/`; `:` stays an ordinary
    /// character; newlines are not separately rejected.
    pub const OFFLINE: Self = Self {
        reject_empty_segments: true,
        reject_dot: true,
        reject_absolute: true,
        reject_newlines: false,
        colon: ColonPolicy::Allow,
    };

    /// Navigation `dir=` / `active=` paths: empty and `.` segments are
    /// skipped, `..` is rejected, leading `/` and NUL/backslash are rejected,
    /// and `:` is rejected on Windows only.
    pub const NAVIGATION: Self = Self {
        reject_empty_segments: false,
        reject_dot: false,
        reject_absolute: true,
        reject_newlines: false,
        colon: ColonPolicy::RejectOnWindows,
    };

    /// Archive entry names: empty and `.` segments are skipped, `..`, NUL,
    /// backslash and `:` are rejected; a leading `/` or `\` is handled by
    /// [`archive_entry_path`] as an illegal path before this normalizer runs.
    pub const ARCHIVE_ENTRY: Self = Self {
        reject_empty_segments: false,
        reject_dot: false,
        reject_absolute: true,
        reject_newlines: false,
        colon: ColonPolicy::Reject,
    };

    /// Unlock POST target carried in the form body: the caller trims leading
    /// `/` first; empty segments/trailing slash are preserved, `.`/`..`, NUL,
    /// backslash and CR/LF are rejected, and `:` is allowed at this stage
    /// (archive entry policy decides it later).
    pub const UNLOCK_TARGET: Self = Self {
        reject_empty_segments: false,
        reject_dot: true,
        reject_absolute: false,
        reject_newlines: true,
        colon: ColonPolicy::Allow,
    };
}

/// Why a lexical relative-path validation failed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RelError {
    /// Empty input, or no usable components after skipping/allowing segments.
    Empty,
    /// The input contains NUL, backslash (or CR/LF when the policy forbids it).
    Illegal,
    /// The input starts with `/` (absolute path).
    Absolute,
    /// A `.` or `..` segment, or an empty segment where the policy rejects it.
    Traversal,
    /// A segment contains `:` where the policy rejects it.
    Colon,
}

/// Validate a decoded, root-relative path with the strict policy used by
/// offline export ([`RelRules::OFFLINE`]) and return its normalized segments.
///
/// Rejects empty input, NUL, backslash, a leading `/`, empty segments, `.`
/// and `..` segments; `:` and newlines are allowed. Callers that historically
/// accepted redundant segments or allow a trailing slash use
/// [`normalize_rel_with`] with the matching [`RelRules`] preset.
pub fn normalize_rel(rel: &str) -> Result<Vec<String>, RelError> {
    normalize_rel_with(rel, RelRules::OFFLINE)
}

/// Validate a relative path with explicit [`RelRules`] and return its
/// normalized segments. `..` is always rejected; use [`resolve_under_async`]
/// for request paths where `..` may move within the root.
pub fn normalize_rel_with(rel: &str, rules: RelRules) -> Result<Vec<String>, RelError> {
    if rel.is_empty() {
        return Err(RelError::Empty);
    }
    if rel.contains('\0')
        || rel.contains('\\')
        || (rules.reject_newlines && (rel.contains('\r') || rel.contains('\n')))
    {
        return Err(RelError::Illegal);
    }
    if rel.starts_with('/') && rules.reject_absolute {
        return Err(RelError::Absolute);
    }
    let mut parts = Vec::new();
    for segment in rel.split('/') {
        match segment {
            "" => {
                if rules.reject_empty_segments {
                    return Err(RelError::Traversal);
                }
            }
            "." => {
                if rules.reject_dot {
                    return Err(RelError::Traversal);
                }
            }
            ".." => return Err(RelError::Traversal),
            _ => {
                let colon_rejected = match rules.colon {
                    ColonPolicy::Allow => false,
                    ColonPolicy::Reject => true,
                    ColonPolicy::RejectOnWindows => cfg!(windows) && segment.contains(':'),
                };
                if colon_rejected && segment.contains(':') {
                    return Err(RelError::Colon);
                }
                parts.push(segment.to_string());
            }
        }
    }
    if parts.is_empty() {
        return Err(RelError::Empty);
    }
    Ok(parts)
}

// ---------------------------------------------------------------------------
// Document-relative links (Markdown MD-03 + offline export EXP-03/EXP-05)
// ---------------------------------------------------------------------------

/// How a document-link target is percent-decoded before lexical resolution.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LinkDecode {
    /// Markdown (MD-03): decode twice with strict UTF-8; a failure leaves the
    /// target untouched.
    TwiceStrict,
    /// Offline package (EXP-05): decode once with lossy UTF-8.
    OnceLossy,
}

/// Caller-specific switches for [`resolve_doc_link`].
///
/// Every other document-link rule is shared: trim the target, keep
/// empty/fragment-only/`//`/scheme targets verbatim, split the raw `?`/`#`
/// suffix at the first delimiter, fold `.`/empty segments away, reject `..`
/// that climbs above the document root, and treat a leading `/` as
/// root-relative. The differences between the Markdown renderer and the
/// offline exporter are explicit here instead of being reimplemented.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LinkRules {
    /// Percent-decoding rounds and UTF-8 strictness.
    pub decode: LinkDecode,
    /// Reject NUL in the decoded path (offline filesystem target rule).
    pub reject_nul: bool,
    /// Treat `\` as a segment separator after decoding (offline path rule)
    /// instead of a literal segment character (Markdown encodes it as `%5C`).
    pub backslash_separates: bool,
    /// Trim whitespace around the path part after suffix splitting (offline)
    /// instead of trimming only the whole target (Markdown).
    pub trim_path: bool,
    /// Reject a decoded path that is still absolute after one leading `/` is
    /// consumed (`//x`, or a Windows drive prefix). The offline exporter
    /// historically fed the decoded path through `Path::components`, which
    /// refused root and drive prefixes.
    pub reject_decoded_absolute: bool,
}

impl LinkRules {
    /// Markdown renderer (MD-03): double strict decode, literal backslashes,
    /// whole-target trim only, NUL left to the segment encoder.
    pub const MARKDOWN: Self = Self {
        decode: LinkDecode::TwiceStrict,
        reject_nul: false,
        backslash_separates: false,
        trim_path: false,
        reject_decoded_absolute: false,
    };

    /// Offline package rewriter (EXP-03/EXP-05): single lossy decode,
    /// backslashes as separators, trimmed path part, NUL/absolute rejected.
    pub const OFFLINE: Self = Self {
        decode: LinkDecode::OnceLossy,
        reject_nul: true,
        backslash_separates: true,
        trim_path: true,
        reject_decoded_absolute: true,
    };
}

/// Result of resolving a document-relative link target.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LinkResolution {
    /// Keep the original (trimmed) target: empty, fragment-only, scheme or
    /// protocol-relative URL, an escaping `..`, a decode/NUL failure, or a
    /// decoded absolute path rejected by the rules.
    Verbatim,
    /// Query/fragment-only target: the link points at the current document.
    /// The Markdown renderer rewrites it to the document path; the offline
    /// exporter keeps it verbatim (already relative to the page).
    CurrentDoc { suffix: String },
    /// Normalized root-relative segments plus the raw query/fragment suffix.
    /// An empty segment list is a root/directory reference: the renderer emits
    /// its prefix, the offline exporter treats it as unresolved.
    InRoot {
        segments: Vec<String>,
        suffix: String,
    },
}

/// Split a trimmed link target into its path part and raw suffix at the first
/// `?` or `#`; the suffix is preserved verbatim.
pub fn split_link_suffix(target: &str) -> (&str, &str) {
    match target.find(['?', '#']) {
        Some(index) => (&target[..index], &target[index..]),
        None => (target, ""),
    }
}

/// `true` when the target starts with a URL scheme (`^[A-Za-z][A-Za-z0-9+.-]*:`).
pub fn has_scheme(value: &str) -> bool {
    let mut chars = value.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    if !first.is_ascii_alphabetic() {
        return false;
    }
    for ch in chars {
        if ch == ':' {
            return true;
        }
        if !(ch.is_ascii_alphanumeric() || matches!(ch, '+' | '-' | '.')) {
            return false;
        }
    }
    false
}

fn decode_link_path(path: &str, rules: LinkRules) -> Option<String> {
    match rules.decode {
        LinkDecode::TwiceStrict => {
            let once = percent_decode_str(path).decode_utf8().ok()?.to_string();
            percent_decode_str(&once)
                .decode_utf8()
                .ok()
                .map(|twice| twice.into_owned())
        }
        LinkDecode::OnceLossy => Some(percent_decode_str(path).decode_utf8_lossy().into_owned()),
    }
}

/// `Path::components`-style absolute check for the offline rule: after one
/// leading `/` has been consumed, another leading `/` or a Windows drive
/// prefix would be a root/prefix component.
fn decoded_is_absolute(path: &str) -> bool {
    let relative = path.strip_prefix('/').unwrap_or(path);
    if relative.starts_with('/') {
        return true;
    }
    if !cfg!(windows) {
        return false;
    }
    let mut chars = relative.chars();
    matches!((chars.next(), chars.next()), (Some(first), Some(':')) if first.is_ascii_alphabetic())
}

fn doc_link_parent_segments(doc_rel: &str) -> Vec<String> {
    let mut segments: Vec<String> = doc_rel
        .split('/')
        .filter(|segment| !segment.is_empty())
        .map(str::to_string)
        .collect();
    segments.pop();
    segments
}

/// Resolve a document-relative link target against the document at `doc_rel`
/// (decoded, root-relative, without a leading slash) using the shared rules.
pub fn resolve_doc_link(raw: &str, doc_rel: &str, rules: LinkRules) -> LinkResolution {
    let target = raw.trim();
    if target.is_empty() || target.starts_with('#') || target.starts_with("//") {
        return LinkResolution::Verbatim;
    }
    let (raw_path, suffix) = split_link_suffix(target);
    let path = if rules.trim_path {
        raw_path.trim()
    } else {
        raw_path
    };
    if path.is_empty() {
        return LinkResolution::CurrentDoc {
            suffix: suffix.to_string(),
        };
    }
    if has_scheme(path) {
        return LinkResolution::Verbatim;
    }
    let Some(mut decoded) = decode_link_path(path, rules) else {
        return LinkResolution::Verbatim;
    };
    if rules.backslash_separates {
        decoded = decoded.replace('\\', "/");
    }
    if rules.reject_nul && decoded.contains('\0') {
        return LinkResolution::Verbatim;
    }
    if rules.reject_decoded_absolute && decoded_is_absolute(&decoded) {
        return LinkResolution::Verbatim;
    }
    let root_relative = decoded.starts_with('/');
    let mut segments = if root_relative {
        Vec::new()
    } else {
        doc_link_parent_segments(doc_rel)
    };
    for segment in decoded.split('/') {
        match segment {
            "" | "." => {}
            ".." => {
                if segments.is_empty() {
                    return LinkResolution::Verbatim;
                }
                segments.pop();
            }
            _ => segments.push(segment.to_string()),
        }
    }
    LinkResolution::InRoot {
        segments,
        suffix: suffix.to_string(),
    }
}

/// Markdown URL segment encode set: everything unsafe inside a path segment is
/// percent-encoded once after link folding, while `&`, `+`, `,`, `;`, `=`,
/// `@`, `~` and parentheses stay literal.
const LINK_SEGMENT_SET: &AsciiSet = &CONTROLS
    .add(b' ')
    .add(b'"')
    .add(b'#')
    .add(b'<')
    .add(b'>')
    .add(b'?')
    .add(b'`')
    .add(b'{')
    .add(b'}')
    .add(b'%')
    .add(b'/')
    .add(b'\\')
    .add(b':');

/// Encode resolved link segments once for an href, joined with `/`.
pub fn encode_link_segments(segments: &[String]) -> String {
    segments
        .iter()
        .map(|segment| utf8_percent_encode(segment, LINK_SEGMENT_SET).to_string())
        .collect::<Vec<_>>()
        .join("/")
}

/// Encode a decoded document path (`doc_rel`) for a query-only link target:
/// empty segments are dropped and each remaining segment is encoded once.
pub fn encode_doc_path(doc_rel: &str) -> String {
    let segments: Vec<String> = doc_rel
        .split('/')
        .filter(|segment| !segment.is_empty())
        .map(str::to_string)
        .collect();
    encode_link_segments(&segments)
}

/// Why an archive entry path was rejected.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ArchiveEntryError {
    /// Empty name, NUL, or a leading `/` / `\`.
    Illegal,
    /// `..`, an embedded backslash, `:` or another escaping form.
    Outside,
    /// The name contained no usable component (and the caller did not allow a
    /// directory root entry).
    Empty,
}

/// Parse an archive entry name into a safe relative path.
///
/// This is the single implementation behind `archive::safe_entry_path`
/// (`allow_root_dir = false`) and the extraction path resolver
/// (`allow_root_dir = is_dir`). Behaviour matches the historical functions:
///
/// - empty name, NUL, leading `/` or leading `\` → `Illegal`;
/// - `.` and empty segments are skipped; `..`, a embedded `\`, or `:` →
///   `Outside`;
/// - no remaining component: a directory entry whose name consists only of
///   empty/`.` segments (`./`, `.`) returns `Ok(None)` when `allow_root_dir`
///   is true, otherwise `Empty`.
pub fn archive_entry_path(
    name: &str,
    allow_root_dir: bool,
) -> Result<Option<PathBuf>, ArchiveEntryError> {
    if name.is_empty() || name.contains('\0') || name.starts_with('/') || name.starts_with('\\') {
        return Err(ArchiveEntryError::Illegal);
    }
    match normalize_rel_with(name, RelRules::ARCHIVE_ENTRY) {
        Ok(parts) => Ok(Some(parts.iter().collect())),
        Err(RelError::Empty) => {
            if allow_root_dir && name.split('/').all(|part| part.is_empty() || part == ".") {
                Ok(None)
            } else {
                Err(ArchiveEntryError::Empty)
            }
        }
        Err(RelError::Illegal | RelError::Absolute) => {
            // After the leading checks above, the only way to reach Illegal is
            // an embedded backslash, which the historical parser classified as
            // an escaping path (`越界路径`).
            Err(ArchiveEntryError::Outside)
        }
        Err(RelError::Traversal | RelError::Colon) => Err(ArchiveEntryError::Outside),
    }
}

/// Why resolving a path under a root failed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ResolveError {
    /// A `..` segment tried to move above the root while normalizing.
    Escape,
    /// The target could not be canonicalized (missing or inaccessible).
    NotFound,
    /// The canonical target is outside the root.
    Outside,
}

/// True when `canonical` (a canonicalized path) stays inside `root_canon`.
///
/// Every caller that canonicalizes its own target uses this predicate so the
/// containment rule (component-wise `starts_with`, never string prefix) exists
/// once.
pub fn is_contained(canonical: &Path, root_canon: &Path) -> bool {
    canonical.starts_with(root_canon)
}

fn ensure_contained(canonical: &Path, root: &Path) -> Result<PathBuf, ResolveError> {
    if is_contained(canonical, root) {
        Ok(canonical.to_path_buf())
    } else {
        Err(ResolveError::Outside)
    }
}

/// Lexical part of request-path resolution: empty/`.` segments are skipped and
/// `..` moves upward while it remains inside `root`; an escaping `..` returns
/// [`ResolveError::Escape`].
fn lexical_under(root: &Path, rel: &str) -> Result<PathBuf, ResolveError> {
    let mut path = root.to_path_buf();
    let mut depth = 0usize;
    for segment in rel.split('/') {
        match segment {
            "" | "." => {}
            ".." => {
                if depth == 0 {
                    return Err(ResolveError::Escape);
                }
                path.pop();
                depth -= 1;
            }
            _ => {
                path.push(segment);
                depth += 1;
            }
        }
    }
    Ok(path)
}

/// Resolve a request-style relative path under `root`: normalize `.`/`..`
/// (escaping above the root is [`ResolveError::Escape`]), canonicalize, and
/// require [`is_contained`]. The returned path is canonical. An empty `rel`
/// resolves to `root` itself without canonicalization, matching the
/// historical request handler.
pub async fn resolve_under_async(root: &Path, rel: &str) -> Result<PathBuf, ResolveError> {
    if rel.is_empty() {
        return Ok(root.to_path_buf());
    }
    let path = lexical_under(root, rel)?;
    let canonical = tokio::fs::canonicalize(&path)
        .await
        .map_err(|_| ResolveError::NotFound)?;
    ensure_contained(&canonical, root)
}

/// Lexically resolve an archive symlink target against the parent of `rel`
/// and report whether the result stays under the archive root.
///
/// Absolute targets and targets whose `..` climbs past the archive root are
/// refused; callers additionally reject empty/NUL/backslash/over-long targets
/// and verify the parent path consists of real directories.
#[cfg(unix)]
pub fn symlink_target_within_root(rel: &Path, target: &Path) -> bool {
    use std::path::Component;
    let mut depth = rel.parent().map_or(0, |parent| parent.components().count());
    for component in target.components() {
        match component {
            Component::CurDir => {}
            Component::ParentDir => {
                if depth == 0 {
                    return false;
                }
                depth -= 1;
            }
            Component::Normal(_) => depth += 1,
            Component::RootDir | Component::Prefix(_) => return false,
        }
    }
    true
}
