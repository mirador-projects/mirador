use super::*;

// ---------------------------------------------------------------------------
// PLG-08 Prettier Worker、Java 与语言覆盖
//
// 构建入口/WASM 复制、嵌入资产名、主 origin 暴露矩阵、CSP marker、Worker URL
// 推导与超时常量由 `tests/check-source-contracts.mjs` 的 PLG-08 跨层契约固定；
// 这里保留真实资产与 WASM 校验、内置 provider 的语言→parser/worker 映射行为
// 与独立禁用行为，浏览器端 Worker/WASM 与 CSP 行为由 PLG-08 集成覆盖。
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
}

#[test]
fn language_to_parser_and_worker_mapping() {
    let env = ControlEnv::new();
    let host = default_host(&env);
    let cases: &[(&str, &str, &str, &str)] = &[
        (".env", "dot-properties", "core", "prettier-dot-properties"),
        (".npmrc", "ini", "core", "prettier-ini"),
        (".editorconfig", "ini", "core", "prettier-ini"),
        ("config.webmanifest", "json", "core", "prettier-json"),
        ("doc.mdx", "mdx", "core", "prettier-mdx"),
        ("doc.mdown", "markdown", "core", "prettier-markdown"),
        ("doc.mkd", "markdown", "core", "prettier-markdown"),
        ("doc.mdtext", "markdown", "core", "prettier-markdown"),
        ("doc.mdtxt", "markdown", "core", "prettier-markdown"),
        ("page.xhtml", "html", "core", "prettier-html"),
        ("page.shtml", "html", "core", "prettier-html"),
        ("schema.xsd", "xml", "core", "prettier-xml"),
        ("feed.xsl", "xml", "core", "prettier-xml"),
        ("feed.xslt", "xml", "core", "prettier-xml"),
        ("config.plist", "xml", "core", "prettier-xml"),
        ("feed.rss", "xml", "core", "prettier-xml"),
        ("feed.atom", "xml", "core", "prettier-xml"),
        ("clean.ts", "typescript", "core", "prettier-typescript"),
        ("clean.mts", "typescript", "core", "prettier-typescript"),
        ("clean.cts", "typescript", "core", "prettier-typescript"),
        (
            "app.env",
            "dot-properties",
            "core",
            "prettier-dot-properties",
        ),
        (
            "app.prop",
            "dot-properties",
            "core",
            "prettier-dot-properties",
        ),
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
}

#[cfg(unix)]
#[test]
fn prettier_and_java_plugins_disable_independently() {
    let env = ControlEnv::new();
    let no_java = PluginHost::load_with_env(
        &env.host_env(),
        &overrides(&[("format-prettier-java", false)]),
    );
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
    let no_core =
        PluginHost::load_with_env(&env.host_env(), &overrides(&[("format-prettier", false)]));
    assert!(no_core.format_provider(Path::new("data.json")).is_none());
    assert!(no_core.format_provider(Path::new("notes.md")).is_none());
    assert_eq!(
        no_core
            .format_provider(Path::new("Sample.java"))
            .map(|p| p.id.as_str()),
        Some("prettier-java")
    );
    let neither = PluginHost::load_with_env(
        &env.host_env(),
        &overrides(&[("format-prettier", false), ("format-prettier-java", false)]),
    );
    assert!(neither.format_provider(Path::new("Sample.java")).is_none());
    assert!(neither.format_provider(Path::new("data.json")).is_none());
    assert!(
        neither
            .providers
            .iter()
            .all(|p| !p.plugin_id.starts_with("format-prettier"))
    );
}
