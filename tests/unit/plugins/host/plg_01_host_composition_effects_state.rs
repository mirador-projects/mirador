// ---------------------------------------------------------------------------
// PLG-01 插件宿主组合、依赖、Effect 回滚与状态机
// ---------------------------------------------------------------------------

use super::*;

const CORE_IDS: [&str; 6] = [
    "core-runtime",
    "core-fs",
    "core-security",
    "core-navigation",
    "core-settings",
    "core-shell",
];
const EXT_IDS: [&str; 7] = [
    "ext-markdown",
    "ext-source",
    "ext-highlight",
    "ext-media",
    "ext-archive",
    "ext-html",
    "ext-export",
];
const PRETTIER_IDS: [&str; 18] = [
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
];

#[test]
fn builtins_compose_cores_then_extensions_then_prettier() {
    let host = PluginHost::builtins();
    let ids: Vec<&str> = host
        .records
        .iter()
        .map(|record| record.descriptor.id.as_str())
        .collect();
    let mut expected: Vec<&str> = Vec::new();
    expected.extend(CORE_IDS);
    expected.extend(EXT_IDS);
    expected.push("format-prettier");
    expected.push("format-prettier-java");
    assert_eq!(ids, expected);

    let mut kinds: BTreeMap<&str, usize> = BTreeMap::new();
    for record in &host.records {
        *kinds.entry(record.descriptor.kind.label()).or_default() += 1;
        assert_eq!(
            record.status,
            PluginStatus::Active,
            "{}",
            record.descriptor.id
        );
        assert!(record.active, "{}", record.descriptor.id);
        assert_eq!(record.reason, None, "{}", record.descriptor.id);
        assert_eq!(record.effective_path, None, "{}", record.descriptor.id);
    }
    assert_eq!(kinds.get("核心"), Some(&6));
    assert_eq!(kinds.get("内置扩展"), Some(&9));
    assert_eq!(host.records.len(), 15);
    assert!(host.diagnostics.is_empty());
    assert!(host.plugin_dirs.is_empty());
    assert!(host.missing_system_tools.is_empty());

    let prettier = record(&host, "format-prettier");
    assert_eq!(prettier.descriptor.kind, PluginKind::Builtin);
    assert_eq!(prettier.provider_ids, PRETTIER_IDS);
    let java = record(&host, "format-prettier-java");
    assert_eq!(java.provider_ids, vec!["prettier-java".to_string()]);
    assert_eq!(host.providers.len(), 19);
}

