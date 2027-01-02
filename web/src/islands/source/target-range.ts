// Shared `#L<n>` / `#L<n>C<start>-<end>` parsing, geometry and overlay painting.
// Used by the small source view and both chunked source views.

import { DOM_SELECTORS, queryDom } from "../../contracts/dom";

/** Center ordinary line anchors; a soft-wrapped line taller than the viewport
 *  must align to its start instead, or its first row would scroll offscreen. */
export function scrollAnchorIntoView(anchor: HTMLElement): void {
  const card = queryDom<HTMLElement>(document, DOM_SELECTORS.contentCard);
  const viewport =
    card && getComputedStyle(card).overflowY === "auto"
      ? card.clientHeight
      : window.innerHeight;
  const block = anchor.getBoundingClientRect().height > viewport ? "start" : "center";
  anchor.scrollIntoView({ block });
}

export interface TargetRange {
  line: number;
  /** 0-based, end-exclusive char span inside the displayed physical line. */
  match: { start: number; end: number } | null;
}

interface TargetLine {
  text: string;
  start: number;
}

interface RowRect {
  top: number;
  bottom: number;
  left: number;
  right: number;
  height: number;
}

/** Parse `#L<n>` or `#L<n>C<start>-<end>` (1-based inclusive columns). */
export function parseTargetHash(hash: string): TargetRange | null {
  const parts = /^#L(\d+)(?:C(\d+)-(\d+))?$/.exec(hash);
  if (!parts) return null;
  const line = Number.parseInt(parts[1], 10);
  if (!Number.isFinite(line) || line < 1) return null;
  if (parts[2] === undefined || parts[3] === undefined) return { line, match: null };
  const start = Number.parseInt(parts[2], 10);
  const end = Number.parseInt(parts[3], 10);
  // Malformed or empty ranges fall back to plain line targeting; ranges past
  // the end of the line are clamped later and then fall back too.
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 1 || end < start) {
    return { line, match: null };
  }
  return { line, match: { start: start - 1, end } };
}

/** Highlight window for one-shot range targets (same 2400ms as document line targets). */
export const TARGET_HIGHLIGHT_MS = 2400;

interface ActiveRangeTarget {
  target: TargetRange;
  expiresAt: number;
  key: string;
}

let activeTarget: ActiveRangeTarget | null = null;

function locationKey(): string {
  return `${window.location.pathname}${window.location.search}`;
}

/** Drop the target fragment from the address bar without reloading or scrolling. */
function stripTargetHash(): void {
  window.history.replaceState(window.history.state, "", locationKey());
}

/** Active one-shot range target while its highlight window is still open. */
export function activeRangeTarget(): TargetRange | null {
  if (!activeTarget) return null;
  if (activeTarget.key !== locationKey() || Date.now() >= activeTarget.expiresAt) {
    activeTarget = null;
    return null;
  }
  return activeTarget.target;
}

/** Remaining highlight time for the active one-shot range target. */
export function activeRangeTargetRemaining(): number {
  const target = activeRangeTarget();
  if (!target || !activeTarget) return 0;
  return Math.max(0, activeTarget.expiresAt - Date.now());
}

/** Forget the one-shot range target (plain `#L<n>` or another non-range hash took over). */
export function clearActiveRangeTarget(): void {
  activeTarget = null;
}

/**
 * Drop a persistent plain `#L<n>` target: forget any one-shot range state and
 * strip the fragment with replaceState (no reload, scroll or new history entry).
 */
export function clearPlainLineTargetHash(): void {
  clearActiveRangeTarget();
  stripTargetHash();
}

/**
 * Consume a search/jump range `#L<n>C<start>-<end>` hash once: strip it from
 * the URL with replaceState and remember it for the highlight window. Plain
 * `#L<n>` targets keep their current persistent hash behaviour.
 */
export function consumeRangeTargetHash(): { target: TargetRange; remaining: number } | null {
  const target = parseTargetHash(window.location.hash);
  if (!target?.match) return null;
  stripTargetHash();
  activeTarget = { target, expiresAt: Date.now() + TARGET_HIGHLIGHT_MS, key: locationKey() };
  return { target, remaining: TARGET_HIGHLIGHT_MS };
}

