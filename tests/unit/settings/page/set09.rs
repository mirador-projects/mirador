use super::harness::{Harness, help_trigger_keys};

const FIELD_KEYS: &[&str] = &[
    "host",
    "port",
    "root",
    "max_preview",
    "archive_max_depth",
    "export_max_bytes",
    "export_max_pages",
    "export_max_depth",
    "archive_max_bytes",
    "archive_max_extracted_bytes",
    "archive_max_entries",
    "archive_max_entry_bytes",
    "archive_cache_bytes",
    "folder_zip_max_bytes",
    "format_max_output_bytes",
    "format_max_concurrency",
    "tls_cert_path",
    "tls_key_path",
    "verbose",
];

fn panel_slice<'a>(html: &'a str, key: &str) -> &'a str {
    let marker = format!("id=\"settings-help-{key}\"");
    let start = html
        .find(&marker)
        .unwrap_or_else(|| panic!("panel missing for {key}"));
    let mut limit = (start + 3000).min(html.len());
    while !html.is_char_boundary(limit) {
        limit -= 1;
    }
    let slice = &html[start..limit];
    let end = slice
        .find("<div class=\"field-help\"")
        .filter(|index| *index > 16)
        .unwrap_or(slice.len());
    &slice[..end]
}

fn trigger_tag<'a>(html: &'a str, key: &str) -> &'a str {
    let marker = format!("data-help-trigger=\"{key}\"");
    let start = html
        .find(&marker)
        .unwrap_or_else(|| panic!("trigger missing for {key}"));
    let tag_start = html[..start].rfind("<button").unwrap();
    let tag_end = html[start..].find('>').unwrap() + start;
    &html[tag_start..=tag_end]
}

#[tokio::test]
async fn help_inventory_is_structural_and_matches_plugin_cards() {
    let h = Harness::new();
    let cookie = h.login().await;
    let html = h.page_html(&cookie).await;
    let keys = help_trigger_keys(&html);
    assert_eq!(keys.len(), html.matches("class=\"field-help\"").count());
    let mut sorted = keys.clone();
    sorted.sort();
    let mut dedup = sorted.clone();
    dedup.dedup();
    assert_eq!(dedup.len(), sorted.len(), "trigger keys must be unique");
    let plugin_keys: Vec<&String> = keys
        .iter()
        .filter(|key| key.starts_with("plugin-"))
        .collect();
    let plugin_cards = html.matches("class=\"plugin-id\"").count();
    assert!(plugin_cards > 0);
    assert_eq!(
        plugin_keys.len(),
        plugin_cards,
        "one help trigger per plugin card"
    );
    let mut expected: Vec<String> = FIELD_KEYS.iter().map(|key| key.to_string()).collect();
    expected.extend(plugin_keys.iter().map(|key| (*key).to_string()));
    expected.sort();
    assert_eq!(
        sorted, expected,
        "keys are the known field set plus plugin cards"
    );
    assert!(
        !html.contains("data-help-trigger=\"tls_clear\""),
        "unconfigured TLS has no clear help"
    );
    assert!(!html.contains("name=\"tls_clear\""));

    for key in &keys {
        let tag = trigger_tag(&html, key);
        assert!(
            tag.starts_with("<button type=\"button\" class=\"field-help-trigger\""),
            "{key}: {tag}"
        );
        assert!(tag.contains("aria-haspopup=\"dialog\""), "{key}: {tag}");
        assert!(tag.contains("aria-expanded=\"false\""), "{key}: {tag}");
        assert!(
            tag.contains(&format!("aria-controls=\"settings-help-{key}\"")),
            "{key}: {tag}"
        );
        assert!(
            tag.contains(&format!("aria-describedby=\"settings-help-{key}\"")),
            "{key}: {tag}"
        );
        assert!(tag.contains("aria-label=\"查看「"), "{key}: {tag}");
        assert!(tag.contains("」的说明\""), "{key}: {tag}");

        let marker = format!(
            "<div class=\"field-help\" id=\"settings-help-{key}\" role=\"dialog\" aria-labelledby=\"settings-help-{key}-title\" hidden>"
        );
        assert!(html.contains(&marker), "panel markup missing for {key}");
        let panel = panel_slice(&html, key);
        assert!(panel.contains("field-help__title"), "{key}");
        assert!(panel.contains("field-help__meaning"), "{key}");
        assert!(panel.contains("<dt>默认</dt>"), "{key}");
        assert!(panel.contains("<dt>建议</dt>"), "{key}");
        assert!(
            !panel.contains("field-help__note\"></p>"),
            "{key}: empty note must not render"
        );
        assert!(
            !panel.contains("field-help__note\"><span></span></p>"),
            "{key}"
        );
    }
    let _ = keys;
}

