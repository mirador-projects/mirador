// Syntax highlighting for source pages: small views, worker fallback for very
// large text, per-line Markdown highlighting and the formatted view.

import { hasExplicitLanguage, languageOf } from "../../utils";
import { highlightInWorker } from "../../worker-highlight";
import { HIGHLIGHTED_EVENT } from "../../contracts/island-events";
import { DATA_ATTRS, DOM_SELECTORS, queryDom } from "../../contracts/dom";

export function markHighlighted(code: HTMLElement): void {
  code.dispatchEvent(new CustomEvent(HIGHLIGHTED_EVENT, { bubbles: true }));
}

export function highlightLarge(code: HTMLElement, cancelled?: () => boolean): void {
  if (!hasExplicitLanguage(code)) {
    code.setAttribute(DATA_ATTRS.highlightSkipped, "1");
    return;
  }
  const language = languageOf(code);
  void highlightInWorker(code.textContent || "", language).then((html) => {
    if (cancelled?.() || !code.isConnected) return;
    if (html == null) {
      code.setAttribute(DATA_ATTRS.highlightSkipped, "1");
      return;
    }
    code.innerHTML = html;
    code.classList.add("hljs");
    markHighlighted(code);
  });
}

/**
 * Markdown 的 `_` 会让 highlight.js 把强调配到很远的位置，单个 span 跨几十行，
 * 后面的 `**加粗**` 也会被吞掉。Markdown 源码按行着色，强调不会跨行。
 */
export function highlightMarkdownLines(code: HTMLElement): boolean {
  if (!window.hljs) return false;
  const lines = (code.textContent || "").split("\n");
  code.innerHTML = lines
    .map(
      (line) =>
        window.hljs!.highlight(line, {
          language: "markdown",
          ignoreIllegals: true,
        }).value,
    )
    .join("\n");
  code.classList.add("hljs");
  markHighlighted(code);
  return true;
}

export function highlightSmallSource(
  source: HTMLElement,
  maxHighlightChars: number,
  cancelled?: () => boolean,
): void {
  const code = queryDom<HTMLElement>(source, DOM_SELECTORS.sourceCode);
  if (!code || !hasExplicitLanguage(code)) return;
  if (code.textContent && code.textContent.length > maxHighlightChars) {
    highlightLarge(code, cancelled);
    return;
  }
  if (!window.hljs) return;
  if (languageOf(code) === "markdown" && highlightMarkdownLines(code)) return;
  try {
    window.hljs.highlightElement(code);
  } catch {
    // keep plain text
  }
  markHighlighted(code);
}

export function highlightFormatted(code: HTMLElement): void {
  if (!hasExplicitLanguage(code)) return;
  if (!window.hljs) return;
  try {
    if (languageOf(code) === "markdown") {
      const lines = (code.textContent || "").split("\n");
      code.innerHTML = lines
        .map(
          (line) =>
            window.hljs!.highlight(line, {
              language: "markdown",
              ignoreIllegals: true,
            }).value,
        )
        .join("\n");
      code.classList.add("hljs");
    } else {
      window.hljs.highlightElement(code);
    }
  } catch {
    // keep plain text
  }
  markHighlighted(code);
}
