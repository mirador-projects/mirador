// Match highlighting and single-line display windows for snippets and name
// paths (case-insensitive literal matching, surrogate-safe truncation).

import { SEARCH_NAME_BEFORE, SEARCH_NAME_CHARS, SEARCH_SNIPPET_BEFORE, SEARCH_SNIPPET_CHARS } from "./copy";

interface LowerEntry {
  lowerStart: number;
  origStart: number;
  origEnd: number;
}

/** Lowercase map matching the server's literal case-insensitive rule. */
function lowerMap(text: string): { lower: string; entries: LowerEntry[] } {
  let concat = '';
  const entries: LowerEntry[] = [];
  let origOffset = 0;
  for (const ch of text) {
    entries.push({ lowerStart: concat.length, origStart: origOffset, origEnd: origOffset + ch.length });
    concat += ch.toLowerCase();
    origOffset += ch.length;
  }
  const lower = text.toLowerCase();
  // Context-sensitive mappings (for example Greek final sigma) keep lengths
  // identical; fall back to per-character output if a runtime ever differs.
  return { lower: lower.length === concat.length ? lower : concat, entries };
}

function matchSpans(text: string, queryLower: string): Array<[number, number]> {
  if (!queryLower) return [];
  const { lower, entries } = lowerMap(text);
  const spans: Array<[number, number]> = [];
  let from = 0;
  while (from < lower.length) {
    const at = lower.indexOf(queryLower, from);
    if (at < 0) break;
    const end = at + queryLower.length;
    let startEntry = entries[entries.length - 1];
    for (const entry of entries) {
      if (entry.lowerStart <= at) startEntry = entry;
      else break;
    }
    let endEntry: LowerEntry | null = null;
    for (const entry of entries) {
      if (entry.lowerStart >= end) {
        endEntry = entry;
        break;
      }
    }
    const span: [number, number] = [startEntry.origStart, endEntry ? endEntry.origStart : text.length];
    const previous = spans[spans.length - 1];
    if (previous && span[0] < previous[1]) previous[1] = Math.max(previous[1], span[1]);
    else spans.push(span);
    from = end;
  }
  return spans;
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

/**
 * Build the single-line display window for a full physical line or a name
 * path. The first match is kept in view by starting up to `before` characters
 * before it, the window stops after about `chars` characters (never inside a
 * match), and `…` marks omitted text on either side. Only the display is
 * trimmed: the full line/path stays in the data and in the row title/aria.
 * Lines/paths without a match fall back to their start.
 */
function appendMatchWindow(parent: HTMLElement, text: string, queryLower: string, before: number, chars: number): void {
  const spans = matchSpans(text, queryLower);
  const firstStart = spans.length > 0 ? spans[0][0] : 0;
  let start = firstStart > before ? firstStart - before : 0;
  if (start > 0 && isLowSurrogate(text.charCodeAt(start))) start -= 1;
  let end = Math.min(text.length, start + chars);
  if (end < text.length) {
    let firstVisible = true;
    for (const [spanStart, spanEnd] of spans) {
      if (spanEnd <= start) continue;
      if (spanStart >= end) break;
      if (spanEnd > end) {
        // Always keep the first visible match whole, even when the query is
        // longer than the window; later matches stop before being cut.
        end = firstVisible ? Math.min(text.length, spanEnd) : spanStart;
        break;
      }
      firstVisible = false;
    }
  }
  if (end < text.length && end > start && isHighSurrogate(text.charCodeAt(end - 1))) end -= 1;
  if (start > 0) parent.appendChild(document.createTextNode('…'));
  let cursor = start;
  for (const [spanStart, spanEnd] of spans) {
    if (spanEnd <= start) continue;
    if (spanStart >= end) break;
    const from = Math.max(spanStart, start);
    if (from > cursor) parent.appendChild(document.createTextNode(text.slice(cursor, from)));
    const to = Math.min(spanEnd, end);
    const mark = document.createElement('mark');
    mark.textContent = text.slice(from, to);
    parent.appendChild(mark);
    cursor = to;
  }
  if (cursor < end) parent.appendChild(document.createTextNode(text.slice(cursor, end)));
  if (end < text.length) parent.appendChild(document.createTextNode('…'));
}

/** Content snippet window: up to 24 chars before the first match, ~280 chars. */
export function appendFlatSnippet(parent: HTMLElement, text: string, queryLower: string): void {
  appendMatchWindow(parent, text, queryLower, SEARCH_SNIPPET_BEFORE, SEARCH_SNIPPET_CHARS);
}

/** Name path window: keeps the matched path position visible on long names. */
export function appendNamePath(parent: HTMLElement, text: string, queryLower: string): void {
  appendMatchWindow(parent, text, queryLower, SEARCH_NAME_BEFORE, SEARCH_NAME_CHARS);
}
