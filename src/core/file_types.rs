//! Single registry of file-type facts used across the server.
//!
//! Each [`FileType`] bundles the source-page language label, highlight.js
//! language name, directory icon and text flag with the matching keys
//! (`file_names`, `file_prefixes`, `extensions`); matching is case-insensitive
//! (exact name, then name prefix, then last-dot extension). [`class_for_name`]
//! derives the shared HTTP/navigation/media class from the same keys, so MIME
//! detection, rows, navigation and media handling query this module; sniffing,
//! archive detection and `mime_guess` fallbacks stay in `src/http/mime.rs`.
//! The viewer-only `unsupported` media entry fallback
//! (`media_files::media_open_kind` -> `http::mime::is_media_mime_guess`) combines
//! `class_for_name` with that `mime.rs` fallback for binary extensions outside
//! this registry; it does not change the classes declared here.

use std::ffi::OsStr;
use std::path::Path;

/// One file type: display metadata, icon name and the keys that match it.
pub struct FileType {
    /// Source-page language label; `None` falls back to the plain-text label.
    pub label: Option<&'static str>,
    /// highlight.js language name; `None` emits no `language-*` class.
    pub highlight: Option<&'static str>,
    /// Embedded icon name from [`crate::core::file_icons`]; `None` uses `draft`.
    pub icon: Option<&'static str>,
    /// Whether files of this type are text (source pages, nav, text MIME).
    pub text: bool,
    /// Exact file names (lowercase).
    pub file_names: &'static [&'static str],
    /// File-name prefixes (lowercase, including the trailing dot).
    pub file_prefixes: &'static [&'static str],
    /// Extensions without the leading dot (lowercase).
    pub extensions: &'static [&'static str],
}

/// Every registered file type, in display-independent lookup order.
pub fn entries() -> &'static [FileType] {
    TYPES
}

/// Resolve a file name (not a full path) through the shared matching rules.
pub fn lookup(file_name: &str) -> Option<&'static FileType> {
    let name = file_name.to_ascii_lowercase();
    TYPES
        .iter()
        .find(|entry| entry.file_names.contains(&name.as_str()))
        .or_else(|| {
            TYPES.iter().find(|entry| {
                entry
                    .file_prefixes
                    .iter()
                    .any(|prefix| name.starts_with(prefix))
            })
        })
        .or_else(|| {
            let extension = extension_of(&name)?;
            TYPES
                .iter()
                .find(|entry| entry.extensions.contains(&extension))
        })
}

/// Source-page language label for a path, or `None` for the plain-text label.
pub fn label_for_path(path: &Path) -> Option<&'static str> {
    lookup(base_name(path)?).and_then(|entry| entry.label)
}

/// highlight.js language name for a path, or `None` when no class is emitted.
pub fn highlight_for_path(path: &Path) -> Option<&'static str> {
    lookup(base_name(path)?).and_then(|entry| entry.highlight)
}

/// Directory icon name for a file name, or `None` for the `draft` fallback.
pub fn icon_name(file_name: &str) -> Option<&'static str> {
    lookup(file_name).and_then(|entry| entry.icon)
}

/// Whether `ext` (with or without a leading dot) names a text type.
pub fn is_text_ext(ext: &str) -> bool {
    let ext = ext.trim_start_matches('.').to_ascii_lowercase();
    !ext.is_empty()
        && TYPES
            .iter()
            .any(|e| e.text && e.extensions.contains(&ext.as_str()))
}

/// Whether `name` resolves through [`lookup`] to a text type.
pub fn is_text_name(name: &str) -> bool {
    lookup(name).is_some_and(|entry| entry.text)
}

/// Coarse HTTP/navigation/media class shared by MIME detection, rows,
/// navigation and media handling; unlisted extensions use the `text` flag.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[rustfmt::skip]
pub enum FileClass {
    Markdown, Html, Xhtml, Image, Video, Audio, Pdf, Text, Binary,
}

/// Extensions not decided by the `text` flag: MED-01 media viewer kinds, the
/// main-origin HTML family (SEC-06), Markdown documents and PDF.
#[rustfmt::skip]
const CLASSIFIED: &[(&[&str], FileClass)] = &[
    (&["md", "markdown"], FileClass::Markdown),
    (&["html", "htm"], FileClass::Html),
    (&["xhtml", "xht"], FileClass::Xhtml),
    (&["pdf"], FileClass::Pdf),
    (&["png", "jpg", "jpeg", "gif", "webp", "avif", "bmp", "ico", "svg"], FileClass::Image),
    (&["mp4", "m4v", "webm", "ogv", "mov"], FileClass::Video),
    (&["mp3", "wav", "ogg", "oga", "flac", "m4a", "aac", "opus"], FileClass::Audio),
];

