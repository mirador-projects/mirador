// Mobile sort toolbar + bottom sheet: staged selection, 完成 commits, dismiss
// discards; shares the applied `{key, dir}` state with the desktop header.

import { openModal, type ModalHandle } from "../../ui/modal";
import { DOM_SELECTORS, DATA_ATTRS, attrSelector, queryDom, queryDomAll } from "../../contracts/dom";
import {
  DIR_LABELS,
  FIELD_LABELS,
  MOBILE_SORT_MAX_WIDTH,
  SHEET_CLOSE_FALLBACK_MS,
  SORT_HINTS,
  scrollDirListTop,
  sortDirOf,
  sortKeyOf,
  type DirSortState,
} from "./sort-model";

/// Mobile ≤720 sort toolbar + bottom sheet. It reads and writes the same
/// `{key, dir}` state object as the desktop header. Choices inside the sheet
/// are staged in `pending`; only 完成 commits them. Dismissing the sheet
/// (scrim, close button, Escape, widening past 720) discards the staged choice,
/// so the list, toolbar summary and desktop `aria-sort` keep the applied sort.
export class MobileSortSheet {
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
    const toolbar = queryDom<HTMLElement>(document, attrSelector(DATA_ATTRS.dirToolbar));
    this.summary = toolbar ? queryDom<HTMLElement>(toolbar, attrSelector(DATA_ATTRS.dirSortValue)) : null;
    this.openButton = toolbar?.querySelector<HTMLButtonElement>(DOM_SELECTORS.dirSortOpen) ?? null;
    this.sheet = document.getElementById('dir-sort-sheet');
    this.scrim = queryDom<HTMLElement>(document, attrSelector(DATA_ATTRS.dirScrim));
    this.hint = document.getElementById('dir-sort-hint');
    this.fieldButtons = this.sheet
      ? queryDomAll<HTMLButtonElement>(this.sheet, attrSelector(DATA_ATTRS.sortField))
      : [];
    this.dirButtons = this.sheet
      ? queryDomAll<HTMLButtonElement>(this.sheet, attrSelector(DATA_ATTRS.sortDir))
      : [];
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
          const key = sortKeyOf(button.getAttribute(DATA_ATTRS.sortField) ?? undefined);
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
          const dir = sortDirOf(button.getAttribute(DATA_ATTRS.sortDir) ?? undefined);
          if (!dir) return;
          this.pending.dir = dir;
          this.renderSelection(this.pending);
        },
        { signal },
      );
    }
    this.sheet
      ?.querySelector<HTMLButtonElement>(DOM_SELECTORS.dirSheetClose)
      ?.addEventListener('click', () => this.close(), { signal });
    this.sheet
      ?.querySelector<HTMLButtonElement>(DOM_SELECTORS.dirSheetDone)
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
      button.setAttribute('aria-checked', String(button.getAttribute(DATA_ATTRS.sortField) === key));
    }
    for (const button of this.dirButtons) {
      button.setAttribute('aria-checked', String(button.getAttribute(DATA_ATTRS.sortDir) === dir));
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
    const title = this.sheet.querySelector<HTMLElement>(DOM_SELECTORS.dirSortTitle);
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
