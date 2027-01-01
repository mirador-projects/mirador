// Minimap view: owns the DOM panel, scrollbar rail, layout/observers and
// lifecycle; painting and source-model collection live in painter/model.

import { SOURCE_FORMAT_CHANGE_EVENT } from "../../contracts/island-events";
import { DATA_ATTRS, DOM_SELECTORS, queryDom } from "../../contracts/dom";
import {
  applyMinimapRail,
  measureRail,
  railOwner,
  releaseRail,
  setMinimapReserve,
  type RailParts,
} from "../../ui/scroll-rail";
import {
  COLOR_REFRESH_MS,
  DEFAULT_GAP,
  DEFAULT_WIDTH,
  LINE_HEIGHT,
  MIN_SLIDER,
  SCROLL_FADE_MS,
  SCROLL_MIN,
  activeSourceWrap,
  buildModel,
  clamp,
  collectChunk,
  cssLength,
  type SourceModel,
} from "./model";
import { MinimapPainter } from "./painter";

interface MinimapParts {
  host: HTMLDivElement;
  canvas: HTMLCanvasElement;
  view: HTMLDivElement;
  context: CanvasRenderingContext2D;
}

export class Minimap {
  private readonly parts: RailParts;
  private readonly card: HTMLElement;
  private readonly main: HTMLElement;
  private activeWrap: HTMLElement;
  private readonly host: HTMLDivElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly view: HTMLDivElement;
  private readonly context: CanvasRenderingContext2D;
  private readonly painter: MinimapPainter;
  private readonly scrollbar: HTMLDivElement;
  private readonly scrollThumb: HTMLDivElement;
  private readonly root = document.documentElement;
  private width: number;
  private gap: number;
  private viewWidth = 0;
  private viewHeight = 0;
  private dpr = Math.max(1, window.devicePixelRatio || 1);
  private editorLineHeight = 21;
  private sliderHeight = 0;
  private railHeight = 0;
  private thumbHeight = 0;
  private dragging = false;
  private grab = 0;
  private railDragging = false;
  private railGrab = 0;
  private layoutFrame = 0;
  private scrollFrame = 0;
  private colorTimer = 0;
  private scrollTimer = 0;
  private model: SourceModel = { total: 0, chunks: [] };
  private allDirty = false;
  private readonly dirtyChunks = new Set<HTMLElement>();
  private resizeObserver: ResizeObserver | null = null;
  private colorObserver: MutationObserver | null = null;
  private themeObserver: MutationObserver | null = null;
  private disposed = false;
  private readonly startFrames: number[] = [];
  private readonly schemeQuery = window.matchMedia("(prefers-color-scheme: dark)");
  private readonly onSchemeChange = (): void => {
    if (this.disposed) return;
    this.model = buildModel(this.activeWrap);
    this.painter.clear();
    this.render();
  };
  private readonly onResize = (): void => this.scheduleLayout();
  private readonly formatHandler = (): void => this.onFormatChange();
  private readonly onCardScroll = (): void => {
    if (this.disposed) return;
    this.host.classList.add("is-scrolling");
    this.scrollbar.classList.add("is-scrolling");
    window.clearTimeout(this.scrollTimer);
    this.scrollTimer = window.setTimeout(() => {
      this.host.classList.remove("is-scrolling");
      this.scrollbar.classList.remove("is-scrolling");
    }, SCROLL_FADE_MS);
    if (this.scrollFrame) return;
    this.scrollFrame = requestAnimationFrame(() => {
      this.scrollFrame = 0;
      if (!this.disposed) this.render();
    });
  };

  constructor(rail: RailParts, sourceWrap: HTMLElement, parts: MinimapParts) {
    this.parts = rail;
    this.card = rail.card;
    this.main = rail.main;
    this.activeWrap = sourceWrap;
    this.host = parts.host;
    this.canvas = parts.canvas;
    this.view = parts.view;
    this.context = parts.context;
    this.painter = new MinimapPainter();
    this.width = cssLength("--minimap-width", DEFAULT_WIDTH);
    this.gap = cssLength("--minimap-gap", DEFAULT_GAP);
    this.scrollbar = document.createElement("div");
    this.scrollbar.className = "card-scrollbar";
    this.scrollbar.setAttribute("aria-hidden", "true");
    this.scrollThumb = document.createElement("div");
    this.scrollThumb.className = "card-scrollbar-thumb";
    this.scrollbar.appendChild(this.scrollThumb);
    this.main.appendChild(this.scrollbar);
    document.body.classList.add("has-card-scrollbar");
  }

