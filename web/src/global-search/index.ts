/**
 * BRW-10 document-level global search service (not a page island).
 *
 * Owns the topbar trigger, Ctrl/Cmd+K, the modal request lifecycle and the
 * single NDJSON search stream (300 ms debounce, aborted/stale streams, hits
 * appended as they arrive, fixed bottom loading row, failure retry), keyboard
 * selection/focus rules and the in-memory record of the latest search session
 * (query, scope, received rows/items, selection, scroll position), restored
 * when the overlay is reopened without re-running the stream. Both scopes
 * render a windowed list (content lines and name rows); records are data
 * snapshots rebuilt by the window renderer, never innerHTML. Mounted once by
 * app.ts on main-site pages; standalone settings/roots pages never mount it.
 * Opened state reads the current root from the live DOM so an SPA navigation
 * cannot leave a stale endpoint behind.
 */
import { ROUTE_CHANGE_EVENT } from '../islands/island-events';
import { saveReturnTarget } from '../return-position';
import { hasOpenLayer } from '../ui/layers';
import { openModal, type ModalHandle } from '../ui/modal';
import {
  appendStreamHit,
  applyScope,
  createSearchShell,
  disposeResultsView,
  finishStream,
  parseSearchEvent,
  renderContentRestore,
  renderEmpty,
  renderFailure,
  renderNameRestore,
  renderNoResults,
  renderStreaming,
  selectResultRow,
  type FlatRow,
  type ResultsView,
  type SearchNameItem,
  type SearchScope,
  type SearchShell,
} from './view';

/** Client-side input debounce; locked by the BRW-10 cross-layer contract. */
export const SEARCH_DEBOUNCE_MS = 300;
const TRIGGER_SELECTOR = '[data-gs-trigger]';

type SessionState = 'empty' | 'streaming' | 'done' | 'failed' | 'restored';

/** Record phase: interrupted while streaming, done/failed once settled. */
type ResultPhase = 'done' | 'interrupted' | 'failed';

interface SavedSearchBase {
  query: string;
  scope: SearchScope;
  total: number;
  selected: number;
  scrollTop: number;
  phase: ResultPhase;
}

/** Name-scope record: full hit items in arrival order. */
interface SavedNameSearch extends SavedSearchBase {
  scope: 'name';
  items: SearchNameItem[];
}

/** Content-scope record: full matched-line rows in arrival order. */
interface SavedContentSearch extends SavedSearchBase {
  scope: 'content';
  rows: FlatRow[];
}

/** Last search session kept in memory only (never persisted across page loads). */
type SavedSearch = SavedNameSearch | SavedContentSearch;

interface SearchSession {
  shell: SearchShell;
  handle: ModalHandle | null;
  prefix: string;
  /** Active result scope; switching cancels the stream and starts a new one. */
  scope: SearchScope;
  controller: AbortController | null;
  timer: number | null;
  seq: number;
  view: ResultsView | null;
  selected: number;
  /** True only after ↑/↓: Enter opens a row only when the user deliberately chose one. */
  explicitSelection: boolean;
  closed: boolean;
  /** Trimmed query of the current stream / rendered results. */
  query: string;
  /** Hits received by the current stream (the summary count). */
  received: number;
  state: SessionState;
  /** Record phase: interrupted while streaming, done/failed once settled. */
  phase: ResultPhase | null;
}

let active: SearchSession | null = null;
let mounted = false;
/** Most recent search record; replaced by a new/cleared query, a scope switch or 重试. */
let lastSnapshot: SavedSearch | null = null;

function triggerElement(): HTMLElement | null {
  return document.querySelector<HTMLElement>(TRIGGER_SELECTOR);
}

function isMacPlatform(): boolean {
  const platform = navigator.platform || '';
  return /Mac|iPhone|iPad|iPod/.test(platform) || /Mac OS X/.test(navigator.userAgent || '');
}

function refreshTriggerTips(): void {
  const label = isMacPlatform() ? '搜索（⌘K）' : '搜索（Ctrl K）';
  for (const trigger of document.querySelectorAll<HTMLElement>(TRIGGER_SELECTOR)) {
    trigger.setAttribute('data-tip', label);
  }
}

function hasOpenNativeDialog(): boolean {
  return document.querySelector('dialog[open]') !== null;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]')) return true;
  return target instanceof HTMLElement && target.isContentEditable;
}

