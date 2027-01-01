use crate::domain::plugins::format::PrettierSpec;

/// Prettier providers bundled with the binary. `json` uses Prettier's official
/// `json-stringify` printer in the worker (mapped by parser id).
pub(crate) const SPECS: &[PrettierSpec] = &[
    PrettierSpec {
        extensions: &["json", "webmanifest"],
        file_names: &[],
        parser: "json",
    },
    PrettierSpec {
        extensions: &["json5"],
        file_names: &[],
        parser: "json5",
    },
    PrettierSpec {
        extensions: &["jsonc"],
        file_names: &[],
        parser: "jsonc",
    },
    PrettierSpec {
        extensions: &["js", "mjs", "cjs", "jsx"],
        file_names: &[],
        parser: "babel",
    },
    PrettierSpec {
        extensions: &["ts", "tsx", "mts", "cts"],
        file_names: &[],
        parser: "typescript",
    },
    PrettierSpec {
        extensions: &["css"],
        file_names: &[],
        parser: "css",
    },
    PrettierSpec {
        extensions: &["scss"],
        file_names: &[],
        parser: "scss",
    },
    PrettierSpec {
        extensions: &["less"],
        file_names: &[],
        parser: "less",
    },
    PrettierSpec {
        extensions: &["html", "htm", "xhtml", "xht", "shtml"],
        file_names: &[],
        parser: "html",
    },
    PrettierSpec {
        extensions: &["vue"],
        file_names: &[],
        parser: "vue",
    },
    PrettierSpec {
        extensions: &["svelte"],
        file_names: &[],
        parser: "svelte",
    },
    PrettierSpec {
        extensions: &["md", "markdown", "mdown", "mkd", "mdtext", "mdtxt"],
        file_names: &[],
        parser: "markdown",
    },
    PrettierSpec {
        extensions: &["mdx"],
        file_names: &[],
        parser: "mdx",
    },
    PrettierSpec {
        extensions: &["yaml", "yml"],
        file_names: &[],
        parser: "yaml",
    },
    PrettierSpec {
        extensions: &["graphql", "gql"],
        file_names: &[],
        parser: "graphql",
    },
    PrettierSpec {
        extensions: &["xml", "xsd", "xsl", "xslt", "plist", "rss", "atom"],
        file_names: &[],
        parser: "xml",
    },
    PrettierSpec {
        extensions: &["ini", "cfg", "conf"],
        file_names: &[".editorconfig", ".npmrc"],
        parser: "ini",
    },
    PrettierSpec {
        extensions: &["properties", "env", "prop"],
        file_names: &[".env", ".env.local"],
        parser: "dot-properties",
    },
];
