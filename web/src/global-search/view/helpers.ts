// Tiny DOM node builders used by the search shell and rows.

import { DATA_ATTRS } from "../../contracts/dom";

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function icon(name: string, className?: string): HTMLSpanElement {
  const node = el(
    'span',
    className ? `icon material-symbols-rounded ${className}` : 'icon material-symbols-rounded',
  );
  node.setAttribute(DATA_ATTRS.icon, name);
  node.setAttribute('aria-hidden', 'true');
  return node;
}
