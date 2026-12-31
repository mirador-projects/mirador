/**
 * BRW-10 document-level global search service (not a page island).
 *
 * Owns the topbar trigger, Ctrl/Cmd+K, the modal request lifecycle (300 ms
 * debounce, aborted/stale responses), paginated loading (auto-load near the
 * list bottom; a failed page shows 重试), expandable matched lines, keyboard
 * selection and focus
 * rules. Mounted once by app.ts on main-site pages; standalone settings/roots
 * pages never mount it. Opened state reads the current root from the live DOM
 * so an SPA navigation cannot leave a stale endpoint behind.
 */
import { ROUTE_CHANGE_EVENT } from '../islands/island-events';
import { saveReturnTarget } from '../return-position';
import { hasOpenLayer } from '../ui/layers';
import { openModal, type ModalHandle } from '../ui/modal';
import {
  appendResults,
  applyScope,
  createSearchShell,
  isSearchResponse,
  renderEmpty,
  renderFailure,
  renderLoading,
  renderNoResults,
  renderResults,
  setLoadMoreState,
  toggleExpanded,
  type ResultsView,
  type SearchResponse,
  type SearchScope,
  type SearchShell,
} from './view';

/** Client-side input debounce; locked by the BRW-10 cross-layer contract. */
export const SEARCH_DEBOUNCE_MS = 300;
const TRIGGER_SELECTOR = '[data-gs-trigger]';
/** Auto-load the next page once the list is this close to its bottom. */
const AUTO_LOAD_THRESHOLD_PX = 120;

interface SearchSession {
  shell: SearchShell;
  handle: ModalHandle | null;
  prefix: string;
  /** Active result scope; switching cancels and restarts the request. */
  scope: SearchScope;
  controller: AbortController | null;
  timer: number | null;
  seq: number;
  view: ResultsView | null;
  selected: number;
  closed: boolean;
  /** Trimmed query of the rendered results (also used for later pages). */
  query: string;
  /** Matching entries (files and directories) loaded so far; one count each. */
  loaded: number;
  hasMore: boolean;
  nextCursor: string | null;
  /** True once a load-more page completed (even a zero-item page). */
  paginated: boolean;
  loadingMore: boolean;
  loadError: boolean;
  detachScroll: (() => void) | null;
}

let active: SearchSession | null = null;
let mounted = false;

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

function cancelRequest(session: SearchSession): void {
  session.controller?.abort();
  session.controller = null;
  if (session.timer !== null) {
    window.clearTimeout(session.timer);
    session.timer = null;
  }
  session.seq += 1;
  session.detachScroll?.();
  session.detachScroll = null;
  session.view = null;
  session.selected = -1;
  session.query = '';
  session.loaded = 0;
  session.hasMore = false;
  session.nextCursor = null;
  session.paginated = false;
  session.loadingMore = false;
  session.loadError = false;
  session.shell.input.removeAttribute('aria-activedescendant');
}

function closeSearch(session: SearchSession, restoreFocus: boolean): void {
  if (session.closed) return;
  session.closed = true;
  cancelRequest(session);
  if (active === session) active = null;
  const trigger = triggerElement();
  if (trigger) trigger.setAttribute('aria-expanded', 'false');
  session.handle?.close({ restoreFocus });
  session.shell.overlay.remove();
}

function syncSelection(session: SearchSession, next: number): void {
  const options = session.view?.options ?? [];
  const input = session.shell.input;
  if (options.length === 0) {
    session.selected = -1;
    input.removeAttribute('aria-activedescendant');
    return;
  }
  const count = options.length;
  session.selected = ((next % count) + count) % count;
  options.forEach((option, index) => {
    option.setAttribute('aria-selected', index === session.selected ? 'true' : 'false');
  });
  const selected = options[session.selected];
  input.setAttribute('aria-activedescendant', selected.id);
  selected.scrollIntoView({ block: 'nearest' });
}

