//! File-type icons for directory listings.
//!
//! The 40 monochrome SVGs are selected Material Design Icons (Pictogrammers,
//! Apache-2.0) rendered with `currentColor`; see `THIRD-PARTY-NOTICES.md`.
//! Unknown extensions fall back to the generic Material Symbols line icon in
//! the server template.

const ICONS: &[(&str, &str)] = &[
    (
        "markdown",
        include_str!("../assets/file-icons/markdown.svg"),
    ),
    ("json", include_str!("../assets/file-icons/json.svg")),
    (
        "javascript",
        include_str!("../assets/file-icons/javascript.svg"),
    ),
    (
        "typescript",
        include_str!("../assets/file-icons/typescript.svg"),
    ),
    ("python", include_str!("../assets/file-icons/python.svg")),
    ("go", include_str!("../assets/file-icons/go.svg")),
    ("rust", include_str!("../assets/file-icons/rust.svg")),
    ("java", include_str!("../assets/file-icons/java.svg")),
    ("kotlin", include_str!("../assets/file-icons/kotlin.svg")),
    ("c", include_str!("../assets/file-icons/c.svg")),
    ("cpp", include_str!("../assets/file-icons/cpp.svg")),
    ("csharp", include_str!("../assets/file-icons/csharp.svg")),
    ("ruby", include_str!("../assets/file-icons/ruby.svg")),
    ("php", include_str!("../assets/file-icons/php.svg")),
    ("lua", include_str!("../assets/file-icons/lua.svg")),
    ("console", include_str!("../assets/file-icons/console.svg")),
    ("html", include_str!("../assets/file-icons/html.svg")),
    ("css", include_str!("../assets/file-icons/css.svg")),
    ("sass", include_str!("../assets/file-icons/sass.svg")),
    ("less", include_str!("../assets/file-icons/less.svg")),
    ("xml", include_str!("../assets/file-icons/xml.svg")),
    ("yaml", include_str!("../assets/file-icons/yaml.svg")),
    ("toml", include_str!("../assets/file-icons/toml.svg")),
    (
        "settings",
        include_str!("../assets/file-icons/settings.svg"),
    ),
    ("docker", include_str!("../assets/file-icons/docker.svg")),
    (
        "makefile",
        include_str!("../assets/file-icons/makefile.svg"),
    ),
    ("zip", include_str!("../assets/file-icons/zip.svg")),
    ("jar", include_str!("../assets/file-icons/jar.svg")),
    ("epub", include_str!("../assets/file-icons/epub.svg")),
    ("pdf", include_str!("../assets/file-icons/pdf.svg")),
    ("word", include_str!("../assets/file-icons/word.svg")),
    (
        "powerpoint",
        include_str!("../assets/file-icons/powerpoint.svg"),
    ),
    ("table", include_str!("../assets/file-icons/table.svg")),
    ("image", include_str!("../assets/file-icons/image.svg")),
    ("audio", include_str!("../assets/file-icons/audio.svg")),
    ("video", include_str!("../assets/file-icons/video.svg")),
    ("font", include_str!("../assets/file-icons/font.svg")),
    ("svg", include_str!("../assets/file-icons/svg.svg")),
    (
        "document",
        include_str!("../assets/file-icons/document.svg"),
    ),
    (
        "database",
        include_str!("../assets/file-icons/database.svg"),
    ),
];

