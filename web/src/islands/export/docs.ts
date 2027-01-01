/** Linked-document collection and directory/HTML page conversion for single-file export. */
import type { ExportDocKind } from '../../contracts/export-rules';
import {
  abortError, releaseExportBytes, reserveExportBytes, throwIfAborted,
  type ExportBudget, type ExportTask,
} from './base';
import { recordLinkIssue, type ExportIssues, type ExportLinkIssueReason } from './issues';
import {
  collectDocLinks, normalizeDocKey, type ExportLinkKind,
} from './links';
import { DATA_ATTRS, DOM_SELECTORS } from '../../contracts/dom';

export interface BuildResult {
  html: string;
  issues: ExportIssues;
}

export interface ExportDoc {
  id: number;
  key: string;
  kind: ExportDocKind;
  base: string;
  depth: number;
  markdown?: HTMLElement;
  htmlDoc?: Document;
}

export type ExportLinkedDocResult =
  | { ok: true; markdown?: HTMLElement; htmlDoc?: Document; base: string }
  | { ok: false; reason: ExportLinkIssueReason; status?: number };

export function serializeHtmlDocument(doc: Document): string {
  const doctype = doc.doctype ? `<!doctype ${doc.doctype.name}>` : '';
  return `${doctype}${doc.documentElement.outerHTML}`;
}

export function buildDirectoryArticle(source: Document, targetUrl: string): HTMLElement | null {
  const rows = Array.from(source.querySelectorAll<HTMLElement>(DOM_SELECTORS.dirRow));
  const article = document.createElement('article');
  article.className = 'markdown-body';
  const url = new URL(targetUrl);
  const rawSegment = url.pathname.replace(/\/+$/, '').split('/').pop() || '目录';
  let dirName = rawSegment;
  try {
    dirName = decodeURIComponent(rawSegment);
  } catch {
    // keep raw when percent-encoding is malformed
  }
  const heading = document.createElement('h1');
  heading.textContent = url.pathname.endsWith('/') ? `${dirName}/` : dirName;
  article.appendChild(heading);
  if (rows.length === 0) {
    const empty = document.createElement('p');
    empty.textContent = '这个目录是空的。';
    article.appendChild(empty);
    return article;
  }
  const list = document.createElement('ul');
  for (const row of rows) {
    const nameLink = row.querySelector<HTMLAnchorElement>(DOM_SELECTORS.anchorRowName);
    if (!nameLink) continue;
    const li = document.createElement('li');
    const link = document.createElement('a');
    link.setAttribute('href', nameLink.getAttribute('href') || '');
    link.textContent = nameLink.textContent || '';
    li.appendChild(link);
    const size = row.querySelector(DOM_SELECTORS.metaSize)?.textContent?.trim() || '';
    const time = row.querySelector(DOM_SELECTORS.metaTime)?.textContent?.trim() || '';
    const meta = [size, time].filter(Boolean).join(' · ');
    if (meta) {
      const span = document.createElement('span');
      span.textContent = ` — ${meta}`;
      li.appendChild(span);
    }
    list.appendChild(li);
  }
  article.appendChild(list);
  return article;
}

export async function fetchLinkedDoc(
  link: { key: string; kind: ExportLinkKind; url: string; base: string },
  budget: ExportBudget,
  task?: ExportTask,
): Promise<ExportLinkedDocResult> {
  try {
    throwIfAborted(task?.signal);
    const requestUrl = new URL(link.url);
    if (link.kind === 'markdown' && !requestUrl.searchParams.has('__mirador')) {
      requestUrl.searchParams.set('__mirador', 'export');
    }
    const response = await fetch(requestUrl.href, { credentials: 'same-origin', signal: task?.signal });
    throwIfAborted(task?.signal);
    if (!response.ok) return { ok: false, reason: 'http', status: response.status };
    const fetched = { ok: true as const, text: await response.text(), url: response.url || requestUrl.href };
    throwIfAborted(task?.signal);
    const parsed = new DOMParser().parseFromString(fetched.text, 'text/html');
    if (link.kind === 'markdown') {
      const article = parsed.querySelector(DOM_SELECTORS.markdownBody);
      if (!article) return { ok: false, reason: 'missing-content' };
      const clone = article.cloneNode(true) as HTMLElement;
      clone.querySelectorAll(DOM_SELECTORS.mediaViewerOrToTop).forEach((node) => node.remove());
      if (!reserveExportBytes(budget, new TextEncoder().encode(clone.outerHTML).length)) {
        return { ok: false, reason: 'budget' };
      }
      return { ok: true, markdown: clone, base: link.base };
    }
    if (link.kind === 'directory') {
      if (parsed.body.getAttribute(DATA_ATTRS.page) !== 'dir') return { ok: false, reason: 'not-directory' };
      const finalUrl = new URL(fetched.url);
      if (!finalUrl.pathname.endsWith('/')) finalUrl.pathname += '/';
      finalUrl.search = '';
      finalUrl.hash = '';
      const article = buildDirectoryArticle(parsed, finalUrl.href);
      if (!article) return { ok: false, reason: 'missing-content' };
      if (!reserveExportBytes(budget, new TextEncoder().encode(article.outerHTML).length)) {
        return { ok: false, reason: 'budget' };
      }
      return { ok: true, markdown: article, base: finalUrl.href };
    }
    if (!reserveExportBytes(budget, new TextEncoder().encode(fetched.text).length)) {
      return { ok: false, reason: 'budget' };
    }
    return { ok: true, htmlDoc: parsed, base: link.base };
  } catch {
    if (task?.signal?.aborted) throw abortError();
    return { ok: false, reason: 'network' };
  }
}

export async function collectExportPages(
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
  rootClone.querySelectorAll(DOM_SELECTORS.mediaViewerOrToTop).forEach((node) => node.remove());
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
        recordLinkIssue(issues, { path: link.key, reason: 'depth-limit' });
        skipped.add(link.key);
        continue;
      }
      if (maxPages > 0 && pages.length - 1 >= maxPages) {
        issues.limitReached = true;
        recordLinkIssue(issues, { path: link.key, reason: 'page-limit' });
        skipped.add(link.key);
        continue;
      }
      skipped.add(link.key);
      const fetched = await fetchLinkedDoc(link, budget, task);
      throwIfAborted(task?.signal);
      if (!fetched.ok) {
        recordLinkIssue(issues, {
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
