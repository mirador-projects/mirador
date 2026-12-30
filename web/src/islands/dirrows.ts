import { isFreshTarget, saveReturnTarget, takeReturnTarget, type ReturnTarget } from '../return-position';
import { openModal, type ModalHandle } from '../ui/modal';
import type { IslandCleanup } from '../types';
import { markMediaEntry, readMediaEntry } from './media-contract';
import {
  readActionMenu,
  revealActionMenuBody,
  setActionMenuAvailable,
  setActionMenuOpen,
  type ActionMenu,
} from './action-menu';

/**
 * Directory rows keep their action icons visible. The action column is fixed
 * at two slots: normally one icon per action, and when a row has more than two
 * actions the trailing ones move into the row's "more" popup.
 */
const ROW_SLOTS = 2;
/// 与 `.dir-row.is-return` 配合的短暂高亮时长。
const RETURN_FLASH_MS = 2200;

function rowName(row: HTMLElement): string {
  return row.dataset.name ?? row.dataset.file ?? '';
}

function findRow(name: string): HTMLElement | null {
  return (
    Array.from(document.querySelectorAll<HTMLElement>('.dir-row')).find(
      (node) => rowName(node) === name,
    ) ?? null
  );
}

/// 短暂高亮来源行。`y` 存在时恢复原滚动位置（来源行当时就在视口内，不强行
/// 改变滚动偏移）；没有 `y`（文件页面包屑）时保持原来的居中定位。
function flashRow(row: HTMLElement, y?: number): IslandCleanup {
  let frame = 0;
  let timer = 0;
  let disposed = false;
  frame = requestAnimationFrame(() => {
    frame = 0;
    if (disposed) return;
    const card = document.querySelector<HTMLElement>('.content-card');
    if (typeof y === 'number' && card) card.scrollTop = y;
    else row.scrollIntoView({ block: 'center', inline: 'nearest' });
    row.classList.add('is-return');
    timer = window.setTimeout(() => row.classList.remove('is-return'), RETURN_FLASH_MS);
  });
  return () => {
    if (disposed) return;
    disposed = true;
    if (frame) cancelAnimationFrame(frame);
    if (timer) window.clearTimeout(timer);
    row.classList.remove('is-return');
  };
}

function applyReturnTarget(target: ReturnTarget | null): IslandCleanup {
  if (!target || target.dir !== window.location.pathname || !isFreshTarget(target)) return () => {};
  if (target.file) {
    const row = findRow(target.file);
    if (row) {
      return flashRow(row, typeof target.y === 'number' ? target.y : undefined);
    }
  }
  if (typeof target.y === 'number') {
    const card = document.querySelector<HTMLElement>('.content-card');
    if (card) {
      let frame = requestAnimationFrame(() => {
        frame = 0;
        card.scrollTop = target.y ?? 0;
      });
      return () => {
        if (frame) cancelAnimationFrame(frame);
        frame = 0;
      };
    }
  }
  return () => {};
}

/// 点击目录行里会导航的链接（文件、目录、压缩包或包内条目）时记录来源目录、
/// 行名和滚动位置；返回该目录时恢复滚动并高亮原行。记录以 pathname 为键，
/// 真实目录与压缩包虚拟目录互不覆盖；下载与媒体预览不离开当前目录，不记录。
function rememberRowPosition(event: MouseEvent): void {
  if (event.defaultPrevented || event.button !== 0) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const target = event.target as Element | null;
  const anchor = target?.closest<HTMLAnchorElement>('a[href]');
  const row = anchor?.closest<HTMLElement>('.dir-row');
  if (!anchor || !row || row.dataset.media) return;
  if (anchor.hasAttribute('data-zip')) return;
  const name = rowName(row);
  if (!name) return;
  let url: URL;
  try {
    url = new URL(anchor.getAttribute('href') ?? '', window.location.href);
  } catch {
    return;
  }
  if (url.origin !== window.location.origin) return;
  if (url.searchParams.has('download')) return;
  const card = document.querySelector<HTMLElement>('.content-card');
  saveReturnTarget({
    dir: window.location.pathname,
    file: name,
    y: Math.round(card?.scrollTop ?? 0),
  });
}

