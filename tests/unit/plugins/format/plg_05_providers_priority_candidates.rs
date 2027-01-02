use super::*;

// ---------------------------------------------------------------------------
// PLG-05 格式化提供者、优先级与候选链
// ---------------------------------------------------------------------------

#[test]
fn builtin_prettier_extension_and_file_name_matrix() {
    let env = ControlEnv::new();
    let host = default_host(&env);
    let cases: &[(&str, &str, &str, &str)] = &[
        ("json", "prettier-json", "json", "core"),
        ("webmanifest", "prettier-json", "json", "core"),
        ("json5", "prettier-json5", "json5", "core"),
        ("jsonc", "prettier-jsonc", "jsonc", "core"),
        ("js", "prettier-babel", "babel", "core"),
        ("mjs", "prettier-babel", "babel", "core"),
        ("cjs", "prettier-babel", "babel", "core"),
        ("jsx", "prettier-babel", "babel", "core"),
        ("ts", "prettier-typescript", "typescript", "core"),
        ("tsx", "prettier-typescript", "typescript", "core"),
        ("mts", "prettier-typescript", "typescript", "core"),
        ("cts", "prettier-typescript", "typescript", "core"),
        ("css", "prettier-css", "css", "core"),
        ("scss", "prettier-scss", "scss", "core"),
        ("less", "prettier-less", "less", "core"),
        ("html", "prettier-html", "html", "core"),
        ("htm", "prettier-html", "html", "core"),
        ("xhtml", "prettier-html", "html", "core"),
        ("xht", "prettier-html", "html", "core"),
        ("shtml", "prettier-html", "html", "core"),
        ("vue", "prettier-vue", "vue", "core"),
        ("svelte", "prettier-svelte", "svelte", "core"),
        ("md", "prettier-markdown", "markdown", "core"),
        ("markdown", "prettier-markdown", "markdown", "core"),
        ("mdown", "prettier-markdown", "markdown", "core"),
        ("mkd", "prettier-markdown", "markdown", "core"),
        ("mdtext", "prettier-markdown", "markdown", "core"),
        ("mdtxt", "prettier-markdown", "markdown", "core"),
        ("mdx", "prettier-mdx", "mdx", "core"),
        ("yaml", "prettier-yaml", "yaml", "core"),
        ("yml", "prettier-yaml", "yaml", "core"),
        ("graphql", "prettier-graphql", "graphql", "core"),
        ("gql", "prettier-graphql", "graphql", "core"),
        ("xml", "prettier-xml", "xml", "core"),
        ("xsd", "prettier-xml", "xml", "core"),
        ("xsl", "prettier-xml", "xml", "core"),
        ("xslt", "prettier-xml", "xml", "core"),
        ("plist", "prettier-xml", "xml", "core"),
        ("rss", "prettier-xml", "xml", "core"),
        ("atom", "prettier-xml", "xml", "core"),
        ("ini", "prettier-ini", "ini", "core"),
        ("cfg", "prettier-ini", "ini", "core"),
        ("conf", "prettier-ini", "ini", "core"),
        (
            "properties",
            "prettier-dot-properties",
            "dot-properties",
            "core",
        ),
        ("env", "prettier-dot-properties", "dot-properties", "core"),
        ("prop", "prettier-dot-properties", "dot-properties", "core"),
        ("java", "prettier-java", "java", "java"),
    ];
    for (ext, id, parser, worker) in cases {
        let path = Path::new("fixture").with_extension(ext);
        let provider = host
            .format_provider(&path)
            .unwrap_or_else(|| panic!("{ext}"));
        assert_eq!(provider.id, *id, "{ext}");
        assert_eq!(provider.engine.prettier_parser(), Some(*parser), "{ext}");
        assert_eq!(provider.engine.prettier_worker(), Some(*worker), "{ext}");
        assert_eq!(provider.priority, 200, "{ext}");
        assert_eq!(host.provider_by_id(id).map(|p| p.id.as_str()), Some(*id));
    }
    for (name, id, parser, worker) in [
        (".env", "prettier-dot-properties", "dot-properties", "core"),
        (
            ".env.local",
            "prettier-dot-properties",
            "dot-properties",
            "core",
        ),
        (".ENV", "prettier-dot-properties", "dot-properties", "core"),
        (".EDITORCONFIG", "prettier-ini", "ini", "core"),
        (".editorconfig", "prettier-ini", "ini", "core"),
        (".npmrc", "prettier-ini", "ini", "core"),
        (".NPMRC", "prettier-ini", "ini", "core"),
    ] {
        let provider = host
            .format_provider(Path::new(name))
            .unwrap_or_else(|| panic!("{name}"));
        assert_eq!(provider.id, id, "{name}");
        assert_eq!(provider.engine.prettier_parser(), Some(parser), "{name}");
        assert_eq!(provider.engine.prettier_worker(), Some(worker), "{name}");
    }
    for name in [
        "DATA.JSON",
        "Page.XHTML",
        "SAMPLE.JAVA",
        "Script.TS",
        "CONFIG.MTS",
        "CONFIG.CTS",
        "DATA.WEBMANIFEST",
        "PAGE.SHTML",
        "DOC.MDOWN",
        "DOC.MKD",
        "DOC.MDTEXT",
        "DOC.MDTXT",
        "FEED.XSL",
        "FEED.XSLT",
        "CONFIG.PLIST",
        "FEED.RSS",
        "FEED.ATOM",
        "APP.PROP",
        "Readme.MD",
        "APP.ENV",
    ] {
        let provider = host
            .format_provider(Path::new(name))
            .unwrap_or_else(|| panic!("{name}"));
        assert_eq!(provider.priority, 200, "{name}");
        assert!(provider.matches(Path::new(name)));
    }
    for name in [
        "plain.txt",
        "Makefile",
        "deploy.sh",
        "prompt.zsh",
        "fish.fish",
        "legacy.dtd",
        "script.bat",
        "helper.cmd",
        "archive.unknown",
        ".env.example",
        "demo.rs",
        "sample.go",
        "demo.py",
        "legacy.c",
        "legacy.cpp",
        "legacy.cs",
        "legacy.proto",
        "helper.fish",
        "script.lua",
        "config.toml",
    ] {
        assert!(host.format_provider(Path::new(name)).is_none(), "{name}");
    }
    assert!(host.provider_by_id("prettier-json").is_some());
    assert!(host.provider_by_id("prettier-nonexistent").is_none());
    assert_eq!(host.format_providers(Path::new("a.json")).len(), 1);
    // Multi-dot names match on the final extension and file_names are
    // compared case-insensitively.
    assert_eq!(
        host.format_provider(Path::new("app.config.json"))
            .map(|p| p.id.as_str()),
        Some("prettier-json")
    );
    assert_eq!(
        host.format_provider(Path::new("dir/.env.local"))
            .map(|p| p.id.as_str()),
        Some("prettier-dot-properties")
    );
}

