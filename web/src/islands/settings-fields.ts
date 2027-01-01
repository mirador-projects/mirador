/**
 * Field discovery, state snapshots and change summaries for the standalone
 * settings page.
 *
 * Everything here is a pure DOM read over the form (plus the optional
 * `RootsEditor` for root-row changes); the session owns the live instances and
 * validation/error presentation remains in `settings-validation.ts` and
 * `settings-confirm.ts`.
 */
import { formatSizeDisplay } from "./settings-size";
import { sizeFieldNames } from "./settings-metadata";
import { isRootRowFieldName, type RootsEditor } from "./settings-roots";
import { DATA_ATTRS, DOM_SELECTORS, attrSelector } from '../contracts/dom';

export type SettingsFieldElement =
  HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

export type FieldState = {
  value: string;
  checked?: boolean;
  /** Path picker only: the saved managed file is shown as 「已上传」. */
  uploaded?: boolean;
  /** Path picker only: a local file pending upload in this save. */
  file?: string;
};

export type FieldEdit = {
  element: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
  label: string;
  before: string;
  after: string;
};

export type FinalChange = { label: string; value: string; section: string };

const BASE_IGNORED_FIELD_NAMES = [
  "csrf",
  "action",
  "plugins_revision",
  "plugins_form",
  "host_choice",
  "restart_code",
];

/** Form names excluded from diffs: transport fields plus size value/unit parts. */
function ignoredFieldNames(): Set<string> {
  const names = new Set(BASE_IGNORED_FIELD_NAMES);
  for (const name of sizeFieldNames()) {
    names.add(`${name}_value`);
    names.add(`${name}_unit`);
  }
  return names;
}

export function editableFields(
  form: HTMLFormElement | null,
): SettingsFieldElement[] {
  if (!form) return [];
  const elements = Array.from(form.elements);
  const fields: SettingsFieldElement[] = [];
  const ignored = ignoredFieldNames();
  for (const element of elements) {
    if (!(
      element instanceof HTMLInputElement ||
      element instanceof HTMLSelectElement ||
      element instanceof HTMLTextAreaElement
    )) {
      continue;
    }
    if (!element.name || ignored.has(element.name)) continue;
    if (isRootRowFieldName(element.name)) continue;
    // A `.path-picker` is one field: the path input represents the slot
    // (its picker-aware state below carries the selected/uploaded state), so
    // the paired file input must not add a second entry.
    if (element instanceof HTMLInputElement && element.type === "file")
      continue;
    fields.push(element);
  }
  return fields;
}

export function isPickerInput(element: Element): element is HTMLInputElement {
  return (
    element instanceof HTMLInputElement &&
    element.classList.contains("path-picker-input")
  );
}

export function fieldState(element: SettingsFieldElement): FieldState {
  if (element instanceof HTMLInputElement && element.type === "checkbox") {
    return { value: "", checked: element.checked };
  }
  if (isPickerInput(element)) {
    const picker = element.closest<HTMLElement>(DOM_SELECTORS.pathPicker);
    const fileInput = picker?.querySelector<HTMLInputElement>(
      DOM_SELECTORS.pathPickerFile,
    );
    return {
      value: element.value,
      uploaded: Boolean(picker?.classList.contains("is-uploaded")),
      file: fileInput?.files?.[0]?.name || "",
    };
  }
  return { value: element.value };
}

export function statesEqual(left: FieldState, right: FieldState): boolean {
  return (
    left.value === right.value &&
    left.checked === right.checked &&
    Boolean(left.uploaded) === Boolean(right.uploaded) &&
    (left.file || "") === (right.file || "")
  );
}

/** TLS pickers are disabled and ignored while 「移除 TLS 配置」 is checked. */
export function isTlsPickerIgnored(
  form: HTMLFormElement | null,
  element: Element,
): boolean {
  const name = (element as { name?: string }).name || "";
  if (name !== "tls_cert_path" && name !== "tls_key_path") return false;
  const clear = form?.querySelector<HTMLInputElement>(
    'input[name="tls_clear"]',
  );
  return Boolean(clear?.checked);
}

export function fieldDisplay(
  element: SettingsFieldElement,
  state: FieldState,
  baseline?: FieldState,
): string {
  if (element.name === "host") {
    if (state.value === "127.0.0.1") return "仅本机（127.0.0.1）";
    if (state.value === "0.0.0.0") return "对外开放（0.0.0.0，局域网可访问）";
    return state.value === "" ? "自定义地址" : `自定义地址（${state.value}）`;
  }
  if (isPickerInput(element)) {
    if (state.file) return `上传 ${state.file}`;
    if (state.uploaded) return "已上传";
    if (baseline?.uploaded && state.value === "") return "已移除";
    return state.value === "" ? "（空）" : state.value;
  }
  if (element instanceof HTMLInputElement && element.type === "checkbox") {
    return state.checked ? "开启" : "关闭";
  }
  if (element instanceof HTMLSelectElement) {
    const option = Array.from(element.options).find(
      (candidate) => candidate.value === state.value,
    );
    const text = option?.textContent?.trim();
    if (text) return text;
  }
  if (sizeFieldNames().includes(element.name)) {
    return formatSizeDisplay(state.value);
  }
  return state.value === "" ? "（空）" : state.value;
}

