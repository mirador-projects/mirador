// ---------------------------------------------------------------------------
// PLG-02 内置插件贡献、禁用回退与页面联动
// ---------------------------------------------------------------------------

use super::*;

fn disabled(overrides: &[(&str, bool)]) -> PluginHost {
    PluginHost::load(&overrides_owned(overrides))
}

fn overrides_owned(pairs: &[(&str, bool)]) -> BTreeMap<String, bool> {
    pairs
        .iter()
        .map(|(id, value)| ((*id).to_string(), *value))
        .collect()
}

#[test]
fn builtin_plugins_publish_exact_typed_contributions() {
    let host = PluginHost::builtins();
    let mut previews: Vec<(PreviewKind, u16, &str)> = host
        .previews
        .iter()
        .map(|p| (p.kind, p.priority, p.plugin_id.as_str()))
        .collect();
    previews.sort_by_key(|(kind, _, _)| *kind);
    assert_eq!(
        previews,
        vec![
            (PreviewKind::Archive, 900, "ext-archive"),
            (PreviewKind::Html, 800, "ext-html"),
            (PreviewKind::Markdown, 700, "ext-markdown"),
            (PreviewKind::Media, 600, "ext-media"),
            (PreviewKind::Source, 100, "ext-source"),
        ]
    );
    let actions: Vec<(ActionKind, &str)> = host
        .actions
        .iter()
        .map(|a| (a.action, a.plugin_id.as_str()))
        .collect();
    assert_eq!(
        actions,
        vec![
            (ActionKind::HtmlSource, "ext-source"),
            (ActionKind::Export, "ext-export")
        ]
    );
    let mut islands: Vec<(IslandKind, &str)> = host
        .islands
        .iter()
        .map(|i| (i.island, i.plugin_id.as_str()))
        .collect();
    islands.sort_by_key(|(kind, _)| *kind);
    assert_eq!(
        islands,
        vec![
            (IslandKind::Media, "ext-media"),
            (IslandKind::Toc, "ext-markdown"),
            (IslandKind::Code, "ext-markdown"),
            (IslandKind::LineTarget, "ext-markdown"),
            (IslandKind::Source, "ext-source"),
            (IslandKind::Minimap, "ext-source"),
            (IslandKind::Export, "ext-export"),
        ]
    );
    let assets: Vec<(AssetKind, &str)> = host
        .assets
        .iter()
        .map(|a| (a.asset, a.plugin_id.as_str()))
        .collect();
    assert_eq!(
        assets,
        vec![
            (AssetKind::HighlightCss, "ext-highlight"),
            (AssetKind::HighlightJs, "ext-highlight"),
        ]
    );
    let services: Vec<(ServiceKind, &str)> = host
        .services
        .iter()
        .map(|s| (s.service, s.plugin_id.as_str()))
        .collect();
    assert_eq!(
        services,
        vec![
            (ServiceKind::Highlight, "ext-highlight"),
            (ServiceKind::ContentSearch, "ext-search-content"),
        ]
    );
    for kind in [
        PreviewKind::Archive,
        PreviewKind::Html,
        PreviewKind::Markdown,
        PreviewKind::Media,
        PreviewKind::Source,
    ] {
        assert!(host.preview(kind), "{kind:?}");
    }
    for action in [ActionKind::HtmlSource, ActionKind::Export] {
        assert!(host.action(action), "{action:?}");
    }
    for island in [
        IslandKind::Media,
        IslandKind::Toc,
        IslandKind::Code,
        IslandKind::LineTarget,
        IslandKind::Source,
        IslandKind::Minimap,
        IslandKind::Export,
    ] {
        assert!(host.island(island), "{island:?}");
    }
    assert!(host.highlight_enabled());
    assert!(host.service(ServiceKind::ContentSearch));
}