  private scrollRatio(): number {
    const max = this.card.scrollHeight - this.card.clientHeight;
    return max > 0 ? clamp(this.card.scrollTop / max, 0, 1) : 0;
  }

  private render(): void {
    const ratio = this.scrollRatio();
    const contentHeight = this.model.total * LINE_HEIGHT;
    const canScroll = this.viewHeight > 0 && contentHeight > this.viewHeight;
    const cardScrollable = this.card.scrollHeight > this.card.clientHeight;
    if (this.railHeight > 0) {
      this.thumbHeight = cardScrollable
        ? clamp(
            Math.round(
              (this.railHeight * this.card.clientHeight) /
                Math.max(this.card.scrollHeight, 1),
            ),
            SCROLL_MIN,
            this.railHeight,
          )
        : 0;
      this.scrollThumb.style.height = `${this.thumbHeight}px`;
      this.scrollThumb.style.top = `${Math.round(ratio * Math.max(0, this.railHeight - this.thumbHeight))}px`;
      this.scrollThumb.hidden = !cardScrollable;
      this.scrollbar.style.pointerEvents = cardScrollable ? "" : "none";
    }
    if (this.editorLineHeight > 0 && this.viewHeight > 0) {
      this.sliderHeight = canScroll
        ? clamp(
            Math.round((this.viewHeight / this.editorLineHeight) * LINE_HEIGHT),
            MIN_SLIDER,
            this.viewHeight,
          )
        : this.viewHeight;
    }
    this.view.hidden = !canScroll;
    if (canScroll) {
      this.view.style.height = `${this.sliderHeight}px`;
      this.view.style.top = `${Math.round(ratio * (this.viewHeight - this.sliderHeight))}px`;
    }
    this.painter.draw(
      this.context,
      this.host,
      this.model,
      this.viewWidth,
      this.viewHeight,
      this.dpr,
      ratio,
      canScroll,
    );
  }

  private layout(): void {
    if (this.disposed) return;
    // Ownership, breakpoint and page-type rules are shared with cardscroll.ts.
    if (railOwner() !== "minimap") {
      this.host.style.display = "none";
      this.scrollbar.style.display = "none";
      // 窄屏由 scrollbar 岛的窗口滚动轨道统一管理 findPanel / totop 的偏移，
      // 这里不能清空，否则格式化等触发布局变化时回顶按钮会跳位。
      releaseRail("minimap");
      setMinimapReserve(null);
      return;
    }
    this.host.style.display = "";
    this.scrollbar.style.display = "";
    const layout = measureRail(this.parts);
    this.width = cssLength("--minimap-width", DEFAULT_WIDTH);
    this.gap = cssLength("--minimap-gap", DEFAULT_GAP);
    const hostLeft = Math.round(layout.railLeft - this.gap - this.width);
    const nextDpr = Math.max(1, window.devicePixelRatio || 1);
    const dprChanged = nextDpr !== this.dpr;
    this.dpr = nextDpr;
    const codeElement = queryDom<HTMLElement>(
      this.activeWrap,
      DOM_SELECTORS.sourceAnyCode,
    );
    const lineHeight = codeElement
      ? Number.parseFloat(getComputedStyle(codeElement).lineHeight)
      : 21;
    this.editorLineHeight =
      Number.isFinite(lineHeight) && lineHeight > 0 ? lineHeight : 21;
    this.host.style.width = `${this.width}px`;
    this.host.style.top = `${layout.railTop}px`;
    // Leave the rounded bottom edge of the island untouched.
    this.host.style.height = `${layout.railHeight}px`;
    this.host.style.left = `${hostLeft}px`;
    this.host.style.right = "auto";
    this.railHeight = layout.railHeight;
    this.scrollbar.style.left = `${layout.railLeft}px`;
    this.scrollbar.style.top = `${layout.railTop}px`;
    this.scrollbar.style.height = `${this.railHeight}px`;
    // Find-panel/back-to-top offsets and the minimap reserve come from the
    // shared scroll-rail contract (the same measurement cardscroll.ts uses).
    applyMinimapRail(this.parts, layout, hostLeft, this.width, this.gap);
    const nextWidth = this.host.clientWidth;
    const nextHeight = this.host.clientHeight;
    if (
      dprChanged ||
      nextWidth !== this.viewWidth ||
      nextHeight !== this.viewHeight
    ) {
      this.painter.clear();
      this.viewWidth = nextWidth;
      this.viewHeight = nextHeight;
      this.canvas.width = Math.max(1, Math.round(this.viewWidth * this.dpr));
      this.canvas.height = Math.max(1, Math.round(this.viewHeight * this.dpr));
      this.canvas.style.width = `${this.viewWidth}px`;
      this.canvas.style.height = `${this.viewHeight}px`;
      this.context.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    }
    this.render();
  }

