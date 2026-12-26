use super::*;

// ---------------------------------------------------------------------------
// PLG-06 源码页格式化入口与临时格式化 UI
// ---------------------------------------------------------------------------

#[test]
fn source_island_contract_pins_entry_toggle_overlay_and_events() {
    let source = source_text("web/src/islands/source.ts");
    for needle in [
        "source.dataset.formatProvider",
        "source.dataset.formatEngine",
        "source.dataset.formatWorker",
        "source.dataset.formatLanguage",
        "source.dataset.formatFilename",
        "source.dataset.formatCandidates",
        "formatCandidates",
        "new FormatController",
        "setupFormat",
        "source.hasAttribute(\"data-source-lite\")",
        "const FORMAT_OVERLAY_DELAY = 180;",
        "const FORMAT_CHUNK_LINES = 500;",
        "const FORMAT_LARGE_CHARS = 256 * 1024;",
        "const FORMAT_LARGE_LINES = 5000;",
        "scene: \"format\"",
        "message: \"正在格式化…\"",
        "delay: FORMAT_OVERLAY_DELAY",
        "mirador:source-format-change",
        "dataset.sourceFormatted",
        "source-format-view",
        "source-format-view source-chunked",
        "data-format-failure=\"keep\"",
        "data-format-failure=\"conservative\"",
        "简单格式化",
        "确定",
        "格式化未完成",
        "format-failure-dialog",
        "this.busy",
        "aria-disabled",
        "格式化中…",
        "this.formatted != null",
        "if (this.view)",
        "this.toggleOff()",
        "this.showFailure(result.failure)",
        "button.focus()",
        "dialog.showModal()",
    ] {
        assert!(source.contains(needle), "source.ts missing {needle:?}");
    }
}

#[test]
fn server_source_page_attributes_and_lite_contract() {
    let source = source_text("src/server/source.rs");
    for needle in [
        "data-format-provider",
        "data-format-engine",
        "data-format-worker",
        "data-format-language",
        "data-format-filename",
        "data-format-candidates",
        "state.plugins.format_providers(path)",
        "let source_lite = state.max_preview > 0 && size as u64 > state.max_preview;",
        "let format_providers = if source_lite {",
        "data-source-lite",
        "format_provider: format_provider.is_some()",
        "let format_attr = if source_lite {",
    ] {
        assert!(source.contains(needle), "source.rs missing {needle:?}");
    }
    let page = source_text("src/server/page.rs");
    for needle in [
        "if page.kind == PageKind::Source && !source_lite",
        "data-source-lite",
        "data-islands",
    ] {
        assert!(page.contains(needle), "page.rs missing {needle:?}");
    }
    // No provider => no button and no "missing formatter" notice.
    assert!(source.contains("format-toggle"));
    assert!(source.contains("if input.format_provider"));
    assert!(
        !source.contains("source-format-note") && !source.contains("data-format-unsupported"),
        "source pages must stay silent when no formatter matches"
    );
}

#[test]
fn format_candidates_include_system_manifests_and_prettier() {
    let mut host = default_host();
    host.providers.push(sys_provider(
        "system-biome",
        "format-system-biome",
        &["md", "json"],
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
        vec!["system-biome", "prettier-markdown", "plugin-markdown"]
    );
    assert_eq!(
        host.format_provider(Path::new("notes.md"))
            .map(|p| p.id.as_str()),
        Some("system-biome")
    );
    // Providers without a match stay silent: plain text and shell files.
    assert!(host.format_provider(Path::new("plain.txt")).is_none());
    assert!(host.format_provider(Path::new("deploy.sh")).is_none());
    let source = source_text("src/server/source.rs");
    assert!(source.contains("format_attrs(path, &format_providers)"));
    assert!(source.contains("let Some(provider) = providers.first().copied() else {"));
    assert!(
        source.contains("escape_html(&provider.id)"),
        "provider id is escaped into the data attribute"
    );
}

#[test]
fn large_formatted_view_chunking_and_lazy_highlight_contract() {
    let source = source_text("web/src/islands/source.ts");
    for needle in [
        "buildLargeFormattedView",
        "FORMAT_CHUNK_LINES",
        "section.className = \"source-chunk\"",
        "section.dataset.start",
        "section.dataset.rows",
        "lazyHighlightChunks(view, chunks)",
        "function lazyHighlightChunks",
        "requestIdleCallback",
        "nearViewport(chunk)",
        "source.insertAdjacentElement(\"afterend\", view)",
        "formatted.length > FORMAT_LARGE_CHARS",
        "lines.length > FORMAT_LARGE_LINES",
        "formatted.replace(/\\r?\\n$/, \"\")",
        "hideOriginalLineIds",
        "restoreOriginalLineIds",
        "notifyFormatChange",
    ] {
        assert!(source.contains(needle), "source.ts missing {needle:?}");
    }
}

#[test]
fn lite_sources_skip_format_and_island_mounts() {
    let source = source_text("web/src/islands/source.ts");
    let mount = source
        .split("export function mountSource(): void {")
        .nth(1)
        .expect("mountSource");
    assert!(mount.contains("if (!source || source.hasAttribute(\"data-source-lite\")) return;"));
    let setup_index = mount.find("setupFormat(source);").unwrap();
    let guard_index = mount.find("data-source-lite").unwrap();
    assert!(
        guard_index < setup_index,
        "lite guard must run before setupFormat"
    );
    let page = source_text("src/server/page.rs");
    assert!(page.contains("let source_lite = page.kind == PageKind::Source && page.body.contains(\"data-source-lite=\\\"1\\\"\");"));
    let source_rs = source_text("src/server/source.rs");
    assert!(source_rs.contains("if source_lite {\n        Vec::new()\n    } else {\n        state.plugins.format_providers(path)\n    }"));
    assert!(source_rs.contains("let format_attr = if source_lite {\n        String::new()"));
}