export function fieldLabel(element: HTMLElement): string {
  const explicit = element.getAttribute(DATA_ATTRS.label)?.trim();
  if (explicit) return explicit;
  const card = element.closest<HTMLElement>(DOM_SELECTORS.pluginCard);
  if (card) {
    const name = card
      .querySelector<HTMLElement>(DOM_SELECTORS.pluginName)
      ?.textContent?.trim();
    if (name) return name;
  }
  const label = element.closest<HTMLElement>(DOM_SELECTORS.labelOrSettingsField);
  const span = label?.querySelector<HTMLElement>("span");
  if (span) {
    const clone = span.cloneNode(true) as HTMLElement;
    clone
      .querySelectorAll(DOM_SELECTORS.fieldHelpTrigger)
      .forEach((node) => node.remove());
    const text = clone.textContent?.trim();
    if (text) return text;
  }
  return (element as { name?: string }).name || "";
}

export function fieldSection(element: SettingsFieldElement): string {
  const group = element.closest<HTMLDetailsElement>(DOM_SELECTORS.settingsGroupDetails);
  const title = group
    ?.querySelector<HTMLElement>(DOM_SELECTORS.settingsSummaryTitle)
    ?.textContent?.trim();
  return title || "其他";
}

export function collectFieldEdits(
  form: HTMLFormElement | null,
  initialFields: Map<string, FieldState>,
): FieldEdit[] {
  const edits: FieldEdit[] = [];
  for (const element of editableFields(form)) {
    if (isTlsPickerIgnored(form, element)) continue;
    const initial = initialFields.get(element.name);
    if (!initial) continue;
    const now = fieldState(element);
    if (statesEqual(initial, now)) continue;
    edits.push({
      element,
      label: fieldLabel(element),
      before: fieldDisplay(element, initial),
      after: fieldDisplay(element, now, initial),
    });
  }
  return edits;
}

export function collectFinalChanges(
  form: HTMLFormElement | null,
  initialFields: Map<string, FieldState>,
  baselineValues: Record<string, string>,
  rootsEditor: RootsEditor | null,
): FinalChange[] {
  const changes: FinalChange[] = [];
  for (const element of editableFields(form)) {
    if (isTlsPickerIgnored(form, element)) continue;
    const initial = initialFields.get(element.name);
    if (!initial) continue;
    let baseline = initial;
    if (Object.prototype.hasOwnProperty.call(baselineValues, element.name)) {
      const raw = String(baselineValues[element.name] ?? "");
      if (isPickerInput(element)) {
        baseline = {
          value: raw,
          uploaded: baselineValues[`${element.name}__uploaded`] === "1",
        };
      } else {
        baseline =
          element instanceof HTMLInputElement && element.type === "checkbox"
            ? { value: "", checked: raw === "true" }
            : { value: raw };
      }
    }
    const now = fieldState(element);
    if (statesEqual(baseline, now)) continue;
    changes.push({
      label: fieldLabel(element),
      value: fieldDisplay(element, now, baseline),
      section: fieldSection(element),
    });
  }
  const rootChange = rootsEditor?.collectChange() ?? null;
  if (rootChange) {
    // Rows live inside 服务 after host/port; keep that group order in the
    // confirmation list even when only the roots and a later group changed.
    let index = changes.findIndex(
      (change) => change.section !== rootChange.section,
    );
    if (index === -1) index = changes.length;
    changes.splice(index, 0, rootChange);
  }
  return changes;
}

export function updateSummaryFlags(context: {
  form: HTMLFormElement | null;
  initialFields: Map<string, FieldState>;
  sections: HTMLDetailsElement[];
  extraEdits: (section: HTMLElement) => number;
}): void {
  const edits = collectFieldEdits(context.form, context.initialFields);
  for (const section of context.sections) {
    const slot = section.querySelector<HTMLElement>(attrSelector(DATA_ATTRS.summaryFlags));
    if (!slot) continue;
    slot.replaceChildren();
    const editCount =
      edits.filter(
        (edit) =>
          edit.element.closest<HTMLElement>(DOM_SELECTORS.settingsGroupDetails) ===
          section,
      ).length + context.extraEdits(section);
    if (editCount > 0) {
      const flag = document.createElement("span");
      flag.className = "settings-summary-flag is-dirty";
      flag.textContent = `已修改 ${editCount} 项`;
      slot.appendChild(flag);
    }
  }
}