/// The filename is the only link in a directory row. Tapping the icon,
/// metadata or blank space should follow it as well, except for row actions
/// and media rows (which open the preview viewer from the whole row).
function mountRowNavigation(): IslandCleanup {
  let pressedRow: HTMLElement | null = null;
  let pressX = 0;
  let pressY = 0;
  let clearTimer = 0;
  let disposed = false;
  const clearPressed = (): void => {
    window.clearTimeout(clearTimer);
    pressedRow?.classList.remove('is-pressed');
    pressedRow = null;
  };
  // 点击行会立即导航：提示保持到页面卸载或短暂延时后再撤掉，
  // 这样触屏按压不会出现“亮一下又灭”的闪烁。
  const releasePressed = (): void => {
    window.clearTimeout(clearTimer);
    clearTimer = window.setTimeout(clearPressed, 450);
  };
  const onPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0) return;
    const target = event.target as Element | null;
    const row = target?.closest<HTMLElement>('.dir-row');
    if (!row || target?.closest('.row-actions')) return;
    clearPressed();
    pressX = event.clientX;
    pressY = event.clientY;
    row.classList.add('is-pressed');
    pressedRow = row;
  };
  const onPointerMove = (event: PointerEvent): void => {
    if (!pressedRow) return;
    if (Math.abs(event.clientX - pressX) > 8 || Math.abs(event.clientY - pressY) > 8) clearPressed();
  };
  const onClick = (event: MouseEvent): void => {
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const target = event.target as Element | null;
    const row = target?.closest<HTMLElement>('.dir-row');
    if (!row || readMediaEntry(row)) return;
    if (target?.closest('a, button, summary, input, select, textarea, label, [role="button"], .row-actions, .more-panel')) return;
    const link = row.querySelector<HTMLAnchorElement>('a.nm[href]');
    if (!link) return;
    const selection = window.getSelection?.();
    if (selection && selection.toString().trim().length > 0) return;
    link.click();
  };
  document.addEventListener('pointerdown', onPointerDown, { passive: true });
  document.addEventListener('pointermove', onPointerMove, { passive: true });
  document.addEventListener('pointerup', releasePressed, { passive: true });
  document.addEventListener('pointercancel', clearPressed, { passive: true });
  window.addEventListener('pagehide', clearPressed, { passive: true });
  document.addEventListener('click', onClick);
  return () => {
    if (disposed) return;
    disposed = true;
    document.removeEventListener('pointerdown', onPointerDown);
    document.removeEventListener('pointermove', onPointerMove);
    document.removeEventListener('pointerup', releasePressed);
    document.removeEventListener('pointercancel', clearPressed);
    window.removeEventListener('pagehide', clearPressed);
    document.removeEventListener('click', onClick);
    clearPressed();
  };
}

interface RowState {
  actions: HTMLElement;
  menu: ActionMenu;
}

function rowItems(state: RowState): HTMLElement[] {
  const inline = Array.from(
    state.actions.querySelectorAll<HTMLElement>(':scope > .dl:not(.more-btn)'),
  );
  const hidden = Array.from(
    state.menu.body!.querySelectorAll<HTMLElement>(':scope > .dl'),
  );
  return inline.concat(hidden);
}

type SortKey = 'name' | 'size' | 'time';
type SortDir = 'asc' | 'desc';

const FIELD_LABELS: Record<SortKey, string> = { name: '名称', size: '大小', time: '修改时间' };
const DIR_LABELS: Record<SortDir, string> = { asc: '升序', desc: '降序' };
const SORT_HINTS: Record<`${SortKey}-${SortDir}`, string> = {
  'name-asc': '名称：A → Z',
  'name-desc': '名称：Z → A',
  'size-asc': '大小：小 → 大',
  'size-desc': '大小：大 → 小',
  'time-asc': '修改时间：最早在前',
  'time-desc': '修改时间：最新在前',
};
/// 移动端排序工具栏/底部面板只在 ≤720 出现；与表头隐藏断点一致。
const MOBILE_SORT_MAX_WIDTH = 720;
/// 与 `.dir-sheet` 的 transform 过渡时长一致；用于收起后同步 `hidden`。
const SHEET_CLOSE_FALLBACK_MS = 260;

function compareText(a: string, b: string): number {
  const left = a.toLowerCase();
  const right = b.toLowerCase();
  return left < right ? -1 : left > right ? 1 : 0;
}

interface DirSortState {
  key: SortKey;
  dir: SortDir;
}

function sortKeyOf(value: string | undefined): SortKey | null {
  return value === 'name' || value === 'size' || value === 'time' ? value : null;
}

function sortDirOf(value: string | undefined): SortDir | null {
  return value === 'asc' || value === 'desc' ? value : null;
}

function dirRowName(row: HTMLElement): string {
  return row.querySelector('.nm')?.textContent ?? '';
}

