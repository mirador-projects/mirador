import { render } from "preact";
import type { IslandCleanup } from "../types";
import { collectHeadings } from "./toc/scroll";
import { Toc } from "./toc/view";
import { DATA_ATTRS, DOM_SELECTORS } from '../contracts/dom';

export function mountToc(): IslandCleanup {
  const rail = document.getElementById("toc-rail");
  const slot = document.getElementById("toc-slot");
  const inlineNav = slot?.querySelector<HTMLElement>(DOM_SELECTORS.tocList) || null;
  const headings = collectHeadings();
  let rendered = false;
  let disposed = false;
  const cleanup = (): void => {
    if (disposed) return;
    disposed = true;
    if (rendered && rail) render(null, rail);
    inlineNav?.replaceChildren();
    const summary = slot?.querySelector("summary");
    if (summary) summary.textContent = "本页目录";
    if (rail) rail.hidden = false;
    if (slot) slot.hidden = false;
    document.getElementById("shell")?.classList.remove("no-toc");
    document.body.removeAttribute(DATA_ATTRS.hasToc);
    document.body.removeAttribute(DATA_ATTRS.split);
  };
  if (!headings.length) {
    if (rail) rail.hidden = true;
    if (slot) slot.hidden = true;
    document.getElementById("shell")?.classList.add("no-toc");
    document.body.removeAttribute(DATA_ATTRS.hasToc);
    document.body.removeAttribute(DATA_ATTRS.split);
    return cleanup;
  }
  document.body.setAttribute(DATA_ATTRS.hasToc, "1");
  document.body.setAttribute(DATA_ATTRS.split, "1");
  document.getElementById("shell")?.classList.remove("no-toc");
  if (rail) {
    rail.hidden = false;
    render(<Toc headings={headings} inlineNav={inlineNav} rail={rail} />, rail);
    rendered = true;
  }
  if (slot) {
    slot.hidden = false;
    const summary = slot.querySelector("summary");
    if (summary) summary.textContent = `本页目录（${headings.length}）`;
  }
  return cleanup;
}
