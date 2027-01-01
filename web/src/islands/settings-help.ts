/**
 * Per-field `?` explanations on the standalone settings page (#224).
 *
 * The trigger, panel content and ARIA wiring are rendered on the server, so
 * the page still exposes every explanation without JavaScript. This module
 * only adds the interaction layer:
 *
 * - desktop: hover or keyboard focus opens a floating panel anchored below the
 *   current field control; moving into the panel keeps it open, leaving it or
 *   the field closes after a 170 ms grace delay;
 * - click pins the panel; clicking the trigger again, the close button, an
 *   outside click, Escape, scrolling or resizing dismisses it;
 * - narrow screens (<= 720px): a click expands the panel inline directly below
 *   the field instead of floating over the next one;
 * - Escape / the close button return focus to the trigger; only one panel is
 *   open at a time. Open state and dismissal layers are coordinated through
 *   `ui/help-surface` (shared 170 ms grace, single active help surface, touch
 *   guard and selection protection), so Escape closes the help panel before an
 *   underlying dialog.
 */
import {
  activateHelpSurface,
  cancelHelpHide,
  deactivateHelpSurface,
  hasSelectionInside,
  isTouchGuarded,
  openHelpLayer,
  placeFieldHelp,
  scheduleHelpHide,
  type HelpSurfaceHandle,
} from "../ui/help-surface";
import { DOM_SELECTORS } from '../contracts/dom';

type HelpTrigger = HTMLButtonElement;
type HelpPanel = HTMLElement;

interface ActiveHelp {
  trigger: HelpTrigger;
  panel: HelpPanel;
  item: HTMLElement | null;
  pinned: boolean;
  inline: boolean;
  source: "hover" | "focus" | "click";
}

const NARROW_QUERY = "(max-width: 720px)";

function itemFor(trigger: HelpTrigger): HTMLElement | null {
  return trigger.closest<HTMLElement>(
    DOM_SELECTORS.settingsFieldOrCheckOrPluginCard,
  );
}

function controlFor(trigger: HelpTrigger): HTMLElement {
  const item = itemFor(trigger);
  if (item?.classList.contains("plugin-card")) {
    return (
      item.querySelector<HTMLElement>(DOM_SELECTORS.fmtCardHead) ??
      item.querySelector<HTMLElement>(DOM_SELECTORS.pluginCardRow) ??
      item
    );
  }
  const field = trigger.closest<HTMLElement>(DOM_SELECTORS.settingsField);
  if (field) {
    return (
      field.querySelector<HTMLElement>(DOM_SELECTORS.settingsSizeFieldOrPicker) ??
      field.querySelector<HTMLElement>(
        'input:not([type="hidden"]):not([type="file"]), select, textarea',
      ) ??
      field
    );
  }
  const check = trigger.closest<HTMLElement>(DOM_SELECTORS.settingsCheck);
  return check ?? item ?? trigger;
}

/** Open/close state for all `?` panels on the page. */
class HelpController {
  private readonly narrowQuery = window.matchMedia(NARROW_QUERY);
  private active: ActiveHelp | null = null;
  private offLayer: (() => void) | null = null;
  private readonly surface: HelpSurfaceHandle = {
    id: "field-help",
    close: () => this.closeHelp(),
  };
  // Restoring focus to the trigger must not fire the focus-open handler again.
  private suppressFocusOpen = false;
  // A focused trigger may scroll itself into view; that scroll must not close
  // the panel the focus just opened.
  private ignoreScrollUntil = 0;

  isNarrow(): boolean {
    return this.narrowQuery.matches;
  }

  cancelHide(): void {
    cancelHelpHide();
  }

  closeHelp(options: { restoreFocus?: boolean } = {}): void {
    cancelHelpHide();
    const previous = this.active;
    if (!previous) return;
    this.active = null;
    this.offLayer?.();
    this.offLayer = null;
    deactivateHelpSurface(this.surface);
    previous.panel.classList.remove(
      "is-open",
      "is-floating",
      "is-below",
      "is-above",
      "is-inline",
    );
    previous.panel.hidden = true;
    previous.panel.style.removeProperty("left");
    previous.panel.style.removeProperty("top");
    previous.panel.style.removeProperty("--arrow-x");
    previous.trigger.setAttribute("aria-expanded", "false");
    if (options.restoreFocus && previous.trigger.isConnected) {
      this.suppressFocusOpen = true;
      previous.trigger.focus({ preventScroll: true });
      this.suppressFocusOpen = false;
    }
  }

  hideIfIdle(): void {
    const active = this.active;
    if (!active || active.pinned) return;
    const { trigger, panel, item, source } = active;
    if (trigger.matches(":hover") || panel.matches(":hover")) return;
    if (
      panel.contains(document.activeElement) ||
      document.activeElement === trigger
    )
      return;
    // Keyboard users may Tab from `?` into the field's own control; keep the
    // explanation available while focus stays anywhere in the same field.
    if (source === "focus" && item?.contains(document.activeElement)) return;
    if (hasSelectionInside([panel, trigger])) return;
    this.closeHelp();
  }

  scheduleHide(): void {
    scheduleHelpHide(this.surface, () => this.hideIfIdle());
  }