#[test]
fn external_providers_precede_builtin_prettier() {
    let env = ControlEnv::new();
    let mut host = default_host(&env);
    host.providers.push(sys_provider(
        "system-biome-json",
        "format-system-biome",
        &["json"],
        Path::new("/bin/true"),
        &[],
        &[],
        &[],
        5000,
        300,
    ));
    host.providers.push(sys_provider(
        "plugin-json",
        "plugin.json",
        &["json"],
        Path::new("/bin/true"),
        &[],
        &[],
        &[],
        5000,
        100,
    ));
    assert_eq!(
        chain(&host, "data.json"),
        vec!["system-biome-json", "plugin-json", "prettier-json"]
    );
    assert_eq!(
        host.format_provider(Path::new("data.json"))
            .map(|p| p.id.as_str()),
        Some("system-biome-json")
    );

    // Java: clang-format (300) > manifest (100) > Prettier Java (200).
    host.providers.push(sys_provider(
        "system-clang-format",
        "format-system-clang-format",
        &["java"],
        Path::new("/bin/true"),
        &[],
        &[],
        &[],
        5000,
        300,
    ));
    host.providers.push(sys_provider(
        "plugin-java",
        "plugin.java",
        &["java"],
        Path::new("/bin/true"),
        &[],
        &[],
        &[],
        5000,
        100,
    ));
    assert_eq!(
        chain(&host, "Sample.java"),
        vec!["system-clang-format", "plugin-java", "prettier-java"]
    );

    // XHTML: manifest (100) > Prettier HTML (200); no system tool matches but
    // the external layer still precedes built-in Prettier.
    host.providers.push(sys_provider(
        "plugin-xhtml",
        "plugin.xhtml",
        &["xhtml"],
        Path::new("/bin/true"),
        &[],
        &[],
        &[],
        5000,
        100,
    ));
    assert_eq!(
        chain(&host, "page.xhtml"),
        vec!["plugin-xhtml", "prettier-html"]
    );

    // Markdown: system biome (300) > manifest (100) > Prettier (200).
    host.providers.push(sys_provider(
        "system-biome",
        "format-system-biome",
        &["md"],
        Path::new("/bin/true"),
        &[],
        &[],
        &[],
        5000,
        300,
    ));
    host.providers.push(sys_provider(
        "plugin-markdown",
        "plugin.md",
        &["md"],
        Path::new("/bin/true"),
        &[],
        &[],
        &[],
        5000,
        100,
    ));
    assert_eq!(
        chain(&host, "notes.md"),
        vec!["system-biome", "plugin-markdown", "prettier-markdown"]
    );

    // Rust has no built-in provider; only the system tool matches.
    host.providers.push(sys_provider(
        "system-rustfmt",
        "format-system-rustfmt",
        &["rs"],
        Path::new("/bin/true"),
        &[],
        &[],
        &[],
        5000,
        300,
    ));
    assert_eq!(chain(&host, "demo.rs"), vec!["system-rustfmt"]);
}

