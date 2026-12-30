// ---------------------------------------------------------------------------
// PLG-02 内置贡献：核心能力记录与 Prettier 格式化 Provider
// ---------------------------------------------------------------------------
//
// Built-in site features (Markdown, source, media, archives, export, ...) are
// compiled in and always enabled; they no longer contribute typed ports or
// plugin-switchable fallbacks. The only built-in extension records left are
// the two Prettier plugins, which contribute formatter providers on top of the
// read-only core capability records. These tests pin that shape and assert the
// core records and capabilities stay active regardless of formatter switches.

use super::*;

const CORE_CAPABILITIES: [&str; 15] = [
    "assets",
    "core.csp",
    "core.encoding",
    "core.fs",
    "core.layout",
    "core.mime",
    "core.navigation",
    "core.path",
    "core.runtime",
    "core.settings",
    "core.shell",
    "page.actions",
    "page.islands",
    "page.shell",
    "routes",
];

const PRETTIER_PROVIDER_IDS: [&str; 19] = [
    "prettier-json",
    "prettier-json5",
    "prettier-jsonc",
    "prettier-babel",
    "prettier-typescript",
    "prettier-css",
    "prettier-scss",
    "prettier-less",
    "prettier-html",
    "prettier-vue",
    "prettier-svelte",
    "prettier-markdown",
    "prettier-mdx",
    "prettier-yaml",
    "prettier-graphql",
    "prettier-xml",
    "prettier-ini",
    "prettier-dot-properties",
    "prettier-java",
];

fn formatter_overrides() -> BTreeMap<String, bool> {
    BTreeMap::from([
        ("format-prettier".to_string(), false),
        ("format-prettier-java".to_string(), false),
    ])
}

#[test]
fn builtins_publish_prettier_providers_only() {
    let host = PluginHost::builtins();
    let provider_ids: Vec<&str> = host
        .providers
        .iter()
        .map(|provider| provider.id.as_str())
        .collect();
    assert_eq!(provider_ids, PRETTIER_PROVIDER_IDS);

    for provider in &host.providers {
        assert_eq!(
            provider.priority, 200,
            "built-in Prettier priority: {}",
            provider.id
        );
        assert!(
            matches!(provider.engine, FormatEngine::Prettier { .. }),
            "{} must use the Prettier engine",
            provider.id
        );
        let expected_plugin = if provider.id == "prettier-java" {
            "format-prettier-java"
        } else {
            "format-prettier"
        };
        assert_eq!(provider.plugin_id, expected_plugin, "{}", provider.id);
        let expected_worker = if expected_plugin == "format-prettier-java" {
            "java"
        } else {
            "core"
        };
        assert_eq!(
            provider.engine.prettier_parser(),
            provider.id.strip_prefix("prettier-"),
            "parser follows the provider id: {}",
            provider.id
        );
        assert_eq!(
            provider.engine.prettier_worker(),
            Some(expected_worker),
            "worker for {}",
            provider.id
        );
        let record = record(&host, expected_plugin);
        assert!(
            record.provider_ids.contains(&provider.id),
            "{} must be recorded on {}",
            provider.id,
            expected_plugin
        );
    }
    let prettier = record(&host, "format-prettier");
    assert_eq!(prettier.descriptor.kind, PluginKind::Builtin);
    assert_eq!(prettier.provider_ids.len(), 18);
    let java = record(&host, "format-prettier-java");
    assert_eq!(java.descriptor.kind, PluginKind::Builtin);
    assert_eq!(java.provider_ids, vec!["prettier-java".to_string()]);
    assert_eq!(host.providers.len(), 19);

    // Every provider belongs to an active built-in record; no feature port
    // records (preview/action/island/asset/service) exist any more.
    for provider in &host.providers {
        let owner = record(&host, &provider.plugin_id);
        assert!(owner.active, "{}", provider.plugin_id);
        assert_eq!(owner.status, PluginStatus::Active);
    }
    let mut record_ids: Vec<&str> = host
        .records
        .iter()
        .map(|record| record.descriptor.id.as_str())
        .collect();
    record_ids.sort_unstable();
    assert_eq!(
        record_ids,
        [
            "core-fs",
            "core-navigation",
            "core-runtime",
            "core-security",
            "core-settings",
            "core-shell",
            "format-prettier",
            "format-prettier-java",
        ]
    );
}

