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
fn builtins_compose_cores_then_prettier() {
    let host = PluginHost::builtins();
    let ids: Vec<&str> = host
        .records
        .iter()
        .map(|record| record.descriptor.id.as_str())
        .collect();
    let mut expected: Vec<&str> = Vec::new();
    expected.extend(CORE_IDS);
    expected.push("format-prettier");
    expected.push("format-prettier-java");
    assert_eq!(ids, expected);
    assert!(
        !ids.iter().any(|id| id.starts_with("ext-")),
        "built-in site features are no longer plugin records: {ids:?}"
    );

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
        if record.descriptor.kind == PluginKind::Core {
            assert!(
                record.provider_ids.is_empty(),
                "core record {} registers no formatter provider",
                record.descriptor.id
            );
        }
    }
    assert_eq!(kinds.get("核心"), Some(&6));
    assert_eq!(kinds.get("内置扩展"), Some(&2));
    assert!(!kinds.contains_key("外部能力"));
    assert_eq!(host.records.len(), 8);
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
    let settings = record(&host, "core-settings");
    assert_eq!(
        settings.descriptor.description,
        "命令行参数、配置保存、TLS 与重启。"
    );
    let navigation = record(&host, "core-navigation");
    assert_eq!(navigation.descriptor.provides, vec!["core.navigation"]);
    let shell = record(&host, "core-shell");
    assert_eq!(
        shell.descriptor.requires,
        vec![
            "core.runtime",
            "core.fs",
            "core.navigation",
            "core.settings"
        ]
    );
    assert_eq!(shell.descriptor.provides, vec!["core.layout", "core.shell"]);
    // The only built-in extension records left are the two Prettier plugins.
    for id in ["format-prettier", "format-prettier-java"] {
        let prettier = record(&host, id);
        assert_eq!(prettier.descriptor.kind, PluginKind::Builtin, "{id}");
        assert_eq!(
            prettier.descriptor.requires,
            vec!["core.fs", "assets"],
            "{id}"
        );
        assert_eq!(prettier.descriptor.provides, vec!["format"], "{id}");
    }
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
        "core.layout",
        "core.shell",
        "format",
    ] {
        assert!(
            host.capabilities.contains(capability),
            "missing {capability}"
        );
    }
    // Removed built-in feature contributions no longer publish capabilities.
    for capability in [
        "ext.markdown",
        "ext.source",
        "ext.html",
        "ext.export",
        "ext.media",
        "ext.archive",
        "ext.appearance",
        "ext.navigation",
        "ext.toc",
        "ext.filetools",
        "ext.folderzip",
        "highlight",
    ] {
        assert!(
            !host.capabilities.contains(capability),
            "removed capability {capability} must not be published"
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
    for (status, wire) in [
        (PluginStatus::Active, "active"),
        (PluginStatus::Disabled, "disabled"),
        (PluginStatus::Blocked, "blocked"),
        (PluginStatus::Unavailable, "unavailable"),
        (PluginStatus::Failed, "failed"),
    ] {
        assert_eq!(serde_json::to_value(status).unwrap(), wire);
    }
    let host = PluginHost::builtins();
    let active = serde_json::to_value(record(&host, "format-prettier")).unwrap();
    assert_eq!(active["status"], "active");
    assert_eq!(active["active"], true);
    assert_eq!(active["descriptor"]["kind"], "builtin");
    assert_eq!(active["provider_ids"].as_array().unwrap().len(), 18);
    assert!(active["reason"].is_null());
    let core = serde_json::to_value(record(&host, "core-fs")).unwrap();
    assert_eq!(core["descriptor"]["kind"], "core");
    assert_eq!(core["provider_ids"], serde_json::json!([]));
    for id in ["core-fs", "format-prettier"] {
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
    let c = ctx.register_format_provider(provider("c-json", "plugin-c", &["json"], 100));
    let mut combined = Effect::empty();
    combined.extend(a);
    combined.extend(b);
    assert!(!combined.is_empty());
    ctx.register_capability("custom.capability");
    assert!(ctx.has_capability("format"));
    assert!(ctx.has_capability("format:plugin-a"));
    assert!(ctx.has_capability("format:plugin-b"));
    assert!(ctx.has_capability("format:plugin-c"));
    assert_eq!(provider_ids(&ctx), ["a-json", "b-json", "c-json"]);

    ctx.revert(combined);
    // Only the reverted providers disappear; the third provider and its
    // derived `format` / `format:<plugin>` capabilities survive.
    assert_eq!(provider_ids(&ctx), ["c-json"]);
    assert!(ctx.has_capability("format"));
    assert!(ctx.has_capability("format:plugin-c"));
    assert!(!ctx.has_capability("format:plugin-a"));
    assert!(!ctx.has_capability("format:plugin-b"));
    assert!(ctx.has_capability("custom.capability"));
    assert!(ctx.has_capability("core.runtime"));

    // Reverting the last provider clears `format` and its per-plugin capability
    // while leaving unrelated capabilities intact.
    ctx.revert(c);
    assert!(ctx.format_providers.is_empty());
    assert!(!ctx.has_capability("format"));
    assert!(!ctx.has_capability("format:plugin-a"));
    assert!(!ctx.has_capability("format:plugin-b"));
    assert!(!ctx.has_capability("format:plugin-c"));
    assert!(ctx.has_capability("custom.capability"));
    assert!(ctx.has_capability("core.runtime"));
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
    ctx.register_capability("partial.cap");
    ctx.diagnose("activation failed after registering a provider");
    // Replacing the live context with the pre-activation snapshot removes
    // every partial registration, derived capability and diagnostic.
    ctx = snapshot.clone();
    assert_eq!(provider_ids(&ctx), vec!["existing".to_string()]);
    assert!(!ctx.has_capability("format:plugin-bad"));
    assert!(!ctx.has_capability("partial.cap"));
    assert!(ctx.has_capability("format:plugin-ok"));
    assert!(ctx.has_capability("format"));
    assert!(ctx.diagnostics.is_empty());
    assert_eq!(snapshot.format_providers.len(), 1);
    assert!(snapshot.diagnostics.is_empty());
}

#[test]
fn builtins_expose_no_failed_or_blocked_records() {
    // PLG-01 defensive branch: `Failed` is only reachable when activation
    // fails. Every plugin reachable through the public composition either
    // passes `check` and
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
fn overrides_disable_formatters_and_ignore_core_false_with_diagnostics() {
    let env = ControlEnv::new();
    write_script(&env.bin, "rustfmt", &script("printf '\\n\\n'\n/bin/cat"));
    let overrides_map = overrides(&[
        ("core-fs", false),
        ("format-prettier", false),
        ("format-prettier-java", false),
        ("format-system-rustfmt", false),
        ("ext-markdown", false),
        ("ext-media", false),
        ("ext-appearance", false),
    ]);
    let host = PluginHost::load_with_env(&env.host_env(), &overrides_map);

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
    // Removed built-in feature plugins no longer exist: old ext-* overrides
    // are ignored silently (no record, no diagnostic, no missing feature).
    for id in ["ext-markdown", "ext-media", "ext-appearance"] {
        assert!(
            host.records.iter().all(|record| record.descriptor.id != id),
            "removed built-in plugin {id} must not have a record"
        );
        assert!(
            !host.diagnostics.iter().any(|line| line.contains(id)),
            "old override {id} must be ignored without a diagnostic"
        );
    }
    assert!(
        !host
            .capabilities
            .iter()
            .any(|name| name.starts_with("ext."))
    );

    // Disabled formatter plugins never activate and register nothing.
    for id in ["format-prettier", "format-prettier-java"] {
        let disabled = record(&host, id);
        assert_eq!(disabled.status, PluginStatus::Disabled, "{id}");
        assert!(!disabled.active, "{id}");
        assert_eq!(disabled.reason.as_deref(), Some("插件配置中已关闭"), "{id}");
        assert!(disabled.provider_ids.is_empty(), "{id}");
    }
    assert!(
        host.format_provider(Path::new("data.json")).is_none(),
        "disabled prettier must not leave a provider"
    );
    assert!(
        host.format_provider(Path::new("Sample.java")).is_none(),
        "disabled prettier-java must not leave a provider"
    );
    assert!(!host.capabilities.contains("format"));
    assert!(!host.capabilities.contains("format:format-prettier"));
    assert!(!host.capabilities.contains("format:format-prettier-java"));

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

    // A host with only the core override keeps every formatter active: a core
    // `false` never disables formatter providers.
    let enabled = PluginHost::load_with_env(&env.host_env(), &overrides(&[("core-fs", false)]));
    assert_eq!(
        record(&enabled, "format-prettier").status,
        PluginStatus::Active
    );
    assert_eq!(
        record(&enabled, "format-system-rustfmt").status,
        PluginStatus::Active
    );
    assert_eq!(
        enabled
            .format_provider(Path::new("data.json"))
            .map(|provider| provider.id.as_str()),
        Some("prettier-json")
    );
    assert!(enabled.capabilities.contains("format"));
    assert!(enabled.capabilities.contains("format:format-prettier"));
    assert!(enabled.capabilities.contains("format:format-prettier-java"));
    assert!(
        enabled
            .capabilities
            .contains("format:format-system-rustfmt")
    );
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

// ---------------------------------------------------------------------------
// Composition seam: defensive Blocked / Failed branches and dependency order.
// These states are unreachable through the public built-in composition (all
// built-ins activate and core capabilities are always present), so the tests
// drive the production `compose` state machine through the narrow
// `PluginHost::compose_for_test` seam with small custom `Plugin` values.
// ---------------------------------------------------------------------------

#[test]
fn compose_blocks_plugins_with_missing_required_capabilities() {
    let blocked_plugin = || {
        TestPlugin::new(
            test_descriptor("test-blocked", PluginKind::Builtin, &["test.missing"], &[]),
            |_| panic!("a Blocked plugin must never activate"),
        )
    };
    let host = PluginHost::compose_for_test(
        vec![Box::new(blocked_plugin()) as Box<dyn Plugin>],
        &BTreeMap::new(),
    );
    let blocked = record(&host, "test-blocked");
    assert_eq!(blocked.status, PluginStatus::Blocked);
    assert!(!blocked.active);
    assert_eq!(blocked.reason.as_deref(), Some("缺少依赖: test.missing"));
    assert!(blocked.provider_ids.is_empty());
    assert!(
        host.providers.is_empty(),
        "blocked plugin registers nothing"
    );
    assert!(host.diagnostics.is_empty(), "{:?}", host.diagnostics);
    assert!(!host.capabilities.contains("format"));

    // An explicit `true` override never clears a missing-capability Blocked.
    let still_blocked = PluginHost::compose_for_test(
        vec![Box::new(blocked_plugin()) as Box<dyn Plugin>],
        &overrides(&[("test-blocked", true)]),
    );
    assert_eq!(
        record(&still_blocked, "test-blocked").status,
        PluginStatus::Blocked
    );
    assert_eq!(
        record(&still_blocked, "test-blocked").reason.as_deref(),
        Some("缺少依赖: test.missing")
    );
}

#[test]
fn compose_failed_activation_rolls_back_and_blocks_dependents() {
    let failing = || {
        TestPlugin::new(
            test_descriptor(
                "test-failing",
                PluginKind::Builtin,
                &["assets"],
                &["test.cap"],
            ),
            |ctx| {
                ctx.register_capability("test.cap");
                ctx.register_format_provider(provider(
                    "test-leak",
                    "plugin.test-failing",
                    &["leak"],
                    150,
                ));
                ctx.diagnose("partial activation diagnostic");
                Err("boom".to_string())
            },
        )
    };
    let dependent = || {
        TestPlugin::noop(test_descriptor(
            "test-dependent",
            PluginKind::Builtin,
            &["test.cap"],
            &[],
        ))
    };
    let host = PluginHost::compose_for_test(
        vec![
            Box::new(failing()) as Box<dyn Plugin>,
            Box::new(dependent()) as Box<dyn Plugin>,
        ],
        &BTreeMap::new(),
    );
    let failed = record(&host, "test-failing");
    assert_eq!(failed.status, PluginStatus::Failed);
    assert!(!failed.active);
    assert_eq!(failed.reason.as_deref(), Some("boom"));
    assert!(failed.provider_ids.is_empty());
    assert!(
        host.providers.is_empty(),
        "failed activation must not leak providers: {:?}",
        host.providers.iter().map(|p| &p.id).collect::<Vec<_>>()
    );
    assert!(!host.capabilities.contains("test.cap"));
    assert!(!host.capabilities.contains("format"));
    assert!(!host.capabilities.contains("format:plugin.test-failing"));
    assert!(
        !host
            .diagnostics
            .contains(&"partial activation diagnostic".to_string()),
        "failed activation diagnostics are rolled back: {:?}",
        host.diagnostics
    );
    let dependent_record = record(&host, "test-dependent");
    assert_eq!(dependent_record.status, PluginStatus::Blocked);
    assert_eq!(
        dependent_record.reason.as_deref(),
        Some("缺少依赖: test.cap")
    );
}

#[test]
fn compose_activates_ordered_dependencies_and_publishes_capabilities() {
    let capability_provider = || {
        TestPlugin::new(
            test_descriptor(
                "test-provider",
                PluginKind::Builtin,
                &["assets"],
                &["test.cap"],
            ),
            |ctx| {
                ctx.register_capability("test.cap");
                Ok(ctx.register_format_provider(provider(
                    "test-provider-json",
                    "plugin.test-provider",
                    &["test"],
                    120,
                )))
            },
        )
    };
    let consumer = || {
        TestPlugin::new(
            test_descriptor(
                "test-consumer",
                PluginKind::Builtin,
                &["test.cap"],
                &["test.consumed"],
            ),
            |ctx| {
                ctx.register_capability("test.consumed");
                Ok(Effect::empty())
            },
        )
    };

    let host = PluginHost::compose_for_test(
        vec![
            Box::new(capability_provider()) as Box<dyn Plugin>,
            Box::new(consumer()) as Box<dyn Plugin>,
        ],
        &BTreeMap::new(),
    );
    assert_eq!(record(&host, "test-provider").status, PluginStatus::Active);
    assert_eq!(record(&host, "test-consumer").status, PluginStatus::Active);
    assert!(host.capabilities.contains("test.cap"));
    assert!(host.capabilities.contains("test.consumed"));
    assert!(host.capabilities.contains("format"));
    assert!(host.capabilities.contains("format:plugin.test-provider"));
    assert_eq!(
        record(&host, "test-provider").provider_ids,
        vec!["test-provider-json".to_string()]
    );
    assert_eq!(
        host.format_provider(Path::new("x.test"))
            .map(|provider| provider.id.as_str()),
        Some("test-provider-json")
    );
    assert!(host.diagnostics.is_empty(), "{:?}", host.diagnostics);

    // Dependency order matters: without the capability provider first, the
    // dependent plugin is Blocked instead of silently activating.
    let reversed = PluginHost::compose_for_test(
        vec![
            Box::new(consumer()) as Box<dyn Plugin>,
            Box::new(capability_provider()) as Box<dyn Plugin>,
        ],
        &BTreeMap::new(),
    );
    assert_eq!(
        record(&reversed, "test-consumer").status,
        PluginStatus::Blocked
    );
    assert_eq!(
        record(&reversed, "test-provider").status,
        PluginStatus::Active
    );
    assert!(reversed.format_provider(Path::new("x.test")).is_some());

    // Disabling the provider through overrides removes its capability, so the
    // dependent plugin becomes Blocked in the same composition.
    let disabled = PluginHost::compose_for_test(
        vec![
            Box::new(capability_provider()) as Box<dyn Plugin>,
            Box::new(consumer()) as Box<dyn Plugin>,
        ],
        &overrides(&[("test-provider", false)]),
    );
    assert_eq!(
        record(&disabled, "test-provider").status,
        PluginStatus::Disabled
    );
    assert_eq!(
        record(&disabled, "test-consumer").status,
        PluginStatus::Blocked
    );
    assert!(disabled.format_provider(Path::new("x.test")).is_none());
}

#[test]
fn compose_core_override_is_ignored_with_diagnostic_through_seam() {
    let core = TestPlugin::noop(test_descriptor(
        "test-core",
        PluginKind::Core,
        &[],
        &["test.core"],
    ));
    let host = PluginHost::compose_for_test(
        vec![Box::new(core) as Box<dyn Plugin>],
        &overrides(&[("test-core", false)]),
    );
    let record = record(&host, "test-core");
    assert_eq!(record.status, PluginStatus::Active);
    assert!(record.active);
    assert_eq!(record.descriptor.kind, PluginKind::Core);
    assert!(
        host.diagnostics
            .contains(&"核心插件 test-core 不可关闭，已忽略配置".to_string()),
        "{:?}",
        host.diagnostics
    );
}
