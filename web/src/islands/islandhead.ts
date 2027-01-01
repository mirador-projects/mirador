/**
 * The island head keeps actions on the left and file metadata on the right.
 * On narrow screens, or when the row no longer fits, actions collapse into a
 * labeled "more" menu and metadata collapses into a matching "info" menu so
 * every field remains reachable without wrapping the sticky header.
 */
/**
 * The archive reminder uses a native `<details>` so it stays usable without
 * JS. With JS we also reveal it on hover/focus and support click-to-pin,
 * Escape and outside-click dismissal. No new island: this lives inside the
 * existing island-head mount (#233).
 */
import type { IslandCleanup } from '../types';
import { DOM_SELECTORS, queryDom } from '../contracts/dom';
import {
  readActionMenu,
  revealActionMenuBody,
  setActionMenuOpen,
  type ActionMenu,
} from '../ui/action-menu';

function mountArchiveNotices(head: HTMLElement): IslandCleanup {
  const details = head.querySelector<HTMLDetailsElement>(DOM_SELECTORS.archiveNotices);
  const summary = details?.querySelector<HTMLElement>(DOM_SELECTORS.archiveNoticesTrigger);
  if (!details || !summary) return () => {};
  let pinned = false;
  let focusTimer = 0;
  const focusInside = (): boolean => details.contains(document.activeElement);

  const onEnter = (): void => {
    if (!pinned) details.open = true;
  };
  const onLeave = (): void => {
    if (!pinned && !focusInside()) details.open = false;
  };
  const onFocusIn = (): void => {
    if (!pinned) details.open = true;
  };
  const onFocusOut = (): void => {
    window.clearTimeout(focusTimer);
    focusTimer = window.setTimeout(() => {
      if (!pinned && !focusInside() && !details.matches(':hover')) details.open = false;
    }, 0);
  };
  const onClick = (event: Event): void => {
    event.preventDefault();
    if (pinned) {
      pinned = false;
      details.open = false;
      return;
    }
    pinned = true;
    details.open = true;
  };
  const onKeydown = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape') return;
    pinned = false;
    details.open = false;
    summary.focus();
  };
  const onDocumentPointerDown = (event: PointerEvent): void => {
    if (!pinned || details.contains(event.target as Node)) return;
    pinned = false;
    details.open = false;
  };
  details.addEventListener('pointerenter', onEnter);
  details.addEventListener('pointerleave', onLeave);
  details.addEventListener('focusin', onFocusIn);
  details.addEventListener('focusout', onFocusOut);
  summary.addEventListener('click', onClick);
  details.addEventListener('keydown', onKeydown);
  document.addEventListener('pointerdown', onDocumentPointerDown);

  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    window.clearTimeout(focusTimer);
    pinned = false;
    details.open = false;
    details.removeEventListener('pointerenter', onEnter);
    details.removeEventListener('pointerleave', onLeave);
    details.removeEventListener('focusin', onFocusIn);
    details.removeEventListener('focusout', onFocusOut);
    summary.removeEventListener('click', onClick);
    details.removeEventListener('keydown', onKeydown);
    document.removeEventListener('pointerdown', onDocumentPointerDown);
  };
}

export function mountIslandHead(): IslandCleanup {
  const head = queryDom<HTMLElement>(document, DOM_SELECTORS.islandHead);
  if (!head) return () => {};
  const archiveCleanup = mountArchiveNotices(head);
  const actions = head.querySelector<HTMLElement>(DOM_SELECTORS.islandActions);
  const more = head.querySelector<HTMLElement>(DOM_SELECTORS.islandMore);
  const meta = head.querySelector<HTMLElement>(DOM_SELECTORS.islandMeta);
  const metaMenuWrap = head.querySelector<HTMLElement>(DOM_SELECTORS.islandMetaMenu);
  const moreMenu = more ? readActionMenu(more) : null;
  const metaMenu = metaMenuWrap ? readActionMenu(metaMenuWrap) : null;
  if (
    !actions ||
    !more ||
    !meta ||
    !metaMenuWrap ||
    !moreMenu?.body ||
    !metaMenu?.body
  ) {
    return archiveCleanup;
  }

  const narrow = window.matchMedia('(max-width: 900px)');
  const inlineNodes = Array.from(actions.children);
  const hasMeta = meta.childElementCount > 0;
  let collapsed = false;
  let metaCollapsed = false;

  function expand(): void {
    if (!collapsed) return;
    for (const node of inlineNodes) actions!.appendChild(node);
    // The menu state is owned by the shared action-menu protocol; expanding
    // only returns the items and closes the popup if it was open.
    setActionMenuOpen(moreMenu!, false);
    head!.classList.remove('is-collapsed');
    collapsed = false;
  }

  function collapse(): void {
    if (collapsed) return;
    revealActionMenuBody(moreMenu!);
    for (const node of Array.from(actions!.children)) {
      moreMenu!.body!.appendChild(node);
    }
    head!.classList.add('is-collapsed');
    collapsed = true;
  }

  function expandMeta(): void {
    if (!metaCollapsed) return;
    head!.insertBefore(meta!, metaMenuWrap!);
    setActionMenuOpen(metaMenu!, false);
    head!.classList.remove('is-meta-collapsed');
    metaCollapsed = false;
  }

  function collapseMeta(): void {
    if (metaCollapsed) return;
    revealActionMenuBody(metaMenu!);
    metaMenu!.body!.appendChild(meta!);
    setActionMenuOpen(metaMenu!, false);
    head!.classList.add('is-meta-collapsed');
    metaCollapsed = true;
  }

  function metaNaturalWidth(): number {
    const items = Array.from(meta!.children) as HTMLElement[];
    if (items.length === 0) return 0;
    const gap = Number.parseFloat(getComputedStyle(meta!).columnGap) || 4;
    return items.reduce((sum, item) => sum + item.getBoundingClientRect().width, 0)
      + gap * Math.max(0, items.length - 1);
  }

  let frame = 0;
  function sync(): void {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      expand();
      expandMeta();
      const style = getComputedStyle(head!);
      const padding = (Number.parseFloat(style.paddingLeft) || 0)
        + (Number.parseFloat(style.paddingRight) || 0);
      const available = head!.clientWidth - padding;
      const gap = Number.parseFloat(style.columnGap) || 16;
      const metaWidth = hasMeta ? metaNaturalWidth() : 0;
      if (narrow.matches || actions!.scrollWidth + gap + metaWidth > available) collapse();
      if (hasMeta) {
        const actionWidth = collapsed ? more!.offsetWidth : actions!.scrollWidth;
        if (narrow.matches || actionWidth + gap + metaWidth > available) collapseMeta();
      }
    });
  }

  sync();
  const onResize = (): void => sync();
  window.addEventListener('resize', onResize);

  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    archiveCleanup();
    window.removeEventListener('resize', onResize);
    window.cancelAnimationFrame(frame);
    frame = 0;
    expand();
    expandMeta();
    head.classList.remove('is-collapsed', 'is-meta-collapsed');
    setActionMenuOpen(moreMenu!, false);
    setActionMenuOpen(metaMenu!, false);
  };
}
