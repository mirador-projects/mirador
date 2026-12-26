use super::*;

// ---------------------------------------------------------------------------
// PLG-08 Prettier Worker、Java 与语言覆盖
// ---------------------------------------------------------------------------

#[test]
fn worker_assets_are_embedded_and_wasm_is_valid() {
    assert!(
        FORMATWORKER_CORE_JS.len() > 500_000,
        "core worker asset missing"
    );
    assert!(
        FORMATWORKER_JAVA_JS.len() > 100_000,
        "java worker asset missing"
    );
    assert_eq!(&WEB_TREE_SITTER_WASM[..4], b"\0asm");
    assert_eq!(&TREE_SITTER_JAVA_WASM[..4], b"\0asm");
    let core = std::str::from_utf8(FORMATWORKER_CORE_JS).unwrap();
    for needle in [
        "json-stringify",
        "dot-properties",
        "markdown",
        "graphql",
        "svelte",
        "xml",
    ] {
        assert!(core.contains(needle), "core worker missing {needle}");
    }
    let java = std::str::from_utf8(FORMATWORKER_JAVA_JS).unwrap();
    for needle in [
        "tree-sitter-java_orchard.wasm",
        "__mirador=asset",
        "prettier",
    ] {
        assert!(java.contains(needle), "java worker missing {needle}");
    }
    let assets = source_text("src/assets.rs");
    for needle in [
        "FORMATWORKER_CORE_JS",
        "FORMATWORKER_JAVA_JS",
        "WEB_TREE_SITTER_WASM",
        "TREE_SITTER_JAVA_WASM",
        "/formatworker-core.js",
        "/formatworker-java.js",
        "/web-tree-sitter.wasm",
        "/tree-sitter-java_orchard.wasm",
    ] {
        assert!(assets.contains(needle), "assets.rs missing {needle:?}");
    }
    let build = source_text("web/build.mjs");
    for needle in [
        "['core', 'src/format/worker-core.ts']",
        "['java', 'src/format/worker-java.ts']",
        "format: 'esm'",
        "entryNames: `formatworker-${name}`",
        "prettier-node-to-standalone",
        "web-tree-sitter.wasm",
        "tree-sitter-java_orchard.wasm",
    ] {
        assert!(build.contains(needle), "web/build.mjs missing {needle:?}");
    }
}

#[test]
fn worker_routes_csp_and_settings_origin_exposure_contract() {
    let assets = source_text("src/server/asset_routes.rs");
    for name in [
        "formatworker-core.js",
        "formatworker-java.js",
        "web-tree-sitter.wasm",
        "tree-sitter-java_orchard.wasm",
    ] {
        let start = assets
            .find(&format!("\"{name}\""))
            .unwrap_or_else(|| panic!("{name}"));
        let block = &assets[start..start + 240];
        assert!(
            block.contains("true,\n        false,"),
            "{name} must be main-origin only: {block}"
        );
    }
    let server = source_text("src/server.rs");
    assert!(server.contains("worker-src 'self'"));
    assert!(!server.contains("worker-src 'self' blob:"));
    assert!(!server.contains("worker-src blob:"));
    assert!(server.contains("script-src 'nonce-{nonce}'"));
    assert!(server.contains("connect-src 'self'"));
    let format_ts = source_text("web/src/format.ts");
    for needle in [
        "core: 'formatworker-core.js'",
        "java: 'formatworker-java.js'",
        "script[src*=\"/_assets/app.js\"]",
        "script.src.replace('/_assets/app.js', `/_assets/${file}`)",
        "new Worker(url, { type: 'module' })",
        "const FORMAT_TIMEOUT = 5000;",
        "const SERVER_FORMAT_TIMEOUT = 8000;",
        "WORKER_TIMEOUT",
        "WORKER_UNAVAILABLE",
        "WORKER_PARSE",
        "workerInstance.terminate()",
    ] {
        assert!(format_ts.contains(needle), "format.ts missing {needle:?}");
    }
    let source = source_text("web/src/islands/source.ts");
    for needle in [
        "const base = server ? 8000 : 5000;",
        "Math.min(30000, base + extra)",
        "formattingTimeout(text.length, true)",
        "formattingTimeout(text.length, false)",
    ] {
        assert!(source.contains(needle), "source.ts missing {needle:?}");
    }
    let plugin = source_text("src/plugin.rs");
    assert!(plugin.contains("worker: &'static str"));
    let mod_rs = source_text("src/plugins/format/mod.rs");
    assert!(mod_rs.contains("worker: \"core\""));
    assert!(mod_rs.contains("worker: \"java\""));
}

