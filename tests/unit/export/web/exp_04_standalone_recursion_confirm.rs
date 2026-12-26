//! EXP-04: recursive linked-document export, partial confirmation and copy feedback.

use super::support::*;

use axum::http::StatusCode;
use mirador::server::app;

const EXPORT_TS: &str = include_str!("../../../../web/src/islands/export.ts");
const EMBED_TS: &str = include_str!("../../../../web/src/islands/export/embed.ts");
const ASSETS_TS: &str = include_str!("../../../../web/src/islands/export/assets.ts");
const RUN_TS: &str = include_str!("../../../../web/src/islands/export/run.ts");

#[test]
fn recursion_link_filtering_and_html_runtime_contract_are_locked() {
    // BFS collection from the root page, dedupe by normalized key, cycle-safe,
    // with depth/page limits recorded as link issues.
    assert!(EXPORT_TS.contains("async function collectExportPages("));
    assert!(
        !EXPORT_TS.contains("followLinks") && !EXPORT_TS.contains("if (!followLinks) continue;"),
        "single-file HTML export always follows in-root linked documents"
    );
    assert!(
        !RUN_TS.contains("followLinks") && !RUN_TS.contains("exportFollowLinks"),
        "island no longer reads trust-era follow-links attributes"
    );
    assert!(EXPORT_TS.contains("const rootKey = normalizeDocKey(new URL(base).pathname);"));
    assert!(EXPORT_TS.contains("const pageIds = new Map<string, number>([[rootKey, 1]]);"));
    assert!(EXPORT_TS.contains("const skipped = new Set<string>();"));
    assert!(EXPORT_TS.contains("if (pageIds.has(link.key) || skipped.has(link.key)) continue;"));
    assert!(
        EXPORT_TS.contains("issues.linkIssues.push({ path: link.key, reason: 'depth-limit' });")
    );
    assert!(
        EXPORT_TS.contains("issues.linkIssues.push({ path: link.key, reason: 'page-limit' });")
    );
    assert!(EXPORT_TS.contains("reason: fetched.reason,"));

    // Link classification: markdown/html docs, same-origin directories, root
    // '/', internal query markers, fragments, scheme filtering.
    assert!(
        ASSETS_TS
            .contains("export function docKindFromPath(pathname: string): ExportDocKind | null")
    );
    assert!(ASSETS_TS.contains("if (ext === 'md' || ext === 'markdown') return 'markdown';"));
    assert!(ASSETS_TS.contains("if (ext === 'html' || ext === 'htm') return 'html';"));
    assert!(ASSETS_TS.contains("export function isInternalDocQuery(url: URL): boolean"));
    let query_start = ASSETS_TS
        .find("export function isInternalDocQuery(url: URL): boolean")
        .unwrap();
    let query_end = ASSETS_TS[query_start..].find("\n}").unwrap() + query_start;
    let query_body = &ASSETS_TS[query_start..=query_end];
    for key in ["raw", "download", "view", "__mirador"] {
        assert!(
            query_body.contains(&format!("'{key}'")),
            "internal doc query keys missing {key}"
        );
    }
    assert!(
        !query_body.contains("'open'"),
        "obsolete open-token query marker is no longer treated as special"
    );
    assert!(ASSETS_TS.contains(
        "if (url.pathname !== '/' && (url.pathname.endsWith('/') || !last.includes('.')))"
    ));
    assert!(ASSETS_TS.contains(
        "if (trimmed.startsWith('#')) return { kind: 'anchor', fragment: trimmed.slice(1) };"
    ));
    assert!(ASSETS_TS.contains(
        "if (url.origin !== window.location.origin) return { kind: 'url', url: url.href };"
    ));
    assert!(
        ASSETS_TS.contains("if (isInternalDocQuery(url)) return { kind: 'url', url: url.href };")
    );
    assert!(ASSETS_TS.contains("if (seen.has(parsed.key)) continue;"));
    assert!(ASSETS_TS.contains("export function pageHash(pageId: number, fragment = ''): string"));
    assert!(ASSETS_TS.contains("return `#p${pageId}-${encodeURIComponent(anchor)}`;"));
    assert!(ASSETS_TS.contains("export function rewriteDocLinks(root: ParentNode, docBase: string, currentId: number, pageIds: Map<string, number>)"));
    assert!(
        ASSETS_TS
            .contains("anchor.setAttribute('href', pageHash(currentId, parsed.fragment || ''));")
    );
    assert!(
        ASSETS_TS
            .contains("anchor.setAttribute('href', pageHash(targetId, parsed.fragment || ''));")
    );
    assert!(ASSETS_TS.contains("else if (parsed.url) anchor.setAttribute('href', parsed.url);"));

    // Fetching: markdown is requested through ?__mirador=export; document kinds
    // and failure reasons map onto the dialog groups; directories are rendered
    // from .dir-row links only when body[data-page=dir].
    assert!(
        ASSETS_TS
            .contains("if (link.kind === 'markdown' && !requestUrl.searchParams.has('__mirador'))")
    );
    assert!(ASSETS_TS.contains("requestUrl.searchParams.set('__mirador', 'export');"));
    assert!(ASSETS_TS.contains(
        "const response = await fetch(requestUrl.href, { credentials: 'same-origin', signal });"
    ));
    assert!(ASSETS_TS.contains("if (!article) return { ok: false, reason: 'missing-content' };"));
    assert!(ASSETS_TS.contains(
        "if (parsed.body?.dataset.page !== 'dir') return { ok: false, reason: 'not-directory' };"
    ));
    assert!(ASSETS_TS.contains("export function buildDirectoryArticle(source: Document, targetUrl: string): HTMLElement | null"));
    assert!(
        ASSETS_TS
            .contains("const rows = Array.from(source.querySelectorAll<HTMLElement>('.dir-row'));")
    );
    assert!(ASSETS_TS.contains("if (!article) return { ok: false, reason: 'missing-content' };"));
    assert!(ASSETS_TS.contains(
        "reason: name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'network',"
    ));
    assert!(ASSETS_TS.contains("return { ok: false, reason: 'budget' };"));
    assert!(ASSETS_TS.contains("export async function fetchLinkedDoc("));
    assert!(ASSETS_TS.contains("export async function withExportTimeout<T>"));
    assert!(EXPORT_TS.contains("await highlightMarkdownCode(markdown);"));
    assert!(EXPORT_TS.contains("await embedImages(markdown, page.base, budget, issues);"));
    assert!(
        EXPORT_TS.contains("rewriteDocLinks(markdown, page.base, page.id, pageIdsFor(pages));")
    );
    assert!(EXPORT_TS.contains("prepareCodeBlocks(markdown);"));
    assert!(EXPORT_TS.contains("issues.media += countMediaElements(markdown);"));
    assert!(EXPORT_TS.contains("await embedStylesheets(doc, page.base, budget, issues);"));
    assert!(EXPORT_TS.contains("await embedScripts(doc, page.base, budget, issues);"));
    assert!(EXPORT_TS.contains("await rewriteStyleAttributes(doc, page.base, budget, issues);"));
    assert!(EXPORT_TS.contains("absolutizeAttributes(doc, page.base, ["));

    // Exported runtime: page switching, head/body/script replay, hash routes,
    // anchor scrolling and history via hashchange.
    assert!(EMBED_TS.contains("function parseRoute(hash)"));
    assert!(EMBED_TS.contains("if (!raw || raw.charAt(0) !== 'p') return null;"));
    assert!(EMBED_TS.contains("return { id: Number(digits), anchor: anchor };"));
    assert!(EMBED_TS.contains("function showMarkdown(page, anchor)"));
    assert!(EMBED_TS.contains("function showHtml(page, anchor)"));
    assert!(EMBED_TS.contains("copyAttributes(document.documentElement, initialHtmlAttrs);"));
    assert!(EMBED_TS.contains("copyAttributes(document.body, initialBodyAttrs);"));
    assert!(
        EMBED_TS.contains("cloneAttributes(document.documentElement, parsed.documentElement);")
    );
    assert!(EMBED_TS.contains("cloneAttributes(document.body, parsed.body);"));
    assert!(EMBED_TS.contains("document.dispatchEvent(new Event('DOMContentLoaded'));"));
    assert!(EMBED_TS.contains("var loadEvent = document.createEvent('Event');"));
    assert!(EMBED_TS.contains("function scrollToAnchor(anchor)"));
    assert!(EMBED_TS.contains("target.scrollIntoView();"));
    assert!(EMBED_TS.contains("window.addEventListener('hashchange', syncFromHash);"));
    assert!(EMBED_TS.contains("if (initialRoute.id === 1)"));
    assert!(EMBED_TS.contains("if (!window.location.hash || window.location.hash === '#')"));
}