#[test]
fn prettier_provider_matching_covers_extensions_and_file_names() {
    let host = PluginHost::builtins();
    let cases = [
        ("data.json", Some("prettier-json")),
        ("data.json5", Some("prettier-json5")),
        ("data.jsonc", Some("prettier-jsonc")),
        ("app.js", Some("prettier-babel")),
        ("app.mjs", Some("prettier-babel")),
        ("app.jsx", Some("prettier-babel")),
        ("app.ts", Some("prettier-typescript")),
        ("app.tsx", Some("prettier-typescript")),
        ("style.css", Some("prettier-css")),
        ("style.scss", Some("prettier-scss")),
        ("style.less", Some("prettier-less")),
        ("page.html", Some("prettier-html")),
        ("page.xhtml", Some("prettier-html")),
        ("App.vue", Some("prettier-vue")),
        ("App.svelte", Some("prettier-svelte")),
        ("doc.md", Some("prettier-markdown")),
        ("doc.markdown", Some("prettier-markdown")),
        ("doc.mdx", Some("prettier-mdx")),
        ("config.yaml", Some("prettier-yaml")),
        ("config.yml", Some("prettier-yaml")),
        ("schema.graphql", Some("prettier-graphql")),
        ("feed.xml", Some("prettier-xml")),
        ("app.ini", Some("prettier-ini")),
        (".editorconfig", Some("prettier-ini")),
        ("app.properties", Some("prettier-dot-properties")),
        (".env", Some("prettier-dot-properties")),
        (".env.local", Some("prettier-dot-properties")),
        ("Main.java", Some("prettier-java")),
        // Formats handled only by optional system tools stay unmatched.
        ("demo.rs", None),
        ("script.sh", None),
        ("main.go", None),
        ("main.py", None),
        ("unknown.zzz", None),
    ];
    for (path, expected) in cases {
        assert_eq!(
            host.format_provider(Path::new(path))
                .map(|provider| provider.id.as_str()),
            expected,
            "provider for {path}"
        );
        assert_eq!(
            host.format_providers(Path::new(path)).len(),
            usize::from(expected.is_some()),
            "only one built-in provider matches {path}"
        );
    }
    // Matching is case-insensitive on the extension.
    assert_eq!(
        host.format_provider(Path::new("DATA.JSON"))
            .map(|provider| provider.id.as_str()),
        Some("prettier-json")
    );
    assert_eq!(
        host.format_provider(Path::new("APP.JAVA"))
            .map(|provider| provider.id.as_str()),
        Some("prettier-java")
    );
    assert_eq!(
        host.provider_by_id("prettier-markdown")
            .map(|p| p.label.as_str()),
        Some("Prettier (markdown)")
    );
    assert!(host.provider_by_id("prettier-missing").is_none());
}

#[test]
fn core_capabilities_are_read_only_and_survive_formatter_switches() {
    let host = PluginHost::load_with_env(&PluginHostEnv::default(), &formatter_overrides());

    // All six core records stay active; their capabilities form the complete
    // capability set when every formatter is off.
    let core_ids = [
        "core-runtime",
        "core-fs",
        "core-security",
        "core-navigation",
        "core-settings",
        "core-shell",
    ];
    for id in core_ids {
        let core = record(&host, id);
        assert_eq!(core.descriptor.kind, PluginKind::Core, "{id}");
        assert_eq!(core.status, PluginStatus::Active, "{id}");
        assert!(core.active, "{id}");
        assert_eq!(core.reason, None, "{id}");
    }
    for id in ["format-prettier", "format-prettier-java"] {
        let formatter = record(&host, id);
        assert_eq!(formatter.status, PluginStatus::Disabled, "{id}");
        assert!(!formatter.active, "{id}");
        assert!(formatter.provider_ids.is_empty(), "{id}");
    }
    let expected: std::collections::BTreeSet<String> = CORE_CAPABILITIES
        .iter()
        .map(|capability| capability.to_string())
        .collect();
    assert_eq!(
        host.capabilities, expected,
        "formatter switches must not remove core capabilities or leave format capabilities"
    );
    assert!(!host.capabilities.contains("format"));
    assert!(host.providers.is_empty());
    assert!(
        host.records
            .iter()
            .all(|record| !record.descriptor.id.starts_with("ext-")),
        "no removed built-in feature plugin records remain: {:?}",
        host.records
            .iter()
            .map(|record| record.descriptor.id.as_str())
            .collect::<Vec<_>>()
    );
    let non_core: Vec<&str> = host
        .records
        .iter()
        .filter(|record| record.descriptor.kind != PluginKind::Core)
        .map(|record| record.descriptor.id.as_str())
        .collect();
    assert!(
        non_core
            .iter()
            .all(|id| id.starts_with("format-") || id.starts_with("plugin.")),
        "only formatter records may be switchable: {non_core:?}"
    );
    // Unavailable system tools are still listed but never register providers.
    assert!(
        host.records
            .iter()
            .any(|record| record.descriptor.id == "format-system-rustfmt"
                && record.status == PluginStatus::Unavailable),
        "{:?}",
        host.records
            .iter()
            .map(|record| (record.descriptor.id.as_str(), record.status))
            .collect::<Vec<_>>()
    );
    assert!(host.missing_system_tools.contains(&"rustfmt".to_string()));
}

