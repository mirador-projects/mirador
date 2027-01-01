import { copyWithFeedback } from '../copy-feedback';
import { showToast } from '../utils';
import { saveReturnTarget } from '../return-position';
import type { IslandCleanup } from '../types';
import { HIGHLIGHTED_EVENT, SOURCE_FORMAT_CHANGE_EVENT } from '../contracts/island-events';
import { DATA_ATTRS, DOM_SELECTORS, queryDom, queryDomAll } from '../contracts/dom';

/**
 * File tools in the island head: copy the whole file to the clipboard and
 * search inside the rendered document (count, previous/next, Esc to close).
 */

function contentRoot(): HTMLElement | null {
  return (
    queryDom<HTMLElement>(document, DOM_SELECTORS.markdownBody)
    || queryDom<HTMLElement>(document, `${DOM_SELECTORS.sourceWrap}:not([hidden])`)
    || queryDom<HTMLElement>(document, DOM_SELECTORS.sourceWrap)
  );
}

function ignoredNode(node: Text): boolean {
  const el = node.parentElement;
  if (!el) return true;
  return !!el.closest(
    [
      DOM_SELECTORS.gutter,
      DOM_SELECTORS.codeBar,
      DOM_SELECTORS.copyButton,
      DOM_SELECTORS.findPanel,
      DOM_SELECTORS.srOnly,
      'script',
      'style',
    ].join(', '),
  );
}

function clearMarks(root: HTMLElement): void {
  // Replace all marks first and normalize each affected parent once: calling
  // normalize() per mark is quadratic on a large single text node.
  const parents = new Set<Node>();
  for (const mark of Array.from(root.querySelectorAll(DOM_SELECTORS.findHit))) {
    const parent = mark.parentNode;
    if (!parent) continue;
    parent.replaceChild(document.createTextNode(mark.textContent || ''), mark);
    parents.add(parent);
  }
  for (const parent of parents) parent.normalize();
}

function allContentRoots(): HTMLElement[] {
  return Array.from(
    new Set(queryDomAll<HTMLElement>(document, `${DOM_SELECTORS.markdownBody}, ${DOM_SELECTORS.sourceWrap}`)),
  );
}

function headerCharset(response: Response): string {
  const contentType = response.headers.get('content-type') || '';
  const match = /charset\s*=\s*"?([^;"\s]+)/i.exec(contentType);
  return match ? match[1] : '';
}

function decodeCopiedBytes(buffer: ArrayBuffer, charset: string): string {
  const label = charset || 'utf-8';
  try {
    return new TextDecoder(label).decode(buffer);
  } catch {
    return new TextDecoder('utf-8').decode(buffer);
  }
}

