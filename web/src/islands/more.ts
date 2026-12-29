import { pushLayer } from '../ui/layers';
import type { IslandCleanup } from '../types';

function closeMenu(button: HTMLElement, panel: HTMLElement): void {
  panel.hidden = true;
  button.setAttribute('aria-expanded', 'false');
}

function mountMenu(wrap: HTMLElement, id: string): IslandCleanup {
  const button = wrap.querySelector<HTMLElement>('.more-btn');
  const panel = wrap.querySelector<HTMLElement>('.more-panel');
  if (!button || !panel) return () => {};

  let closeTimer = 0;
  let offLayer: (() => void) | null = null;
  function close(): void {
    window.clearTimeout(closeTimer);
    offLayer?.();
    offLayer = null;
    closeMenu(button!, panel!);
  }
  function open(): void {
    // The action slot inside the popup must never stay hidden from a stale
    // collapsed/expanded rebind; opening the menu always reveals it.
    const slot = panel!.querySelector<HTMLElement>('.page-actions');
    if (slot) slot.hidden = false;
    panel!.hidden = false;
    button!.setAttribute('aria-expanded', 'true');
    offLayer = pushLayer({
      id,
      contains: (target) => wrap.contains(target),
      onDismiss: () => close(),
    });
  }

  const onButtonClick = (): void => {
    window.clearTimeout(closeTimer);
    if (panel!.hidden) open();
    else close();
  };

  const onPanelClick = (event: MouseEvent): void => {
    const action = (event.target as Element | null)?.closest<HTMLElement>('.action, .dl');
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
  document.querySelectorAll<HTMLElement>('.more-menu').forEach((wrap, index) => {
    cleanups.push(mountMenu(wrap, `more-${index}`));
  });
  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    for (const cleanup of cleanups) cleanup();
  };
}
