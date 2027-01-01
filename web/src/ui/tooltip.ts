/**
 * Shared body-level floating tooltip (decorative).
 *
 * Placement, viewport clamping/flipping, the 170 ms hide grace, single-active
 * help coordination, selection protection, dismiss-layer handling and the
 * touch guard live in `./help-surface`; this module keeps the portal, hover/
 * focus/touch event semantics and reduced-motion hover-lift behaviour used by
 * the root-selection page (UI-13) and the topbar title (UI-01).
 */
import {
  activateHelpSurface, deactivateHelpSurface, hasSelectionInside, isTouchGuarded,
  noteTouchDown, openHelpLayer, placeFloatingTooltip, scheduleHelpHide,
  type HelpSurfaceHandle,
} from './help-surface';
import { DATA_ATTRS } from '../contracts/dom';

export type TooltipSide = 'above' | 'below';
export type TooltipSource = 'hover' | 'focus';

export interface FloatingTooltipConfig {
  /** Portal element id. */
  id: string;
  /** Portal classes (shared `ui-tooltip` plus a feature class). */
  className: string;
  /** Optional marker attribute set to `"1"` (e.g. `data-roots-tooltip`). */
  marker?: string;
  /** Media query that must match before the tooltip may show. */
  hoverQuery: string;
  side: TooltipSide;
  gap: number;
  margin: number;
  /** CSS custom property that receives the anchor width. */
  widthVar?: string;
  /** Match a translated hover state of the anchor (root cards lift by 3px). */
  hoverLift?: number;
  /** For `below`: anchor the bubble to this closest container's bottom edge. */
  belowContainer?: string;
}

export class FloatingTooltip {
  readonly element: HTMLDivElement;
  private readonly config: FloatingTooltipConfig;
  private readonly hoverMedia: MediaQueryList;
  private readonly reducedMotion: MediaQueryList;
  private readonly handle: HelpSurfaceHandle;
  private active: HTMLElement | null = null;
  private activeBy: TooltipSource | null = null;
  private offLayer: (() => void) | null = null;
  private disposed = false;

  constructor(config: FloatingTooltipConfig) {
    this.config = config;
    this.hoverMedia = window.matchMedia(config.hoverQuery);
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    this.handle = { id: `floating-tooltip:${config.id}`, close: () => this.hide() };
    const tooltip = document.createElement('div');
    tooltip.className = config.className;
    tooltip.id = config.id;
    if (config.marker) tooltip.setAttribute(config.marker, '1');
    tooltip.setAttribute('role', 'tooltip');
    tooltip.setAttribute('aria-hidden', 'true');
    tooltip.hidden = true;
    document.body.appendChild(tooltip);
    this.element = tooltip;
    this.hoverMedia.addEventListener('change', this.onMediaChange);
  }

  /** True while this anchor owns the visible tooltip. */
  isShowing(anchor: HTMLElement): boolean {
    return this.active === anchor && !this.element.hidden;
  }

  hide(): void {
    this.offLayer?.();
    this.offLayer = null;
    deactivateHelpSurface(this.handle);
    if (this.element.hidden && this.active === null) return;
    this.element.hidden = true;
    this.element.textContent = '';
    this.element.removeAttribute(DATA_ATTRS.placement);
    this.active = null;
    this.activeBy = null;
  }

  private scheduleHide(): void {
    if (this.disposed || !this.active) return;
    scheduleHelpHide(this.handle, () => this.hideIfIdle());
  }

  private hideIfIdle(): void {
    const anchor = this.active;
    if (!anchor) return;
    if (hasSelectionInside([anchor])) return;
    if (this.activeBy === 'hover' && anchor.matches(':hover')) return;
    if (this.activeBy === 'focus' && document.activeElement === anchor) return;
    this.hide();
  }