function isStale(session: SearchSession, seq: number, controller: AbortController): boolean {
  return controller.signal.aborted || session.closed || active !== session || session.seq !== seq;
}

function releaseView(session: SearchSession): void {
  if (session.view) {
    disposeResultsView(session.view);
    session.view = null;
  }
}

/** Abort the in-flight stream/debounce and drop the rendered view (not the saved record). */
function cancelRequest(session: SearchSession): void {
  session.controller?.abort();
  session.controller = null;
  if (session.timer !== null) {
    window.clearTimeout(session.timer);
    session.timer = null;
  }
  session.seq += 1;
  releaseView(session);
  session.selected = -1;
  session.explicitSelection = false;
  session.query = '';
  session.received = 0;
  session.state = 'empty';
  session.phase = null;
  session.shell.results.style.minHeight = '';
  session.shell.input.removeAttribute('aria-activedescendant');
}

/**
 * Close and interrupt the current stream. The session is saved first: a stream
 * interrupted by a result click/Esc/close/route change keeps its query, scope,
 * received data, selection and scroll position for the next open. An unfinished
 * stream with no hits or an empty query is not kept.
 */
function closeSearch(session: SearchSession, restoreFocus: boolean): void {
  if (session.closed) return;
  saveSnapshot(session);
  session.closed = true;
  cancelRequest(session);
  if (active === session) active = null;
  const trigger = triggerElement();
  if (trigger) trigger.setAttribute('aria-expanded', 'false');
  session.handle?.close({ restoreFocus });
  session.shell.overlay.remove();
}

function syncSelection(session: SearchSession, next: number): void {
  const view = session.view;
  const input = session.shell.input;
  if (!view || view.total === 0) {
    session.selected = -1;
    session.explicitSelection = false;
    input.removeAttribute('aria-activedescendant');
    return;
  }
  const count = view.total;
  const index = ((next % count) + count) % count;
  const selected = selectResultRow(view, index);
  session.selected = index;
  if (selected) input.setAttribute('aria-activedescendant', selected.id);
  else input.removeAttribute('aria-activedescendant');
}

/**
 * Run one NDJSON stream: read the body incrementally, parse one event per line
 * and append each hit immediately (the count grows as hits arrive). `done`
 * settles the list; an `error` event, a malformed line or a stream that ends
 * without `done` is a failure (received hits are kept). Aborts caused by a new
 * query/scope/retry/close are silent: the caller already reset or closed.
 */
async function runStream(session: SearchSession, query: string, seq: number): Promise<void> {
  const controller = new AbortController();
  session.controller = controller;
  const scope = session.scope;
  const url = `${session.prefix}_search?__mirador=search&q=${encodeURIComponent(query)}&scope=${scope}`;
  try {
    const response = await fetch(url, {
      method: 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'application/x-ndjson' },
      signal: controller.signal,
    });
    if (!response.ok || response.body === null) throw new Error('search request failed');
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let finished = false;
    const consume = (line: string): void => {
      if (!line.trim() || finished) return;
      const event = parseSearchEvent(line);
      if (event.type === 'hit') {
        const view = session.view;
        if (!view) return;
        // Content scope streams one line per hit; name scope streams file/dir rows.
        if (view.scope === 'content' ? event.item.kind !== 'line' : event.item.kind === 'line') {
          throw new Error('unexpected search hit');
        }
        session.received += 1;
        appendStreamHit(view, event.item, session.received);
        // Hits never auto-select: the list starts with no active option and
        // Enter runs the search. Only ↑/↓ moves the selection (and sets
        // explicitSelection), after which Enter opens the chosen row.
        return;
      }
      if (event.type === 'error') throw new Error('search stream failed');
      if (event.type === 'done') finished = true;
      // `progress` heartbeats carry no UI state: the count only grows on hits.
    };
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
      let newline = buffer.indexOf('\n');
      while (newline >= 0 && !finished) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf('\n');
        if (isStale(session, seq, controller)) return;
        consume(line);
      }
      if (finished) break;
    }
    if (!finished && !isStale(session, seq, controller)) {
      buffer += decoder.decode();
      if (buffer.trim()) consume(buffer);
    }
    if (isStale(session, seq, controller)) return;
    if (!finished) throw new Error('search stream ended without done');
    void reader.cancel().catch(() => undefined);
    settleSuccess(session, query);
  } catch {
    if (controller.signal.aborted || isStale(session, seq, controller)) return;
    settleFailure(session);
  }
}