#[tokio::test]
async fn help_copy_is_single_source_and_dependency_tooltip_is_markup() {
    let h = Harness::new();
    let cookie = h.login().await;
    let html = h.page_html(&cookie).await;
    let host = panel_slice(&html, "host");
    assert!(host.contains("无登录认证"), "{host}");
    assert!(
        host.contains("局域网设备可读取所有根目录（含隐藏文件与 .git）"),
        "{host}"
    );
    let root = panel_slice(&html, "root");
    assert!(
        root.contains("仅这些目录内的文件可被浏览与导出；有多个根时，先选择目录再进入。"),
        "{root}"
    );
    assert!(root.contains("启动时所在目录（名称 default）"), "{root}");
    assert!(root.contains("每个根使用单独的只读资料目录"), "{root}");
    assert!(
        root.contains("重启后按新的根目录列表生效；根数大于 1 时，首页先进入目录选择页"),
        "{root}"
    );
    assert!(
        root.contains(
            "根名支持中文、字母、数字、空格与 - _ .，不能是 . 或 ..，不能包含 /、\\、: 或控制字符，不能使用 _assets、_format、_nav、_archive、_search 这些保留名称，也不能重名；长度不超过 24 个字符。"
        ),
        "{root}"
    );
    assert!(panel_slice(&html, "port").contains("8000"));
    assert!(panel_slice(&html, "archive_max_bytes").contains("可提高到 2 GB"));
    let cache_help = panel_slice(&html, "archive_cache_bytes");
    assert!(
        cache_help.contains("打开压缩包时会先解压到系统临时目录"),
        "{cache_help}"
    );
    assert!(
        cache_help.contains("自动清理最久未用的缓存"),
        "{cache_help}"
    );
    assert!(
        cache_help.contains("正常退出 mirador 后缓存会自动删除"),
        "{cache_help}"
    );
    assert!(
        cache_help.contains("修改上限后需保存并重启才生效"),
        "{cache_help}"
    );
    assert!(
        cache_help.contains("重启时也会清空当前缓存"),
        "{cache_help}"
    );
    assert!(
        !cache_help.contains("缓存可随时清理"),
        "cache help must not claim the cache can be cleared at any time: {cache_help}"
    );
    for removed in [
        "no_search",
        "search_scan_files",
        "search_scan_time_ms",
        "search_max_groups",
        "search_max_hits",
        "search_hits_per_file",
    ] {
        assert!(
            !html.contains(&format!("data-help-trigger=\"{removed}\"")),
            "removed search help trigger {removed} must not render"
        );
        assert!(
            !html.contains(&format!("settings-help-{removed}")),
            "removed search help panel {removed} must not render"
        );
    }
    let tls_cert_panel = panel_slice(&html, "tls_cert_path");
    assert!(
        tls_cert_panel.contains("HTTPS 证书链文件。填服务器上的路径，或上传本机文件，只留一种。"),
        "{tls_cert_panel}"
    );
    assert!(
        tls_cert_panel.contains("选了文件会替换路径；移除文件后可改填路径。证书和私钥要一起配。"),
        "{tls_cert_panel}"
    );
    assert!(
        !tls_cert_panel.contains("同时提供时上传优先"),
        "upload precedence copy is removed: {tls_cert_panel}"
    );
    let tls_key_panel = panel_slice(&html, "tls_key_path");
    assert!(
        tls_key_panel
            .contains("与证书配对的私钥文件。填服务器上的路径，或上传本机文件，只留一种。"),
        "{tls_key_panel}"
    );
    assert!(panel_slice(&html, "plugin-format-prettier").contains("JSON"));
    assert!(panel_slice(&html, "plugin-format-prettier").contains("Markdown"));
    assert!(panel_slice(&html, "plugin-format-prettier-java").contains("Java"));
    assert!(panel_slice(&html, "plugin-core-fs").contains("目录列表"));
    assert!(panel_slice(&html, "plugin-core-fs").contains("始终启用"));
    // Help entries for the twelve removed built-in feature plugins are gone.
    assert!(
        !html.contains("data-help-trigger=\"plugin-ext-"),
        "removed built-in feature help triggers must not render"
    );
    assert!(
        !html.contains("settings-help-plugin-ext-"),
        "removed built-in feature help panels must not render"
    );
    for long in [
        "局域网设备可读取所有根目录（含隐藏文件与 .git）",
        "选了文件会替换路径；移除文件后可改填路径。证书和私钥要一起配。",
        "可提高到 2 GB",
    ] {
        // Long explanations exist once in help copy, not duplicated in field titles.
        assert_eq!(
            html.matches(long).count(),
            1,
            "duplicated help copy: {long}"
        );
    }

    // Formatter cards are compact: a title, kind chip, switch, help and id;
    // they have no generic status chip or dependency tooltip.
    let prettier = html
        .find("<code class=\"plugin-id\">format-prettier</code>")
        .expect("format-prettier card");
    let card_start = html[..prettier]
        .rfind("<div class=\"plugin-card")
        .expect("card start");
    let card_tail = &html[card_start..];
    let card_end = card_tail
        .find("<div class=\"plugin-card")
        .filter(|index| *index > 10)
        .unwrap_or(card_tail.len());
    let card = &card_tail[..card_end];
    assert!(card.contains("fmt-card"), "{card}");
    assert!(card.contains("内置 · 格式化器"), "{card}");
    assert!(
        card.contains("aria-label=\"启用插件 Prettier 格式化\""),
        "{card}"
    );
    assert!(!card.contains("plugin-status"), "{card}");
    assert!(!card.contains("plugin-deps"), "{card}");
    // No non-core dependency exists in the current composition, so no plugin
    // card renders a dependency chip or tooltip.
    assert!(!html.contains("class=\"plugin-deps\""), "{html}");
    assert!(!html.contains("plugin-dep"), "{html}");

    let summaries: Vec<&str> = html
        .match_indices("<summary class=\"settings-summary\">")
        .map(|(index, _)| {
            let tail = &html[index..];
            &tail[..tail.find("</summary>").unwrap()]
        })
        .collect();
    assert_eq!(summaries.len(), 6);
    assert!(
        summaries
            .iter()
            .all(|summary| !summary.contains("data-tip="))
    );
    assert_eq!(html.matches("<details class=\"plugin-group\"").count(), 2);
    assert!(html.contains("<span class=\"plugin-group-title\">核心能力</span>"));
    assert!(html.contains("<span class=\"plugin-group-title\">格式化器</span>"));
    assert_eq!(
        html.matches("<details class=\"plugin-group\" open").count(),
        0
    );
}

