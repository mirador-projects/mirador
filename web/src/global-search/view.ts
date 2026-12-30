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

export const SEARCH_COPY = {
  title: '搜索',
  close: '关闭搜索',
  input: '搜索文件名和内容',
  scope: '当前目录 · 跳过隐藏/生成目录、二进制、超大文件与压缩包内部',
  empty: '输入关键词，搜索文件名和文件内容。',
  loading: '正在搜索…',
  noResults: '没有找到匹配的文件或内容。',
  partialNote: '搜索范围较大。请换一个更具体的关键词。',
  failure: '搜索失败，请重试。',
  retry: '重试',
  more: '仅显示前 3 行',
  keyboardHint: '↑↓ 选择 · Enter 打开 · Esc 关闭',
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

export function renderResults(
  shell: SearchShell,
  items: SearchItem[],
  partial: boolean,
  query: string,
): { options: HTMLAnchorElement[] } {
  if (items.length === 0) {
    renderNoResults(shell);
    return { options: [] };
  }
  const queryLower = query.toLowerCase();
  shell.results.replaceChildren();
  shell.results.removeAttribute('aria-busy');
  shell.results.setAttribute('data-state', partial ? 'partial' : 'results');
  const options: HTMLAnchorElement[] = [];
  const status = el('div', 'gs-status');
  const summaryText = partial
    ? `显示 ${items.length} 个文件，结果可能不完整`
    : `找到 ${items.length} 个文件`;
  const summary = el('p', 'gs-summary', summaryText);
  summary.setAttribute('role', 'status');
  summary.setAttribute('aria-live', 'polite');
  status.appendChild(summary);
  if (partial) {
    const notice = el('p', 'gs-notice');
    notice.appendChild(icon('info'));
    notice.appendChild(el('span', 'gs-notice-text', SEARCH_COPY.partialNote));
    status.appendChild(notice);
  }
  shell.results.appendChild(status);

  const body = el('div', 'gs-body');
  body.id = 'gs-results';
  body.setAttribute('role', 'listbox');
  body.setAttribute('aria-labelledby', 'gs-title');
  const list = el('div', 'gs-list');
  list.setAttribute('role', 'presentation');

  const makeOption = (href: string, label: string, className: string): HTMLAnchorElement => {
    const link = el('a', className);
    link.id = `gs-opt-${options.length + 1}`;
    link.setAttribute('role', 'option');
    link.setAttribute('href', href);
    link.setAttribute('aria-label', label);
    link.setAttribute('aria-selected', 'false');
    link.setAttribute('data-loading-scene', 'generic');
    options.push(link);
    return link;
  };

  const buildGroup = (item: SearchItem): HTMLDivElement => {
    const group = el('div', 'gs-group');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', item.path);
    const header = makeOption(item.href, `打开 ${item.path}`, 'gs-item gs-file');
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
  };

  const pathItems = items.filter((item) => item.pathMatch);
  const contentItems = items.filter((item) => !item.pathMatch);
  for (const sectionItems of [pathItems, contentItems]) {
    if (sectionItems.length === 0) continue;
    const section = el('div', 'gs-section');
    section.setAttribute('role', 'presentation');
    for (const item of sectionItems) section.appendChild(buildGroup(item));
    list.appendChild(section);
  }
  body.appendChild(list);
  shell.results.appendChild(body);
  shell.foot.hidden = false;
  shell.input.setAttribute('aria-expanded', 'true');
  return { options };
}

export function isSearchResponse(value: unknown): value is SearchResponse {
  if (typeof value !== 'object' || value === null) return false;
  const data = value as Record<string, unknown>;
  if (!Array.isArray(data.items) || typeof data.partial !== 'boolean') return false;
  if (typeof data.stop !== 'string' || typeof data.scannedFiles !== 'number' || typeof data.tookMs !== 'number') {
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