/// Classify a file name with the registry lookup rules (last-dot extension).
#[rustfmt::skip]
pub fn class_for_name(file_name: &str) -> FileClass {
    let name = file_name.to_ascii_lowercase();
    let by_ext = extension_of(&name).and_then(ext_class);
    by_ext.unwrap_or(if is_text_name(&name) { FileClass::Text } else { FileClass::Binary })
}

/// Classify a lowercase extension; `None` when the `text` flag decides.
fn ext_class(ext: &str) -> Option<FileClass> {
    let ext = ext.trim_start_matches('.').to_ascii_lowercase();
    let (_, class) = CLASSIFIED
        .iter()
        .find(|(exts, _)| exts.contains(&ext.as_str()))?;
    Some(*class)
}

/// Media viewer kind (`image`/`video`/`audio`) for a path, if any (MED-01).
pub fn media_kind(path: &Path) -> Option<&'static str> {
    match class_for_name(base_name(path)?) {
        FileClass::Image => Some("image"),
        FileClass::Video => Some("video"),
        FileClass::Audio => Some("audio"),
        _ => None,
    }
}

/// Whether `ext` is one of the image media extensions served raw (MED-01).
pub fn is_image_extension(ext: &str) -> bool {
    ext_class(ext) == Some(FileClass::Image)
}

/// Whether `ext` opens as a main-origin HTML/XHTML document (SEC-06).
pub fn is_html_extension(ext: &str) -> bool {
    html_mime_for_ext(ext).is_some()
}

/// Main-origin MIME for an HTML/XHTML extension, `None` for other types.
pub fn html_mime_for_ext(ext: &str) -> Option<&'static str> {
    match ext_class(ext)? {
        FileClass::Html => Some("text/html"),
        FileClass::Xhtml => Some("application/xhtml+xml"),
        _ => None,
    }
}

fn base_name(path: &Path) -> Option<&str> {
    path.file_name().and_then(OsStr::to_str)
}

fn extension_of(file_name: &str) -> Option<&str> {
    let (stem, extension) = file_name.rsplit_once('.')?;
    if stem.is_empty() || extension.is_empty() {
        return None;
    }
    Some(extension)
}

