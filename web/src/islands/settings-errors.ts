import { DATA_ATTRS, DOM_SELECTORS } from '../contracts/dom';
/**
 * Error presentation for the standalone settings page.
 *
 * Kept separate from SettingsSession so the multi-error confirmation list and
 * inline field-error decoration do not grow the session class past the
 * repository production-file limit.
 */

export type FieldErrorItem = {
  field: string;
  message: string;
  label: string;
};

export type ConfirmErrorHandlers = {
  onLocate?: (target: HTMLElement) => void;
};

function errorIcon(): HTMLSpanElement {
  const icon = document.createElement("span");
  icon.className = "icon material-symbols-rounded";
  icon.setAttribute(DATA_ATTRS.icon, "error");
  icon.setAttribute("aria-hidden", "true");
  return icon;
}

/**
 * Show or clear an inline error under a settings field. Keeps the existing
 * `settings-error-<name>` span (role=alert), adds an error icon and marks the
 * surrounding file picker invalid so a selected/uploaded file bar is visibly
 * highlighted too.
 */
export function setInlineFieldError(
  element: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement,
  message: string,
): void {
  const picker = element.closest<HTMLElement>(DOM_SELECTORS.pathPicker);
  picker?.classList.toggle("is-invalid", Boolean(message));
  element.setAttribute("aria-invalid", message ? "true" : "false");
  const errorId = `settings-error-${element.name}`;
  let errorEl = document.getElementById(errorId) as HTMLElement | null;
  if (!message) {
    if (errorEl) {
      errorEl.replaceChildren();
      errorEl.hidden = true;
    }
    return;
  }
  if (!errorEl) {
    errorEl = document.createElement("span");
    errorEl.id = errorId;
    errorEl.className = "settings-field-error";
    errorEl.setAttribute("role", "alert");
    const field = element.closest<HTMLElement>(DOM_SELECTORS.settingsField);
    const check = element.closest<HTMLElement>(DOM_SELECTORS.settingsCheck);
    if (field) field.appendChild(errorEl);
    else if (check) check.insertAdjacentElement("afterend", errorEl);
    else element.insertAdjacentElement("afterend", errorEl);
  }
  const text = document.createElement("span");
  text.textContent = message;
  errorEl.replaceChildren(errorIcon(), text);
  errorEl.hidden = false;
}

/** Focus the visible control for a field; selected/uploaded pickers hide the
 * path input and expose the file input through the wrapper instead. */
export function focusFieldTarget(target: HTMLElement | null): void {
  if (!target) return;
  const picker = target.closest<HTMLElement>(DOM_SELECTORS.pathPicker);
  const file = picker?.querySelector<HTMLInputElement>(DOM_SELECTORS.pathPickerFile);
  if (picker?.classList.contains("is-upload") && file) {
    file.focus();
    return;
  }
  target.focus();
}

/** Remove a previously rendered multi-error confirmation list. */
export function clearConfirmErrors(): void {
  document.getElementById("settings-confirm-errors")?.remove();
}

/**
 * Render the multi-error list inside the confirmation dialog's error area.
 * Each row is an alert with the same message plus an `.action` locate button
 * (matching the confirm/cancel buttons and their inset focus ring). Returns
 * the first locate button so the caller can move focus to it.
 */
export function renderConfirmErrors(
  summary: string,
  items: FieldErrorItem[],
  targets: Array<HTMLElement | null>,
  handlers: ConfirmErrorHandlers = {},
): HTMLButtonElement | null {
  const area = document.getElementById("settings-confirm-error-area");
  if (!area) return null;
  clearConfirmErrors();
  const single = document.getElementById("settings-confirm-error");
  const singleGoto = document.getElementById("settings-confirm-goto");
  if (single) single.hidden = true;
  if (singleGoto) singleGoto.hidden = true;
  const box = document.createElement("div");
  box.id = "settings-confirm-errors";
  box.className = "settings-confirm-errors";
  const heading = document.createElement("p");
  heading.className = "settings-confirm-error-summary";
  heading.setAttribute("role", "status");
  heading.textContent = summary;
  box.appendChild(heading);
  const rows = document.createElement("div");
  rows.className = "settings-confirm-error-rows";
  rows.setAttribute("role", "group");
  rows.setAttribute("aria-label", "未通过校验的格式化器");
  let firstButton: HTMLButtonElement | null = null;
  items.forEach((item, index) => {
    const row = document.createElement("div");
    row.className = "settings-confirm-error-row";
    const message = document.createElement("p");
    message.className = "settings-profile-error";
    message.setAttribute("role", "alert");
    const text = document.createElement("span");
    text.textContent = item.message;
    message.append(errorIcon(), text);
    row.appendChild(message);
    const target = targets[index] ?? null;
    if (target) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "action settings-dialog-goto";
      button.textContent = "定位";
      button.setAttribute("aria-label", `定位到「${item.label}」`);
      button.addEventListener("click", () => handlers.onLocate?.(target));
      row.appendChild(button);
      firstButton ??= button;
    }
    rows.appendChild(row);
  });
  box.appendChild(rows);
  area.appendChild(box);
  area.hidden = false;
  return firstButton;
}
