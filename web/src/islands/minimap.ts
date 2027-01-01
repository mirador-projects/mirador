/**
 * Public entry for the source minimap island.
 *
 * `./minimap/view.ts` owns layout, observers and lifecycle; `./minimap/model.ts`
 * builds the line model from the rendered source DOM; `./minimap/painter.ts`
 * caches and paints tiles. This entry creates the host elements and mounts the
 * view.
 */
import type { IslandCleanup } from "../types";
import { readRailParts } from "../ui/scroll-rail";
import { DATA_ATTRS, DOM_SELECTORS, queryDom } from "../contracts/dom";
import { Minimap } from "./minimap/view";
import { activeSourceWrap } from "./minimap/model";

export function mountMinimap(): IslandCleanup {
  const parts = readRailParts();
  const sourceWrap = activeSourceWrap();
  const code = sourceWrap
    ? queryDom<HTMLElement>(sourceWrap, DOM_SELECTORS.sourceAnyCode)
    : null;
  if (
    !parts ||
    !sourceWrap ||
    sourceWrap.hasAttribute(DATA_ATTRS.sourceLite) ||
    !code
  ) {
    return () => {};
  }
  const { card, main } = parts;
  const host = document.createElement("div");
  host.className = "minimap";
  host.setAttribute("aria-hidden", "true");
  host.title = "缩略图：点击或拖动定位";
  const canvas = document.createElement("canvas");
  canvas.className = "minimap-canvas";
  const view = document.createElement("div");
  view.className = "minimap-view";
  host.append(canvas, view);
  main.appendChild(host);
  const context = canvas.getContext("2d");
  if (!context) {
    host.remove();
    return () => {};
  }
  const minimap = new Minimap(parts, sourceWrap, { host, canvas, view, context });
  minimap.start();
  return () => minimap.destroy();
}
