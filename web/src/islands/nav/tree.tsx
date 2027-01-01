// Navigation tree rows: folder rows (expand/collapse, lazy load, retry, hover
// prefetch) and file rows (active state, loading scene, media click handoff).

import { useCallback, useEffect, useRef } from "preact/hooks";
import { Icon } from "../../icons";
import {
  HOVER_DELAY,
  HOVER_PREFETCH,
  handleFileClick,
  type DirStatus,
  type NavNode,
} from "./model";

export function FileIcon({ kind }: { kind?: NavNode["file_kind"] }) {
  if (kind === "doc" || kind === "text") return <Icon name="file-text" />;
  if (kind === "image") return <Icon name="image" />;
  return <Icon name="file" />;
}

export function TreeNode({
  node,
  depth,
  expanded,
  currentPath,
  loadedChildren,
  dirStatus,
  onToggle,
  onEnsure,
  onRetry,
  onNavigate,
  onMediaOpen,
}: {
  node: NavNode;
  depth: number;
  expanded: Set<string>;
  currentPath: string;
  loadedChildren: Record<string, NavNode[]>;
  dirStatus: Record<string, DirStatus>;
  onToggle: (node: NavNode) => void;
  onEnsure: (path: string) => void | Promise<void>;
  onRetry: (path: string) => void;
  onNavigate: () => void;
  onMediaOpen: (node: NavNode) => void;
}) {
  const paddingLeft = `${8 + depth * 14}px`;
  const childPaddingLeft = `${8 + (depth + 1) * 14 + 22}px`;
  const isDir = node.type === "dir";
  const isOpen = isDir && expanded.has(node.path);
  const children = node.children ?? loadedChildren[node.path];
  const status = dirStatus[node.path];
  const hoverTimer = useRef<number | null>(null);

  const clearHover = useCallback(() => {
    if (hoverTimer.current !== null) {
      window.clearTimeout(hoverTimer.current);
      hoverTimer.current = null;
    }
  }, []);

  useEffect(() => clearHover, [clearHover]);

  useEffect(() => {
    if (!isDir || !isOpen || children !== undefined) return;
    if (status?.loading || status?.error) return;
    void onEnsure(node.path);
  }, [
    isDir,
    isOpen,
    children,
    status?.loading,
    status?.error,
    node.path,
    onEnsure,
  ]);

  if (isDir) {
    function onEnter(): void {
      if (!HOVER_PREFETCH || children !== undefined || status?.error) return;
      clearHover();
      hoverTimer.current = window.setTimeout(() => {
        hoverTimer.current = null;
        void onEnsure(node.path);
      }, HOVER_DELAY);
    }

    return (
      <div class={`nav-dir${isOpen ? " is-open" : ""}`}>
        <button
          class="nav-row"
          type="button"
          style={{ paddingLeft }}
          aria-expanded={isOpen}
          onClick={() => onToggle(node)}
          onPointerEnter={onEnter}
          onPointerLeave={clearHover}
        >
          <Icon name="chevron-right" class="nav-chevron" />
          <Icon name="folder" />
          <span>{node.name}</span>
        </button>
        {isOpen ? (
          children === undefined ? (
            status?.error ? (
              <div class="nav-status" style={{ paddingLeft: childPaddingLeft }}>
                <span>{status.error}</span>
                <button
                  class="nav-retry"
                  type="button"
                  onClick={() => onRetry(node.path)}
                >
                  重试
                </button>
              </div>
            ) : (
              <div class="nav-status" style={{ paddingLeft: childPaddingLeft }}>
                加载中…
              </div>
            )
          ) : children.length ? (
            <div class="nav-children">
              {children.map((child) => (
                <TreeNode
                  key={child.path}
                  node={child}
                  depth={depth + 1}
                  expanded={expanded}
                  currentPath={currentPath}
                  loadedChildren={loadedChildren}
                  dirStatus={dirStatus}
                  onToggle={onToggle}
                  onEnsure={onEnsure}
                  onRetry={onRetry}
                  onNavigate={onNavigate}
                  onMediaOpen={onMediaOpen}
                />
              ))}
            </div>
          ) : (
            <div class="nav-empty" style={{ paddingLeft: childPaddingLeft }}>
              空目录
            </div>
          )
        ) : null}
      </div>
    );
  }

  const active = node.path === currentPath;
  return (
    <a
      class={`nav-row nav-file${active ? " is-active" : ""}`}
      href={node.href}
      data-loading-scene={node.loading_scene}
      style={{ paddingLeft }}
      aria-current={active ? "page" : undefined}
      onClick={(event) =>
        handleFileClick(node, event, onNavigate, onMediaOpen)
      }
    >
      <FileIcon kind={node.file_kind} />
      <span>{node.name}</span>
    </a>
  );
}
