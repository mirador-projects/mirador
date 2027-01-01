import type { IslandCleanup } from '../types';
import {
  applyScrollbarRail,
  claimRail,
  measureRail,
  RAIL_MOBILE_QUERY,
  railOwner,
  readRailParts,
  releaseRail,
  type RailParts,
} from '../ui/scroll-rail';

const SCROLL_MIN = 24;
const SCROLL_FADE_MS = 900;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Custom scrollbar for the content card, laid out inside the island edge. */
class CardScrollbar {
  private readonly parts: RailParts;
  private readonly card: HTMLElement;
  private readonly main: HTMLElement;
  private readonly mobileQuery = window.matchMedia(RAIL_MOBILE_QUERY);
  private rail: HTMLDivElement | null = null;
  private thumb: HTMLDivElement | null = null;
  private active = false;
  private railHeight = 0;
  private thumbHeight = 0;
  private dragging = false;
  private grab = 0;
  private layoutFrame = 0;
  private scrollFrame = 0;
  private fadeTimer = 0;
  private disposed = false;
  private mutationObserver: MutationObserver | null = null;
  private readonly resizeObserver =
    typeof ResizeObserver === 'function' ? new ResizeObserver(() => this.scheduleLayout()) : null;
  private readonly observed = new Set<Element>();
  private readonly onCardScroll = (): void => {
    if (this.disposed || !this.active) return;
    this.markScrolling();
    if (this.scrollFrame) return;
    this.scrollFrame = requestAnimationFrame(() => {
      this.scrollFrame = 0;
      if (!this.disposed) this.render();
    });
  };
  private readonly onResize = (): void => this.scheduleLayout();
  private readonly onMobileChange = (): void => this.scheduleLayout();
  private readonly onLoad = (): void => this.scheduleLayout();

  constructor(parts: RailParts) {
    this.parts = parts;
    this.card = parts.card;
    this.main = parts.main;
  }

  private ensureRail(): void {
    if (this.rail) return;
    const rail = document.createElement('div');
    rail.className = 'card-scrollbar';
    rail.setAttribute('aria-hidden', 'true');
    const thumb = document.createElement('div');
    thumb.className = 'card-scrollbar-thumb';
    rail.appendChild(thumb);
    this.main.appendChild(rail);
    this.rail = rail;
    this.thumb = thumb;
    claimRail('scrollbar');
    this.bindRail(rail);
  }

