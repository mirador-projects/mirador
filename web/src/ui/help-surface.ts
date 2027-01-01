/**
 * Shared help/tooltip surface coordination.
 *
 * Three surfaces keep their own semantics and appearance — decorative floating
 * tooltips (UI-01/UI-13), interactive help bubbles (settings/export dialog) and
 * the rich field-help panel (SET-09) — while sharing placement, viewport
 * clamping/flipping, the 170 ms hide grace, single-active enforcement,
 * selection protection, dismiss-layer wiring and the touch guard. A surface
 * that opens closes whichever other help surface was active first.
 */
import { pushLayer, type DismissReason } from './layers';
import { DATA_ATTRS } from '../contracts/dom';

export const HELP_HIDE_DELAY_MS = 170;
export const HELP_TOUCH_GUARD_MS = 700;
export const FIELD_HELP_PAD = 12;

export interface HelpSurfaceHandle {
  id: string;
  /** Close this surface immediately (called when another help surface opens). */
  close: () => void;
}

let activeSurface: HelpSurfaceHandle | null = null;
let hideTimer = 0;
let lastTouchAt = -Infinity;

function noteTouchPointer(event: PointerEvent): void {
  if (event.pointerType === 'touch') lastTouchAt = Date.now();
}

/** True briefly after a touch pointerdown so hover/focus never opens help under a tap. */
export function isTouchGuarded(): boolean {
  return Date.now() - lastTouchAt < HELP_TOUCH_GUARD_MS;
}

export function noteTouchDown(event: PointerEvent): void {
  noteTouchPointer(event);
}

let guardsInstalled = false;
export function installHelpSurfaceGuards(): void {
  if (guardsInstalled || typeof document === 'undefined') return;
  guardsInstalled = true;
  document.addEventListener('pointerdown', noteTouchPointer, { capture: true, passive: true });
}

/** Make `handle` the single active help surface, closing any previous one. */
export function activateHelpSurface(handle: HelpSurfaceHandle): void {
  cancelHelpHide();
  const previous = activeSurface;
  if (previous && previous !== handle) {
    activeSurface = null;
    previous.close();
  }
  activeSurface = handle;
}

export function deactivateHelpSurface(handle: HelpSurfaceHandle): void {
  if (activeSurface === handle) activeSurface = null;
  cancelHelpHide();
}

export function cancelHelpHide(): void {
  if (!hideTimer) return;
  window.clearTimeout(hideTimer);
  hideTimer = 0;
}

/** Schedule the shared 170 ms hide grace; only the still-active surface may hide. */
export function scheduleHelpHide(handle: HelpSurfaceHandle, attempt: () => void): void {
  // A stale surface that is no longer active must not cancel or replace the
  // hide timer owned by the currently active help surface.
  if (activeSurface !== handle) return;
  cancelHelpHide();
  hideTimer = window.setTimeout(() => {
    hideTimer = 0;
    if (activeSurface !== handle) return;
    attempt();
  }, HELP_HIDE_DELAY_MS);
}

export function hasSelectionInside(nodes: Array<Node | null | undefined>): boolean {
  if (typeof window === 'undefined') return false;
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !selection.toString().trim()) return false;
  return nodes.some((node) =>
    node instanceof Node &&
    (node.contains(selection.anchorNode) || node.contains(selection.focusNode)),
  );
}

/** Register a dismiss layer for an open help surface (selection protects it from outside clicks). */
export function openHelpLayer(options: {
  id: string;
  nodes: () => Array<Node | null | undefined>;
  onDismiss: (reason: DismissReason) => void;
}): () => void {
  return pushLayer({
    id: options.id,
    contains: (target) => {
      const nodes = options.nodes().filter((node): node is Node => node instanceof Node);
      return nodes.some((node) => node.contains(target)) || hasSelectionInside(nodes);
    },
    onDismiss: options.onDismiss,
  });
}

export interface FloatingPlacementOptions {
  anchor: HTMLElement;
  panel: HTMLElement;
  side: 'above' | 'below';
  gap: number;
  margin: number;
  widthVar?: string;
  hoverLift?: number;
  belowContainer?: string;
  source: 'hover' | 'focus';
  reducedMotion: boolean;
}

