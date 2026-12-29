/**
 * Root-list editor for the run-unit settings page.
 *
 * Rows submit as paired `root_name_{id}` / `root_path_{id}` fields. This module
 * owns row add/remove, row-level validation (mirroring `RootName::parse` and
 * the settings path checks), error placement under the offending row, the
 * baseline diff that feeds the save confirmation dialog, and the delete-button
 * disabled/label state. The server remains authoritative.
 */

export type RootChange = { label: string; value: string; section: string };

type RootRow = {
  row: HTMLElement;
  id: number;
  nameInput: HTMLInputElement;
  pathInput: HTMLInputElement;
  removeButton: HTMLButtonElement;
};

type RootRowValue = { name: string; path: string };

const MAX_ROOT_NAME_CHARS = 24;
const RESERVED_ROOT_NAMES = new Set([
  "_assets",
  "_format",
  "_nav",
  "_archive",
]);

/** Fields managed by the roots editor (skipped by the generic field diff). */
export function isRootRowFieldName(name: string): boolean {
  return /^root_(?:name|path)_\d+$/.test(name);
}

/**
 * Client-side root-name check with the exact shared wording. Mirrors
 * `RootName::parse`: trim, dot segments, 24 Unicode code points, forbidden
 * characters, allowed set, reserved names. Duplicates are checked per row.
 */
export function validateRootName(raw: string): string {
  const name = raw.trim();
  if (!name) return "根名不能为空。";
  if (name === "." || name === "..") return "根名不能是 . 或 ..。";
  if (Array.from(name).length > MAX_ROOT_NAME_CHARS) {
    return "根名不能超过 24 个字符。";
  }
  if (/[/\\:\u0000-\u001f\u007f-\u009f]/.test(name)) {
    return "根名不能包含 /、\\、: 或控制字符。";
  }
  if (!/^[\p{Alphabetic}\p{N} _.-]+$/u.test(name)) {
    return "根名只能包含中文、字母、数字、空格与 - _ .。";
  }
  if (RESERVED_ROOT_NAMES.has(name)) {
    return `根名「${name}」是保留名称，请换一个名称。`;
  }
  return "";
}

/** Path checks that need no filesystem access (the server canonicalizes). */
export function validateRootPath(raw: string): string {
  return raw.trim() ? "" : "根目录不能为空";
}

function sameRow(left: RootRowValue, right: RootRowValue): boolean {
  return left.name === right.name && left.path === right.path;
}

export class RootsEditor {
  private readonly editor: HTMLElement | null;
  private readonly list: HTMLElement | null;
  private readonly addButton: HTMLButtonElement | null;
  private nextId = 0;
  private baseline: RootRowValue[] = [];

  constructor(
    form: HTMLFormElement,
    private readonly onMutation: () => void = () => {},
  ) {
    this.editor = form.querySelector<HTMLElement>("[data-roots-editor]");
    this.list = this.editor?.querySelector<HTMLElement>("[data-roots-list]") ?? null;
    this.addButton =
      this.editor?.querySelector<HTMLButtonElement>("[data-root-add]") ?? null;
    this.baseline = this.readBaseline();
    let maxId = -1;
    for (const row of this.rows()) maxId = Math.max(maxId, row.id);
    this.nextId = maxId + 1;
    this.bind();
    this.syncRows();
  }

  /** The roots editor element, or null on pages without one (global page). */
  element(): HTMLElement | null {
    return this.editor;
  }

  /** The "添加根目录" button (focus target for the zero-roots error). */
  addButtonElement(): HTMLButtonElement | null {
    return this.addButton;
  }

  /** Row inputs in DOM order. */
  inputs(): HTMLInputElement[] {
    const out: HTMLInputElement[] = [];
    for (const row of this.rows()) {
      out.push(row.nameInput, row.pathInput);
    }
    return out;
  }

  private rows(): RootRow[] {
    if (!this.list) return [];
    const rows: RootRow[] = [];
    for (const row of Array.from(
      this.list.querySelectorAll<HTMLElement>("[data-root-row]"),
    )) {
      const nameInput = row.querySelector<HTMLInputElement>(".settings-root-name");
      const pathInput = row.querySelector<HTMLInputElement>(".settings-root-path");
      const removeButton = row.querySelector<HTMLButtonElement>("[data-root-delete]");
      if (!nameInput || !pathInput || !removeButton) continue;
      const match = /^root_name_(\d+)$/.exec(nameInput.name);
      const id = match ? Number(match[1]) : 0;
      rows.push({ row, id, nameInput, pathInput, removeButton });
    }
    return rows;
  }