/// Resolve a file name to one of the embedded Material icon names.
/// Matching is case-insensitive; unknown or extensionless names return `None`.
pub fn file_icon_name(file_name: &str) -> Option<&'static str> {
    let lower = file_name.to_ascii_lowercase();
    if lower == ".env"
        || lower.starts_with(".env.")
        || matches!(lower.as_str(), ".editorconfig" | ".npmrc" | ".nvmrc")
    {
        return Some("settings");
    }
    if lower == "dockerfile"
        || lower.starts_with("dockerfile.")
        || matches!(
            lower.as_str(),
            "containerfile"
                | ".dockerignore"
                | "docker-compose.yml"
                | "docker-compose.yaml"
                | "compose.yml"
                | "compose.yaml"
        )
    {
        return Some("docker");
    }
    if lower == "makefile"
        || lower.starts_with("makefile.")
        || matches!(lower.as_str(), "gnumakefile" | "kbuild")
    {
        return Some("makefile");
    }
    if matches!(
        lower.as_str(),
        "go.mod" | "go.sum" | "go.work" | "go.work.sum"
    ) {
        return Some("go");
    }
    let ext = match lower.rsplit_once('.') {
        Some((stem, ext)) if !stem.is_empty() && !ext.is_empty() => ext,
        _ => return None,
    };
    match ext {
        "md" | "markdown" | "mdx" | "rst" | "mdown" | "mkd" | "mdtext" | "mdtxt" => {
            Some("markdown")
        }
        "json" | "jsonc" | "json5" | "jsonl" | "ndjson" | "webmanifest" => Some("json"),
        "js" | "mjs" | "cjs" | "jsx" => Some("javascript"),
        "ts" | "tsx" | "mts" | "cts" => Some("typescript"),
        "py" | "pyw" | "pyi" => Some("python"),
        "go" => Some("go"),
        "rs" | "ron" => Some("rust"),
        "java" | "jsp" => Some("java"),
        "kt" | "kts" => Some("kotlin"),
        "c" | "h" => Some("c"),
        "cpp" | "cc" | "cxx" | "c++" | "hpp" | "hh" | "hxx" | "h++" | "ipp" | "tpp" | "inl" => {
            Some("cpp")
        }
        "cs" | "csx" => Some("csharp"),
        "rb" | "erb" | "rbs" | "gemspec" | "rake" | "ru" => Some("ruby"),
        "php" | "php4" | "php5" | "phtml" => Some("php"),
        "lua" => Some("lua"),
        "sh" | "bash" | "zsh" | "fish" | "ksh" | "csh" | "tcsh" | "bat" | "cmd" | "ps1" | "awk"
        | "pl" | "pm" => Some("console"),
        "html" | "htm" | "xhtml" | "xht" | "vue" | "svelte" | "asp" | "aspx" | "shtml" => {
            Some("html")
        }
        "css" => Some("css"),
        "scss" | "sass" => Some("sass"),
        "less" => Some("less"),
        "xml" | "xsd" | "xsl" | "xslt" | "plist" | "rss" | "atom" => Some("xml"),
        "yaml" | "yml" => Some("yaml"),
        "toml" => Some("toml"),
        "ini" | "cfg" | "conf" | "config" | "properties" | "prop" | "prefs" | "settings"
        | "option" | "env" | "mf" => Some("settings"),
        "dockerfile" | "dockerignore" | "containerfile" => Some("docker"),
        "mk" => Some("makefile"),
        "zip" | "tar" | "gz" | "gzip" | "tgz" | "bz2" | "bzip2" | "tbz" | "tbz2" | "xz" | "txz"
        | "7z" | "rar" | "zst" | "zstd" | "lz" | "lzma" | "cab" | "rpm" | "deb" | "cbz" | "apk" => {
            Some("zip")
        }
        "jar" | "war" | "ear" => Some("jar"),
        "epub" => Some("epub"),
        "pdf" => Some("pdf"),
        "doc" | "docx" | "rtf" | "odt" => Some("word"),
        "ppt" | "pptx" | "pptm" | "potx" | "potm" | "ppsx" | "ppsm" | "pps" | "ppam" | "ppa"
        | "odp" => Some("powerpoint"),
        "xls" | "xlsx" | "xlsm" | "xlsb" | "csv" | "tsv" | "ods" | "psv" | "parquet" => {
            Some("table")
        }
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "bmp" | "ico" | "avif" | "tif" | "tiff"
        | "heic" | "heif" | "jfif" => Some("image"),
        "svg" => Some("svg"),
        "mp3" | "wav" | "ogg" | "oga" | "flac" | "m4a" | "m4b" | "aac" | "opus" | "wma" | "aif"
        | "aiff" | "mid" | "midi" => Some("audio"),
        "mp4" | "m4v" | "webm" | "ogv" | "mov" | "avi" | "mkv" | "wmv" | "flv" | "mpg" | "mpeg"
        | "mpe" | "3gp" => Some("video"),
        "woff" | "woff2" | "ttf" | "eot" | "otf" | "ttc" | "fon" => Some("font"),
        "sql" | "db" | "sqlite" | "sqlite3" | "psql" | "mysql" | "mdb" => Some("database"),
        "txt" | "log" | "tex" | "diff" | "patch" | "srt" | "vtt" | "text" => Some("document"),
        _ => None,
    }
}

/// Return the inline SVG markup for a Material icon name.
pub fn file_icon_svg(name: &str) -> Option<&'static str> {
    ICONS
        .iter()
        .find(|(icon_name, _)| *icon_name == name)
        .map(|(_, svg)| *svg)
}

/// Return the Material icon name and inline SVG for a file name.
pub fn file_icon_for(file_name: &str) -> Option<(&'static str, &'static str)> {
    let name = file_icon_name(file_name)?;
    let svg = file_icon_svg(name)?;
    Some((name, svg))
}
