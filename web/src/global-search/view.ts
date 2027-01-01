/**
 * BRW-10 global search view: builds the document-level modal shell and renders
 * every state with DOM nodes only. All file-derived text (paths, snippets) is
 * written through text nodes and highlighted with `<mark>`; no file text ever
 * goes through innerHTML.
 *
 * Both scopes use the same windowed list: fixed-height rows are absolutely
 * positioned inside a list whose height is total × row height, and only the
 * viewport slice (±6 rows) stays in the DOM. Content
 * rows show a match snippet + file name/line number; name rows keep the
 * file/directory icon + path layout. Streamed hits append data per hit and
 * coalesce summary/window updates into one animation frame.
 */

/** One matched physical line from the content scope (full line text, locate flag). */
export interface SearchLineHit {
  kind: 'line';
  path: string;
  line: number;
  text: string;
  href: string;
  /** False when the file exceeds --max-preview: the link only opens the file. */
  locate: boolean;
}

/** One name-scope hit (file or directory row); name hits never carry content lines. */
export interface SearchNameItem {
  kind: 'file' | 'dir';
  path: string;
  href: string;
  pathMatch: boolean;
  lineCount: number;
  lines: unknown[];
}

export type SearchItem = SearchLineHit | SearchNameItem;

/** One parsed NDJSON stream event from the single search stream API. */
export type SearchEvent =
  | { type: 'hit'; item: SearchItem }
  | { type: 'progress'; scannedFiles: number }
  | { type: 'done'; stop: string; scannedFiles: number; tookMs: number }
  | { type: 'error'; error: string };

export type SearchScope = 'name' | 'content';

/** Failure kind: HTTP 503 busy shows the busy copy; everything else keeps the generic copy. */
export type SearchFailure = 'generic' | 'busy';

export interface SearchShell {
  overlay: HTMLDivElement;
  dialog: HTMLDivElement;
  input: HTMLInputElement;
  tabs: HTMLDivElement;
  scopeButtons: Record<SearchScope, HTMLButtonElement>;
  results: HTMLDivElement;
  foot: HTMLDivElement;
  /** Leading magnifier button; clicking it submits the current query. */
  searchButton: HTMLButtonElement;
  /** Visible primary 搜索 button at the end of the field; same submit action. */
  searchTextButton: HTMLButtonElement;
}

/** One content-scope row: the full physical line is kept for restore/search. */
export interface FlatRow {
  path: string;
  fileName: string;
  line: number;
  text: string;
  href: string;
  locate: boolean;
}

/** Rendered results: streamed hits append to this view in place. */
export interface ResultsView {
  /** Scope this page was rendered for; copy and row layout depend on it. */
  scope: SearchScope;
  /** Lowercased query used to highlight and to build each row's display window. */
  queryLower: string;
  body: HTMLDivElement;
  list: HTMLDivElement;
  summary: HTMLParagraphElement;
  moreWrap: HTMLDivElement;
  moreStatus: HTMLSpanElement;
  retryButton: HTMLButtonElement;
  /** Name scope: full hit data in arrival order (never truncated). */
  items: SearchNameItem[];
  /** Content scope: full matched-line data in arrival order (never truncated). */
  rows: FlatRow[];
  /** Number of received results (items.length / rows.length). */
  total: number;
  /** Fixed row height read from the `--gs-flat-row-h` CSS variable. */
  rowHeight: number;
  /** Rendered row nodes keyed by row index (current window). */
  rowNodes: Map<number, HTMLAnchorElement>;
  /** Pending animation frame coalescing summary/window updates. */
  raf: number | null;
  /** Latest streamed count waiting to be written to the summary. */
  pendingReceived: number | null;
  /** True once the view was disposed; no further renders happen. */
  disposed: boolean;
  /** Teardown for the scroll/resize listeners. */
  dispose: (() => void) | null;
}