#[test]
fn core_overrides_cannot_disable_records_or_capabilities() {
    let overrides = BTreeMap::from([
        ("core-runtime".to_string(), false),
        ("core-fs".to_string(), false),
        ("core-shell".to_string(), false),
    ]);
    let host = PluginHost::load_with_env(&PluginHostEnv::default(), &overrides);
    for id in ["core-runtime", "core-fs", "core-shell"] {
        let core = record(&host, id);
        assert_eq!(core.status, PluginStatus::Active, "{id}");
        assert!(core.active, "{id}");
        assert_eq!(core.reason, None, "{id}");
    }
    for id in ["core-runtime", "core-fs", "core-shell"] {
        assert!(
            host.diagnostics
                .iter()
                .any(|line| line.contains(&format!("核心插件 {id} 不可关闭，已忽略配置"))),
            "missing diagnostic for {id}: {:?}",
            host.diagnostics
        );
    }
    assert!(
        CORE_CAPABILITIES
            .iter()
            .all(|capability| host.capabilities.contains(*capability)),
        "{:?}",
        host.capabilities
    );
    // Core overrides never touch formatter composition: Prettier stays active.
    assert_eq!(
        record(&host, "format-prettier").status,
        PluginStatus::Active
    );
    assert_eq!(
        record(&host, "format-prettier-java").status,
        PluginStatus::Active
    );
    assert_eq!(host.providers.len(), 19);
    assert!(host.capabilities.contains("format"));
    assert!(host.capabilities.contains("format:format-prettier"));
    assert!(host.capabilities.contains("format:format-prettier-java"));
}

// ---------------------------------------------------------------------------
// Dependency gating for contributor plugins. The public built-in composition
// always provides core capabilities, so this drives the production `compose`
// state machine through `PluginHost::compose_for_test` with small custom
// plugins: a formatter dependency is Blocked until the required capability is
// provided, active when the provider is present in order, and Blocked again
// when the provider is disabled by an explicit override.
// ---------------------------------------------------------------------------

#[test]
fn formatter_dependencies_are_gated_by_required_capabilities() {
    let capability_plugin = || {
        TestPlugin::new(
            test_descriptor(
                "test-capability",
                PluginKind::Builtin,
                &["assets"],
                &["test.cap"],
            ),
            |ctx| {
                ctx.register_capability("test.cap");
                Ok(Effect::empty())
            },
        )
    };
    let formatter_plugin = || {
        TestPlugin::new(
            test_descriptor(
                "test-formatter",
                PluginKind::Builtin,
                &["test.cap"],
                &["format"],
            ),
            |ctx| {
                Ok(ctx.register_format_provider(provider(
                    "test-formatter-json",
                    "plugin.test-formatter",
                    &["testfmt"],
                    140,
                )))
            },
        )
    };

    // Without a provider for `test.cap`, the dependent formatter is Blocked and
    // contributes no provider.
    let blocked = PluginHost::compose_for_test(
        vec![Box::new(formatter_plugin()) as Box<dyn Plugin>],
        &BTreeMap::new(),
    );
    assert_eq!(
        record(&blocked, "test-formatter").status,
        PluginStatus::Blocked
    );
    assert_eq!(
        record(&blocked, "test-formatter").reason.as_deref(),
        Some("缺少依赖: test.cap")
    );
    assert!(blocked.providers.is_empty());
    assert!(blocked.format_provider(Path::new("x.testfmt")).is_none());
    assert!(!blocked.capabilities.contains("format"));

    // With the capability provider first, the dependent formatter activates and
    // its provider participates in the normal priority chain.
    let host = PluginHost::compose_for_test(
        vec![
            Box::new(capability_plugin()) as Box<dyn Plugin>,
            Box::new(formatter_plugin()) as Box<dyn Plugin>,
        ],
        &BTreeMap::new(),
    );
    assert_eq!(
        record(&host, "test-capability").status,
        PluginStatus::Active
    );
    assert_eq!(record(&host, "test-formatter").status, PluginStatus::Active);
    assert_eq!(
        host.format_provider(Path::new("x.testfmt"))
            .map(|provider| provider.id.as_str()),
        Some("test-formatter-json")
    );
    assert!(host.capabilities.contains("format:plugin.test-formatter"));

    // Disabling the capability provider through run-unit overrides blocks the
    // dependent formatter instead of leaving a dangling provider.
    let disabled = PluginHost::compose_for_test(
        vec![
            Box::new(capability_plugin()) as Box<dyn Plugin>,
            Box::new(formatter_plugin()) as Box<dyn Plugin>,
        ],
        &overrides(&[("test-capability", false)]),
    );
    assert_eq!(
        record(&disabled, "test-capability").status,
        PluginStatus::Disabled
    );
    assert_eq!(
        record(&disabled, "test-formatter").status,
        PluginStatus::Blocked
    );
    assert!(disabled.format_provider(Path::new("x.testfmt")).is_none());
}
