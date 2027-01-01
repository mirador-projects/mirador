//! Format-family registry consumed from `web/src/contracts/format-families.json`.
//! Maps Prettier parsers and file extensions/tools onto the 22 known families.
//! Unknown mappings are rejected (no generic/fallback language is exposed).

use std::sync::OnceLock;

use serde::Deserialize;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct FormatFamiliesRaw {
    schema_version: u32,
    families: Vec<String>,
    indentation_sensitive: Vec<String>,
}

#[derive(Debug)]
#[allow(dead_code)]
pub(crate) struct FormatFamilies {
    pub(crate) schema_version: u32,
    pub(crate) families: Vec<String>,
    pub(crate) indentation_sensitive: Vec<String>,
}

static FAMILIES: OnceLock<FormatFamilies> = OnceLock::new();

fn registry() -> &'static FormatFamilies {
    FAMILIES.get_or_init(|| {
        let raw: FormatFamiliesRaw =
            serde_json::from_str(include_str!("../../web/src/contracts/format-families.json"))
                .expect("format-families.json 必须是合法契约");
        FormatFamilies {
            schema_version: raw.schema_version,
            families: raw.families,
            indentation_sensitive: raw.indentation_sensitive,
        }
    })
}

pub(crate) fn families() -> &'static [String] {
    registry().families.as_slice()
}

#[allow(dead_code)]
pub(crate) fn indentation_sensitive() -> &'static [String] {
    registry().indentation_sensitive.as_slice()
}

/// Validate against the contract list and return the canonical static name.
fn known(family: &str) -> Option<&'static str> {
    families()
        .iter()
        .find(|candidate| candidate.as_str() == family)
        .map(|candidate| candidate.as_str())
}

/// Prettier parser id -> family. Includes the historical parser aliases used by
/// the bundled Prettier providers (babel/typescript/vue/svelte/mdx/dot-properties).
pub(crate) fn family_for_parser(parser: &str) -> Option<&'static str> {
    let key = parser.to_ascii_lowercase();
    let family = match key.as_str() {
        "babel" | "js" | "mjs" | "cjs" | "jsx" | "typescript" | "ts" | "tsx" | "mts" | "cts" => {
            "clike"
        }
        "java" => "java",
        "json" | "webmanifest" => "json",
        "json5" => "json5",
        "jsonc" => "jsonc",
        "css" => "css",
        "scss" => "scss",
        "less" => "less",
        "html" | "htm" | "xhtml" | "xht" | "shtml" | "vue" | "svelte" => "html",
        "xml" | "xsd" | "xsl" | "xslt" | "dtd" | "plist" | "rss" | "atom" => "xml",
        "yaml" | "yml" => "yaml",
        "dot-properties" | "properties" | "env" | "prop" => "properties",
        "ini" | "cfg" | "conf" | "editorconfig" => "ini",
        "markdown" | "md" | "mdown" | "mkd" | "mdtext" | "mdtxt" | "mdx" => "markdown",
        "graphql" | "gql" => "graphql",
        "sh" | "bash" | "zsh" | "fish" | "ksh" | "shell" => "shell",
        "rust" | "rs" => "rust",
        "go" => "go",
        "python" | "py" => "python",
        "c" | "h" | "cc" | "cpp" | "cxx" | "hpp" | "hh" | "cs" | "proto" | "c-family" => "c-family",
        "lua" => "lua",
        "toml" => "toml",
        _ => return None,
    };
    known(family)
}

/// File extension -> family. Manifest-only extensions go through the same map;
/// unregistered extensions return `None` so the provider is not exposed.
pub(crate) fn family_for_extension(ext: &str) -> Option<&'static str> {
    family_for_parser(&ext.to_ascii_lowercase())
}

/// File-name mapping for extensionless known document/config names.
pub(crate) fn family_for_file_name(name: &str) -> Option<&'static str> {
    let key = name.to_ascii_lowercase();
    let family = match key.as_str() {
        ".env" | ".env.local" => "properties",
        ".editorconfig" | ".npmrc" => "ini",
        _ => return None,
    };
    known(family)
}
