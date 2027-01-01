/**
 * BRW-10 document-level global search service (not a page island).
 *
 * Owns the topbar trigger, Ctrl/Cmd+K, the modal request lifecycle and the
 * single NDJSON search stream (explicit Enter/search buttons submit only:
 * typing never searches; switching tabs aborts the live stream and keeps the
 * already-received page; hits appended as they arrive, fixed bottom loading
 * row, failure retry), focus rules and the in-memory result page of each tab
 * (query, scope, received rows/items, scroll position, phase), kept while
 * switching tabs and restored when the overlay is reopened without re-running
 * the stream. Both scopes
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
  type FlatRow,
  type ResultsView,
  type SearchFailure,
  type SearchNameItem,
  type SearchScope,
  type SearchShell,
} from './view';

const TRIGGER_SELECTOR = '[data-gs-trigger]';

type SessionState = 'empty' | 'streaming' | 'done' | 'failed' | 'restored';

/** Record phase: interrupted while streaming, done/failed once settled. */
type ResultPhase = 'done' | 'interrupted' | 'failed';

interface SavedSearchBase {
  query: string;
  scope: SearchScope;
  total: number;
  scrollTop: number;
  phase: ResultPhase;
  /** Failure kind of a failed page (503 busy vs other), kept so reopened failures show the same copy. */
  failure: SearchFailure;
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
  /** Active tab / scope of the next explicit search; switching never starts or aborts one. */
  scope: SearchScope;
  controller: AbortController | null;
  seq: number;
  view: ResultsView | null;
  /** Result page per tab; switching swaps these and closing keeps them for the next open. */
  pages: Partial<Record<SearchScope, SavedSearch>>;
  closed: boolean;
  /** Scope of the last explicitly started search (the displayed stream/results). */
  lastScope: SearchScope;
  /** Trimmed query of the last explicitly started search (not the input draft). */
  query: string;
  /** Hits received by the current stream (the summary count). */
  received: number;
  state: SessionState;
  /** Record phase: interrupted while streaming, done/failed once settled. */
  phase: ResultPhase | null;
  /** Failure kind of the current failed page (503 busy vs other). */
  failure: SearchFailure;
}

let active: SearchSession | null = null;
let mounted = false;
/**
 * Result pages kept for the next open, one per tab. Both tabs keep their own
 * last page (data, scroll position, phase) across closing, clicking a result,
 * route changes and reopening. In memory only, never persisted.
 */
const savedPages: Partial<Record<SearchScope, SavedSearch>> = {};
/** Tab to restore on the next open (the tab the user was on, or the other tab if it was empty). */
let restoreScope: SearchScope | null = null;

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

/** Abort the in-flight stream and drop the rendered view (not the saved record). */
function cancelRequest(session: SearchSession): void {
  session.controller?.abort();
  session.controller = null;
  session.seq += 1;
  releaseView(session);
  session.query = '';
  session.received = 0;
  session.state = 'empty';
  session.phase = null;
  session.failure = 'generic';
  session.shell.results.style.minHeight = '';
}

/**
 * Close and interrupt the current stream. Both tabs' result pages are kept for
 * the next open: the active tab's page (including a stream interrupted by a
 * result click/Esc/close/route change, with its received data and scroll
 * position) is refreshed here, while the other tab's page stays as it was. An
 * unfinished stream with no hits or an empty query adds no page.
 */
function closeSearch(session: SearchSession, restoreFocus: boolean): void {
  if (session.closed) return;
  persistForReopen(session);
  session.closed = true;
  cancelRequest(session);
  if (active === session) active = null;
  const trigger = triggerElement();
  if (trigger) trigger.setAttribute('aria-expanded', 'false');
  session.handle?.close({ restoreFocus });
  session.shell.overlay.remove();
}

/** Marks a search rejected with HTTP 503 (busy): shows the busy copy, not the generic failure. */
class SearchBusyError extends Error {}

