// Navigation drawer app: open state, layer registration, aria sync, active-row
// scrolling and the rendered tree/status panes.

import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Icon } from "../../icons";
import { pushLayer, restoreTriggerFocus } from "../../ui/layers";
import { DATA_ATTRS, DATA_VALUES, DOM_SELECTORS, queryDom } from "../../contracts/dom";
import { useNavData, useNavExpansion } from "./hooks";
import { TreeNode } from "./tree";
import type { NavNode, NavProps } from "./model";

export function NavApp({
  panel,
  toggle,
  rootName,
  currentPath,
  onMediaOpen,
}: NavProps & { onMediaOpen: (node: NavNode) => void }) {
  const [open, setOpen] = useState(false);
  const openRef = useRef(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  const expansion = useNavExpansion();
  const {
    payload,
    partial,
    loading,
    error,
    loadedChildren,
    dirStatus,
    ensureChildren,
    retryDir,
    load,
    retry,
  } = useNavData(currentPath, expansion.applyExpanded);
  const toggleDir = (node: NavNode): void =>
    expansion.toggleDir(node, ensureChildren);

  function applyOpen(next: boolean, restoreFocus = true): void {
    openRef.current = next;
    setOpen(next);
    document.documentElement.setAttribute(DATA_ATTRS.navOpen, next ? DATA_VALUES.toggle.on : DATA_VALUES.toggle.off);
    toggle.setAttribute("aria-expanded", String(next));
    panel.setAttribute("aria-hidden", String(!next));
    if (next) window.requestAnimationFrame(() => closeRef.current?.focus());
    else if (restoreFocus) toggle.focus();
  }

  useEffect(() => {
    function onToggle(event: Event): void {
      event.preventDefault();
      const next = !openRef.current;
      applyOpen(next);
      if (next) void load();
    }
    toggle.addEventListener("click", onToggle);
    return () => toggle.removeEventListener("click", onToggle);
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    return pushLayer({
      id: "nav-drawer",
      contains: (target) => panel.contains(target) || toggle.contains(target),
      onDismiss: (reason) => {
        applyOpen(false, false);
        restoreTriggerFocus(toggle, panel, reason);
      },
    });
  }, [open]);

  useEffect(() => {
    if (!open || !payload) return;
    const frame = window.requestAnimationFrame(() => {
      const active = queryDom<HTMLElement>(panel, DOM_SELECTORS.navActiveFile);
      if (!active) return;
      const panelRect = panel.getBoundingClientRect();
      const activeRect = active.getBoundingClientRect();
      if (activeRect.top < panelRect.top + 42) {
        panel.scrollTop += activeRect.top - panelRect.top - 42;
      } else if (activeRect.bottom > panelRect.bottom - 8) {
        panel.scrollTop += activeRect.bottom - panelRect.bottom + 8;
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open, payload, loadedChildren, expansion.expanded]);

  function close(): void {
    applyOpen(false);
  }

  return (
    <>
      <div class="nav-head">
        <span class="nav-root">{payload?.root || rootName}</span>
        <button
          class="nav-close"
          id="nav-close"
          ref={closeRef}
          type="button"
          aria-label="关闭导航"
          onClick={close}
        >
          <Icon name="x" />
        </button>
      </div>
      {loading ? <div class="nav-status">加载中…</div> : null}
      {error ? (
        <div class="nav-status">
          <span>{error}</span>
          <button class="nav-retry" type="button" onClick={retry}>
            重试
          </button>
        </div>
      ) : null}
      {payload && open ? (
        <>
          <div class="nav-tree" role="tree">
            {payload.tree.map((node) => (
              <TreeNode
                key={node.path}
                node={node}
                depth={0}
                expanded={expansion.expanded}
                currentPath={currentPath}
                loadedChildren={loadedChildren}
                dirStatus={dirStatus}
                onToggle={toggleDir}
                onEnsure={ensureChildren}
                onRetry={retryDir}
                onNavigate={close}
                onMediaOpen={onMediaOpen}
              />
            ))}
          </div>
          {partial ? (
            <div class="nav-note">部分目录无法读取，内容未显示</div>
          ) : null}
        </>
      ) : null}
    </>
  );
}
