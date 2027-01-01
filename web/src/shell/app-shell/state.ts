// Mutable shell state and diagnostics shared by the router/page/route modules.

import type { IslandRuntime } from "../island-runtime";

export const shellState = {
  currentNav: 0,
  activeController: null as AbortController | null,
  islandRuntime: null as IslandRuntime | null,
  lastRenderedUrl: null as URL | null,
  routerInstalled: false,
  booted: false,
};

export function markError(name: string, error: unknown): void {
  const diagnostics = window.__miradorIslands;
  const message = `${name}: ${error instanceof Error ? error.message : String(error)}`;
  diagnostics?.errors.push(message);
  console.error(`[mirador] island ${name} failed`, error);
}

export function requireIslandRuntime(): IslandRuntime {
  if (!shellState.islandRuntime) throw new Error('island runtime is not initialized');
  return shellState.islandRuntime;
}
