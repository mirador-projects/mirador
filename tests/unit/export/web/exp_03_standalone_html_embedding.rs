//! EXP-03: standalone HTML embedding, theme/font selection and offline runtime.

use super::support::*;

use axum::http::StatusCode;
use mirador::server::app;
use mirador::theme::{
    default_palette, export_default_theme, normalize_export_theme, normalize_palette, palettes,
};

const EXPORT_TS: &str = include_str!("../../../../web/src/islands/export.ts");
const EMBED_TS: &str = include_str!("../../../../web/src/islands/export/embed.ts");
const ASSETS_TS: &str = include_str!("../../../../web/src/islands/export/assets.ts");
const RUN_TS: &str = include_str!("../../../../web/src/islands/export/run.ts");

#[test]
fn standalone_document_contract_covers_theme_fonts_assets_and_runtime() {
    // Document shell: only the article, current theme/palette, inline CSS/runtime.
    assert!(EXPORT_TS.contains(r#"`<!doctype html><html lang="zh-CN" class="no-export-js" data-theme="${theme}" data-palette="${palette}">`"#));
    assert!(EXPORT_TS.contains("scope.className = 'doc-prose'"));
    assert!(EXPORT_TS.contains("scope.setAttribute('data-mirador-markdown', '1')"));
    assert!(EXPORT_TS.contains("scope.appendChild(pages[0].markdown!.cloneNode(true))"));
    assert!(EXPORT_TS.contains("clone.querySelectorAll('.code-bar .copy-btn, .copy-btn, .media-viewer, .totop').forEach((node) => node.remove())"));
    assert!(EXPORT_TS.contains("html.no-export-js .copy-btn { display: none; }"));
    assert!(EXPORT_TS.contains("exportRuntimeScript(runtimePages)"));
    assert!(EMBED_TS.contains("var __MIRADOR_PAGES_LIST"));
    assert!(EMBED_TS.contains("function exportRuntimeScript(pages: unknown[]): string"));
    assert!(EMBED_TS.contains(r#".replace(/</g, '\\u003c')"#));
    assert!(EMBED_TS.contains(r"\u2028") && EMBED_TS.contains(r"\u2029"));

    // Theme/palette pruning and print overlay.
    assert!(EMBED_TS.contains("export function collectExportCss(filter: CssFilter): string"));
    assert!(EMBED_TS.contains("if (/print/i.test(media)) {"));
    assert!(EMBED_TS.contains("const inner = collect(rule.cssRules, true);"));
    assert!(EMBED_TS.contains("selector.includes('[data-table-')"));
    assert!(EMBED_TS.contains("includeAll || keepExportRule(rule.selectorText, filter)"));
    assert!(EMBED_TS.contains(
        r"if (/prefers-color-scheme:\s*dark/i.test(media) && filter.theme !== 'dark') continue;"
    ));
    assert!(EMBED_TS.contains("if (rule instanceof CSSFontFaceRule) continue;"));
    assert!(EMBED_TS.contains(
        "export function rootSelectorAllowed(selector: string, filter: CssFilter): boolean"
    ));
    assert!(EMBED_TS.contains("if (palette && palette[1] !== filter.palette) return false;"));
    assert!(EMBED_TS.contains("if (theme && theme[1] !== filter.theme) return false;"));
    assert!(
        EXPORT_TS.contains("const css = collectExportCss({ root: cssScope, theme, palette });")
    );
    assert!(EXPORT_TS.contains("const extra = await exportExtraCss(cssScope);"));
    // Standalone HTML reuses the shared @media print rules from app.css and
    // embeds the same table layout runtime for offline tables.
    assert!(EXPORT_TS.contains("@media print {"));
    assert!(EXPORT_TS.contains("@page { margin: 16mm 14mm; }"));
    assert!(EXPORT_TS.contains("function loadTableLayoutRuntime(): Promise<string>"));
    assert!(EXPORT_TS.contains("/_assets/tablelayout.js?__mirador=asset"));
    assert!(EXPORT_TS.contains("const tableRuntime = await loadTableLayoutRuntime();"));
    assert!(EXPORT_TS.contains("inlineScript(tableRuntime)"));
    assert!(EXPORT_TS.contains("function inlineScript(source: string): string"));

    // Fonts: Roboto regular always, italic/mono only when the body needs them;
    // Material Symbols is never part of the export font set.
    assert!(EMBED_TS.contains("loadExportFontData('roboto-latin-wght-normal.woff2')"));
    assert!(EMBED_TS.contains("loadExportFontData('roboto-latin-wght-italic.woff2')"));
    assert!(EMBED_TS.contains("loadExportFontData('roboto-mono-latin-wght-normal.woff2')"));
    assert!(EMBED_TS.contains("export function needsItalicFont(root: ParentNode): boolean"));
    assert!(EMBED_TS.contains("export function needsMonoFont(root: ParentNode): boolean"));
    assert!(EMBED_TS.contains(
        "export async function embeddedExportFontFaces(needItalic: boolean, needMono: boolean)"
    ));
    assert!(!EMBED_TS.contains("material-symbols"));
    assert!(!EXPORT_TS.contains("material-symbols-rounded.woff2"));
    assert!(!EXPORT_TS.contains("loadExportFontData('material"));

    // Images: same-origin bytes become data URIs, srcset/picture covered, data
    // URIs kept, failures keep the resolved absolute URL and count an issue.
    assert!(EMBED_TS.contains("export async function fetchImageAsDataUri(url: string, budget: ExportBudget): Promise<string | null>"));
    assert!(EMBED_TS.contains(
        "if (!trimmed || trimmed.startsWith('#') || /^data:/i.test(trimmed)) return value;"
    ));
    assert!(EMBED_TS.contains("return embedded ?? resolved;"));
    assert!(
        EMBED_TS.contains("export function parseSrcset(value: string): SrcsetCandidate[] | null")
    );
    assert!(EMBED_TS.contains("img[src], img[srcset], picture source[srcset]"));
    assert!(EMBED_TS.contains("export function sniffImageMime(bytes: Uint8Array): string"));
    assert!(
        EMBED_TS.contains("'image/webp'")
            && EMBED_TS.contains("'image/svg+xml'")
            && EMBED_TS.contains("'image/gif'")
    );
    assert!(EMBED_TS.contains("budget.onExceeded?.();"));
    assert!(EMBED_TS.contains(
        "export function reserveExportBytes(budget: ExportBudget, bytes: number): boolean"
    ));
    assert!(EMBED_TS.contains("export function readExportMaxBytes"));
    assert!(EMBED_TS.contains("DEFAULT_EXPORT_MAX_BYTES = 50 * 1024 * 1024"));

    // Linked HTML pages: CSS/@import/url(), classic scripts, module/non-JS
    // scripts preserved, style attributes and media/iframe absolutised.
    assert!(ASSETS_TS.contains("export async function rewriteCssText("));
    assert!(ASSETS_TS.contains("const importRegex = /@import"));
    assert!(ASSETS_TS.contains(r"const urlRegex = /url\("));
    assert!(ASSETS_TS.contains("export async function embedStylesheets("));
    assert!(ASSETS_TS.contains("export async function embedScripts("));
    assert!(ASSETS_TS.contains(r"if (type === 'module' || (type && !/^(?:text|application)\/(?:javascript|ecmascript|x-javascript)$/.test(type)))"));
    assert!(ASSETS_TS.contains("script.textContent = code;"));
    assert!(ASSETS_TS.contains("export async function rewriteStyleAttributes("));
    assert!(ASSETS_TS.contains("export function absolutizeAttributes("));
    for selector in [
        "audio[src]",
        "video[src]",
        "track[src]",
        "iframe[src]",
        "frame[src]",
        "embed[src]",
        "object[data]",
        "video[poster]",
        "link[href]",
        "area[href]",
    ] {
        assert!(
            EXPORT_TS.contains(selector),
            "absolutise selector missing: {selector}"
        );
    }
    assert!(ASSETS_TS.contains("export async function highlightMarkdownCode("));
    assert!(ASSETS_TS.contains("if (text.length > 256 * 1024)"));
    assert!(ASSETS_TS.contains("code.dataset.highlightSkipped = '1';"));
    assert!(EMBED_TS.contains("export function prepareCodeBlocks(root: HTMLElement): void"));
    assert!(EMBED_TS.contains("code.textContent.length > 256 * 1024"));
    assert!(EMBED_TS.contains("高亮已关闭"));
    assert!(EMBED_TS.contains("export const EXPORT_COPY_SCRIPT"));
    assert!(EMBED_TS.contains("copy-btn"));
    assert!(EMBED_TS.contains("export const EXPORT_NAVIGATION_SCRIPT"));
    assert!(EMBED_TS.contains("function showHtml(page, anchor)"));
    assert!(EMBED_TS.contains("function showMarkdown(page, anchor)"));
    assert!(EMBED_TS.contains("window.addEventListener('hashchange', syncFromHash);"));

    // Build entry: follows the configured link flags and records issues.
    assert!(EXPORT_TS.contains("export async function buildStandaloneHtml("));
    assert!(EXPORT_TS.contains("await embedPageResources(pages, budget, issues, advance);"));
    assert!(EXPORT_TS.contains("return { html, issues };"));
    assert!(RUN_TS.contains("buildStandaloneHtml("));
    assert!(RUN_TS.contains("exportIssuesMessage("));
    assert!(RUN_TS.contains("confirmPartialExport("));
}

#[test]
fn theme_manifest_parameterises_light_dark_and_multiple_palettes() {
    let ids: Vec<&str> = palettes()
        .iter()
        .map(|palette| palette.id.as_str())
        .collect();
    assert!(ids.len() >= 2, "{ids:?}");
    assert!(
        ids.contains(&"moss") && ids.contains(&"rose") && ids.contains(&"tide"),
        "{ids:?}"
    );
    assert_eq!(default_palette(), "tide");
    assert_eq!(export_default_theme(), "light");
    assert_eq!(normalize_export_theme("dark"), "dark");
    assert_eq!(normalize_export_theme("light"), "light");
    assert_eq!(normalize_export_theme("bogus"), "light");
    assert_eq!(normalize_palette("moss"), "moss");
    assert_eq!(normalize_palette("rose"), "rose");
    assert_eq!(normalize_palette("bogus"), "tide");
}

#[tokio::test]
async fn fixture_markup_fonts_and_worker_assets_are_exportable() {
    let root = fixture_root("EXP-03");
    let router = app(state(&root));
    let (status, _, doc) = get_doc(&router, "/doc.md").await;
    assert_eq!(status, StatusCode::OK);
    for needle in [
        "<picture>",
        "<source srcset=",
        "srcset=\"pic.png 1x, photo.jpg 2x\"",
        "<s>",
        "data:image/png;base64,",
        "/pic.png",
        "/photo.jpg",
        "/anim.gif",
        "/vector.svg",
        "/pixel.webp",
        "<table>",
        "id=\"root-section\"",
        "href=\"/guide.md\"",
        "href=\"/\"",
        "href=\"https://example.com/docs\"",
        "href=\"/note.txt\"",
    ] {
        assert!(doc.contains(needle), "fixture doc markup missing {needle}");
    }
    // raw HTML doc keeps its script and inline handler through the render path.
    let (status, _, raw) = get_doc(&router, "/raw.md?__mirador=export").await;
    assert_eq!(status, StatusCode::OK);
    assert!(raw.contains("document.body.dataset.raw = \"1\""));
    assert!(raw.contains("onclick="));
    // HTML page is served raw for fetchLinkedDoc; the directory page carries rows.
    let (status, headers, page) = get_doc(&router, "/page.html").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header(&headers, "content-type"), "text/html");
    assert!(page.contains("<title>嵌入 HTML 页</title>"));
    assert!(page.contains("assets/style.css") && page.contains("type=\"module\""));
    assert!(!page.contains("class=\"topbar\""));
    let (status, _, dir) = get_doc(&router, "/sub/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(dir.contains("data-page=\"dir\""));
    assert!(dir.contains("class=\"dir-row"));
    assert!(dir.contains("class=\"nm\""));
    assert!(dir.contains("child.md") && dir.contains("inner.md"));
    let (status, _, html_doc) = get_doc(&router, "/html-doc.md").await;
    assert_eq!(status, StatusCode::OK);
    assert!(html_doc.contains("href=\"/page.html\"") && html_doc.contains("href=\"/guide.md\""));

    // The client embeds these three Roboto faces and the highlight worker; the
    // routes must exist on the main origin without external URLs.
    for (asset, kind) in [
        ("roboto-latin-wght-normal.woff2", "font/woff2"),
        ("roboto-latin-wght-italic.woff2", "font/woff2"),
        ("roboto-mono-latin-wght-normal.woff2", "font/woff2"),
        ("hlworker.js", "text/javascript"),
    ] {
        let (status, headers, body) =
            get(&router, &format!("/_assets/{asset}?__mirador=asset")).await;
        assert_eq!(status, StatusCode::OK, "{asset}");
        assert!(
            header(&headers, "content-type").starts_with(kind),
            "{asset}: {}",
            header(&headers, "content-type")
        );
        assert!(!body.is_empty(), "{asset}");
    }
}