  show(anchor: HTMLElement, text: string, source: TooltipSource = 'hover'): void {
    if (this.disposed || !this.hoverMedia.matches) return;
    if (!text) return;
    this.active = anchor;
    this.activeBy = source;
    this.element.textContent = text;
    this.element.hidden = false;
    activateHelpSurface(this.handle);
    placeFloatingTooltip({
      anchor,
      panel: this.element,
      side: this.config.side,
      gap: this.config.gap,
      margin: this.config.margin,
      widthVar: this.config.widthVar,
      hoverLift: this.config.hoverLift,
      belowContainer: this.config.belowContainer,
      source,
      reducedMotion: this.reducedMotion.matches,
    });
    if (!this.offLayer) {
      this.offLayer = openHelpLayer({
        id: `floating-tooltip-layer:${this.config.id}`,
        nodes: () => [this.active, this.element],
        onDismiss: () => this.hide(),
      });
    }
  }

  /** Escape closes the tip; a top layer owns it first when it already handled the key. */
  handleKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || event.defaultPrevented || this.element.hidden) return;
    // Own the key: preventing the browser's native Escape action keeps focus
    // on the link (no blur/refocus that would immediately re-show the tip) and
    // avoids leaving the input pipeline in a state where the next wheel stalls.
    event.preventDefault();
    this.hide();
  }

  onPointerEnter(anchor: HTMLElement, event: PointerEvent, text: string): void {
    if (event.pointerType === 'touch' || isTouchGuarded()) return;
    this.show(anchor, text, 'hover');
  }

  onPointerLeave(anchor: HTMLElement, event: PointerEvent): void {
    if (event.pointerType === 'touch') return;
    if (this.active === anchor && this.activeBy === 'hover') this.scheduleHide();
  }

  onFocus(anchor: HTMLElement, text: string): void {
    // A tap focuses the link on hybrid devices; touch never shows a tooltip.
    if (isTouchGuarded()) return;
    if (this.active === anchor && this.activeBy === 'hover') return;
    this.show(anchor, text, 'focus');
  }

  onBlur(anchor: HTMLElement): void {
    if (this.active === anchor && this.activeBy === 'focus') this.scheduleHide();
  }

  onPointerDown(event: PointerEvent): void {
    noteTouchDown(event);
    if (event.pointerType !== 'touch') return;
    this.hide();
  }

  onMediaChange = (): void => {
    if (!this.hoverMedia.matches) this.hide();
  };

  onScroll = (): void => {
    this.hide();
  };

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.hoverMedia.removeEventListener('change', this.onMediaChange);
    this.hide();
    this.element.remove();
  }
}

export interface TooltipAnchorOptions {
  /** Text shown in the bubble, read at show time so SPA updates stay current. */
  text: () => string;
  /** Extra condition checked before showing (e.g. only while actually truncated). */
  canShow?: () => boolean;
  signal?: AbortSignal;
}

/** Bind hover/focus/touch-guard listeners for one anchor element. */
export function bindFloatingTooltip(
  tooltip: FloatingTooltip,
  anchor: HTMLElement,
  options: TooltipAnchorOptions,
): void {
  const { text, canShow, signal } = options;
  const value = (): string | null => {
    if (canShow && !canShow()) return null;
    const current = text();
    return current ? current : null;
  };
  anchor.addEventListener(
    'pointerenter',
    (event) => {
      const current = value();
      if (current !== null) tooltip.onPointerEnter(anchor, event, current);
    },
    { signal },
  );
  anchor.addEventListener('pointerleave', (event) => tooltip.onPointerLeave(anchor, event), {
    signal,
  });
  anchor.addEventListener(
    'focus',
    () => {
      const current = value();
      if (current !== null) tooltip.onFocus(anchor, current);
    },
    { signal },
  );
  anchor.addEventListener('blur', () => tooltip.onBlur(anchor), { signal });
  anchor.addEventListener('pointerdown', (event) => tooltip.onPointerDown(event), { signal });
}
