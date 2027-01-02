/**
 * Soft-wrap support for very long source lines (#233).
 *
 * The server marks those pages with data-soft-wrap; this module wraps the
 * highlighted lines in block spans, keeps gutters aligned to the real wrapped
 * height, and re-runs #L<n> overlays after sizes change.
 */
import type { IslandCleanup } from "../types";
import { syncSourceLineTargets } from "./source-highlight";
import { DOM_SELECTORS } from '../contracts/dom';

const SOFT_WRAP_VOID_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "source",
  "track",
  "wbr",
]);

/**
 * Split already-escaped/highlighted HTML at real newlines while closing and
 * reopening the span wrappers around the break. This lets soft-wrapped code
 * use block line elements without breaking multi-line hljs spans (#233).
 */
function splitHighlightedLines(html: string): string[] {
  const lines: string[] = [];
  const open: Array<{ token: string; name: string }> = [];
  let current = "";
  let i = 0;
  while (i < html.length) {
    if (html[i] === "<") {
      const end = html.indexOf(">", i);
      if (end < 0) {
        current += html.slice(i);
        break;
      }
      const token = html.slice(i, end + 1);
      const match = /^<(\/?)([A-Za-z][\w-]*)/.exec(token);
      if (match && match[1] === "/") {
        const index = open.map((entry) => entry.name).lastIndexOf(match[2].toLowerCase());
        if (index >= 0) open.splice(index, 1);
      } else if (
        match &&
        !SOFT_WRAP_VOID_TAGS.has(match[2].toLowerCase()) &&
        !token.endsWith("/>")
      ) {
        open.push({ token, name: match[2].toLowerCase() });
      }
      current += token;
      i = end + 1;
    } else if (html[i] === "\n") {
      current += open
        .slice()
        .reverse()
        .map((entry) => `</${entry.name}>`)
        .join("");
      lines.push(current);
      current = open.map((entry) => entry.token).join("");
      i += 1;
    } else {
      current += html[i];
      i += 1;
    }
  }
  lines.push(current);
  // The server terminates every rendered line with a newline, including the
  // last one; that terminator produces a trailing empty segment, not an extra
  // line. Gutter line numbers exist only for physical lines, so drop it to keep
  // one wrapper per line number.
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

function wrapSoftCode(code: HTMLElement): void {
  if (
    code.children.length > 0 &&
    Array.from(code.children).every((child) => child.classList.contains("source-text-line"))
  ) {
    return;
  }
  const html = code.innerHTML;
  const lines = splitHighlightedLines(html);
  // Keep the original trailing newline as a bare text node so textContent stays
  // byte-identical to the source while block wrappers still match the line numbers.
  code.innerHTML =
    lines.map((line) => `<span class="source-text-line">${line}</span>`).join("\n") +
    (html.endsWith("\n") ? "\n" : "");
}

/** Give each gutter line number the real height of its (possibly wrapped) line. */
function syncSoftGutter(code: HTMLElement): boolean {
  if (!code.getClientRects().length) return false;
  const host = code.closest<HTMLElement>(DOM_SELECTORS.sourceOrChunk);
  const gutter = host?.querySelector<HTMLElement>(DOM_SELECTORS.gutter);
  if (!host || !gutter) return false;
  const numbers = Array.from(gutter.querySelectorAll<HTMLElement>("span"));
  const lines = Array.from(code.children).filter(
    (child): child is HTMLElement => child.classList.contains("source-text-line"),
  );
  let changed = false;
  for (let i = 0; i < numbers.length && i < lines.length; i += 1) {
    const height = `${Math.round(lines[i].getBoundingClientRect().height)}px`;
    if (numbers[i].style.height !== height) {
      numbers[i].style.height = height;
      changed = true;
    }
  }
  return changed;
}

/**
 * Long source lines get per-line block wrappers after each (lazy) highlight
 * pass, and their gutter line numbers are resized to keep numbers aligned. A
 * MutationObserver catches the async worker/highlight rewrites; changed line
 * numbers explicitly notify the mounted #L target overlays so they stay
 * accurate after relayout.
 */
export function initSoftWrap(source: HTMLElement): IslandCleanup {
  let scheduled = 0;
  let disposed = false;
  const refresh = (): void => {
    scheduled = 0;
    if (disposed || !source.isConnected || source.hidden) return;
    let changed = false;
    source
      .querySelectorAll<HTMLElement>(DOM_SELECTORS.sourceAnyCode)
      .forEach((code) => {
        wrapSoftCode(code);
        if (syncSoftGutter(code)) changed = true;
      });
    // Re-align plain `#L<n>` targets and unexpired one-shot range targets
    // even after the range hash has been removed from the address bar.
    if (changed) syncSourceLineTargets();
  };
  const schedule = (): void => {
    if (!disposed && !scheduled) scheduled = window.setTimeout(refresh, 0);
  };
  const observer = new MutationObserver(schedule);
  observer.observe(source, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["hidden"],
  });
  window.addEventListener("resize", schedule);
  schedule();
  let cleaned = false;
  return () => {
    if (cleaned) return;
    cleaned = true;
    disposed = true;
    observer.disconnect();
    window.removeEventListener("resize", schedule);
    window.clearTimeout(scheduled);
    scheduled = 0;
  };
}
