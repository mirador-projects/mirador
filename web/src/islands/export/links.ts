/** Document link classification, hashing and in-document rewriting for single-file export. */
import {
  DOC_EXTENSION_KINDS, INTERNAL_QUERY, RESERVED_QUERY_MARKERS, type ExportDocKind,
} from '../../contracts/export-rules';

export type ExportLinkKind = ExportDocKind | 'directory';

export interface ParsedDocLink {
  kind: 'keep' | 'anchor' | 'doc' | 'directory' | 'url';
  url?: string;
  key?: string;
  docKind?: ExportDocKind;
  fragment?: string;
}

export interface ExportLink {
  key: string;
  kind: ExportLinkKind;
  url: string;
  base: string;
}

export function normalizeDocKey(pathname: string): string {
  let decoded = pathname;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    // keep raw when percent-encoding is malformed
  }
  return decoded.startsWith('/') ? decoded : `/${decoded}`;
}

export function docKindFromPath(pathname: string): ExportDocKind | null {
  let decoded = pathname;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    // keep raw
  }
  const match = /\.([a-z0-9]+)$/i.exec(decoded);
  if (!match) return null;
  const ext = match[1].toLowerCase();
  return DOC_EXTENSION_KINDS[ext] ?? null;
}

export function isInternalDocQuery(url: URL): boolean {
  return [INTERNAL_QUERY, ...RESERVED_QUERY_MARKERS].some((key) =>
    url.searchParams.has(key),
  );
}

export function parseDocLink(rawHref: string, docBase: string): ParsedDocLink {
  const trimmed = rawHref.trim();
  if (!trimmed) return { kind: 'keep' };
  if (trimmed.startsWith('#')) return { kind: 'anchor', fragment: trimmed.slice(1) };
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) && !/^https?:/i.test(trimmed)) return { kind: 'keep' };
  let url: URL;
  try {
    url = new URL(trimmed, docBase);
  } catch {
    return { kind: 'keep' };
  }
  if (url.origin !== window.location.origin) return { kind: 'url', url: url.href };
  if (isInternalDocQuery(url)) return { kind: 'url', url: url.href };
  const docKind = docKindFromPath(url.pathname);
  if (!docKind) {
    const segments = url.pathname.split('/');
    const last = segments[segments.length - 1] || '';
    // Same-origin extensionless/relative links can be directories (`sub/` or
    // rewritten `/sub`). Keep `/` itself out to avoid following whole roots.
    if (url.pathname !== '/' && (url.pathname.endsWith('/') || !last.includes('.'))) {
      const keyPath = url.pathname.endsWith('/') ? url.pathname : `${url.pathname}/`;
      return {
        kind: 'directory',
        url: url.href,
        key: normalizeDocKey(keyPath),
        fragment: url.hash ? url.hash.slice(1) : '',
      };
    }
    return { kind: 'url', url: url.href };
  }
  return {
    kind: 'doc',
    url: url.href,
    key: normalizeDocKey(url.pathname),
    docKind,
    fragment: url.hash ? url.hash.slice(1) : '',
  };
}

export function pageHash(pageId: number, fragment = ''): string {
  if (!fragment) return `#p${pageId}`;
  let anchor = fragment;
  try {
    anchor = decodeURIComponent(fragment);
  } catch {
    // keep raw
  }
  return `#p${pageId}-${encodeURIComponent(anchor)}`;
}

export function collectDocLinks(root: ParentNode, docBase: string): ExportLink[] {
  const found: ExportLink[] = [];
  const seen = new Set<string>();
  for (const anchor of Array.from(root.querySelectorAll<HTMLAnchorElement>('a[href]'))) {
    const raw = anchor.getAttribute('href');
    if (!raw) continue;
    const parsed = parseDocLink(raw, docBase);
    if (parsed.kind !== 'doc' && parsed.kind !== 'directory') continue;
    if (!parsed.key || !parsed.url) continue;
    if (parsed.kind === 'doc' && !parsed.docKind) continue;
    if (seen.has(parsed.key)) continue;
    seen.add(parsed.key);
    const fetchUrl = new URL(parsed.url);
    fetchUrl.hash = '';
    found.push({
      key: parsed.key,
      kind: parsed.kind === 'directory' ? 'directory' : parsed.docKind!,
      url: fetchUrl.href,
      base: fetchUrl.href,
    });
  }
  return found;
}

export function rewriteDocLinks(root: ParentNode, docBase: string, currentId: number, pageIds: Map<string, number>): void {
  for (const anchor of Array.from(root.querySelectorAll<HTMLAnchorElement>('a[href]'))) {
    const raw = anchor.getAttribute('href');
    if (raw === null) continue;
    const parsed = parseDocLink(raw, docBase);
    if (parsed.kind === 'anchor') {
      anchor.setAttribute('href', pageHash(currentId, parsed.fragment || ''));
    } else if ((parsed.kind === 'doc' || parsed.kind === 'directory') && parsed.key) {
      const targetId = pageIds.get(parsed.key);
      if (targetId !== undefined) anchor.setAttribute('href', pageHash(targetId, parsed.fragment || ''));
      else if (parsed.url) anchor.setAttribute('href', parsed.url);
    } else if (parsed.kind === 'url' && parsed.url) {
      anchor.setAttribute('href', parsed.url);
    }
  }
}