#[test]
fn builtin_descriptors_publish_requires_and_provides() {
    let host = PluginHost::builtins();
    let core_fs = record(&host, "core-fs");
    assert_eq!(
        core_fs.descriptor.provides,
        vec!["core.fs", "core.encoding", "core.mime"]
    );
    assert_eq!(core_fs.descriptor.requires, vec!["routes"]);
    let runtime = record(&host, "core-runtime");
    assert_eq!(
        runtime.descriptor.provides,
        vec![
            "core.runtime",
            "routes",
            "assets",
            "page.shell",
            "page.actions",
            "page.islands"
        ]
    );
    let security = record(&host, "core-security");
    assert_eq!(security.descriptor.name, "安全边界");
    assert_eq!(security.descriptor.provides, vec!["core.csp", "core.path"]);
    assert_eq!(
        security.descriptor.description,
        "CSP、nonce 与路径边界的校验。"
    );
    let html = record(&host, "ext-html");
    assert_eq!(html.descriptor.requires, vec!["core.fs", "core.csp"]);
    assert_eq!(
        html.descriptor.description,
        "处理 HTML 文件：直接打开原文件并支持源码预览。"
    );
    let settings = record(&host, "core-settings");
    assert_eq!(
        settings.descriptor.description,
        "命令行参数、配置保存、TLS 与重启。"
    );
    let export = record(&host, "ext-export");
    assert_eq!(
        export.descriptor.requires,
        vec!["ext.markdown", "ext.html", "assets"]
    );
    assert_eq!(export.descriptor.provides, vec!["ext.export"]);
    assert_eq!(export.descriptor.kind, PluginKind::Builtin);
    let highlight = record(&host, "ext-highlight");
    assert_eq!(highlight.descriptor.requires, vec!["ext.source", "assets"]);
    let source = record(&host, "ext-source");
    assert!(
        source
            .descriptor
            .requires
            .contains(&"page.shell".to_string())
    );
    let markdown = record(&host, "ext-markdown");
    assert_eq!(markdown.descriptor.provides, vec!["ext.markdown"]);
    for record in &host.records {
        for capability in &record.descriptor.requires {
            assert!(
                host.capabilities.contains(capability),
                "{} requires {capability} but composition lacks it",
                record.descriptor.id
            );
        }
    }
    for capability in [
        "core.runtime",
        "routes",
        "assets",
        "page.shell",
        "page.actions",
        "page.islands",
        "core.fs",
        "core.encoding",
        "core.mime",
        "core.csp",
        "core.path",
        "core.navigation",
        "core.settings",
        "core.appearance",
        "core.layout",
    ] {
        assert!(
            host.capabilities.contains(capability),
            "missing {capability}"
        );
    }
    for capability in [
        "ext.markdown",
        "ext.source",
        "ext.html",
        "ext.export",
        "ext.media",
        "ext.archive",
        "format",
        "highlight",
    ] {
        assert!(
            host.capabilities.contains(capability),
            "missing {capability}"
        );
    }
    assert!(host.capabilities.contains("format:format-prettier"));
    assert!(host.capabilities.contains("format:format-prettier-java"));
    assert!(!host.capabilities.contains("format:format-system-rustfmt"));
    assert!(!host.capabilities.contains("core.trust"));
}

#[test]
fn status_and_kind_labels_are_product_copy() {
    assert_eq!(PluginKind::Core.label(), "核心");
    assert_eq!(PluginKind::Builtin.label(), "内置扩展");
    assert_eq!(PluginKind::External.label(), "外部能力");
    assert_eq!(PluginStatus::Active.label(), "已启用");
    assert_eq!(PluginStatus::Disabled.label(), "已禁用");
    assert_eq!(PluginStatus::Blocked.label(), "缺少依赖");
    assert_eq!(PluginStatus::Unavailable.label(), "不可用");
    assert_eq!(PluginStatus::Failed.label(), "初始化失败");
    let active = serde_json::to_value(record(&PluginHost::builtins(), "ext-markdown")).unwrap();
    assert_eq!(active["status"], "active");
    assert_eq!(active["active"], true);
    assert_eq!(active["descriptor"]["kind"], "builtin");
    assert_eq!(active["provider_ids"], serde_json::json!([]));
    assert!(active["reason"].is_null());
    let host = PluginHost::builtins();
    for id in ["core-fs", "ext-markdown"] {
        let value = serde_json::to_value(record(&host, id)).unwrap();
        assert!(value.get("reason").is_some());
        assert!(value["descriptor"].get("requires").is_some());
        assert!(value["descriptor"].get("provides").is_some());
    }
}

