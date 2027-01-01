/**
 * Shared dismiss stack for popovers, menus, tooltips and custom dialogs.
 *
 * Every floating surface registers one layer while it is open and removes it
 * when it closes. A single capture-phase document listener answers two
 * questions for all of them: which layer owns Escape, and which layers a click
 * outside should dismiss. Callers stay responsible for visibility,
 * `aria-expanded`, focus movement, positioning and native `<dialog>` cancel.
 */
export type DismissReason = 'escape' | 'outside' | 'parent';

export interface DismissLayer {
  /** Stable id; pushing an id that is already registered replaces it. */
  id: string;
  /** Layer that opened this one. A child never dismisses its parent on its own,
   *  and dismissing the parent dismisses its children first. */
  parentId?: string;
  /** True when the target belongs to this layer (trigger + panel). */
  contains?: (target: Node) => boolean;
  /** Called after the layer has been removed from the stack. */
  onDismiss: (reason: DismissReason) => void;
  /** Default true. */
  dismissOnEscape?: boolean;
  /** Default true. */
  dismissOnOutside?: boolean;
  /** A modal layer stops an outside click from reaching layers below it. */
  modal?: boolean;
}

const layers: DismissLayer[] = [];
let listening = false;

function removeLayer(layer: DismissLayer): void {
  const index = layers.indexOf(layer);
  if (index >= 0) layers.splice(index, 1);
  if (layers.length === 0) detach();
}

function dismissChildren(parentId: string, reason: DismissReason): void {
  // Snapshot: callbacks may close or replace other layers.
  for (const layer of layers.slice().reverse()) {
    if (layer.parentId === parentId && layers.includes(layer)) {
      dismissLayer(layer, reason);
    }
  }
}

function dismissLayer(layer: DismissLayer, reason: DismissReason): void {
  if (!layers.includes(layer)) return;
  removeLayer(layer);
  dismissChildren(layer.id, 'parent');
  layer.onDismiss(reason);
}

function attach(): void {
  if (listening) return;
  listening = true;
  document.addEventListener('keydown', onKeydown, true);
  document.addEventListener('click', onClick, true);
}

function detach(): void {
  if (!listening) return;
  listening = false;
  document.removeEventListener('keydown', onKeydown, true);
  document.removeEventListener('click', onClick, true);
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || event.defaultPrevented) return;
  const top = layers[layers.length - 1];
  if (!top || top.dismissOnEscape === false) return;
  // Own the key: this is what keeps one Escape from closing two layers and
  // preserves the old help-tip capture-before-stopPropagation contract.
  event.preventDefault();
  event.stopImmediatePropagation();
  dismissLayer(top, 'escape');
}

function onClick(event: MouseEvent): void {
  const target = event.target;
  if (!(target instanceof Node)) return;
  // Snapshot top-down: callbacks may pop their layer or open a replacement.
  for (const layer of layers.slice().reverse()) {
    if (!layers.includes(layer)) continue;
    if (layer.contains?.(target)) break;
    if (layer.dismissOnOutside !== false) dismissLayer(layer, 'outside');
    if (layer.modal) break;
  }
}

/** Register an open layer and return its unregister function. */
export function pushLayer(layer: DismissLayer): () => void {
  for (let index = layers.length - 1; index >= 0; index -= 1) {
    if (layers[index].id === layer.id) layers.splice(index, 1);
  }
  layers.push(layer);
  attach();
  return () => {
    if (!layers.includes(layer)) return;
    // Closing a parent (menu toggle, command, resize, ...) closes its submenus
    // first; dismissing a child through the stack does not touch the parent.
    dismissChildren(layer.id, 'parent');
    removeLayer(layer);
  };
}

/** Dismiss the top layer programmatically, e.g. from a keyboard shortcut. */
export function closeTopLayer(reason: DismissReason = 'escape'): boolean {
  const top = layers[layers.length - 1];
  if (!top) return false;
  if (reason === 'escape' && top.dismissOnEscape === false) return false;
  dismissLayer(top, reason);
  return true;
}

/** Whether any floating layer (popover, menu or custom modal) is open. */
export function hasOpenLayer(): boolean {
  return layers.length > 0;
}

/** Id of the topmost open layer whose trigger/panel contains `target`. */
export function layerIdContaining(target: Node): string | undefined {
  for (let index = layers.length - 1; index >= 0; index -= 1) {
    const layer = layers[index];
    if (layer.contains?.(target)) return layer.id;
  }
  return undefined;
}

/** Dismiss the topmost open layer that contains `target` (e.g. the parent
 *  menu of a command that was just chosen from its submenu). */
export function dismissLayerContaining(
  target: Node,
  reason: DismissReason = 'outside',
): boolean {
  for (let index = layers.length - 1; index >= 0; index -= 1) {
    const layer = layers[index];
    if (layer.contains?.(target)) {
      dismissLayer(layer, reason);
      return true;
    }
  }
  return false;
}

/**
 * Shared focus policy for dismissed floating surfaces (menus, popovers, the
 * navigation drawer, the export submenu, the TOC popover): Escape, a close
 * control and an outside click all return focus to the surface's trigger,
 * unless the outside click already moved focus to another control, in which
 * case that control keeps it. Parent-driven cascade dismissal does not move
 * focus. Callers invoke this after removing the layer.
 */
export function restoreTriggerFocus(
  trigger: HTMLElement | null,
  surface: ParentNode | null,
  reason: DismissReason,
): void {
  if (!trigger || !trigger.isConnected) return;
  if (reason !== 'escape' && reason !== 'outside') return;
  // Escape always returns focus to the trigger. An outside click leaves focus
  // on another control when the click landed on one; otherwise it also returns
  // focus to the trigger instead of dropping it on body.
  if (reason === 'outside') {
    const active = document.activeElement;
    if (
      active instanceof HTMLElement &&
      active !== document.body &&
      active !== trigger &&
      !(surface?.contains(active) ?? false) &&
      !trigger.contains(active)
    ) {
      return;
    }
  }
  trigger.focus({ preventScroll: true });
}