function settleSuccess(session: SearchSession, query: string): void {
  session.controller = null;
  session.shell.results.style.minHeight = '';
  session.query = query;
  session.phase = 'done';
  const view = session.view;
  if (session.received === 0) {
    // Only a stream that finished with zero hits shows the no-results copy;
    // while it is running the list simply shows 已找到 0 … + the bottom row.
    releaseView(session);
    session.selected = -1;
    session.state = 'done';
    renderNoResults(session.shell, session.scope);
    return;
  }
  session.state = 'done';
  if (view) finishStream(view, 'done', session.received);
}

function settleFailure(session: SearchSession): void {
  session.controller = null;
  session.shell.results.style.minHeight = '';
  session.query = session.shell.input.value.trim();
  session.phase = 'failed';
  const view = session.view;
  if (!view || session.received === 0) {
    // Zero received hits: the whole-block failure state (with 重试).
    releaseView(session);
    session.selected = -1;
    session.state = 'failed';
    renderFailure(session.shell);
    return;
  }
  // Partial failure: keep every received hit and the 已找到 N count; only the
  // fixed bottom row switches to 搜索失败，请重试。+ 重试.
  session.state = 'failed';
  finishStream(view, 'failed', session.received);
}

/**
 * Start a new stream for `query` in the current scope. Any previous stream is
 * aborted, the saved record is replaced, and the results area switches to a
 * fresh list (已找到 0 …) with the fixed bottom loading row. The dialog height
 * is kept through the reset so switching scopes or starting a new search does
 * not collapse the panel; done/no-results/failure clear the temporary height.
 */
function startRequest(session: SearchSession, query: string, immediate: boolean): void {
  const keepHeight = session.shell.dialog.getBoundingClientRect().height;
  cancelRequest(session);
  lastSnapshot = null;
  session.state = 'streaming';
  session.query = query;
  session.phase = 'interrupted';
  const view = renderStreaming(session.shell, session.scope, query);
  session.view = view;
  if (keepHeight > 0) {
    const results = session.shell.results;
    const grow = keepHeight - session.shell.dialog.getBoundingClientRect().height;
    if (grow > 0) results.style.minHeight = `${Math.ceil(results.getBoundingClientRect().height + grow)}px`;
  }
  const seq = session.seq;
  const fire = (): void => {
    session.timer = null;
    if (session.closed || active !== session || session.seq !== seq) return;
    void runStream(session, query, seq);
  };
  if (immediate) fire();
  else session.timer = window.setTimeout(fire, SEARCH_DEBOUNCE_MS);
}

/**
 * 重试 = start over: same query and scope, a brand-new stream from the root.
 * Received rows/items and the count are cleared back to 已找到 0 …; nothing is
 * resumed or merged, so the result is a fresh scan of the current filesystem.
 */
function retrySearch(session: SearchSession): void {
  const query = session.shell.input.value.trim();
  if (!query) {
    lastSnapshot = null;
    cancelRequest(session);
    renderEmpty(session.shell, session.scope);
    return;
  }
  startRequest(session, query, true);
  // The 重试 button is replaced by the new stream; keep typing/selection in the combobox.
  session.shell.input.focus();
}

function onInput(session: SearchSession): void {
  // A new or cleared query replaces the saved record.
  lastSnapshot = null;
  const query = session.shell.input.value.trim();
  if (!query) {
    cancelRequest(session);
    renderEmpty(session.shell, session.scope);
    return;
  }
  startRequest(session, query, false);
}

function onInputKeydown(session: SearchSession, event: KeyboardEvent): void {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
  if (event.key === 'Enter') {
    // Enter is the search action. It opens a result only when the user has
    // explicitly chosen one with ↑/↓ (the chosen row is kept in the DOM even
    // outside the visible slice). Without an explicit selection it starts the
    // current query immediately, even while the debounce timer is pending.
    const current = session.view;
    const option = current && session.explicitSelection && session.selected >= 0
      ? current.rowNodes.get(session.selected) ?? null
      : null;
    if (option) {
      event.preventDefault();
      option.click();
      return;
    }
    const query = session.shell.input.value.trim();
    if (query) {
      event.preventDefault();
      startRequest(session, query, true);
    }
    return;
  }
  const view = session.view;
  if (!view || view.total === 0) return;
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    const down = event.key === 'ArrowDown';
    const next = session.selected < 0
      ? (down ? 0 : view.total - 1)
      : session.selected + (down ? 1 : -1);
    session.explicitSelection = true;
    syncSelection(session, next);
  }
}

