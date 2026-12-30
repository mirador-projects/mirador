/**
 * Confirmation-dialog and inline-error rendering for the standalone settings
 * page.
 *
 * These helpers render only: the session owns state (`confirmFieldTarget`,
 * `pendingSubmitter`, the open/close decision) and passes the current DOM view
 * in. Markup, classes and copy are unchanged.
 */
import { clearConfirmErrors } from "./settings-errors";
import { fieldLabel, type FinalChange } from "./settings-fields";
import { byId } from "./settings-dom";

export interface ConfirmChangesView {
  list: HTMLElement | null;
  desc: HTMLElement | null;
}

export interface ConfirmErrorView {
  confirmError: HTMLElement | null;
  confirmErrorArea: HTMLElement | null;
  confirmGoto: HTMLButtonElement | null;
  setTarget: (target: HTMLElement | null) => void;
}

export function appendDisplayValue(container: HTMLElement, value: string): void {
  if (!/[\\/]/.test(value) || value.length < 24) {
    container.textContent = value;
    return;
  }
  let start = 0;
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index];
    if (char !== "/" && char !== "\\") continue;
    container.appendChild(
      document.createTextNode(value.slice(start, index + 1)),
    );
    container.appendChild(document.createElement("wbr"));
    start = index + 1;
  }
  if (start < value.length)
    container.appendChild(document.createTextNode(value.slice(start)));
}

export function renderConfirmChanges(
  view: ConfirmChangesView,
  changes: FinalChange[],
  description: string,
): void {
  if (!view.list) return;
  view.list.replaceChildren();
  if (view.desc) {
    view.desc.textContent = description;
  }
  const groups = new Map<string, FinalChange[]>();
  for (const change of changes) {
    const group = groups.get(change.section);
    if (group) group.push(change);
    else groups.set(change.section, [change]);
  }
  for (const [section, groupChanges] of groups) {
    const group = document.createElement("section");
    group.className = "settings-confirm-group";
    const head = document.createElement("div");
    head.className = "settings-confirm-group-head";
    const title = document.createElement("h3");
    title.className = "settings-confirm-group-title";
    title.textContent = section;
    const count = document.createElement("span");
    count.className = "settings-confirm-group-count";
    count.textContent = `${groupChanges.length} 项`;
    head.append(title, count);
    const list = document.createElement("ul");
    list.className = "settings-confirm-items";
    for (const change of groupChanges) {
      const item = document.createElement("li");
      item.className = "settings-confirm-item";
      const label = document.createElement("span");
      label.className = "settings-confirm-field";
      label.textContent = change.label;
      const value = document.createElement("span");
      value.className = "settings-confirm-value";
      if (/[\\/]/.test(change.value) && change.value.length >= 24)
        value.classList.add("is-path");
      appendDisplayValue(value, change.value);
      item.append(label, value);
      list.appendChild(item);
    }
    group.append(head, list);
    view.list.appendChild(group);
  }
}

export function setGotoButton(
  button: HTMLButtonElement | null,
  target: HTMLElement | null,
  message: string,
): void {
  if (!button) return;
  const usable = Boolean(message && target);
  button.hidden = !usable;
  if (!usable || !target) {
    button.textContent = "";
    return;
  }
  button.textContent = `定位到「${fieldLabel(target)}」`;
}

export function showConfirmError(
  view: ConfirmErrorView,
  message: string,
  field: HTMLElement | null = null,
): void {
  clearConfirmErrors();
  if (!view.confirmError) return;
  view.confirmError.textContent = message;
  view.confirmError.hidden = !message;
  const target = message ? field : null;
  view.setTarget(target);
  if (view.confirmErrorArea) view.confirmErrorArea.hidden = !message;
  setGotoButton(view.confirmGoto, target, message);
}

export function showPageError(
  form: HTMLFormElement | null,
  root: ParentNode,
  message: string,
): void {
  if (!form || !message) return;
  let banner = byId<HTMLElement>(root, "settings-inline-error");
  if (!banner) {
    banner = document.createElement("p");
    banner.id = "settings-inline-error";
    banner.className = "source-note source-notice settings-error";
    banner.setAttribute("role", "alert");
    form.prepend(banner);
  }
  banner.textContent = message;
  banner.hidden = false;
  banner.scrollIntoView({ block: "center" });
}

export function clearPageError(root: ParentNode): void {
  const banner = byId<HTMLElement>(root, "settings-inline-error");
  if (!banner) return;
  banner.textContent = "";
  banner.hidden = true;
}
