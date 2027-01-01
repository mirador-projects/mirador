// Directory row navigation: whole-row click forwarding, pressed feedback,
// return-position recording and the return flash/scroll restore.

import { isFreshTarget, saveReturnTarget, takeReturnTarget, type ReturnTarget } from "../../return-position";
import type { IslandCleanup } from "../../types";
import { readMediaEntry } from "../../contracts/media-contract";
import { DATA_ATTRS, DOM_SELECTORS, queryDom, queryDomAll } from "../../contracts/dom";

/// 与 `.dir-row.is-return` 配合的短暂高亮时长。
const RETURN_FLASH_MS = 2200;

function rowName(row: HTMLElement): string {
  return row.getAttribute(DATA_ATTRS.name) ?? row.getAttribute(DATA_ATTRS.file) ?? '';
}

function findRow(name: string): HTMLElement | null {
  return (
    queryDomAll<HTMLElement>(document, DOM_SELECTORS.dirRow).find(
      (node) => rowName(node) === name,
    ) ?? null
  );
}

/// 短暂高亮来源行。`y` 存在时恢复原滚动位置（来源行当时就在视口内，不强行
/// 改变滚动偏移）；没有 `y`（文件页面包屑）时保持原来的居中定位。
function flashRow(row: HTMLElement, y?: number): IslandCleanup {
  let frame = 0;
  let timer = 0;
  let disposed = false;
  frame = requestAnimationFrame(() => {
    frame = 0;
    if (disposed) return;
    const card = queryDom<HTMLElement>(document, DOM_SELECTORS.contentCard);
    if (typeof y === 'number' && card) card.scrollTop = y;
    else row.scrollIntoView({ block: 'center', inline: 'nearest' });
    row.classList.add('is-return');
    timer = window.setTimeout(() => row.classList.remove('is-return'), RETURN_FLASH_MS);
  });
  return () => {
    if (disposed) return;
    disposed = true;
    if (frame) cancelAnimationFrame(frame);
    if (timer) window.clearTimeout(timer);
    row.classList.remove('is-return');
  };
}

export function applyReturnTarget(target: ReturnTarget | null): IslandCleanup {
  if (!target || target.dir !== window.location.pathname || !isFreshTarget(target)) return () => {};
  if (target.file) {
    const row = findRow(target.file);
    if (row) {
      return flashRow(row, typeof target.y === 'number' ? target.y : undefined);
    }
  }
  if (typeof target.y === 'number') {
    const card = queryDom<HTMLElement>(document, DOM_SELECTORS.contentCard);
    if (card) {
      let frame = requestAnimationFrame(() => {
        frame = 0;
        card.scrollTop = target.y ?? 0;
      });
      return () => {
        if (frame) cancelAnimationFrame(frame);
        frame = 0;
      };
    }
  }
  return () => {};
}

/// 点击目录行里会导航的链接（文件、目录、压缩包或包内条目）时记录来源目录、
/// 行名和滚动位置；返回该目录时恢复滚动并高亮原行。记录以 pathname 为键，
/// 真实目录与压缩包虚拟目录互不覆盖；下载与媒体预览不离开当前目录，不记录。
export function rememberRowPosition(event: MouseEvent): void {
  if (event.defaultPrevented || event.button !== 0) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const target = event.target as Element | null;
  const anchor = target?.closest<HTMLAnchorElement>('a[href]');
  const row = anchor?.closest<HTMLElement>(DOM_SELECTORS.dirRow);
  if (!anchor || !row || row.getAttribute(DATA_ATTRS.media)) return;
  if (anchor.hasAttribute(DATA_ATTRS.zip)) return;
  const name = rowName(row);
  if (!name) return;
  let url: URL;
  try {
    url = new URL(anchor.getAttribute('href') ?? '', window.location.href);
  } catch {
    return;
  }
  if (url.origin !== window.location.origin) return;
  if (url.searchParams.has('download')) return;
  const card = queryDom<HTMLElement>(document, DOM_SELECTORS.contentCard);
  saveReturnTarget({
    dir: window.location.pathname,
    file: name,
    y: Math.round(card?.scrollTop ?? 0),
  });
}

/// The filename is the only link in a directory row. Tapping the icon,
/// metadata or blank space should follow it as well, except for row actions
/// and media rows (which open the preview viewer from the whole row).
export function mountRowNavigation(): IslandCleanup {
  let pressedRow: HTMLElement | null = null;
  let pressX = 0;
  let pressY = 0;
  let clearTimer = 0;
  let disposed = false;
  const clearPressed = (): void => {
    window.clearTimeout(clearTimer);
    pressedRow?.classList.remove('is-pressed');
    pressedRow = null;
  };
  // 点击行会立即导航：提示保持到页面卸载或短暂延时后再撤掉，
  // 这样触屏按压不会出现“亮一下又灭”的闪烁。
  const releasePressed = (): void => {
    window.clearTimeout(clearTimer);
    clearTimer = window.setTimeout(clearPressed, 450);
  };
  const onPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0) return;
    const target = event.target as Element | null;
    const row = target?.closest<HTMLElement>(DOM_SELECTORS.dirRow);
    if (!row || target?.closest(DOM_SELECTORS.rowActions)) return;
    clearPressed();
    pressX = event.clientX;
    pressY = event.clientY;
    row.classList.add('is-pressed');
    pressedRow = row;
  };
  const onPointerMove = (event: PointerEvent): void => {
    if (!pressedRow) return;
    if (Math.abs(event.clientX - pressX) > 8 || Math.abs(event.clientY - pressY) > 8) clearPressed();
  };
  const onClick = (event: MouseEvent): void => {
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const target = event.target as Element | null;
    const row = target?.closest<HTMLElement>(DOM_SELECTORS.dirRow);
    if (!row || readMediaEntry(row)) return;
    if (target?.closest(`a, button, summary, input, select, textarea, label, [role="button"], ${DOM_SELECTORS.rowActions}, .more-panel`)) return;
    const link = row.querySelector<HTMLAnchorElement>(`a${DOM_SELECTORS.rowName}[href]`);
    if (!link) return;
    const selection = window.getSelection?.();
    if (selection && selection.toString().trim().length > 0) return;
    link.click();
  };
  document.addEventListener('pointerdown', onPointerDown, { passive: true });
  document.addEventListener('pointermove', onPointerMove, { passive: true });
  document.addEventListener('pointerup', releasePressed, { passive: true });
  document.addEventListener('pointercancel', clearPressed, { passive: true });
  window.addEventListener('pagehide', clearPressed, { passive: true });
  document.addEventListener('click', onClick);
  return () => {
    if (disposed) return;
    disposed = true;
    document.removeEventListener('pointerdown', onPointerDown);
    document.removeEventListener('pointermove', onPointerMove);
    document.removeEventListener('pointerup', releasePressed);
    document.removeEventListener('pointercancel', clearPressed);
    window.removeEventListener('pagehide', clearPressed);
    document.removeEventListener('click', onClick);
    clearPressed();
  };
}
