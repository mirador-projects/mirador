// Formatting views for source pages: small and large (chunked) formatted DOM
// plus the visible source text extraction used as formatter input.

import { lazyHighlightChunks } from "./lazy-highlight";
import { highlightFormatted } from "./highlight";
import { DOM_SELECTORS, DATA_ATTRS } from "../../contracts/dom";
import { mountChunkedLineTarget } from "./chunked";

export function sourceText(source: HTMLElement): string {
  const chunks = source.querySelectorAll<HTMLElement>(
    DOM_SELECTORS.sourceChunkCode,
  );
  const text = chunks.length
    ? Array.from(chunks)
        .map((code) => code.textContent || "")
        .join("")
    : source.querySelector<HTMLElement>(DOM_SELECTORS.sourceCode)?.textContent ||
      "";
  // 服务端渲染每个 split('\n') 片段后都追加了 '\n'（含末尾空段），所以 DOM 里的
  // textContent 恒为「原文 + 一个换行」。格式化前去掉这个渲染换行，否则
  // properties 末尾空行、YAML 块标量后的空行会被当作原文内容参与格式化。
  return text.endsWith("\n") ? text.slice(0, -1) : text;
}

const FORMAT_CHUNK_LINES = 500;
const FORMAT_LARGE_CHARS = 256 * 1024;
const FORMAT_LARGE_LINES = 5000;

export function buildLargeFormattedView(
  source: HTMLElement,
  lines: string[],
  codeClass: string,
  chunkMargin: number,
  maxHighlightChars: number,
): { view: HTMLElement; cleanup: () => void } {
  const view = document.createElement("div");
  view.className = "source-wrap source-format-view source-chunked";
  view.setAttribute(DATA_ATTRS.sourceFormatView, "1");
  view.setAttribute(DATA_ATTRS.sourceLines, String(lines.length));
  view.setAttribute(DATA_ATTRS.chunkLines, String(FORMAT_CHUNK_LINES));
  const digits = String(lines.length).length;
  view.style.setProperty("--gutter-width", `calc(26px + ${digits}ch)`);
  const chunks: HTMLElement[] = [];
  for (let start = 0; start < lines.length; start += FORMAT_CHUNK_LINES) {
    const chunk = lines.slice(start, start + FORMAT_CHUNK_LINES);
    const section = document.createElement("section");
    section.className = "source-chunk";
    section.setAttribute(DATA_ATTRS.sourceStart, String(start + 1));
    section.setAttribute(DATA_ATTRS.sourceRows, String(chunk.length));
    section.style.setProperty("--rows", String(chunk.length));
    const gutter = document.createElement("pre");
    gutter.className = "gutter";
    const gutterFragment = document.createDocumentFragment();
    for (let i = 0; i < chunk.length; i += 1) {
      const line = start + i + 1;
      const anchor = document.createElement("a");
      anchor.id = `L${line}`;
      anchor.href = `#L${line}`;
      anchor.textContent = String(line);
      gutterFragment.appendChild(anchor);
    }
    gutter.appendChild(gutterFragment);
    section.setAttribute(DATA_ATTRS.gutterReady, "1");
    const pre = document.createElement("pre");
    pre.className = "code";
    const code = document.createElement("code");
    if (codeClass) code.className = codeClass;
    code.textContent = chunk.join("\n");
    pre.appendChild(code);
    section.appendChild(gutter);
    section.appendChild(pre);
    view.appendChild(section);
    chunks.push(section);
  }
  source.insertAdjacentElement("afterend", view);
  const cleanupHighlight = lazyHighlightChunks(
    view,
    chunks,
    chunkMargin,
    maxHighlightChars,
  );
  // The large formatted view owns line anchors for every formatted line; the
  // shared chunked-line target resolves #L / #L..C.. hashes and scrolls to it.
  const cleanupTarget = mountChunkedLineTarget(view);
  const cleanup = (): void => {
    cleanupTarget();
    cleanupHighlight();
  };
  return { view, cleanup };
}

export function buildFormattedView(
  source: HTMLElement,
  formatted: string,
  codeClass: string,
  chunkMargin: number,
  maxHighlightChars: number,
): { view: HTMLElement; cleanup: (() => void) | null } {
  // Prettier 以单个结尾换行收尾；直接 split('\n') 会把它变成末尾多一行（行号、
  // 分块与复制文本都不一致）。显示前只去掉这一个结尾换行。
  const body = formatted.replace(/\r?\n$/, "");
  const lines = body.split("\n");
  if (
    formatted.length > FORMAT_LARGE_CHARS ||
    lines.length > FORMAT_LARGE_LINES
  ) {
    return buildLargeFormattedView(source, lines, codeClass, chunkMargin, maxHighlightChars);
  }
  const view = document.createElement("div");
  view.className = "source-wrap source-format-view";
  view.setAttribute(DATA_ATTRS.sourceFormatView, "1");
  const inner = document.createElement("div");
  inner.className = "source";
  const gutter = document.createElement("pre");
  gutter.className = "gutter";
  const fragment = document.createDocumentFragment();
  for (let i = 0; i < lines.length; i += 1) {
    const line = i + 1;
    const anchor = document.createElement("a");
    anchor.id = `L${line}`;
    anchor.href = `#L${line}`;
    anchor.textContent = String(line);
    fragment.appendChild(anchor);
  }
  gutter.appendChild(fragment);
  const pre = document.createElement("pre");
  pre.className = "code";
  const code = document.createElement("code");
  if (codeClass) code.className = codeClass;
  code.textContent = lines.join("\n");
  pre.appendChild(code);
  inner.appendChild(gutter);
  inner.appendChild(pre);
  view.appendChild(inner);
  source.insertAdjacentElement("afterend", view);
  highlightFormatted(code);
  return { view, cleanup: null };
}
