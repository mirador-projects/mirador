/**
 * Client-side validation and error targeting for the standalone settings page.
 *
 * The server remains authoritative; these checks mirror the server field
 * metadata manifest (`#settings-field-metadata`) so labels, ranges, zero
 * policy and error copy follow the single server table. Validation order
 * follows the visible field order so the first error is the one the user sees
 * first.
 */
import {
  editableFields,
  type SettingsFieldElement,
} from "./settings-fields";
import {
  sizeFieldElements,
  validateSizeField,
} from "./settings-size";
import {
  fieldMeta,
  patternMeta,
  readSettingsMetadata,
  sizeFieldNames,
  type SettingsFieldMeta,
} from "./settings-metadata";
import { isRootRowFieldName, type RootsEditor } from "./settings-roots";
import { DOM_SELECTORS } from '../contracts/dom';

export interface SettingsValidationContext {
  form: HTMLFormElement | null;
  rootsEditor: RootsEditor | null;
}

export interface SettingsValidationResult {
  message: string;
  target: HTMLElement | null;
}

function isAbsolutePath(raw: string): boolean {
  return /^(\/|[A-Za-z]:[\\/])/.test(raw);
}

function validateRange(meta: SettingsFieldMeta, value: string): string {
  const label = meta.label;
  if (!value) return `${label}不能为空`;
  const message = `${label}必须是 ${meta.min}–${meta.max} 的整数${meta.unit === "seconds" ? "（秒）" : ""}`;
  if (!/^[0-9]+$/.test(value)) return message;
  const number = Number(value);
  const min = Number(meta.min);
  const max = Number(meta.max);
  if (!Number.isSafeInteger(number) || number < min || number > max) return message;
  return "";
}

function validatePositive(meta: SettingsFieldMeta, value: string): string {
  const label = meta.label;
  if (!value) return `${label}不能为空`;
  if (!/^[0-9]+$/.test(value)) return `${label}必须是正整数`;
  const number = Number(value);
  if (!Number.isSafeInteger(number)) return `${label}数值过大`;
  const max = meta.max === null ? null : Number(meta.max);
  if (number < 1 || (max !== null && number > max)) return `${label}必须大于 0`;
  return "";
}

function validateBounded(meta: SettingsFieldMeta, value: string): string {
  const label = meta.label;
  if (!value) return `${label}不能为空`;
  if (!/^[0-9]+$/.test(value)) return `${label}必须是正整数`;
  const number = Number(value);
  if (!Number.isSafeInteger(number)) return `${label}数值过大`;
  const min = meta.min === null ? 1 : Number(meta.min);
  const max = meta.max === null ? null : Number(meta.max);
  if (number < min || (max !== null && number > max)) {
    return `${label}必须在 ${meta.min ?? 1}–${meta.max} 之间`;
  }
  return "";
}

function validateNonNegative(meta: SettingsFieldMeta, value: string): string {
  const label = meta.label;
  if (!value) return `${label}不能为空`;
  const max = meta.max === null ? null : Number(meta.max);
  if (!/^[0-9]+$/.test(value) || (max !== null && Number(value) > max)) {
    return `${label}必须是非负整数`;
  }
  return "";
}

/** Validate one field value using the server metadata message style. */
function validateFieldMeta(meta: SettingsFieldMeta, value: string): string {
  const label = meta.label;
  switch (meta.messageStyle) {
    case "host":
      if (!value) return `${label}不能为空`;
      if (/\s/.test(value)) return `${label}不能包含空白字符`;
      return "";
    case "range":
      return validateRange(meta, value);
    case "positive":
      return validatePositive(meta, value);
    case "bounded":
      return validateBounded(meta, value);
    case "non_negative":
      return validateNonNegative(meta, value);
    case "path":
      if (value && !isAbsolutePath(value))
        return "TLS 路径必须是服务器上的绝对路径";
      return "";
    default:
      return "";
  }
}

export function validateFieldElement(
  element: SettingsFieldElement,
  context: SettingsValidationContext,
): string {
  const name = element.name;
  const value = element.value.trim();
  if (isRootRowFieldName(name)) {
    return context.rootsEditor?.fieldMessage(name) ?? "";
  }
  const metadata = readSettingsMetadata();
  const sizeBase = name.endsWith("_value") ? name.slice(0, -"_value".length) : name;
  const sizeMeta = fieldMeta(metadata, sizeBase);
  if (
    sizeMeta &&
    sizeMeta.kind === "size" &&
    (name === sizeBase || name === `${sizeBase}_value`)
  ) {
    return validateSizeField(context.form, sizeBase);
  }
  const meta = fieldMeta(metadata, name);
  if (meta) return validateFieldMeta(meta, value);
  const pattern = patternMeta(metadata, name);
  if (pattern?.meta.messageStyle === "formatter_path" && value && !isAbsolutePath(value)) {
    return "格式化器路径必须是服务器上的绝对路径";
  }
  return "";
}