  private readBaseline(): RootRowValue[] {
    const input = document.getElementById(
      "settings-roots-baseline",
    ) as HTMLInputElement | null;
    try {
      const parsed = JSON.parse(input?.value || "[]") as unknown;
      if (Array.isArray(parsed)) {
        return parsed.map((item) => {
          const record = (item ?? {}) as { name?: unknown; path?: unknown };
          return {
            name: String(record.name ?? "").trim(),
            path: String(record.path ?? "").trim(),
          };
        });
      }
    } catch {
      /* fall back to the current rows so a malformed baseline causes no diff */
    }
    return this.snapshot();
  }

  private snapshot(): RootRowValue[] {
    return this.rows().map((row) => ({
      name: row.nameInput.value.trim(),
      path: row.pathInput.value.trim(),
    }));
  }

  private sectionTitle(): string {
    const title = this.editor
      ?.closest<HTMLDetailsElement>("details.settings-group")
      ?.querySelector<HTMLElement>(".settings-summary-title")
      ?.textContent?.trim();
    return title || "服务";
  }

  private bind(): void {
    if (!this.editor) return;
    this.addButton?.addEventListener("click", (event) => {
      event.preventDefault();
      this.addRow();
    });
    this.list?.addEventListener("click", (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const button = target.closest<HTMLButtonElement>("[data-root-delete]");
      if (!button) return;
      event.preventDefault();
      this.removeRow(button);
    });
    this.list?.addEventListener("input", (event) => {
      const target = event.target;
      if (!(target instanceof HTMLInputElement)) return;
      this.syncRows();
      this.refreshVisibleErrors();
      if (this.rows().length > 0) this.clearGroupError();
    });
  }

  private syncRows(): void {
    const rows = this.rows();
    const onlyRow = rows.length <= 1;
    for (const row of rows) {
      row.removeButton.disabled = onlyRow;
      row.removeButton.title = "删除根目录";
      const name = row.nameInput.value.trim();
      row.removeButton.setAttribute(
        "aria-label",
        name ? `删除根目录 ${name}` : "删除根目录",
      );
    }
  }

  /** The first error of one root row field, or "" when it is valid. */
  fieldMessage(fieldName: string): string {
    const seen = new Set<string>();
    for (const row of this.rows()) {
      const rawName = row.nameInput.value;
      const trimmed = rawName.trim();
      let nameError = validateRootName(rawName);
      if (!nameError) {
        if (seen.has(trimmed)) {
          nameError = `根名「${trimmed}」重复，请换一个名称。`;
        } else {
          seen.add(trimmed);
        }
      }
      if (row.nameInput.name === fieldName) return nameError;
      if (row.pathInput.name === fieldName) {
        return validateRootPath(row.pathInput.value);
      }
    }
    return "";
  }

  /** Validate the list itself (at least one row); returns the group error. */
  validateGroup(
    showErrors: boolean,
  ): { message: string; target: HTMLElement } | null {
    if (!this.editor) return null;
    if (this.rows().length === 0) {
      const message = "至少保留一个根目录。";
      if (showErrors) this.setGroupError(message);
      return { message, target: this.addButton ?? this.editor };
    }
    this.clearGroupError();
    return null;
  }

  /**
   * Place a row field error under its row. Returns false for non-root fields so
   * the base session keeps handling them.
   */
  setRootFieldError(
    element: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement,
    message: string,
  ): boolean {
    const name = element.name;
    if (!isRootRowFieldName(name)) return false;
    element.setAttribute("aria-invalid", message ? "true" : "false");
    const row = element.closest<HTMLElement>("[data-root-row]");
    if (!row) return true;
    const errorId = `settings-error-${name}`;
    let errorEl = row.querySelector<HTMLElement>(`[id="${errorId}"]`);
    if (!message) {
      if (errorEl) {
        errorEl.textContent = "";
        errorEl.hidden = true;
      }
      return true;
    }
    if (!errorEl) {
      errorEl = document.createElement("p");
      errorEl.id = errorId;
      errorEl.className = "settings-field-error settings-root-error";
      errorEl.setAttribute("role", "alert");
      row.appendChild(errorEl);
    }
    errorEl.textContent = message;
    errorEl.hidden = false;
    return true;
  }

  /** Show the group-level (zero rows) error and return its focus target. */
  showGroupError(message: string): HTMLElement | null {
    if (!this.editor) return null;
    this.setGroupError(message);
    return this.addButton ?? this.editor;
  }

