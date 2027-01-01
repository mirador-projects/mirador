/** Generic resource embedding: scripts, media/embedding issue records and code highlighting. */
import { highlightInWorker } from '../../worker-highlight';
import { HIGHLIGHT_SKIP_CHARS } from '../../ui/limits';
import {
  abortError, releaseExportBytes, reserveExportBytes, throwIfAborted,
  type ExportBudget, type ExportTask,
} from './base';
import { recordResourceFailure, type ExportIssues, type ExportResourceKind } from './issues';
import { blobToDataUrl, normalizeResourceMime, resourceMimeFromUrl } from './mime';
import { DATA_ATTRS, DOM_SELECTORS } from '../../contracts/dom';

export type ResourceFailureReason = 'fetch' | 'budget';
type ResourceFetchResult = { dataUrl: string } | { failure: ResourceFailureReason };

export function resolveHttpUrl(raw: string, base: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('#') || /^data:/i.test(trimmed)) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) && !/^https?:/i.test(trimmed)) return null;
  try {
    return new URL(trimmed, base).href;
  } catch {
    return null;
  }
}

export async function fetchResourceResult(
  url: string,
  budget: ExportBudget,
  fallbackMime = '',
  task?: ExportTask,
): Promise<ResourceFetchResult> {
  try {
    throwIfAborted(task?.signal);
    const response = await fetch(url, { credentials: 'same-origin', signal: task?.signal });
    throwIfAborted(task?.signal);
    if (!response.ok) return { failure: 'fetch' };
    const rawBlob = await response.blob();
    throwIfAborted(task?.signal);
    const mime = normalizeResourceMime(rawBlob.type) || resourceMimeFromUrl(url) || fallbackMime;
    if (!mime) return { failure: 'fetch' };
    const prefix = `data:${mime};base64,`;
    const estimate = prefix.length + Math.ceil(rawBlob.size / 3) * 4;
    if (!reserveExportBytes(budget, estimate)) return { failure: 'budget' };
    try {
      const typed = rawBlob.type === mime
        ? rawBlob
        : new Blob([await rawBlob.arrayBuffer()], { type: mime });
      const dataUrl = await blobToDataUrl(typed);
      throwIfAborted(task?.signal);
      if (!dataUrl.startsWith(prefix)) throw new Error('unexpected data uri');
      if (dataUrl.length > estimate) {
        if (!reserveExportBytes(budget, dataUrl.length - estimate)) {
          releaseExportBytes(budget, estimate);
          return { failure: 'budget' };
        }
      } else if (dataUrl.length < estimate) {
        releaseExportBytes(budget, estimate - dataUrl.length);
      }
      return { dataUrl };
    } catch {
      if (task?.signal?.aborted) throw abortError();
      releaseExportBytes(budget, estimate);
      return { failure: 'fetch' };
    }
  } catch {
    if (task?.signal?.aborted) throw abortError();
    return { failure: 'fetch' };
  }
}

export async function fetchResourceAsDataUri(
  url: string,
  budget: ExportBudget,
  fallbackMime = '',
  task?: ExportTask,
): Promise<string | null> {
  const result = await fetchResourceResult(url, budget, fallbackMime, task);
  return 'dataUrl' in result ? result.dataUrl : null;
}

