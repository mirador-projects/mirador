import { pushLayer, restoreTriggerFocus } from '../ui/layers';
import type { IslandCleanup } from '../types';
import {
  actionMenus,
  isActionMenuOpen,
  revealActionMenuBody,
  setActionMenuOpen,
  type ActionMenu,
} from '../ui/action-menu';
import { DOM_SELECTORS } from '../contracts/dom';

function mountMenu(menu: ActionMenu, id: string): IslandCleanup {
  const { wrap, button, panel } = menu;

  let closeTimer = 0;
  let offLayer: (() => void) | null = null;
  function close(): void {
    window.clearTimeout(closeTimer);
    offLayer?.();
    offLayer = null;
    setActionMenuOpen(menu, false);
  }
  function open(): void {
    // Content owners move items into the menu body; opening only flips the
    // explicit menu state (panel hidden / aria-expanded / data-menu-open).
    revealActionMenuBody(menu);
    setActionMenuOpen(menu, true);
    offLayer = pushLayer({
      id,
      contains: (target) => wrap.contains(target),
      onDismiss: (reason) => {
        close();
        restoreTriggerFocus(button, panel, reason);
      },
    });
  }

  const onButtonClick = (): void => {
    window.clearTimeout(closeTimer);
    if (!isActionMenuOpen(menu)) open();
    else close();
  };

  const onPanelClick = (event: MouseEvent): void => {
    const action = (event.target as Element | null)?.closest<HTMLElement>(DOM_SELECTORS.actionOrDownload);
    if (!action) return;
    if (action.id === 'export-png') return; // keep open for the completion check
    // A menu trigger owns its own child layer; the parent stays open until the
    // child closes or a command runs. This is the same contract `aria-haspopup`
    // exposes to assistive tech, so no element-id list is needed here.
    if (action.getAttribute('aria-haspopup')) return;
    if ((action.getAttribute('href') || '').includes('?download=1')) {
      window.clearTimeout(closeTimer);
      closeTimer = window.setTimeout(close, 650);
      return;
    }
    close();
  };
  button.addEventListener('click', onButtonClick);
  panel.addEventListener('click', onPanelClick);
  setActionMenuOpen(menu, false);

  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    close();
    button.removeEventListener('click', onButtonClick);
    panel.removeEventListener('click', onPanelClick);
  };
}

/// Mount every "more" popup on the page: the island head and the per-row
/// action menus in directory listings.
export function mountMore(): IslandCleanup {
  const cleanups: IslandCleanup[] = [];
  actionMenus(document).forEach((menu, index) => {
    cleanups.push(mountMenu(menu, `more-${index}`));
  });
  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    for (const cleanup of cleanups) cleanup();
  };
}