#[tokio::test]
async fn global_help_inventory_is_limited_to_the_upload_limit() {
    let h = Harness::global();
    let cookie = h.login().await;
    let html = h.page_html(&cookie).await;
    let mut keys = help_trigger_keys(&html);
    keys.sort();
    assert_eq!(keys, ["format_max_upload_bytes"]);
    assert_eq!(html.matches("class=\"field-help\"").count(), 1);
    assert!(!html.contains("class=\"plugin-card"));
    assert!(!html.contains("data-help-trigger=\"tls_cert_path\""));
    assert!(!html.contains("data-help-trigger=\"tls_clear\""));
    assert!(!html.contains("name=\"tls_cert_path\""));
    assert!(!html.contains("data-help-trigger=\"trusted\""));
    assert!(!html.contains("data-help-trigger=\"security_level\""));
    for key in &keys {
        let panel = panel_slice(&html, key);
        assert!(panel.contains("field-help__title"), "{key}");
        assert!(panel.contains("field-help__meaning"), "{key}");
        assert!(panel.contains("<dt>默认</dt>"), "{key}");
        assert!(panel.contains("<dt>建议</dt>"), "{key}");
    }
    assert!(panel_slice(&html, "format_max_upload_bytes").contains("256 MB"));
    assert!(
        !html.contains("data-tip=\""),
        "global page has no dependency chips"
    );
}
