// Windowed results list: fixed-height rows, viewport slice, incremental DOM
// sync, coalesced animation-frame updates and scroll/resize listeners.

import { DATA_ATTRS } from "../../contracts/dom";
import { SEARCH_COPY, SEARCH_FLAT_BUFFER, SEARCH_FLAT_ROW_FALLBACK } from "./copy";
import { el, icon } from "./helpers";
import { applyScope } from "./shell";
import { appendFlatSnippet, appendNamePath } from "./text";
import type { FlatRow, ResultsView, SearchNameItem, SearchScope, SearchShell } from "./types";

export function readRowHeight(list: HTMLElement): number {
  const raw = getComputedStyle(list).getPropertyValue('--gs-flat-row-h').trim();
  const parsed = Number.parseFloat(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : SEARCH_FLAT_ROW_FALLBACK;
}

/** Build the streaming results frame (summary + listbox + fixed bottom row). */
export function buildResultsFrame(shell: SearchShell, scope: SearchScope, query: string): ResultsView {
  applyScope(shell, scope);
  const results = shell.results;
  results.replaceChildren();
  results.setAttribute(DATA_ATTRS.state, 'results');
  const status = el('div', 'gs-status');
  const summary = el('p', 'gs-summary', SEARCH_COPY[scope].summaryStreaming(0));
  summary.setAttribute('role', 'status');
  summary.setAttribute('aria-live', 'polite');
  status.appendChild(summary);
  results.appendChild(status);

  const body = el('div', 'gs-body');
  body.id = 'gs-results';
  body.setAttribute('role', 'listbox');
  body.setAttribute('aria-labelledby', 'gs-title');
  // Both scopes share the windowed list container: its height is total × rowH
  // and rows are absolutely positioned inside it; only the visible slice exists.
  const list = el('div', 'gs-list gs-flat-list');
  list.setAttribute('role', 'presentation');
  body.appendChild(list);
  results.appendChild(body);

  const moreWrap = el('div', 'gs-more-wrap');
  const moreStatus = el('span', 'gs-more-status');
  moreStatus.setAttribute(DATA_ATTRS.gsMoreStatus, '');
  moreStatus.setAttribute('role', 'status');
  moreStatus.setAttribute('aria-live', 'polite');
  moreStatus.hidden = true;
  const retryButton = el('button', 'action gs-more-retry');
  retryButton.type = 'button';
  retryButton.setAttribute(DATA_ATTRS.gsMoreRetry, '');
  retryButton.hidden = true;
  retryButton.textContent = SEARCH_COPY.retry;
  moreWrap.appendChild(moreStatus);
  moreWrap.appendChild(retryButton);
  results.appendChild(moreWrap);

  const view: ResultsView = {
    scope,
    queryLower: query.toLowerCase(),
    body,
    list,
    summary,
    moreWrap,
    moreStatus,
    retryButton,
    items: [],
    rows: [],
    total: 0,
    rowHeight: readRowHeight(list),
    rowNodes: new Map(),
    raf: null,
    pendingReceived: null,
    disposed: false,
    dispose: null,
  };
  attachWindowListeners(view);
  return view;
}

/** One name-scope row: icon + highlighted path, linking to the parent directory. */
export function buildNameRow(view: ResultsView, index: number, item: SearchNameItem): HTMLAnchorElement {
  const dir = item.kind === 'dir';
  const row = el('a', dir ? 'gs-item gs-name-row gs-dir' : 'gs-item gs-name-row gs-file');
  row.id = `gs-opt-${index + 1}`;
  row.setAttribute('role', 'option');
  row.setAttribute('href', item.href);
  row.setAttribute('aria-label', dir ? `打开 ${item.path} 的上级目录` : `打开 ${item.path} 所在目录`);
  row.setAttribute('title', dir ? `${item.path}/` : item.path);
  row.setAttribute('aria-selected', 'false');
  row.setAttribute(DATA_ATTRS.loadingScene, 'generic');
  // Carries the root-relative path so the click handler can record which row
  // the destination directory page should center + highlight (BRW-04 record).
  row.setAttribute(DATA_ATTRS.gsPath, item.path);
  row.style.top = `${index * view.rowHeight}px`;
  row.appendChild(icon(dir ? 'folder' : 'draft', 'gs-file-icon'));
  const path = el('span', 'gs-file-path');
  appendNamePath(path, dir ? `${item.path}/` : item.path, view.queryLower);
  row.appendChild(path);
  return row;
}

/** One content-scope row: match snippet on the left, file name + line number right. */
export function buildFlatRow(view: ResultsView, index: number, row: FlatRow): HTMLAnchorElement {
  const link = el('a', 'gs-item gs-flat-row');
  link.id = `gs-opt-${index + 1}`;
  link.setAttribute('role', 'option');
  link.setAttribute('href', row.href);
  link.setAttribute(
    'aria-label',
    row.locate ? `打开 ${row.path} 第 ${row.line} 行` : `打开 ${row.path}（仅打开文件）`,
  );
  link.setAttribute('title', row.locate ? row.path : `${row.path}（文件过大，仅打开文件）`);
  link.setAttribute('aria-selected', 'false');
  link.setAttribute(DATA_ATTRS.loadingScene, 'generic');
  link.style.top = `${index * view.rowHeight}px`;
  const snippet = el('span', 'gs-snippet');
  appendFlatSnippet(snippet, row.text, view.queryLower);
  link.appendChild(snippet);
  const meta = el('span', 'gs-meta');
  meta.appendChild(el('span', 'gs-file-name', row.fileName));
  meta.appendChild(el('span', 'gs-line-number', String(row.line)));
  link.appendChild(meta);
  return link;
}

export function buildRow(view: ResultsView, index: number): HTMLAnchorElement {
  return view.scope === 'content'
    ? buildFlatRow(view, index, view.rows[index])
    : buildNameRow(view, index, view.items[index]);
}

/** Rows currently worth rendering: the viewport slice ±6. */
export function visibleIndices(view: ResultsView): number[] {
  if (view.total === 0) return [];
  const { rowHeight, body } = view;
  const scrollTop = body.scrollTop;
  const height = body.clientHeight || 500;
  const start = Math.max(0, Math.floor(scrollTop / rowHeight) - SEARCH_FLAT_BUFFER);
  const end = Math.min(view.total, Math.ceil((scrollTop + height) / rowHeight) + SEARCH_FLAT_BUFFER);
  const indices: number[] = [];
  for (let index = start; index < end; index += 1) indices.push(index);
  return indices;
}

/**
 * Incrementally sync the rendered window with the current scroll position.
 * Existing row nodes in the new window are never rebuilt or moved: rows that
 * left the window are removed, rows that entered it are added in index order,
 * and the list height always covers every received row. Append-only streaming
 * therefore adds rows only at the bottom and never touches scrollTop.
 */
export function renderWindow(view: ResultsView): void {
  if (view.disposed) return;
  const { list, rowNodes, rowHeight } = view;
  list.style.height = `${view.total * rowHeight}px`;
  const desired = visibleIndices(view);
  const keep = new Set(desired);
  for (const [index, node] of Array.from(rowNodes)) {
    if (!keep.has(index)) {
      node.remove();
      rowNodes.delete(index);
    }
  }
  for (const index of desired) {
    if (rowNodes.has(index)) continue;
    const node = buildRow(view, index);
    // Keep the window's DOM order ascending by inserting before the nearest
    // rendered row with a larger index (or appending after the last one).
    let nextNode: HTMLAnchorElement | null = null;
    let nextIndex = Number.POSITIVE_INFINITY;
    for (const key of rowNodes.keys()) {
      if (key > index && key < nextIndex) {
        nextIndex = key;
        nextNode = rowNodes.get(key) ?? null;
      }
    }
    if (nextNode) list.insertBefore(node, nextNode);
    else list.appendChild(node);
    rowNodes.set(index, node);
  }
  for (const [index, node] of rowNodes) {
    node.style.top = `${index * rowHeight}px`;
  }
}

/**
 * Apply any coalesced streamed update now: write the latest count to the
 * summary and sync the window. Used on finish, restore, scroll and resize so
 * observable state is always consistent with the data arrays.
 */
export function flushPending(view: ResultsView): void {
  if (view.raf !== null) {
    cancelAnimationFrame(view.raf);
    view.raf = null;
  }
  if (view.disposed) return;
  if (view.pendingReceived !== null) {
    view.summary.textContent = SEARCH_COPY[view.scope].summaryStreaming(view.pendingReceived);
    view.pendingReceived = null;
  }
  renderWindow(view);
}

/**
 * Coalesce high-rate streamed hits into one summary/window update per animation
 * frame: each hit still pushes its data and grows total immediately, but the
 * DOM is never laid out once per hit.
 */
export function scheduleResultsUpdate(view: ResultsView, received: number): void {
  view.pendingReceived = received;
  if (view.raf !== null || view.disposed) return;
  view.raf = requestAnimationFrame(() => {
    view.raf = null;
    flushPending(view);
  });
}

function attachWindowListeners(view: ResultsView): void {
  const onScroll = (): void => flushPending(view);
  view.body.addEventListener('scroll', onScroll, { passive: true });
  const onResize = (): void => {
    view.rowHeight = readRowHeight(view.list);
    flushPending(view);
  };
  window.addEventListener('resize', onResize);
  let observer: ResizeObserver | null = null;
  if (typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver(onResize);
    observer.observe(view.body);
  }
  view.dispose = () => {
    if (view.raf !== null) {
      cancelAnimationFrame(view.raf);
      view.raf = null;
    }
    view.disposed = true;
    view.body.removeEventListener('scroll', onScroll);
    window.removeEventListener('resize', onResize);
    observer?.disconnect();
    view.rowNodes.clear();
    view.dispose = null;
  };
}