/**
 * Remember the destination row before a name-scope file/directory row navigates
 * to its parent directory page. This uses the existing BRW-04 dir-return record
 * ({dir, file}) so the directory scrolls the row into view and briefly
 * highlights it. Content rows open the file itself and record nothing. A plain
 * left click / Enter only (modifier clicks are left to the browser and must not
 * leave a pending highlight for a page not opened here).
 */
function rememberDirectoryTarget(link: HTMLAnchorElement): void {
  const path = link.getAttribute('data-gs-path');
  const href = link.getAttribute('href');
  if (!path || !href) return;
  const file = path.slice(path.lastIndexOf('/') + 1);
  if (!file) return;
  const dir = new URL(href, window.location.href).pathname;
  saveReturnTarget({ dir, file });
}

function switchScope(session: SearchSession, scope: SearchScope): void {
  if (session.closed || active !== session) return;
  if (session.scope === scope) {
    session.shell.input.focus();
    return;
  }
  // Switching scope replaces the saved record and starts a new stream; the
  // previous stream is aborted by startRequest.
  lastSnapshot = null;
  session.scope = scope;
  applyScope(session.shell, scope);
  const query = session.shell.input.value.trim();
  if (!query) {
    cancelRequest(session);
    renderEmpty(session.shell, scope);
    session.shell.input.focus();
    return;
  }
  startRequest(session, query, true);
  session.shell.input.focus();
}

/**
 * Save the current search as the next session's record. Both scopes store
 * data snapshots (full rows for content, full items for name) plus total,
 * selection, scrollTop and phase: the windowed list has only a few DOM rows,
 * so its markup cannot rebuild the result. A streaming record with zero hits
 * is not kept; a settled 0-hit record keeps its no-results/failure phase.
 */
function snapshotResults(session: SearchSession): SavedSearch | null {
  const query = session.query || session.shell.input.value.trim();
  if (!query) return null;
  const view = session.view;
  const phase = session.phase ?? 'done';
  if (session.scope === 'content') {
    const rows = view && view.scope === 'content' ? view.rows.map((row) => ({ ...row })) : [];
    if (phase === 'interrupted' && rows.length === 0) return null;
    return {
      query,
      scope: 'content',
      rows,
      total: rows.length,
      selected: view ? view.selected : -1,
      scrollTop: view ? view.body.scrollTop : 0,
      phase,
    };
  }
  const items = view && view.scope === 'name'
    ? view.items.map((item) => ({ ...item, lines: [...item.lines] }))
    : [];
  if (phase === 'interrupted' && items.length === 0) return null;
  return {
    query,
    scope: 'name',
    items,
    total: items.length,
    selected: view ? view.selected : -1,
    scrollTop: view ? view.body.scrollTop : 0,
    phase,
  };
}

function saveSnapshot(session: SearchSession): void {
  lastSnapshot = snapshotResults(session);
}

/**
 * Restore the last session without re-running the search: query, scope, full
 * data, selection, scroll position and the completed/interrupted/failed phase.
 * 0-hit records restore the no-results copy or whole-block failure. Focus
 * stays in the combobox so the user can keep choosing results or start a new
 * query.
 */
function restoreSearch(session: SearchSession, saved: SavedSearch): void {
  const { shell } = session;
  // A restored highlight is history, not a fresh choice: Enter searches until
  // the user moves the selection with ↑/↓ in this session.
  session.explicitSelection = false;
  session.scope = saved.scope;
  applyScope(shell, saved.scope);
  shell.input.value = saved.query;
  session.query = saved.query;
  session.received = saved.total;
  session.phase = saved.phase;
  shell.results.style.minHeight = '';
  const count = saved.scope === 'content' ? saved.rows.length : saved.items.length;
  if (saved.total === 0 || count === 0) {
    session.view = null;
    session.selected = -1;
    shell.foot.hidden = true;
    shell.input.setAttribute('aria-expanded', 'false');
    shell.input.removeAttribute('aria-activedescendant');
    if (saved.phase === 'failed') renderFailure(shell);
    else renderNoResults(shell, saved.scope);
    session.state = 'restored';
    return;
  }
  const view = saved.scope === 'content'
    ? renderContentRestore(shell, saved.query, saved.rows, saved.total, saved.selected, saved.scrollTop, saved.phase)
    : renderNameRestore(shell, saved.query, saved.items, saved.selected, saved.scrollTop, saved.phase);
  session.view = view;
  session.selected = view.selected;
  shell.foot.hidden = false;
  shell.input.setAttribute('aria-expanded', 'true');
  // Restore selection without scrolling: the saved scrollTop stays untouched
  // and the selected row is rendered even when it is outside the viewport.
  const selected = view.selected >= 0 ? view.rowNodes.get(view.selected) ?? null : null;
  if (selected) shell.input.setAttribute('aria-activedescendant', selected.id);
  else shell.input.removeAttribute('aria-activedescendant');
  session.state = 'restored';
}