/// Shared comparison: folders first, then the active key, ties by name
/// ascending. Size/time folders keep the name-ascending fallback in both
/// directions; time folders compare their own mtime.
function compareDirRows(a: HTMLElement, b: HTMLElement, state: DirSortState): number {
  const aDir = a.dataset.kind === 'dir';
  const bDir = b.dataset.kind === 'dir';
  if (aDir !== bDir) return aDir ? -1 : 1;
  let primary = 0;
  if (state.key === 'name') {
    primary = compareText(dirRowName(a), dirRowName(b));
  } else if (state.key === 'time' || !aDir) {
    const attr = state.key === 'size' ? 'size' : 'mtime';
    const left = Number(a.dataset[attr] ?? '0');
    const right = Number(b.dataset[attr] ?? '0');
    primary = left === right ? 0 : left < right ? -1 : 1;
  }
  if (primary === 0) return compareText(dirRowName(a), dirRowName(b));
  return state.dir === 'desc' ? -primary : primary;
}

/// Mirror the shared state into the desktop header's `aria-sort`.
function updateSortHead(headEl: HTMLElement, state: DirSortState): void {
  for (const col of headEl.querySelectorAll<HTMLElement>('.head-col')) {
    const button = col.querySelector<HTMLButtonElement>('.dir-sort');
    const key = button?.dataset.sort;
    if (!key) continue;
    if (key === state.key) {
      col.setAttribute('aria-sort', state.dir === 'asc' ? 'ascending' : 'descending');
    } else {
      col.setAttribute('aria-sort', 'none');
    }
  }
}

function scrollDirListTop(): void {
  const card = document.querySelector<HTMLElement>('.content-card');
  if (card) card.scrollTop = 0;
}

/// Mobile ≤720 sort toolbar + bottom sheet. It reads and writes the same
/// `{key, dir}` state object as the desktop header. Choices inside the sheet
/// are staged in `pending`; only 完成 commits them. Dismissing the sheet
/// (scrim, close button, Escape, widening past 720) discards the staged choice,
/// so the list, toolbar summary and desktop `aria-sort` keep the applied sort.
class MobileSortSheet {
  private readonly state: DirSortState;
  private readonly pending: DirSortState;
  private readonly applySort: () => void;
  private readonly summary: HTMLElement | null;
  private readonly openButton: HTMLButtonElement | null;
  private readonly sheet: HTMLElement | null;
  private readonly scrim: HTMLElement | null;
  private readonly hint: HTMLElement | null;
  private readonly fieldButtons: HTMLButtonElement[];
  private readonly dirButtons: HTMLButtonElement[];
  private readonly controller = new AbortController();
  private modal: ModalHandle | null = null;
  private closeTimer = 0;

  constructor(state: DirSortState, applySort: () => void) {
    this.state = state;
    this.pending = { ...state };
    this.applySort = applySort;
    const toolbar = document.querySelector<HTMLElement>('[data-dir-toolbar]');
    this.summary = toolbar?.querySelector<HTMLElement>('[data-dir-sort-value]') ?? null;
    this.openButton = toolbar?.querySelector<HTMLButtonElement>('.dir-sort-open') ?? null;
    this.sheet = document.getElementById('dir-sort-sheet');
    this.scrim = document.querySelector<HTMLElement>('[data-dir-scrim]');
    this.hint = document.getElementById('dir-sort-hint');
    this.fieldButtons = Array.from(
      this.sheet?.querySelectorAll<HTMLButtonElement>('[data-sort-field]') ?? [],
    );
    this.dirButtons = Array.from(
      this.sheet?.querySelectorAll<HTMLButtonElement>('[data-sort-dir]') ?? [],
    );
    this.bind();
  }

  private bind(): void {
    const { signal } = this.controller;
    if (this.openButton) {
      this.openButton.disabled = false;
      this.openButton.addEventListener('click', () => this.open(), { signal });
    }
    for (const button of this.fieldButtons) {
      button.addEventListener(
        'click',
        () => {
          const key = sortKeyOf(button.dataset.sortField);
          if (!key) return;
          this.pending.key = key;
          this.renderSelection(this.pending);
        },
        { signal },
      );
    }
    for (const button of this.dirButtons) {
      button.addEventListener(
        'click',
        () => {
          const dir = sortDirOf(button.dataset.sortDir);
          if (!dir) return;
          this.pending.dir = dir;
          this.renderSelection(this.pending);
        },
        { signal },
      );
    }
    this.sheet
      ?.querySelector<HTMLButtonElement>('.dir-sheet-close')
      ?.addEventListener('click', () => this.close(), { signal });
    this.sheet
      ?.querySelector<HTMLButtonElement>('.dir-sheet-done')
      ?.addEventListener(
        'click',
        () => {
          this.state.key = this.pending.key;
          this.state.dir = this.pending.dir;
          this.applySort();
          this.close();
          scrollDirListTop();
        },
        { signal },
      );
    window.addEventListener(
      'resize',
      () => {
        if (window.innerWidth > MOBILE_SORT_MAX_WIDTH && this.modal) this.close();
      },
      { signal },
    );
  }

