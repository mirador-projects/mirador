/**
 * Shared page-island runtime for the app shell and standalone/legacy pages.
 *
 * The server supplies the page manifest (`body[data-islands]` or the page API
 * payload); this runtime resolves each name against the client registry and
 * owns the complete lifecycle: scheduling (`immediate`/`idle`/`visible`),
 * singleton tracking, cleanup, diagnostics and stale-navigation cancellation.
 */
import type { IslandCleanup, IslandDefinition, IslandDiagnostics } from '../types';

type IdleWindow = Window & {
  requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
  cancelIdleCallback?: (handle: number) => void;
};

export interface IslandRuntimeOptions {
  registry: Record<string, IslandDefinition>;
  diagnostics: IslandDiagnostics;
}

export interface MountManifestOptions {
  /** False once the page generation that requested the mount is stale. */
  isCurrent?: () => boolean;
}

interface CleanupEntry {
  name: string;
  cleanup: IslandCleanup;
}

interface DeferredTask {
  cancel: () => void;
}

const IDLE_TIMEOUT_MS = 1000;
const VISIBLE_ROOT_MARGIN = '1200px 0px';
const UNKNOWN_ISLAND_MESSAGE = 'island is not registered';
const MISSING_ROOT_MESSAGE = 'island root is missing';
const SINGLETON_CLEANUP_MESSAGE = 'singleton islands must not return a cleanup';

export class IslandRuntime {
  private readonly registry: Record<string, IslandDefinition>;
  readonly diagnostics: IslandDiagnostics;
  private readonly singletons = new Set<string>();
  private pageCleanups: CleanupEntry[] = [];
  private readonly deferred = new Set<DeferredTask>();

  constructor(options: IslandRuntimeOptions) {
    this.registry = options.registry;
    this.diagnostics = options.diagnostics;
    this.diagnostics.registry = Object.keys(options.registry);
  }

  private report(name: string, error: unknown): void {
    const message = `${name}: ${error instanceof Error ? error.message : String(error)}`;
    this.diagnostics.errors.push(message);
    console.error(`[mirador] island ${name} failed`, error);
  }

  private markMounted(name: string): void {
    if (!this.diagnostics.mounted.includes(name)) this.diagnostics.mounted.push(name);
  }

  /** Start a route change: cancel deferred work and clear the previous page's mount list. */
  beginNavigation(): void {
    this.cancelDeferred();
    this.diagnostics.mounted = [];
  }

  private cancelDeferred(): void {
    for (const task of Array.from(this.deferred)) task.cancel();
    this.deferred.clear();
  }

  /** Clean up islands mounted for the previous page. */
  cleanupPage(): void {
    this.cancelDeferred();
    for (const entry of this.pageCleanups.splice(0).reverse()) {
      try {
        entry.cleanup();
      } catch (error) {
        this.report(entry.name, error);
      }
    }
  }

  /**
   * Mount (or schedule) the islands named by a manifest in order. The returned
   * promise resolves after immediate islands finish; idle/visible islands are
   * scheduled and later mount without blocking the caller.
   */
  async mountManifest(
    manifest: string[] | string,
    options: MountManifestOptions = {},
  ): Promise<void> {
    const names = Array.isArray(manifest) ? manifest : manifest.split(/\s+/);
    const isCurrent = options.isCurrent ?? (() => true);
    const seen = new Set<string>();
    for (const name of names) {
      if (!name || seen.has(name)) continue;
      seen.add(name);
      if (!isCurrent()) return;
      const island = this.registry[name];
      if (!island) {
        this.report(name, new Error(UNKNOWN_ISLAND_MESSAGE));
        continue;
      }
      const singleton = Boolean(island.singleton);
      if (singleton && this.singletons.has(name)) {
        this.markMounted(name);
        continue;
      }
      // A declared root is the island's mount point. When the manifest lists
      // an island whose marker is absent, skip it with a diagnostic instead of
      // falling back to document.body: attaching page behavior to an unrelated
      // container would mask server/client drift (for example empty-directory
      // dirrows after D8, or the error-page nav island on rootless pages).
      const root = island.root ? island.root() : document.body;
      if (!root) {
        this.report(name, new Error(MISSING_ROOT_MESSAGE));
        continue;
      }
      if (island.when === 'idle') {
        this.scheduleIdle(name, island, singleton, isCurrent);
      } else if (island.when === 'visible') {
        this.scheduleVisible(name, island, singleton, root, isCurrent);
      } else {
        const state = await this.mountIsland(name, island, singleton, isCurrent);
        if (state === 'stale') return;
      }
    }
  }

  private async mountIsland(
    name: string,
    island: IslandDefinition,
    singleton: boolean,
    isCurrent: () => boolean,
  ): Promise<'done' | 'stale'> {
    try {
      const result = await island.mount();
      if (!isCurrent()) {
        if (typeof result === 'function') {
          try {
            result();
          } catch (error) {
            this.report(name, error);
          }
        }
        return 'stale';
      }
      this.markMounted(name);
      if (singleton) {
        this.singletons.add(name);
        // Singletons live for the lifetime of the document, so a per-page
        // cleanup is a registry contract error: it would either be dropped or
        // tear down document-level behavior on the next route change. Report
        // the mislabel instead of silently ignoring the cleanup.
        if (typeof result === 'function') {
          this.report(name, new Error(SINGLETON_CLEANUP_MESSAGE));
        }
      } else if (typeof result === 'function') {
        this.pageCleanups.push({ name, cleanup: result });
      }
      return 'done';
    } catch (error) {
      this.report(name, error);
      return 'done';
    }
  }

  private scheduleIdle(
    name: string,
    island: IslandDefinition,
    singleton: boolean,
    isCurrent: () => boolean,
  ): void {
    const idle = (window as IdleWindow).requestIdleCallback;
    let cancelled = false;
    let handle: number | undefined;
    const run = (): void => {
      this.deferred.delete(task);
      if (cancelled || !isCurrent()) return;
      void this.mountIsland(name, island, singleton, isCurrent);
    };
    const task: DeferredTask = {
      cancel: () => {
        cancelled = true;
        if (handle !== undefined) (window as IdleWindow).cancelIdleCallback?.(handle);
      },
    };
    this.deferred.add(task);
    if (idle) {
      handle = idle(run, { timeout: IDLE_TIMEOUT_MS });
    } else {
      handle = window.setTimeout(run, 0);
      task.cancel = () => {
        cancelled = true;
        window.clearTimeout(handle);
      };
    }
  }

  private scheduleVisible(
    name: string,
    island: IslandDefinition,
    singleton: boolean,
    root: Element,
    isCurrent: () => boolean,
  ): void {
    if (!('IntersectionObserver' in window)) {
      void this.mountIsland(name, island, singleton, isCurrent);
      return;
    }
    let observer: IntersectionObserver | null = null;
    let cancelled = false;
    const task: DeferredTask = {
      cancel: () => {
        cancelled = true;
        observer?.disconnect();
      },
    };
    observer = new IntersectionObserver((entries) => {
      if (cancelled || !isCurrent() || !entries.some((entry) => entry.isIntersecting)) return;
      this.deferred.delete(task);
      observer?.disconnect();
      void this.mountIsland(name, island, singleton, isCurrent);
    }, { rootMargin: VISIBLE_ROOT_MARGIN });
    this.deferred.add(task);
    observer.observe(root);
  }
}

export function createIslandRuntime(options: IslandRuntimeOptions): IslandRuntime {
  return new IslandRuntime(options);
}
