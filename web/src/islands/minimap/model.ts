import { DATA_ATTRS, DOM_SELECTORS, queryDom, queryDomAll } from "../../contracts/dom";

// Source model for the minimap: CSS-derived dimensions, wide-character
// handling and per-line runs collected from the rendered source DOM.

export const DEFAULT_WIDTH = 120;
export const DEFAULT_GAP = 8;
export const SCROLL_MIN = 24;
export const LINE_HEIGHT = 4;
export const BAR_HEIGHT = 2;
export const MAX_COLUMNS = 80;
export const TILE_LINES = 1024;
export const MAX_TILES = 8;
export const MIN_SLIDER = 24;
export const SCROLL_FADE_MS = 900;
export const COLOR_REFRESH_MS = 80;

export function cssLength(name: string, fallback: number): number {
  const value = getComputedStyle(document.documentElement)
    .getPropertyValue(name)
    .trim();
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export interface Run {
  text: string;
  color: string;
}

export type SourceLine = Run[];

export interface SourceChunk {
  start: number;
  lines: SourceLine[];
}

export interface SourceModel {
  total: number;
  chunks: SourceChunk[];
}

export function isWide(codePoint: number): boolean {
  return (
    (codePoint >= 0x1100 && codePoint <= 0x115f) ||
    (codePoint >= 0x2e80 && codePoint <= 0xa4cf) ||
    (codePoint >= 0xac00 && codePoint <= 0xd7a3) ||
    (codePoint >= 0xf900 && codePoint <= 0xfaff) ||
    (codePoint >= 0xfe30 && codePoint <= 0xfe4f) ||
    (codePoint >= 0xff00 && codePoint <= 0xff60) ||
    (codePoint >= 0xffe0 && codePoint <= 0xffe6)
  );
}

function collectRuns(block: HTMLElement): SourceLine[] {
  const lines: SourceLine[] = [[]];
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    const color = getComputedStyle(node.parentElement ?? block).color;
    const pieces = (node.nodeValue ?? "").split("\n");
    for (let index = 0; index < pieces.length; index += 1) {
      if (index > 0) lines.push([]);
      const piece = pieces[index];
      if (piece) lines[lines.length - 1].push({ text: piece, color });
    }
  }
  if (
    textEndsWithNewline(block) &&
    lines.length > 1 &&
    lines[lines.length - 1].length === 0
  ) {
    lines.pop();
  }
  return lines;
}

function textEndsWithNewline(block: HTMLElement): boolean {
  return (block.textContent ?? "").endsWith("\n");
}

export function collectChunk(chunk: HTMLElement): SourceLine[] {
  const code = queryDom<HTMLElement>(chunk, DOM_SELECTORS.codeBlock);
  const rows = Number.parseInt(chunk.getAttribute(DATA_ATTRS.sourceRows) ?? "", 10) || 0;
  const lines = code ? collectRuns(code) : [];
  if (rows > 0) {
    lines.length = Math.min(lines.length, rows);
    while (lines.length < rows) lines.push([]);
  }
  return lines;
}

export function activeSourceWrap(): HTMLElement | null {
  return (
    queryDom<HTMLElement>(document, `${DOM_SELECTORS.sourceWrap}:not([hidden])`) ||
    queryDom<HTMLElement>(document, DOM_SELECTORS.sourceWrap)
  );
}

export function buildModel(wrap: HTMLElement): SourceModel {
  const chunks = Array.from(
    queryDomAll<HTMLElement>(wrap, DOM_SELECTORS.sourceChunk),
  );
  if (chunks.length > 0) {
    const collected = chunks
      .map((chunk) => ({
        start: Math.max(
          0,
          (Number.parseInt(chunk.getAttribute(DATA_ATTRS.sourceStart) ?? "", 10) || 1) -
            1,
        ),
        lines: collectChunk(chunk),
      }))
      .sort((a, b) => a.start - b.start);
    const reported =
      Number.parseInt(wrap.getAttribute(DATA_ATTRS.sourceLines) ?? "", 10) || 0;
    const total = Math.max(
      reported,
      ...collected.map((chunk) => chunk.start + chunk.lines.length),
    );
    return { total, chunks: collected };
  }
  const code = queryDom<HTMLElement>(wrap, DOM_SELECTORS.sourceCode);
  const lines = code ? collectRuns(code) : [];
  return { total: lines.length, chunks: [{ start: 0, lines }] };
}