#[test]
fn issue_groups_copy_advice_and_confirmation_modal_are_locked() {
    // Category counts and reasons.
    assert!(EXPORT_TS.contains("if (issues.images > 0) parts.push(`${issues.images} 张图片`);"));
    assert!(
        EXPORT_TS.contains("if (issues.styles > 0) parts.push(`${issues.styles} 项样式资源`);")
    );
    assert!(EXPORT_TS.contains("if (issues.scripts > 0) parts.push(`${issues.scripts} 个脚本`);"));
    assert!(EXPORT_TS.contains("if (issues.pages > 0) parts.push(`${issues.pages} 篇链接文档`);"));
    assert!(EXPORT_TS.contains("if (issues.media > 0) parts.push(`${issues.media} 个音视频`);"));
    assert!(EXPORT_TS.contains("if (issues.budgetExceeded) reasons.push('超出导出大小上限');"));
    assert!(
        EXPORT_TS.contains("if (issues.limitReached) reasons.push('超过链接文档页数或深度限制');")
    );
    assert!(EXPORT_TS.contains("subtitle: `有 ${parts.join('、')}未内嵌${reason}。`,"));
    assert!(EXPORT_TS.contains(
        "message: '继续导出会保留原地址，离线打开会缺失；也可改用导出离线包。仍要继续吗？',"
    ));

    // Group labels and diagnostic codes for every reason branch.
    for (label, needle) in [
        ("404", "label = '文档不存在或已移动';"),
        ("403", "label = '没有访问权限';"),
        ("5xx", "label = '服务器暂时无法响应';"),
        ("other-http", "label = '链接暂时无法访问';"),
        ("timeout", "label = '读取超时';"),
        ("network", "label = '网络连接失败';"),
        ("missing-content", "label = '页面中没有可导出的正文';"),
        ("not-directory", "label = '链接目标不是文档或目录';"),
        ("page-limit", "label = '超过单文件页数上限';"),
        ("depth-limit", "label = '超过导出深度上限';"),
        ("budget", "label = '超出导出资源上限';"),
    ] {
        assert!(
            EXPORT_TS.contains(needle),
            "issue label missing for {label}: {needle}"
        );
    }
    assert!(EXPORT_TS.contains("label: '部分资源超出导出资源上限',"));
    for needle in [
        "code = status ? `HTTP ${status}` : 'HTTP 请求失败';",
        "key = `http:${status}`;",
        "reason = '导出时需要读取该链接指向的文档，但服务器上没有找到它。该情况与导出设置无关。';",
        "advice = '请检查文档中的链接是否正确。如果这是站点内容问题，可反馈给文档维护者或站点管理员。';",
        "reason = '读取该链接文档时等待超过 3 秒，已跳过该文档。';",
        "advice = '请刷新页面后重试，或改用导出离线包。';",
        "reason = '该链接返回的页面中没有可供导出的正文内容。';",
        "reason = '该链接没有返回目录页面，无法作为目录内容内嵌。';",
        "hint = `导出最大页数：当前 ${maxPages === 0 ? '不限制' : maxPages}（可在设置页「导出」分组调整）`;",
        "hint = `导出最大深度：当前 ${maxDepth === 0 ? '不限制' : maxDepth}（可在设置页「导出」分组调整）`;",
        "hint = `导出资源上限：当前 ${formatExportLimitBytes(maxBytes)}（可在设置页「导出」分组调整）`;",
        "advice = '可在设置页「导出」调高「导出最大页数」后重试，或改用导出离线包。';",
        "advice = '可在设置页「导出」调高「导出最大深度」后重试，或改用导出离线包。';",
        "advice = '可在设置页「导出」调高「导出资源上限」后重试，或改用导出离线包。';",
        "if (bytes <= 0) return '不限制';",
        "const units = ['B', 'KB', 'MB', 'GB', 'TB'];",
        "'单文件 HTML 导出未内嵌内容反馈',",
        "`来源页面：${window.location.origin}${window.location.pathname}`,",
        "`【${group.label}】`,",
        "`原因：${group.reason}`,",
        "`建议：${group.advice}`,",
        "...(group.code ? [`诊断信息：${group.code}`] : []),",
        "'未内嵌链接：',",
        "`未内嵌汇总：${parts.join('、')}`,",
        "`导出设置：导出资源上限 ${formatExportLimitBytes(maxBytes)}；导出最大页数 ${maxPages === 0 ? '不限制' : maxPages}；导出最大深度 ${maxDepth === 0 ? '不限制' : maxDepth}`,",
    ] {
        assert!(EXPORT_TS.contains(needle), "issue copy missing: {needle}");
    }

    // Confirmation dialog: labelled modal, default focus on cancel, copy
    // feedback, help tip text and focus restoration handled by openModal.
    assert!(EXPORT_TS.contains("export function confirmPartialExport("));
    assert!(EXPORT_TS.contains("dialog.setAttribute('role', 'dialog');"));
    assert!(EXPORT_TS.contains("dialog.setAttribute('aria-modal', 'true');"));
    assert!(EXPORT_TS.contains("dialog.setAttribute('aria-labelledby', 'export-confirm-title');"));
    assert!(EXPORT_TS.contains(
        "dialog.setAttribute('aria-describedby', 'export-confirm-subtitle export-confirm-message');"
    ));
    assert!(EXPORT_TS.contains("title.textContent = '部分内容未内嵌';"));
    assert!(EXPORT_TS.contains("cancel.textContent = '取消';"));
    assert!(EXPORT_TS.contains("confirm.textContent = '继续导出';"));
    assert!(EXPORT_TS.contains("copy.setAttribute('aria-label', '复制反馈信息');"));
    assert!(EXPORT_TS.contains("void copyWithFeedback(copy, report.feedback, {"));
    assert!(EXPORT_TS.contains("onError: () => showToast('复制失败，请重试'),"));
    assert!(EXPORT_TS.contains("initialFocus: cancel,"));
    assert!(EXPORT_TS.contains("returnFocus,"));
    assert!(EXPORT_TS.contains("onDismiss: () => close(false),"));
    assert!(EXPORT_TS.contains("cancel.addEventListener('click', () => close(false));"));
    assert!(EXPORT_TS.contains("confirm.addEventListener('click', () => close(true));"));
    assert!(EXPORT_TS.contains("const helpText = ["));
    assert!(EXPORT_TS.contains("`原因：${group.reason}`,"));
    assert!(EXPORT_TS.contains("`建议：${group.advice}`,"));
    assert!(EXPORT_TS.contains("...(group.code ? [`诊断信息：${group.code}`] : []),"));
    assert!(EXPORT_TS.contains("info.setAttribute('role', 'note');"));
    assert!(
        EXPORT_TS.contains("info.setAttribute('aria-label', `${group.label}：查看原因与建议`);")
    );

    // Export flow: finish the progress dock, disable the button, wait for the
    // confirmation, return without downloading on cancel, then write the file.
    assert!(RUN_TS.contains("if (warning) {"));
    assert!(RUN_TS.contains("const confirmed = await confirmPartialExport(warning, htmlButton);"));
    assert!(RUN_TS.contains("if (!confirmed) return;"));
    assert!(RUN_TS.contains("progress.start('写入文件');"));
    assert!(RUN_TS.contains("progress.update(0.94, '写入文件');"));
    assert!(RUN_TS.contains("download(new Blob([result.html], { type: 'text/html;charset=utf-8' }), `${safeName(name)}.html`);"));
    assert!(RUN_TS.contains("if (htmlButton) flashDone(htmlButton);"));
    assert!(RUN_TS.contains("showToast('导出失败，请重试');"));
}