  private scheduleLayout(): void {
    if (this.disposed || this.layoutFrame) return;
    this.layoutFrame = requestAnimationFrame(() => {
      this.layoutFrame = 0;
      if (!this.disposed) this.layout();
    });
  }

  private refreshColors(): void {
    if (this.disposed) return;
    this.colorTimer = 0;
    if (this.allDirty) {
      this.allDirty = false;
      this.dirtyChunks.clear();
      this.model = buildModel(this.activeWrap);
      this.painter.clear();
      this.render();
      return;
    }
    for (const chunk of this.dirtyChunks) {
      const start = Math.max(
        0,
        (Number.parseInt(chunk.getAttribute(DATA_ATTRS.sourceStart) ?? "", 10) || 1) - 1,
      );
      const entry = this.model.chunks.find(
        (candidate) => candidate.start === start,
      );
      if (entry) entry.lines = collectChunk(chunk);
    }
    this.dirtyChunks.clear();
    this.painter.clear();
    this.render();
  }

  private scrollToPointer(clientY: number): void {
    if (this.sliderHeight <= 0 || this.viewHeight <= this.sliderHeight) return;
    const rect = this.host.getBoundingClientRect();
    const top = clamp(
      clientY - rect.top - this.grab,
      0,
      rect.height - this.sliderHeight,
    );
    const ratio = top / (rect.height - this.sliderHeight);
    const max = Math.max(0, this.card.scrollHeight - this.card.clientHeight);
    this.card.scrollTop = Math.round(ratio * max);
  }

  private scrollToRail(clientY: number): void {
    if (this.railHeight <= 0 || this.thumbHeight <= 0) return;
    const rect = this.scrollbar.getBoundingClientRect();
    const max = Math.max(0, this.card.scrollHeight - this.card.clientHeight);
    const top = clamp(
      clientY - rect.top - this.railGrab,
      0,
      rect.height - this.thumbHeight,
    );
    const ratio = top / Math.max(1, rect.height - this.thumbHeight);
    this.card.scrollTop = Math.round(ratio * max);
  }

