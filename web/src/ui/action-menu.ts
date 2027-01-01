/**
 * Explicit "more" menu protocol shared by the island head, directory rows and
 * the top bar.
 *
 * State contract: a menu's open state lives in exactly one place — the popup
 * panel's `hidden` attribute, mirrored on the trigger's `aria-expanded` and on
 * the wrapper's `data-menu-open`. Only this module writes those state
 * attributes. Content owners (island head, directory rows) move items into the
 * menu body slot, and the body slot is never hidden: closing hides the popup
 * as a whole, so reopening always shows every item that was moved in.
 *
 * `more.ts` owns clicks/layers and calls `setActionMenuOpen`; the owners only
 * decide when their content collapses.
 */

import { DATA_ATTRS, DOM_SELECTORS } from "../contracts/dom";

export const ACTION_MENU_SELECTOR = DOM_SELECTORS.moreMenu;
export const MENU_OPEN_ATTR = DATA_ATTRS.menuOpen;
const MENU_BUTTON_SELECTOR = DOM_SELECTORS.moreButton;
const MENU_PANEL_SELECTOR = DOM_SELECTORS.morePanel;
const MENU_BODY_SELECTOR = [DOM_SELECTORS.pageActions, DOM_SELECTORS.metaPanelBody].join(', ');

export interface ActionMenu {
  wrap: HTMLElement;
  button: HTMLElement;
  panel: HTMLElement;
  body: HTMLElement | null;
}

/** Read a `.more-menu` wrapper's parts; null when the menu markup is incomplete. */
export function readActionMenu(wrap: HTMLElement): ActionMenu | null {
  const button = wrap.querySelector<HTMLElement>(MENU_BUTTON_SELECTOR);
  const panel = wrap.querySelector<HTMLElement>(MENU_PANEL_SELECTOR);
  if (!button || !panel) return null;
  return {
    wrap,
    button,
    panel,
    body: panel.querySelector<HTMLElement>(MENU_BODY_SELECTOR),
  };
}

/** Every complete menu wrapper under `root`, in DOM order. */
export function actionMenus(root: ParentNode = document): ActionMenu[] {
  const menus: ActionMenu[] = [];
  for (const wrap of root.querySelectorAll<HTMLElement>(ACTION_MENU_SELECTOR)) {
    const menu = readActionMenu(wrap);
    if (menu) menus.push(menu);
  }
  return menus;
}

export function isActionMenuOpen(menu: ActionMenu): boolean {
  return !menu.panel.hidden;
}

/** Open or close a menu. The single writer for panel/aria/data state. */
export function setActionMenuOpen(menu: ActionMenu, open: boolean): void {
  menu.panel.hidden = !open;
  menu.button.setAttribute("aria-expanded", String(open));
  menu.wrap.setAttribute(MENU_OPEN_ATTR, String(open));
}

/** Keep the popup body visible; moved-in items are always shown when open. */
export function revealActionMenuBody(menu: ActionMenu): void {
  if (menu.body && menu.body.hidden) menu.body.hidden = false;
}

/** Show or hide the "more" trigger (directory rows hide it when all items fit). */
export function setActionMenuAvailable(menu: ActionMenu, available: boolean): void {
  menu.wrap.hidden = !available;
}
