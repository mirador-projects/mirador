//! File-type icons for directory listings.
//!
//! The 40 monochrome SVGs are selected Material Design Icons (Pictogrammers,
//! Apache-2.0) rendered with `currentColor`; see `THIRD-PARTY-NOTICES.md`.
//! This module owns the embedded SVG assets and the icon-name -> SVG lookup;
//! the file-name/extension -> icon-name mapping lives in the shared registry
//! [`crate::core::file_types`]. Unknown file types fall back to the generic Material
//! Symbols line icon in the server template.

const ICONS: &[(&str, &str)] = &[
    (
        "markdown",
        include_str!("../../assets/file-icons/markdown.svg"),
    ),
    ("json", include_str!("../../assets/file-icons/json.svg")),
    (
        "javascript",
        include_str!("../../assets/file-icons/javascript.svg"),
    ),
    (
        "typescript",
        include_str!("../../assets/file-icons/typescript.svg"),
    ),
    ("python", include_str!("../../assets/file-icons/python.svg")),
    ("go", include_str!("../../assets/file-icons/go.svg")),
    ("rust", include_str!("../../assets/file-icons/rust.svg")),
    ("java", include_str!("../../assets/file-icons/java.svg")),
    ("kotlin", include_str!("../../assets/file-icons/kotlin.svg")),
    ("c", include_str!("../../assets/file-icons/c.svg")),
    ("cpp", include_str!("../../assets/file-icons/cpp.svg")),
    ("csharp", include_str!("../../assets/file-icons/csharp.svg")),
    ("ruby", include_str!("../../assets/file-icons/ruby.svg")),
    ("php", include_str!("../../assets/file-icons/php.svg")),
    ("lua", include_str!("../../assets/file-icons/lua.svg")),
    (
        "console",
        include_str!("../../assets/file-icons/console.svg"),
    ),
    ("html", include_str!("../../assets/file-icons/html.svg")),
    ("css", include_str!("../../assets/file-icons/css.svg")),
    ("sass", include_str!("../../assets/file-icons/sass.svg")),
    ("less", include_str!("../../assets/file-icons/less.svg")),
    ("xml", include_str!("../../assets/file-icons/xml.svg")),
    ("yaml", include_str!("../../assets/file-icons/yaml.svg")),
    ("toml", include_str!("../../assets/file-icons/toml.svg")),
    (
        "settings",
        include_str!("../../assets/file-icons/settings.svg"),
    ),
    ("docker", include_str!("../../assets/file-icons/docker.svg")),
    (
        "makefile",
        include_str!("../../assets/file-icons/makefile.svg"),
    ),
    ("zip", include_str!("../../assets/file-icons/zip.svg")),
    ("jar", include_str!("../../assets/file-icons/jar.svg")),
    ("epub", include_str!("../../assets/file-icons/epub.svg")),
    ("pdf", include_str!("../../assets/file-icons/pdf.svg")),
    ("word", include_str!("../../assets/file-icons/word.svg")),
    (
        "powerpoint",
        include_str!("../../assets/file-icons/powerpoint.svg"),
    ),
    ("table", include_str!("../../assets/file-icons/table.svg")),
    ("image", include_str!("../../assets/file-icons/image.svg")),
    ("audio", include_str!("../../assets/file-icons/audio.svg")),
    ("video", include_str!("../../assets/file-icons/video.svg")),
    ("font", include_str!("../../assets/file-icons/font.svg")),
    ("svg", include_str!("../../assets/file-icons/svg.svg")),
    (
        "document",
        include_str!("../../assets/file-icons/document.svg"),
    ),
    (
        "database",
        include_str!("../../assets/file-icons/database.svg"),
    ),
];

/// Resolve a file name to one of the embedded Material icon names.
/// Matching (case-insensitive exact names, then prefixes, then extensions) is
/// owned by [`crate::core::file_types`]; unknown or extensionless names return
/// `None`.
pub fn file_icon_name(file_name: &str) -> Option<&'static str> {
    crate::core::file_types::icon_name(file_name)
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