static TYPES: &[FileType] = &[
    // ---- Text / language types -------------------------------------------------
    FileType {
        label: Some("Markdown"),
        highlight: Some("markdown"),
        icon: Some("markdown"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["md", "markdown", "mdown", "mkd", "mdtext", "mdtxt"],
    },
    FileType {
        label: Some("MDX"),
        highlight: Some("markdown"),
        icon: Some("markdown"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["mdx"],
    },
    FileType {
        label: Some("reStructuredText"),
        highlight: None,
        icon: Some("document"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["rst"],
    },
    FileType {
        label: Some("JSON"),
        highlight: Some("json"),
        icon: Some("json"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["json"],
    },
    FileType {
        label: Some("JSON5"),
        highlight: Some("json"),
        icon: Some("json"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["json5"],
    },
    FileType {
        label: Some("JSONC"),
        highlight: Some("json"),
        icon: Some("json"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["jsonc"],
    },
    FileType {
        label: Some("JSON Lines"),
        highlight: Some("json"),
        icon: Some("json"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["jsonl", "ndjson"],
    },
    FileType {
        label: Some("Web Manifest"),
        highlight: Some("json"),
        icon: Some("json"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["webmanifest"],
    },
    FileType {
        label: Some("JavaScript"),
        highlight: Some("javascript"),
        icon: Some("javascript"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["js", "mjs", "cjs", "jsx"],
    },
    FileType {
        label: Some("TypeScript"),
        highlight: Some("typescript"),
        icon: Some("typescript"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["ts", "tsx", "mts", "cts"],
    },
    FileType {
        label: Some("Python"),
        highlight: Some("python"),
        icon: Some("python"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["py", "pyw", "pyi"],
    },
    FileType {
        label: Some("Go"),
        highlight: Some("go"),
        icon: Some("go"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["go"],
    },
    FileType {
        label: Some("Go Module"),
        highlight: None,
        icon: Some("go"),
        text: true,
        file_names: &["go.mod", "go.sum", "go.work", "go.work.sum"],
        file_prefixes: &[],
        extensions: &[],
    },
    FileType {
        label: Some("Rust"),
        highlight: Some("rust"),
        icon: Some("rust"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["rs"],
    },
    FileType {
        label: Some("RON"),
        highlight: None,
        icon: Some("rust"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["ron"],
    },
    FileType {
        label: Some("Java"),
        highlight: Some("java"),
        icon: Some("java"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["java"],
    },
    FileType {
        label: Some("JSP"),
        highlight: Some("xml"),
        icon: Some("java"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["jsp"],
    },
    FileType {
        label: Some("Kotlin"),
        highlight: Some("kotlin"),
        icon: Some("kotlin"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["kt", "kts"],
    },
    FileType {
        label: Some("C"),
        highlight: Some("c"),
        icon: Some("c"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["c", "h"],
    },
    FileType {
        label: Some("C++"),
        highlight: Some("cpp"),
        icon: Some("cpp"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &[
            "cc", "cpp", "cxx", "c++", "hpp", "hh", "hxx", "h++", "ipp", "tpp", "inl",
        ],
    },
    FileType {
        label: Some("C#"),
        highlight: Some("csharp"),
        icon: Some("csharp"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["cs", "csx"],
    },
    FileType {
        label: Some("Ruby"),
        highlight: Some("ruby"),
        icon: Some("ruby"),
        text: true,
        file_names: &["gemfile", "rakefile", "vagrantfile"],
        file_prefixes: &[],
        extensions: &["rb", "rbs", "gemspec", "rake", "ru"],
    },
    FileType {
        label: Some("ERB"),
        highlight: Some("erb"),
        icon: Some("ruby"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["erb"],
    },
    FileType {
        label: Some("PHP"),
        highlight: Some("php"),
        icon: Some("php"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["php", "php4", "php5", "phtml"],
    },
    FileType {
        label: Some("Lua"),
        highlight: Some("lua"),
        icon: Some("lua"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["lua"],
    },
    FileType {
        label: Some("Shell"),
        highlight: Some("bash"),
        icon: Some("console"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["sh", "bash", "zsh", "fish", "ksh", "csh", "tcsh"],
    },
    FileType {
        label: Some("AWK"),
        highlight: Some("awk"),
        icon: Some("console"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["awk"],
    },
    FileType {
        label: Some("Perl"),
        highlight: Some("perl"),
        icon: Some("console"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["pl", "pm"],
    },
    FileType {
        label: Some("PowerShell"),
        highlight: Some("powershell"),
        icon: Some("console"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["ps1"],
    },
    FileType {
        label: Some("BAT"),
        highlight: Some("dos"),
        icon: Some("console"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["bat", "cmd"],
    },
    FileType {
        label: Some("HTML"),
        highlight: Some("xml"),
        icon: Some("html"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["html", "htm", "shtml"],
    },
    FileType {
        label: Some("XHTML"),
        highlight: Some("xml"),
        icon: Some("html"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["xhtml", "xht"],
    },
    FileType {
        label: Some("Vue"),
        highlight: Some("xml"),
        icon: Some("html"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["vue"],
    },
    FileType {
        label: Some("Svelte"),
        highlight: Some("xml"),
        icon: Some("html"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["svelte"],
    },
    FileType {
        label: Some("ASP"),
        highlight: Some("xml"),
        icon: Some("html"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["asp"],
    },
    FileType {
        label: Some("ASP.NET"),
        highlight: Some("xml"),
        icon: Some("html"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["aspx"],
    },
    FileType {
        label: Some("CSS"),
        highlight: Some("css"),
        icon: Some("css"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["css"],
    },
    FileType {
        label: Some("SCSS"),
        highlight: Some("scss"),
        icon: Some("sass"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["scss"],
    },
    FileType {
        label: Some("Sass"),
        highlight: None,
        icon: Some("sass"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["sass"],
    },
    FileType {
        label: Some("Less"),
        highlight: Some("less"),
        icon: Some("less"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["less"],
    },
    FileType {
        label: Some("XML"),
        highlight: Some("xml"),
        icon: Some("xml"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["xml", "xsl", "xslt", "plist", "rss", "atom"],
    },
    FileType {
        label: Some("XSD"),
        highlight: Some("xml"),
        icon: Some("xml"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["xsd"],
    },
    FileType {
        label: Some("DTD"),
        highlight: Some("xml"),
        icon: Some("xml"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["dtd"],
    },
    FileType {
        label: Some("YAML"),
        highlight: Some("yaml"),
        icon: Some("yaml"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["yaml", "yml"],
    },
    FileType {
        label: Some("TOML"),
        highlight: Some("toml"),
        icon: Some("toml"),
        text: true,
        file_names: &["cargo.lock"],
        file_prefixes: &[],
        extensions: &["toml"],
    },
    FileType {
        label: Some("INI"),
        highlight: Some("ini"),
        icon: Some("settings"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["ini", "cfg", "conf", "repo"],
    },
    FileType {
        label: Some("Properties"),
        highlight: Some("properties"),
        icon: Some("settings"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["properties", "prop"],
    },
    FileType {
        label: Some("EditorConfig"),
        highlight: Some("ini"),
        icon: Some("settings"),
        text: true,
        file_names: &[".editorconfig"],
        file_prefixes: &[],
        extensions: &[],
    },
    FileType {
        label: Some("Env"),
        highlight: Some("properties"),
        icon: Some("settings"),
        text: true,
        file_names: &[".env"],
        file_prefixes: &[".env."],
        extensions: &["env"],
    },
    FileType {
        label: Some("npm Config"),
        highlight: Some("ini"),
        icon: Some("settings"),
        text: true,
        file_names: &[".npmrc"],
        file_prefixes: &[],
        extensions: &[],
    },
    FileType {
        label: Some("nvm Config"),
        highlight: None,
        icon: Some("settings"),
        text: true,
        file_names: &[".nvmrc"],
        file_prefixes: &[],
        extensions: &[],
    },
    FileType {
        label: Some("Git Ignore"),
        highlight: Some("properties"),
        icon: Some("settings"),
        text: true,
        file_names: &[".gitignore"],
        file_prefixes: &[],
        extensions: &[],
    },
    FileType {
        label: Some("Git Config"),
        highlight: Some("ini"),
        icon: Some("settings"),
        text: true,
        file_names: &[".gitmodules"],
        file_prefixes: &[],
        extensions: &[],
    },
    FileType {
        label: Some("Git Attributes"),
        highlight: Some("properties"),
        icon: Some("settings"),
        text: true,
        file_names: &[".gitattributes"],
        file_prefixes: &[],
        extensions: &[],
    },
    FileType {
        label: Some("Dockerfile"),
        highlight: Some("dockerfile"),
        icon: Some("docker"),
        text: true,
        file_names: &["dockerfile", "containerfile"],
        file_prefixes: &["dockerfile."],
        extensions: &["dockerfile", "containerfile"],
    },
    FileType {
        label: Some("Docker Ignore"),
        highlight: Some("properties"),
        icon: Some("docker"),
        text: true,
        file_names: &[".dockerignore"],
        file_prefixes: &[],
        extensions: &["dockerignore"],
    },
    FileType {
        label: Some("Docker Compose"),
        highlight: Some("yaml"),
        icon: Some("docker"),
        text: true,
        file_names: &[
            "docker-compose.yml",
            "docker-compose.yaml",
            "compose.yml",
            "compose.yaml",
        ],
        file_prefixes: &[],
        extensions: &[],
    },
    FileType {
        label: Some("Makefile"),
        highlight: Some("makefile"),
        icon: Some("makefile"),
        text: true,
        file_names: &["makefile", "gnumakefile", "kbuild"],
        file_prefixes: &["makefile."],
        extensions: &["mk"],
    },
    FileType {
        label: Some("Manifest"),
        highlight: None,
        icon: Some("settings"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["mf"],
    },
    FileType {
        label: Some("Gradle"),
        highlight: Some("gradle"),
        icon: None,
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["gradle"],
    },
    FileType {
        label: Some("Diff"),
        highlight: Some("diff"),
        icon: Some("document"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["diff", "patch"],
    },
    FileType {
        label: Some("LaTeX"),
        highlight: Some("latex"),
        icon: Some("document"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["tex"],
    },
    FileType {
        label: Some("CSV"),
        highlight: None,
        icon: Some("table"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["csv"],
    },
    FileType {
        label: Some("TSV"),
        highlight: None,
        icon: Some("table"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["tsv"],
    },
    FileType {
        label: Some("SQL"),
        highlight: Some("sql"),
        icon: Some("database"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["sql"],
    },
    // ---- Retained source labels/highlights outside the approved matrix --------
    // These were already visible before the registry existed; kept so no label
    // or language class regresses. They map to no file icon (same as before).
    FileType {
        label: Some("Swift"),
        highlight: Some("swift"),
        icon: None,
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["swift"],
    },
    FileType {
        label: Some("Dart"),
        highlight: Some("dart"),
        icon: None,
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["dart"],
    },
    FileType {
        label: Some("Scala"),
        highlight: Some("scala"),
        icon: None,
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["scala"],
    },
    FileType {
        label: Some("R"),
        highlight: Some("r"),
        icon: None,
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["r"],
    },
    FileType {
        label: Some("Protobuf"),
        highlight: Some("protobuf"),
        icon: None,
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["proto"],
    },
    FileType {
        label: Some("GraphQL"),
        highlight: Some("graphql"),
        icon: None,
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["graphql", "gql"],
    },
    // ---- Plain text and fallback types (no label, plain-text source page) ------
    FileType {
        label: None,
        highlight: None,
        icon: Some("document"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["txt", "text", "log"],
    },
    FileType {
        label: None,
        highlight: None,
        icon: Some("document"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["srt", "vtt"],
    },
    FileType {
        label: None,
        highlight: None,
        icon: None,
        text: true,
        file_names: &["readme", "license", "notice", "procfile"],
        file_prefixes: &[],
        extensions: &[],
    },
    FileType {
        label: None,
        highlight: None,
        icon: None,
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["lock"],
    },
    FileType {
        label: None,
        highlight: None,
        icon: Some("settings"),
        text: true,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["config", "prefs", "settings", "option"],
    },
    // ---- Binary / icon-only types ---------------------------------------------
    FileType {
        label: None,
        highlight: None,
        icon: Some("zip"),
        text: false,
        file_names: &[],
        file_prefixes: &[],
        extensions: &[
            "zip", "tar", "gz", "gzip", "tgz", "bz2", "bzip2", "tbz", "tbz2", "xz", "txz", "7z",
            "rar", "zst", "zstd", "lz", "lzma", "cab", "rpm", "deb", "cbz", "apk",
        ],
    },
    FileType {
        label: None,
        highlight: None,
        icon: Some("jar"),
        text: false,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["jar", "war", "ear"],
    },
    FileType {
        label: None,
        highlight: None,
        icon: Some("epub"),
        text: false,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["epub"],
    },
    FileType {
        label: None,
        highlight: None,
        icon: Some("pdf"),
        text: false,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["pdf"],
    },
    FileType {
        label: None,
        highlight: None,
        icon: Some("word"),
        text: false,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["doc", "docx", "rtf", "odt"],
    },
    FileType {
        label: None,
        highlight: None,
        icon: Some("powerpoint"),
        text: false,
        file_names: &[],
        file_prefixes: &[],
        extensions: &[
            "ppt", "pptx", "pptm", "potx", "potm", "ppsx", "ppsm", "pps", "ppam", "ppa", "odp",
        ],
    },
    FileType {
        label: None,
        highlight: None,
        icon: Some("table"),
        text: false,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["xls", "xlsx", "xlsm", "xlsb", "ods", "psv", "parquet"],
    },
    FileType {
        label: None,
        highlight: None,
        icon: Some("image"),
        text: false,
        file_names: &[],
        file_prefixes: &[],
        extensions: &[
            "png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "avif", "tif", "tiff", "heic",
            "heif", "jfif",
        ],
    },
    FileType {
        label: None,
        highlight: None,
        icon: Some("svg"),
        text: false,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["svg"],
    },
    FileType {
        label: None,
        highlight: None,
        icon: Some("audio"),
        text: false,
        file_names: &[],
        file_prefixes: &[],
        extensions: &[
            "mp3", "wav", "ogg", "oga", "flac", "m4a", "m4b", "aac", "opus", "wma", "aif", "aiff",
            "mid", "midi",
        ],
    },
    FileType {
        label: None,
        highlight: None,
        icon: Some("video"),
        text: false,
        file_names: &[],
        file_prefixes: &[],
        extensions: &[
            "mp4", "m4v", "webm", "ogv", "mov", "avi", "mkv", "wmv", "flv", "mpg", "mpeg", "mpe",
            "3gp",
        ],
    },
    FileType {
        label: None,
        highlight: None,
        icon: Some("font"),
        text: false,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["woff", "woff2", "ttf", "eot", "otf", "ttc", "fon"],
    },
    FileType {
        label: None,
        highlight: None,
        icon: Some("database"),
        text: false,
        file_names: &[],
        file_prefixes: &[],
        extensions: &["db", "sqlite", "sqlite3", "psql", "mysql", "mdb"],
    },
];
