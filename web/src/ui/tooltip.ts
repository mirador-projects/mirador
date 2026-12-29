/**
 * Shared body-level floating tooltip.
 *
 * Extracted from the root-selection page tooltip (UI-13) so the topbar title
 * (UI-01) can reuse the same portal, viewport clamping, hover/focus gating,
 * touch guard, Escape/scroll/resize dismissal and reduced-motion handling.
 * The portal lives on `document.body`, outside any overflowing card or bar,
 * and is decorative (`aria-hidden`), so it never joins an accessible name.
 *
 * Two placement modes:
 * - `above`: centered over the anchor, flips below when the viewport top is too
 *   tight, then clamps to the viewport (root cards).
 * - `below`: centered below the anchor, optionally against the bottom edge of
 *   its closest container (topbar title: below the bar, not inside it), then
 *   clamped to the viewport.
 */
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
  /**
   * For `below`: anchor the bubble to this closest container's bottom edge
   * instead of the target's bottom edge.
   */
  belowContainer?: string;
  /** Window after a touch pointerdown during which tooltips stay hidden. */
  touchGuardMs?: number;
}

const DEFAULT_TOUCH_GUARD_MS = 700;

export class FloatingTooltip {
  readonly element: HTMLDivElement;
  private readonly config: FloatingTooltipConfig;
  private readonly hoverMedia: MediaQueryList;
  private readonly reducedMotion: MediaQueryList;
  private readonly touchGuardMs: number;
  private active: HTMLElement | null = null;
  private activeBy: TooltipSource | null = null;
  private lastTouchAt = -Infinity;
  private disposed = false;

  constructor(config: FloatingTooltipConfig) {
    this.config = config;
    this.hoverMedia = window.matchMedia(config.hoverQuery);
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    this.touchGuardMs = config.touchGuardMs ?? DEFAULT_TOUCH_GUARD_MS;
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
    if (this.element.hidden && this.active === null) return;
    this.element.hidden = true;
    this.element.textContent = '';
    this.element.removeAttribute('data-placement');
    this.active = null;
    this.activeBy = null;
  }

  show(anchor: HTMLElement, text: string, source: TooltipSource = 'hover'): void {
    if (this.disposed || !this.hoverMedia.matches) return;
    if (!text) return;
    this.active = anchor;
    this.activeBy = source;
    this.element.textContent = text;
    if (this.config.widthVar) {
      this.element.style.setProperty(
        this.config.widthVar,
        `${Math.round(anchor.getBoundingClientRect().width)}px`,
      );
    }
    this.element.hidden = false;
    this.place(anchor, source);
  }

  private place(anchor: HTMLElement, source: TooltipSource): void {
    const anchorRect = anchor.getBoundingClientRect();
    const tipRect = this.element.getBoundingClientRect();
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const { gap, margin } = this.config;
    let left = anchorRect.left + anchorRect.width / 2 - tipRect.width / 2;
    const maxLeft = Math.max(margin, viewportWidth - tipRect.width - margin);
    left = Math.min(Math.max(left, margin), maxLeft);
    const maxTop = Math.max(margin, viewportHeight - tipRect.height - margin);
    let top = margin;
    let placement: 'top' | 'bottom' = 'bottom';
    if (this.config.side === 'above') {
      const lift =
        source === 'hover' && !this.reducedMotion.matches ? (this.config.hoverLift ?? 0) : 0;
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
      const container = this.config.belowContainer
        ? anchor.closest<HTMLElement>(this.config.belowContainer)
        : null;
      const base = container ? container.getBoundingClientRect().bottom : anchorRect.bottom;
      top = Math.max(anchorRect.bottom, base) + gap;
      placement = 'bottom';
    }
    top = Math.min(Math.max(top, margin), maxTop);
    this.element.style.left = `${Math.round(left)}px`;
    this.element.style.top = `${Math.round(top)}px`;
    this.element.dataset.placement = placement;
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
    if (event.pointerType === 'touch' || Date.now() - this.lastTouchAt < this.touchGuardMs) {
      return;
    }
    this.show(anchor, text, 'hover');
  }

  onPointerLeave(anchor: HTMLElement, event: PointerEvent): void {
    if (event.pointerType === 'touch') return;
    if (this.active === anchor && this.activeBy === 'hover') this.hide();
  }

  onFocus(anchor: HTMLElement, text: string): void {
    // A tap focuses the link on hybrid devices; touch never shows a tooltip.
    if (Date.now() - this.lastTouchAt < this.touchGuardMs) return;
    if (this.active === anchor && this.activeBy === 'hover') return;
    this.show(anchor, text, 'focus');
  }

  onBlur(anchor: HTMLElement): void {
    if (this.active === anchor && this.activeBy === 'focus') this.hide();
  }

  onPointerDown(event: PointerEvent): void {
    if (event.pointerType !== 'touch') return;
    this.lastTouchAt = Date.now();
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