/** Rows rendered beyond the viewport on each side. */
export const SEARCH_FLAT_BUFFER = 6;
/** Display window starts this many characters before the first match. */
export const SEARCH_SNIPPET_BEFORE = 24;
/** Display window shows at most about this many characters of the full line. */
export const SEARCH_SNIPPET_CHARS = 280;
/** Name-row path window starts this many characters before the first match. */
export const SEARCH_NAME_BEFORE = 12;
/** Name-row path window shows at most about this many characters. */
export const SEARCH_NAME_CHARS = 160;
/** Fallback row height when `--gs-flat-row-h` cannot be read (matches base CSS). */
export const SEARCH_FLAT_ROW_FALLBACK = 44;

/** Fixed bottom status row: searching (spinner + 正在搜索…), failed (+ 重试) or hidden. */
export type StreamRowState = 'searching' | 'failed' | 'none';

export const SEARCH_COPY = {
  title: '搜索',
  close: '关闭搜索',
  tabsLabel: '搜索范围',
  scopeLabel: { name: '名称', content: '内容' },
  name: {
    input: '搜索文件名或目录名',
    empty: '输入关键词，按 Enter 或点击搜索，搜索文件名或目录名。',
    noResults: '没有找到匹配的文件或目录。',
    foot: 'Enter 搜索 · Esc 关闭',
    summaryFound: (count: number) => `找到 ${count} 个结果`,
    summaryStreaming: (count: number) => `已找到 ${count} 个结果`,
  },
  content: {
    input: '搜索文件内容',
    empty: '输入关键词，按 Enter 或点击搜索，搜索文件内容。',
    noResults: '没有找到匹配的内容。',
    foot: 'Enter 搜索 · Esc 关闭',
    summaryFound: (count: number) => `找到 ${count} 条匹配`,
    summaryStreaming: (count: number) => `已找到 ${count} 条匹配`,
  },
  loading: '正在搜索…',
  failure: '搜索失败，请重试。',
  busy: '当前操作较多，请稍后重试。',
  retry: '重试',
} as const;