#[tokio::test]
async fn fixture_exposes_recursion_targets_and_non_dir_html_sources() {
    let root = fixture_root("EXP-04");
    let router = app(state(&root));
    let (status, _, doc) = get_doc(&router, "/doc.md").await;
    assert_eq!(status, StatusCode::OK);
    for href in [
        "href=\"/guide.md\"",
        "href=\"/guide.md#details\"",
        "href=\"/deep/one.md\"",
        "href=\"/deep/two.md\"",
        "href=\"/sub\"",
        "href=\"/page.html#section\"",
        "href=\"#root-section\"",
        "href=\"/guide.md?raw=1\"",
        "href=\"/guide.md?download=1\"",
        "href=\"/guide.md?view=1\"",
        "href=\"/guide.md?__mirador=export\"",
        "href=\"/\"",
        "href=\"https://example.com/docs\"",
        "href=\"/note.txt\"",
    ] {
        assert!(doc.contains(href), "fixture doc missing {href}");
    }
    assert!(doc.contains("id=\"root-section\""));
    // A fetched markdown page is rendered as .markdown-body; the client only
    // embeds that article and drops the viewer/totop nodes.
    let (status, _, guide) = get_doc(&router, "/guide.md?__mirador=export").await;
    assert_eq!(status, StatusCode::OK);
    assert!(guide.contains("class=\"markdown-body\""));
    assert!(guide.contains("id=\"details\""));
    // Directory pages come from data-page="dir" + .dir-row; a plain file with an
    // extensionless name is a source page, so the client reports not-directory.
    let (status, _, dir) = get_doc(&router, "/sub/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(dir.contains("data-page=\"dir\""));
    assert!(dir.contains("class=\"dir-row"));
    let (status, _, plain) = get_doc(&router, "/plain").await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        plain.contains("data-page=\"source\""),
        "plain file must not look like a directory page"
    );
    // Internal query forms stay fetchable/recognisable on the server; the client
    // keeps them as absolute URLs instead of exporting them.
    let (status, _, raw) = get_doc(&router, "/guide.md?raw=1").await;
    assert_eq!(status, StatusCode::OK);
    assert!(raw.contains("class=\"source-wrap\""));
    let (status, headers, _) = get(&router, "/guide.md?download=1").await;
    assert_eq!(status, StatusCode::OK);
    assert!(header(&headers, "content-disposition").contains("attachment"));
    let (status, _, _) = get_doc(&router, "/missing-a.md").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    // HTML pages carry their own head/style/script for the runtime page switch.
    let (status, headers, page) = get_doc(&router, "/page.html").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header(&headers, "content-type"), "text/html");
    assert!(page.contains("<title>Export HTML Page</title>"));
    assert!(page.contains("#page-marker { color: rgb(12, 34, 56); }"));
    assert!(page.contains("document.body.dataset.htmlScript = 'ran';"));
    assert!(page.contains("<h1 id=\"page-marker\">HTML Page</h1>"));
    assert!(page.contains("id=\"section\""));
    assert!(page.contains("href=\"guide.md\""));
    // Chain fixtures for page/depth/budget limits and the issue fixture.
    for name in [
        "chain.md",
        "chain2.md",
        "chain3.md",
        "issues.md",
        "missing-only.md",
    ] {
        let (status, _, _) = get_doc(&router, &format!("/{name}")).await;
        assert_eq!(status, StatusCode::OK, "{name}");
    }
}