function mountCopy(button: HTMLElement | null): IslandCleanup {
  if (!button) return () => {};
  let disposed = false;
  const controller = new AbortController();
  const onClick = (): void => {
    void copyWithFeedback(button, async () => {
      const res = await fetch(`${location.pathname}?download=1`, {
        credentials: 'same-origin',
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`status ${res.status}`);
      // The page label/copy charset comes from full-file detection; the
      // download header can be based on a streaming window. Prefer the page's
      // detected charset so copy matches the preview even when the header differs.
      const charset = button.getAttribute(DATA_ATTRS.charset) || headerCharset(res) || 'utf-8';
      const buffer = await res.arrayBuffer();
      if (disposed) throw new Error('cancelled');
      return decodeCopiedBytes(buffer, charset);
    }, {
      busyLabel: '读取中…',
      onError: () => {
        if (!disposed) showToast('复制失败：请允许剪贴板权限，或使用下载');
      },
    });
  };
  button.addEventListener('click', onClick);
  return () => {
    if (disposed) return;
    disposed = true;
    button.removeEventListener('click', onClick);
    controller.abort();
  };
}

function foldedNeedle(text: string): string {
  let out = '';
  for (const ch of text) out += ch.toLowerCase();
  return out;
}

interface FoldedText {
  folded: string;
  starts: number[];
  ends: number[];
}

function foldWithOffsets(text: string): FoldedText {
  let folded = '';
  const starts: number[] = [];
  const ends: number[] = [];
  let index = 0;
  while (index < text.length) {
    const code = text.codePointAt(index)!;
    const ch = String.fromCodePoint(code);
    const lower = ch.toLowerCase();
    for (let i = 0; i < lower.length; i += 1) {
      starts.push(index);
      ends.push(index + ch.length);
    }
    folded += lower;
    index += ch.length;
  }
  return { folded, starts, ends };
}

function markQuery(root: HTMLElement, query: string): HTMLElement[] {
  const needle = foldedNeedle(query);
  const nodes: Text[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    const value = node.nodeValue || '';
    if (!foldWithOffsets(value).folded.includes(needle) || ignoredNode(node)) continue;
    nodes.push(node);
  }
  // Build each matched text node's replacement in one fragment and swap it in
  // once. Wrapping every match with Range.surroundContents() mutates and
  // reflows the live DOM per hit, which made a few thousand hits take seconds.
  const marks: HTMLElement[] = [];
  for (const node of nodes) {
    const value = node.nodeValue || '';
    const { folded, starts, ends } = foldWithOffsets(value);
    const ranges: Array<[number, number]> = [];
    let from = 0;
    while (true) {
      const index = folded.indexOf(needle, from);
      if (index < 0) break;
      const last = index + needle.length - 1;
      ranges.push([starts[index], ends[last]]);
      from = index + needle.length;
    }
    if (ranges.length === 0) continue;
    const fragment = document.createDocumentFragment();
    let cursor = 0;
    for (const [start, end] of ranges) {
      if (start > cursor) fragment.appendChild(document.createTextNode(value.slice(cursor, start)));
      const mark = document.createElement('mark');
      mark.className = 'find-hit';
      mark.textContent = value.slice(start, end);
      fragment.appendChild(mark);
      marks.push(mark);
      cursor = end;
    }
    if (cursor < value.length) fragment.appendChild(document.createTextNode(value.slice(cursor)));
    node.replaceWith(fragment);
  }
  return marks;
}

function mountFind(): IslandCleanup {
  const initialRoot = contentRoot();
  const activeRoot = (): HTMLElement | null => contentRoot() || initialRoot;
  const panel = document.getElementById('find-panel');
  const input = document.getElementById('find-input') as HTMLInputElement | null;
  const count = document.getElementById('find-count');
  const openButton = document.getElementById('find-open');
  if (!initialRoot || !panel || !input || !count) return () => {};

  let marks: HTMLElement[] = [];
  let active = -1;
  let timer = 0;
  let disposed = false;

  function paintCount(): void {
    count!.textContent = marks.length
      ? `${active + 1}/${marks.length}`
      : '0/0';
  }

  function activate(next: number): void {
    if (marks.length === 0) {
      active = -1;
      paintCount();
      return;
    }
    if (active >= 0 && marks[active]) marks[active].classList.remove('is-active');
    active = (next + marks.length) % marks.length;
    const mark = marks[active];
    mark.classList.add('is-active');
    paintCount();
    mark.scrollIntoView({ block: 'center', inline: 'nearest' });
  }

  function run(): void {
    for (const root of allContentRoots()) clearMarks(root);
    marks = [];
    active = -1;
    const query = input!.value.trim();
    if (!query) {
      paintCount();
      return;
    }
    marks = markQuery(activeRoot()!, query);
    if (marks.length) activate(0);
    else paintCount();
  }

  function open(): void {
    panel!.hidden = false;
    input!.focus();
    input!.select();
    if (input!.value) run();
  }

  function close(): void {
    window.clearTimeout(timer);
    panel!.hidden = true;
    for (const root of allContentRoots()) clearMarks(root);
    marks = [];
    active = -1;
    paintCount();
  }

  const onOpenClick = (): void => {
    // 同一个按钮切换：打开时保留输入框里的查询与次数，收起只是隐藏面板。
    if (panel!.hidden) {
      open();
    } else {
      close();
      openButton?.focus();
    }
  };
  const onPrev = (): void => activate(active - 1);
  const onNext = (): void => activate(active + 1);
  const onInput = (): void => {
    window.clearTimeout(timer);
    timer = window.setTimeout(run, 120);
  };
  const onInputKeydown = (event: KeyboardEvent): void => {
    if (event.key === 'Enter') {
      event.preventDefault();
      activate(active + (event.shiftKey ? -1 : 1));
    } else if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
  };
  const onPanelKeydown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') close();
  };

  // highlight.js replaces the code contents wholesale; any marks from an open
  // find panel are detached. Re-run after the late highlight settles.
  const onHighlighted = (): void => {
    if (panel!.hidden || !input!.value.trim()) return;
    window.clearTimeout(timer);
    timer = window.setTimeout(run, 80);
  };
  const onFormatChange = (): void => {
    for (const root of allContentRoots()) clearMarks(root);
    marks = [];
    active = -1;
    if (panel!.hidden || !input!.value.trim()) {
      paintCount();
      return;
    }
    window.clearTimeout(timer);
    timer = window.setTimeout(run, 80);
  };

  const closeButton = panel.querySelector(DOM_SELECTORS.findClose);
  const prevButton = panel.querySelector(DOM_SELECTORS.findPrev);
  const nextButton = panel.querySelector(DOM_SELECTORS.findNext);
  openButton?.addEventListener('click', onOpenClick);
  closeButton?.addEventListener('click', close);
  prevButton?.addEventListener('click', onPrev);
  nextButton?.addEventListener('click', onNext);
  input.addEventListener('input', onInput);
  input.addEventListener('keydown', onInputKeydown);
  panel.addEventListener('keydown', onPanelKeydown);
  // Re-run an open query after `mirador:highlighted` / `mirador:source-format-change`.
  document.addEventListener(HIGHLIGHTED_EVENT, onHighlighted);
  document.addEventListener(SOURCE_FORMAT_CHANGE_EVENT, onFormatChange);

  paintCount();

  return () => {
    if (disposed) return;
    disposed = true;
    window.clearTimeout(timer);
    openButton?.removeEventListener('click', onOpenClick);
    closeButton?.removeEventListener('click', close);
    prevButton?.removeEventListener('click', onPrev);
    nextButton?.removeEventListener('click', onNext);
    input.removeEventListener('input', onInput);
    input.removeEventListener('keydown', onInputKeydown);
    panel.removeEventListener('keydown', onPanelKeydown);
    document.removeEventListener(HIGHLIGHTED_EVENT, onHighlighted);
    document.removeEventListener(SOURCE_FORMAT_CHANGE_EVENT, onFormatChange);
    close();
    clearMarks(initialRoot);
  };
}

/**
 * Remember the current file when leaving through the breadcrumb, so the
 * directory page can scroll back to its row without putting the file name in
 * the URL.
 */
function mountCrumbReturn(): IslandCleanup {
  const links = document.querySelectorAll<HTMLAnchorElement>(DOM_SELECTORS.breadcrumbLinks);
  const parent = links[links.length - 1];
  if (!parent) return () => {};
  const onClick = (): void => {
    const segment = window.location.pathname.split('/').pop() || '';
    let file = '';
    try {
      file = decodeURIComponent(segment);
    } catch {
      return;
    }
    if (!file) return;
    let dir = '';
    try {
      dir = new URL(parent.href, window.location.href).pathname;
    } catch {
      return;
    }
    saveReturnTarget({ dir, file });
  };
  parent.addEventListener('click', onClick);
  return () => parent.removeEventListener('click', onClick);
}

export function mountFileTools(): IslandCleanup {
  const cleanups = [
    mountCrumbReturn(),
    mountCopy(document.getElementById('copy-file')),
    mountFind(),
  ];
  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    for (const cleanup of cleanups) cleanup();
  };
}