  /** Reflect the applied state in the toolbar summary; when the sheet is
   * closed the radios and hint also echo the applied selection. */
  sync(): void {
    const { key, dir } = this.state;
    if (this.summary) this.summary.textContent = `${FIELD_LABELS[key]} · ${DIR_LABELS[dir]}`;
    if (!this.modal) this.renderSelection(this.state);
  }

  /** Render the sheet radios and the direction hint for one selection. */
  private renderSelection(selection: DirSortState): void {
    const { key, dir } = selection;
    if (this.hint) this.hint.textContent = SORT_HINTS[`${key}-${dir}`];
    for (const button of this.fieldButtons) {
      button.setAttribute('aria-checked', String(button.dataset.sortField === key));
    }
    for (const button of this.dirButtons) {
      button.setAttribute('aria-checked', String(button.dataset.sortDir === dir));
    }
  }

  private open(): void {
    if (!this.sheet || !this.scrim || !this.openButton || this.modal) return;
    window.clearTimeout(this.closeTimer);
    this.closeTimer = 0;
    this.sync();
    this.pending.key = this.state.key;
    this.pending.dir = this.state.dir;
    this.renderSelection(this.pending);
    this.scrim.hidden = false;
    this.sheet.hidden = false;
    this.sheet.classList.remove('is-open');
    this.scrim.classList.remove('is-open');
    this.openButton.setAttribute('aria-expanded', 'true');
    requestAnimationFrame(() => {
      if (!this.sheet || this.sheet.hidden) return;
      this.sheet.classList.add('is-open');
      this.scrim?.classList.add('is-open');
    });
    const title = this.sheet.querySelector<HTMLElement>('#dir-sort-title');
    this.modal = openModal({
      id: 'dir-sort-sheet',
      overlay: this.scrim,
      dialog: this.sheet,
      initialFocus: title ?? null,
      returnFocus: this.openButton,
      onDismiss: () => this.close(),
    });
  }

  private close(): void {
    const { sheet, scrim, openButton } = this;
    if (!sheet || !scrim) return;
    sheet.classList.remove('is-open');
    scrim.classList.remove('is-open');
    openButton?.setAttribute('aria-expanded', 'false');
    if (this.modal) {
      const handle = this.modal;
      this.modal = null;
      handle.close();
    }
    // 完成 commits before calling close; any other dismissal discards the
    // staged choice and restores the radios/hint to the applied sort.
    this.sync();
    // Pointer/touch close, Escape and 完成 all return focus to the 排序 button.
    openButton?.focus({ preventScroll: true });
    window.clearTimeout(this.closeTimer);
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const duration = getComputedStyle(sheet).transitionDuration;
    const instant = reduced || duration.split(',').every((part) => Number.parseFloat(part) === 0);
    if (instant) this.finishClose();
    else this.closeTimer = window.setTimeout(() => this.finishClose(), SHEET_CLOSE_FALLBACK_MS);
  }

  private finishClose(): void {
    this.closeTimer = 0;
    if (this.modal || !this.sheet || !this.scrim) return;
    if (this.sheet.classList.contains('is-open')) return;
    this.sheet.hidden = true;
    this.scrim.hidden = true;
    this.sync();
  }

  dispose(): void {
    this.controller.abort();
    window.clearTimeout(this.closeTimer);
    if (this.modal) {
      const handle = this.modal;
      this.modal = null;
      handle.close();
    }
    if (this.sheet) {
      this.sheet.classList.remove('is-open');
      this.sheet.hidden = true;
    }
    if (this.scrim) {
      this.scrim.classList.remove('is-open');
      this.scrim.hidden = true;
    }
  }
}