export interface ResolvedLineTarget {
  target: TargetRange;
  /** True only for range targets that auto-clear and leave the URL clean. */
  transient: boolean;
  /** Milliseconds left until a transient highlight clears. */
  remaining: number;
}

/**
 * Resolve the line target for a mounted view. A range hash is consumed and
 * removed from the URL; a plain `#L<n>` hash stays; with no hash an unexpired
 * range target is reused so layout/format changes keep the highlight aligned.
 */
export function resolveLineTarget(): ResolvedLineTarget | null {
  const hash = window.location.hash;
  if (hash) {
    const parsed = parseTargetHash(hash);
    if (parsed?.match) {
      const consumed = consumeRangeTargetHash();
      return consumed ? { target: consumed.target, transient: true, remaining: consumed.remaining } : null;
    }
    clearActiveRangeTarget();
    return parsed ? { target: parsed, transient: false, remaining: 0 } : null;
  }
  const target = activeRangeTarget();
  return target ? { target, transient: true, remaining: activeRangeTargetRemaining() } : null;
}
export function targetViewport(): number {
  const card = queryDom<HTMLElement>(document, DOM_SELECTORS.contentCard);
  return card && getComputedStyle(card).overflowY === "auto"
    ? card.clientHeight
    : window.innerHeight || 800;
}

/** Row index (0-based within `code`'s text) → line text and its global char start. */
export function codeRow(code: HTMLElement, rowIndex: number): TargetLine | null {
  const lines = (code.textContent || "").split("\n");
  if (rowIndex < 0 || rowIndex >= lines.length) return null;
  let start = 0;
  for (let i = 0; i < rowIndex; i += 1) start += lines[i].length + 1;
  return { text: lines[rowIndex], start };
}

/** Client rects of a char range in `code`, merged into one box per visual row. */
function charRangeRects(code: HTMLElement, start: number, end: number): RowRect[] {
  if (end <= start) return [];
  const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
  let pos = 0;
  let startNode: Text | null = null;
  let startOffset = 0;
  let endNode: Text | null = null;
  let endOffset = 0;
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    const length = (node.nodeValue || "").length;
    if (!startNode && start >= pos && start <= pos + length) {
      startNode = node;
      startOffset = start - pos;
    }
    if (end >= pos && end <= pos + length) {
      endNode = node;
      endOffset = end - pos;
    }
    pos += length;
    if (startNode && endNode) break;
  }
  if (!startNode || !endNode) return [];
  const range = document.createRange();
  try {
    range.setStart(startNode, startOffset);
    range.setEnd(endNode, endOffset);
  } catch {
    return [];
  }
  const rows: RowRect[] = [];
  for (const rect of Array.from(range.getClientRects())) {
    if (rect.width <= 0 || rect.height <= 0) continue;
    const row = rows.find((candidate) => Math.abs(candidate.top - rect.top) <= 1);
    if (row) {
      row.top = Math.min(row.top, rect.top);
      row.bottom = Math.max(row.bottom, rect.bottom);
      row.left = Math.min(row.left, rect.left);
      row.right = Math.max(row.right, rect.right);
      row.height = Math.max(row.height, rect.height);
    } else {
      rows.push({
        top: rect.top,
        bottom: rect.bottom,
        left: rect.left,
        right: rect.right,
        height: rect.height,
      });
    }
  }
  return rows;
}

/** Context band width, matching the search snippet window (SNIPPET_CHARS). */
const TARGET_WINDOW_CHARS = 240;

interface RangeTargetResult {
  overlays: HTMLElement[];
  /** Client top of the first match row, for scrolling. */
  firstTop: number;
}

/**
 * Paint the bounded target for `#L<n>C<start>-<end>`: a full-width band over
 * the ~240-char context window plus yellow boxes on the exact match rows,
 * appended to `container` (`.source` or a chunk). Returns null when the range
 * lies outside the line so callers fall back to plain line targeting.
 */
