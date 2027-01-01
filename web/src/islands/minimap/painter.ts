// Minimap painter: line metrics, tile canvases (at most MAX_TILES, LRU),
// proportional viewport window and the canvas draw loop.

import {
  BAR_HEIGHT,
  LINE_HEIGHT,
  MAX_COLUMNS,
  MAX_TILES,
  TILE_LINES,
  isWide,
  type SourceLine,
  type SourceModel,
} from "./model";
import { DATA_ATTRS } from '../../contracts/dom';

export class MinimapPainter {
  private readonly tiles = new Map<number, HTMLCanvasElement>();

  clear(): void {
    this.tiles.clear();
  }

  draw(
    context: CanvasRenderingContext2D,
    host: HTMLElement,
    model: SourceModel,
    viewWidth: number,
    viewHeight: number,
    dpr: number,
    ratio: number,
    canScroll: boolean,
  ): void {
    if (!viewWidth || !viewHeight) return;
    const contentHeight = model.total * LINE_HEIGHT;
    const travel = Math.max(0, contentHeight - viewHeight);
    const windowTop = canScroll
      ? Math.min(
          travel,
          Math.round((ratio * travel) / LINE_HEIGHT) * LINE_HEIGHT,
        )
      : 0;
    const first = Math.floor(windowTop / LINE_HEIGHT);
    const last = Math.min(
      model.total,
      Math.ceil((windowTop + viewHeight) / LINE_HEIGHT),
    );
    host.setAttribute(DATA_ATTRS.lines, String(model.total));
    host.setAttribute(DATA_ATTRS.windowStart, String(first));
    host.setAttribute(DATA_ATTRS.fit, "proportional");
    context.clearRect(0, 0, viewWidth, viewHeight);
    context.imageSmoothingEnabled = false;
    for (
      let index = Math.floor(first / TILE_LINES);
      index <= Math.floor((last - 1) / TILE_LINES);
      index += 1
    ) {
      const tile = this.tileAt(index, model, viewWidth, dpr);
      if (!tile) continue;
      const tileTop = index * TILE_LINES * LINE_HEIGHT;
      const sourceY = Math.max(0, windowTop - tileTop);
      const destinationY = Math.max(0, tileTop - windowTop);
      const height = Math.min(
        tile.height / dpr - sourceY,
        viewHeight - destinationY,
      );
      if (height <= 0) continue;
      context.drawImage(
        tile,
        0,
        Math.round(sourceY * dpr),
        Math.round(viewWidth * dpr),
        Math.round(height * dpr),
        0,
        destinationY,
        viewWidth,
        height,
      );
    }
  }

  private lineAt(model: SourceModel, index: number): SourceLine | undefined {
    let low = 0;
    let high = model.chunks.length - 1;
    while (low <= high) {
      const middle = (low + high) >> 1;
      const chunk = model.chunks[middle];
      if (index < chunk.start) {
        high = middle - 1;
      } else if (index >= chunk.start + chunk.lines.length) {
        low = middle + 1;
      } else {
        return chunk.lines[index - chunk.start];
      }
    }
    return undefined;
  }

  private lineMetrics(
    line: SourceLine,
    viewWidth: number,
  ): { indent: number; width: number; color: string } {
    let column = 0;
    let indent = 0;
    let endColumn = 0;
    let color = "";
    let seenContent = false;
    for (const run of line) {
      for (const char of run.text) {
        const codePoint = char.codePointAt(0) ?? 0;
        const width =
          char === "\t" ? 4 - (column % 4) : isWide(codePoint) ? 2 : 1;
        if (!seenContent && (char === " " || char === "\t")) {
          indent += width;
        } else if (!seenContent) {
          seenContent = true;
          color = run.color;
        }
        column += width;
      }
      if (run.text.trim() !== "") endColumn = column;
    }
    if (!seenContent || endColumn <= 0)
      return { indent: 0, width: 0, color: "" };
    const fallback =
      getComputedStyle(document.documentElement)
        .getPropertyValue("--md-sys-color-outline")
        .trim() || "#79747e";
    return {
      indent,
      width: Math.max(2, endColumn - indent),
      color: color || fallback,
    };
  }

  private drawLine(
    target: CanvasRenderingContext2D,
    line: SourceLine,
    y: number,
    viewWidth: number,
  ): void {
    const metrics = this.lineMetrics(line, viewWidth);
    if (!metrics.width) return;
    const unit = Math.max(0.35, (viewWidth - 16) / MAX_COLUMNS);
    const startColumn = Math.min(metrics.indent, MAX_COLUMNS - 4);
    const span = Math.min(metrics.width, MAX_COLUMNS - startColumn);
    const x = 8 + startColumn * unit;
    const width = Math.max(4, Math.min(span * unit, viewWidth - 8 - x));
    target.fillStyle = metrics.color;
    target.globalAlpha = 0.62;
    target.fillRect(x, y + 1, width, BAR_HEIGHT);
    target.globalAlpha = 1;
  }

  private renderTile(
    index: number,
    model: SourceModel,
    viewWidth: number,
    dpr: number,
  ): HTMLCanvasElement | null {
    const start = index * TILE_LINES;
    const rows = Math.min(TILE_LINES, model.total - start);
    if (rows <= 0 || viewWidth <= 0) return null;
    const tile = document.createElement("canvas");
    tile.width = Math.max(1, Math.round(viewWidth * dpr));
    tile.height = Math.max(1, Math.round(rows * LINE_HEIGHT * dpr));
    const tileContext = tile.getContext("2d");
    if (!tileContext) return null;
    tileContext.setTransform(dpr, 0, 0, dpr, 0, 0);
    for (let i = 0; i < rows; i += 1) {
      const line = this.lineAt(model, start + i);
      if (line) this.drawLine(tileContext, line, i * LINE_HEIGHT, viewWidth);
    }
    return tile;
  }

  private tileAt(
    index: number,
    model: SourceModel,
    viewWidth: number,
    dpr: number,
  ): HTMLCanvasElement | null {
    const cached = this.tiles.get(index);
    if (cached) {
      this.tiles.delete(index);
      this.tiles.set(index, cached);
      return cached;
    }
    const tile = this.renderTile(index, model, viewWidth, dpr);
    if (!tile) return null;
    this.tiles.set(index, tile);
    if (this.tiles.size > MAX_TILES) {
      const oldest = this.tiles.keys().next().value;
      if (oldest !== undefined) this.tiles.delete(oldest);
    }
    return tile;
  }
}