function mountDirSort(): IslandCleanup {
  const list = document.querySelector<HTMLElement>('.dir-list');
  const head = list?.querySelector<HTMLElement>('.dir-head');
  if (!list || !head) return () => {};
  const listEl = list;
  const headEl = head;
  const rows = Array.from(listEl.querySelectorAll<HTMLElement>(':scope > .dir-row'));
  if (rows.length === 0) return () => {};
  // One `{key, dir}` state for both the desktop header and the mobile sheet;
  // `name · asc` is the server order and the initial `aria-sort="ascending"`.
  const state: DirSortState = { key: 'name', dir: 'asc' };
  let syncMobile: (() => void) | null = null;
  const applySort = (): void => {
    const sorted = rows.slice().sort((a, b) => compareDirRows(a, b, state));
    for (const row of sorted) listEl.appendChild(row);
    updateSortHead(headEl, state);
    syncMobile?.();
  };
  const mobile = new MobileSortSheet(state, applySort);
  syncMobile = () => mobile.sync();
  const cleanups: IslandCleanup[] = [];
  for (const button of headEl.querySelectorAll<HTMLButtonElement>('.dir-sort')) {
    button.disabled = false;
    const onClick = (): void => {
      const key = sortKeyOf(button.dataset.sort);
      if (!key) return;
      if (state.key === key) {
        state.dir = state.dir === 'asc' ? 'desc' : 'asc';
      } else {
        state.key = key;
        state.dir = 'asc';
      }
      applySort();
    };
    button.addEventListener('click', onClick);
    cleanups.push(() => button.removeEventListener('click', onClick));
  }
  updateSortHead(headEl, state);
  mobile.sync();
  return () => {
    for (const cleanup of cleanups) cleanup();
    mobile.dispose();
  };
}

export function mountDirRows(): IslandCleanup {
  const cleanups: IslandCleanup[] = [];
  cleanups.push(mountDirSort());
  cleanups.push(mountRowNavigation());
  // Declare the explicit media opener protocol for every media row: the
  // filename link is the trigger/focus target and the action cell is the
  // region that never opens the viewer. The media viewer reads only these
  // attributes instead of guessing row/action classes.
  for (const row of document.querySelectorAll<HTMLElement>('[data-media][data-media-src]')) {
    markMediaEntry(
      row,
      row.querySelector<HTMLElement>('a.nm'),
      row.querySelector<HTMLElement>('.row-actions'),
    );
  }
  let returnCleanup = applyReturnTarget(takeReturnTarget(window.location.pathname));
  const onRemember = (event: MouseEvent): void => rememberRowPosition(event);
  document.addEventListener('click', onRemember);
  cleanups.push(() => document.removeEventListener('click', onRemember));
  const onPageShow = (event: PageTransitionEvent): void => {
    if (!event.persisted) return;
    returnCleanup();
    returnCleanup = applyReturnTarget(takeReturnTarget(window.location.pathname));
  };
  window.addEventListener('pageshow', onPageShow);
  cleanups.push(() => {
    window.removeEventListener('pageshow', onPageShow);
    returnCleanup();
  });
  const states: RowState[] = [];
  for (const row of document.querySelectorAll<HTMLElement>('.dir-row')) {
    const actions = row.querySelector<HTMLElement>('.row-actions');
    const more = actions?.querySelector<HTMLElement>('.row-more');
    const menu = more ? readActionMenu(more) : null;
    if (!actions || !more || !menu || !menu.body) continue;
    if (!actions.querySelector('.dl')) continue;
    states.push({ actions, menu });
  }
  if (states.length > 0) {
    function apply(): void {
      const slots = ROW_SLOTS;
      for (const state of states) {
        const items = rowItems(state);
        const total = items.length;
        const overflow = total > slots;
        const visible = overflow ? 1 : total;
        // Row overflow only decides whether the trigger is available and
        // whether the menu must close; open/closed state itself lives in the
        // shared action-menu protocol (more.ts owns the click/layer side).
        setActionMenuAvailable(state.menu, overflow);
        if (!overflow) setActionMenuOpen(state.menu, false);
        revealActionMenuBody(state.menu);
        items.forEach((item, index) => {
          const host = index < visible ? state.actions : state.menu.body!;
          if (item.parentElement !== host) host.appendChild(item);
        });
        // Keep the "more" trigger as the last item so the popup stays anchored
        // to the right edge of the action column.
        if (state.menu.wrap.parentElement !== state.actions) {
          state.actions.appendChild(state.menu.wrap);
        }
      }
    }
    apply();
    const onResize = (): void => apply();
    window.addEventListener('resize', onResize);
    cleanups.push(() => window.removeEventListener('resize', onResize));
  }

  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    for (let index = cleanups.length - 1; index >= 0; index -= 1) cleanups[index]();
  };
}