#[test]
fn equal_priority_preserves_registration_order() {
    let env = ControlEnv::new();
    let mut host = default_host(&env);
    host.providers
        .push(prettier_provider("p-150-a", "p-a", &["zzz"], 150));
    host.providers
        .push(prettier_provider("p-150-b", "p-b", &["zzz"], 150));
    host.providers
        .push(prettier_provider("p-300", "p-c", &["zzz"], 300));
    host.providers
        .push(prettier_provider("p-100", "p-d", &["zzz"], 100));
    assert_eq!(
        chain(&host, "file.zzz"),
        vec!["p-300", "p-150-a", "p-150-b", "p-100"]
    );
    // Equal priority with Prettier keeps the earlier registration first.
    host.providers
        .push(prettier_provider("p-200-late", "p-e", &["json"], 200));
    assert_eq!(
        chain(&host, "data.json"),
        vec!["prettier-json", "p-200-late"]
    );

    // The external layer wins over built-in Prettier regardless of the
    // built-in provider's numeric priority.
    let mut external = default_host(&env);
    external.providers.push(sys_provider(
        "system-zzz",
        "format-system-zzz",
        &["zzz"],
        Path::new("/bin/true"),
        &[],
        &[],
        &[],
        5000,
        300,
    ));
    external
        .providers
        .push(prettier_provider("p-high", "p-high", &["zzz"], 300));
    assert_eq!(chain(&external, "file.zzz"), vec!["system-zzz", "p-high"]);
    // Equal priority in the external layer preserves registration order, and
    // the system tool still precedes the manifests inside that layer.
    external.providers.push(sys_provider(
        "plugin-early",
        "plugin.early",
        &["zzz"],
        Path::new("/bin/true"),
        &[],
        &[],
        &[],
        5000,
        100,
    ));
    external.providers.push(sys_provider(
        "plugin-late",
        "plugin.late",
        &["zzz"],
        Path::new("/bin/true"),
        &[],
        &[],
        &[],
        5000,
        100,
    ));
    assert_eq!(
        chain(&external, "file.zzz"),
        vec!["system-zzz", "plugin-early", "plugin-late", "p-high"]
    );
}