export function appendRangeTarget(
  container: HTMLElement,
  code: HTMLElement,
  anchor: HTMLElement,
  row: TargetLine,
  match: { start: number; end: number },
): RangeTargetResult | null {
  const lineLength = row.text.length;
  const start = Math.max(0, Math.min(match.start, lineLength));
  const end = Math.max(0, Math.min(match.end, lineLength));
  if (start >= end) return null;
  let windowStart = Math.max(
    0,
    start + Math.floor((end - start) / 2) - Math.floor(TARGET_WINDOW_CHARS / 2),
  );
  if (windowStart + TARGET_WINDOW_CHARS > lineLength) {
    windowStart = Math.max(0, lineLength - TARGET_WINDOW_CHARS);
  }
  if (windowStart > start) windowStart = start;
  const windowEnd = Math.min(lineLength, Math.max(windowStart + TARGET_WINDOW_CHARS, end));
  const windowRects = charRangeRects(code, row.start + windowStart, row.start + windowEnd);
  const matchRects = charRangeRects(code, row.start + start, row.start + end);
  if (!windowRects.length || !matchRects.length) return null;
  const box = container.getBoundingClientRect();
  const overlays: HTMLElement[] = [];
  // Snap boxes to whole line boxes (the same 21px rows the gutter anchors use):
  // Range rects are glyph rows (~18px, slightly inset), which made the band
  // shorter than the line-number row. Every visual row is `lineHeight` tall
  // starting at the anchor's top, so the band covers the gutter row exactly and
  // no separate gutter target is needed (the band spans from the gutter edge).
  const anchorBox = anchor.getBoundingClientRect();
  const lineHeight =
    Number.parseFloat(getComputedStyle(code).lineHeight) || 21;
  const rowOf = (rect: RowRect): number =>
    Math.max(0, Math.round((rect.top - anchorBox.top) / lineHeight));
  const windowRows = windowRects.map(rowOf);
  const firstRow = Math.min(...windowRows);
  const lastRow = Math.max(...windowRows);
  const bandTop = anchorBox.top + firstRow * lineHeight;
  const band = document.createElement("div");
  band.className = "source-target-line";
  band.style.top = `${bandTop - box.top}px`;
  band.style.height = `${(lastRow - firstRow + 1) * lineHeight}px`;
  band.style.left = "0";
  band.style.right = "0";
  container.appendChild(band);
  overlays.push(band);
  const markRows = new Map<number, { left: number; right: number }>();
  for (const rect of matchRects) {
    const row = rowOf(rect);
    const current = markRows.get(row);
    if (current) {
      current.left = Math.min(current.left, rect.left);
      current.right = Math.max(current.right, rect.right);
    } else {
      markRows.set(row, { left: rect.left, right: rect.right });
    }
  }
  let firstTop = Number.POSITIVE_INFINITY;
  for (const [row, extent] of markRows) {
    const top = anchorBox.top + row * lineHeight;
    firstTop = Math.min(firstTop, top);
    const mark = document.createElement("div");
    mark.className = "source-target-match";
    mark.style.top = `${top - box.top}px`;
    mark.style.left = `${extent.left - box.left}px`;
    mark.style.width = `${extent.right - extent.left}px`;
    mark.style.height = `${lineHeight}px`;
    container.appendChild(mark);
    overlays.push(mark);
  }
  return { overlays, firstTop };
}

/** Scroll the first match row below the card header (or the page header on mobile). */
export function scrollMatchIntoView(top: number): void {
  const card = queryDom<HTMLElement>(document, DOM_SELECTORS.contentCard);
  if (card && getComputedStyle(card).overflowY === "auto") {
    const head = queryDom<HTMLElement>(card, DOM_SELECTORS.islandHead);
    const offset = (head ? head.offsetHeight : 0) + 88;
    card.scrollTop += Math.round(top - card.getBoundingClientRect().top - offset);
    return;
  }
  window.scrollTo({ top: Math.max(0, window.scrollY + top - 74) });
}
