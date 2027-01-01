/**
 * Ripple feedback for interactive controls.
 *
 * `RIPPLE_TARGET_SELECTOR` is the single list of components that opt into the
 * ripple, with the owning feature beside each class. `[data-ripple]` is the
 * explicit opt-in for any element (media, settings, exported docs) and keeps
 * the CSS class list from being the only way to join; the class list stays
 * equivalent for every existing control.
 */
import { prefersReducedMotion } from './utils';
import { DATA_ATTRS, DOM_SELECTORS, attrSelector } from './contracts/dom';

export const RIPPLE_TARGET_SELECTOR = [
  attrSelector(DATA_ATTRS.ripple), // explicit opt-in
  '.icon-btn', // topbar, island head, find panel
  '.action', // document, export and confirmation actions
  '.nav-row', // site navigation tree
  '.dir-sort', // directory sort control
  '.appearance-opt', // appearance palette/density options
  '.export-choice', // export menu choices
  '.copy-btn', // code block copy
  '.media-btn', // media viewer toolbar
  DOM_SELECTORS.tocLink, // TOC links
  '.toc-top', // TOC back-to-top
  DOM_SELECTORS.tocRailButton, // TOC thin-rail trigger
  '.toc-close', // TOC 浮层关闭
  `${DOM_SELECTORS.dirRow} .dl`, // directory row download/source actions
  DOM_SELECTORS.toTop, // global back-to-top
].join(',');

export function initRipple(): void {
  if (prefersReducedMotion()) return;
  document.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    const host = (event.target as Element | null)?.closest<HTMLElement>(RIPPLE_TARGET_SELECTOR);
    if (!host || (host as HTMLButtonElement).disabled) return;
    const rect = host.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const size = Math.max(rect.width, rect.height) * 2.1;
    const ripple = document.createElement('span');
    ripple.className = 'md-ripple';
    ripple.style.width = `${size}px`;
    ripple.style.height = `${size}px`;
    ripple.style.left = `${event.clientX - rect.left - size / 2}px`;
    ripple.style.top = `${event.clientY - rect.top - size / 2}px`;
    host.classList.add('is-rippling');
    host.appendChild(ripple);
    let cleaned = false;
    const cleanup = (): void => {
      if (cleaned) return;
      cleaned = true;
      ripple.remove();
      host.classList.remove('is-rippling');
    };
    ripple.addEventListener('animationend', cleanup);
    window.setTimeout(cleanup, 650);
  });
}