#[test]
fn removing_prettier_or_manifest_changes_candidates() {
    let env = ControlEnv::new();
    let mut host = default_host(&env);
    host.providers.push(sys_provider(
        "system-biome-json",
        "format-system-biome",
        &["json"],
        Path::new("/bin/true"),
        &[],
        &[],
        &[],
        5000,
        300,
    ));
    host.providers.push(sys_provider(
        "plugin-json",
        "plugin.json",
        &["json"],
        Path::new("/bin/true"),
        &[],
        &[],
        &[],
        5000,
        100,
    ));
    host.providers
        .retain(|provider| provider.plugin_id != "format-prettier");
    assert_eq!(
        chain(&host, "data.json"),
        vec!["system-biome-json", "plugin-json"]
    );
    host.providers
        .retain(|provider| provider.plugin_id != "plugin.json");
    assert_eq!(chain(&host, "data.json"), vec!["system-biome-json"]);
    assert!(host.provider_by_id("prettier-json").is_none());
    assert!(host.provider_by_id("plugin-json").is_none());

    // Disabling Java Prettier leaves other languages untouched.
    host.providers
        .retain(|provider| provider.plugin_id != "format-prettier-java");
    assert!(chain(&host, "Sample.java").is_empty());
    assert!(host.format_provider(Path::new("notes.md")).is_none());
}

#[cfg(unix)]
#[test]
fn manifest_multi_extension_candidates_and_overrides_via_load() {
    let env = ControlEnv::new();
    let plugins = env.plugins_dir();
    write_script(&plugins.join("bin"), "multi", &script("printf 'ok'"));
    write_plain(
        &plugins.join("multi.toml"),
        "id = \"multi\"\nextensions = [\"json\", \"JSON5\"]\nfile_names = [\"SpecialFile\"]\ncommand = \"bin/multi\"\n",
    );
    let host = PluginHost::load_with_env(&env.host_env(), &BTreeMap::new());
    assert_eq!(
        chain(&host, "data.json"),
        vec!["plugin-multi", "prettier-json"]
    );
    assert_eq!(
        chain(&host, "data.json5"),
        vec!["plugin-multi", "prettier-json5"]
    );
    assert_eq!(
        chain(&host, "specialfile"),
        vec!["plugin-multi"],
        "file_names matches without an extension"
    );
    assert_eq!(chain(&host, "SPECIALFILE"), vec!["plugin-multi"]);
    let provider = host.provider_by_id("plugin-multi").unwrap();
    assert_eq!(provider.extensions, vec!["json", "json5"]);
    assert_eq!(provider.file_names, vec!["SpecialFile"]);
    assert_eq!(provider.priority, 100);

    let no_prettier =
        PluginHost::load_with_env(&env.host_env(), &overrides(&[("format-prettier", false)]));
    assert_eq!(chain(&no_prettier, "data.json"), vec!["plugin-multi"]);
    assert_eq!(chain(&no_prettier, "data.json5"), vec!["plugin-multi"]);
    let no_manifest =
        PluginHost::load_with_env(&env.host_env(), &overrides(&[("plugin.multi", false)]));
    assert_eq!(chain(&no_manifest, "data.json"), vec!["prettier-json"]);
    assert!(chain(&no_manifest, "specialfile").is_empty());
    let neither = PluginHost::load_with_env(
        &env.host_env(),
        &overrides(&[("format-prettier", false), ("plugin.multi", false)]),
    );
    assert!(chain(&neither, "data.json").is_empty());
}

#[test]
fn java_prettier_is_an_independent_builtin_provider() {
    let env = ControlEnv::new();
    let host = default_host(&env);
    let java = host.format_provider(Path::new("Sample.java")).unwrap();
    assert_eq!(java.id, "prettier-java");
    assert_eq!(java.plugin_id, "format-prettier-java");
    assert_eq!(java.engine.prettier_worker(), Some("java"));
    let json = host.format_provider(Path::new("data.json")).unwrap();
    assert_eq!(json.plugin_id, "format-prettier");
    assert_eq!(json.engine.prettier_worker(), Some("core"));
    let java_plugin = host
        .records
        .iter()
        .find(|record| record.descriptor.id == "format-prettier-java")
        .unwrap();
    assert_eq!(java_plugin.provider_ids, vec!["prettier-java".to_string()]);
}