/**
 * Run one NDJSON stream: read the body incrementally, parse one event per line
 * and append each hit immediately (the count grows as hits arrive). `done`
 * settles the list; an `error` event, a malformed line or a stream that ends
 * without `done` is a failure (received hits are kept), and HTTP 503 before the
 * stream is a busy failure (busy copy). Aborts caused by a new
 * explicit search/retry/close or clicking a result are silent.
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
    if (response.status === 503) throw new SearchBusyError('search busy');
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
        // Hits never auto-select and there is no keyboard row selection: the
        // displayed rows stay passive until the user clicks one or submits a
        // new search. Editing the input or switching tabs never touches them.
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
  } catch (error) {
    if (controller.signal.aborted || isStale(session, seq, controller)) return;
    settleFailure(session, error instanceof SearchBusyError ? 'busy' : 'generic');
  }
}

function settleSuccess(session: SearchSession, query: string): void {
  session.controller = null;
  session.shell.results.style.minHeight = '';
  session.query = query;
  session.phase = 'done';
  session.failure = 'generic';
  const view = session.view;
  if (session.received === 0) {
    // Only a stream that finished with zero hits shows the no-results copy;
    // while it is running the list simply shows 已找到 0 … + the bottom row.
    releaseView(session);
    session.state = 'done';
    renderNoResults(session.shell, session.lastScope);
    return;
  }
  session.state = 'done';
  if (view) finishStream(view, 'done', session.received);
}

function settleFailure(session: SearchSession, failure: SearchFailure = 'generic'): void {
  session.controller = null;
  session.shell.results.style.minHeight = '';
  session.phase = 'failed';
  session.failure = failure;
  const view = session.view;
  if (!view || session.received === 0) {
    // Zero received hits: the whole-block failure state (with 重试); HTTP 503
    // uses the busy copy here too.
    releaseView(session);
    session.state = 'failed';
    renderFailure(session.shell, failure);
    return;
  }
  // Partial failure: keep every received hit and the 已找到 N count; only the
  // fixed bottom row switches to the failure copy (搜索失败，请重试。 or the
  // HTTP 503 busy copy 当前操作较多，请稍后重试。) + 重试.
  session.state = 'failed';
  finishStream(view, 'failed', session.received, failure);
}

/**
 * Start a new explicit search for `query` in the active scope. Only Enter, the
 * search button and Retry call this. Any previous stream is aborted, this tab's
 * saved page is replaced (the other tab's page is kept), and the results area switches to a fresh list
 * (已找到 0 …) with the fixed bottom loading row. Editing the input or
 * switching tabs never comes here. The dialog height is kept through the reset
 * so starting a new search does not collapse the panel.
 */
function startRequest(session: SearchSession, query: string): void {
  const keepHeight = session.shell.dialog.getBoundingClientRect().height;
  cancelRequest(session);
  delete savedPages[session.scope];
  delete session.pages[session.scope];
  session.lastScope = session.scope;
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
  void runStream(session, query, seq);
}

/**
 * 重试 = start over: same query and scope, a brand-new stream from the root.
 * Received rows/items and the count are cleared back to 已找到 0 …; nothing is
 * resumed or merged, so the result is a fresh scan of the current filesystem.
 */
function retrySearch(session: SearchSession): void {
  const query = session.shell.input.value.trim();
  if (!query) {
    delete savedPages[session.scope];
    delete session.pages[session.scope];
    cancelRequest(session);
    renderEmpty(session.shell, session.scope);
    return;
  }
  startRequest(session, query);
  // The 重试 button is replaced by the new stream; keep focus in the combobox.
  session.shell.input.focus();
}

function submitSearch(session: SearchSession): void {
  const query = session.shell.input.value.trim();
  session.shell.input.focus();
  if (!query) return;
  startRequest(session, query);
}

function onInputKeydown(session: SearchSession, event: KeyboardEvent): void {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
  if (event.key !== 'Enter') return;
  const query = session.shell.input.value.trim();
  if (!query) return;
  event.preventDefault();
  startRequest(session, query);
}

/**
 * Remember the destination row before a name-scope file/directory row navigates
 * to its parent directory page. This uses the existing BRW-04 dir-return record
 * ({dir, file}) so the directory scrolls the row into view and briefly
 * highlights it. Content rows open the file itself and record nothing. A plain
 * left click / native link activation only (modifier clicks are left to the
 * browser and must not leave a pending highlight for a page not opened here).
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
  const previous = session.scope;
  const query = session.shell.input.value.trim();
  // Tabs are separate result pages. Cache whatever was already received
  // (completed or partial), then terminate the live stream. Switching back
  // restores those rows as 已找到 N … (no loading, no auto-resume). A search
  // with zero received hits has no content to keep.
  const saved = snapshotResults(session);
  if (saved) {
    session.pages[previous] = saved;
    savedPages[previous] = saved;
  }
  cancelRequest(session);
  session.scope = scope;
  const cached = session.pages[scope];
  if (cached && cached.query === query) {
    restoreSearch(session, cached);
  } else {
    session.lastScope = scope;
    applyScope(session.shell, scope);
    renderEmpty(session.shell, scope);
  }
  session.shell.input.focus();
}

/**
 * Snapshot the active tab's result page. Both scopes store data snapshots
 * (full rows for content, full items for name) plus total, scrollTop and phase:
 * the windowed list has only a few DOM rows, so its markup cannot rebuild the
 * result. Input drafts never replace a page. A streaming page with zero hits is
 * not kept; a settled 0-hit page keeps its no-results/failure phase.
 */
