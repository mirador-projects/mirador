/**
 * Size-field values for the standalone settings page.
 *
 * Size settings submit as three fields: a hidden combined value plus the
 * numeric `_value` and unit `_unit` controls the user edits. This module owns
 * the field list, display formatting and client-side validation so the session
 * only orchestrates them.
 */

export const SIZE_FIELD_LABELS: Record<string, string> = {
  max_preview: "预览上限",
  export_max_bytes: "导出资源上限",
  archive_max_bytes: "压缩包最大体积",
  archive_max_extracted_bytes: "压缩包解压后总量上限",
  archive_max_entry_bytes: "压缩包单条目大小上限",
  archive_cache_bytes: "压缩包解压缓存上限",
  folder_zip_max_bytes: "文件夹打包临时 zip 上限",
  format_max_upload_bytes: "格式化器上传上限",
  format_max_output_bytes: "格式化输出上限",
};
export const SIZE_FIELD_NAMES = Object.keys(SIZE_FIELD_LABELS);
export const ZERO_ALLOWED_SIZE_FIELDS = new Set([
  "max_preview",
  "export_max_bytes",
]);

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
  for (const name of SIZE_FIELD_NAMES) {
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
  const label = SIZE_FIELD_LABELS[name] || name;
  const number = valueInput.value.trim();
  if (!number) return `${label}不能为空`;
  if (!/^[0-9]+$/.test(number)) {
    return `${label}${ZERO_ALLOWED_SIZE_FIELDS.has(name) ? "必须是 0 或正整数" : "必须是正整数"}`;
  }
  const unit = unitSelect?.value || "B";
  if (!["B", "K", "M", "G"].includes(unit)) return `${label}单位无效`;
  if (number === "0") {
    return ZERO_ALLOWED_SIZE_FIELDS.has(name) ? "" : `${label}必须大于 0`;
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
  for (const suffix of ["_value", "_unit"]) {
    if (name.endsWith(suffix)) {
      const base = name.slice(0, -suffix.length);
      if (SIZE_FIELD_NAMES.includes(base)) return base;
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
