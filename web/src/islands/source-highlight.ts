import { hasExplicitLanguage, languageOf, whenHljsReady } from "../utils";
import { highlightInWorker } from "../worker-highlight";
import type { IslandCleanup } from "../types";
import {
  HIGHLIGHTED_EVENT,
  SOURCE_FORMAT_CHANGE_EVENT,
} from "./island-events";

const layoutSyncHandlers = new Set<() => void>();

/**
 * Re-run mounted `#L` target overlays after soft-wrap relayout resized the
 * gutter anchors. Called explicitly by `source-softwrap.ts` instead of a
 * synthetic `hashchange` event so only the line-target overlays resync.
 */
export function syncSourceLineTargets(): void {
  for (const handler of Array.from(layoutSyncHandlers)) handler();
}

/** Center ordinary line anchors; a soft-wrapped line taller than the viewport
 *  must align to its start instead, or its first row would scroll offscreen. */
function scrollAnchorIntoView(anchor: HTMLElement): void {
  const card = document.querySelector<HTMLElement>(".content-card");
  const viewport =
    card && getComputedStyle(card).overflowY === "auto"
      ? card.clientHeight
      : window.innerHeight;
  const block = anchor.getBoundingClientRect().height > viewport ? "start" : "center";
  anchor.scrollIntoView({ block });
}

function markHighlighted(code: HTMLElement): void {
  code.dispatchEvent(new CustomEvent(HIGHLIGHTED_EVENT, { bubbles: true }));
}

function highlightLarge(code: HTMLElement, cancelled?: () => boolean): void {
  if (!hasExplicitLanguage(code)) {
    code.dataset.highlightSkipped = "1";
    return;
  }
  const language = languageOf(code);
  void highlightInWorker(code.textContent || "", language).then((html) => {
    if (cancelled?.() || !code.isConnected) return;
    if (html == null) {
      code.dataset.highlightSkipped = "1";
      return;
    }
    code.innerHTML = html;
    code.classList.add("hljs");
    markHighlighted(code);
  });
}

/**
 * Markdown 的 `_` 会让 highlight.js 把强调配到很远的位置，单个 span 跨几十行，
 * 后面的 `**加粗**` 也会被吞掉。Markdown 源码按行着色，强调不会跨行。
 */
function highlightMarkdownLines(code: HTMLElement): boolean {
  if (!window.hljs) return false;
  const lines = (code.textContent || "").split("\n");
  code.innerHTML = lines
    .map(
      (line) =>
        window.hljs!.highlight(line, {
          language: "markdown",
          ignoreIllegals: true,
        }).value,
    )
    .join("\n");
  code.classList.add("hljs");
  markHighlighted(code);
  return true;
}