function snapshotResults(session: SearchSession): SavedSearch | null {
  const query = session.query;
  if (!query) return null;
  const view = session.view;
  const phase = session.phase ?? 'done';
  const scope = session.lastScope;
  if (scope === 'content') {
    const rows = view && view.scope === 'content' ? view.rows.map((row) => ({ ...row })) : [];
    if (phase === 'interrupted' && rows.length === 0) return null;
    return {
      query,
      scope: 'content',
      rows,
      total: rows.length,
      scrollTop: view ? view.body.scrollTop : 0,
      phase,
      failure: session.failure,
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
    scrollTop: view ? view.body.scrollTop : 0,
    phase,
    failure: session.failure,
  };
}

/**
 * Keep the tabs' result pages for the next open. The active tab's page is
 * refreshed from what is on screen (a finished page, or the partial rows of an
 * interrupted stream); the other tab's page stays in `savedPages` untouched.
 * The next open restores the tab the user was on, or the other tab when the
 * active one has no page (for example an empty tab for the current draft).
 */
function persistForReopen(session: SearchSession): void {
  const saved = snapshotResults(session);
  if (saved) {
    session.pages[session.scope] = saved;
    savedPages[session.scope] = saved;
  }
  const other: SearchScope = session.scope === 'name' ? 'content' : 'name';
  restoreScope = savedPages[session.scope]
    ? session.scope
    : savedPages[other]
      ? other
      : null;
}

/**
 * Restore the last session without re-running the search: query, scope, full
 * data, scroll position and the completed/interrupted/failed phase. 0-hit
 * records restore the no-results copy or whole-block failure. Focus stays in
 * the combobox; the restored results are passive (click opens a row, Enter
 * starts a new explicit search).
 */
function restoreSearch(session: SearchSession, saved: SavedSearch): void {
  const { shell } = session;
  session.scope = saved.scope;
  session.lastScope = saved.scope;
  applyScope(shell, saved.scope);
  shell.input.value = saved.query;
  session.query = saved.query;
  session.received = saved.total;
  session.phase = saved.phase;
  session.failure = saved.failure;
  shell.results.style.minHeight = '';
  const count = saved.scope === 'content' ? saved.rows.length : saved.items.length;
  if (saved.total === 0 || count === 0) {
    session.view = null;
    shell.foot.hidden = true;
    shell.input.setAttribute('aria-expanded', 'false');
    if (saved.phase === 'failed') renderFailure(shell, saved.failure);
    else renderNoResults(shell, saved.scope);
    session.state = 'restored';
    return;
  }
  const view = saved.scope === 'content'
    ? renderContentRestore(shell, saved.query, saved.rows, saved.total, saved.scrollTop, saved.phase, saved.failure)
    : renderNameRestore(shell, saved.query, saved.items, saved.scrollTop, saved.phase, saved.failure);
  session.view = view;
  shell.foot.hidden = false;
  shell.input.setAttribute('aria-expanded', 'true');
  session.state = 'restored';
}

function openSearch(): void {
  if (active || hasOpenNativeDialog()) return;
  const trigger = triggerElement();
  if (!trigger) return;
  const restore = restoreScope && savedPages[restoreScope]
    ? restoreScope
    : savedPages.name
      ? 'name'
      : savedPages.content
        ? 'content'
        : null;
  const saved = restore ? savedPages[restore] ?? null : null;
  const shell = createSearchShell();
  document.body.appendChild(shell.overlay);
  trigger.setAttribute('aria-expanded', 'true');
  const session: SearchSession = {
    shell,
    handle: null,
    prefix: document.body.dataset.rootPrefix || '/',
    scope: saved?.scope ?? 'name',
    lastScope: saved?.scope ?? 'name',
    controller: null,
    seq: 0,
    view: null,
    pages: { ...savedPages },
    closed: false,
    query: '',
    received: 0,
    state: 'empty',
    phase: null,
    failure: 'generic',
  };
  session.handle = openModal({
    id: 'global-search',
    overlay: shell.overlay,
    dialog: shell.dialog,
    initialFocus: shell.input,
    onDismiss: () => closeSearch(session, true),
  });
  active = session;
  shell.searchButton.addEventListener('mousedown', (event) => event.preventDefault());
  shell.searchButton.addEventListener('click', () => submitSearch(session));
  shell.searchTextButton.addEventListener('mousedown', (event) => event.preventDefault());
  shell.searchTextButton.addEventListener('click', () => submitSearch(session));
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
  else renderEmpty(shell, session.scope);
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
