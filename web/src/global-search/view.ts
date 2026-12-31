/**
 * BRW-10 global search view: builds the document-level modal shell and renders
 * every state with DOM nodes only. All file-derived text (paths, snippets) is
 * written through text nodes and highlighted with `<mark>`; no file text ever
 * goes through innerHTML.
 */

export interface SearchLine {
  line: number;
  text: string;
  href: string;
}

export interface SearchItem {
  path: string;
  href: string;
  pathMatch: boolean;
  lineCount: number;
  lines: SearchLine[];
}

export interface SearchResponse {
  items: SearchItem[];
  partial: boolean;
  stop: string;
  hasMore: boolean;
  nextCursor: string | null;
  scannedFiles: number;
  tookMs: number;
}

export interface SearchShell {
  overlay: HTMLDivElement;
  dialog: HTMLDivElement;
  input: HTMLInputElement;
  results: HTMLDivElement;
  foot: HTMLDivElement;
}

/** Rendered results: appended pages mutate this view in place. */
export interface ResultsView {
  /** Every option in DOM order; IDs are `gs-opt-<n>` and never renumbered. */
  options: HTMLAnchorElement[];
  body: HTMLDivElement;
  list: HTMLDivElement;
  summary: HTMLParagraphElement;
  moreWrap: HTMLDivElement;
  moreStatus: HTMLSpanElement;
  moreButton: HTMLButtonElement;
}

export type LoadMoreState = 'more' | 'loading' | 'error' | 'none';

export const SEARCH_COPY = {
  title: '搜索',
  close: '关闭搜索',
  input: '搜索文件名和内容',
  scope: '当前目录 · 跳过隐藏/生成目录、二进制、超大文件与压缩包内部',
  empty: '输入关键词，搜索文件名和文件内容。',
  loading: '正在搜索…',
  loadingMore: '正在加载更多…',
  noResults: '没有找到匹配的文件或内容。',
  failure: '搜索失败，请重试。',
  retry: '重试',
  loadMore: '加载更多',
  loadMoreError: '加载更多失败，请重试',
  more: '仅显示前 3 行',
  keyboardHint: '↑↓ 选择 · Enter 打开 · Esc 关闭',
  summaryFound: (count: number) => `找到 ${count} 个文件`,
  summaryShowing: (count: number) => `已显示 ${count} 个文件`,
  summaryAll: (count: number) => `已显示全部 ${count} 个文件`,
} as const;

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

function appendHighlighted(parent: HTMLElement, text: string, queryLower: string): void {
  let cursor = 0;
  for (const [start, end] of matchSpans(text, queryLower)) {
    if (start > cursor) parent.appendChild(document.createTextNode(text.slice(cursor, start)));
    const mark = document.createElement('mark');
    mark.textContent = text.slice(start, end);
    parent.appendChild(mark);
    cursor = end;
  }
  if (cursor < text.length) parent.appendChild(document.createTextNode(text.slice(cursor)));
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
  field.appendChild(icon('search'));
  const input = el('input', 'gs-input');
  input.id = 'gs-input';
  input.type = 'search';
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-label', SEARCH_COPY.input);
  input.setAttribute('placeholder', SEARCH_COPY.input);
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', 'gs-results');
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('autocomplete', 'off');
  input.setAttribute('spellcheck', 'false');
  input.setAttribute('maxlength', '100');
  field.appendChild(input);
  dialog.appendChild(field);
  dialog.appendChild(el('p', 'gs-scope', SEARCH_COPY.scope));

  const results = el('div', 'gs-results');
  dialog.appendChild(results);
  const foot = el('div', 'gs-foot', SEARCH_COPY.keyboardHint);
  foot.hidden = true;
  dialog.appendChild(foot);
  overlay.appendChild(dialog);
  return { overlay, dialog, input, results, foot };
}

