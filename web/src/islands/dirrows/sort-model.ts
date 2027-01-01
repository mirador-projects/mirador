import { DATA_ATTRS, DOM_SELECTORS, queryDom } from "../../contracts/dom";

// Directory sort state and comparison: shared by the desktop header and the
// mobile sort sheet (folders first, active key, name tie-break).

export type SortKey = 'name' | 'size' | 'time';
export type SortDir = 'asc' | 'desc';

export const FIELD_LABELS: Record<SortKey, string> = { name: '名称', size: '大小', time: '修改时间' };
export const DIR_LABELS: Record<SortDir, string> = { asc: '升序', desc: '降序' };
export const SORT_HINTS: Record<`${SortKey}-${SortDir}`, string> = {
  'name-asc': '名称：A → Z',
  'name-desc': '名称：Z → A',
  'size-asc': '大小：小 → 大',
  'size-desc': '大小：大 → 小',
  'time-asc': '修改时间：最早在前',
  'time-desc': '修改时间：最新在前',
};
/// 移动端排序工具栏/底部面板只在 ≤720 出现；与表头隐藏断点一致。
export const MOBILE_SORT_MAX_WIDTH = 720;
/// 与 `.dir-sheet` 的 transform 过渡时长一致；用于收起后同步 `hidden`。
export const SHEET_CLOSE_FALLBACK_MS = 260;

function compareText(a: string, b: string): number {
  const left = a.toLowerCase();
  const right = b.toLowerCase();
  return left < right ? -1 : left > right ? 1 : 0;
}

export interface DirSortState {
  key: SortKey;
  dir: SortDir;
}

export function sortKeyOf(value: string | undefined): SortKey | null {
  return value === 'name' || value === 'size' || value === 'time' ? value : null;
}

export function sortDirOf(value: string | undefined): SortDir | null {
  return value === 'asc' || value === 'desc' ? value : null;
}

function dirRowName(row: HTMLElement): string {
  return queryDom(row, DOM_SELECTORS.rowName)?.textContent ?? '';
}

/// Shared comparison: folders first, then the active key, ties by name
/// ascending. Size/time folders keep the name-ascending fallback in both
/// directions; time folders compare their own mtime.
export function compareDirRows(a: HTMLElement, b: HTMLElement, state: DirSortState): number {
  const aDir = a.getAttribute(DATA_ATTRS.kind) === 'dir';
  const bDir = b.getAttribute(DATA_ATTRS.kind) === 'dir';
  if (aDir !== bDir) return aDir ? -1 : 1;
  let primary = 0;
  if (state.key === 'name') {
    primary = compareText(dirRowName(a), dirRowName(b));
  } else if (state.key === 'time' || !aDir) {
    const attr = state.key === 'size' ? DATA_ATTRS.size : DATA_ATTRS.mtime;
    const left = Number(a.getAttribute(attr) ?? '0');
    const right = Number(b.getAttribute(attr) ?? '0');
    primary = left === right ? 0 : left < right ? -1 : 1;
  }
  if (primary === 0) return compareText(dirRowName(a), dirRowName(b));
  return state.dir === 'desc' ? -primary : primary;
}

/// Mirror the shared state into the desktop header's `aria-sort`.
export function updateSortHead(headEl: HTMLElement, state: DirSortState): void {
  for (const col of headEl.querySelectorAll<HTMLElement>(DOM_SELECTORS.headCol)) {
    const button = queryDom<HTMLButtonElement>(col, DOM_SELECTORS.dirSort);
    const key = button?.getAttribute(DATA_ATTRS.sort);
    if (!key) continue;
    if (key === state.key) {
      col.setAttribute('aria-sort', state.dir === 'asc' ? 'ascending' : 'descending');
    } else {
      col.setAttribute('aria-sort', 'none');
    }
  }
}

export function scrollDirListTop(): void {
  const card = queryDom<HTMLElement>(document, DOM_SELECTORS.contentCard);
  if (card) card.scrollTop = 0;
}
