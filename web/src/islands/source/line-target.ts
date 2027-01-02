// Small (non-chunked) source view: `#L` target overlay, layout resync and
// scroll-to-anchor. Chunked views live in `chunked.ts`.

import { SOURCE_FORMAT_CHANGE_EVENT } from "../../contracts/island-events";
import { DOM_SELECTORS } from "../../contracts/dom";
import type { IslandCleanup } from "../../types";
import {
  appendRangeTarget,
  codeRow,
  resolveLineTarget,
  scrollAnchorIntoView,
  scrollMatchIntoView,
  targetViewport,
} from "./target-range";

const layoutSyncHandlers = new Set<() => void>();

/**
 * Re-run mounted `#L` target overlays after soft-wrap relayout resized the
 * gutter line numbers. Called explicitly by `source-softwrap.ts` instead of a
 * synthetic `hashchange` event so only the line-target overlays resync.
 */
/** Register a layout-sync handler (for example a chunked target); returns its unregister. */
export function registerLayoutSync(handler: () => void): () => void {
  layoutSyncHandlers.add(handler);
  return () => layoutSyncHandlers.delete(handler);
}

export function syncSourceLineTargets(): void {
  for (const handler of Array.from(layoutSyncHandlers)) handler();
}

export function mountSmallLineTarget(source: HTMLElement): IslandCleanup {
  let anchor: HTMLElement | null = null;
  let anchorMark: "target" | "target-start" | null = null;
  let overlays: HTMLElement[] = [];
  let frame = 0;
  let clearTimer = 0;
  let disposed = false;

  function activeRoot(): HTMLElement {
    return (
      document.querySelector<HTMLElement>(DOM_SELECTORS.sourceWrapVisible) ||
      source
    );
  }

  function clear(): void {
    if (clearTimer) {
      window.clearTimeout(clearTimer);
      clearTimer = 0;
    }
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
    const resolved = resolveLineTarget();
    if (!resolved) return;
    const target = resolved.target;
    const root = activeRoot();
    const next = root.querySelector<HTMLElement>(`#L${target.line}`);
    const lines = root.querySelector<HTMLElement>(DOM_SELECTORS.source);
    const gutter = root.querySelector<HTMLElement>(DOM_SELECTORS.gutter);
    const code = root.querySelector<HTMLElement>(DOM_SELECTORS.sourceCode);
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
    if (resolved.transient) {
      clearTimer = window.setTimeout(() => {
        clearTimer = 0;
        clear();
      }, resolved.remaining);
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
