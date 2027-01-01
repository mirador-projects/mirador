import { DATA_ATTRS, DOM_SELECTORS } from '../contracts/dom';
/**
 * Explicit DOM resolution for the standalone settings page.
 *
 * The session used to query these elements from class field initializers.
 * Resolving them against an injected root keeps construction explicit (the
 * default root stays `document`) while the selectors and IDs remain exactly the
 * ones rendered by `src/http/settings_ui/*`.
 */

/** Query scope for the settings page. Defaults to `document` in the session. */
export type SettingsRoot = ParentNode;

export interface SettingsDom {
  root: SettingsRoot;
  page: HTMLElement;
  form: HTMLFormElement | null;
  confirmDialog: HTMLDialogElement | null;
  confirmDialogForm: HTMLFormElement | null;
  confirmChangesList: HTMLElement | null;
  confirmDesc: HTMLElement | null;
  baselineInput: HTMLInputElement | null;
  confirmCancel: HTMLElement | null;
  confirmConfirm: HTMLButtonElement | null;
  confirmError: HTMLElement | null;
  confirmErrorArea: HTMLElement | null;
  confirmGoto: HTMLButtonElement | null;
  summarySections: HTMLDetailsElement[];
  sessionMs: number;
}

export function byId<T extends HTMLElement>(
  root: SettingsRoot,
  id: string,
): T | null {
  return root.querySelector<T>(`#${id}`);
}

export function resolveSettingsDom(root: SettingsRoot = document): SettingsDom {
  const page = byId<HTMLElement>(root, "settings-page") as HTMLElement;
  return {
    root,
    page,
    form: page.querySelector<HTMLFormElement>(DOM_SELECTORS.settingsForm),
    confirmDialog: byId<HTMLDialogElement>(root, "settings-confirm-dialog"),
    confirmDialogForm: byId<HTMLFormElement>(root, "settings-confirm-form"),
    confirmChangesList: byId<HTMLElement>(root, "settings-confirm-changes-list"),
    confirmDesc: byId<HTMLElement>(root, "settings-confirm-desc"),
    baselineInput: byId<HTMLInputElement>(root, "settings-unit-baseline"),
    confirmCancel: byId<HTMLElement>(root, "settings-confirm-cancel"),
    confirmConfirm: byId<HTMLButtonElement>(root, "settings-confirm-confirm"),
    confirmError: byId<HTMLElement>(root, "settings-confirm-error"),
    confirmErrorArea: byId<HTMLElement>(root, "settings-confirm-error-area"),
    confirmGoto: byId<HTMLButtonElement>(root, "settings-confirm-goto"),
    summarySections: Array.from(
      root.querySelectorAll<HTMLDetailsElement>(DOM_SELECTORS.settingsGroupDetails),
    ),
    sessionMs: Number(page.getAttribute(DATA_ATTRS.sessionMs) || "0"),
  };
}
