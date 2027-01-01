import { resolvedPalette, resolvedTheme } from '../../theme';
import { escapeHtml } from '../../utils';
import { assetUrl, assetVersion } from '../../ui/asset-url';
import {
  ExportBudget,
  ExportIssues,
  ExportTask,
  throwIfAborted,
  createExportIssues,
  createExportBudget,
  embedImages,
  collectExportCss,
  embeddedExportFontFaces,
  needsItalicFont,
  needsMonoFont,
  exportRuntimeScript,
  prepareCodeBlocks,
} from './embed';
import {
  BuildResult,
  ExportDoc,
  normalizeDocKey,
  collectDocLinks,
  rewriteDocLinks,
  embedStylesheets,
  embedScripts,
  absolutizeAttributes,
  rewriteStyleAttributes,
  highlightMarkdownCode,
  countMediaElements,
  serializeHtmlDocument,
  fetchLinkedDoc,
} from './assets';

async function collectExportPages(
  article: HTMLElement,
  maxPages: number,
  maxDepth: number,
  budget: ExportBudget,
  issues: ExportIssues,
  advance: (value: number, label: string) => void,
  task?: ExportTask,
): Promise<ExportDoc[]> {
  const base = window.location.origin + window.location.pathname;
  const rootKey = normalizeDocKey(new URL(base).pathname);
  const rootClone = article.cloneNode(true) as HTMLElement;
  rootClone.querySelectorAll('.media-viewer, .totop').forEach((node) => node.remove());
  const pages: ExportDoc[] = [{
    id: 1,
    key: rootKey,
    kind: 'markdown',
    base,
    depth: 0,
    markdown: rootClone,
  }];
  const pageIds = new Map<string, number>([[rootKey, 1]]);
  const skipped = new Set<string>();
  const queue: ExportDoc[] = [pages[0]];
  let nextId = 2;
  let processedLinks = 0;
  const bumpCollect = (path?: string): void => {
    processedLinks += 1;
    const ratio = processedLinks / (processedLinks + 8);
    const label = `收集链接文档（${Math.max(0, pages.length - 1)} 篇）${path ? `：${path}` : ''}`;
    advance(0.1 + 0.25 * ratio, label);
  };

  while (queue.length > 0) {
    throwIfAborted(task?.signal);
    const current = queue.shift()!;
    const rootNode: ParentNode = current.kind === 'markdown' ? current.markdown! : current.htmlDoc!;
    const links = collectDocLinks(rootNode, current.base);
    for (const link of links) {
      throwIfAborted(task?.signal);
      if (pageIds.has(link.key) || skipped.has(link.key)) continue;
      bumpCollect(link.key);
      const nextDepth = current.depth + 1;
      if (maxDepth > 0 && nextDepth > maxDepth) {
        issues.limitReached = true;
        issues.pages += 1;
        issues.linkIssues.push({ path: link.key, reason: 'depth-limit' });
        skipped.add(link.key);
        continue;
      }
      if (maxPages > 0 && pages.length - 1 >= maxPages) {
        issues.limitReached = true;
        issues.pages += 1;
        issues.linkIssues.push({ path: link.key, reason: 'page-limit' });
        skipped.add(link.key);
        continue;
      }
      skipped.add(link.key);
      const fetched = await fetchLinkedDoc(link, budget, task);
      throwIfAborted(task?.signal);
      if (!fetched.ok) {
        issues.pages += 1;
        issues.linkIssues.push({
          path: link.key,
          reason: fetched.reason,
          ...(fetched.status === undefined ? {} : { status: fetched.status }),
        });
        continue;
      }
      const entry: ExportDoc = {
        id: nextId,
        key: link.key,
        kind: link.kind === 'html' ? 'html' : 'markdown',
        base: fetched.base,
        depth: nextDepth,
        markdown: fetched.markdown,
        htmlDoc: fetched.htmlDoc,
      };
      nextId += 1;
      pageIds.set(link.key, entry.id);
      pages.push(entry);
      queue.push(entry);
    }
  }
  return pages;
}

/** Embed images/styles/scripts for every collected page. */
async function embedPageResources(
  pages: ExportDoc[],
  budget: ExportBudget,
  issues: ExportIssues,
  advance: (value: number, label: string) => void,
  task?: ExportTask,
): Promise<void> {
  for (let pageIndex = 0; pageIndex < pages.length; pageIndex += 1) {
    throwIfAborted(task?.signal);
    const page = pages[pageIndex];
    const pageLabel = `内嵌资源（${pageIndex + 1}/${pages.length}）`;
    const baseProgress = 0.36 + (0.42 * pageIndex) / pages.length;
    const report = (path: string): void => {
      advance(baseProgress, `内嵌资源（${pageIndex + 1}/${pages.length}）：${path}`);
    };
    advance(baseProgress, pageLabel);
    const pageTask: ExportTask = { signal: task?.signal, onResource: report };
    if (page.kind === 'markdown') {
      const markdown = page.markdown!;
      await highlightMarkdownCode(markdown, pageTask);
      throwIfAborted(task?.signal);
      await embedImages(markdown, page.base, budget, issues, pageTask);
      absolutizeAttributes(markdown, page.base, [
        'audio[src]',
        'video[src]',
        'audio source[src]',
        'video source[src]',
        'track[src]',
        'iframe[src]',
        'frame[src]',
        'embed[src]',
        'object[data]',
        'video[poster]',
      ]);
      rewriteDocLinks(markdown, page.base, page.id, pageIdsFor(pages));
      prepareCodeBlocks(markdown);
      issues.media += countMediaElements(markdown);
    } else {
      const doc = page.htmlDoc!;
      await embedImages(doc, page.base, budget, issues, pageTask);
      throwIfAborted(task?.signal);
      await embedStylesheets(doc, page.base, budget, issues, pageTask);
      throwIfAborted(task?.signal);
      await embedScripts(doc, page.base, budget, issues, pageTask);
      throwIfAborted(task?.signal);
      await rewriteStyleAttributes(doc, page.base, budget, issues, pageTask);
      absolutizeAttributes(doc, page.base, [
        'audio[src]',
        'video[src]',
        'audio source[src]',
        'video source[src]',
        'track[src]',
        'iframe[src]',
        'frame[src]',
        'embed[src]',
        'object[data]',
        'video[poster]',
        'link[href]',
        'area[href]',
      ]);
      rewriteDocLinks(doc, page.base, page.id, pageIdsFor(pages));
      issues.media += countMediaElements(doc);
    }
    throwIfAborted(task?.signal);
    advance(0.36 + (0.42 * (pageIndex + 1)) / pages.length, pageLabel);
  }
}

