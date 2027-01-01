// Directory sort wiring: desktop header toggles + mobile sort sheet bound to
// one `{key, dir}` state; reorders the already-rendered rows in place.

import type { IslandCleanup } from "../../types";
import { DATA_ATTRS, DOM_SELECTORS, queryDom } from "../../contracts/dom";
import {
  compareDirRows,
  sortKeyOf,
  updateSortHead,
  type DirSortState,
} from "./sort-model";
import { MobileSortSheet } from "./sort-sheet";

export function mountDirSort(): IslandCleanup {
  const list = queryDom<HTMLElement>(document, DOM_SELECTORS.dirList);
  const head = list ? queryDom<HTMLElement>(list, DOM_SELECTORS.dirHead) : null;
  if (!list || !head) return () => {};
  const listEl = list;
  const headEl = head;
  const rows = Array.from(listEl.querySelectorAll<HTMLElement>(`:scope > ${DOM_SELECTORS.dirRow}`));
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
  for (const button of headEl.querySelectorAll<HTMLButtonElement>(DOM_SELECTORS.dirSort)) {
    button.disabled = false;
    const onClick = (): void => {
      const key = sortKeyOf(button.getAttribute(DATA_ATTRS.sort) ?? undefined);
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