interface TargetRange {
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
function parseTargetHash(hash: string): TargetRange | null {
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

function targetViewport(): number {
  const card = document.querySelector<HTMLElement>(".content-card");
  return card && getComputedStyle(card).overflowY === "auto"
    ? card.clientHeight
    : window.innerHeight || 800;
}

/** Row index (0-based within `code`'s text) → line text and its global char start. */
function codeRow(code: HTMLElement, rowIndex: number): TargetLine | null {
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
function appendRangeTarget(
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
function scrollMatchIntoView(top: number): void {
  const card = document.querySelector<HTMLElement>(".content-card");
  if (card && getComputedStyle(card).overflowY === "auto") {
    const head = card.querySelector<HTMLElement>(".island-head");
    const offset = (head ? head.offsetHeight : 0) + 88;
    card.scrollTop += Math.round(top - card.getBoundingClientRect().top - offset);
    return;
  }
  window.scrollTo({ top: Math.max(0, window.scrollY + top - 74) });
}

export function mountSmallLineTarget(source: HTMLElement): IslandCleanup {
  let anchor: HTMLElement | null = null;
  let anchorMark: "target" | "target-start" | null = null;
  let overlays: HTMLElement[] = [];
  let frame = 0;
  let disposed = false;

  function activeRoot(): HTMLElement {
    return (
      document.querySelector<HTMLElement>(".source-wrap:not([hidden])") ||
      source
    );
  }

  function clear(): void {
    if (frame) {
      window.cancelAnimationFrame(frame);
      frame = 0;
    }
    if (anchor && anchorMark) anchor.classList.remove(anchorMark);
    anchor = null;
    anchorMark = null;
    for (const overlay of overlays) overlay.parentNode?.removeChild(overlay);
    overlays = [];
  }

  function mark(next: HTMLElement, cls: "target" | "target-start"): void {
    next.classList.add(cls);
    anchor = next;
    anchorMark = cls;
  }

  function apply(): void {
    clear();
    const target = parseTargetHash(window.location.hash);
    if (!target) return;
    const root = activeRoot();
    const next = root.querySelector<HTMLElement>(`#L${target.line}`);
    const lines = root.querySelector<HTMLElement>(".source");
    const gutter = root.querySelector<HTMLElement>(".gutter");
    const code = root.querySelector<HTMLElement>(".source .code code");
    if (!next || !lines || !gutter || !code) return;
    const anchorBox = next.getBoundingClientRect();
    const sourceBox = lines.getBoundingClientRect();
    let firstTop: number | null = null;
    if (target.match) {
      const row = codeRow(code, target.line - 1);
      const result = row ? appendRangeTarget(lines, code, next, row, target.match) : null;
      if (result) {
        overlays = result.overlays;
        firstTop = result.firstTop;
      }
    }
    if (firstTop === null) {
      // Plain #L<n> (or an unusable range): full line target. A soft-wrapped
      // line taller than two viewports only marks the line number's first row.
      if (anchorBox.height > targetViewport() * 2) {
        mark(next, "target-start");
      } else {
        const lineOverlay = document.createElement("div");
        lineOverlay.className = "source-target-line";
        lineOverlay.style.top = `${anchorBox.top - sourceBox.top}px`;
        lineOverlay.style.height = `${anchorBox.height}px`;
        lineOverlay.style.left = `${gutter.offsetWidth}px`;
        lineOverlay.style.right = "0";
        lines.appendChild(lineOverlay);
        overlays.push(lineOverlay);
        mark(next, "target");
      }
    }
    frame = window.requestAnimationFrame(() => {
      frame = 0;
      if (disposed) return;
      if (firstTop !== null) scrollMatchIntoView(firstTop);
      else scrollAnchorIntoView(next);
    });
  }

  apply();
  window.addEventListener("hashchange", apply);
  document.addEventListener(SOURCE_FORMAT_CHANGE_EVENT, apply);
  layoutSyncHandlers.add(apply);
  let cleaned = false;
  return () => {
    if (cleaned) return;
    cleaned = true;
    disposed = true;
    window.removeEventListener("hashchange", apply);
    document.removeEventListener(SOURCE_FORMAT_CHANGE_EVENT, apply);
    layoutSyncHandlers.delete(apply);
    clear();
  };
}

export function highlightSmallSource(
  source: HTMLElement,
  maxHighlightChars: number,
  cancelled?: () => boolean,
): void {
  const code = source.querySelector<HTMLElement>(".source .code code");
  if (!code || !hasExplicitLanguage(code)) return;
  if (code.textContent && code.textContent.length > maxHighlightChars) {
    highlightLarge(code, cancelled);
    return;
  }
  if (!window.hljs) return;
  if (languageOf(code) === "markdown" && highlightMarkdownLines(code)) return;
  try {
    window.hljs.highlightElement(code);
  } catch {
    // keep plain text
  }
  markHighlighted(code);
}

export function highlightFormatted(code: HTMLElement): void {
  if (!hasExplicitLanguage(code)) return;
  if (!window.hljs) return;
  try {
    if (languageOf(code) === "markdown") {
      const lines = (code.textContent || "").split("\n");
      code.innerHTML = lines
        .map(
          (line) =>
            window.hljs!.highlight(line, {
              language: "markdown",
              ignoreIllegals: true,
            }).value,
        )
        .join("\n");
      code.classList.add("hljs");
    } else {
      window.hljs.highlightElement(code);
    }
  } catch {
    // keep plain text
  }
  markHighlighted(code);
}

type IdleWindow = Window & {
  requestIdleCallback?: (
    callback: () => void,
    options?: { timeout: number },
  ) => number;
  cancelIdleCallback?: (id: number) => void;
};

/** Run after idle (or a short timeout); the returned function cancels it. */
function scheduleIdle(
  run: () => void,
  timeout: number,
  fallback: number,
): () => void {
  const idle = (window as IdleWindow).requestIdleCallback;
  if (idle) {
    const id = idle(run, { timeout });
    return () => (window as IdleWindow).cancelIdleCallback?.(id);
  }
  const id = window.setTimeout(run, fallback);
  return () => window.clearTimeout(id);
}

function nearViewport(chunk: HTMLElement, chunkMargin: number): boolean {
  // The card becomes the scroll container only on desktop; recompute on each
  // call so crossing the 900px breakpoint does not leave a stale root.
  const current = document.querySelector<HTMLElement>(".content-card");
  const box =
    current && getComputedStyle(current).overflowY === "auto"
      ? current.getBoundingClientRect()
      : { top: 0, bottom: window.innerHeight || 800 };
  const rect = chunk.getBoundingClientRect();
  return !(
    rect.bottom < box.top - chunkMargin ||
    rect.top > box.bottom + chunkMargin
  );
}

export function lazyHighlightChunks(
  container: HTMLElement,
  chunks: HTMLElement[],
  chunkMargin: number,
  maxHighlightChars: number,
): () => void {
  const queue: HTMLElement[] = [];
  let scheduled = false;
  let disposed = false;
  let cancelQueue: (() => void) | null = null;
  let enhanceTimer = 0;
  let scheduledEnhance = false;
  const card = document.querySelector<HTMLElement>(".content-card");

  function highlightChunk(chunk: HTMLElement): void {
    delete chunk.dataset.highlightQueued;
    if (disposed || chunk.dataset.highlightReady === "1") return;
    if (!nearViewport(chunk, chunkMargin)) return;
    const code = chunk.querySelector<HTMLElement>(".code code");
    if (!code || !hasExplicitLanguage(code)) {
      chunk.dataset.highlightReady = "1";
      return;
    }
    chunk.dataset.highlightReady = "1";
    if (code.textContent && code.textContent.length > maxHighlightChars) {
      highlightLarge(code, () => disposed);
      return;
    }
    if (!window.hljs) return;
    if (languageOf(code) === "markdown" && highlightMarkdownLines(code)) return;
    try {
      window.hljs.highlightElement(code);
    } catch {
      // keep plain text
    }
    markHighlighted(code);
  }

  function scheduleHighlight(): void {
    if (disposed || scheduled) return;
    scheduled = true;
    const run = (): void => {
      scheduled = false;
      cancelQueue = null;
      if (disposed) return;
      const chunk = queue.shift();
      if (!chunk) return;
      highlightChunk(chunk);
      if (queue.length > 0) scheduleHighlight();
    };
    cancelQueue = scheduleIdle(run, 250, 16);
  }

  function ensureHighlight(chunk: HTMLElement): void {
    if (
      disposed ||
      chunk.dataset.highlightReady === "1" ||
      chunk.dataset.highlightQueued === "1"
    )
      return;
    const code = chunk.querySelector<HTMLElement>(".code code");
    if (!code || !hasExplicitLanguage(code)) {
      chunk.dataset.highlightReady = "1";
      return;
    }
    if (code.textContent && code.textContent.length > maxHighlightChars) {
      chunk.dataset.highlightReady = "1";
      highlightLarge(code, () => disposed);
      return;
    }
    if (!window.hljs) return;
    chunk.dataset.highlightQueued = "1";
    queue.push(chunk);
    scheduleHighlight();
  }

  function enhanceVisible(): void {
    if (disposed) return;
    chunks.forEach((chunk) => {
      if (nearViewport(chunk, chunkMargin)) ensureHighlight(chunk);
    });
  }

  function scheduleEnhance(): void {
    if (disposed || scheduledEnhance) return;
    scheduledEnhance = true;
    enhanceTimer = window.setTimeout(() => {
      enhanceTimer = 0;
      scheduledEnhance = false;
      enhanceVisible();
      if (!window.hljs)
        whenHljsReady(() => {
          if (disposed) return;
          enhanceVisible();
          scheduleHighlight();
        });
    }, 80);
  }

  window.addEventListener("scroll", scheduleEnhance, { passive: true });
  card?.addEventListener("scroll", scheduleEnhance, { passive: true });
  window.addEventListener("resize", scheduleEnhance);
  container.addEventListener("scroll", scheduleEnhance, { passive: true });
  enhanceVisible();
  if (!window.hljs) {
    whenHljsReady(() => {
      if (disposed) return;
      enhanceVisible();
    });
  }
  return () => {
    disposed = true;
    queue.length = 0;
    cancelQueue?.();
    cancelQueue = null;
    window.clearTimeout(enhanceTimer);
    enhanceTimer = 0;
    window.removeEventListener("scroll", scheduleEnhance);
    card?.removeEventListener("scroll", scheduleEnhance);
    window.removeEventListener("resize", scheduleEnhance);
    container.removeEventListener("scroll", scheduleEnhance);
  };
}

/** Progressive gutter + highlight handling for a chunked source page. */
function createChunkHighlighter(
  chunkMargin: number,
  maxHighlightChars: number,
): { ensure: (chunk: HTMLElement) => void; dispose: () => void } {
  const highlightQueue: HTMLElement[] = [];
  let highlightScheduled = false;
  let disposed = false;
  let cancelQueue: (() => void) | null = null;

  function highlightChunk(chunk: HTMLElement): void {
    delete chunk.dataset.highlightQueued;
    if (disposed || chunk.dataset.highlightReady === "1") return;
    if (!nearViewport(chunk, chunkMargin)) return;
    const code = chunk.querySelector<HTMLElement>(".code code");
    if (!code || !hasExplicitLanguage(code)) {
      chunk.dataset.highlightReady = "1";
      return;
    }
    if (code.textContent && code.textContent.length > maxHighlightChars) {
      chunk.dataset.highlightReady = "1";
      highlightLarge(code, () => disposed);
      return;
    }
    if (!window.hljs) return;
    chunk.dataset.highlightReady = "1";
    if (languageOf(code) === "markdown" && highlightMarkdownLines(code)) return;
    try {
      window.hljs.highlightElement(code);
    } catch {
      // keep plain text
    }
    markHighlighted(code);
  }

  function scheduleHighlight(): void {
    if (disposed || highlightScheduled) return;
    highlightScheduled = true;
    const run = (): void => {
      highlightScheduled = false;
      cancelQueue = null;
      if (disposed) return;
      const chunk = highlightQueue.shift();
      if (!chunk) return;
      highlightChunk(chunk);
      if (highlightQueue.length > 0) scheduleHighlight();
    };
    cancelQueue = scheduleIdle(run, 250, 16);
  }

  function ensure(chunk: HTMLElement): void {
    if (
      disposed ||
      chunk.dataset.highlightReady === "1" ||
      chunk.dataset.highlightQueued === "1"
    )
      return;
    const code = chunk.querySelector<HTMLElement>(".code code");
    if (!code || !hasExplicitLanguage(code)) {
      chunk.dataset.highlightReady = "1";
      return;
    }
    if (code.textContent && code.textContent.length > maxHighlightChars) {
      chunk.dataset.highlightReady = "1";
      highlightLarge(code, () => disposed);
      return;
    }
    if (!window.hljs) return;
    chunk.dataset.highlightQueued = "1";
    highlightQueue.push(chunk);
    scheduleHighlight();
  }

  return {
    ensure,
    dispose: () => {
      disposed = true;
      highlightQueue.length = 0;
      cancelQueue?.();
      cancelQueue = null;
    },
  };
}

function chunkStart(chunk: HTMLElement): number {
  return Number.parseInt(chunk.getAttribute("data-start") || "1", 10) || 1;
}

function ensureChunkGutter(chunk: HTMLElement): void {
  if (chunk.dataset.gutterReady === "1") return;
  const start = chunkStart(chunk);
  const rows =
    Number.parseInt(chunk.getAttribute("data-rows") || "0", 10) || 0;
  const gutter = chunk.querySelector<HTMLElement>(".gutter");
  if (!gutter || !rows) return;
  const fragment = document.createDocumentFragment();
  for (let i = 0; i < rows; i += 1) {
    const line = start + i;
    const anchor = document.createElement("a");
    anchor.id = `L${line}`;
    anchor.href = `#L${line}`;
    anchor.textContent = String(line);
    fragment.appendChild(anchor);
  }
  if (typeof gutter.replaceChildren === "function") {
    gutter.replaceChildren(fragment);
  } else {
    gutter.textContent = "";
    gutter.appendChild(fragment);
  }
  chunk.dataset.gutterReady = "1";
}

/** Chunked source page: lazy gutters, highlights and #L target overlay. */
export function mountChunkedSource(
  wrap: HTMLElement,
  card: HTMLElement | null,
  chunkMargin: number,
  maxHighlightChars: number,
): IslandCleanup {
  const chunks = Array.from(
    wrap.querySelectorAll<HTMLElement>(".source-chunk"),
  );
  if (!chunks.length) return () => {};
  const chunkSize =
    Number.parseInt(wrap.getAttribute("data-chunk-lines") || "500", 10) || 500;
  const total =
    Number.parseInt(wrap.getAttribute("data-source-lines") || "0", 10) || 0;
  let disposed = false;
  let targetAnchor: HTMLElement | null = null;
  let targetAnchorMark: "target" | "target-start" | null = null;
  let targetOverlays: HTMLElement[] = [];
  let scrollFrame = 0;
  let enhanceTimer = 0;
  let scheduled = false;
  const highlighter = createChunkHighlighter(chunkMargin, maxHighlightChars);

  function clearTarget(): void {
    if (scrollFrame) {
      window.cancelAnimationFrame(scrollFrame);
      scrollFrame = 0;
    }
    if (targetAnchor && targetAnchorMark) targetAnchor.classList.remove(targetAnchorMark);
    targetAnchor = null;
    targetAnchorMark = null;
    for (const overlay of targetOverlays) overlay.parentNode?.removeChild(overlay);
    targetOverlays = [];
  }

  function goHash(): void {
    if (disposed) return;
    const target = parseTargetHash(window.location.hash);
    if (!target) {
      clearTarget();
      return;
    }
    const line = target.line;
    const chunk = chunks[Math.floor((line - 1) / chunkSize)];
    if (!chunk || (total && line > total)) {
      clearTarget();
      return;
    }
    clearTarget();
    ensureChunkGutter(chunk);
    const anchor = document.getElementById(`L${line}`);
    if (!anchor) return;
    const rows =
      Number.parseInt(chunk.getAttribute("data-rows") || "0", 10) || 0;
    const offset = line - chunkStart(chunk);
    const code = chunk.querySelector<HTMLElement>(".code code");
    let firstTop: number | null = null;
    if (target.match && code) {
      const row = codeRow(code, offset);
      const result = row ? appendRangeTarget(chunk, code, anchor, row, target.match) : null;
      if (result) {
        targetOverlays = result.overlays;
        firstTop = result.firstTop;
      }
    }
    if (firstTop === null) {
      const anchorBox = anchor.getBoundingClientRect();
      if (anchorBox.height > targetViewport() * 2) {
        anchor.classList.add("target-start");
        targetAnchor = anchor;
        targetAnchorMark = "target-start";
      } else {
        if (offset >= 0 && offset < rows) {
          const overlay = document.createElement("div");
          overlay.className = "source-target-line";
          const chunkBox = chunk.getBoundingClientRect();
          overlay.style.top = `${anchorBox.top - chunkBox.top}px`;
          overlay.style.height = `${anchorBox.height}px`;
          chunk.appendChild(overlay);
          targetOverlays.push(overlay);
        }
        anchor.classList.add("target");
        targetAnchor = anchor;
        targetAnchorMark = "target";
      }
    }
    scrollFrame = window.requestAnimationFrame(() => {
      scrollFrame = 0;
      if (disposed) return;
      if (firstTop !== null) scrollMatchIntoView(firstTop);
      else scrollAnchorIntoView(anchor);
    });
  }

  function enhanceVisible(): void {
    if (disposed) return;
    chunks.forEach((chunk) => {
      if (!nearViewport(chunk, chunkMargin)) return;
      ensureChunkGutter(chunk);
      highlighter.ensure(chunk);
    });
  }

  function scheduleEnhance(): void {
    if (disposed || scheduled) return;
    scheduled = true;
    enhanceTimer = window.setTimeout(() => {
      enhanceTimer = 0;
      scheduled = false;
      enhanceVisible();
    }, 80);
  }

  window.addEventListener("scroll", scheduleEnhance, { passive: true });
  card?.addEventListener("scroll", scheduleEnhance, { passive: true });
  window.addEventListener("resize", scheduleEnhance);
  enhanceVisible();
  if (!window.hljs) {
    whenHljsReady(() => {
      if (!disposed) enhanceVisible();
    });
  }
  window.addEventListener("hashchange", goHash);
  layoutSyncHandlers.add(goHash);
  if (window.location.hash) goHash();

  let cleaned = false;
  return () => {
    if (cleaned) return;
    cleaned = true;
    disposed = true;
    highlighter.dispose();
    window.clearTimeout(enhanceTimer);
    enhanceTimer = 0;
    window.removeEventListener("scroll", scheduleEnhance);
    card?.removeEventListener("scroll", scheduleEnhance);
    window.removeEventListener("resize", scheduleEnhance);
    window.removeEventListener("hashchange", goHash);
    layoutSyncHandlers.delete(goHash);
    clearTarget();
  };
}