async function fetchPage(
  session: SearchSession,
  query: string,
  cursor: string | null,
  controller: AbortController,
  scope: SearchScope,
): Promise<SearchResponse> {
  const cursorParam = cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`;
  const url = `${session.prefix}_search?__mirador=search&q=${encodeURIComponent(query)}&scope=${scope}${cursorParam}`;
  const response = await fetch(url, {
    method: 'GET',
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
    signal: controller.signal,
  });
  const text = await response.text();
  let payload: unknown = null;
  try {
    payload = JSON.parse(text);
  } catch {
    payload = null;
  }
  if (!response.ok || !isSearchResponse(payload)) {
    throw new Error('search request failed');
  }
  return payload;
}

/**
 * Follow pages that carry no hits but still report more (a per-page budget can
 * end before the first hit in a sparse tree): a zero-item page with hasMore is
 * not "no results". A repeated cursor aborts instead of looping forever.
 */
async function nextPageWithItems(
  session: SearchSession,
  query: string,
  firstCursor: string | null,
  controller: AbortController,
  scope: SearchScope,
): Promise<SearchResponse> {
  let cursor = firstCursor;
  let payload = await fetchPage(session, query, cursor, controller, scope);
  while (payload.items.length === 0 && payload.hasMore) {
    // isSearchResponse guarantees a non-empty nextCursor whenever hasMore.
    const next = payload.nextCursor;
    if (next === null || next === cursor) throw new Error('non-advancing search cursor');
    cursor = next;
    payload = await fetchPage(session, query, cursor, controller, scope);
  }
  return payload;
}

function attachAutoLoad(session: SearchSession, view: ResultsView): void {
  session.detachScroll?.();
  const onScroll = (): void => maybeAutoLoad(session);
  view.body.addEventListener('scroll', onScroll, { passive: true });
  session.detachScroll = () => view.body.removeEventListener('scroll', onScroll);
}

function maybeAutoLoad(session: SearchSession): void {
  const view = session.view;
  if (!view || session.closed || active !== session) return;
  if (!session.hasMore || session.nextCursor === null || session.loadingMore || session.loadError) return;
  const nearBottom =
    view.body.scrollTop + view.body.clientHeight >=
    view.body.scrollHeight - AUTO_LOAD_THRESHOLD_PX;
  if (nearBottom) void loadMore(session);
}

function scheduleAutoCheck(session: SearchSession): void {
  window.requestAnimationFrame(() => maybeAutoLoad(session));
}

async function runSearch(session: SearchSession, query: string, seq: number): Promise<void> {
  session.controller?.abort();
  const controller = new AbortController();
  session.controller = controller;
  try {
    const scope = session.scope;
    const payload = await nextPageWithItems(session, query, null, controller, scope);
    if (isStale(session, seq, controller) || session.scope !== scope) return;
    if (payload.items.length === 0) {
      cancelRequest(session);
      renderNoResults(session.shell, scope);
      return;
    }
    session.selected = -1;
    session.query = query;
    session.loaded = payload.items.length;
    session.hasMore = payload.hasMore;
    session.nextCursor = payload.nextCursor;
    session.paginated = false;
    session.loadingMore = false;
    session.loadError = false;
    const view = renderResults(session.shell, payload.items, query, {
      scope,
      hasMore: payload.hasMore,
      totalLoaded: payload.items.length,
    });
    session.view = view;
    attachAutoLoad(session, view);
    syncSelection(session, 0);
    scheduleAutoCheck(session);
  } catch {
    if (isStale(session, seq, controller)) return;
    cancelRequest(session);
    renderFailure(session.shell);
  }
}

/**
 * Load one more page when the list reaches the bottom (or retry after a failed
 * page). Loaded results, option IDs and selection are kept; a failure only
 * shows 加载更多失败，请重试 + 重试. Auto-load failures never retry by themselves.
 */
async function loadMore(session: SearchSession): Promise<void> {
  if (session.closed || active !== session) return;
  const view = session.view;
  if (!view || !session.hasMore || session.nextCursor === null || session.loadingMore) return;
  const seq = session.seq;
  const controller = new AbortController();
  session.controller?.abort();
  session.controller = controller;
  session.loadingMore = true;
  session.loadError = false;
  // The status row hides its 重试 button while loading: if focus was on it
  // (manual retry), keep focus in the combobox so keyboard selection continues
  // over the appended options; on failure focus returns to 重试.
  const hadFocus = view.moreWrap.contains(document.activeElement);
  if (hadFocus) session.shell.input.focus();
  setLoadMoreState(view, 'loading');
  try {
    const payload = await nextPageWithItems(session, session.query, session.nextCursor, controller, session.scope);
    if (isStale(session, seq, controller)) return;
    session.loadingMore = false;
    session.loaded += payload.items.length;
    session.paginated = true;
    session.hasMore = payload.hasMore;
    session.nextCursor = payload.nextCursor;
    appendResults(view, payload.items, session.query, {
      hasMore: payload.hasMore,
      paginated: true,
      totalLoaded: session.loaded,
    });
    setLoadMoreState(view, payload.hasMore ? 'more' : 'none');
    if (hadFocus) session.shell.input.focus();
    scheduleAutoCheck(session);
  } catch {
    if (isStale(session, seq, controller)) return;
    session.loadingMore = false;
    session.loadError = true;
    setLoadMoreState(view, 'error');
    if (hadFocus) view.retryButton.focus();
  }
}

function startRequest(session: SearchSession, query: string, immediate: boolean): void {
  cancelRequest(session);
  const seq = session.seq;
  // Keep the panel height while loading so switching scopes or starting a new
  // search does not collapse the dialog for a moment. The next settled state
  // (results / no results / empty / failure) clears the temporary min-height.
  const keepHeight = session.shell.dialog.getBoundingClientRect().height;
  renderLoading(session.shell);
  if (keepHeight > 0) {
    const results = session.shell.results;
    const grow = keepHeight - session.shell.dialog.getBoundingClientRect().height;
    if (grow > 0) {
      results.style.minHeight = `${Math.ceil(results.getBoundingClientRect().height + grow)}px`;
    }
  }
  const fire = (): void => {
    session.timer = null;
    if (session.closed || active !== session || session.seq !== seq) return;
    void runSearch(session, query, seq);
  };
  if (immediate) fire();
  else session.timer = window.setTimeout(fire, SEARCH_DEBOUNCE_MS);
}

function retrySearch(session: SearchSession): void {
  const query = session.shell.input.value.trim();
  if (!query) {
    cancelRequest(session);
    renderEmpty(session.shell, session.scope);
    return;
  }
  startRequest(session, query, true);
}

function onInput(session: SearchSession): void {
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
  const options = session.view?.options ?? [];
  if (options.length === 0) return;
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    const down = event.key === 'ArrowDown';
    const next = session.selected < 0
      ? (down ? 0 : options.length - 1)
      : session.selected + (down ? 1 : -1);
    syncSelection(session, next);
  } else if (event.key === 'Enter') {
    const option = options[session.selected];
    if (option) {
      event.preventDefault();
      option.click();
    }
  }
}

/**
 * 展开全部/收起 one file's matched lines. Selection stays on the same option
 * when possible (its index shifts as lines join/leave `view.options`); if the
 * selected line was collapsed away, selection moves to the file header.
 */
function onExpandClick(session: SearchSession, button: HTMLButtonElement): void {
  const view = session.view;
  if (!view) return;
  const selected = view.options[session.selected] ?? null;
  toggleExpanded(view, button);
  if (!selected) return;
  const index = view.options.indexOf(selected);
  if (index >= 0) {
    session.selected = index;
    return;
  }
  const group = button.closest('.gs-group');
  const header = group?.querySelector<HTMLAnchorElement>('.gs-file') ?? null;
  const headerIndex = header ? view.options.indexOf(header) : 0;
  syncSelection(session, headerIndex >= 0 ? headerIndex : 0);
}

/**
 * Remember the destination row before a file header or a directory hit
 * navigates to its parent directory page. This uses the existing BRW-04
 * dir-return record ({dir, file}) so the directory scrolls the row into view
 * and briefly highlights it. Only file headers and directory rows carry
 * data-gs-path; content-line links open the file itself and record nothing. A
 * plain left click / Enter only (modifier clicks are left to the browser and
 * must not leave a pending highlight for a page not opened here).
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
  session.scope = scope;
  applyScope(session.shell, scope);
  const query = session.shell.input.value.trim();
  // Switching keeps the query, cancels any in-flight page, resets selection /
  // scroll / expanded state and returns focus to the combobox so typing (and
  // arrow selection once results arrive) continues without another click.
  if (!query) {
    cancelRequest(session);
    renderEmpty(session.shell, scope);
    session.shell.input.focus();
    return;
  }
  startRequest(session, query, true);
  session.shell.input.focus();
}

function openSearch(): void {
  if (active || hasOpenNativeDialog()) return;
  const trigger = triggerElement();
  if (!trigger) return;
  const shell = createSearchShell();
  document.body.appendChild(shell.overlay);
  renderEmpty(shell, 'name');
  trigger.setAttribute('aria-expanded', 'true');
  const session: SearchSession = {
    shell,
    handle: null,
    prefix: document.body.dataset.rootPrefix || '/',
    scope: 'name',
    controller: null,
    timer: null,
    seq: 0,
    view: null,
    selected: -1,
    closed: false,
    query: '',
    loaded: 0,
    hasMore: false,
    nextCursor: null,
    paginated: false,
    loadingMore: false,
    loadError: false,
    detachScroll: null,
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
    if (target.closest('[data-gs-retry]')) {
      event.preventDefault();
      retrySearch(session);
      return;
    }
    if (target.closest('[data-gs-more-retry]')) {
      event.preventDefault();
      void loadMore(session);
      return;
    }
    const expand = target.closest('[data-gs-expand]');
    if (expand instanceof HTMLButtonElement) {
      event.preventDefault();
      onExpandClick(session, expand);
      return;
    }
    const link = target.closest<HTMLAnchorElement>('a[href]');
    if (link) {
      if (!event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
        rememberDirectoryTarget(link);
      }
      closeSearch(session, false);
    }
  });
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
    if (active) closeSearch(active, false);
  });
}