#[test]
fn effect_revert_removes_only_its_own_registrations_and_capabilities() {
    let mut ctx = Context::with_core();
    assert!(ctx.has_capability("core.runtime"));
    assert!(!ctx.has_capability("format"));
    let a = ctx.register_format_provider(provider("a-json", "plugin-a", &["json"], 200));
    let b = ctx.register_format_provider(provider("b-json", "plugin-b", &["json"], 200));
    let mut combined = Effect::empty();
    combined.extend(a);
    combined.extend(b);
    assert!(!combined.is_empty());
    let preview = ctx.register_preview("plugin-a", PreviewKind::Markdown, 700);
    let action = ctx.register_action("plugin-a", ActionKind::HtmlSource);
    let island = ctx.register_island("plugin-a", IslandKind::Source);
    let asset = ctx.register_asset("plugin-a", AssetKind::HighlightCss);
    let service = ctx.register_service("plugin-a", ServiceKind::Highlight);
    ctx.register_capability("custom.capability");
    assert!(ctx.has_capability("format"));
    assert!(ctx.has_capability("format:plugin-a"));
    assert!(ctx.has_capability("format:plugin-b"));
    assert_eq!(ctx.format_providers.len(), 2);
    assert_eq!(ctx.previews.len(), 1);
    assert_eq!(ctx.actions.len(), 1);
    assert_eq!(ctx.islands.len(), 1);
    assert_eq!(ctx.assets.len(), 1);
    assert_eq!(ctx.services.len(), 1);

    ctx.revert(combined);
    assert!(ctx.format_providers.is_empty());
    assert!(!ctx.has_capability("format"));
    assert!(!ctx.has_capability("format:plugin-a"));
    assert!(!ctx.has_capability("format:plugin-b"));
    assert!(ctx.has_capability("custom.capability"));
    assert!(ctx.has_capability("core.runtime"));
    // The non-format effects were not part of `combined`, so they survive.
    assert_eq!(ctx.previews.len(), 1);
    assert_eq!(ctx.actions.len(), 1);
    assert_eq!(ctx.islands.len(), 1);
    assert_eq!(ctx.assets.len(), 1);
    assert_eq!(ctx.services.len(), 1);
    let mut others = Effect::empty();
    others.extend(preview);
    others.extend(action);
    others.extend(island);
    others.extend(asset);
    others.extend(service);
    ctx.revert(others);
    assert!(ctx.previews.is_empty());
    assert!(ctx.actions.is_empty());
    assert!(ctx.islands.is_empty());
    assert!(ctx.assets.is_empty());
    assert!(ctx.services.is_empty());
    assert!(!ctx.has_capability("format"));
}

#[test]
fn reverting_one_provider_keeps_format_capability_for_the_other() {
    let mut ctx = Context::with_core();
    let a = ctx.register_format_provider(provider("a-json", "plugin-a", &["json"], 200));
    let _b = ctx.register_format_provider(provider("b-json", "plugin-b", &["json"], 200));
    ctx.revert(a);
    assert!(!ctx.has_capability("format:plugin-a"));
    assert!(ctx.has_capability("format:plugin-b"));
    assert!(ctx.has_capability("format"));
    assert_eq!(ctx.format_providers.len(), 1);
    assert_eq!(ctx.format_providers[0].id, "b-json");
}

#[test]
fn snapshot_restore_matches_failed_activation_rollback_contract() {
    // `compose` snapshots the context before activating a plugin and
    // restores it on an error; `Context: Clone` is the rollback mechanism.
    let mut ctx = Context::with_core();
    let _existing = ctx.register_format_provider(provider("existing", "plugin-ok", &["json"], 200));
    let snapshot = ctx.clone();
    let _partial = ctx.register_format_provider(provider("partial", "plugin-bad", &["x"], 200));
    let _preview = ctx.register_preview("plugin-bad", PreviewKind::Markdown, 700);
    ctx.register_capability("partial.cap");
    // Replacing the live context with the pre-activation snapshot removes
    // every partial registration and derived capability.
    ctx = snapshot.clone();
    assert_eq!(provider_ids(&ctx), vec!["existing".to_string()]);
    assert!(!ctx.has_capability("format:plugin-bad"));
    assert!(!ctx.has_capability("partial.cap"));
    assert!(ctx.has_capability("format:plugin-ok"));
    assert!(ctx.has_capability("format"));
    assert_eq!(snapshot.format_providers.len(), 1);
    assert_eq!(snapshot.previews.len(), 0);
    assert_eq!(ctx.previews.len(), 0);
}

#[test]
fn builtins_expose_no_failed_or_blocked_records() {
    // PLG-01 known boundary: the Failed branch is defensive. Every plugin
    // reachable through the public composition either passes `check` and
    // activates successfully (built-ins, resolved system tools, manifests
    // with a resolvable command) or stops before activation.
    let host = PluginHost::builtins();
    assert!(
        host.records
            .iter()
            .all(|record| record.status == PluginStatus::Active)
    );
}