function resetState(shell: SearchShell, kind: string): { body: HTMLDivElement; state: HTMLDivElement } {
  shell.results.replaceChildren();
  shell.results.removeAttribute('aria-busy');
  shell.results.setAttribute('data-state', kind);
  shell.foot.hidden = true;
  shell.input.setAttribute('aria-expanded', 'false');
  shell.input.removeAttribute('aria-activedescendant');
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

export function renderEmpty(shell: SearchShell): void {
  const { state } = resetState(shell, 'empty');
  state.appendChild(stateIcon('search'));
  state.appendChild(el('p', 'gs-state-text', SEARCH_COPY.empty));
}

export function renderLoading(shell: SearchShell): void {
  const { state } = resetState(shell, 'loading');
  shell.results.setAttribute('aria-busy', 'true');
  state.setAttribute('role', 'status');
  state.setAttribute('aria-live', 'polite');
  const spinner = el('span', 'gs-spinner');
  spinner.setAttribute('aria-hidden', 'true');
  state.appendChild(spinner);
  state.appendChild(el('p', 'gs-state-text', SEARCH_COPY.loading));
}

export function renderNoResults(shell: SearchShell): void {
  const { state } = resetState(shell, 'no-results');
  state.setAttribute('role', 'status');
  state.appendChild(stateIcon('search'));
  state.appendChild(el('p', 'gs-state-text', SEARCH_COPY.noResults));
}

export function renderFailure(shell: SearchShell): void {
  const { state } = resetState(shell, 'failure');
  state.setAttribute('role', 'alert');
  state.appendChild(stateIcon('error'));
  state.appendChild(el('p', 'gs-state-text', SEARCH_COPY.failure));
  const retry = el('button', 'action primary gs-retry');
  retry.type = 'button';
  retry.setAttribute('data-gs-retry', '');
  retry.appendChild(icon('refresh'));
  retry.appendChild(document.createTextNode(SEARCH_COPY.retry));
  state.appendChild(retry);
}

function summaryText(hasMore: boolean, totalLoaded: number, paginated: boolean): string {
  if (hasMore) return SEARCH_COPY.summaryShowing(totalLoaded);
  return paginated ? SEARCH_COPY.summaryAll(totalLoaded) : SEARCH_COPY.summaryFound(totalLoaded);
}

function makeOption(
  view: ResultsView,
  href: string,
  label: string,
  className: string,
): HTMLAnchorElement {
  const link = el('a', className);
  // IDs follow the DOM/option order across appended pages and are never reused.
  link.id = `gs-opt-${view.options.length + 1}`;
  link.setAttribute('role', 'option');
  link.setAttribute('href', href);
  link.setAttribute('aria-label', label);
  link.setAttribute('aria-selected', 'false');
  link.setAttribute('data-loading-scene', 'generic');
  view.options.push(link);
  return link;
}

function buildGroup(view: ResultsView, item: SearchItem, queryLower: string): HTMLDivElement {
  const group = el('div', 'gs-group');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', item.path);
  const header = makeOption(view, item.href, `打开 ${item.path}`, 'gs-item gs-file');
  header.appendChild(icon('draft', 'gs-file-icon'));
  const path = el('span', 'gs-file-path');
  appendHighlighted(path, item.path, queryLower);
  header.appendChild(path);
  if (item.lineCount > 0) {
    const count = el('span', 'gs-file-count', `${item.lineCount} 行`);
    count.setAttribute('aria-hidden', 'true');
    header.appendChild(count);
  }
  group.appendChild(header);
  for (const line of item.lines) {
    const row = makeOption(
      view,
      line.href,
      `打开 ${item.path} 第 ${line.line} 行`,
      'gs-item gs-line',
    );
    const number = el('span', 'gs-line-no', String(line.line));
    number.setAttribute('aria-hidden', 'true');
    row.appendChild(number);
    const text = el('span', 'gs-line-text');
    appendHighlighted(text, line.text, queryLower);
    row.appendChild(text);
    group.appendChild(row);
  }
  if (item.lineCount > 3) group.appendChild(el('p', 'gs-more', SEARCH_COPY.more));
  return group;
}

/** Append one page's groups (path matches first, then content matches). */
function appendSections(view: ResultsView, items: SearchItem[], queryLower: string): void {
  const pathItems = items.filter((item) => item.pathMatch);
  const contentItems = items.filter((item) => !item.pathMatch);
  for (const sectionItems of [pathItems, contentItems]) {
    if (sectionItems.length === 0) continue;
    const section = el('div', 'gs-section');
    section.setAttribute('role', 'presentation');
    // Pages are appended whole (path section, then content section) so DOM
    // order and option IDs stay in page order; the kind lets CSS avoid a
    // duplicate divider between same-kind sections of adjacent pages.
    section.setAttribute('data-gs-section', sectionItems === pathItems ? 'path' : 'content');
    for (const item of sectionItems) section.appendChild(buildGroup(view, item, queryLower));
    view.list.appendChild(section);
  }
}

/**
 * Load-more footer state. The footer is a sibling after the listbox (never an
 * option), so the listbox keeps only options/groups; its status region
 * announces loading/failure. While loading, the button stays visible but
 * disabled; callers move focus off the footer before entering that state so
 * disabling the button cannot drop focus.
 */
export function setLoadMoreState(view: ResultsView, state: LoadMoreState): void {
  const { body, moreWrap, moreStatus, moreButton } = view;
  moreWrap.hidden = state === 'none';
  // ARIA boolean attributes need the literal value "true" (an empty
  // attribute value would read as false); remove it in every other state.
  if (state === 'loading') body.setAttribute('aria-busy', 'true');
  else body.removeAttribute('aria-busy');
  moreStatus.replaceChildren();
  moreStatus.hidden = state === 'more' || state === 'none';
  moreButton.hidden = state === 'none';
  moreButton.disabled = state === 'loading';
  if (state === 'more') {
    moreButton.textContent = SEARCH_COPY.loadMore;
  } else if (state === 'loading') {
    moreButton.textContent = SEARCH_COPY.loadMore;
    const spinner = el('span', 'gs-spinner gs-more-spinner');
    spinner.setAttribute('aria-hidden', 'true');
    moreStatus.appendChild(spinner);
    moreStatus.appendChild(document.createTextNode(SEARCH_COPY.loadingMore));
  } else if (state === 'error') {
    moreStatus.appendChild(icon('error', 'gs-more-icon'));
    moreStatus.appendChild(document.createTextNode(SEARCH_COPY.loadMoreError));
    moreButton.textContent = SEARCH_COPY.retry;
  }
}

/**
 * Render the first page of results and the load-more footer. The summary says
 * 找到 N 个文件 when this page completes the walk and 已显示 N 个文件 while
 * more pages remain.
 */
export function renderResults(
  shell: SearchShell,
  items: SearchItem[],
  query: string,
  options: { hasMore: boolean; totalLoaded: number },
): ResultsView {
  const queryLower = query.toLowerCase();
  shell.results.replaceChildren();
  shell.results.removeAttribute('aria-busy');
  shell.results.setAttribute('data-state', 'results');
  const status = el('div', 'gs-status');
  const summary = el('p', 'gs-summary', summaryText(options.hasMore, options.totalLoaded, false));
  summary.setAttribute('role', 'status');
  summary.setAttribute('aria-live', 'polite');
  status.appendChild(summary);
  shell.results.appendChild(status);

  const body = el('div', 'gs-body');
  body.id = 'gs-results';
  body.setAttribute('role', 'listbox');
  body.setAttribute('aria-labelledby', 'gs-title');
  const list = el('div', 'gs-list');
  list.setAttribute('role', 'presentation');
  body.appendChild(list);
  shell.results.appendChild(body);

  const moreWrap = el('div', 'gs-more-wrap');
  const moreStatus = el('span', 'gs-more-status');
  moreStatus.setAttribute('data-gs-more-status', '');
  moreStatus.setAttribute('role', 'status');
  moreStatus.setAttribute('aria-live', 'polite');
  moreStatus.hidden = true;
  const moreButton = el('button', 'action gs-more-btn');
  moreButton.type = 'button';
  moreButton.setAttribute('data-gs-more', '');
  moreButton.textContent = SEARCH_COPY.loadMore;
  moreWrap.appendChild(moreStatus);
  moreWrap.appendChild(moreButton);
  shell.results.appendChild(moreWrap);

  const view: ResultsView = { options: [], body, list, summary, moreWrap, moreStatus, moreButton };
  appendSections(view, items, queryLower);
  setLoadMoreState(view, options.hasMore ? 'more' : 'none');
  shell.foot.hidden = false;
  shell.input.setAttribute('aria-expanded', 'true');
  return view;
}

/**
 * Append one more page in place and update the summary. Existing nodes, option
 * IDs, selection and scroll position are left untouched.
 */
export function appendResults(
  view: ResultsView,
  items: SearchItem[],
  query: string,
  options: { hasMore: boolean; paginated: boolean; totalLoaded: number },
): void {
  if (items.length > 0) appendSections(view, items, query.toLowerCase());
  view.summary.textContent = summaryText(options.hasMore, options.totalLoaded, options.paginated);
}

export function isSearchResponse(value: unknown): value is SearchResponse {
  if (typeof value !== 'object' || value === null) return false;
  const data = value as Record<string, unknown>;
  if (!Array.isArray(data.items) || typeof data.partial !== 'boolean') return false;
  if (typeof data.stop !== 'string' || typeof data.scannedFiles !== 'number' || typeof data.tookMs !== 'number') {
    return false;
  }
  // Pagination fields are mandatory: hasMore must name the next cursor, and a
  // terminal page must carry null (a malformed response fails the search).
  if (typeof data.hasMore !== 'boolean') return false;
  if (data.hasMore) {
    if (typeof data.nextCursor !== 'string' || data.nextCursor.length === 0) return false;
  } else if (data.nextCursor !== null) {
    return false;
  }
  for (const raw of data.items) {
    if (typeof raw !== 'object' || raw === null) return false;
    const item = raw as Record<string, unknown>;
    if (typeof item.path !== 'string' || typeof item.href !== 'string' || typeof item.pathMatch !== 'boolean') {
      return false;
    }
    if (typeof item.lineCount !== 'number' || !Array.isArray(item.lines)) return false;
    for (const rawLine of item.lines) {
      if (typeof rawLine !== 'object' || rawLine === null) return false;
      const line = rawLine as Record<string, unknown>;
      if (typeof line.line !== 'number' || typeof line.text !== 'string' || typeof line.href !== 'string') {
        return false;
      }
    }
  }
  return true;
}
