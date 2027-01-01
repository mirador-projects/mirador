/**
 * Interactive help tooltips for the settings page's help helpers and the
 * export dialog.
 *
 * The bubble is a real DOM node so text can be selected/copied. Placement,
 * the 170 ms hide grace, single-active coordination, selection protection,
 * dismiss-layer wiring and touch guarding are shared through
 * `ui/help-surface`; this module keeps the host/tip event semantics.
 */
import {
  activateHelpSurface, cancelHelpHide, deactivateHelpSurface, hasSelectionInside,
  isTouchGuarded, openHelpLayer, scheduleHelpHide, type HelpSurfaceHandle,
} from './ui/help-surface';
import { DATA_ATTRS, DOM_SELECTORS, attrSelector } from './contracts/dom';

let helpTipCounter = 0;
const handles = new WeakMap<HTMLElement, HelpTipHandle>();

/** The same Material Symbols info glyph used by the homepage instance-info button. */
export function createInfoGlyph(): HTMLSpanElement {
  const glyph = document.createElement('span');
  glyph.className = 'icon material-symbols-rounded';
  glyph.setAttribute(DATA_ATTRS.icon, 'info');
  glyph.setAttribute('aria-hidden', 'true');
  return glyph;
}

export interface HelpTipOptions {
  /** Called after the tooltip becomes visible, e.g. to position a fixed bubble. */
  onOpen?: (host: HTMLElement, tip: HTMLElement) => void;
}

export interface HelpTipHandle {
  tip: HTMLElement;
  /** Hide and unpin the tooltip. */
  close: () => void;
  /** Hide the tooltip and remove its listeners (use when the host is discarded). */
  dispose: () => void;
}

export function bindHelpTip(
  host: HTMLElement,
  text: string,
  options: HelpTipOptions = {},
): HelpTipHandle {
  const existing = handles.get(host);
  if (existing) return existing;

  host.classList.add('has-help-tip');
  const tip = document.createElement('span');
  tip.className = 'help-tip';
  tip.id = `help-tip-${++helpTipCounter}`;
  tip.setAttribute('role', 'tooltip');
  tip.textContent = text;
  host.appendChild(tip);
  host.setAttribute('aria-describedby', tip.id);

  let pinned = false;
  let disposed = false;
  let offLayer: (() => void) | null = null;
  const surface: HelpSurfaceHandle = {
    id: `help-tip:${tip.id}`,
    close: () => closeNow(),
  };
  const closeNow = (): void => {
    pinned = false;
    cancelHelpHide();
    offLayer?.();
    offLayer = null;
    host.classList.remove('is-open');
    deactivateHelpSurface(surface);
  };
  const open = (): void => {
    activateHelpSurface(surface);
    host.classList.add('is-open');
    if (!offLayer) {
      offLayer = openHelpLayer({
        id: `help-tip:${tip.id}`,
        nodes: () => [host, tip],
        onDismiss: () => closeNow(),
      });
    }
    options.onOpen?.(host, tip);
  };
  const hideIfIdle = (): void => {
    // Keep the bubble around while its text is selected, otherwise a drag that
    // leaves the host would hide the very text the pointer is selecting.
    if (pinned || host.matches(':hover') || host.contains(document.activeElement) || hasSelectionInside([host, tip])) return;
    closeNow();
  };
  const scheduleHide = (): void => {
    scheduleHelpHide(surface, () => hideIfIdle());
  };
  const onHostClick = (event: MouseEvent): void => {
    if (event.target instanceof Node && tip.contains(event.target)) return;
    if (pinned) closeNow();
    else {
      pinned = true;
      open();
    }
  };
  const onHostEnter = (): void => {
    if (isTouchGuarded()) return;
    open();
  };
  const onHostFocusIn = (): void => {
    if (isTouchGuarded()) return;
    open();
  };

  host.addEventListener('mouseenter', onHostEnter);
  host.addEventListener('mouseleave', scheduleHide);
  tip.addEventListener('mouseenter', cancelHelpHide);
  tip.addEventListener('mouseleave', scheduleHide);
  host.addEventListener('focusin', onHostFocusIn);
  host.addEventListener('focusout', scheduleHide);
  host.addEventListener('click', onHostClick);

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    closeNow();
    host.removeEventListener('mouseenter', onHostEnter);
    host.removeEventListener('mouseleave', scheduleHide);
    tip.removeEventListener('mouseenter', cancelHelpHide);
    tip.removeEventListener('mouseleave', scheduleHide);
    host.removeEventListener('focusin', onHostFocusIn);
    host.removeEventListener('focusout', scheduleHide);
    host.removeEventListener('click', onHostClick);
    tip.remove();
    host.classList.remove('has-help-tip');
    host.removeAttribute('aria-describedby');
    handles.delete(host);
  };

  const handle: HelpTipHandle = { tip, close: closeNow, dispose };
  handles.set(host, handle);
  return handle;
}

/** Upgrade the server-rendered data-tip question marks (settings page). */
export function enableHelpTips(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>(DOM_SELECTORS.settingsHelp + attrSelector(DATA_ATTRS.tip)).forEach((host) => {
    if (!host.querySelector(DOM_SELECTORS.helpTipChild)) host.replaceChildren(createInfoGlyph());
  });
  root
    .querySelectorAll<HTMLElement>(DOM_SELECTORS.settingsHelp + attrSelector(DATA_ATTRS.tip))
    .forEach((host) => {
      const text = host.getAttribute(DATA_ATTRS.tip) || '';
      if (text) bindHelpTip(host, text);
    });
}