#[cfg(unix)]
#[test]
fn overrides_disable_block_and_ignore_core_false_with_diagnostics() {
    let env = ControlEnv::new();
    write_script(&env.bin, "rustfmt", &script("printf '\\n\\n'\n/bin/cat"));
    let overrides = overrides(&[
        ("core-fs", false),
        ("ext-markdown", false),
        ("ext-html", false),
        ("ext-source", false),
        ("format-prettier-java", false),
        ("format-system-rustfmt", false),
    ]);
    let host = PluginHost::load_with_env(&env.host_env(), &overrides);

    // Core false is ignored, still active, with a diagnostic.
    let core_fs = record(&host, "core-fs");
    assert_eq!(core_fs.status, PluginStatus::Active);
    assert!(core_fs.active);
    assert!(
        host.diagnostics
            .iter()
            .any(|line| line.contains("核心插件 core-fs 不可关闭，已忽略配置")),
        "{:?}",
        host.diagnostics
    );
    assert!(record(&host, "core-runtime").active);

    // Disabled non-core plugins never activate and register nothing.
    let markdown = record(&host, "ext-markdown");
    assert_eq!(markdown.status, PluginStatus::Disabled);
    assert!(!markdown.active);
    assert_eq!(markdown.reason.as_deref(), Some("插件配置中已关闭"));
    assert!(markdown.provider_ids.is_empty());
    let source = record(&host, "ext-source");
    assert_eq!(source.status, PluginStatus::Disabled);
    let html = record(&host, "ext-html");
    assert_eq!(html.status, PluginStatus::Disabled);
    assert!(!host.preview(PreviewKind::Markdown));
    assert!(!host.preview(PreviewKind::Source));
    assert!(!host.preview(PreviewKind::Html));
    assert!(!host.action(ActionKind::HtmlSource));

    // Dependents become Blocked with every missing capability named.
    let export = record(&host, "ext-export");
    assert_eq!(export.status, PluginStatus::Blocked);
    assert_eq!(
        export.reason.as_deref(),
        Some("缺少依赖: ext.markdown, ext.html")
    );
    assert!(!export.active);
    assert!(!host.action(ActionKind::Export));
    assert!(!host.island(IslandKind::Export));
    let highlight = record(&host, "ext-highlight");
    assert_eq!(highlight.status, PluginStatus::Blocked);
    assert_eq!(highlight.reason.as_deref(), Some("缺少依赖: ext.source"));
    assert!(!host.highlight_enabled());

    // Independent plugins stay active.
    for id in ["ext-media", "ext-archive", "format-prettier"] {
        assert_eq!(record(&host, id).status, PluginStatus::Active, "{id}");
    }
    assert!(host.preview(PreviewKind::Archive));
    assert!(host.preview(PreviewKind::Media));
    assert!(!host.preview(PreviewKind::Markdown));

    // Disabled system tool: record is Disabled, no provider, not "missing".
    let rustfmt = record(&host, "format-system-rustfmt");
    assert_eq!(rustfmt.status, PluginStatus::Disabled);
    assert_eq!(rustfmt.reason.as_deref(), Some("插件配置中已关闭"));
    assert_eq!(rustfmt.effective_path, None);
    assert!(!host.missing_system_tools.contains(&"rustfmt".to_string()));
    assert!(
        host.format_provider(Path::new("demo.rs")).is_none(),
        "disabled rustfmt tool must not leave a provider"
    );
    // Prettier Java can be disabled independently.
    assert_eq!(
        record(&host, "format-prettier-java").status,
        PluginStatus::Disabled
    );
    assert!(host.format_provider(Path::new("Sample.java")).is_none());
    assert!(host.format_provider(Path::new("data.json")).is_some());

    // Missing tools still appear as Unavailable with a helpful reason.
    let biome = record(&host, "format-system-biome");
    assert_eq!(biome.status, PluginStatus::Unavailable);
    assert_eq!(
        biome.reason.as_deref(),
        Some("找不到可执行文件: biome（可在路径配置中指定）")
    );
    assert!(!biome.active);
    assert!(biome.provider_ids.is_empty());
    assert_eq!(biome.effective_path, None);
}