#[test]
fn language_to_parser_and_worker_mapping() {
    let host = default_host();
    let cases: &[(&str, &str, &str, &str)] = &[
        (".env", "dot-properties", "core", "prettier-dot-properties"),
        (".editorconfig", "ini", "core", "prettier-ini"),
        ("doc.mdx", "mdx", "core", "prettier-mdx"),
        ("page.xhtml", "html", "core", "prettier-html"),
        ("schema.xsd", "xml", "core", "prettier-xml"),
        ("clean.ts", "typescript", "core", "prettier-typescript"),
        ("config.yaml", "yaml", "core", "prettier-yaml"),
        ("styles.css", "css", "core", "prettier-css"),
        ("Sample.java", "java", "java", "prettier-java"),
    ];
    for (name, parser, worker, id) in cases {
        let provider = host
            .format_provider(Path::new(name))
            .unwrap_or_else(|| panic!("{name}"));
        assert_eq!(provider.id, *id, "{name}");
        assert_eq!(provider.engine.prettier_parser(), Some(*parser), "{name}");
        assert_eq!(provider.engine.prettier_worker(), Some(*worker), "{name}");
    }
    // Shell/DTD/BAT/CMD have highlight languages but no built-in formatter.
    for name in [
        "deploy.sh",
        "prompt.zsh",
        "fish.fish",
        "legacy.dtd",
        "script.bat",
        "helper.cmd",
    ] {
        assert!(host.format_provider(Path::new(name)).is_none(), "{name}");
    }
    let source_rs = source_text("src/server/source.rs");
    for needle in [
        "\"xsd\" => \"XSD\"",
        "\"dtd\" => \"DTD\"",
        "\"bat\" | \"cmd\" => \"BAT\"",
        "\"mdx\" => \"MDX\"",
    ] {
        assert!(source_rs.contains(needle), "source.rs missing {needle:?}");
    }
}

#[cfg(unix)]
#[test]
fn prettier_and_java_plugins_disable_independently() {
    let _lock = lock_env();
    let (_env, _scope) = ControlEnv::new();
    let no_java = PluginHost::load(&overrides(&[("format-prettier-java", false)]));
    assert!(no_java.format_provider(Path::new("Sample.java")).is_none());
    assert_eq!(
        no_java
            .format_provider(Path::new("data.json"))
            .map(|p| p.id.as_str()),
        Some("prettier-json")
    );
    assert_eq!(
        no_java
            .format_provider(Path::new("notes.md"))
            .map(|p| p.id.as_str()),
        Some("prettier-markdown")
    );
    let no_core = PluginHost::load(&overrides(&[("format-prettier", false)]));
    assert!(no_core.format_provider(Path::new("data.json")).is_none());
    assert!(no_core.format_provider(Path::new("notes.md")).is_none());
    assert_eq!(
        no_core
            .format_provider(Path::new("Sample.java"))
            .map(|p| p.id.as_str()),
        Some("prettier-java")
    );
    let neither = PluginHost::load(&overrides(&[
        ("format-prettier", false),
        ("format-prettier-java", false),
    ]));
    assert!(neither.format_provider(Path::new("Sample.java")).is_none());
    assert!(neither.format_provider(Path::new("data.json")).is_none());
    assert!(
        neither
            .providers
            .iter()
            .all(|p| !p.plugin_id.starts_with("format-prettier"))
    );
}

#[test]
fn java_worker_wasm_assets_are_referenced_by_the_build() {
    let build = source_text("web/build.mjs");
    assert!(build.contains("'node_modules/web-tree-sitter/web-tree-sitter.wasm'"));
    assert!(
        build.contains("'node_modules/prettier-plugin-java/dist/tree-sitter-java_orchard.wasm'")
    );
    let worker = source_text("web/src/format/worker-java.ts");
    for needle in [
        "prettier-plugin-java",
        "web-tree-sitter",
        "tree-sitter-java_orchard.wasm",
        "__mirador=asset",
        "preservesContent",
        "conservativeFormat",
        "runFormatWorker",
        "loadedPlugin",
    ] {
        let combined = format!("{}\n{}", worker, build);
        if needle == "web-tree-sitter" || needle == "tree-sitter-java_orchard.wasm" {
            // The wasm filenames live in build.mjs and the bundled plugin.
            assert!(
                combined.contains(needle),
                "worker-java/build missing {needle:?}"
            );
        } else {
            assert!(worker.contains(needle), "worker-java.ts missing {needle:?}");
        }
    }
}
