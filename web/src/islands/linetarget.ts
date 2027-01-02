import type { IslandCleanup } from '../types';
import { attrSelector, DATA_ATTRS, DOM_SELECTORS, queryDom } from '../contracts/dom';
import { TARGET_HIGHLIGHT_MS } from './source/target-range';

interface SourceRange {
  start: number;
  end: number;
}

const SOURCEPOS = /^(\d+):\d+-(\d+):\d+$/;
const BLOCK_SELECTOR = 'p, h1, h2, h3, h4, h5, h6, ul, ol, li, blockquote, pre, table, thead, tbody, tr, td, th, hr, div';

function parseRange(value: string | undefined): SourceRange | null {
  if (!value) return null;
  const match = SOURCEPOS.exec(value);
  if (!match) return null;
  const start = Number.parseInt(match[1], 10);
  const end = Number.parseInt(match[2], 10);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 1) return null;
  return { start, end };
}

function addCodeLineAnchors(article: HTMLElement, created: HTMLElement[]): number {
  let added = 0;
  for (const pre of article.querySelectorAll<HTMLElement>('pre' + attrSelector(DATA_ATTRS.sourcepos))) {
    const code = pre.querySelector<HTMLElement>('code');
    if (!code || queryDom(code, DOM_SELECTORS.srcLine)) continue;
    const match = /^(\d+):(\d+)-/.exec(pre.getAttribute(DATA_ATTRS.sourcepos) || '');
    if (!match) continue;
    const startLine = Number.parseInt(match[1], 10);
    const startColumn = Number.parseInt(match[2], 10);
    const firstLine = startLine + (startColumn < 5 ? 1 : 0);
    const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
    const breaks: Array<{ node: Text; offset: number }> = [];
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      const text = node.nodeValue || '';
      for (let index = 0; index < text.length; index += 1) {
        if (text[index] === '\n') breaks.push({ node, offset: index });
      }
    }
    const anchor = (line: number): HTMLSpanElement => {
      const span = document.createElement('span');
      span.className = 'src-line';
      span.id = `L${line}`;
      created.push(span);
      return span;
    };
    if (code.firstChild) {
      code.insertBefore(anchor(firstLine), code.firstChild);
      added += 1;
    }
    const range = document.createRange();
    for (let index = breaks.length - 1; index >= 0; index -= 1) {
      const item = breaks[index];
      range.setStart(item.node, item.offset + 1);
      range.collapse(true);
      range.insertNode(anchor(firstLine + index + 1));
      added += 1;
    }
  }
  return added;
}

export function mountLineTarget(): IslandCleanup {
  const article = queryDom<HTMLElement>(document, DOM_SELECTORS.markdownBody);
  if (!article) return () => {};
  const root = article;
  const created: HTMLElement[] = [];
  let highlightTimer = 0;
  let lastAppliedHash = '';
  let scrollFrame = 0;
  let queued = 0;
  let observer: MutationObserver | null = null;
  let disposed = false;
  let activeTarget: { target: HTMLElement; scrollTarget: HTMLElement } | null = null;
  addCodeLineAnchors(article, created);

  function clearHighlight(): void {
    window.clearTimeout(highlightTimer);
    highlightTimer = 0;
    if (scrollFrame) {
      window.cancelAnimationFrame(scrollFrame);
      scrollFrame = 0;
    }
    activeTarget = null;
    root.querySelectorAll(DOM_SELECTORS.lineTarget).forEach((node) => node.classList.remove('line-target'));
  }

  /** Scroll the current line target below the sticky island head. */
  function scheduleScroll(): void {
    if (scrollFrame) window.cancelAnimationFrame(scrollFrame);
    scrollFrame = window.requestAnimationFrame(() => {
      scrollFrame = 0;
      if (disposed || !activeTarget) return;
      const { target, scrollTarget } = activeTarget;
      const card = target.closest<HTMLElement>(DOM_SELECTORS.contentCard);
      if (card && card.scrollHeight > card.clientHeight) {
        const head = queryDom<HTMLElement>(card, DOM_SELECTORS.islandHead);
        const offset = (head ? head.offsetHeight : 0) + 8;
        const delta = scrollTarget.getBoundingClientRect().top - card.getBoundingClientRect().top - offset;
        card.scrollTop += Math.round(delta);
        return;
      }
      scrollTarget.scrollIntoView({ block: 'start', behavior: 'auto' });
    });
  }

  /** Browser fragment scrolling can run after the first rAF; correct it after
   *  load/pageshow so a direct `#L<n>` open still lands clear of the sticky head. */
  function reposition(): void {
    if (!disposed && activeTarget) scheduleScroll();
  }

  function apply(): void {
    clearHighlight();
    lastAppliedHash = window.location.hash;
    const match = window.location.hash.match(/^#L(\d+)$/);
    if (!match) return;
    const line = Number.parseInt(match[1], 10);
    if (!Number.isFinite(line) || line < 1) return;

    let best: HTMLElement | null = null;
    let bestSpan = Number.POSITIVE_INFINITY;
    let next: { element: HTMLElement; start: number } | null = null;
    let previous: { element: HTMLElement; end: number } | null = null;

    for (const block of root.querySelectorAll<HTMLElement>(BLOCK_SELECTOR)) {
      if (!block.getAttribute(DATA_ATTRS.sourcepos)) continue;
      const range = parseRange(block.getAttribute(DATA_ATTRS.sourcepos) ?? undefined);
      if (!range) continue;
      if (line >= range.start && line <= range.end) {
        const span = range.end - range.start;
        if (span < bestSpan) {
          best = block;
          bestSpan = span;
        }
      } else if (range.start > line) {
        if (!next || range.start < next.start) next = { element: block, start: range.start };
      } else if (!previous || range.end > previous.end) {
        previous = { element: block, end: range.end };
      }
    }

    const target = best ?? next?.element ?? previous?.element;
    if (!target) return;
    const lineAnchor = document.getElementById(`L${line}`);
    const scrollTarget = lineAnchor && target.contains(lineAnchor) ? lineAnchor : target;
    target.classList.add('line-target');
    highlightTimer = window.setTimeout(() => target.classList.remove('line-target'), TARGET_HIGHLIGHT_MS);
    activeTarget = { target, scrollTarget };
    scheduleScroll();
  }

  apply();
  window.addEventListener('hashchange', apply);
  window.addEventListener('load', reposition);
  window.addEventListener('pageshow', reposition);
  if (typeof MutationObserver === 'function') {
    observer = new MutationObserver(() => {
      if (disposed || queued) return;
      queued = window.requestAnimationFrame(() => {
        queued = 0;
        if (disposed) return;
        const added = addCodeLineAnchors(article, created);
        if (added > 0 && window.location.hash.startsWith('#L') && window.location.hash !== lastAppliedHash) apply();
      });
    });
    observer.observe(article, { subtree: true, childList: true });
  }

  return () => {
    if (disposed) return;
    disposed = true;
    window.removeEventListener('hashchange', apply);
    window.removeEventListener('load', reposition);
    window.removeEventListener('pageshow', reposition);
    observer?.disconnect();
    observer = null;
    if (queued) {
      window.cancelAnimationFrame(queued);
      queued = 0;
    }
    clearHighlight();
    for (const node of created) node.remove();
    created.length = 0;
  };
}