#[cfg(unix)]
#[test]
fn missing_manifest_command_is_unavailable_while_valid_manifest_is_active() {
    let env = ControlEnv::new();
    let plugins = env.plugins_dir();
    std::fs::create_dir_all(&plugins).unwrap();
    write_manifest(&plugins.join("good.toml"), "good", &["good"], "goodfmt");
    write_script(&env.bin, "goodfmt", &script("printf 'ok'\n/bin/cat"));
    write_manifest(
        &plugins.join("missing.toml"),
        "missing",
        &["missing"],
        "definitely-not-a-real-formatter-xyz",
    );
    let host = PluginHost::load_with_env(&env.host_env(), &BTreeMap::new());
    let good = record(&host, "plugin.good");
    assert_eq!(good.status, PluginStatus::Active);
    assert_eq!(good.provider_ids, vec!["plugin-good".to_string()]);
    assert_eq!(good.effective_path, None);
    let missing = record(&host, "plugin.missing");
    assert_eq!(missing.status, PluginStatus::Unavailable);
    assert_eq!(
        missing.reason.as_deref(),
        Some("找不到插件命令: definitely-not-a-real-formatter-xyz")
    );
    assert!(missing.provider_ids.is_empty());
    assert!(!missing.active);
    assert_eq!(missing.descriptor.kind, PluginKind::External);
    assert_eq!(missing.descriptor.provides, vec!["format"]);
    assert_eq!(missing.descriptor.requires, vec!["core.fs"]);
    assert!(host.provider_by_id("plugin-good").is_some());
    assert!(host.provider_by_id("plugin-missing").is_none());

    // Disabling an unavailable manifest turns it into Disabled without
    // probing or activating it.
    let disabled =
        PluginHost::load_with_env(&env.host_env(), &overrides(&[("plugin.missing", false)]));
    let missing = record(&disabled, "plugin.missing");
    assert_eq!(missing.status, PluginStatus::Disabled);
    assert_eq!(missing.reason.as_deref(), Some("插件配置中已关闭"));
}

#[cfg(unix)]
#[test]
fn provider_ids_effective_paths_and_plugin_dirs_are_reported() {
    let env = ControlEnv::new();
    let biome = write_script(&env.bin, "biome", &script("printf ' '; /bin/cat"));
    let rustfmt = write_script(&env.bin, "rustfmt", &script("/bin/cat"));
    let plugins = env.plugins_dir();
    let local = write_script(
        &plugins.join("bin"),
        "localfmt",
        &script("printf 'local'\n/bin/cat"),
    );
    write_manifest(
        &plugins.join("local.toml"),
        "local",
        &["loc"],
        "bin/localfmt",
    );
    // Inject an explicit executable-adjacent plugin directory instead of
    // relying on whatever sits next to the test binary.
    let exe_plugins = env.root().join("exe-plugins");
    std::fs::create_dir_all(&exe_plugins).unwrap();
    let host_env = env.host_env().with_exe_plugin_dir(&exe_plugins);
    let host = PluginHost::load_with_env(&host_env, &BTreeMap::new());

    let biome_record = record(&host, "format-system-biome");
    assert_eq!(biome_record.status, PluginStatus::Active);
    assert_eq!(
        biome_record.provider_ids,
        vec!["system-biome".to_string(), "system-biome-json".to_string()]
    );
    assert_eq!(biome_record.effective_path, Some(biome));
    let rustfmt_record = record(&host, "format-system-rustfmt");
    assert_eq!(
        rustfmt_record.provider_ids,
        vec!["system-rustfmt".to_string()]
    );
    assert_eq!(rustfmt_record.effective_path, Some(rustfmt));
    let local_record = record(&host, "plugin.local");
    assert_eq!(local_record.provider_ids, vec!["plugin-local".to_string()]);
    assert_eq!(local_record.effective_path, None);

    let local_provider = host.provider_by_id("plugin-local").unwrap();
    match &local_provider.engine {
        FormatEngine::System { program, .. } => assert_eq!(program, &local),
        other => panic!("unexpected engine {other:?}"),
    }
    assert_eq!(
        host.provider_by_id("system-biome-json").unwrap().priority,
        300
    );
    assert_eq!(host.provider_by_id("system-biome").unwrap().priority, 300);
    assert_eq!(host.provider_by_id("prettier-json").unwrap().priority, 200);
    assert_eq!(local_provider.priority, 100);
    assert_eq!(
        host.format_provider(Path::new("data.json"))
            .map(|p| p.id.as_str()),
        Some("system-biome-json")
    );
    assert_eq!(
        host.format_provider(Path::new("demo.loc"))
            .map(|p| p.id.as_str()),
        Some("plugin-local")
    );
    assert!(host.format_provider(Path::new("unknown.zzz")).is_none());

    // Plugin dirs: executable-adjacent first, config/plugins second, no dup.
    assert_eq!(host.plugin_dirs[0], exe_plugins);
    assert_eq!(host.plugin_dirs[1], plugins);
    let unique: std::collections::BTreeSet<_> = host.plugin_dirs.iter().collect();
    assert_eq!(unique.len(), host.plugin_dirs.len());

    // An executable-adjacent directory equal to `<config>/plugins` is deduped.
    let same = env.host_env().with_exe_plugin_dir(env.plugins_dir());
    let deduped = PluginHost::load_with_env(&same, &BTreeMap::new());
    assert_eq!(deduped.plugin_dirs, vec![plugins]);
}