function pageIdsFor(pages: ExportDoc[]): Map<string, number> {
  return new Map(pages.map((page) => [page.key, page.id]));
}

/** Final standalone document around the rendered root article. */
function exportDocumentHtml(
  title: string,
  css: string,
  extra: string,
  scope: HTMLElement,
  tableRuntime: string,
  runtimePages: unknown[],
  theme: string,
  palette: string,
): string {
  return `<!doctype html><html lang="zh-CN" class="no-export-js" data-theme="${theme}" data-palette="${palette}">` +
    `<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">` +
    `<title>${escapeHtml(title)}</title><style>${css}\n${extra}</style></head>` +
    `<body>${scope.outerHTML}${tableRuntime ? `<script>${inlineScript(tableRuntime)}</script>` : ''}${exportRuntimeScript(runtimePages)}</body></html>`;
}

function inlineScript(source: string): string {
  return source.replace(/<\/script/gi, '<\\/script');
}

/** 导出页内嵌与预览同一份列宽运行时，保证离线打开后缩放/切换文档仍一致。 */
async function loadTableLayoutRuntime(): Promise<string> {
  const url = assetUrl('tablelayout.js', assetVersion());
  try {
    const response = await fetch(url, { credentials: 'same-origin' });
    if (!response.ok) return '';
    return await response.text();
  } catch {
    return '';
  }
}

/** Print-oriented styles and embedded font faces for the exported file. */
async function exportExtraCss(cssScope: HTMLElement): Promise<string> {
  const fontFaces = await embeddedExportFontFaces(needsItalicFont(cssScope), needsMonoFont(cssScope));
  return `
${fontFaces}
html, body { height: auto; overflow: visible; }
html { background: var(--surface); } body { margin: 0; background: var(--surface); color: var(--fg); -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body > .doc-prose { padding: 0 16px 48px; }
.doc-prose .markdown-body { max-width: min(1200px, calc(100vw - 32px)); margin: 0 auto; padding: 25px 30px 40px; }
html.no-export-js .copy-btn { display: none; }
@media print {
  @page { margin: 16mm 14mm; }
  html { color-scheme: light; } html, body { background: #ffffff !important; color: var(--fg) !important; }
  .code-bar, .copy-btn { display: none; } body > .doc-prose { padding: 0; }
  .doc-prose .markdown-body { max-width: none; padding: 0; }
}`;
}

export async function buildStandaloneHtml(
  article: HTMLElement,
  title: string,
  maxBytes: number,
  maxPages: number,
  maxDepth: number,
  onProgress?: (value: number, label: string) => void,
  signal?: AbortSignal,
): Promise<BuildResult> {
  const task: ExportTask = { signal };
  const issues = createExportIssues();
  const budget = createExportBudget(maxBytes, () => {
    issues.budgetExceeded = true;
  });
  const theme = resolvedTheme();
  const palette = resolvedPalette();
  let lastProgress = 0;
  const advance = (value: number, label: string): void => {
    if (!onProgress) return;
    lastProgress = Math.max(lastProgress, value);
    onProgress(lastProgress, label);
  };
  advance(0.05, '读取正文');
  throwIfAborted(signal);
  const pages = await collectExportPages(article, maxPages, maxDepth, budget, issues, advance, task);
  throwIfAborted(signal);
  await embedPageResources(pages, budget, issues, advance, task);
  throwIfAborted(signal);

  advance(0.8, '生成样式');
  const runtimePages = pages.map((page) => (
    page.kind === 'markdown'
      ? { id: page.id, kind: 'markdown', html: page.id === 1 ? '' : page.markdown!.outerHTML }
      : { id: page.id, kind: 'html', html: serializeHtmlDocument(page.htmlDoc!) }
  ));

  const scope = document.createElement('div');
  scope.className = 'doc-prose';
  scope.setAttribute('data-mirador-markdown', '1');
  scope.appendChild(pages[0].markdown!.cloneNode(true));
  const cssScope = document.createElement('div');
  cssScope.className = 'doc-prose';
  for (const page of pages) {
    if (page.kind === 'markdown') cssScope.appendChild(page.markdown!.cloneNode(true));
  }
  const css = collectExportCss({ root: cssScope, theme, palette });
  advance(0.86, '内嵌字体');
  const extra = await exportExtraCss(cssScope);
  throwIfAborted(signal);
  const tableRuntime = await loadTableLayoutRuntime();
  throwIfAborted(signal);
  const html = exportDocumentHtml(title, css, extra, scope, tableRuntime, runtimePages, theme, palette);
  advance(0.9, '组装文件');
  return { html, issues };
}
