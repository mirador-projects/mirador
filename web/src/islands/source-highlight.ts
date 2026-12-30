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

export function mountSmallLineTarget(source: HTMLElement): IslandCleanup {
  let anchor: HTMLElement | null = null;
  let overlay: HTMLElement | null = null;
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
    anchor?.classList.remove("target");
    anchor = null;
    overlay?.parentNode?.removeChild(overlay);
    overlay = null;
  }

  function apply(): void {
    clear();
    const match = window.location.hash.match(/^#L(\d+)$/);
    if (!match) return;
    const line = Number.parseInt(match[1], 10);
    if (!Number.isFinite(line) || line < 1) return;
    const root = activeRoot();
    const next = root.querySelector<HTMLElement>(`#L${line}`);
    const lines = root.querySelector<HTMLElement>(".source");
    const gutter = root.querySelector<HTMLElement>(".gutter");
    if (!next || !lines || !gutter) return;
    const lineOverlay = document.createElement("div");
    lineOverlay.className = "source-target-line";
    const sourceBox = lines.getBoundingClientRect();
    const anchorBox = next.getBoundingClientRect();
    lineOverlay.style.top = `${anchorBox.top - sourceBox.top}px`;
    lineOverlay.style.height = `${anchorBox.height}px`;
    lineOverlay.style.left = `${gutter.offsetWidth}px`;
    lineOverlay.style.right = "0";
    lines.appendChild(lineOverlay);
    next.classList.add("target");
    anchor = next;
    overlay = lineOverlay;
    frame = window.requestAnimationFrame(() => {
      frame = 0;
      if (!disposed) scrollAnchorIntoView(next);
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
  let targetOverlay: HTMLElement | null = null;
  let scrollFrame = 0;
  let enhanceTimer = 0;
  let scheduled = false;
  const highlighter = createChunkHighlighter(chunkMargin, maxHighlightChars);

  function clearTarget(): void {
    if (scrollFrame) {
      window.cancelAnimationFrame(scrollFrame);
      scrollFrame = 0;
    }
    targetAnchor?.classList.remove("target");
    targetAnchor = null;
    targetOverlay?.parentNode?.removeChild(targetOverlay);
    targetOverlay = null;
  }

  function goHash(): void {
    if (disposed) return;
    const match = window.location.hash.match(/^#L(\d+)$/);
    if (!match) {
      clearTarget();
      return;
    }
    const line = Number.parseInt(match[1], 10);
    const chunk = line > 0 ? chunks[Math.floor((line - 1) / chunkSize)] : null;
    if (!line || (total && line > total) || !chunk) {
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
    if (offset >= 0 && offset < rows) {
      const overlay = document.createElement("div");
      overlay.className = "source-target-line";
      const chunkBox = chunk.getBoundingClientRect();
      const anchorBox = anchor.getBoundingClientRect();
      overlay.style.top = `${anchorBox.top - chunkBox.top}px`;
      overlay.style.height = `${anchorBox.height}px`;
      chunk.appendChild(overlay);
      targetOverlay = overlay;
    }
    anchor.classList.add("target");
    targetAnchor = anchor;
    scrollFrame = window.requestAnimationFrame(() => {
      scrollFrame = 0;
      if (!disposed) scrollAnchorIntoView(anchor);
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