#[cfg(unix)]
#[test]
fn system_tool_records_report_missing_tools_and_plugin_dirs() {
    let env = ControlEnv::new();
    let host = PluginHost::load_with_env(&env.host_env(), &BTreeMap::new());
    assert_eq!(
        host.missing_system_tools,
        vec![
            "biome".to_string(),
            "rustfmt".to_string(),
            "gofmt".to_string(),
            "ruff".to_string(),
            "clang-format".to_string(),
            "shfmt".to_string(),
            "fish_indent".to_string(),
            "stylua".to_string(),
            "tombi".to_string(),
        ]
    );
    for command in [
        "biome",
        "rustfmt",
        "gofmt",
        "ruff",
        "clang-format",
        "shfmt",
        "fish_indent",
        "stylua",
        "tombi",
    ] {
        let id = format!("format-system-{command}");
        let rec = record(&host, &id);
        assert_eq!(rec.status, PluginStatus::Unavailable, "{command}");
        assert!(
            rec.reason
                .as_deref()
                .is_some_and(|reason| reason.contains(&format!("找不到可执行文件: {command}"))),
            "{command}: {:?}",
            rec.reason
        );
        assert_eq!(rec.descriptor.kind, PluginKind::External);
        assert_eq!(rec.descriptor.requires, vec!["core.fs"]);
        assert_eq!(rec.descriptor.provides, vec!["format"]);
    }
    assert!(host.format_provider(Path::new("data.json")).is_some());
    assert!(host.format_provider(Path::new("demo.rs")).is_none());
    assert!(host.plugin_dirs.contains(&env.plugins_dir()));
}

#[test]
fn reverting_an_effect_twice_is_idempotent_and_empty_effect_is_a_noop() {
    let mut ctx = Context::with_core();
    let effect = ctx.register_format_provider(provider("one", "p", &["json"], 200));
    ctx.revert(effect);
    assert!(ctx.format_providers.is_empty());
    let empty = Effect::empty();
    assert!(empty.is_empty());
    ctx.revert(empty);
    assert!(ctx.format_providers.is_empty());
    assert!(ctx.has_capability("core.runtime"));
    let mut extended = Effect::empty();
    extended.extend(Effect::empty());
    assert!(extended.is_empty());
}

fn provider_ids(ctx: &Context) -> Vec<String> {
    ctx.format_providers
        .iter()
        .map(|provider| provider.id.clone())
        .collect()
}
