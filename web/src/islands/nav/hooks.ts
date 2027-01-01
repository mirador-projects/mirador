// Navigation tree hooks: session-scoped expansion, idle root prefetch and
// lazily loaded child directories merged per directory.

import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import {
  fetchNav,
  navApiBase,
  readExpanded,
  saveExpanded,
  type DirStatus,
  type IdleWindow,
  type NavDirPayload,
  type NavNode,
  type NavPayload,
} from "./model";

interface NavExpansion {
  expanded: Set<string>;
  applyExpanded: (next: Set<string>) => void;
  toggleDir: (
    node: NavNode,
    ensureChildren: (path: string) => Promise<void>,
  ) => void;
}

/** Expanded directory set for the current document (not persisted). */
export function useNavExpansion(): NavExpansion {
  const [expanded, setExpanded] = useState<Set<string>>(() => readExpanded());
  const expandedRef = useRef(expanded);
  function applyExpanded(next: Set<string>): void {
    expandedRef.current = next;
    setExpanded(next);
  }
  function toggleDir(
    node: NavNode,
    ensureChildren: (path: string) => Promise<void>,
  ): void {
    const next = new Set(expandedRef.current);
    if (next.has(node.path)) {
      next.delete(node.path);
    } else {
      next.add(node.path);
      if (node.children === undefined) void ensureChildren(node.path);
    }
    applyExpanded(next);
    saveExpanded(next);
  }
  return { expanded, applyExpanded, toggleDir };
}

interface NavData {
  payload: NavPayload | null;
  partial: boolean;
  loading: boolean;
  error: string;
  loadedChildren: Record<string, NavNode[]>;
  dirStatus: Record<string, DirStatus>;
  ensureChildren: (path: string) => Promise<void>;
  retryDir: (path: string) => void;
  load: () => Promise<void>;
  retry: () => void;
}

/** Idle prefetch for the tree; a route change (remount) cancels the pending work. */
export function useNavPrefetch(load: () => Promise<void>): void {
  useEffect(() => {
    // 每次页面加载（或路由切换重建岛）都空闲预取一次。
    let cancelled = false;
    const idle = window as IdleWindow;
    const run = (): void => {
      if (!cancelled) void load();
    };
    if (idle.requestIdleCallback) {
      const id = idle.requestIdleCallback(run, { timeout: 1500 });
      return () => {
        cancelled = true;
        idle.cancelIdleCallback?.(id);
      };
    }
    const id = window.setTimeout(run, 200);
    return () => {
      cancelled = true;
      window.clearTimeout(id);
    };
  }, []);
}

/** Lazily loaded navigation tree, merged per directory. */
export function useNavData(
  currentPath: string,
  applyExpanded: (next: Set<string>) => void,
): NavData {
  const [payload, setPayload] = useState<NavPayload | null>(null);
  const [loadedChildren, setLoadedChildren] = useState<
    Record<string, NavNode[]>
  >({});
  const [dirStatus, setDirStatus] = useState<Record<string, DirStatus>>({});
  const [partial, setPartial] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const loadedRef = useRef(false);
  const loadingRef = useRef(false);
  const loadedChildrenRef = useRef<Record<string, NavNode[]>>({});
  const pendingRef = useRef<Map<string, Promise<void>>>(new Map());
  const abortRef = useRef<AbortController | null>(null);
  const abortSignal = (): AbortSignal => {
    if (!abortRef.current) abortRef.current = new AbortController();
    return abortRef.current.signal;
  };
  useEffect(() => () => {
    abortRef.current?.abort();
    abortRef.current = null;
  }, []);

  const storeChildren = useCallback((path: string, nodes: NavNode[]): void => {
    const next = { ...loadedChildrenRef.current, [path]: nodes };
    loadedChildrenRef.current = next;
    setLoadedChildren(next);
  }, []);

  const ensureChildren = useCallback(
    (path: string): Promise<void> => {
      if (loadedChildrenRef.current[path] !== undefined)
        return Promise.resolve();
      const pending = pendingRef.current.get(path);
      if (pending) return pending;
      setDirStatus((current) => ({
        ...current,
        [path]: { loading: true, error: "" },
      }));
      const promise = (async () => {
        try {
          const params = new URLSearchParams({ __mirador: "nav", dir: path });
          const data = await fetchNav<NavDirPayload>(
            `${navApiBase()}?${params.toString()}`,
            abortSignal(),
          );
          storeChildren(path, Array.isArray(data.nodes) ? data.nodes : []);
          if (data.partial) setPartial(true);
          setDirStatus((current) => {
            const next = { ...current };
            delete next[path];
            return next;
          });
        } catch {
          setDirStatus((current) => ({
            ...current,
            [path]: { loading: false, error: "加载失败" },
          }));
        } finally {
          pendingRef.current.delete(path);
        }
      })();
      pendingRef.current.set(path, promise);
      return promise;
    },
    [storeChildren],
  );

  const retryDir = useCallback(
    (path: string): void => {
      setDirStatus((current) => {
        const next = { ...current };
        delete next[path];
        return next;
      });
      void ensureChildren(path);
    },
    [ensureChildren],
  );

  async function load(): Promise<void> {
    if (loadedRef.current || loadingRef.current) return;
    loadingRef.current = true;
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ __mirador: "nav" });
      if (currentPath) params.set("active", currentPath);
      const data = await fetchNav<NavPayload>(
        `${navApiBase()}?${params.toString()}`,
        abortSignal(),
      );
      setPayload(data);
      setPartial(Boolean(data.partial));
      applyExpanded(readExpanded());
      loadedRef.current = true;
    } catch {
      setError("导航加载失败");
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  }

  useNavPrefetch(load);

  function retry(): void {
    loadedRef.current = false;
    setPayload(null);
    setPartial(false);
    loadedChildrenRef.current = {};
    setLoadedChildren({});
    setDirStatus({});
    pendingRef.current.clear();
    void load();
  }

  return {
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
  };
}
