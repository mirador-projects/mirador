// Chunked source views: lazy gutter anchors, chunk highlighting and `#L`
// target overlays for server-chunked source and the large formatted view.

import type { IslandCleanup } from "../../types";
import { SOURCE_FORMAT_CHANGE_EVENT } from "../../contracts/island-events";
import { whenHljsReady } from "../../utils";
import { DATA_ATTRS, DATA_VALUES, DOM_SELECTORS, queryDom, queryDomAll } from "../../contracts/dom";
import { createChunkHighlighter, nearViewport } from "./lazy-highlight";
import { registerLayoutSync } from "./line-target";
import {
  appendRangeTarget,
  codeRow,
  resolveLineTarget,
  scrollAnchorIntoView,
  scrollMatchIntoView,
  targetViewport,
} from "./target-range";

function chunkStart(chunk: HTMLElement): number {
  return Number.parseInt(chunk.getAttribute(DATA_ATTRS.sourceStart) || "1", 10) || 1;
}

function ensureChunkGutter(chunk: HTMLElement): void {
  if (chunk.getAttribute(DATA_ATTRS.gutterReady) === DATA_VALUES.toggle.on) return;
  const start = chunkStart(chunk);
  const rows =
    Number.parseInt(chunk.getAttribute(DATA_ATTRS.sourceRows) || "0", 10) || 0;
  const gutter = queryDom<HTMLElement>(chunk, ".gutter");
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
  chunk.setAttribute(DATA_ATTRS.gutterReady, DATA_VALUES.toggle.on);
}

/**
 * Shared target controller for chunked views (server chunks and the large
 * formatted view): resolves plain `#L<n>` targets and one-shot search range
 * targets, paints overlays, scrolls and clears range highlights after 2400ms.
 */
function createChunkLineTarget(
  wrap: HTMLElement,
  getChunks: () => HTMLElement[],
  chunkSize: number,
  total: number,
): { apply: () => void; clear: () => void } {
  let targetAnchor: HTMLElement | null = null;
  let targetAnchorMark: "target" | "target-start" | null = null;
  let targetOverlays: HTMLElement[] = [];
  let scrollFrame = 0;
  let clearTimer = 0;

  function clear(): void {
    if (clearTimer) {
      window.clearTimeout(clearTimer);
      clearTimer = 0;
    }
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

  function apply(): void {
    if (wrap.hidden || !wrap.isConnected) return;
    clear();
    const resolved = resolveLineTarget();
    if (!resolved) return;
    const target = resolved.target;
    const chunks = getChunks();
    const line = target.line;
    const chunk = chunks[Math.floor((line - 1) / chunkSize)];
    if (!chunk || (total && line > total)) return;
    ensureChunkGutter(chunk);
    const anchor = document.getElementById(`L${line}`);
    if (!anchor) return;
    const rows = Number.parseInt(chunk.getAttribute(DATA_ATTRS.sourceRows) || "0", 10) || 0;
    const offset = line - chunkStart(chunk);
    const code = queryDom<HTMLElement>(chunk, DOM_SELECTORS.codeBlock);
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
    if (resolved.transient) {
      clearTimer = window.setTimeout(() => {
        clearTimer = 0;
        clear();
      }, resolved.remaining);
    }
    scrollFrame = window.requestAnimationFrame(() => {
      scrollFrame = 0;
      if (!wrap.isConnected) return;
      if (firstTop !== null) scrollMatchIntoView(firstTop);
      else scrollAnchorIntoView(anchor);
    });
  }

  return { apply, clear };
}

/**
 * Target overlay for a chunked view whose chunks already exist (for example
 * the large formatted view): resolves `#L<n>` / `#L<n>C<start>-<end>`, lazily
 * materializes the target chunk gutter anchors and scrolls to the line.
 */
export function mountChunkedLineTarget(wrap: HTMLElement): IslandCleanup {
  let disposed = false;
  const chunkSize =
    Number.parseInt(wrap.getAttribute(DATA_ATTRS.chunkLines) || "500", 10) || 500;
  const total = Number.parseInt(wrap.getAttribute(DATA_ATTRS.sourceLines) || "0", 10) || 0;
  const target = createChunkLineTarget(
    wrap,
    () => Array.from(queryDomAll<HTMLElement>(wrap, DOM_SELECTORS.sourceChunk)),
    chunkSize,
    total,
  );
  const goHash = (): void => {
    if (!disposed) target.apply();
  };

  window.addEventListener("hashchange", goHash);
  const unregisterLayout = registerLayoutSync(goHash);
  // Apply on mount even without a hash so a one-shot range target that was
  // stripped on the original view can be re-drawn on the formatted view.
  goHash();

  let cleaned = false;
  return () => {
    if (cleaned) return;
    cleaned = true;
    disposed = true;
    window.removeEventListener("hashchange", goHash);
    unregisterLayout();
    target.clear();
  };
}
/** Chunked source page: lazy gutters, highlights and #L target overlay. */
export function mountChunkedSource(
  wrap: HTMLElement,
  card: HTMLElement | null,
  chunkMargin: number,
  maxHighlightChars: number,
): IslandCleanup {
  const chunks = Array.from(
    queryDomAll<HTMLElement>(wrap, DOM_SELECTORS.sourceChunk),
  );
  if (!chunks.length) return () => {};
  const chunkSize =
    Number.parseInt(wrap.getAttribute(DATA_ATTRS.chunkLines) || "500", 10) || 500;
  const total =
    Number.parseInt(wrap.getAttribute(DATA_ATTRS.sourceLines) || "0", 10) || 0;
  let disposed = false;
  let enhanceTimer = 0;
  let scheduled = false;
  const highlighter = createChunkHighlighter(chunkMargin, maxHighlightChars);
  const target = createChunkLineTarget(wrap, () => chunks, chunkSize, total);
  const goHash = (): void => target.apply();
  function enhanceVisible(): void {
    if (disposed || wrap.hidden) return;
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
  document.addEventListener(SOURCE_FORMAT_CHANGE_EVENT, goHash);
  const unregisterLayout = registerLayoutSync(goHash);
  goHash();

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
    document.removeEventListener(SOURCE_FORMAT_CHANGE_EVENT, goHash);
    unregisterLayout();
    target.clear();
  };
}