export async function embedScripts(
  doc: Document,
  base: string,
  budget: ExportBudget,
  issues: ExportIssues,
  task?: ExportTask,
): Promise<void> {
  const scripts = Array.from(doc.querySelectorAll<HTMLScriptElement>('script[src]'));
  for (const script of scripts) {
    throwIfAborted(task?.signal);
    const raw = script.getAttribute('src') || '';
    const absolute = resolveHttpUrl(raw, base);
    if (!absolute) continue;
    const type = (script.getAttribute('type') || '').toLowerCase();
    if (type === 'module' || (type && !/^(?:text|application)\/(?:javascript|ecmascript|x-javascript)$/.test(type))) {
      recordResourceFailure(issues, 'script', raw);
      script.setAttribute('src', absolute);
      continue;
    }
    task?.onResource?.(raw);
    let code: string | null = null;
    try {
      const response = await fetch(absolute, { credentials: 'same-origin', signal: task?.signal });
      throwIfAborted(task?.signal);
      if (response.ok) {
        code = await response.text();
        throwIfAborted(task?.signal);
      }
    } catch {
      if (task?.signal?.aborted) throw abortError();
      code = null;
    }
    if (code === null) {
      recordResourceFailure(issues, 'script', raw);
      script.setAttribute('src', absolute);
      continue;
    }
    const before = budget.used;
    if (!reserveExportBytes(budget, new TextEncoder().encode(code).length)) {
      budget.used = before;
      recordResourceFailure(issues, 'script', raw, { budget: true });
      script.setAttribute('src', absolute);
      continue;
    }
    script.removeAttribute('src');
    script.removeAttribute('integrity');
    script.removeAttribute('crossorigin');
    script.textContent = code;
  }
}

export function absolutizeAttributes(root: ParentNode, base: string, selectors: string[]): void {
  for (const selector of selectors) {
    for (const element of Array.from(root.querySelectorAll<HTMLElement>(selector))) {
      for (const name of ['src', 'href', 'data', 'poster']) {
        const raw = element.getAttribute(name);
        if (raw === null) continue;
        const absolute = resolveHttpUrl(raw, base);
        if (absolute) element.setAttribute(name, absolute);
      }
    }
  }
}

function tagNameOf(element: Element): string {
  return element.tagName.toLowerCase();
}

function mediaPathOf(element: Element): string {
  const tag = tagNameOf(element);
  if (tag === 'object') {
    return (element.getAttribute('data') || element.getAttribute('src') || tag).trim() || tag;
  }
  const direct = (element.getAttribute('src') || '').trim();
  if (direct) return direct;
  if (tag === 'video' || tag === 'audio') {
    const source = element.querySelector('source[src]')?.getAttribute('src')?.trim() || '';
    if (source) return source;
    const track = element.querySelector('track[src]')?.getAttribute('src')?.trim() || '';
    if (track) return track;
    const poster = (element.getAttribute('poster') || '').trim();
    if (poster) return poster;
  }
  return tag;
}

/**
 * Record audio/video and iframe/frame/object/embed elements as unembeddable offline
 * content. Called before absolutizing so feedback keeps the document's own paths.
 */
export function recordMediaIssues(root: ParentNode, issues: ExportIssues): void {
  const elements = Array.from(root.querySelectorAll<HTMLElement>('audio, video, iframe, frame, embed, object'));
  for (const element of elements) {
    const tag = tagNameOf(element);
    const kind: ExportResourceKind = tag === 'audio' || tag === 'video' ? 'media' : 'embed';
    recordResourceFailure(issues, kind, mediaPathOf(element));
  }
}

export async function highlightMarkdownCode(root: HTMLElement, task?: ExportTask): Promise<void> {
  const codes = Array.from(root.querySelectorAll<HTMLElement>('pre > code'));
  for (const code of codes) {
    throwIfAborted(task?.signal);
    const match = (code.className || '').match(/(?:^|\s)language-([\w-]+)/);
    if (!match) continue;
    if (!code.classList.contains('hljs')) {
      for (const lineSpan of Array.from(code.querySelectorAll(DOM_SELECTORS.srcLine))) lineSpan.remove();
    }
    const text = code.textContent || '';
    if (text.length > HIGHLIGHT_SKIP_CHARS) {
      code.setAttribute(DATA_ATTRS.highlightSkipped, '1');
      continue;
    }
    if (code.classList.contains('hljs')) continue;
    const html = await highlightInWorker(text, match[1], task?.signal);
    throwIfAborted(task?.signal);
    if (html) {
      code.innerHTML = html;
      code.classList.add('hljs');
    } else {
      code.setAttribute(DATA_ATTRS.highlightSkipped, '1');
    }
  }
}