  private setGroupError(message: string): void {
    if (!this.editor) return;
    this.editor.setAttribute("aria-invalid", message ? "true" : "false");
    let errorEl = this.editor.querySelector<HTMLElement>(
      "#settings-error-root_rows",
    );
    if (!message) {
      if (errorEl) {
        errorEl.textContent = "";
        errorEl.hidden = true;
      }
      return;
    }
    if (!errorEl) {
      errorEl = document.createElement("p");
      errorEl.id = "settings-error-root_rows";
      errorEl.className = "settings-field-error settings-roots-error";
      errorEl.setAttribute("role", "alert");
      this.editor.insertBefore(errorEl, this.addButton);
    }
    errorEl.textContent = message;
    errorEl.hidden = false;
  }

  private clearGroupError(): void {
    this.setGroupError("");
  }

  /** Recompute visible row errors (e.g. duplicate clears after an edit/delete). */
  private refreshVisibleErrors(): void {
    for (const row of this.rows()) {
      if (row.nameInput.getAttribute("aria-invalid") === "true") {
        this.setRootFieldError(
          row.nameInput,
          this.fieldMessage(row.nameInput.name),
        );
      }
      if (row.pathInput.getAttribute("aria-invalid") === "true") {
        this.setRootFieldError(
          row.pathInput,
          this.fieldMessage(row.pathInput.name),
        );
      }
    }
  }

  /** Append an empty row, focus its name input and return the new row. */
  addRow(): void {
    if (!this.list) return;
    const id = this.nextId;
    this.nextId += 1;
    const row = this.createRow(id);
    this.list.appendChild(row);
    this.syncRows();
    this.clearGroupError();
    row.querySelector<HTMLInputElement>(".settings-root-name")?.focus();
    this.onMutation();
  }

  private removeRow(button: HTMLButtonElement): void {
    const row = button.closest<HTMLElement>("[data-root-row]");
    if (!row) return;
    if (this.rows().length <= 1) {
      this.syncRows();
      return;
    }
    row.remove();
    this.syncRows();
    this.refreshVisibleErrors();
    if (this.rows().length > 0) this.clearGroupError();
    this.onMutation();
  }

  private createRow(id: number): HTMLElement {
    const row = document.createElement("div");
    row.className = "settings-root-row";
    row.dataset.rootRow = "";
    row.dataset.rootId = String(id);
    const nameInput = document.createElement("input");
    nameInput.className = "settings-root-input settings-root-name";
    nameInput.type = "text";
    nameInput.name = `root_name_${id}`;
    nameInput.placeholder = "名称";
    nameInput.setAttribute("aria-label", "根目录名称");
    nameInput.dataset.label = "根目录";
    nameInput.autocomplete = "off";
    nameInput.spellcheck = false;
    const pathInput = document.createElement("input");
    pathInput.className = "settings-root-input settings-root-path";
    pathInput.type = "text";
    pathInput.name = `root_path_${id}`;
    pathInput.placeholder = "目录路径";
    pathInput.setAttribute("aria-label", "根目录路径");
    pathInput.dataset.label = "根目录";
    pathInput.autocomplete = "off";
    pathInput.spellcheck = false;
    const removeButton = document.createElement("button");
    removeButton.className = "icon-btn settings-root-delete";
    removeButton.type = "button";
    removeButton.dataset.rootDelete = "";
    removeButton.title = "删除根目录";
    removeButton.setAttribute("aria-label", "删除根目录");
    const glyph = document.createElement("span");
    glyph.className = "icon material-symbols-rounded";
    glyph.dataset.icon = "delete";
    glyph.setAttribute("aria-hidden", "true");
    removeButton.appendChild(glyph);
    row.append(nameInput, pathInput, removeButton);
    return row;
  }

  /** Confirmation-dialog contribution: one `根目录` item for the whole list. */
  collectChange(): RootChange | null {
    if (!this.editor) return null;
    const current = this.snapshot();
    if (
      current.length === this.baseline.length &&
      current.every((row, index) => sameRow(row, this.baseline[index]))
    ) {
      return null;
    }
    return {
      label: "根目录",
      value: current.map((row) => `${row.name}：${row.path}`).join("；"),
      section: this.sectionTitle(),
    };
  }

  /** Whether the list differs from its baseline inside the given group. */
  isDirtyIn(section: HTMLElement): boolean {
    return (
      this.editor?.closest<HTMLDetailsElement>("details.settings-group") ===
        section && this.collectChange() !== null
    );
  }

  /** After a successful save the current rows become the new baseline. */
  refreshBaseline(): void {
    this.baseline = this.snapshot();
    const input = document.getElementById(
      "settings-roots-baseline",
    ) as HTMLInputElement | null;
    if (input) input.value = JSON.stringify(this.baseline);
  }
}
