// Streaming results lifecycle: render a fresh stream frame, restore saved data
// snapshots, append hits and settle done/failed phases.

import { SEARCH_COPY } from "./copy";
import { buildResultsFrame, flushPending, renderWindow, scheduleResultsUpdate } from "./rows";
import { applyScope, setStreamRow } from "./shell";
import type { FlatRow, ResultsView, SearchFailure, SearchItem, SearchNameItem, SearchScope, SearchShell } from "./types";

/** Stop listening to scroll/resize for a results view that is being replaced. */
export function disposeResultsView(view: ResultsView | null): void {
  view?.dispose?.();
}

/**
 * Render the streaming results shell before the first hit: summary 已找到 0 …, an
 * empty list and the fixed bottom loading row. No overlay and no whole-block
 * loading state: the results area stays a normal list whose count grows as hits
 * arrive. The caller may pin a temporary min-height to keep the panel steady.
 */
export function renderStreaming(shell: SearchShell, scope: SearchScope, query: string): ResultsView {
  shell.results.style.minHeight = '';
  shell.results.removeAttribute('aria-busy');
  const view = buildResultsFrame(shell, scope, query);
  setStreamRow(view, 'searching');
  shell.foot.hidden = false;
  shell.input.setAttribute('aria-expanded', 'true');
  return view;
}

/**
 * Rebuild a restored record from its data without re-running the search. The
 * list height is set from total before scrollTop so the browser cannot clamp
 * the saved scroll position to an empty list; rows are only rendered after
 * that. Summary and fixed bottom row reflect the saved phase.
 */
function restoreWindow(
  shell: SearchShell,
  scope: SearchScope,
  query: string,
  items: SearchNameItem[],
  rows: FlatRow[],
  total: number,
  scrollTop: number,
  phase: 'done' | 'interrupted' | 'failed',
  failure: SearchFailure = 'generic',
): ResultsView {
  shell.results.style.minHeight = '';
  shell.results.removeAttribute('aria-busy');
  const view = buildResultsFrame(shell, scope, query);
  view.items = items;
  view.rows = rows;
  view.total = total;
  // 0) settle the fixed bottom row first so the viewport height is final;
  // 1) total + list height, 2) scrollTop, 3) render the window.
  setStreamRow(view, phase === 'failed' ? 'failed' : 'none', failure);
  view.list.style.height = `${total * view.rowHeight}px`;
  view.body.scrollTop = Math.max(0, scrollTop);
  renderWindow(view);
  view.summary.textContent =
    phase === 'done'
      ? SEARCH_COPY[scope].summaryFound(total)
      : SEARCH_COPY[scope].summaryStreaming(total);
  shell.foot.hidden = false;
  shell.input.setAttribute('aria-expanded', 'true');
  return view;
}

/** Restore a name-scope record (file/directory rows) without re-running the search. */
export function renderNameRestore(
  shell: SearchShell,
  query: string,
  items: SearchNameItem[],
  scrollTop: number,
  phase: 'done' | 'interrupted' | 'failed',
  failure: SearchFailure = 'generic',
): ResultsView {
  const copy = items.map((item) => ({ ...item, lines: [...item.lines] }));
  return restoreWindow(shell, 'name', query, copy, [], copy.length, scrollTop, phase, failure);
}

/** Restore a content-scope record (matched lines) without re-running the search. */
export function renderContentRestore(
  shell: SearchShell,
  query: string,
  rows: FlatRow[],
  total: number,
  scrollTop: number,
  phase: 'done' | 'interrupted' | 'failed',
  failure: SearchFailure = 'generic',
): ResultsView {
  return restoreWindow(shell, 'content', query, [], rows.map((row) => ({ ...row })), total, scrollTop, phase, failure);
}

/**
 * Append one streamed hit and advance the running count (已找到 N 条匹配 for
 * content, 已找到 N 个结果 for name). Data and total grow per hit; the summary
 * text and window DOM update once per animation frame, so existing rows,
 * option IDs, scroll position and the fixed bottom row are never touched.
 */
export function appendStreamHit(view: ResultsView, item: SearchItem, received: number): void {
  if (view.scope === 'content') {
    if (item.kind !== 'line') throw new Error('unexpected content search hit');
    view.rows.push({
      path: item.path,
      fileName: item.path.slice(item.path.lastIndexOf('/') + 1),
      line: item.line,
      text: item.text,
      href: item.href,
      locate: item.locate,
    });
    view.total = view.rows.length;
  } else {
    if (item.kind === 'line') throw new Error('unexpected name search hit');
    view.items.push(item);
    view.total = view.items.length;
  }
  scheduleResultsUpdate(view, received);
}

/**
 * Settle a stream that received at least one hit. `done` freezes the count as
 * 找到 N 条匹配 / 找到 N 个结果 and hides the bottom row; `failed` keeps the
 * received list and count and switches the fixed bottom row to
 * the failure copy (搜索失败，请重试。，HTTP 503 时为当前操作较多，请稍后重试。)
 * + 重试. An interrupted stream (click/close/route change) is
 * not rendered here: the overlay closes or a new stream replaces the list.
 */
export function finishStream(
  view: ResultsView,
  phase: 'done' | 'failed',
  received: number,
  failure: SearchFailure = 'generic',
): void {
  flushPending(view);
  if (phase === 'done') {
    view.summary.textContent = SEARCH_COPY[view.scope].summaryFound(received);
    setStreamRow(view, 'none');
  } else {
    view.summary.textContent = SEARCH_COPY[view.scope].summaryStreaming(received);
    setStreamRow(view, 'failed', failure);
  }
  // Showing/hiding the fixed bottom row changes the list viewport height;
  // re-sync the window immediately (not only via ResizeObserver on the next
  // frame) so the new bottom edge is filled/trimmed at the settled state.
  renderWindow(view);
}