/** Pick the failure copy: busy (HTTP 503) or the generic search failure copy. */
function failureText(failure: SearchFailure): string {
  return failure === 'busy' ? SEARCH_COPY.busy : SEARCH_COPY.failure;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function icon(name: string, className?: string): HTMLSpanElement {
  const node = el(
    'span',
    className ? `icon material-symbols-rounded ${className}` : 'icon material-symbols-rounded',
  );
  node.setAttribute('data-icon', name);
  node.setAttribute('aria-hidden', 'true');
  return node;
}

interface LowerEntry {
  lowerStart: number;
  origStart: number;
  origEnd: number;
}

/** Lowercase map matching the server's literal case-insensitive rule. */
function lowerMap(text: string): { lower: string; entries: LowerEntry[] } {
  let concat = '';
  const entries: LowerEntry[] = [];
  let origOffset = 0;
  for (const ch of text) {
    entries.push({ lowerStart: concat.length, origStart: origOffset, origEnd: origOffset + ch.length });
    concat += ch.toLowerCase();
    origOffset += ch.length;
  }
  const lower = text.toLowerCase();
  // Context-sensitive mappings (for example Greek final sigma) keep lengths
  // identical; fall back to per-character output if a runtime ever differs.
  return { lower: lower.length === concat.length ? lower : concat, entries };
}

function matchSpans(text: string, queryLower: string): Array<[number, number]> {
  if (!queryLower) return [];
  const { lower, entries } = lowerMap(text);
  const spans: Array<[number, number]> = [];
  let from = 0;
  while (from < lower.length) {
    const at = lower.indexOf(queryLower, from);
    if (at < 0) break;
    const end = at + queryLower.length;
    let startEntry = entries[entries.length - 1];
    for (const entry of entries) {
      if (entry.lowerStart <= at) startEntry = entry;
      else break;
    }
    let endEntry: LowerEntry | null = null;
    for (const entry of entries) {
      if (entry.lowerStart >= end) {
        endEntry = entry;
        break;
      }
    }
    const span: [number, number] = [startEntry.origStart, endEntry ? endEntry.origStart : text.length];
    const previous = spans[spans.length - 1];
    if (previous && span[0] < previous[1]) previous[1] = Math.max(previous[1], span[1]);
    else spans.push(span);
    from = end;
  }
  return spans;
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

/**
 * Build the single-line display window for a full physical line or a name
 * path. The first match is kept in view by starting up to `before` characters
 * before it, the window stops after about `chars` characters (never inside a
 * match), and `…` marks omitted text on either side. Only the display is
 * trimmed: the full line/path stays in the data and in the row title/aria.
 * Lines/paths without a match fall back to their start.
 */
function appendMatchWindow(parent: HTMLElement, text: string, queryLower: string, before: number, chars: number): void {
  const spans = matchSpans(text, queryLower);
  const firstStart = spans.length > 0 ? spans[0][0] : 0;
  let start = firstStart > before ? firstStart - before : 0;
  if (start > 0 && isLowSurrogate(text.charCodeAt(start))) start -= 1;
  let end = Math.min(text.length, start + chars);
  if (end < text.length) {
    let firstVisible = true;
    for (const [spanStart, spanEnd] of spans) {
      if (spanEnd <= start) continue;
      if (spanStart >= end) break;
      if (spanEnd > end) {
        // Always keep the first visible match whole, even when the query is
        // longer than the window; later matches stop before being cut.
        end = firstVisible ? Math.min(text.length, spanEnd) : spanStart;
        break;
      }
      firstVisible = false;
    }
  }
  if (end < text.length && end > start && isHighSurrogate(text.charCodeAt(end - 1))) end -= 1;
  if (start > 0) parent.appendChild(document.createTextNode('…'));
  let cursor = start;
  for (const [spanStart, spanEnd] of spans) {
    if (spanEnd <= start) continue;
    if (spanStart >= end) break;
    const from = Math.max(spanStart, start);
    if (from > cursor) parent.appendChild(document.createTextNode(text.slice(cursor, from)));
    const to = Math.min(spanEnd, end);
    const mark = document.createElement('mark');
    mark.textContent = text.slice(from, to);
    parent.appendChild(mark);
    cursor = to;
  }
  if (cursor < end) parent.appendChild(document.createTextNode(text.slice(cursor, end)));
  if (end < text.length) parent.appendChild(document.createTextNode('…'));
}

/** Content snippet window: up to 24 chars before the first match, ~280 chars. */
function appendFlatSnippet(parent: HTMLElement, text: string, queryLower: string): void {
  appendMatchWindow(parent, text, queryLower, SEARCH_SNIPPET_BEFORE, SEARCH_SNIPPET_CHARS);
}

/** Name path window: keeps the matched path position visible on long names. */
function appendNamePath(parent: HTMLElement, text: string, queryLower: string): void {
  appendMatchWindow(parent, text, queryLower, SEARCH_NAME_BEFORE, SEARCH_NAME_CHARS);
}

export function createSearchShell(): SearchShell {
  const overlay = el('div', 'gs-overlay');
  overlay.setAttribute('data-gs-overlay', '');
  const dialog = el('div', 'gs-dialog');
  dialog.id = 'gs-dialog';
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-labelledby', 'gs-title');
  dialog.setAttribute('tabindex', '-1');

  const head = el('div', 'gs-head');
  const title = el('h2', 'gs-title', SEARCH_COPY.title);
  title.id = 'gs-title';
  head.appendChild(title);
  const close = el('button', 'gs-close');
  close.type = 'button';
  close.setAttribute('aria-label', SEARCH_COPY.close);
  close.setAttribute('data-gs-close', '');
  close.appendChild(icon('close'));
  head.appendChild(close);
  dialog.appendChild(head);

  const field = el('div', 'gs-field');
  const searchButton = el('button', 'gs-submit');
  searchButton.type = 'button';
  searchButton.setAttribute('aria-label', SEARCH_COPY.title);
  searchButton.setAttribute('title', SEARCH_COPY.title);
  searchButton.setAttribute('data-gs-search', '');
  searchButton.appendChild(icon('search'));
  field.appendChild(searchButton);
  const input = el('input', 'gs-input');
  input.id = 'gs-input';
  input.type = 'search';
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-label', SEARCH_COPY.name.input);
  input.setAttribute('placeholder', SEARCH_COPY.name.input);
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', 'gs-results');
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('autocomplete', 'off');
  input.setAttribute('spellcheck', 'false');
  field.appendChild(input);
  const searchTextButton = el('button', 'action primary gs-submit-text');
  searchTextButton.type = 'button';
  searchTextButton.setAttribute('data-gs-submit-text', '');
  searchTextButton.textContent = SEARCH_COPY.title;
  field.appendChild(searchTextButton);
  dialog.appendChild(field);

  // Scope tabs sit directly under the input; there is no scope hint line.
  // They are real tabs: clickable, arrow keys move between them while focus
  // is on the tablist, and switching returns focus to the combobox.
  const tabs = el('div', 'gs-tabs');
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', SEARCH_COPY.tabsLabel);
  const makeTab = (scope: SearchScope): HTMLButtonElement => {
    const button = el('button', 'gs-tab');
    button.type = 'button';
    button.id = `gs-tab-${scope}`;
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-controls', 'gs-results');
    button.setAttribute('data-gs-scope', scope);
    button.textContent = SEARCH_COPY.scopeLabel[scope];
    tabs.appendChild(button);
    return button;
  };
  const scopeButtons: Record<SearchScope, HTMLButtonElement> = {
    name: makeTab('name'),
    content: makeTab('content'),
  };
  dialog.appendChild(tabs);

  const results = el('div', 'gs-results');
  dialog.appendChild(results);
  const foot = el('div', 'gs-foot', SEARCH_COPY.name.foot);
  foot.hidden = true;
  dialog.appendChild(foot);
  overlay.appendChild(dialog);
  const shell: SearchShell = { overlay, dialog, input, tabs, scopeButtons, results, foot, searchButton, searchTextButton };
  applyScope(shell, 'name');
  return shell;
}

/** Reflect the active scope in tabs, combobox copy and the footer hint. */
export function applyScope(shell: SearchShell, scope: SearchScope): void {
  for (const key of ['name', 'content'] as const) {
    const button = shell.scopeButtons[key];
    const active = key === scope;
    button.setAttribute('aria-selected', active ? 'true' : 'false');
    button.classList.toggle('is-active', active);
    button.tabIndex = active ? 0 : -1;
  }
  const copy = SEARCH_COPY[scope];
  shell.input.setAttribute('aria-label', copy.input);
  shell.input.setAttribute('placeholder', copy.input);
  shell.foot.textContent = copy.foot;
}

function resetState(shell: SearchShell, kind: string): { body: HTMLDivElement; state: HTMLDivElement } {
  // A streaming/loading state may carry a temporary min-height to keep the panel
  // steady; every settled state (empty/no-results/failure) drops it again.
  shell.results.style.minHeight = '';
  shell.results.replaceChildren();
  shell.results.removeAttribute('aria-busy');
  shell.results.setAttribute('data-state', kind);
  shell.foot.hidden = true;
  shell.input.setAttribute('aria-expanded', 'false');
  const body = el('div', 'gs-body');
  body.id = 'gs-results';
  const state = el('div', `gs-state gs-state-${kind === 'failure' ? 'error' : kind}`);
  body.appendChild(state);
  shell.results.appendChild(body);
  return { body, state };
}

function stateIcon(name: string): HTMLSpanElement {
  const wrap = el('span', 'gs-state-icon');
  wrap.setAttribute('aria-hidden', 'true');
  wrap.appendChild(icon(name));
  return wrap;
}

export function renderEmpty(shell: SearchShell, scope: SearchScope): void {
  const { state } = resetState(shell, 'empty');
  state.appendChild(stateIcon('search'));
  state.appendChild(el('p', 'gs-state-text', SEARCH_COPY[scope].empty));
}

export function renderNoResults(shell: SearchShell, scope: SearchScope): void {
  const { state } = resetState(shell, 'no-results');
  state.setAttribute('role', 'status');
  state.appendChild(stateIcon('search'));
  state.appendChild(el('p', 'gs-state-text', SEARCH_COPY[scope].noResults));
}

export function renderFailure(shell: SearchShell, failure: SearchFailure = 'generic'): void {
  const { state } = resetState(shell, 'failure');
  state.setAttribute('role', 'alert');
  state.appendChild(stateIcon('error'));
  state.appendChild(el('p', 'gs-state-text', failureText(failure)));
  const retry = el('button', 'action primary gs-retry');
  retry.type = 'button';
  retry.setAttribute('data-gs-retry', '');
  retry.appendChild(icon('refresh'));
  retry.appendChild(document.createTextNode(SEARCH_COPY.retry));
  state.appendChild(retry);
}

/**
 * Fixed bottom status row state. The row is a sibling after the listbox (never
 * an option, never inside the scroller), so it stays pinned at the bottom of
 * the results area while the list grows above it; the listbox keeps only
 * options. There is no stop button: only a failed stream shows 重试.
 */
export function setStreamRow(
  view: ResultsView,
  state: StreamRowState,
  failure: SearchFailure = 'generic',
): void {
  const { body, moreWrap, moreStatus, retryButton } = view;
  moreWrap.hidden = state === 'none';
  // ARIA boolean attributes need the literal value "true" (an empty
  // attribute value would read as false); remove it in every other state.
  if (state === 'searching') body.setAttribute('aria-busy', 'true');
  else body.removeAttribute('aria-busy');
  moreStatus.replaceChildren();
  // Searching shows the spinner + 正在搜索…, failed shows the error icon + the
  // failure copy (搜索失败，请重试。 or the 503 busy copy) alongside 重试; only
  // the idle state hides the status.
  moreStatus.hidden = state === 'none';
  retryButton.hidden = state !== 'failed';
  retryButton.disabled = false;
  if (state === 'searching') {
    const spinner = el('span', 'gs-spinner gs-more-spinner');
    spinner.setAttribute('aria-hidden', 'true');
    moreStatus.appendChild(spinner);
    moreStatus.appendChild(document.createTextNode(SEARCH_COPY.loading));
  } else if (state === 'failed') {
    moreStatus.appendChild(icon('error', 'gs-more-icon'));
    moreStatus.appendChild(document.createTextNode(failureText(failure)));
    retryButton.textContent = SEARCH_COPY.retry;
  }
}

function readRowHeight(list: HTMLElement): number {
  const raw = getComputedStyle(list).getPropertyValue('--gs-flat-row-h').trim();
  const parsed = Number.parseFloat(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : SEARCH_FLAT_ROW_FALLBACK;
}

/** Build the streaming results frame (summary + listbox + fixed bottom row). */
function buildResultsFrame(shell: SearchShell, scope: SearchScope, query: string): ResultsView {
  applyScope(shell, scope);
  const results = shell.results;
  results.replaceChildren();
  results.setAttribute('data-state', 'results');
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
  moreStatus.setAttribute('data-gs-more-status', '');
  moreStatus.setAttribute('role', 'status');
  moreStatus.setAttribute('aria-live', 'polite');
  moreStatus.hidden = true;
  const retryButton = el('button', 'action gs-more-retry');
  retryButton.type = 'button';
  retryButton.setAttribute('data-gs-more-retry', '');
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
function buildNameRow(view: ResultsView, index: number, item: SearchNameItem): HTMLAnchorElement {
  const dir = item.kind === 'dir';
  const row = el('a', dir ? 'gs-item gs-name-row gs-dir' : 'gs-item gs-name-row gs-file');
  row.id = `gs-opt-${index + 1}`;
  row.setAttribute('role', 'option');
  row.setAttribute('href', item.href);
  row.setAttribute('aria-label', dir ? `打开 ${item.path} 的上级目录` : `打开 ${item.path} 所在目录`);
  row.setAttribute('title', dir ? `${item.path}/` : item.path);
  row.setAttribute('aria-selected', 'false');
  row.setAttribute('data-loading-scene', 'generic');
  // Carries the root-relative path so the click handler can record which row
  // the destination directory page should center + highlight (BRW-04 record).
  row.setAttribute('data-gs-path', item.path);
  row.style.top = `${index * view.rowHeight}px`;
  row.appendChild(icon(dir ? 'folder' : 'draft', 'gs-file-icon'));
  const path = el('span', 'gs-file-path');
  appendNamePath(path, dir ? `${item.path}/` : item.path, view.queryLower);
  row.appendChild(path);
  return row;
}

/** One content-scope row: match snippet on the left, file name + line number right. */
function buildFlatRow(view: ResultsView, index: number, row: FlatRow): HTMLAnchorElement {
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
  link.setAttribute('data-loading-scene', 'generic');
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

function buildRow(view: ResultsView, index: number): HTMLAnchorElement {
  return view.scope === 'content'
    ? buildFlatRow(view, index, view.rows[index])
    : buildNameRow(view, index, view.items[index]);
}

/** Rows currently worth rendering: the viewport slice ±6. */
function visibleIndices(view: ResultsView): number[] {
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
function renderWindow(view: ResultsView): void {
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
function flushPending(view: ResultsView): void {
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
function scheduleResultsUpdate(view: ResultsView, received: number): void {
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Validate one hit item from the stream (line hit or name row). */
export function isSearchItem(value: unknown): value is SearchItem {
  if (!isRecord(value)) return false;
  const item = value;
  if (item.kind === 'line') {
    return (
      typeof item.path === 'string' &&
      typeof item.line === 'number' &&
      Number.isInteger(item.line) &&
      item.line >= 1 &&
      typeof item.text === 'string' &&
      typeof item.href === 'string' &&
      typeof item.locate === 'boolean'
    );
  }
  if (item.kind !== 'file' && item.kind !== 'dir') return false;
  if (typeof item.path !== 'string' || typeof item.href !== 'string' || typeof item.pathMatch !== 'boolean') {
    return false;
  }
  if (typeof item.lineCount !== 'number' || !Array.isArray(item.lines)) return false;
  // Directory hits are path-only: always path matches, never content lines.
  if (item.kind === 'dir' && (item.pathMatch !== true || item.lineCount !== 0 || item.lines.length !== 0)) {
    return false;
  }
  return true;
}

export function parseSearchEvent(line: string): SearchEvent {
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    throw new Error('malformed search event');
  }
  if (!isRecord(raw) || typeof raw.type !== 'string') throw new Error('malformed search event');
  switch (raw.type) {
    case 'hit':
      if (!isSearchItem(raw.item)) throw new Error('malformed search hit');
      return { type: 'hit', item: raw.item };
    case 'progress':
      if (typeof raw.scannedFiles !== 'number' || !Number.isFinite(raw.scannedFiles) || raw.scannedFiles < 0) {
        throw new Error('malformed search progress');
      }
      return { type: 'progress', scannedFiles: raw.scannedFiles };
    case 'done':
      if (typeof raw.stop !== 'string' || typeof raw.scannedFiles !== 'number' || typeof raw.tookMs !== 'number') {
        throw new Error('malformed search done');
      }
      return { type: 'done', stop: raw.stop, scannedFiles: raw.scannedFiles, tookMs: raw.tookMs };
    case 'error':
      if (typeof raw.error !== 'string') throw new Error('malformed search error');
      return { type: 'error', error: raw.error };
    default:
      throw new Error('unknown search event');
  }
}