function openSearch(): void {
  if (active || hasOpenNativeDialog()) return;
  const trigger = triggerElement();
  if (!trigger) return;
  const saved = lastSnapshot;
  const shell = createSearchShell();
  document.body.appendChild(shell.overlay);
  trigger.setAttribute('aria-expanded', 'true');
  const session: SearchSession = {
    shell,
    handle: null,
    prefix: document.body.dataset.rootPrefix || '/',
    scope: saved?.scope ?? 'name',
    controller: null,
    timer: null,
    seq: 0,
    view: null,
    selected: -1,
    explicitSelection: false,
    closed: false,
    query: '',
    received: 0,
    state: 'empty',
    phase: null,
  };
  session.handle = openModal({
    id: 'global-search',
    overlay: shell.overlay,
    dialog: shell.dialog,
    initialFocus: shell.input,
    onDismiss: () => closeSearch(session, true),
  });
  active = session;
  shell.input.addEventListener('input', () => onInput(session));
  shell.input.addEventListener('keydown', (event) => onInputKeydown(session, event));
  for (const scope of ['name', 'content'] as const) {
    const button = shell.scopeButtons[scope];
    // Mouse press on a scope tab must not move focus out of the combobox:
    // keeping focus avoids the input's focus ring flashing off and back when
    // the click handler switches scope. Keyboard access is unaffected.
    button.addEventListener('mousedown', (event) => event.preventDefault());
    button.addEventListener('click', () => switchScope(session, scope));
    button.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      switchScope(session, scope === 'name' ? 'content' : 'name');
    });
  }
  shell.dialog.addEventListener('click', (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (target.closest('[data-gs-close]')) {
      event.preventDefault();
      closeSearch(session, true);
      return;
    }
    if (target.closest('[data-gs-retry]') || target.closest('[data-gs-more-retry]')) {
      event.preventDefault();
      retrySearch(session);
      return;
    }
    const link = target.closest<HTMLAnchorElement>('a[href]');
    if (link) {
      // Any result click (file/directory row, content line, Enter) interrupts
      // the current stream and closes the overlay; closeSearch saves the
      // session first so the next open restores it.
      if (!event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
        rememberDirectoryTarget(link);
      }
      closeSearch(session, false);
    }
  });
  if (saved) restoreSearch(session, saved);
  else renderEmpty(shell, 'name');
}

function onDocumentClick(event: MouseEvent): void {
  const target = event.target;
  if (!(target instanceof Element)) return;
  if (!target.closest(TRIGGER_SELECTOR)) return;
  event.preventDefault();
  if (active || hasOpenNativeDialog()) return;
  openSearch();
}

function onDocumentKeydown(event: KeyboardEvent): void {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
  if (event.key.toLowerCase() !== 'k') return;
  if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
  if (active || hasOpenLayer() || hasOpenNativeDialog()) return;
  if (isEditableTarget(event.target)) return;
  if (!triggerElement()) return;
  event.preventDefault();
  openSearch();
}

export function mountGlobalSearch(): void {
  if (mounted) return;
  mounted = true;
  refreshTriggerTips();
  document.addEventListener('keydown', onDocumentKeydown);
  document.addEventListener('click', onDocumentClick);
  document.addEventListener(ROUTE_CHANGE_EVENT, () => {
    refreshTriggerTips();
    // A route change interrupts an in-flight stream; closeSearch saves the
    // session so reopening search restores it on the new page.
    if (active) closeSearch(active, false);
  });
}