#[cfg(unix)]
#[test]
fn closing_each_builtin_rolls_back_its_ports_and_dependents() {
    let _lock = lock_env();
    let (_env, _scope) = ControlEnv::new();

    let host = disabled(&[("ext-markdown", false)]);
    assert!(!host.preview(PreviewKind::Markdown));
    assert!(!host.island(IslandKind::Toc));
    assert!(!host.island(IslandKind::Code));
    assert!(!host.island(IslandKind::LineTarget));
    assert!(!host.action(ActionKind::Export));
    assert!(!host.island(IslandKind::Export));
    assert_eq!(record(&host, "ext-export").status, PluginStatus::Blocked);
    assert!(host.preview(PreviewKind::Source));
    assert!(host.preview(PreviewKind::Html));
    assert!(host.island(IslandKind::Source));

    let host = disabled(&[("ext-source", false)]);
    assert!(!host.preview(PreviewKind::Source));
    assert!(!host.action(ActionKind::HtmlSource));
    assert!(!host.island(IslandKind::Source));
    assert!(!host.island(IslandKind::Minimap));
    assert_eq!(record(&host, "ext-highlight").status, PluginStatus::Blocked);
    assert!(!host.highlight_enabled());
    assert!(!host.service(ServiceKind::Highlight));
    assert!(!host.asset(AssetKind::HighlightCss));
    assert!(!host.asset(AssetKind::HighlightJs));
    assert!(host.preview(PreviewKind::Markdown));
    assert!(host.island(IslandKind::Toc));
    assert!(host.preview(PreviewKind::Html));

    let host = disabled(&[("ext-html", false)]);
    assert!(!host.preview(PreviewKind::Html));
    assert_eq!(record(&host, "ext-export").status, PluginStatus::Blocked);
    assert_eq!(
        record(&host, "ext-export").reason.as_deref(),
        Some("缺少依赖: ext.html")
    );
    assert!(!host.action(ActionKind::Export));
    assert!(host.preview(PreviewKind::Markdown));

    let host = disabled(&[("ext-media", false)]);
    assert!(!host.preview(PreviewKind::Media));
    assert!(!host.island(IslandKind::Media));
    assert!(host.preview(PreviewKind::Source));

    let host = disabled(&[("ext-archive", false)]);
    assert!(!host.preview(PreviewKind::Archive));
    assert!(host.preview(PreviewKind::Html));

    let host = disabled(&[("ext-highlight", false)]);
    assert!(!host.highlight_enabled());
    assert!(!host.service(ServiceKind::Highlight));
    assert!(!host.asset(AssetKind::HighlightCss));
    assert!(!host.asset(AssetKind::HighlightJs));
    assert!(host.preview(PreviewKind::Source));
    assert_eq!(
        record(&host, "ext-highlight").status,
        PluginStatus::Disabled
    );

    let host = disabled(&[("ext-search-content", false)]);
    assert!(!host.service(ServiceKind::ContentSearch));
    assert!(host.preview(PreviewKind::Markdown));

    let host = disabled(&[("ext-export", false)]);
    assert!(!host.action(ActionKind::Export));
    assert!(!host.island(IslandKind::Export));
    assert!(host.preview(PreviewKind::Markdown));
    assert!(host.preview(PreviewKind::Html));
}

#[cfg(unix)]
#[test]
fn multi_plugin_disable_combinations_keep_independent_ports() {
    let _lock = lock_env();
    let (_env, _scope) = ControlEnv::new();
    let host = disabled(&[("ext-markdown", false), ("ext-html", false)]);
    let export = record(&host, "ext-export");
    assert_eq!(export.status, PluginStatus::Blocked);
    assert_eq!(
        export.reason.as_deref(),
        Some("缺少依赖: ext.markdown, ext.html")
    );
    assert!(!host.action(ActionKind::Export));
    assert!(host.action(ActionKind::HtmlSource));
    assert!(host.island(IslandKind::Media));

    let host = disabled(&[
        ("ext-source", false),
        ("ext-highlight", false),
        ("ext-search-content", false),
    ]);
    assert!(!host.preview(PreviewKind::Source));
    assert!(!host.highlight_enabled());
    assert!(!host.service(ServiceKind::ContentSearch));
    assert!(host.preview(PreviewKind::Markdown));
    assert_eq!(
        record(&host, "ext-highlight").status,
        PluginStatus::Disabled
    );
}

#[test]
fn portable_revert_checks_need_no_system_tools() {
    // Pure host-level assertion that also documents the preview order used
    // by routing when multiple preview plugins are enabled.
    let host = PluginHost::builtins();
    let ordered: Vec<&str> = host
        .previews
        .iter()
        .map(|processor| processor.kind.id())
        .collect();
    assert_eq!(
        ordered,
        vec!["markdown", "source", "media", "archive", "html"]
    );
    assert_eq!(host.actions.len(), 2);
    assert_eq!(host.islands.len(), 7);
    assert_eq!(host.assets.len(), 2);
    assert_eq!(host.services.len(), 2);
}