  openHelp(trigger: HelpTrigger, source: ActiveHelp["source"]): void {
    const panel = document.getElementById(
      trigger.getAttribute("aria-controls") || "",
    );
    if (!(panel instanceof HTMLElement)) return;
    this.cancelHide();
    if (this.active && this.active.trigger === trigger) {
      if (source === "click") this.active.pinned = true;
      return;
    }
    this.closeHelp();
    activateHelpSurface(this.surface);
    panel.hidden = false;
    panel.classList.add("is-open");
    const inline = this.isNarrow();
    if (inline) {
      panel.classList.add("is-inline");
    } else {
      panel.classList.add("is-floating");
      placeFieldHelp(trigger, panel, controlFor(trigger));
    }
    trigger.setAttribute("aria-expanded", "true");
    // Only a keyboard focus can auto-scroll the trigger into view; hover and
    // click opens must not swallow the user's very next wheel/touch scroll.
    this.ignoreScrollUntil =
      source === "focus" ? performance.now() + 200 : 0;
    this.active = {
      trigger,
      panel,
      item: itemFor(trigger),
      pinned: source === "click",
      inline,
      source,
    };
    const layerTrigger = trigger;
    const layerPanel = panel;
    this.offLayer = openHelpLayer({
      id: `field-help:${panel.id}`,
      nodes: () => [layerTrigger, layerPanel],
      onDismiss: (reason) => {
        if (!this.active || this.active.trigger !== layerTrigger) return;
        const focusWasInside =
          layerTrigger.contains(document.activeElement) ||
          layerPanel.contains(document.activeElement);
        this.closeHelp({
          restoreFocus: reason === "escape" && focusWasInside,
        });
      },
    });
  }

  bindTriggerEvents(trigger: HelpTrigger, panel: HelpPanel): void {
    trigger.addEventListener("mouseenter", () => {
      if (this.isNarrow()) return;
      if (isTouchGuarded()) return;
      if (this.active?.pinned && this.active.trigger !== trigger) return;
      if (!this.active || this.active.trigger !== trigger)
        this.openHelp(trigger, "hover");
    });
    trigger.addEventListener("mouseleave", () => {
      if (this.active?.trigger === trigger && !this.active.pinned)
        this.scheduleHide();
    });
    trigger.addEventListener("focus", () => {
      if (this.suppressFocusOpen || this.isNarrow()) return;
      if (isTouchGuarded()) return;
      if (this.active?.pinned && this.active.trigger !== trigger) return;
      if (this.active?.trigger === trigger) return;
      this.closeHelp();
      this.openHelp(trigger, "focus");
    });
    trigger.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (this.active?.trigger === trigger) {
        if (this.active.pinned) this.closeHelp({ restoreFocus: true });
        else {
          this.active.pinned = true;
          this.active.source = "click";
          this.ignoreScrollUntil = 0;
        }
      } else {
        this.openHelp(trigger, "click");
      }
    });

    panel.addEventListener("mouseenter", () => this.cancelHide());
    panel.addEventListener("mouseleave", () => {
      if (this.active?.panel === panel && !this.active.pinned)
        this.scheduleHide();
    });
    panel.addEventListener("focusin", () => this.cancelHide());
    panel.addEventListener("focusout", (event) => {
      const active = this.active;
      if (!active || active.panel !== panel || active.pinned) return;
      const next = event.relatedTarget;
      if (
        next instanceof Node &&
        (panel.contains(next) ||
          active.trigger.contains(next) ||
          active.item?.contains(next))
      ) {
        return;
      }
      this.scheduleHide();
    });
    panel.addEventListener("click", (event) => {
      const target = event.target;
      if (target instanceof Element && target.closest(DOM_SELECTORS.fieldHelpClose)) {
        event.preventDefault();
        this.closeHelp({ restoreFocus: true });
      }
    });
  }

  /**
   * Leaving the field's own control (for keyboard-opened panels) or the panel
   * itself schedules the same 170 ms grace delay.
   */
  onDocumentFocusOut(event: FocusEvent): void {
    const active = this.active;
    if (!active || active.pinned || active.source !== "focus") return;
    const next = event.relatedTarget;
    if (
      next instanceof Node &&
      (active.trigger.contains(next) ||
        active.panel.contains(next) ||
        active.item?.contains(next))
    ) {
      return;
    }
    this.scheduleHide();
  }

  dismissFloating(): void {
    if (this.active && !this.active.inline) this.closeHelp();
  }

  bindWindowDismiss(): void {
    window.addEventListener(
      "scroll",
      () => {
        if (performance.now() < this.ignoreScrollUntil) return;
        this.dismissFloating();
      },
      { passive: true },
    );
    window.addEventListener("resize", () => this.dismissFloating());
    this.narrowQuery.addEventListener?.("change", () => this.closeHelp());
  }

  bindDetails(root: ParentNode): void {
    root.querySelectorAll("details").forEach((details) => {
      details.addEventListener("toggle", () => {
        if (
          this.active &&
          !details.open &&
          details.contains(this.active.trigger)
        )
          this.closeHelp();
      });
    });
  }
}

export function mountSettingsHelp(root: ParentNode = document): void {
  const triggers = Array.from(
    root.querySelectorAll<HelpTrigger>(DOM_SELECTORS.fieldHelpTrigger),
  );
  if (triggers.length === 0) return;
  const controller = new HelpController();
  for (const trigger of triggers) {
    const panelId = trigger.getAttribute("aria-controls") || "";
    const panel = panelId ? document.getElementById(panelId) : null;
    if (!panel) continue;
    controller.bindTriggerEvents(trigger, panel);
  }
  document.addEventListener(
    "focusout",
    (event) => controller.onDocumentFocusOut(event),
    true,
  );
  controller.bindWindowDismiss();
  controller.bindDetails(root);
}