export function validationElements(
  form: HTMLFormElement | null,
  rootsEditor: RootsEditor | null,
): SettingsFieldElement[] {
  const fields = editableFields(form).filter(
    (element) =>
      !(element instanceof HTMLInputElement && element.type === "hidden"),
  );
  // Root row inputs are skipped by the generic diff but validated in place,
  // so the first error follows the visible order (host, port, roots, ...).
  for (const rootInput of rootsEditor?.inputs() ?? []) {
    const index = fields.findIndex(
      (field) =>
        (rootInput.compareDocumentPosition(field) &
          Node.DOCUMENT_POSITION_FOLLOWING) !==
        0,
    );
    if (index === -1) fields.push(rootInput);
    else fields.splice(index, 0, rootInput);
  }
  for (const name of sizeFieldNames()) {
    const { valueInput } = sizeFieldElements(form, name);
    if (valueInput) fields.push(valueInput);
  }
  return fields;
}

export function revealField(element: HTMLElement): void {
  let details = element.closest<HTMLDetailsElement>("details");
  while (details) {
    details.open = true;
    details =
      details.parentElement?.closest<HTMLDetailsElement>("details") ?? null;
  }
  element.scrollIntoView({ block: "center" });
}

export function fieldElementForName(
  form: HTMLFormElement | null,
  name: string,
): SettingsFieldElement | null {
  if (!name) return null;
  if (!form) return null;
  const base = name.endsWith("_value") ? name.slice(0, -"_value".length) : "";
  let fallback: SettingsFieldElement | null = null;
  for (const element of Array.from(form.elements)) {
    if (!(
      element instanceof HTMLInputElement ||
      element instanceof HTMLSelectElement ||
      element instanceof HTMLTextAreaElement
    )) {
      continue;
    }
    if (element.name === name) return element;
    if (base && element.name === base) fallback = element;
  }
  return fallback;
}

export function revealFieldGroup(field: HTMLElement): void {
  let details = field.closest<HTMLDetailsElement>("details");
  while (details) {
    details.open = true;
    details =
      details.parentElement?.closest<HTMLDetailsElement>("details") ?? null;
  }
}

export function syncTlsClearState(form: HTMLFormElement | null): void {
  const clear =
    form?.querySelector<HTMLInputElement>('input[name="tls_clear"]') ?? null;
  if (!clear) return;
  for (const name of [
    "tls_cert_path",
    "tls_key_path",
    "tls_cert_file",
    "tls_key_file",
  ]) {
    const input = form?.querySelector<HTMLInputElement>(
      `input[name="${name}"]`,
    );
    if (!input) continue;
    input.disabled = clear.checked;
    const picker = input.closest<HTMLElement>(DOM_SELECTORS.pathPicker);
    picker?.classList.toggle("is-disabled", clear.checked);
    picker
      ?.querySelectorAll<HTMLButtonElement>(DOM_SELECTORS.pathPickerRemove)
      .forEach((button) => {
        button.disabled = clear.checked;
      });
  }
}

export function runSettingsValidation(context: {
  form: HTMLFormElement | null;
  rootsEditor: RootsEditor | null;
  showErrors: boolean;
  setFieldError: (element: SettingsFieldElement, message: string) => void;
}): SettingsValidationResult {
  let firstInvalid: HTMLElement | null = null;
  let firstMessage = "";
  const rootsGroup = context.rootsEditor?.validateGroup(context.showErrors) ?? null;
  for (const element of validationElements(context.form, context.rootsEditor)) {
    const message = validateFieldElement(element, {
      form: context.form,
      rootsEditor: context.rootsEditor,
    });
    if (context.showErrors) context.setFieldError(element, message);
    if (message && !firstInvalid) {
      firstInvalid = element;
      firstMessage = message;
    }
  }
  const rootsElement = context.rootsEditor?.element() ?? null;
  if (
    rootsGroup &&
    (!firstInvalid ||
      (rootsElement &&
        (rootsElement.compareDocumentPosition(firstInvalid) &
          Node.DOCUMENT_POSITION_FOLLOWING) !==
          0))
  ) {
    firstInvalid = rootsGroup.target;
    firstMessage = rootsGroup.message;
  }
  if (firstInvalid) {
    if (context.showErrors) {
      revealField(firstInvalid);
      firstInvalid.focus();
    }
    return { message: firstMessage || "请检查表单填写", target: firstInvalid };
  }
  return { message: "", target: null };
}

export function applyServerFieldError(
  fieldName: string,
  message: string,
  context: {
    form: HTMLFormElement | null;
    rootsEditor: RootsEditor | null;
    setFieldError: (element: SettingsFieldElement, message: string) => void;
  },
): HTMLElement | null {
  if (fieldName === "root_rows") {
    const target = context.rootsEditor?.showGroupError(message) ?? null;
    if (target) revealFieldGroup(target);
    return target;
  }
  const field = fieldElementForName(context.form, fieldName);
  if (!field) return null;
  context.setFieldError(field, message);
  revealFieldGroup(field);
  return field;
}
