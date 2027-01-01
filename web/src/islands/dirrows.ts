import { takeReturnTarget } from '../return-position';
import type { IslandCleanup } from '../types';
import { DATA_ATTRS, DOM_SELECTORS, queryDom, queryDomAll } from '../contracts/dom';
import { markMediaEntry } from '../contracts/media-contract';
import {
  readActionMenu,
  revealActionMenuBody,
  setActionMenuAvailable,
  setActionMenuOpen,
  type ActionMenu,
} from '../ui/action-menu';
import {
  applyReturnTarget,
  mountRowNavigation,
  rememberRowPosition,
} from './dirrows/navigation';
import { mountDirSort } from './dirrows/sort';

/**
 * Directory rows keep their action icons visible. The action column is fixed
 * at two slots: normally one icon per action, and when a row has more than two
 * actions the trailing ones move into the row's "more" popup.
 */
const ROW_SLOTS = 2;

interface RowState {
  actions: HTMLElement;
  menu: ActionMenu;
}

function rowItems(state: RowState): HTMLElement[] {
  const inline = Array.from(
    state.actions.querySelectorAll<HTMLElement>(DOM_SELECTORS.scopeDownloadLinks),
  );
  const hidden = Array.from(
    state.menu.body!.querySelectorAll<HTMLElement>(DOM_SELECTORS.scopeDownloadLink),
  );
  return inline.concat(hidden);
}

export function mountDirRows(): IslandCleanup {
  const cleanups: IslandCleanup[] = [];
  cleanups.push(mountDirSort());
  cleanups.push(mountRowNavigation());
  // Declare the explicit media opener protocol for every media row: the
  // filename link is the trigger/focus target and the action cell is the
  // region that never opens the viewer. The media viewer reads only these
  // attributes instead of guessing row/action classes.
  for (const row of queryDomAll<HTMLElement>(document, `[${DATA_ATTRS.media}][${DATA_ATTRS.mediaSrc}]`)) {
    markMediaEntry(
      row,
      queryDom<HTMLElement>(row, `a${DOM_SELECTORS.rowName}`),
      queryDom<HTMLElement>(row, DOM_SELECTORS.rowActions),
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
  for (const row of queryDomAll<HTMLElement>(document, DOM_SELECTORS.dirRow)) {
    const actions = queryDom<HTMLElement>(row, DOM_SELECTORS.rowActions);
    const more = actions ? queryDom<HTMLElement>(actions, '.row-more') : null;
    const menu = more ? readActionMenu(more) : null;
    if (!actions || !more || !menu || !menu.body) continue;
    if (!actions.querySelector(DOM_SELECTORS.downloadLink)) continue;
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
