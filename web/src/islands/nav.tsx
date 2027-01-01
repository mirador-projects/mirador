import { render } from "preact";
import type { IslandCleanup } from "../types";
import {
  MEDIA_OPEN_EVENT,
  type MediaItem,
  type MediaOpenRequest,
} from "../contracts/media-contract";
import { NavApp } from "./nav/app";
import { DATA_ATTRS, DOM_SELECTORS, queryDom } from "../contracts/dom";
import type { NavNode } from "./nav/model";

export function mountNav(): IslandCleanup {
  const panel = document.getElementById("nav-panel");
  const toggle = document.getElementById("nav-toggle");
  if (!panel || !toggle) return () => {};
  function openMedia(node: NavNode): void {
    if (!node.media || !node.href) return;
    const item: MediaItem = {
      src: node.href,
      name: node.name,
      kind: node.media,
      lastFocus: toggle,
    };
    document.dispatchEvent(
      new CustomEvent<MediaOpenRequest>(MEDIA_OPEN_EVENT, {
      detail: { items: [item], index: 0 },
      cancelable: true,
      }),
    );
  }
  render(
    <NavApp
      panel={panel}
      toggle={toggle}
      rootName={panel.getAttribute(DATA_ATTRS.navRoot) || "导航"}
      currentPath={document.body.getAttribute(DATA_ATTRS.currentPath) || ""}
      onMediaOpen={openMedia}
    />,
    panel,
  );
  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    render(null, panel);
    panel.replaceChildren();
    panel.setAttribute("aria-hidden", "true");
    panel.scrollTop = 0;
    toggle.setAttribute("aria-expanded", "false");
    document.documentElement.removeAttribute(DATA_ATTRS.navOpen);
  };
}
