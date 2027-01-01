/**
 * Size-field values for the standalone settings page.
 *
 * Size settings submit as three fields: a hidden combined value plus the
 * numeric `_value` and unit `_unit` controls the user edits. The field list,
 * labels and zero policy come from the server field metadata manifest; this
 * module owns display formatting, combining and client-side size validation.
 */
import {
  fieldMeta,
  readSettingsMetadata,
  sizeFieldNames,
} from "./settings-metadata";

export interface SizeFieldElements {
  valueInput: HTMLInputElement | null;
  unitSelect: HTMLSelectElement | null;
  hiddenInput: HTMLInputElement | null;
}

export function sizeFieldElements(
  form: HTMLFormElement | null,
  name: string,
): SizeFieldElements {
  const valueInput =
    form?.querySelector<HTMLInputElement>(`input[name="${name}_value"]`) ??
    null;
  const unitSelect =
    form?.querySelector<HTMLSelectElement>(`select[name="${name}_unit"]`) ??
    null;
  const hiddenInput =
    form?.querySelector<HTMLInputElement>(`input[name="${name}"]`) ?? null;
  return { valueInput, unitSelect, hiddenInput };
}

export function combineSizeValue(
  form: HTMLFormElement | null,
  name: string,
): string {
  const { valueInput, unitSelect } = sizeFieldElements(form, name);
  const number = valueInput?.value.trim() ?? "";
  const unit = unitSelect?.value || "B";
  if (number === "0") return "0";
  return unit === "B" ? number : `${number}${unit}`;
}

export function syncSizeInputs(form: HTMLFormElement | null): void {
  for (const name of sizeFieldNames()) {
    const { hiddenInput } = sizeFieldElements(form, name);
    if (hiddenInput) hiddenInput.value = combineSizeValue(form, name);
  }
}

export function validateSizeField(
  form: HTMLFormElement | null,
  name: string,
): string {
  const { valueInput, unitSelect } = sizeFieldElements(form, name);
  if (!valueInput) return "";
  const meta = fieldMeta(readSettingsMetadata(), name);
  if (!meta || meta.messageStyle !== "size") return "";
  const label = meta.label;
  const zeroAllowed = meta.zeroAllowed;
  const number = valueInput.value.trim();
  if (!number) return `${label}不能为空`;
  if (!/^[0-9]+$/.test(number)) {
    return `${label}${zeroAllowed ? "必须是 0 或正整数" : "必须是正整数"}`;
  }
  const unit = unitSelect?.value || "B";
  if (!["B", "K", "M", "G"].includes(unit)) return `${label}单位无效`;
  if (number === "0") {
    return zeroAllowed ? "" : `${label}必须大于 0`;
  }
  const multiplier =
    unit === "B"
      ? 1n
      : unit === "K"
        ? 1024n
        : unit === "M"
          ? 1048576n
          : 1073741824n;
  try {
    if (BigInt(number) * multiplier > 18446744073709551615n)
      return `${label}数值过大`;
  } catch {
    return `${label}必须是 0 或正整数`;
  }
  return "";
}

export function sizeBaseName(element: Element): string {
  const name = (element as HTMLInputElement | HTMLSelectElement).name || "";
  const names = sizeFieldNames();
  for (const suffix of ["_value", "_unit"]) {
    if (name.endsWith(suffix)) {
      const base = name.slice(0, -suffix.length);
      if (names.includes(base)) return base;
    }
  }
  return "";
}

export function sizeInputFor(
  form: HTMLFormElement | null,
  element: Element,
): HTMLInputElement | null {
  const base = sizeBaseName(element);
  return base ? sizeFieldElements(form, base).valueInput : null;
}

export function formatSizeDisplay(raw: string): string {
  const text = raw.trim();
  if (text === "0") return "0（不限制）";
  const match = /^(\d+)([KkMmGg])?$/.exec(text);
  if (!match) return text;
  const number = match[1];
  const unit = match[2]?.toUpperCase();
  if (!unit) return `${number} 字节`;
  const labels: Record<string, string> = { K: "KB", M: "MB", G: "GB" };
  return `${number} ${labels[unit] ?? unit}`;
}
