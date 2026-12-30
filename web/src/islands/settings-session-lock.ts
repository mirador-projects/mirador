/**
 * Session lock transport for the standalone settings page.
 *
 * Leaving the page invalidates the server-side session. The lock is a one-shot
 * beacon (keepalive fetch fallback) sent from `pagehide`; a save in progress
 * (`keepUnlocked`) and an in-page reload (`skipLockOnUnload`) suppress it so
 * the reloaded or saving page keeps its session. This module owns only the
 * transport; the session owns the flags and their lifecycle.
 */
export const SETTINGS_LOCK_URL = "/settings/lock?__mirador=settings";

export interface SettingsLockController {
  /** True while a save is running or an in-page reload is keeping the session. */
  isSuppressed: () => boolean;
  /** Mark the session as intentionally kept so repeated pagehide events do not re-lock. */
  markLocked: () => void;
}

export function lockSettingsSession(
  controller: SettingsLockController,
  lockUrl: string = SETTINGS_LOCK_URL,
): void {
  if (controller.isSuppressed()) return;
  controller.markLocked();
  try {
    if (!navigator.sendBeacon || !navigator.sendBeacon(lockUrl)) {
      void fetch(lockUrl, {
        method: "POST",
        credentials: "same-origin",
        keepalive: true,
      });
    }
  } catch {
    void fetch(lockUrl, {
      method: "POST",
      credentials: "same-origin",
      keepalive: true,
    });
  }
}
