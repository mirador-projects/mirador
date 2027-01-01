/**
 * Client-side validation and error targeting for the standalone settings page.
 *
 * The server remains authoritative; these checks keep the same rules and copy
 * as before (host/port, size fields, integer limits, TLS/formatter paths, root
 * rows, and the port/settings-port conflict) while the session owns the form
 * instance and submits the result. Validation order follows the visible field
 * order so the first error is the one the user sees first.
 */
import {
  editableFields,
  type SettingsFieldElement,
} from "./settings-fields";
import {
  SIZE_FIELD_NAMES,
  sizeFieldElements,
  validateSizeField,
} from "./settings-size";
import { isRootRowFieldName, type RootsEditor } from "./settings-roots";

const POSITIVE_INTEGER_FIELDS: Record<string, { label: string; max?: number }> =
  {
    archive_max_entries: { label: "压缩包最多条目数" },
    format_max_concurrency: { label: "格式化并发数", max: 16 },
  };

// Connection and heavy-task limits: the only bounds are the functional
// minimum (1 for positive fields, 0 for the shared queue and wait time) and
// the u32 storage maximum. Empty values and any out-of-range or non-integer
// input show the same single range sentence the server uses.
const RANGE_INTEGER_FIELDS: Record<
  string,
  { label: string; min: number; max: number; seconds?: boolean }
> = {
  max_connections: { label: "最大连接数", min: 1, max: 4294967295 },
  connection_read_timeout_secs: {
    label: "连接读超时",
    min: 1,
    max: 4294967295,
    seconds: true,
  },
  archive_extract_concurrency: {
    label: "压缩包解压并发",
    min: 1,
    max: 4294967295,
  },
  search_concurrency: { label: "搜索并发", min: 1, max: 4294967295 },
  package_concurrency: {
    label: "打包与离线导出并发",
    min: 1,
    max: 4294967295,
  },
  task_queue_limit: { label: "重任务等待队列", min: 0, max: 4294967295 },
  task_wait_timeout_secs: {
    label: "最长排队等待",
    min: 0,
    max: 4294967295,
    seconds: true,
  },
};

export interface SettingsValidationContext {
  form: HTMLFormElement | null;
  rootsEditor: RootsEditor | null;
}

export interface SettingsValidationResult {
  message: string;
  target: HTMLElement | null;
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
  const isAbsPath = (raw: string): boolean => /^(\/|[A-Za-z]:[\\/])/.test(raw);
  if (name === "host") {
    if (!value) return "监听地址不能为空";
    if (/\s/.test(value)) return "监听地址不能包含空白字符";
    return "";
  }
  if (name === "port" || name === "port_tries" || name === "settings_port") {
    const labels: Record<string, string> = {
      port: "监听端口",
      port_tries: "端口回退次数",
      settings_port: "设置页端口",
    };
    const label = labels[name];
    const required = name === "port" || name === "port_tries";
    if (!value) return required ? `${label}不能为空` : "";
    const minimum = name === "port" ? 1 : 0;
    if (!/^[0-9]+$/.test(value)) return `${label}必须是 ${minimum}–65535 的整数`;
    const number = Number(value);
    if (!Number.isSafeInteger(number) || number < minimum || number > 65535) {
      return `${label}必须是 ${minimum}–65535 的整数`;
    }
    return "";
  }
  const sizeBase = name.endsWith("_value")
    ? name.slice(0, -"_value".length)
    : "";
  if (sizeBase && SIZE_FIELD_NAMES.includes(sizeBase))
    return validateSizeField(context.form, sizeBase);
  const rangeSpec = RANGE_INTEGER_FIELDS[name];
  if (rangeSpec) {
    const rangeMessage = `${rangeSpec.label}必须是 ${rangeSpec.min}–${rangeSpec.max} 的整数${rangeSpec.seconds ? "（秒）" : ""}`;
    if (!value) return `${rangeSpec.label}不能为空`;
    if (!/^[0-9]+$/.test(value)) return rangeMessage;
    const number = Number(value);
    if (
      !Number.isSafeInteger(number) ||
      number < rangeSpec.min ||
      number > rangeSpec.max
    ) {
      return rangeMessage;
    }
    return "";
  }
  const integerSpec = POSITIVE_INTEGER_FIELDS[name];
  if (integerSpec) {
    if (!value) return `${integerSpec.label}不能为空`;
    if (!/^[0-9]+$/.test(value)) return `${integerSpec.label}必须是正整数`;
    const number = Number(value);
    if (!Number.isSafeInteger(number)) return `${integerSpec.label}数值过大`;
    if (
      number < 1 ||
      (integerSpec.max !== undefined && number > integerSpec.max)
    ) {
      return integerSpec.max !== undefined
        ? `${integerSpec.label}必须在 1–${integerSpec.max} 之间`
        : `${integerSpec.label}必须大于 0`;
    }
    return "";
  }
  if (name === "export_max_pages" || name === "export_max_depth") {
    const label = name === "export_max_pages" ? "导出最大页数" : "导出最大深度";
    if (!value) return `${label}不能为空`;
    if (!/^[0-9]+$/.test(value) || Number(value) > 4294967295) {
      return `${label}必须是非负整数`;
    }
    return "";
  }
  if (name === "archive_max_depth") {
    if (!value) return "压缩包最大嵌套深度不能为空";
    if (!/^[0-9]+$/.test(value) || Number(value) < 1 || Number(value) > 5) {
      return "压缩包最大嵌套深度必须是 1–5 的整数";
    }
    return "";
  }
  if (name === "tls_cert_path" || name === "tls_key_path") {
    if (value && !isAbsPath(value)) return "TLS 路径必须是服务器上的绝对路径";
    return "";
  }
  if (name.startsWith("formatter_path_") && value && !isAbsPath(value)) {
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
  for (const name of SIZE_FIELD_NAMES) {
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
    const picker = input.closest<HTMLElement>(".path-picker");
    picker?.classList.toggle("is-disabled", clear.checked);
    picker
      ?.querySelectorAll<HTMLButtonElement>(".path-picker-remove")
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
  const portInput =
    context.form?.querySelector<HTMLInputElement>('input[name="port"]') ?? null;
  const settingsPortInput =
    context.form?.querySelector<HTMLInputElement>(
      'input[name="settings_port"]',
    ) ?? null;
  const numeric = (input: HTMLInputElement | null): number | null => {
    if (!input) return null;
    const raw = input.value.trim();
    if (!/^[0-9]+$/.test(raw)) return null;
    const parsed = Number(raw);
    return parsed >= 0 && parsed <= 65535 ? parsed : null;
  };
  const port = numeric(portInput);
  const settingsPort = numeric(settingsPortInput);
  if (
    port !== null &&
    settingsPort !== null &&
    settingsPort === port &&
    settingsPortInput
  ) {
    const message = "设置页端口不能与监听端口相同";
    if (context.showErrors) context.setFieldError(settingsPortInput, message);
    if (!firstInvalid) {
      firstInvalid = settingsPortInput;
      firstMessage = message;
    }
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
