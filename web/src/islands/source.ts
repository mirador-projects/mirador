import { whenHljsReady } from "../utils";
import { initSoftWrap } from "./source-softwrap";
import {
  highlightSmallSource,
  installSourceLineToggle,
  mountChunkedSource,
  mountSmallLineTarget,
} from "./source-highlight";
import { setupFormat } from "./source/format-controller";
import type { IslandCleanup } from "../types";
import { DATA_ATTRS, DOM_SELECTORS, queryDom } from "../contracts/dom";
import { HIGHLIGHT_SKIP_CHARS } from "../ui/limits";

const CHUNK_MARGIN = 1500;
const MAX_HIGHLIGHT_CHARS = HIGHLIGHT_SKIP_CHARS;

export function mountSource(): IslandCleanup {
  const source = queryDom<HTMLElement>(document, DOM_SELECTORS.sourceWrap);
  if (!source || source.hasAttribute(DATA_ATTRS.sourceLite)) return () => {};
  const cleanups: IslandCleanup[] = [];
  cleanups.push(installSourceLineToggle());
  cleanups.push(
    setupFormat(source, {
      chunkMargin: CHUNK_MARGIN,
      maxHighlightChars: MAX_HIGHLIGHT_CHARS,
    }),
  );
  if (source.getAttribute(DATA_ATTRS.softWrap) === "1") cleanups.push(initSoftWrap(source));
  const card = queryDom<HTMLElement>(document, DOM_SELECTORS.contentCard);
  const wrap = source.classList.contains("source-chunked")
    ? source
    : source.querySelector<HTMLElement>(DOM_SELECTORS.sourceChunked);
  if (!wrap) {
    cleanups.push(mountSmallLineTarget(source));
    let disposed = false;
    whenHljsReady(() => {
      if (!disposed) {
        highlightSmallSource(source, MAX_HIGHLIGHT_CHARS, () => disposed);
      }
    });
    cleanups.push(() => {
      disposed = true;
    });
  } else {
    cleanups.push(
      mountChunkedSource(wrap, card, CHUNK_MARGIN, MAX_HIGHLIGHT_CHARS),
    );
  }
  let cleaned = false;
  return () => {
    if (cleaned) return;
    cleaned = true;
    for (let index = cleanups.length - 1; index >= 0; index -= 1) {
      cleanups[index]();
    }
  };
}