  private bindRail(rail: HTMLDivElement): void {
    rail.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || !this.thumb) return;
      const thumbRect = this.thumb.getBoundingClientRect();
      const inside = event.clientY >= thumbRect.top && event.clientY <= thumbRect.bottom;
      this.grab = inside ? event.clientY - thumbRect.top : this.thumbHeight / 2;
      this.dragging = true;
      rail.classList.add('is-dragging');
      try {
        rail.setPointerCapture(event.pointerId);
      } catch {
        // Synthetic pointers cannot be captured; dragging still works inside the rail.
      }
      this.scrollToPointer(event.clientY);
      event.preventDefault();
    });
    rail.addEventListener('pointermove', (event) => {
      if (this.dragging) this.scrollToPointer(event.clientY);
    });
    const stopDragging = (): void => {
      this.dragging = false;
      rail.classList.remove('is-dragging');
    };
    rail.addEventListener('pointerup', stopDragging);
    rail.addEventListener('pointercancel', stopDragging);
    rail.addEventListener(
      'wheel',
      (event) => {
        event.preventDefault();
        this.card.scrollTop += event.deltaY;
      },
      { passive: false },
    );
  }

  private scrollRatio(): number {
    const max = Math.max(0, this.card.scrollHeight - this.card.clientHeight);
    return max > 0 ? clamp(this.card.scrollTop / max, 0, 1) : 0;
  }

  private markScrolling(): void {
    if (!this.rail) return;
    this.rail.classList.add('is-scrolling');
    window.clearTimeout(this.fadeTimer);
    this.fadeTimer = window.setTimeout(
      () => this.rail?.classList.remove('is-scrolling'),
      SCROLL_FADE_MS,
    );
  }

  private render(): void {
    const { rail, thumb, card } = this;
    if (!rail || !thumb) return;
    const scrollable = card.scrollHeight > card.clientHeight;
    if (this.railHeight > 0) {
      this.thumbHeight = scrollable
        ? clamp(
            Math.round((this.railHeight * card.clientHeight) / Math.max(card.scrollHeight, 1)),
            SCROLL_MIN,
            this.railHeight,
          )
        : 0;
      thumb.style.height = `${this.thumbHeight}px`;
      thumb.style.top = `${Math.round(this.scrollRatio() * Math.max(0, this.railHeight - this.thumbHeight))}px`;
      thumb.hidden = !scrollable;
      rail.style.pointerEvents = scrollable ? '' : 'none';
    }
  }

  private layout(): void {
    if (this.disposed) return;
    // The generic card scrollbar owns the rail on every page except desktop
    // source pages (the minimap island owns both the rail and the column there).
    const nextActive = railOwner() === 'scrollbar';
    if (nextActive !== this.active) {
      this.active = nextActive;
      if (!this.active) {
        if (this.rail) {
          this.rail.style.display = 'none';
          this.rail.classList.remove('is-scrolling', 'is-dragging');
        }
        releaseRail('scrollbar', { parts: this.parts });
        this.railHeight = 0;
        return;
      }
    }
    if (!this.active) return;
    this.ensureRail();
    const rail = this.rail!;
    rail.style.display = '';

    const geometry = measureRail(this.parts);
    this.railHeight = geometry.railHeight;
    rail.style.left = `${geometry.railLeft}px`;
    rail.style.top = `${geometry.railTop}px`;
    rail.style.height = `${geometry.railHeight}px`;
    // Find-panel and back-to-top offsets share one measurement with the minimap.
    applyScrollbarRail(this.parts, geometry);
    this.render();
  }

  private scheduleLayout(): void {
    if (this.disposed || this.layoutFrame) return;
    this.layoutFrame = requestAnimationFrame(() => {
      this.layoutFrame = 0;
      if (!this.disposed) this.layout();
    });
  }

  private scrollToPointer(clientY: number): void {
    if (!this.rail || this.railHeight <= 0 || this.thumbHeight <= 0) return;
    const rect = this.rail.getBoundingClientRect();
    const max = Math.max(0, this.card.scrollHeight - this.card.clientHeight);
    const top = clamp(clientY - rect.top - this.grab, 0, rect.height - this.thumbHeight);
    const ratio = top / Math.max(1, rect.height - this.thumbHeight);
    this.card.scrollTop = Math.round(ratio * max);
  }

  private bindCard(): void {
    this.card.addEventListener('scroll', this.onCardScroll, { passive: true });
    window.addEventListener('resize', this.onResize);
    this.mobileQuery.addEventListener('change', this.onMobileChange);
    document.addEventListener('load', this.onLoad, true);
  }

  private observeContents(): void {
    if (!this.resizeObserver) return;
    for (const element of Array.from(this.observed)) {
      if (!this.card.contains(element)) {
        this.resizeObserver.unobserve(element);
        this.observed.delete(element);
      }
    }
    const targets = [this.card, ...Array.from(this.card.children)];
    for (const element of targets) {
      if (this.observed.has(element)) continue;
      this.observed.add(element);
      this.resizeObserver.observe(element);
    }
  }

  private watchMutations(): void {
    this.observeContents();
    if (typeof MutationObserver !== 'function') return;
    this.mutationObserver = new MutationObserver(() => {
      if (this.disposed) return;
      this.observeContents();
      this.scheduleLayout();
    });
    this.mutationObserver.observe(this.card, { childList: true, subtree: true });
  }

  mount(): void {
    this.bindCard();
    this.watchMutations();
    this.layout();
  }

  destroy(): void {
    if (this.disposed) return;
    this.disposed = true;
    window.clearTimeout(this.fadeTimer);
    this.fadeTimer = 0;
    if (this.layoutFrame) window.cancelAnimationFrame(this.layoutFrame);
    if (this.scrollFrame) window.cancelAnimationFrame(this.scrollFrame);
    this.layoutFrame = 0;
    this.scrollFrame = 0;
    this.resizeObserver?.disconnect();
    this.mutationObserver?.disconnect();
    this.card.removeEventListener('scroll', this.onCardScroll);
    window.removeEventListener('resize', this.onResize);
    this.mobileQuery.removeEventListener('change', this.onMobileChange);
    document.removeEventListener('load', this.onLoad, true);
    this.rail?.remove();
    this.rail = null;
    this.thumb = null;
    releaseRail('scrollbar', { parts: this.parts });
  }
}

export function mountCardScrollbar(): IslandCleanup {
  const parts = readRailParts();
  if (!parts) return () => {};
  const scrollbar = new CardScrollbar(parts);
  scrollbar.mount();
  return () => scrollbar.destroy();
}
