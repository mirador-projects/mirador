// Lazy, viewport-driven highlighting for chunked source views: one idle round
// per chunk and the shared chunk-highlighter used by the chunked source.

import { hasExplicitLanguage, languageOf, whenHljsReady } from "../../utils";
import { DATA_ATTRS, DATA_VALUES, DOM_SELECTORS, queryDom } from "../../contracts/dom";
import { highlightLarge, highlightMarkdownLines, markHighlighted } from "./highlight";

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

export function nearViewport(chunk: HTMLElement, chunkMargin: number): boolean {
  // The card becomes the scroll container only on desktop; recompute on each
  // call so crossing the 900px breakpoint does not leave a stale root.
  const current = queryDom<HTMLElement>(document, DOM_SELECTORS.contentCard);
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
  const card = queryDom<HTMLElement>(document, DOM_SELECTORS.contentCard);

  function highlightChunk(chunk: HTMLElement): void {
    chunk.removeAttribute(DATA_ATTRS.highlightQueued);
    if (disposed || chunk.getAttribute(DATA_ATTRS.highlightReady) === DATA_VALUES.toggle.on) return;
    if (!nearViewport(chunk, chunkMargin)) return;
    const code = queryDom<HTMLElement>(chunk, DOM_SELECTORS.codeBlock);
    if (!code || !hasExplicitLanguage(code)) {
      chunk.setAttribute(DATA_ATTRS.highlightReady, DATA_VALUES.toggle.on);
      return;
    }
    chunk.setAttribute(DATA_ATTRS.highlightReady, DATA_VALUES.toggle.on);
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
      chunk.getAttribute(DATA_ATTRS.highlightReady) === DATA_VALUES.toggle.on ||
      chunk.getAttribute(DATA_ATTRS.highlightQueued) === DATA_VALUES.toggle.on
    )
      return;
    const code = queryDom<HTMLElement>(chunk, DOM_SELECTORS.codeBlock);
    if (!code || !hasExplicitLanguage(code)) {
      chunk.setAttribute(DATA_ATTRS.highlightReady, DATA_VALUES.toggle.on);
      return;
    }
    if (code.textContent && code.textContent.length > maxHighlightChars) {
      chunk.setAttribute(DATA_ATTRS.highlightReady, DATA_VALUES.toggle.on);
      highlightLarge(code, () => disposed);
      return;
    }
    if (!window.hljs) return;
    chunk.setAttribute(DATA_ATTRS.highlightQueued, DATA_VALUES.toggle.on);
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
export function createChunkHighlighter(
  chunkMargin: number,
  maxHighlightChars: number,
): { ensure: (chunk: HTMLElement) => void; dispose: () => void } {
  const highlightQueue: HTMLElement[] = [];
  let highlightScheduled = false;
  let disposed = false;
  let cancelQueue: (() => void) | null = null;

  function highlightChunk(chunk: HTMLElement): void {
    chunk.removeAttribute(DATA_ATTRS.highlightQueued);
    if (disposed || chunk.getAttribute(DATA_ATTRS.highlightReady) === DATA_VALUES.toggle.on) return;
    if (!nearViewport(chunk, chunkMargin)) return;
    const code = queryDom<HTMLElement>(chunk, DOM_SELECTORS.codeBlock);
    if (!code || !hasExplicitLanguage(code)) {
      chunk.setAttribute(DATA_ATTRS.highlightReady, DATA_VALUES.toggle.on);
      return;
    }
    if (code.textContent && code.textContent.length > maxHighlightChars) {
      chunk.setAttribute(DATA_ATTRS.highlightReady, DATA_VALUES.toggle.on);
      highlightLarge(code, () => disposed);
      return;
    }
    if (!window.hljs) return;
    chunk.setAttribute(DATA_ATTRS.highlightReady, DATA_VALUES.toggle.on);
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
      chunk.getAttribute(DATA_ATTRS.highlightReady) === DATA_VALUES.toggle.on ||
      chunk.getAttribute(DATA_ATTRS.highlightQueued) === DATA_VALUES.toggle.on
    )
      return;
    const code = queryDom<HTMLElement>(chunk, DOM_SELECTORS.codeBlock);
    if (!code || !hasExplicitLanguage(code)) {
      chunk.setAttribute(DATA_ATTRS.highlightReady, DATA_VALUES.toggle.on);
      return;
    }
    if (code.textContent && code.textContent.length > maxHighlightChars) {
      chunk.setAttribute(DATA_ATTRS.highlightReady, DATA_VALUES.toggle.on);
      highlightLarge(code, () => disposed);
      return;
    }
    if (!window.hljs) return;
    chunk.setAttribute(DATA_ATTRS.highlightQueued, DATA_VALUES.toggle.on);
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