export function placeFloatingTooltip(options: FloatingPlacementOptions): 'top' | 'bottom' {
  const { anchor, panel, side, gap, margin, widthVar, hoverLift, belowContainer, source, reducedMotion } = options;
  const anchorRect = anchor.getBoundingClientRect();
  if (widthVar) panel.style.setProperty(widthVar, `${Math.round(anchorRect.width)}px`);
  const tipRect = panel.getBoundingClientRect();
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  let left = anchorRect.left + anchorRect.width / 2 - tipRect.width / 2;
  const maxLeft = Math.max(margin, viewportWidth - tipRect.width - margin);
  left = Math.min(Math.max(left, margin), maxLeft);
  const maxTop = Math.max(margin, viewportHeight - tipRect.height - margin);
  let top = margin;
  let placement: 'top' | 'bottom' = 'bottom';
  if (side === 'above') {
    const lift = source === 'hover' && !reducedMotion ? (hoverLift ?? 0) : 0;
    const anchorTop = anchorRect.top - lift;
    const anchorBottom = anchorRect.bottom - lift;
    const above = anchorTop - gap - tipRect.height;
    const below = anchorBottom + gap;
    const fitsAbove = above >= margin;
    const fitsBelow = below + tipRect.height <= viewportHeight - margin;
    top = above;
    placement = 'top';
    if (!fitsAbove && fitsBelow) {
      top = below;
      placement = 'bottom';
    } else if (!fitsAbove && !fitsBelow) {
      // Neither side fits: use the roomier side, then clamp to the viewport.
      placement = anchorTop > viewportHeight - anchorBottom ? 'top' : 'bottom';
      top = placement === 'top' ? above : below;
    }
  } else {
    const container = belowContainer ? anchor.closest<HTMLElement>(belowContainer) : null;
    const base = container ? container.getBoundingClientRect().bottom : anchorRect.bottom;
    top = Math.max(anchorRect.bottom, base) + gap;
    placement = 'bottom';
  }
  top = Math.min(Math.max(top, margin), maxTop);
  panel.style.left = `${Math.round(left)}px`;
  panel.style.top = `${Math.round(top)}px`;
  panel.setAttribute(DATA_ATTRS.placement, placement);
  return placement;
}

/** Fixed help bubble anchored to the host's start edge (export confirmation info icons). */
export function placeAnchoredHelpTip(
  host: HTMLElement,
  tip: HTMLElement,
  margin = 8,
  gap = 8,
): void {
  const rect = host.getBoundingClientRect();
  const width = tip.offsetWidth;
  const height = tip.offsetHeight;
  let left = rect.left - gap;
  if (left + width > window.innerWidth - margin) left = window.innerWidth - width - margin;
  if (left < margin) left = margin;
  let top = rect.bottom + gap;
  if (top + height > window.innerHeight - margin) top = rect.top - height - gap;
  if (top < margin) top = margin;
  tip.style.left = `${Math.round(left)}px`;
  tip.style.top = `${Math.round(top)}px`;
}

/** Field-help floating panel: below the field control, flipping above when tight. */
export function placeFieldHelp(
  trigger: HTMLElement,
  panel: HTMLElement,
  control: HTMLElement,
): void {
  const triggerRect = trigger.getBoundingClientRect();
  const panelRect = panel.getBoundingClientRect();
  const controlRect = control.getBoundingClientRect();
  const left = Math.max(
    FIELD_HELP_PAD,
    Math.min(window.innerWidth - panelRect.width - FIELD_HELP_PAD, triggerRect.left),
  );
  let top: number;
  let placement: 'below' | 'above';
  if (controlRect.bottom + 10 + panelRect.height <= window.innerHeight - FIELD_HELP_PAD) {
    top = controlRect.bottom + 10;
    placement = 'below';
  } else if (triggerRect.top - 10 - panelRect.height >= FIELD_HELP_PAD) {
    top = triggerRect.top - 10 - panelRect.height;
    placement = 'above';
  } else {
    top = Math.max(FIELD_HELP_PAD, window.innerHeight - panelRect.height - FIELD_HELP_PAD);
    placement = 'above';
  }
  panel.classList.toggle('is-below', placement === 'below');
  panel.classList.toggle('is-above', placement === 'above');
  panel.style.left = `${Math.round(left)}px`;
  panel.style.top = `${Math.round(top)}px`;
  const arrowX = Math.max(20, Math.min(panelRect.width - 20, triggerRect.left + triggerRect.width / 2 - left));
  panel.style.setProperty('--arrow-x', `${Math.round(arrowX)}px`);
}

if (typeof document !== 'undefined') installHelpSurfaceGuards();