  private bindScrollbar(): void {
    const scrollbar = this.scrollbar;
    scrollbar.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      const thumbRect = this.scrollThumb.getBoundingClientRect();
      const inside =
        event.clientY >= thumbRect.top && event.clientY <= thumbRect.bottom;
      this.railGrab = inside
        ? event.clientY - thumbRect.top
        : this.thumbHeight / 2;
      this.railDragging = true;
      scrollbar.classList.add("is-dragging");
      try {
        scrollbar.setPointerCapture(event.pointerId);
      } catch {
        // Synthetic pointers cannot be captured; dragging still works inside the rail.
      }
      this.scrollToRail(event.clientY);
      event.preventDefault();
    });
    scrollbar.addEventListener("pointermove", (event) => {
      if (this.railDragging) this.scrollToRail(event.clientY);
    });
    const stopRailDragging = (): void => {
      this.railDragging = false;
      scrollbar.classList.remove("is-dragging");
    };
    scrollbar.addEventListener("pointerup", stopRailDragging);
    scrollbar.addEventListener("pointercancel", stopRailDragging);
    scrollbar.addEventListener(
      "wheel",
      (event) => {
        event.preventDefault();
        this.card.scrollTop += event.deltaY;
      },
      { passive: false },
    );
  }

  private bindHost(): void {
    const host = this.host;
    host.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      const sliderRect = this.view.getBoundingClientRect();
      const inside =
        event.clientY >= sliderRect.top && event.clientY <= sliderRect.bottom;
      this.grab = inside
        ? event.clientY - sliderRect.top
        : this.sliderHeight / 2;
      this.dragging = true;
      host.classList.add("is-scrolling");
      host.style.cursor = "grabbing";
      try {
        host.setPointerCapture(event.pointerId);
      } catch {
        // Synthetic pointers cannot be captured; dragging still works inside the host.
      }
      this.scrollToPointer(event.clientY);
      event.preventDefault();
    });
    host.addEventListener("pointermove", (event) => {
      if (this.dragging) this.scrollToPointer(event.clientY);
    });
    const stopDragging = (): void => {
      this.dragging = false;
      host.style.cursor = "pointer";
    };
    host.addEventListener("pointerup", stopDragging);
    host.addEventListener("pointercancel", stopDragging);
    host.addEventListener(
      "wheel",
      (event) => {
        if (this.view.hidden) return;
        event.preventDefault();
        this.card.scrollTop += event.deltaY;
      },
      { passive: false },
    );
  }

  private bindCardScroll(): void {
    this.card.addEventListener("scroll", this.onCardScroll, { passive: true });
    window.addEventListener("resize", this.onResize);
  }

  private observe(): void {
    this.schemeQuery.addEventListener("change", this.onSchemeChange);
    if (typeof ResizeObserver === "function") {
      this.resizeObserver = new ResizeObserver(() => this.scheduleLayout());
      this.resizeObserver.observe(this.card);
      this.resizeObserver.observe(this.activeWrap);
    }
    if (typeof MutationObserver !== "function") return;
    this.themeObserver = new MutationObserver(() => {
      this.model = buildModel(this.activeWrap);
      this.painter.clear();
      this.render();
    });
    this.themeObserver.observe(this.root, {
      attributes: true,
      // Palette-only switches change computed token colors too, so repaint for
      // every theme attribute rather than only theme/mode changes.
      attributeFilter: [DATA_ATTRS.theme, DATA_ATTRS.themeMode, DATA_ATTRS.palette],
    });
    this.colorObserver = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        const target =
          mutation.target.nodeType === Node.ELEMENT_NODE
            ? (mutation.target as HTMLElement)
            : mutation.target.parentElement;
        if (!target?.closest(DOM_SELECTORS.codeRegion)) continue;
        const chunk = target.closest<HTMLElement>(DOM_SELECTORS.sourceChunk);
        if (chunk) this.dirtyChunks.add(chunk);
        else this.allDirty = true;
      }
      if (this.dirtyChunks.size === 0 && !this.allDirty) return;
      window.clearTimeout(this.colorTimer);
      this.colorTimer = window.setTimeout(
        () => this.refreshColors(),
        COLOR_REFRESH_MS,
      );
    });
    this.colorObserver.observe(this.activeWrap, {
      subtree: true,
      childList: true,
      characterData: true,
    });
  }

  private onFormatChange(): void {
    if (this.disposed) return;
    const next = activeSourceWrap();
    if (!next) return;
    if (next !== this.activeWrap) {
      this.resizeObserver?.unobserve(this.activeWrap);
      this.resizeObserver?.observe(next);
      this.colorObserver?.disconnect();
      this.colorObserver?.observe(next, {
        subtree: true,
        childList: true,
        characterData: true,
      });
      this.activeWrap = next;
    }
    this.allDirty = false;
    this.dirtyChunks.clear();
    this.model = buildModel(this.activeWrap);
    this.painter.clear();
    this.scheduleLayout();
    this.render();
  }

  start(): void {
    this.bindScrollbar();
    this.bindHost();
    this.bindCardScroll();
    this.observe();
    // Rebuild the model when the shared `mirador:source-format-change` fires.
    document.addEventListener(SOURCE_FORMAT_CHANGE_EVENT, this.formatHandler);

    // Paint the empty panel with the page, then build the full line model and
    // first tile on the next frame. Building synchronously delayed the whole
    // minimap by ~100ms after the source text was already visible.
    this.layout();
    // Wait for one painted frame so the empty panel appears together with the
    // source text, then build the line model and first tile.
    const frame = window.requestAnimationFrame(() => {
      const inner = window.requestAnimationFrame(() => {
        if (this.disposed) return;
        this.model = buildModel(this.activeWrap);
        this.layout();
      });
      this.startFrames.push(inner);
    });
    this.startFrames.push(frame);
  }

  destroy(): void {
    if (this.disposed) return;
    this.disposed = true;
    window.clearTimeout(this.colorTimer);
    window.clearTimeout(this.scrollTimer);
    if (this.layoutFrame) window.cancelAnimationFrame(this.layoutFrame);
    if (this.scrollFrame) window.cancelAnimationFrame(this.scrollFrame);
    for (const frame of this.startFrames) window.cancelAnimationFrame(frame);
    this.startFrames.length = 0;
    this.resizeObserver?.disconnect();
    this.colorObserver?.disconnect();
    this.themeObserver?.disconnect();
    this.schemeQuery.removeEventListener("change", this.onSchemeChange);
    this.card.removeEventListener("scroll", this.onCardScroll);
    window.removeEventListener("resize", this.onResize);
    document.removeEventListener(SOURCE_FORMAT_CHANGE_EVENT, this.formatHandler);
    this.host.remove();
    this.scrollbar.remove();
    // Release only the layout this island owns: at ≤900px the generic card
    // scrollbar already owns the find/totop offsets, while the minimap reserve
    // is always ours to clear.
    releaseRail("minimap", { parts: this.parts, reserve: true });
  }
}
